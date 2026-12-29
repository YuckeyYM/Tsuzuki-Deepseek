// Voice typing (speech to text) and reading answers aloud (text to speech).
// Reading aloud uses the voices built into the phone, so the text stays on it.
// OpenRouter chats may use OpenRouter's voices instead: then the text goes to OpenRouter.
// Voice typing uses the browser's speech recognition: Safari may send the sound to Apple for it.

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]/;
const synth = globalThis.speechSynthesis;
const Rec = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
export const canSpeak = !!synth && typeof globalThis.SpeechSynthesisUtterance === 'function';
export const canListen = typeof Rec === 'function';
export const canPlay = typeof Ctx === 'function';

// ------------------------------------------------------------ plain text
/** Turns a model's Markdown into short pieces to read, each with its language ('en' or 'ja'). */
export function speakable(md) {
  const s = String(md || '')
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' ')
    .replace(/```[\s\S]*?(```|$)/g, ' ')            // code is not read out
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')    // a link: read its words
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*(?:[-*•・]|\d+[.)])[ \t]+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*/g, '$1$2')
    .replace(/[*#>|~]+/g, ' ')
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' ');
  const out = [];
  for (let line of s.split(/\n+/)) {
    // A heading or list item has no full stop. Give it one, so the voice pauses there.
    line = line.trim();
    if (line && !/[.!?。！？:;,、…"”」』)]$/.test(line)) line += CJK.test(line) ? '。' : '.';
    for (let t of line.split(/(?<=[.!?。！？])\s+|(?<=[。！？])/)) {
      t = t.replace(/\s+/g, ' ').trim();
      if (!/[\p{L}\p{N}]/u.test(t)) continue;
      const lang = CJK.test(t) ? 'ja' : 'en';
      const last = out[out.length - 1];
      // Very short pieces sound choppy on their own, so they join the one before.
      const short = lang === 'ja' ? 6 : 12; // Japanese says more in fewer characters
      if (last && last.lang === lang && (t.length < short || last.text.length < short) && last.text.length + t.length < 160) last.text += (lang === 'ja' ? '' : ' ') + t;
      else out.push({ text: t, lang });
    }
  }
  return out;
}

// ------------------------------------------- a text that is still being written
const bell = () => { let go, p = new Promise((r) => { go = r; }); return { wait: () => p, ring() { const g = go; p = new Promise((r) => { go = r; }); g(); } }; };
/** An answer that is still being written. push() gets everything so far, end() the finished text. */
export function growing() {
  const b = bell();
  return { text: '', done: false, wait: b.wait, push(t) { this.text = String(t).trimStart(); b.ring(); }, end(t) { if (t != null) this.text = String(t).trimStart(); this.done = true; b.ring(); } };
}
const tooShort = (p) => p.text.length < (p.lang === 'ja' ? 6 : 12);
/** How much of an unfinished text can be read already: whole sentences, and nothing inside code or a link. */
function whole(t) {
  const ends = [...t.matchAll(/\n|[.!?][*_"”’)]*(?=\s)|[。！？]/g)].map((m) => m.index + m[0].length).reverse();
  for (const n of ends) {
    const part = t.slice(0, n), line = part.slice(part.lastIndexOf('\n') + 1);
    if (part.split('```').length % 2 === 0 || line.split('`').length % 2 === 0 || /\[[^\]]*$|\]\([^)]*$/.test(line) || /^\s*\d+[.)]$/.test(line)) continue;
    const pieces = speakable(part);
    if (!pieces.length || !tooShort(pieces.at(-1))) return n; // a very short end waits for the next sentence
  }
  return 0;
}
/** Hands out the sentences of a text one by one, also while it is still being written. */
export class Reader {
  constructor(src, used = '', first = []) { this.src = typeof src === 'string' ? { text: src, done: true } : src; this.used = used; this.line = first; this.closed = false; }
  /** The next piece, null at the end, or undefined when it isn't written yet. */
  peek() {
    if (this.closed) return null;
    if (this.line.length) return this.line[0];
    const { text, done } = this.src;
    if (!text.startsWith(this.used)) { if (done) return null; this.used = ''; } // the model started over
    const rest = text.slice(this.used.length), n = done ? rest.length : whole(rest);
    if (n) { this.used += rest.slice(0, n); this.line = speakable(rest.slice(0, n)); }
    return this.line[0] || (done ? null : undefined);
  }
  take() { const p = this.peek(); if (p) this.line.shift(); return p; }
  back(...pieces) { this.line.unshift(...pieces); }
  async next() { while (this.peek() === undefined) await this.src.wait(); return this.take(); }
  /** Another voice goes on from here, starting with these pieces. */
  handOver(pieces) { this.closed = true; return new Reader(this.src, this.used, [...pieces, ...this.line]); }
}
const readerOf = (x) => (x instanceof Reader ? x : new Reader(x));

/** Cuts a long first sentence at a comma, so the first sound is there sooner. */
function opening(p) {
  const [long, least] = p.lang === 'ja' ? [45, 12] : [110, 35];
  const at = p.text.length > long ? p.text.slice(least).search(p.lang === 'ja' ? /、/ : /[,;:] /) : -1, cut = at + least + 1;
  return at < 0 || p.text.length - cut < 10 ? [p] : [{ ...p, text: p.text.slice(0, cut).trim() }, { ...p, text: p.text.slice(cut).trim() }];
}
/** Pieces for OpenRouter voices: one sentence first, so it starts soon, then bigger ones, so the voice flows better. */
export function chunks(reader) {
  let i = 0;
  return async () => {
    let p = await reader.next(); if (!p) return null;
    if (!i) { const [a, b] = opening(p); p = a; if (b) reader.back(b); }
    const max = (p.lang === 'ja' ? [0, 80, 200] : [0, 160, 450])[Math.min(i++, 2)]; // Japanese takes longer to say
    let text = p.text;
    for (let q; (q = reader.peek()) && q.lang === p.lang && text.length + q.text.length < max;) { reader.take(); text += (p.lang === 'ja' ? '' : ' ') + q.text; }
    return { text, lang: p.lang };
  };
}
/** Has the sound of up to `most` pieces made ahead of the one that is playing. make() may give nothing for a piece that needs no sound made. */
class Ahead {
  constructor(next, make, most) { this.q = []; this.b = bell(); this.over = this.off = false; this.#run(next, make, most); }
  async #run(next, make, most) {
    try {
      while (!this.off) {
        if (this.q.length >= 8 || this.q.filter((p) => p.sound).length >= most) { await this.b.wait(); continue; }
        const p = await next(); if (!p || this.off) break;
        const sound = make(p); sound?.catch(() => {}); this.q.push({ ...p, sound }); this.b.ring();
      }
    } finally { this.over = true; this.b.ring(); }
  }
  async next() { while (!this.q.length && !this.over && !this.off) await this.b.wait(); if (this.off) return null; const p = this.q.shift(); this.b.ring(); return p || null; }
  stop() { this.off = true; this.b.ring(); }
}

/** Kokoro cuts off very long sentences, so those are split at a comma or a space. */
export function shorten(pieces, max = 250) {
  return pieces.flatMap((p) => {
    const out = []; let t = p.text;
    while (p.lang === 'en' && t.length > max) {
      const head = t.slice(0, max), comma = Math.max(...[', ', '; ', ': '].map((x) => head.lastIndexOf(x)));
      const cut = comma > max / 3 ? comma + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : max;
      out.push({ ...p, text: t.slice(0, cut).trim() }); t = t.slice(cut).trim();
    }
    return t ? [...out, { ...p, text: t }] : out;
  });
}

/** Joins what the recognizer heard. Safari sometimes repeats everything so far as a new piece. */
export function joinHeard(pieces) {
  let out = '';
  for (const p of pieces) {
    const t = String(p || '').trim(); if (!t) continue;
    const lo = out.toLowerCase(), lt = t.toLowerCase();
    if (out && lt.startsWith(lo)) out = t;
    else if (out && lo.endsWith(lt)) continue;
    else out = out ? out + glue(out, t) + t : t;
  }
  return out;
}
const glue = (a, b) => (CJK.test(a.slice(-1)) || CJK.test(b[0]) ? '' : ' ');
/** Adds dictated text after what is already in the box. */
export const addTo = (before, heard) => (!heard ? before : !before.trim() ? heard : before.replace(/\s+$/, '') + glue(before.trim(), heard) + heard);

// ---------------------------------------------------------------- voices
// Joke voices that come with Apple systems. They are never picked on their own.
const ODD = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i;
const listeners = new Set();
export const onVoices = (fn) => listeners.add(fn);
synth?.addEventListener?.('voiceschanged', () => listeners.forEach((f) => f()));

// Old voices that sound robotic next to the newer ones.
const OLD = /^(Fred|Junior|Ralph|Kathy|Princess|Vicki|Victoria|Agnes|Bruce)\b/i;
// Voices that sound natural, as long as nothing better (Premium, Enhanced, Siri) is on the phone.
const GOOD = /^(Ava|Zoe|Allison|Evan|Nathan|Noelle|Tom|Susan|Samantha|Alex|Daniel|Karen|Serena|Kate|Oliver|Kyoko|Otoya|Hattori|O-ren)\b/i;
const rank = (v) => (v.localService ? 8 : 0) + (/premium/i.test(v.name) ? 4 : /enhanced|siri|natural|neural/i.test(v.name) ? 3 : 0)
  + (GOOD.test(v.name) ? 2 : 0) + (/^(en-US|ja-JP)$/i.test(v.lang.replace('_', '-')) ? 1 : 0) + (v.default ? 0.5 : 0)
  - (OLD.test(v.name) ? 3 : 0) - (ODD.test(v.name) ? 20 : 0);
/** The phone's voices for 'en' or 'ja', best first. Online voices send the text to the browser's maker. */
export function voices(lang) {
  if (!canSpeak) return [];
  return synth.getVoices().filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang)).sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
}
function voiceFor(lang, uri, localOnly) {
  const list = voices(lang).filter((v) => !localOnly || v.localService);
  return list.find((v) => v.voiceURI === uri) || list[0] || null;
}

// ----------------------------------------------------------- reading out
let run = 0, now = null; // now: { id } while something is being read
let source = null, stopper = null; // for OpenRouter voices and Kokoro
const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older Safari */ } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The way out for sound. On an iPhone it can stop by itself after a reading, after voice typing or when another app makes a sound:
// it then says "interrupted", or still "running" with a clock that stands still (WebKit bugs 263627, 276016, 283419), and stays silent.
// So every tap that leads to a reading gets a fresh one, and nothing is played before its clock moves.
let ctx = null, born = 0, idle = 0;
const audio = () => { if (!ctx) { ctx = new Ctx(); born = Date.now(); } return ctx; };
const shut = (c) => { try { c?.close?.()?.catch?.(() => {}); } catch { /* already closed */ } };
const wake = (c) => { try { c.resume?.()?.catch?.(() => {}); } catch { /* it is checked by its clock */ } };
const renew = () => { const old = ctx; ctx = null; shut(old); return audio(); };
/** Nothing is being read any more: gives the sound back to the phone, so the next reading starts like the first one. */
function quiet() { clearTimeout(idle); const old = ctx; ctx = null; shut(old); session('auto'); }
const rest = () => { clearTimeout(idle); idle = setTimeout(quiet, 1000); idle.unref?.(); }; // earphones still play the last word for a moment
/** Turns a sound file into sound. It has nothing to do with the way out, so that can be replaced meanwhile. */
let dec = null; const Off = globalThis.OfflineAudioContext;
const decoder = () => (Off ? (dec ||= new Off(1, 1, 44100)) : audio());
/** Does its clock move? "running" alone is not enough. */
async function moving(c, ms) {
  const from = c.currentTime, end = Date.now() + ms;
  do { await sleep(25); if (c.state === 'running' && c.currentTime > from) return true; } while (Date.now() < end);
  return false;
}
/** A way out that really runs, or null when the phone gives none. */
async function output(gone, note) {
  const c = audio(); if (c.state !== 'running') wake(c);
  if (await moving(c, c.state === 'running' ? 300 : 1200) || gone()) return c;
  if (note) note.fixes = (note.fixes || 0) + 1;
  await Promise.race([Promise.resolve(c.suspend?.()).catch(() => {}), sleep(300)]); wake(c); // iOS may never answer
  if (await moving(c, 1000) || gone()) return c;
  const n = renew(); wake(n);
  return (await moving(n, 2000)) || gone() ? n : null;
}

