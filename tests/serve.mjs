// Serves the app the way GitHub Pages does: under a folder, with no special headers.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm', png: 'image/png', webmanifest: 'application/manifest+json', txt: 'text/plain' };
export const serve = (port) => new Promise((ok) => { const s = http.createServer((q, r) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (!p.startsWith('/tsuzuki/')) { r.writeHead(404); return r.end(); }
  p = path.normalize(path.join(root, p.slice(9) || 'index.html'));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': T[p.split('.').pop()] || 'application/octet-stream', 'content-length': fs.statSync(p).size }); fs.createReadStream(p).pipe(r);
}); s.listen(port, () => ok(s)); });
if (process.argv[1] === fileURLToPath(import.meta.url)) serve(+process.argv[2] || 8123).then(() => console.log('http://localhost:8123/tsuzuki/'));
