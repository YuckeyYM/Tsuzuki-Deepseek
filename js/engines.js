// The two places a model can run. A chat belongs to one of them for good:
//   phone  a small model inside this app; no network at all while chatting
//   cloud  OpenRouter, with the person's own key
// Everything a chat asks of a model, summaries included, goes through
// engineFor(chat), so a phone chat can't reach OpenRouter.
import { estimateTokens } from './continuity.js';

export const PHONE_MODELS = [
  { repo: 'LiquidAI/LFM2.5-350M-GGUF', name: 'LFM2.5 350M', size: 229e6, temp: 0.2,
    note: 'Start here. The smallest, so the most likely to fit. English, Japanese and 7 more. Simple answers only.' },
  { repo: 'unsloth/Qwen3.5-0.8B-GGUF', name: 'Qwen3.5 0.8B', size: 533e6, temp: 0.6, fast: true,
    note: 'Writes better, in many languages. It may be too big for Safari, so try it second.' },
  { repo: 'LiquidAI/LFM2.5-1.2B-JP-202606-GGUF', name: 'LFM2.5 1.2B JP', size: 731e6, temp: 0.2,
    note: 'Made for Japanese. Safari may close the app when it loads, so try this one last.' },
];
export const TOO_BIG = 1.1e9;
/** The image models that can draw a scene in place of the app, each from the one company named here. Prices and policies as OpenRouter showed them on December 27, 2026. */
export const PAINTERS = {
  krea: { name: 'Krea', full: 'Krea 2 Medium', id: 'krea/krea-2-medium', maker: 'krea', size: { resolution: '1K' }, price: 0.03, who: 'Krea', keeps: 'Krea in the United States gets the description. OpenRouter lists it as keeping nothing and not training on it.', good: 'Made for illustrations.' },
  qwen: { name: 'Qwen', full: 'Qwen Image 3', id: 'qwen/qwen-image-3', maker: 'alibaba', size: { resolution: '1K' }, price: 0.03, who: 'Alibaba Cloud', keeps: "Alibaba Cloud in Singapore gets the description. It keeps it for 30 days, but doesn't train on it.", good: '' },
  flux: { name: 'FLUX', full: 'FLUX 3 Image Klein', id: 'black-forest-labs/flux-3-image-klein', maker: 'black-forest-labs', size: { resolution: '768', output_format: 'jpeg', response_format: 'b64_json' }, price: 0.008, who: 'Black Forest Labs', keeps: "Black Forest Labs in Germany gets the description. It keeps it, but doesn't train on it.", good: 'The cheapest.' },
};

const HF = 'https://huggingface.co';
const OR = 'https://openrouter.ai/api/v1';
const clean = (s) => String(s).trim();

/** Where a text starts to repeat itself for the third time, or 0. */
export function loopStart(text) {
  const tail = text.slice(-40);
  if (text.length < 160 || !/[\p{L}]/u.test(tail)) return 0;
  const at = [];
  for (let i = text.indexOf(tail); i >= 0; i = text.indexOf(tail, i + 1)) at.push(i);
  return at.length >= 4 ? at[1] : 0;
}

// ------------------------------------------------------------------- phone

// The fast build needs two things Safari got in 27.0 and 27.3 (JSPI and relaxed SIMD).
// wllama's own stand-in for older browsers needs about 5 GB to start in Safari's engine
// (measured), which would close the app on a phone. So older versions get wllama 2.4
// instead: processor only, slower, small and steady.
const RELAXED = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11]);
export const fastBuild = () => typeof WebAssembly === 'object' && !!WebAssembly.Suspending && WebAssembly.validate(RELAXED);
const vendor = (f) => new URL('../vendor/' + f, import.meta.url).href;

class PhoneEngine {
  kind = 'phone';
  #w = null; #lib = null; #old = null; #loaded = null; #ctx = 4096;