// How long the last readings with an OpenRouter voice took to start. Only times, no text, and only while the app is open.
const times = []; let tapped = 0;
const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
export const voiceTimes = () => times.map((t) => {
  const at = (x) => (x ? secs(x - t.from) : 'never');
  return `${t.clock}: first words ${at(t.words)}, sentence ready ${at(t.asked)}, sound received ${at(t.got)}, sound started ${at(t.heard)}`
    + (t.gap >= 300 ? `, longest pause ${secs(t.gap)}` : '') + (t.fixes ? `, sound output restarted ${t.fixes}x` : '') + (t.failed ? ', then the phone voice' : '');
});
const changed = new Set();
export const onSpeaking = (fn) => changed.add(fn);
const tell = () => changed.forEach((f) => f(now?.id ?? null));
export const speakingId = () => now?.id ?? null;
/** Safari only lets a page make sound after a tap. Call this inside a tap (tap: true), before reading out later on. */
let unlocked = false;
export function unlock(tap = false) {
  if (canSpeak && !unlocked) {
    unlocked = true;
    const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u);
  }
  if (tap) tapped = Date.now();
  if (canPlay) {
    try {
      if (tap) clearTimeout(idle);
      const c = tap && !now && ctx && Date.now() - born > 1000 ? renew() : audio(); if (c.state !== 'running') wake(c);
      const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start(0);
    } catch { /* no sound yet, so nothing to unlock */ }
  }
}

