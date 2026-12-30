// Runs the real sw.js with stand-ins for the browser's saved files and the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const code = readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), BASE = 'https://example.test/tsuzuki/';

function phone(saved = {}) {
  const boxes = new Map(), on = {}, net = { up: true, asked: [] }, abs = (q) => new URL(typeof q === 'string' ? q : q.url, BASE).href;
  const box = () => { const m = new Map(); return { m, keys: async () => [...m.keys()].map((url) => ({ url })), match: async (q) => m.get(abs(q))?.clone(), put: async (q, r) => { m.set(abs(q), r); }, addAll: async (l) => { for (const q of l) m.set(abs(q), new Response('new')); } }; };
  const caches = { keys: async () => [...boxes.keys()], open: async (n) => { if (!boxes.has(n)) boxes.set(n, box()); return boxes.get(n); }, delete: async (n) => boxes.delete(n) };
  for (const [n, files] of Object.entries(saved)) { const b = box(); for (const f of files) b.m.set(BASE + f, new Response('old ' + f)); boxes.set(n, b); }
  const self = { addEventListener: (k, f) => { on[k] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {} } };
  const fetch = async (q) => { net.asked.push(q.url); if (!net.up) throw new TypeError('offline'); return new Response('net'); };
  vm.runInNewContext(code, { self, caches, fetch, URL, Headers, Response, location: new URL(BASE), registration: { scope: BASE }, Request: class { constructor(u) { this.url = abs(u); } } });
  const wait = async (k) => { let p; on[k]({ waitUntil: (x) => { p = x; } }); await p; };
  const get = async (f) => { let p; on.fetch({ request: { url: BASE + f, method: 'GET', mode: 'cors' }, respondWith: (x) => { p = x; } }); return (await p).text(); };
  return { boxes, net, get, update: async () => { await wait('install'); await wait('activate'); } };
}
const ENGINE = ['vendor/wllama/index.min.js', 'vendor/wllama/wllama.wasm', 'vendor/wllama-2/index.min.js', 'vendor/wllama-2/single.wasm'];

test('another app on the same address keeps its saved files, and an older copy of this one goes', async () => {
  const p = phone({ 'tsuzuki-15': ['js/app.js'], 'deepseek-tsuzuki-15': ['js/app.js'], 'kokoro-runtime-1.2.1': ['vendor/kokoro-1.2.1/kokoro.web.js'] });
  await p.update(); p.net.up = false;
  assert.ok(p.boxes.has('tsuzuki-15'), 'Tsuzuki itself is not touched');
  assert.ok(!p.boxes.has('deepseek-tsuzuki-15'), 'an older copy of this app goes');
  assert.equal(await p.get('vendor/kokoro-1.2.1/kokoro.web.js'), 'old vendor/kokoro-1.2.1/kokoro.web.js', 'the downloaded voice is shared');
  assert.equal(await p.get('js/app.js'), 'new', 'the app itself is the new one');
});
test('the program of the phone models is saved apart from the app, after its first use', async () => {
  const p = phone(); await p.update();
  assert.equal(await p.get(ENGINE[1]), 'net');
  const at = [...p.boxes].filter(([, b]) => b.m.has(BASE + ENGINE[1])).map(([n]) => n);
  assert.equal(at.length, 1); assert.ok(at[0].startsWith('wllama-runtime-'));
  p.net.up = false; assert.equal(await p.get(ENGINE[1]), 'net');
});
test('an older program of the phone models and other apps: the first goes, the rest stays', async () => {
  const p = phone({ 'wllama-runtime-1.0': [ENGINE[0]], 'pronunciation-5': ['x.js'], 'transformers-cache': ['m.onnx'] });
  await p.update();
  assert.ok(!p.boxes.has('wllama-runtime-1.0')); assert.ok(p.boxes.has('pronunciation-5') && p.boxes.has('transformers-cache'));
});
