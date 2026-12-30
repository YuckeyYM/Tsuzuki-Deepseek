// Kokoro: a natural English voice that runs on the phone. Downloaded once, then it works with no internet.
// It only knows English, so Japanese stays with the phone's own voice.
const REPO = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/';
const REV = '1939ad2a8e416c0acfeecc08a694d14ef25f2231'; // exactly the version that was tested
const MODEL = 'onnx/model_quantized.onnx', MODEL_SIZE = 92361116, VOICE_SIZE = 522240;
const RUNTIME = ['kokoro.web.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].map((f) => new URL('../vendor/kokoro-1.2.1/' + f, import.meta.url).href);
export const VOICES = [
  ['af_heart', 'Heart', 'American woman'], ['af_bella', 'Bella', 'American woman'], ['am_michael', 'Michael', 'American man'], ['am_fenrir', 'Fenrir', 'American man'],
  ['bf_emma', 'Emma', 'British woman'], ['bm_george', 'George', 'British man'],
];
// The names kokoro-js and Transformers.js look for. sw.js keeps RUN over updates of the app.
const FILES = 'transformers-cache', TALK = 'kokoro-voices', RUN = 'kokoro-runtime-1.2.1';
const at = (f) => REPO + 'main/' + f;
export const SIZE = MODEL_SIZE + VOICES.length * VOICE_SIZE + 13.3e6;
export const canRun = typeof Worker === 'function' && typeof caches === 'object' && typeof WebAssembly === 'object';

/** The model is saved last, so if it is here, the rest is too. */
export async function has() {
  if (!canRun) return false;
  try { return !!(await (await caches.open(FILES)).match(at(MODEL))); } catch { return false; }
}

export async function download({ signal, onProgress = () => {} } = {}) {
  let done = 0;
  const save = async (cache, from, key, size) => {
    let r;
    try { r = await fetch(from, { signal, credentials: 'omit' }); } catch (e) { if (e.name === 'AbortError') throw e; throw new Error("I couldn't reach the download. Check your internet connection."); }
    if (!r.ok || !r.body) throw new Error(`The download answered with error ${r.status}.`);
    let got = 0;
    const count = new TransformStream({ transform(part, out) { got += part.byteLength; onProgress(done + got, SIZE); out.enqueue(part); } });
    const type = r.headers.get('content-type') || 'application/octet-stream';
    await cache.put(key, new Response(r.body.pipeThrough(count), { headers: { 'content-type': type, ...(size ? { 'content-length': String(size) } : {}) } }));
    if (size && got !== size) { await cache.delete(key); throw new Error('The download was cut off. Try again.'); }
    done += got;
  };
  const [run, talk, files] = await Promise.all([RUN, TALK, FILES].map((n) => caches.open(n)));
  for (const u of RUNTIME) await save(run, u, u);
  for (const [id] of VOICES) await save(talk, `${REPO}${REV}/voices/${id}.bin`, at(`voices/${id}.bin`), VOICE_SIZE);
  for (const f of ['config.json', 'tokenizer.json', 'tokenizer_config.json']) await save(files, `${REPO}${REV}/${f}`, at(f));
  await save(files, `${REPO}${REV}/${MODEL}`, at(MODEL), MODEL_SIZE);
}
export async function remove() {
  rest();
  await Promise.all([FILES, TALK, RUN].map((n) => caches.delete(n)));
}

// ---------------------------------------------------------------- speaking
export const GUARD = 'tsuzuki-deepseek-kokoro'; // still there at the next start = Safari closed the app while the voice was loading. Its own name, so Tsuzuki's own start isn't read as this one's
const PATIENCE = 45000; // then the phone's voice takes over
let worker = null, n = 0, idle = 0, late = 0;
const waiting = new Map();
/** Frees the memory. The next sentence starts it again. */
export function rest(why) {
  clearTimeout(idle); clearTimeout(late); worker?.terminate(); worker = null;
  localStorage.removeItem(GUARD);
  for (const w of waiting.values()) w.no(new Error(why || 'The Kokoro voice was stopped.'));
  waiting.clear();
}
/** Sentences are made one after another, so the clock runs for the one whose turn it is. */
const watch = () => { clearTimeout(late); if (waiting.size) late = setTimeout(() => rest('The Kokoro voice takes too long on this phone.'), PATIENCE); };
/** Starts the voice before there is something to say, because that takes a few seconds. */
export const warm = () => { if (!worker) say('').catch(() => {}); };
/** Makes the sound of one English sentence: { samples, rate }. */
export function say(text, voice, speed = 1) {
  clearTimeout(idle);
  if (!worker) {
    localStorage.setItem(GUARD, '1');
    worker = new Worker(new URL('./kokoro-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.broken) return rest("The Kokoro voice couldn't start.");
      const w = waiting.get(data.id); waiting.delete(data.id); watch();
      localStorage.removeItem(GUARD);
      if (!waiting.size) { clearTimeout(idle); idle = setTimeout(rest, 90000); }
      if (!data.error) return w?.ok(data);
      const e = new Error(/^missing|Could not locate|not found/i.test(data.error) ? "The Kokoro voice isn't complete on this phone. Delete it in Settings and download it again." : "The Kokoro voice couldn't start.");
      e.cause = data.error; w?.no(e); rest();
    };
    worker.onerror = (e) => { e.preventDefault?.(); rest("The Kokoro voice couldn't start."); };
  }
  return new Promise((ok, no) => {
    const id = ++n;
    waiting.set(id, { ok, no }); if (waiting.size === 1) watch(); worker.postMessage({ id, text, voice, speed });
  });
}
if (typeof addEventListener === 'function') addEventListener('pagehide', () => localStorage.removeItem(GUARD));