export function stopSpeaking() {
  run++;
  stopper?.(); stopper = null;
  try { source?.stop(); } catch { /* already over */ }
  source = null;
  if (canSpeak && (synth.speaking || synth.pending)) synth.cancel();
  if (now) { now = null; rest(); tell(); }
}

/**
 * Reads text aloud, one sentence at a time (Safari sometimes stops after the first one of a long text).
 * The text may be a growing() one: then it starts with the first sentence that is ready.
 * natural(text) may make the sound of an English sentence ({ samples, rate }). If it fails, the phone's voice goes on from there.
 */
export async function speak(text, { id = null, rate = 1, voiceEn = '', voiceJa = '', localOnly = false, natural = null, onTrouble } = {}) {
  if (!canSpeak) throw new Error('This browser cannot read aloud.');
  stopSpeaking();
  const mine = ++run;
  if (!canPlay) natural = null;
  const reader = readerOf(text);
  if (reader.peek() === null) return;
  now = { id }; tell();
  clearTimeout(idle); session('playback');
  const make = (p) => {
    if (!natural || p.lang !== 'en') return null;
    const k = ['kokoro', voiceEn, rate, p.text].join('|');
    return cache.has(k) ? Promise.resolve(cache.get(k)) : natural(p.text).then(({ samples, rate: hz }) => {
      const b = audio().createBuffer(1, samples.length, hz); b.copyToChannel(samples, 0); keep(k, b); return b;
    });
  };
  let first = true;
  const next = async () => {
    const p = await reader.next(); if (!p || !natural) return p;
    const [a, ...more] = (first ? opening(p) : [p]).flatMap((x) => shorten([x])); first = false;
    reader.back(...more); return a;
  };
  const line = new Ahead(next, make, 1); // the next English one is made ahead, also while Japanese is read
  stopper = () => line.stop();
  await new Promise((r) => setTimeout(r, 80)); // speaking right after cancel() is sometimes dropped
  // Safari fills in its list of voices a moment after the page opens.
  if (!synth.getVoices().length) await new Promise((r) => { const t = setTimeout(r, 1500); synth.addEventListener?.('voiceschanged', () => { clearTimeout(t); r(); }, { once: true }); });
  try {
    for (let p; mine === run && (p = await line.next());) {
      if (p.sound && natural) {
        try {
          const buf = await p.sound;
          if (mine !== run) return;
          await play(buf, () => mine !== run);
          continue;
        } catch (e) { if (mine !== run) return; natural = null; onTrouble?.(e); }
      }
      await sayOne(p, { rate, uri: p.lang === 'ja' ? voiceJa : voiceEn, localOnly }, () => mine !== run);
    }
  } finally {
    line.stop();
    if (mine === run) { now = null; stopper = null; rest(); tell(); }
  }
}
function sayOne(p, { rate, uri, localOnly }, gone) {
  return new Promise((ok) => {
    const u = new SpeechSynthesisUtterance(p.text);
    const v = voiceFor(p.lang, uri, localOnly);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = p.lang === 'ja' ? 'ja-JP' : 'en-US';
    u.rate = rate;
    let done = false, started = false;
    const end = () => { if (done) return; done = true; clearInterval(watch); ok(); };
    u.onstart = () => { started = true; };
    u.onend = end; u.onerror = end;
    // Safari now and then never says a sentence has ended. Move on when it has clearly stopped,
    // or after a generous time for the sentence's length.
    const limit = Date.now() + 5000 + (p.text.length * (p.lang === 'ja' ? 260 : 110)) / rate;
    let quiet = 0;
    const watch = setInterval(() => {
      if (gone()) return end();
      quiet = synth.speaking || synth.pending ? 0 : quiet + 1;
      if ((started && quiet >= 3) || Date.now() > limit) end();
    }, 250);
    synth.speak(u);
  });
}

