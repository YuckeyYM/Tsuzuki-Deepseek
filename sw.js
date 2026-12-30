// Lets the app open with no internet, and gives Safari the two headers that let
// a phone model use more than one processor core (GitHub Pages can't send them).
// The name starts with "deepseek-", not "tsuzuki-": a phone can hold both this app and
// Tsuzuki, they live on the same address, and each one deletes the caches it made when it
// updates. With the same prefix they would delete each other's. The voice and the phone
// models keep their own names on purpose, so a download serves whichever app asks for it.
const V = 'deepseek-tsuzuki-21';
const OURS = 'deepseek-tsuzuki-';
const KOKORO = 'kokoro-runtime-1.2.1'; // the downloaded voice's program stays here when the app gets a new version
const WLLAMA = 'wllama-runtime-4.1.0-2.3.7'; // so does the program of the phone models. Change this name when a file in vendor/wllama or vendor/wllama-2 changes
const isWllama = (path) => /\/vendor\/wllama(-2)?\//.test(path);
const homeOf = (path) => (path.includes('/vendor/kokoro-1.2.1/') ? KOKORO : isWllama(path) ? WLLAMA : V);
const SHELL = ['./', 'app.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png',
  'js/app.js', 'js/continuity.js', 'js/engines.js', 'js/memory.js', 'js/session.js', 'js/store.js', 'js/text.js', 'js/voice.js', 'js/kokoro.js', 'js/kokoro-worker.js', 'js/lock.js', 'js/picture.js', 'js/scene.js', 'vendor/silhouettes/shapes.json', 'vendor/people/people.json'];
self.addEventListener('install', (e) => e.waitUntil(
  caches.open(V).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) {
    const oldApp = k.startsWith(OURS) && k !== V, oldWllama = k.startsWith('wllama-runtime-') && k !== WLLAMA;
    if (oldApp || oldWllama) await caches.delete(k);
  }
  await self.clients.claim();
})()));
const isolated = (r, voice) => {
  if (!r || r.status === 0 || r.type === 'opaque') return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  // The page's own rules don't reach a worker, so the voice gets them here: it may only talk to this address.
  if (voice) h.set('Content-Security-Policy', "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:");
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
};
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(homeOf(u.pathname)), voice = u.pathname.endsWith('/js/kokoro-worker.js');
    const key = e.request.mode === 'navigate' ? './' : e.request;
    const hit = await c.match(key, { ignoreSearch: true });
    if (hit) return isolated(hit, voice);
    const r = await fetch(e.request);
    if (r.ok && r.status === 200) await c.put(key, r.clone()).catch(() => {});
    return isolated(r, voice);
  })());
});
