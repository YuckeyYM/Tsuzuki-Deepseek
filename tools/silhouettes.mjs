// Makes vendor/silhouettes/shapes.json from Microsoft's Fluent Emoji (high contrast, MIT) and the words of emojibase-data (MIT).
// Only for changing the set of silhouettes. The app itself has no build step.
//   npm i @iconify-json/fluent-emoji-high-contrast emojibase-data svgpath   (in another folder)
//   node tools/silhouettes.mjs /that/folder/node_modules
// tools/picks.txt holds what a browser saw in each shape in turn (s: its first outline, c: the same but cut out, else the outlines it needs). To look again after a change, add "look" at the end (needs playwright and CHROME).
import fs from 'node:fs'; import { createRequire } from 'node:module';
const PICKS = new URL('picks.txt', import.meta.url), look = process.argv[3] === 'look';
const need = createRequire(process.argv[2].replace(/\/?$/, '/')), svgpath = need('svgpath');
const SET = '@iconify-json/fluent-emoji-high-contrast/', { icons } = need(SET + 'icons.json'), chars = need(SET + 'chars.json');
const words = (l) => new Map(need(`emojibase-data/${l}/compact.json`).map((e) => [plain(e.hexcode), e]));
const plain = (hex) => hex.toLowerCase().split('-').filter((x) => x !== 'fe0f').join('-');
const en = words('en'), ja = words('ja');
// No signs, clock faces, blood types and other things that explain nothing as a picture; no separate men and women.
const SKIP = /^(keycap|input-|flag-|.*-(thirty|oclock)$|.*-button.*|radio|white-|black-|red-(circle|square)|(orange|yellow|green|blue|purple|brown)-(circle|square)|(large|small)-|japanese-.*button|copyright|registered|trade-mark|curly-loop|double-curly|part-alternation|wavy-dash|heavy-|medium-|.*-(suit)$|mahjong)/;
const KEEP = /^(white-(flag|cane|hair)|black-(cat|bird))/;
const n = (x) => +x.toFixed(1);
const out = {}, left = [];
for (const [hex, name] of Object.entries(chars)) {
  const k = plain(hex), body = icons[name]?.body;
  if (!body || (SKIP.test(name) && !KEEP.test(name))) continue;
  if (/-200d-264[02]/.test(k) || (/^1f46[89]-200d/.test(k) && en.has(k.replace(/^1f46[89]/, '1f9d1')))) continue; // the app uses the neutral person
  if (/<(mask|use|rect|circle)|stroke|transform|style=/.test(body)) { left.push(name); continue; }
  // Every outline starts with a plain M, so the app can cut the shape into outlines and fill each one.
  const ds = [...body.replace(/<clipPath[\s\S]*?<\/clipPath>/g, '').matchAll(/<path([^>]*)>/g)].map(([, a]) => {
    const d = svgpath(a.match(/ d="([^"]+)"/)[1]).abs().iterate((s) => [s.map((v, i) => (i ? n(v) : v))]).rel().iterate((s, i, x, y) => (s[0] === 'm' ? [['M', n(s[1] + x), n(s[2] + y)]] : [s])).round(1).toString();
    return (a.includes('evenodd') ? '!' : '') + d;
  });
  if (!ds.length) { left.push(name); continue; }
  const tags = (e) => [...new Set([e?.label, ...(e?.tags || [])].filter(Boolean).map((t) => t.toLowerCase()))].join(',');
  out[k] = { name, group: en.get(k)?.group, ds, words: [tags(en.get(k)) || name.replace(/-/g, ' '), tags(ja.get(k))] };
}
// A browser fills the outlines and looks at them: which ones are needed for the solid shape, and is it more than a blob?
let seen = {};
if (look) {
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] }), page = await b.newPage();
seen = await page.evaluate((all) => {
  const N = 256, cv = new OffscreenCanvas(N, N), g = cv.getContext('2d', { willReadFrequently: true });
  const paint = (d, rule) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, N, N); g.setTransform(N / 32, 0, 0, N / 32, 0, 0); g.fill(new Path2D(d), rule); const px = g.getImageData(0, 0, N, N).data, m = new Uint8Array(N * N); let a = 0; for (let i = 0; i < m.length; i++) if (px[i * 4 + 3] > 127) { m[i] = 1; a++; } return [m, a]; };
  const hull = (m) => { const P = []; for (let y = 0; y < N; y++) { let l = -1, r = -1; for (let x = 0; x < N; x++) if (m[y * N + x]) { if (l < 0) l = x; r = x; } if (l >= 0) P.push([l, y], [r + 1, y], [l, y + 1], [r + 1, y + 1]); }
    P.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const half = (Q) => { const h = []; for (const p of Q) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (p[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (p[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
    const H = [...half(P), ...half([...P].reverse())]; let a = 0; H.forEach((p, i) => { const q = H[(i + 1) % H.length]; a += p[0] * q[1] - q[0] * p[1]; }); return Math.abs(a) / 2; };
  const out = {};
  for (const [k, { ds }] of Object.entries(all)) {
    const subs = ds.flatMap((d) => d.replace('!', '').split(/(?=M)/)).map((d, i) => [i, ...paint(d)]).filter(([, , a]) => a > 20 && a < N * N * 0.995).sort((x, y) => y[2] - x[2]);
    const sum = new Uint8Array(N * N), keep = []; let area = 0;
    for (const [d, m] of subs) { let more = 0; for (let i = 0; i < m.length; i++) if (m[i] && !sum[i]) more++; if (more > 60) { keep.push(d); for (let i = 0; i < m.length; i++) sum[i] |= m[i]; area += more; } }
    out[k] = { keep, solidity: area / (hull(sum) || 1) };
  }
  return out;
}, out);
await b.close();
}
// 'solid': one filled shape. 'cut': a shape that would be a mere blob, so its inner lines are cut out of it.
const TELLS = /^(farmer|astronaut|scientist|artist|firefighter|singer|cook|factory-worker)/; // people you only know by what they hold or wear
const old = look ? null : fs.readFileSync(PICKS, 'utf8').replace(/([sc])(\d+)/g, (_, x, n) => x.repeat(n)).match(/[sc]|\([^)]*\)/g);
const SOLID = /^(droplet|cloud|egg|heart|full-moon|mountain|snow-capped|fire$|sun-behind|brain|tooth|bust)/, res = {};
const picks = [];
for (const [k, e] of Object.entries(out)) {
  let keep, cut;
  if (look) {
    const { keep: ids, solidity } = seen[k]; keep = ids;
    cut = !SOLID.test(e.name) && (e.group === 0 || TELLS.test(e.name) || solidity > (e.group === 1 || e.group === 3 ? 0.95 : 0.8));
  } else { const p = old.shift(), l = { s: '0', c: '0c' }[p] ?? p.slice(1, -1); cut = l.endsWith('c'); keep = l.replace('c', '').split(',').filter(Boolean).map(Number); }
  const pick = keep.join(',') + (cut ? 'c' : ''); picks.push({ 0: 's', '0c': 'c' }[pick] || `(${pick})`);
  if (!keep.length) { left.push(e.name); continue; }
  const subs = e.ds.flatMap((d) => d.replace('!', '').split(/(?=M)/));
  res[k] = [keep.map((n) => subs[n]).join(''), cut ? e.ds.join('~') : 0, ...e.words];
}
if (look) fs.writeFileSync(PICKS, picks.join('').replace(/([sc])\1{2,}/g, (x) => x[0] + x.length) + '\n');
fs.writeFileSync(new URL('../vendor/silhouettes/shapes.json', import.meta.url), JSON.stringify(res));
console.log(Object.keys(res).length, 'silhouettes; left out:', left.join(' '));
console.log(Object.values(res).filter((x) => x[1]).length, 'of them are cut out');