// ------------------------------------------------------ OpenRouter voices
const OR = 'https://openrouter.ai/api/v1';
/** Good ones to start with, each with a voice for English and one for Japanese. */
export const PICKS = [
  { id: 'google/gemini-3.8-flash-tts', en: 'Kore', ja: 'Kore', note: 'Very natural. One voice speaks both English and Japanese. About 2 to 3 cents per 1,000 characters.' },
  { id: 'elevenlabs/eleven-flash-v2.5', en: 'sarah', ja: 'sarah', note: 'Very natural, and quick to start. 4 cents per 1,000 characters.' },
  { id: 'hexgrad/kokoro-82m', en: 'af_heart', ja: 'jf_alpha', note: 'Good, and the cheapest: 0.1 cents per 1,000 characters. English and Japanese have separate voices.' },
];
let list = null;
/** OpenRouter's speech models that this app can play. The list is public, so no key is sent. */
export async function cloudVoices() {
  if (list) return list;
  let r;
  try { r = await fetch(OR + '/audio/speech/models', { credentials: 'omit' }); } catch { throw new Error("I couldn't reach OpenRouter."); }
  if (!r.ok) throw new Error(`OpenRouter answered with error ${r.status}.`);
  list = ((await r.json()).data || []).map((m) => {
    const sp = m.output_modalities?.find((o) => o.type === 'speech')?.supported_parameters || {};
    const formats = sp.response_format?.values || ['mp3'];
    return { id: m.id, name: m.name || m.id, voices: sp.voice?.values || [], format: formats.includes('mp3') ? 'mp3' : formats.includes('wav') ? 'wav' : null,
      speed: 'speed' in sp, instructions: 'instructions' in sp };
  }).filter((m) => m.format && m.voices.length);
  return list;
}

