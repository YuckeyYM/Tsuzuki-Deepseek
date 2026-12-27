// Lets the app open with no internet, and gives Safari the two headers that let
// a phone model use more than one processor core (GitHub Pages can't send them).
const V = 'tsuzuki-13';
const KOKORO = 'kokoro-runtime-1.2.1'; // the downloaded voice's program stays here when the app gets a new version
const SHELL = ['./', 'app.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png',
  'js/app.js', 'js/continuity.js', 'js/engines.js', 'js/memory.js', 'js/session.js', 'js/store.js', 'js/text.js', 'js/voice.js', 'js/kokoro.js', 'js/kokoro-worker.js', 'js/lock.js', 'js/picture.js', 'js/scene.js', 'vendor/silhouettes/shapes.json', 'vendor/people/people.json'];
self.addEventListener('install', (e) => e.waitUntil(
  caches.open(V).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('tsuzuki-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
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
    const c = await caches.open(u.pathname.includes('/vendor/kokoro-1.2.1/') ? KOKORO : V), voice = u.pathname.endsWith('/js/kokoro-worker.js');
    const key = e.request.mode === 'navigate' ? './' : e.request;
    const hit = await c.match(key, { ignoreSearch: true });
    if (hit) return isolated(hit, voice);
    const r = await fetch(e.request);
    if (r.ok && r.status === 200) await c.put(key, r.clone()).catch(() => {});
    return isolated(r, voice);
  })());
});