  async #make() {
    this.#lib ||= await import('../vendor/wllama/index.min.js');
    const w = new this.#lib.Wllama({ default: vendor('wllama/wllama.wasm') }, { logger: this.#lib.LoggerWithoutDebug, suppressNativeLog: true, allowOffline: true });
    w.setCompat(null); // see above
    return w;
  }
  async #manager() { this.#w ||= await this.#make(); return this.#w.modelManager; }

  async downloaded() {
    const models = await (await this.#manager()).getModels();
    return models.map((m) => ({ url: m.url, size: m.size }));
  }

  /** Finds the 4-bit file of a Hugging Face model. */
  async findFile(repo) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Write it as maker/model, like unsloth/Qwen3.5-0.8B-GGUF.');
    let r;
    try { r = await fetch(`${HF}/api/models/${repo}/tree/main`, { credentials: 'omit' }); }
    catch { throw new Error("I couldn't reach Hugging Face. Check your internet connection."); }
    if (!r.ok) throw new Error(r.status === 404 || r.status === 401 ? `Hugging Face has no public model called ${repo}.` : `Hugging Face answered with error ${r.status}.`);
    const files = (await r.json()).filter((f) => /\.gguf$/i.test(f.path) && !/mmproj|-of-\d{5}/i.test(f.path))
      .map((f) => ({ path: f.path, size: f.lfs?.size || f.size || 0 }));
    const pick = [/Q4_K_M/i, /Q4_0/i, /Q4/i, /Q3/i, /./].map((re) => files.find((f) => re.test(f.path))).find(Boolean);
    if (!pick) throw new Error(`${repo} has no GGUF file, so it can't run here.`);
    return { url: `${HF}/${repo}/resolve/main/${pick.path.split('/').map(encodeURIComponent).join('/')}`, size: pick.size };
  }

  async download(url, { onProgress, signal }) {
    const mm = await this.#manager();
    // Two connections: enough for speed, easier on the phone's memory than four.
    await mm.downloadModel(url, { signal, connections: 2, progressCallback: ({ loaded, total }) => onProgress(loaded, total) });
  }

  /** Copies a .gguf file from the Files app into the app's own storage. */
  async importFile(file) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (String.fromCharCode(...head) !== 'GGUF') throw new Error("That file isn't a GGUF model.");
    const cm = (await this.#manager()).cacheManager;
    const url = 'https://this-phone.invalid/' + encodeURIComponent(file.name.replace(/\.gguf$/i, '')) + '.gguf';
    await cm.write(await cm.getNameFromURL(url), file.stream(), { etag: 'local', originalSize: file.size, originalURL: url });
    return url;
  }

  async remove(url) {
    if (this.#loaded?.url === url) await this.unload();
    const m = (await (await this.#manager()).getModels({ includeInvalid: true })).find((x) => x.url === url);
    if (m) await m.remove();
  }

  isReady(chat, opts) { return this.#loaded?.key === this.#key(chat, opts); }
  #key(chat, o) { return [chat.model.id, o.phoneCtx, o.gpu].join('|'); }

  async ready(chat, opts, onStatus = () => {}) {
    if (this.isReady(chat, opts)) return;
    await this.unload();
    const w = this.#w = await this.#make();
    const model = (await w.modelManager.getModels()).find((m) => m.url === chat.model.id);
    if (!model) throw new Error(`${chat.model.name} isn't on this phone. Download it under Models.`);
    onStatus('Waking up the model…');
    if (!fastBuild()) {
      if (PHONE_MODELS.find((m) => chat.model.id.includes(m.repo))?.fast) throw new Error(`${chat.model.name} needs iOS 27.3 or later. Update your iPhone, or pick LFM2.5.`);
      const lib = await import('../vendor/wllama-2/index.min.js');
      const o = this.#old = new lib.Wllama({ 'single-thread/wllama.wasm': vendor('wllama-2/single.wasm'), 'multi-thread/wllama.wasm': vendor('wllama-2/multi.wasm') }, { logger: lib.LoggerWithoutDebug, suppressNativeLog: true });
      try { await o.loadModel(await model.open(), { n_ctx: opts.phoneCtx, n_batch: 256 }); } catch (e) { throw this.#explain(e); }
      this.#ctx = o.getLoadedContextInfo().n_ctx || opts.phoneCtx;
      this.#loaded = { url: chat.model.id, key: this.#key(chat, opts) };
      return;
    }
    const base = { n_ctx: opts.phoneCtx, n_batch: 256, n_ubatch: 256, n_parallel: 1, warmup: false };
    const wantGpu = opts.gpu && w.isSupportWebGPU();
    try {
      await w.loadModel(model, wantGpu ? base : { ...base, n_gpu_layers: 0 });
    } catch (e) {
      if (!wantGpu) throw this.#explain(e);
      onStatus('Trying again without the graphics chip…');
      await w.exit().catch(() => {});
      try { await w.loadModel(model, { ...base, n_gpu_layers: 0 }); } catch (e2) { throw this.#explain(e2); }
    }
    this.#ctx = w.getLoadedContextInfo().n_ctx || opts.phoneCtx;
    this.#loaded = { url: chat.model.id, key: this.#key(chat, opts) };
  }
  #explain(e) {
    const m = String(e?.message || e);
    return new Error(/memory|alloc|oom|abort|out of bounds/i.test(m)
      ? 'This model needs more memory than Safari gives the app. Try a smaller one.' : 'The model did not start: ' + m.slice(0, 160));
  }
  async unload() {
    this.#loaded = null; const all = [this.#w, this.#old]; this.#w = this.#old = null;
    for (const w of all) if (w) await w.exit().catch(() => {});
  }

  ctx() { return this.#ctx; }
  count = async (text) => {
    if (!text) return 0;
    if (!this.#loaded) return estimateTokens(text);
    return (await (this.#old || this.#w).tokenize(text)).length;
  };

  async chat(chat, { messages, maxTokens, temperature, signal, onText = () => {}, onThinking = () => {} }) {
    let text = '', finish = null, usage = null, speed = 0, checked = 0;
    // Small models can get stuck and write the same thing until their room is used up. Stop them early.
    const ac = new AbortController(), stop = () => ac.abort();
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    signal?.addEventListener('abort', stop, { once: true });
    const got = (t) => {
      text = t; onText(text);
      if (text.length > checked + 60) { checked = text.length; const at = loopStart(text); if (at) { text = text.slice(0, at); text = (text.match(/^[\s\S]*[.!?。！？\n]/)?.[0] || text).trimEnd(); finish = 'loop'; stop(); } }
    };
    let done;
    if (this.#old) {
      let n = 0, t0 = 0;
      done = this.#old.createChatCompletion(messages, {
        nPredict: maxTokens, useCache: true, abortSignal: ac.signal, sampling: { temp: temperature, top_k: 40, top_p: 0.95, penalty_repeat: 1.1, penalty_last_n: 128 },
        onNewToken: (_t, _p, now) => { if (finish) return; t0 ||= performance.now(); n++; speed = n > 1 ? (n - 1) / ((performance.now() - t0) / 1000) : 0; got(now.replace(/\uFFFD+$/, '')); },
      }).then((all) => { if (!finish) { text = all; finish = n >= maxTokens ? 'length' : 'stop'; } });
    } else {
      done = this.#w.createChatCompletion({
        messages, stream: true, max_tokens: maxTokens, temperature, top_k: 40, top_p: 0.95, penalty_repeat: 1.1, repeat_penalty: 1.1,
        cache_prompt: true, chat_template_kwargs: { enable_thinking: false }, abortSignal: ac.signal,
        onData: (c) => {
          if (finish === 'loop') return;
          const d = c.choices?.[0]?.delta;
          if (d?.reasoning_content) onThinking();
          if (d?.content) got(text + d.content);
          finish = finish || c.choices?.[0]?.finish_reason;
          usage = c.usage || usage;
          speed = c.timings?.predicted_per_second || speed;
        },
      });
    }
    try { await done; } catch (e) { if (finish !== 'loop') throw signal?.aborted ? new DOMException('Stopped', 'AbortError') : e; }
    finally { signal?.removeEventListener('abort', stop); }
    if (finish === 'loop') onText(text);
    return { text, finish, usage, speed };
  }
}

// ------------------------------------------------------------------- cloud

class CloudEngine {
  kind = 'cloud';
  key = ''; zdr = true; #models = null; #ctx = 32768; #cal = 1;

  async models() {
    if (this.#models) return this.#models;
    const r = await fetch(OR + '/models', { credentials: 'omit' });
    if (!r.ok) throw new Error(`OpenRouter answered with error ${r.status}.`);
    this.#models = (await r.json()).data
      .filter((m) => !m.architecture?.output_modalities || m.architecture.output_modalities.includes('text'))
      .map((m) => ({ id: m.id, name: m.name || m.id, ctx: m.context_length || 8192,
        inPrice: +m.pricing?.prompt * 1e6 || 0, outPrice: +m.pricing?.completion * 1e6 || 0 }));
    return this.#models;
  }
  async checkKey(key) {
    let r;
    try { r = await fetch(OR + '/key', { credentials: 'omit', headers: { Authorization: 'Bearer ' + clean(key) } }); }
    catch { throw new Error("I couldn't reach OpenRouter. Check your internet connection."); }
    if (r.status === 401 || r.status === 403) throw new Error("OpenRouter doesn't accept this key. Copy it again, from the start to the end.");
    if (!r.ok) throw new Error(`OpenRouter answered with error ${r.status}.`);
    const d = (await r.json()).data || {};
    return { limit: d.limit ?? null, left: d.limit_remaining ?? null };
  }

  isReady() { return true; }
  async ready(chat, opts) {
    if (!this.key) throw new Error('Add your OpenRouter key in Settings first.');
    // Sum up early on purpose: every message resends the whole chat, which costs money.
    this.#ctx = Math.min(chat.model.ctx || 8192, opts.cloudCtx);
    this.#cal = chat.cal || 1;
  }
  async unload() {}
  ctx() { return this.#ctx; }
  count = async (text) => Math.ceil(estimateTokens(text) * this.#cal);

  async chat(chat, { messages, maxTokens, temperature, signal, onText = () => {}, onThinking = () => {} }) {
    if (chat.kind !== 'cloud') throw new Error('A phone chat never goes to OpenRouter.');
    const body = { model: chat.model.id, messages, stream: true, temperature, max_tokens: maxTokens, usage: { include: true } };
    if (this.zdr) body.provider = { zdr: true, data_collection: 'deny' };
    let r;
    try {
      r = await fetch(OR + '/chat/completions', { method: 'POST', signal, credentials: 'omit',
        headers: { Authorization: 'Bearer ' + this.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { if (e.name === 'AbortError') throw e; throw new Error("I couldn't reach OpenRouter. Your message is saved, so you can try again."); }
    if (!r.ok) throw this.#explain(r.status, await r.json().catch(() => null));

    let text = '', finish = null, usage = null, buf = '';
    const line = (l) => {
      if (!l.startsWith('data:')) return; // lines that start with ":" only keep the connection open
      const d = l.slice(5).trim();
      if (!d || d === '[DONE]') return;
      let j; try { j = JSON.parse(d); } catch { return; }
      if (j.error) throw this.#explain(j.error.code, j);
      const c = j.choices?.[0];
      if (c?.error) throw this.#explain(c.error.code, { error: c.error });
      if (c?.delta?.reasoning || c?.delta?.reasoning_details?.length) onThinking();
      if (c?.delta?.content) { text += c.delta.content; onText(text); }
      finish = c?.finish_reason || finish;
      usage = j.usage || usage;
    };
    const reader = r.body.getReader(), dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = done ? '' : lines.pop();
      lines.forEach(line);
      if (done) break;
    }
    return { text, finish, usage, speed: 0 };
  }
  /** One picture by the image model that the person picked, for an OpenRouter chat only: {b64, type, cost}. Its safety settings stay as they come, and a refused scene is not sent again. */
  async image(chat, prompt, by, { signal } = {}) {
    if (!Object.hasOwn(PAINTERS, by)) throw new Error("I don't know this image model.");
    const { name, id, maker, size } = PAINTERS[by];
    if (chat.kind !== 'cloud') throw new Error('A phone chat never goes to OpenRouter.');
    if (!this.key) throw new Error('Add your OpenRouter key in Settings first.');
    let r;
    try {
      r = await fetch(OR + '/images', { method: 'POST', signal, credentials: 'omit', headers: { Authorization: 'Bearer ' + this.key, 'Content-Type': 'application/json' },
        // zero retention is not asked for: two of the three companies keep requests, and the app says so before it sends anything
        body: JSON.stringify({ model: id, prompt, aspect_ratio: '4:3', ...size, provider: { only: [maker], allow_fallbacks: false, data_collection: 'deny' } }) });
    } catch (e) { if (e.name === 'AbortError') throw e; throw new Error(`I couldn't reach ${name}. Check your internet connection.`); }
    const j = await r.json().catch(() => null), said = String(j?.error?.message || '') + JSON.stringify(j?.error?.metadata || '');
    if (r.status !== 404 && j?.error?.code !== 404 && /moderat|safety(?! retention)|flagged|content policy|prohibited|inspection|inappropriate|nsfw|sensitive content/i.test(said)) throw new Error(`${name} refused to draw this scene.`);
    const why = this.#plain(j?.error?.message, prompt), says = why ? ` OpenRouter says: “${why.replace(/[.…]+$/, "")}”.` : ` OpenRouter gave no reason (error ${j?.error?.code || r.status}).`;
    if (r.status === 404 || j?.error?.code === 404) throw new Error(`OpenRouter doesn't offer ${name} to your account right now.` + says + ` On openrouter.ai, look in Settings, Privacy: zero data retention for “All other models” can leave ${name} out.`);
    if (r.status === 401 || r.status === 402 || r.status === 429) throw this.#explain(r.status, j && { error: { message: why } });
    if (!r.ok || j?.error) throw new Error(`${name} didn't draw the picture.` + says);
    const d = j?.data?.[0]; if (!d?.b64_json) throw new Error(`${name} sent no picture. Try again in a minute.`);
    return { b64: d.b64_json, type: d.media_type || 'image/jpeg', cost: +j.usage?.cost || 0 };
  }
  /** OpenRouter's own words, short, and never with a key or the scene in them. */
  #plain(text, prompt) {
    let t = String(text || '').replace(/\s+/g, ' ').replace(/sk-[\w-]{6,}/g, '[key]').trim(); if (this.key) t = t.split(this.key).join('[key]');
    for (const p of [prompt, prompt.split('The scene: ')[1]]) if (p) t = t.split(p.replace(/\s+/g, ' ').trim()).join('[scene]');
    return t.length > 180 ? t.slice(0, 180).trimEnd() + '…' : t;
  }
  #explain(status, j) {
    const m = String(j?.error?.message || '').slice(0, 200);
    if (status === 401) return new Error("OpenRouter doesn't accept your key. Check it in Settings.");
    if (status === 402) return new Error('Your OpenRouter credit or key limit is used up. ' + m);
    if (status === 429) return new Error('OpenRouter is busy or limits this model right now. Try again in a minute.');
    if (status === 404 && this.zdr) return new Error('No provider that keeps nothing offers this model. Pick another model, or turn that setting off in Settings.');
    if (status === 400 && /context|too long|maximum/i.test(m)) { const e = new Error(m); e.overflow = true; return e; }
    return new Error(`OpenRouter error ${status}. ${m}`);
  }
}

export const phone = new PhoneEngine();
export const cloud = new CloudEngine();

export function engineFor(chat) {
  if (chat.kind === 'phone') return phone;
  if (chat.kind === 'cloud') return cloud;
  throw new Error('Unknown kind of chat');
}