const cache = new Map(); // what was already made or bought stays here for a while, so Listen again costs nothing
const keep = (k, buf) => { cache.set(k, buf); if (cache.size > 40) cache.delete(cache.keys().next().value); };
function trouble(status, j, zdr) {
  const m = String(j?.error?.message || '').slice(0, 160);
  if (status === 401) return new Error("OpenRouter doesn't accept your key.");
  if (status === 402) return new Error('Your OpenRouter credit or key limit is used up.');
  if (status === 404 && zdr) return new Error('No company that keeps nothing offers this voice.');
  if (status === 429) return new Error('OpenRouter is busy right now.');
  return new Error(`OpenRouter couldn't read this aloud (error ${status}). ${m}`.trim());
}
/** Longest waits in milliseconds, so a request that never returns can't keep the voice quiet: then the phone's voice goes on. */
export const limits = { sound: 30000, list: 6000 };
const within = (work, ms, problem) => { let t; return Promise.race([work, new Promise((_, no) => { t = setTimeout(() => no(new Error(problem)), ms); })]).finally(() => clearTimeout(t)); };
const fetchAudio = (p, o, signal) => within(getAudio(p, o, signal), limits.sound, 'The OpenRouter voice took too long.');
async function getAudio(p, o, signal) {
  const voice = p.lang === 'ja' ? o.voiceJa : o.voiceEn;
  const k = [o.model, voice, o.rate, p.text].join('|');
  if (cache.has(k)) return cache.get(k);
  const body = { model: o.model, input: p.text, voice, response_format: o.info.format };
  if (o.rate !== 1) {
    if (o.info.speed) body.speed = o.rate;
    else if (o.info.instructions) body.instructions = o.rate < 1 ? 'Speak slowly and clearly.' : 'Speak a little faster than usual.';
  }
  if (o.zdr) body.provider = { zdr: true, data_collection: 'deny' };
  let r;
  try {
    r = await fetch(OR + '/audio/speech', { method: 'POST', signal, credentials: 'omit',
      headers: { Authorization: 'Bearer ' + o.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) { if (e.name === 'AbortError') throw e; throw new Error("I couldn't reach OpenRouter."); }
  if (!r.ok) throw trouble(r.status, await r.json().catch(() => null), o.zdr);
  const buf = await decoder().decodeAudioData(await r.arrayBuffer());
  keep(k, buf);
  return buf;
}
/** Plays a sound from `at` seconds on. Tells whether it came to its end, and how far it came. */
function clip(c, buf, at, gone, heard) {
  return new Promise((ok) => {
    const s = c.createBufferSource(), from = c.currentTime;
    s.buffer = buf; s.connect(c.destination);
    let done = false, seen = from, still = 0;
    const end = (all) => { if (done) return; done = true; clearInterval(watch); if (source === s) source = null; if (all && !gone()) heard?.(); ok({ all, at: Math.max(at, at + seen - from - 0.2) }); };
    s.onended = () => end(true); source = s; s.start(0, at);
    const watch = setInterval(() => {
      if (gone()) return end(true);
      const t = c.currentTime;
      if (t > seen) { seen = t; still = 0; heard?.(); if (t - from > buf.duration - at + 1) end(true); } // now and then iOS forgets to say that it ended
      else if (++still >= 10) { s.onended = null; try { s.stop(); } catch { /* it never ran */ } end(false); } // the phone stopped the sound
    }, 100);
  });
}
/** Plays a whole sound. When the phone stops it on the way, it goes on from there. */
async function play(buf, gone, note, heard) {
  for (let at = 0, tries = 0; tries < 4; tries++) {
    const c = await output(gone, note); if (gone()) return;
    if (!c) break;
    const r = await clip(c, buf, at, gone, heard); if (r.all) return;
    at = r.at;
  }
  throw new Error("The sound didn't start on this phone.");
}
/**
 * Reads text with an OpenRouter voice. The text may be a growing() one. The next two pieces are fetched while one plays.
 * If it fails, the error says how many pieces were played (e.played) and has what is left (e.rest), so the phone's voice can go on from there.
 */
export async function speakCloud(text, { id = null, key, model, voiceEn, voiceJa, rate = 1, zdr = true } = {}) {
  if (!canPlay) throw Object.assign(new Error('This browser cannot play sound.'), { played: 0, rest: text });
  stopSpeaking();
  const mine = ++run;
  const reader = readerOf(text);
  if (reader.peek() === null) return;
  const ac = new AbortController();
  let line = null, p = null, played = 0, last = 0;
  const t = { clock: new Date().toTimeString().slice(0, 5), from: tapped && Date.now() - tapped < 6e5 ? tapped : Date.now(), words: Date.now() }; tapped = 0;
  times.push(t); if (times.length > 6) times.shift();
  const heard = () => { const at = Date.now(); t.heard ||= at; if (last) { t.gap = Math.max(t.gap || 0, at - last); last = 0; } };
  now = { id }; stopper = () => { ac.abort(); line?.stop(); }; tell();
  clearTimeout(idle); session('playback');
  try {
    const info = (await within(cloudVoices(), limits.list, 'No list').catch(() => [])).find((m) => m.id === model) || { format: 'mp3', speed: false, instructions: false };
    if (mine !== run) return;
    const o = { key, model, voiceEn, voiceJa, rate, zdr, info };
    line = new Ahead(chunks(reader), (x) => {
      t.asked ||= Date.now(); const sound = fetchAudio(x, o, ac.signal); sound.then(() => { t.got ||= Date.now(); }, () => {}); return sound;
    }, 2);
    while ((p = await line.next())) {
      const buf = await p.sound;
      if (mine !== run) return;
      await play(buf, () => mine !== run, t, heard);
      if (mine !== run) return;
      played++; last = Date.now();
    }
  } catch (e) {
    if (e.name === 'AbortError' || mine !== run) return;
    t.failed = true;
    const left = [p, ...(line?.q || [])].filter(Boolean).map((x) => ({ text: x.text, lang: x.lang }));
    e.played = played; e.rest = reader.handOver(left); ac.abort(); throw e;
  } finally {
    line?.stop();
    if (mine === run) { now = null; stopper = null; rest(); tell(); }
  }
}

// ----------------------------------------------------------- voice typing
/**
 * Starts listening. onText(text) gets everything heard so far, again and again.
 * onEnd(problem) comes once at the end: problem is '' or a sentence for the person.
 * Returns { stop() } to finish and keep the text, and { cancel() } to finish and ignore what comes after.
 */
export function listen({ lang = 'en-US', onText, onEnd }) {
  if (!canListen) { onEnd?.("Voice typing doesn't work in this browser. Tap the message box and use the microphone on the keyboard."); return { stop() {}, cancel() {} }; }
  stopSpeaking(); quiet(); // so it doesn't hear its own voice, and the microphone gets the sound to itself
  const r = new Rec();
  r.lang = lang; r.interimResults = true; r.continuous = true; r.maxAlternatives = 1;
  let off = false, problem = '', heard = '', timer = 0, hard = 0;
  const finish = () => { if (off) return; off = true; clearTimeout(timer); clearTimeout(hard); session('auto'); onEnd?.(problem, heard); };
  // stop() lets the last words come in. Some browsers then never say they have ended, so it gives up after a moment.
  const end = () => {
    try { r.stop(); } catch { /* already stopped */ }
    clearTimeout(hard); hard = setTimeout(() => { try { r.abort(); } catch { /* already stopped */ } finish(); }, 1500);
  };
  // Stops by itself after a pause, the way the keyboard's microphone does.
  const wait = (ms) => { clearTimeout(timer); timer = setTimeout(end, ms); };
  r.onresult = (e) => {
    if (off) return;
    heard = joinHeard([...e.results].map((x) => x[0]?.transcript || ''));
    onText?.(heard); wait(4000);
  };
  r.onerror = (e) => {
    problem = {
      'not-allowed': "The app isn't allowed to use the microphone. Allow the microphone for this site in Safari's settings, then try again.",
      'service-not-allowed': "Voice typing isn't available here. Tap the message box and use the microphone on the keyboard.",
      'audio-capture': 'No microphone was found.',
      network: 'Voice typing needs the internet in this browser. Use the microphone on the keyboard instead.',
      'language-not-supported': 'Voice typing does not know this language here.',
    }[e.error] || (e.error === 'no-speech' || e.error === 'aborted' ? '' : `Voice typing stopped (${e.error}).`);
  };
  r.onend = finish;
  try { r.start(); wait(8000); } catch (e) { off = true; onEnd?.(e.message || String(e), ''); }
  return {
    stop() { if (!off) end(); },
    cancel() { if (off) return; problem = ''; off = true; clearTimeout(timer); clearTimeout(hard); try { r.abort(); } catch { /* already stopped */ } session('auto'); onEnd?.('', heard); },
  };
}
