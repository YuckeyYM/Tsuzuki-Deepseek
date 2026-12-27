// Runs the Kokoro voice away from the screen, so the app stays quick while it works.
// Everything it needs is on the phone already. It may not talk to any other address.
const plain = self.fetch.bind(self);
self.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
  if (url.protocol !== 'blob:' && url.protocol !== 'data:' && url.origin !== location.origin) return Promise.reject(new Error('missing: ' + url.pathname.split('/').pop()));
  return plain(input, init);
};
// kokoro-js loops over a stream with "for await", which Safari can't do yet. Without this it hangs and never says why.
if (typeof ReadableStream === 'function' && !(Symbol.asyncIterator in ReadableStream.prototype)) {
  ReadableStream.prototype[Symbol.asyncIterator] = async function* () {
    const r = this.getReader();
    try { for (;;) { const { done, value } = await r.read(); if (done) return; yield value; } } finally { r.releaseLock(); }
  };
}
self.addEventListener('unhandledrejection', (e) => self.postMessage({ broken: String(e.reason?.message || e.reason) }));
const RUNTIME = new URL('../vendor/kokoro-1.2.1/', import.meta.url).href;
let tts;
const load = async () => {
  const { KokoroTTS, env } = await import('../vendor/kokoro-1.2.1/kokoro.web.js');
  env.wasmPaths = { mjs: RUNTIME + 'ort-wasm-simd-threaded.mjs', wasm: RUNTIME + 'ort-wasm-simd-threaded.wasm' };
  return KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'wasm' });
};
let line = Promise.resolve(); // one sentence at a time
self.onmessage = ({ data: { id, text, voice, speed } }) => {
  line = line.then(async () => {
    try {
      const voices = await (tts ||= load());
      if (!text) return self.postMessage({ id }); // only woken up
      const out = await voices.generate(text, { voice, speed });
      self.postMessage({ id, samples: out.audio, rate: out.sampling_rate }, [out.audio.buffer]);
    } catch (e) { self.postMessage({ id, error: String(e?.message || e) }); }
  });
};
