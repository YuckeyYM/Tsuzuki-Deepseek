// Makes vendor/people/people.json: the people in the pictures, posed and traced from the MakeHuman base mesh (CC0).
// Only for changing the poses. The app itself has no build step, and this needs no packages.
//   node tools/people.mjs /folder/with/the/files     from makehumancommunity/makehuman on GitHub, folder makehuman/data:
//   3dobjs/base.obj, rigs/default.mhskel, rigs/default_weights.mhw, and from targets/macrodetails: asian-female-young.target,
//   asian-male-young.target, universal-female-young-averagemuscle-averageweight.target, universal-male-young-averagemuscle-averageweight.target
import fs from 'node:fs';
const D = process.argv[2].replace(/\/?$/, '/'), rd = (f) => fs.readFileSync(D + f, 'utf8');
// ---- mesh
const V0 = [], F = []; { let g = '';
  for (const l of rd('base.obj').split('\n')) { const p = l.trim().split(/\s+/);
    if (p[0] === 'v') V0.push(p.slice(1, 4).map(Number)); else if (p[0] === 'g') g = p[1];
    else if (p[0] === 'f' && !/^joint/.test(g)) F.push([g, p.slice(1).map((x) => parseInt(x) - 1)]); } }
const add = (V, f, k = 1) => { for (const l of rd(f).split('\n')) { if (!l || l[0] === '#') continue; const [i, x, y, z] = l.trim().split(/\s+/).map(Number); V[i][0] += x * k; V[i][1] += y * k; V[i][2] += z * k; } };
const rig = JSON.parse(rd('default.mhskel')), wj = JSON.parse(rd('default_weights.mhw')).weights;
const W = V0.map(() => []); for (const [b, l] of Object.entries(wj)) for (const [i, w] of l) if (w > 0.01) W[i].push([b, w]);
W.forEach((l) => { const s = l.reduce((a, x) => a + x[1], 0); l.forEach((x) => { x[1] /= s; }); });
const order = []; { const go = (b) => { if (order.includes(b)) return; const p = rig.bones[b].parent; if (p) go(p); order.push(b); }; Object.keys(rig.bones).forEach(go); }
// ---- small math
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); }, mv = (M, v) => M.map((r) => dot(r, v));
const mm = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const turn = (ax, deg) => { const [x, y, z] = unit(ax), a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c; return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]]; };
const toward = (a, b, k = 1) => { a = unit(a); b = unit(b); const ax = cross(a, b), s = Math.hypot(...ax); if (s < 1e-6) return I; return turn(ax, Math.atan2(s, dot(a, b)) * 180 / Math.PI * k); };
// ---- people
const T = 'targets/';
function person(kind) {
  const V = V0.map((v) => [...v]);
  if (kind === 'woman') { add(V, 'asian-female-young.target'); add(V, 'universal-female-young-averagemuscle-averageweight.target'); }
  else { add(V, 'asian-male-young.target'); add(V, 'universal-male-young-averagemuscle-averageweight.target'); }
  const at = (n) => { const l = rig.joints[n], s = [0, 0, 0]; l.forEach((i) => { for (let k = 0; k < 3; k++) s[k] += V[i][k] / l.length; }); return s; };
  const J = Object.fromEntries(order.map((b) => [b, [at(rig.bones[b].head), at(rig.bones[b].tail)]]));
  return { V, J, kind };
}
const UP = [0, 1, 0];
/** pose: dir = {bone: direction}, spin = {bone: [axis, degrees] in the world}, curl = finger bend per side, root = turn of the whole body */
function pose({ V, J }, p) {
  const R = {}, H = {};
  for (const b of order) {
    const par = rig.bones[b].parent, h = J[b][0], base = b.replace(/\.[LR]$/, ''), side = b.slice(-1);
    let r = par ? R[par] : (p.root || I); H[b] = par ? plus(mv(R[par], sub(h, J[par][0])), H[par]) : h;
    const rest = sub(J[b][1], h), arm = p.dir?.['upperarm.' + side], d = {
      spine: p.spine && { spine05: 0.15, spine04: 0.35, spine03: 0.6, spine02: 0.8, spine01: 1 }[b] }.spine;
    if (d) { const up = mv(p.root || I, UP); r = mm(toward(up, p.spine, d), p.root || I); }
    if (/^neck0/.test(b) || b === 'head') { if (p.head && b !== 'head') r = mm(toward(mv(R.spine01, UP), p.head, +b.slice(-1) / 4), R.spine01); if (b === 'head') { r = p.head ? mm(toward(mv(R.spine01, UP), p.head), R.spine01) : r; if (p.look) r = mm(turn(UP, p.look), r); } }
    if (base === 'clavicle' && arm) r = mm(toward(mv(r, rest), arm, 0.18), r);
    const key = { upperarm01: 'upperarm.', lowerarm01: 'lowerarm.', wrist: 'hand.', upperleg01: 'upperleg.', lowerleg01: 'lowerleg.', foot: 'foot.' }[base];
    let want = key && p.dir?.[key + side];
    if (base === 'wrist' && !want && p.dir?.['lowerarm.' + side]) want = null;
    if (want) { const tail = { upperarm01: 'lowerarm01', lowerarm01: 'wrist', upperleg01: 'lowerleg01', lowerleg01: 'foot', wrist: 'finger3-1', foot: 'toe2-1' }[base] + '.' + side; r = mm(toward(mv(r, sub(J[tail][0], h)), want), r); }
    const tw = p.twist?.[base + '.' + side]; if (tw) r = mm(turn(mv(r, rest), tw), r);
    const m = base.match(/^finger(\d)-(\d)$/), c = p.curl?.[side] ?? 18;
    if (m && +m[1] > 1) { const palm = cross(sub(J['finger2-1.' + side][0], J['finger5-1.' + side][0]), sub(J['finger3-1.' + side][0], J['wrist.' + side][0])); const ax = cross(rest, palm); r = mm(turn(mv(r, ax), side === 'L' ? -c : c), r); }
    R[b] = r;
  }
  const at = (b, v) => plus(mv(R[b], sub(v, J[b][0])), H[b]);
  return { V: V.map((v, i) => { const o = [0, 0, 0]; for (const [b, w] of W[i]) { const q = at(b, v); o[0] += q[0] * w; o[1] += q[1] * w; o[2] += q[2] * w; } return o; }), H, tip: (b) => at(b, J[b][1]) };
}
// ---- outline
const PX = 8; // pixels per centimeter (1 mesh unit = 10 cm)
function raster(list, box) { // list of [vertices in cm on the page (x right, y down), faces]
  const [x0, y0, w, h] = box, N = Math.round(w * PX), M = Math.round(h * PX), g = new Uint8Array(N * M);
  for (const [P, faces] of list) for (const f of faces) for (let k = 2; k < f.length; k++) {
    const [a, b, c] = [P[f[0]], P[f[k - 1]], P[f[k]]].map(([x, y]) => [(x - x0) * PX, (y - y0) * PX]);
    const loY = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), hiY = Math.min(M - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    for (let y = loY; y <= hiY; y++) { const Y = y + 0.5; let l = Infinity, r = -Infinity;
      for (const [p, q] of [[a, b], [b, c], [c, a]]) if ((p[1] <= Y) !== (q[1] <= Y)) { const x = p[0] + (Y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]); l = Math.min(l, x); r = Math.max(r, x); }
      if (r >= l) for (let x = Math.max(0, Math.floor(l)); x <= Math.min(N - 1, Math.floor(r)); x++) g[y * N + x] = 1; }
  }
  return { g, N, M, x0, y0 };
}
function outline({ g, N, M, x0, y0 }, tol = 0.35, small = 6) {
  const on = (x, y) => x >= 0 && y >= 0 && x < N && y < M && g[y * N + x], next = new Map(), key = (x, y) => y * (N + 1) + x;
  const edge = (a, b, c, d) => { const k = key(a, b); (next.get(k) || next.set(k, []).get(k)).push([c, d]); };
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) if (on(x, y)) { if (!on(x, y - 1)) edge(x, y, x + 1, y); if (!on(x + 1, y)) edge(x + 1, y, x + 1, y + 1); if (!on(x, y + 1)) edge(x + 1, y + 1, x, y + 1); if (!on(x - 1, y)) edge(x, y + 1, x, y); }
  const loops = [];
  for (const [k0, l0] of next) while (l0.length) { const loop = []; let k = k0, l = l0, dir = null; for (;;) { const px = k % (N + 1), py = (k - px) / (N + 1), i = l.length > 1 && dir ? Math.max(0, l.findIndex(([x, y]) => x - px === -dir[1] && y - py === dir[0])) : 0; const [x, y] = l.splice(i, 1)[0]; loop.push([x, y]); dir = [x - px, y - py]; k = key(x, y); if (k === k0) break; l = next.get(k); } loops.push(loop); }
  const dist = (p, a, b) => { const [dx, dy] = [b[0] - a[0], b[1] - a[1]], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const slim = (P) => { const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1; const st = [[0, P.length - 1]]; while (st.length) { const [a, b] = st.pop(); let m = 0, at = 0; for (let i = a + 1; i < b; i++) { const d = dist(P[i], P[a], P[b]); if (d > m) { m = d; at = i; } } if (m > tol * PX) { keep[at] = 1; st.push([a, at], [at, b]); } } return P.filter((_, i) => keep[i]); };
  const S = 5; // steps per centimeter in the saved path
  return loops.map((L) => { const area = Math.abs(L.reduce((a, p, i) => { const q = L[(i + 1) % L.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2 / PX / PX; if (area < small) return '';
    const h = L.length >> 1, sm = L.map((_, i) => { let x = 0, y = 0; for (let d = -4; d <= 4; d++) { const q = L[(i + d + L.length) % L.length]; x += q[0] / 9; y += q[1] / 9; } return [x, y]; });
    const P = [...slim(sm.slice(0, h + 1)).slice(0, -1), ...slim([...sm.slice(h), sm[0]]).slice(0, -1)].map(([x, y]) => [Math.round((x / PX + x0) * S), Math.round((y / PX + y0) * S)]);
    // smooth: each corner is the control point of a curve between the middles
    const mid = (a, b) => [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)]; let [cx, cy] = mid(P.at(-1), P[0]), d = `M${cx} ${cy}`;
    P.forEach((p, i) => { const m = mid(p, P[(i + 1) % P.length]); const r = [p[0] - cx, p[1] - cy, m[0] - cx, m[1] - cy]; d += (i ? '' : 'q') + r.map((v, j) => (v < 0 || (i === 0 && j === 0) ? '' : ' ') + v).join(''); [cx, cy] = m; }); return d + 'z'; }).join('');
}
// Angles in degrees, seen from the side: 0 is straight down for a limb and straight up for the back, 90 is forward.
// name: [back, head, left arm [upper, lower, spread, spread of the lower part], right arm, left leg [upper, lower, spread, foot], right leg, more]
const POSES = {
  stand: [0, -2, [6, 14, 16, 10], [-6, 8, 16, 10], [5, -1, 5, 70], [-6, -7, 5, 70], { yaw: 40 }],
  lookup: [-5, -30, [-10, 8, 10], [-26, -10, 12], [8, 2], [-8, -10]],
  headdown: [12, 52, [10, 30, 6], [-4, 10, 6], [5, 0], [-6, -8]],
  walk: [4, 4, [-30, -8, 6], [26, 48, 6], [28, 14, 2, 100], [-16, -44, 2, 50]],
  run: [16, 6, [-50, 40, 8], [40, 125, 8], [72, -10, 2, 80], [-28, -80, 2, 10]],
  hold: [2, 14, [18, 92, 10, -8], [6, 80, 10, -14], [4, -1], [-7, -8]],
  offer: [6, 6, [52, 78, 8, -6], [44, 82, 8, -8], [6, 0], [-9, -10]],
  pour: [8, 30, [62, 70, 6], [10, 62, 8], [5, 0], [-8, -9]],
  drink: [-3, -8, [44, 150, 8, -10], [-8, 10, 8], [6, 0], [-9, -10]],
  phone: [2, 34, [34, 122, 8, -8], [-8, 8, 8], [6, 0], [-9, -10]],
  call: [0, 4, [48, 172, 14, -12], [-10, 10, 10], [6, 0], [-9, -10]],
  reach: [-2, -22, [160, 168, 8], [-14, 4, 10], [8, 2], [-10, -24, 2, 45]],
  point: [2, 0, [84, 88, 6], [-10, 4, 8], [6, 0], [-9, -10]],
  wave: [0, -4, [100, 172, 30], [-6, 8, 8], [3, -2], [-6, -7]],
  cheer: [-6, -16, [152, 170, 30, 22], [152, 170, 30, 22], [10, 4, 6, 70], [-8, -10, 6, 70], { yaw: 32 }],
  umbrella: [2, 2, [34, 148, 8, -6], [-22, 4, 8], [26, 12, 2, 98], [-14, -40, 2, 52]],
  bow: [48, 58, [8, 14, 4], [4, 10, 4], [0, -2], [-3, -5]],
  think: [4, 16, [28, 152, 8, -8], [30, 84, 4, -50], [4, -1], [-7, -8]],
  crouch: [34, 24, [52, 66, 8], [30, 60, 8], [97, -10, 6, 88], [68, -68, 4, 40]],
  kneel: [10, 24, [34, 74, 8, -4], [24, 70, 8, -8], [72, -88, 5, -86], [68, -89, 5, -86], { floor: 1, flat: 1 }],
  sit: [2, 6, [18, 70, 8, -6], [12, 66, 8, -8], [86, 2, 5], [84, -10, 5]],
  sitwork: [12, 26, [40, 84, 10, -8], [32, 82, 10, -10], [86, 0, 5], [84, -8, 5]],
  sitfloor: [18, 40, [52, 70, 10, -20], [48, 66, 10, -24], [141, 44, 3, 88], [136, 41, 3, 88], { floor: 1 }],
  sleep: [-90, -84, [82, 92, 6], [70, 96, 6, -20], [90, 90, 2, 128], [94, 88, 2, 122], { pel: -90, floor: 1 }],
  dance: [-6, -14, [140, 170, 20], [-60, -40, 24], [20, 4, 4, 60], [-34, -70, 4, 20]],
  fight: [12, 8, [66, 116, 10], [30, 120, 10], [40, 4, 4], [-30, -40, 4, 70]],
  // two people: the first stands on the left and looks right, the second is turned around by the app
  kissA: [4, 20, [34, 84, 20, -52], [22, 96, 22, -58], [8, 0], [-10, -12]],
  kissB: [2, -20, [84, 116, 24, -52], [78, 120, 24, -58], [4, -4, 2, 50], [-6, -30, 2, 36]],
  hugA: [7, 22, [48, 88, 26, -56], [30, 92, 28, -60], [8, 0], [-10, -12]],
  hugB: [7, 18, [62, 96, 26, -56], [50, 90, 28, -60], [6, -2, 2, 60], [-6, -12, 2, 60]],
  handA: [0, 4, [26, 34, 8], [-6, 6, 8], [6, 0], [-8, -9]],
  talk: [2, 0, [16, 74, 10, 4], [-6, 8, 8], [5, 0], [-7, -8]],
};
const rad = Math.PI / 180, dir = (a, s = 0, sg = 1) => [sg * Math.sin(s * rad), -Math.cos(a * rad) * Math.cos(s * rad), Math.sin(a * rad) * Math.cos(s * rad)], up = (a) => [0, Math.cos(a * rad), Math.sin(a * rad)];
const g = (n) => F.filter(([k]) => k === n).map((x) => x[1]), body = g('body'), hairF = g('helper-hair'), skirtF = g('helper-skirt'), tights = g('helper-tights');
const base = { woman: person('woman'), man: person('man') };
for (const b of Object.values(base)) { // which faces of the hair and the skirt are used, and looser clothes
  const V = b.V, eye = b.J['eye.L'][0], hip = b.J['upperleg01.L'][0][1], knee = b.J['lowerleg01.L'][0][1];
  const nrm = V.map(() => [0, 0, 0]);
  for (const f of [...tights, ...skirtF, ...hairF]) { const [a, c, d] = [V[f[0]], V[f[1]], V[f[2]]], u = c.map((x, i) => x - a[i]), v = d.map((x, i) => x - a[i]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; f.forEach((i) => { for (let k = 0; k < 3; k++) nrm[i][k] += n[k]; }); }
  const puff = (faces, k) => { for (const i of new Set(faces.flat())) { const l = Math.hypot(...nrm[i]) || 1, w = k(V[i]); for (let j = 0; j < 3; j++) V[i][j] += nrm[i][j] / l * w; } };
  const leg = (v) => Math.max(0, Math.min(1, (hip - v[1]) / 2));
  { const low = b.J.jaw[1][1]; const lips = [...new Set(body.flat())].filter((i) => Math.abs(V[i][0]) < 0.1 && V[i][1] > low + 0.15 && V[i][1] < low + 0.5); b.lip = lips.reduce((m, i) => (V[i][2] > V[m][2] ? i : m), lips[0]); } const c = [0, eye[1] + 0.2, eye[2] - 0.9]; for (const i of new Set(hairF.flat())) if (b.kind === 'man') for (let k = 0; k < 3; k++) V[i][k] = c[k] + (V[i][k] - c[k]) * 0.95;
  if (b.kind === 'man') { puff(tights, (v) => 0.1 + 0.1 * leg(v)); b.wear = [body, tights, hairF.filter((f) => f.every((i) => V[i][1] > eye[1] - 0.25 && (V[i][1] > eye[1] + 0.3 || V[i][2] < eye[2] - 0.7)))]; }
  else { puff(tights, (v) => 0.1 * leg([0, v[1] - 2])); puff(skirtF, (v) => (v[1] > hip + 0.6 ? -0.22 : 0)); const hem = knee - 1.1; b.wear = [body, tights.filter((f) => f.every((i) => V[i][1] > knee)), skirtF.filter((f) => f.every((i) => V[i][1] > hem)), hairF.filter((f) => f.every((i) => V[i][2] < eye[2] - (V[i][1] > eye[1] + 0.35 ? 0.05 : 0.75)))]; }
}
function figure(kind, name) {
  const [spine, head, la, ra, ll, rl, o = {}] = POSES[name], d = {};
  for (const [s, sg, a, l] of [['L', 1, la, ll], ['R', -1, ra, rl]]) {
    d['upperarm.' + s] = dir(a[0], a[2] ?? 8, sg); d['lowerarm.' + s] = dir(a[1], a[3] ?? 2, sg);
    d['upperleg.' + s] = dir(l[0], l[2] ?? 3, sg); d['lowerleg.' + s] = dir(l[1], 1, sg); d['foot.' + s] = dir(l[3] ?? 78, 6, sg);
  }
  const b = base[kind], q = pose(b, { spine: up(spine), head: up(head), dir: d, root: o.pel ? turn([1, 0, 0], o.pel) : null }), R = turn([0, 1, 0], o.yaw ?? 78);
  const P = q.V.map((v) => { const r = mv(R, v); return [r[0] * 10, -r[1] * 10]; }), pt = (v) => { const r = mv(R, v); return [r[0] * 10, -r[1] * 10]; };
  if (o.flat) { let low = -1e9; for (const i of new Set(b.wear[0].flat())) low = Math.max(low, P[i][1]); for (const p of P) p[1] = Math.min(p[1], low - 0.2); } // the skirt lies on the floor and doesn't hang below the knees
  const used = new Set(b.wear.flat(2)); let lo = -1e9, l = 1e9, r = -1e9, t = 1e9; for (const i of used) { const [x, y] = P[i]; lo = Math.max(lo, y); t = Math.min(t, y); l = Math.min(l, x); r = Math.max(r, x); }
  const cx = pt(q.H.root)[0], S = (p) => [Math.round((p[0] - cx) * 5), Math.round((p[1] - lo) * 5)];
  const M = P.map(([x, y]) => [x - cx, y - lo]);
  return { d: outline(raster(b.wear.map((f) => [M, f]), [l - cx - 2, t - lo - 2, r - l + 4, lo - t + 4])), hand: S(pt(q.tip('finger3-1.L'))), lips: S(P[b.lip]), box: [...S([l, t]), S([r, t])[0]] };
}
const out = {}; for (const k of ['woman', 'man']) { out[k] = {}; for (const n of Object.keys(POSES)) { const f = figure(k, n); out[k][n] = [f.d, f.hand, f.lips, f.box]; } }
fs.mkdirSync(new URL('../vendor/people/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../vendor/people/people.json', import.meta.url), JSON.stringify(out)); console.log(Object.keys(POSES).length, 'poses');
