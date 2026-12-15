// Hong Kong street: a night street drawn as halftone dots in real perspective, for two slots of one plugin.
// background: the start page, seen from above the street. Neon signs carry the time, the date, the weather and the
//   owner's dashboards (hover brightens one, a click opens it). 60 fps while anything moves, 30 once idle, paused while hidden.
// transition: from that same picture the camera flies down and along the street as far as the destination's sign, turns
//   to the shop below it (left or right, the sign's side), the glass doors slide open and it pushes through the lit doorway
//   under the destination's name, handing over to the dashboard. The same 2.8 s whichever sign it flies to.
// Only names, the time, the date and the weather enter this sandbox; the city is generated here from a fixed seed.
'use strict';
(() => {
const MODE = document.body.dataset.mode === 'background' ? 'background' : 'transition';
const N = 14;                               // longest name a sign shows; longer names are cut, no ellipsis
const END = 2.8;                            // seconds: the whole flight, near sign or far
const TW = [1.6, .95, 2.15, 1.8, 1, 1.95];  // seconds: the run down the street eases out by 1.6, the turn eases from .95 to 2.15, the push from 1.8 to the end; the pan from 1 to 1.95
const RM = { down: .25, up: .5, out: [.8, 1], end: 1 }; // reduced motion, seconds: a fade to the shop with the name, then into the dashboard
const PV = window.hkPreview || null;        // set only by preview.html (frozen time or live play outside Epoch)
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches || !!(PV && PV.reduce);
const DEG = Math.PI / 180;
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n)), lerp = (a, b, t) => a + (b - a) * t;
const ease = x => (x = clamp(x), x * x * x * (x * (6 * x - 15) + 10)); // smootherstep: no jolt at either end
let seed = 20261025;
const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const R = (a, b) => a + (b - a) * rnd(), pick = a => a[(rnd() * a.length) | 0];
const hash = (a, b = 0) => { const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return h - Math.floor(h); };
const noise1 = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i) * (1 - u) + hash(i + 1) * u; };

// ---------- camera: a crane move down to the street, along it as far as the destination's sign, a turn to its shop ----------
const XF = 8, KERB = 5.6, GF = 4.2, FL = 3.0, EYE = 1.65; // facade x, kerb x, ground-floor height, storey height, eye level (metres)
const VEST = 5, ZEND = -330; // the depth of a shop's lit vestibule; the street runs down to the harbour here, the island skyline across the water
const C0 = [0, 31, 0];       // the start page's camera, above the street and looking down it
const sstep = x => (x = clamp(x), x * x * (3 - 2 * x));
// the owner's dashboards hang over the street here, nearest first: [side, z, height, width]. Each has its own shop below,
// with a doorway the flight goes through; the last door is for a dashboard that has no sign.
const SLOT_AT = [[1, -40, 16, 6.4], [-1, -44, 14.5, 6.4], [-1, -66, 11, 5.8], [1, -80, 12.5, 5.6], [-1, -90, 12, 5.4], [1, -100, 11, 5.2], [-1, -112, 13, 5], [1, -124, 12, 5]];
const DOORS = [...SLOT_AT.map(([side, z]) => ({ side, z })), { side: 1, z: -60 }];
const nearDoor = (side, z, dz) => DOORS.some(d => d.side === side && Math.abs(z - d.z) < dz);
const bez = (g, u) => { const w = 1 - u; return [0, 1, 2].map(k => w * w * w * g[0][k] + 3 * w * w * u * g[1][k] + 3 * w * u * u * g[2][k] + u * u * u * g[3][k]); };
// One path per door, Bézier pieces joined with matching tangents and walked by arc length, so speed never jumps: a dive to
// the street, a glide 6.4 m up over the tram roofs for a far sign, down to eye level on the far lane, a curve round to face the
// shop (yaw leads the path) and straight through its doorway. Time maps to distance through three overlapping eases (TW):
// the run down the street, the turn and the push. Speed dips as the camera squares up to the doors but never stops, the
// turn and the push take the same time near or far, and the camera simply travels faster to a farther sign.
function route(d) {
  const s = d.side, z = d.z, K1 = [-s * 1.8, EYE, z + 8], K2 = [s * .2, EYE, z], KE = [s * (XF + 1.6), EYE, z];
  const by = (p, dz) => [p[0], p[1], p[2] + dz], thirds = (a, b) => [a, ...[1, 2].map(f => a.map((v, k) => lerp(v, b[k], f / 3))), b];
  const dive = g => [C0, [0, C0[1] + .1155 * g[2], .35 * g[2]], [g[0], g[1], .55 * g[2]], g]; // leaves the start view at its own angle, lands level
  const segs = [];
  if (K1[2] > -46) segs.push(dive(K1)); // a near sign: straight down to it; a farther one: a longer, flatter dive, the glide, then down
  else { const G = [0, 6.4, -36 + .35 * (K1[2] + 46)], G2 = [0, 6.4, Math.min(G[2], K1[2] + 22)]; segs.push(dive(G)); if (G2[2] < G[2] - .5) segs.push(thirds(G, G2)); const h = (G2[2] - K1[2]) / 3; segs.push([G2, by(G2, -h), by(K1, h), K1]); }
  const nA = segs.length;
  segs.push([K1, by(K1, -4), [K1[0], EYE, z], K2], thirds(K2, KE)); // a rounded corner: no sudden change of direction
  const tab = [[0, 0, 0]]; let L = 0, prev = C0, sA = 0, sB = 0;
  segs.forEach((g, i) => { for (let j = 1; j <= 96; j++) { const p = bez(g, j / 96); L += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]); prev = p; tab.push([L, i, j / 96]); } if (i === nA - 1) sA = L; if (i === nA) sB = L; });
  const pos = q => { q = clamp(q, 0, L); let lo = 0, hi = tab.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tab[m][0] < q) lo = m; else hi = m; }
    const a = tab[lo], b = tab[hi]; return bez(segs[b[1]], lerp(a[1] === b[1] ? a[2] : 0, b[2], (q - a[0]) / (b[0] - a[0] || 1))); };
  const sig = t => sA * ease(t / TW[0]) + (sB - sA) * ease((t - TW[1]) / (TW[2] - TW[1])) + (L - sB) * ease((t - TW[3]) / (END - TW[3]));
  const tAt = q => { let a = 0, b = END; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (sig(m) < q) a = m; else b = m; } return b; };
  const at = (q, t = tAt(q)) => { const p = pos(q); // the crane levels off as it lands, pans to the shop over a fixed time, looks up at its sign, then straight through the door
    return { pos: p, yaw: s * 90 * DEG * ease((t - TW[4]) / (TW[5] - TW[4])), pitch: (-10 + 9 * ease((C0[1] - p[1]) / (C0[1] - EYE)) + 7 * ease((q - sA) / (sB - sA))) * (1 - ease((q - sB) / (L - sB))) * DEG }; };
  const low = tab.find(e => pos(e[0])[1] < 6.2) || [sA]; // where the camera comes down within 1.5 m of a tram's roof
  return { side: s, z, L, sA, sB, sig, at, tAt, tTurn: tAt(sA), tLow: tAt(low[0]), zLow: pos(low[0])[2], shop: { pos: [-s * 1.4, EYE, z], yaw: s * 90 * DEG, pitch: 6 * DEG } };
}
for (const d of DOORS) d.route = route(d);
function startCam(par) { // the start page's camera, with its cursor parallax; every flight starts from exactly this
  const c = { pos: [...C0], yaw: 0, pitch: -10 * DEG };
  if (par) { c.pos[0] += par[0] * .9; c.pos[1] -= par[1] * .5; c.yaw += par[0] * 1.3 * DEG; c.pitch -= par[1] * .8 * DEG; }
  return c;
}
const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
// every door's path, for clearances: the street's layout is the same whichever way the flight goes
const PATH = [];
for (const { route: r } of DOORS) for (let q = 0; q <= r.L; q += 1.2) { const p = r.at(q).pos; if (!PATH.some(o => d2(o, p) < .36)) PATH.push(p); }
// camera frames for the dot pitch: the start page's view and every door's flight, so the world is the same whichever way
// the flight goes (the transition starts from the start page's very picture). On the fast run down the street nothing is
// seen closely, so those frames ask for a coarser pitch (k).
const FR = [];
for (const r of [null, ...DOORS.map(d => d.route)]) for (let q = 0; q <= (r ? r.L : 0); q += !r || q < r.sA - 20 ? 4 : 1.5) {
  const c = r ? r.at(q) : startCam(null), k = !r || q > r.sB - 4 ? 1 : q > r.sA - 20 ? 1.3 : 2.2;
  if (r && q === 0 || FR.some(f => f.k <= k && d2(f.p, c.pos) < 1 && Math.abs(f.yaw - c.yaw) < .05 && Math.abs(f.pitch - c.pitch) < .05)) continue;
  const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch), F = [sy * cp, sp, -cy * cp], Rt = [cy, 0, sy];
  FR.push({ p: c.pos, yaw: c.yaw, pitch: c.pitch, k, F, Rt, Up: [Rt[1] * F[2] - Rt[2] * F[1], Rt[2] * F[0] - Rt[0] * F[2], Rt[0] * F[1] - Rt[1] * F[0]] });
}
function near(x, y, z, rad = 0) { let d = 1e9; for (const p of PATH) d = Math.min(d, (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2); return Math.max(.4, Math.sqrt(d) - rad); }
function lod(x, y, z, rad = 0, n = 0, k = 1) { // world dot pitch: ~8 px in the nearest camera frame that actually sees this patch, face-on
  let best = 1e9;
  for (const f of FR) {
    const dx = x - f.p[0], dy = y - f.p[1], dz = z - f.p[2], zf = dx * f.F[0] + dy * f.F[1] + dz * f.F[2];
    if (zf < -rad) continue;
    const zz = Math.max(zf, 0) + rad * 1.2;
    if (Math.abs(dx * f.Rt[0] + dz * f.Rt[2]) > zz * .95 || Math.abs(dx * f.Up[0] + dy * f.Up[1] + dz * f.Up[2]) > zz * .62) continue;
    const L = Math.hypot(dx, dy, dz) || 1; let d = Math.max(.4, L - rad);
    if (n) d /= Math.sqrt(Math.max(.2, Math.abs(dx * NV[n][0] + dy * NV[n][1] + dz * NV[n][2]) / L));
    best = Math.min(best, d * f.k);
  }
  return clamp(best * .0106 * k, .05, 5);
}

// ---------- point and occluder buffers ----------
// point: x y z | tone, pitch (negative = a line of dots), thinning rank, flicker code | tint, normal, group
const STRIDE = 10;
let PB = new Float32Array(STRIDE * 400000), PN = 0;
function pt(x, y, z, t, s, rank, tint, n, fl = 0, g = 0) {
  if ((PN + 1) * STRIDE > PB.length) { const b = new Float32Array(PB.length * 2); b.set(PB); PB = b; }
  const o = PN++ * STRIDE; PB[o] = x; PB[o + 1] = y; PB[o + 2] = z; PB[o + 3] = t; PB[o + 4] = s; PB[o + 5] = rank; PB[o + 6] = fl; PB[o + 7] = tint; PB[o + 8] = n; PB[o + 9] = g; // no array per dot: a million of them
}
let OB = new Float32Array(4 * 60000), ON = 0;
function tri(a, b, c, g) { if ((ON + 3) * 4 > OB.length) { const n = new Float32Array(OB.length * 2); n.set(OB); OB = n; } for (const p of [a, b, c]) OB.set([p[0], p[1], p[2], g], ON++ * 4); }
function quad(a, b, c, d, g = 0) { tri(a, b, c, g); tri(a, c, d, g); }
function box(x0, y0, z0, x1, y1, z1, g = 0) { // black solid that hides whatever lies behind it, like a cut paper sheet
  [x0, x1] = [Math.min(x0, x1), Math.max(x0, x1)]; [z0, z1] = [Math.min(z0, z1), Math.max(z0, z1)];
  const p = (i, j, k) => [i ? x1 : x0, j ? y1 : y0, k ? z1 : z0];
  quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1), g); quad(p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0), g);
  quad(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0), g); quad(p(1, 0, 0), p(1, 0, 1), p(1, 1, 1), p(1, 1, 0), g);
  quad(p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1), g);
}
// normals: 0 none (seen from anywhere), 1 +x, 2 -x, 3 +y, 4 +z, 5 -z
const NV = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]];
const AXA = [0, 2, 2, 0, 0, 0]; // per normal: the world axis a sheet's first lattice index should follow (x for floors and ±z faces, z for ±x faces)
const rev8 = i => { let r = 0; for (let b = 0; b < 8; b++) r = r << 1 | (i >> b & 1); return r; };
// thinning ranks, one per lattice axis, packed in one float: bit-reversed indices drop every other row/column first, so what stays is a regular coarser lattice
const rk = (i, j = -1) => rev8(i & 255) + (j < 0 ? 0 : rev8(j & 255) * 256);

// ---------- light spill: shops, signs and lamps tint the surfaces around them ----------
const LIGHTS = []; let BINS = new Map(), LT = 2;
const light = (x, y, z, r, i, tint) => LIGHTS.push({ x, y, z, r, i, tint });
function binLights() { BINS = new Map(); for (const L of LIGHTS) for (let b = Math.floor((L.z - 2.3 * L.r) / 8); b <= Math.floor((L.z + 2.3 * L.r) / 8); b++) { if (!BINS.has(b)) BINS.set(b, []); BINS.get(b).push(L); } }
function spill(x, y, z) {
  const B = BINS.get(Math.floor(z / 8)); if (!B) return 0;
  let s = 0, best = 0;
  for (const L of B) { const d = ((x - L.x) ** 2 + (y - L.y) ** 2 + (z - L.z) ** 2) / (L.r * L.r); if (d > 5) continue; const c = L.i * Math.exp(-d); s += c; if (c > best) { best = c; LT = L.tint; } }
  return s;
}

// ---------- sheets: a hex lattice of dots on a flat patch, each dot's tone from a field ----------
let TI = 1, FLK = 0; // the field sets the tint (and, for a room whose light comes and goes, the flicker code) of the dot it just shaded
function sheet(o, U, V, su, sv, n, s, field, fl = 0, g = 0, recv = .35, jit = 0) {
  const dv = s * .866, rows = Math.floor(sv / dv), v0 = (sv - rows * dv) / 2, nv = NV[n], swap = n > 0 && Math.abs(U[AXA[n]]) < .5;
  for (let j = 0; j <= rows; j++) {
    const v = v0 + j * dv, u0 = (su % s) / 2 + (j & 1) * s / 2;
    for (let i = 0; u0 + i * s <= su + 1e-6; i++) {
      let u = u0 + i * s; TI = 1; FLK = 0;
      let t = field(u, v, s); if (t < 0) continue;
      let vv = v; if (jit) { u += (hash(i * 1.37 + o[2], j) - .5) * s * jit; vv += (hash(j * 2.11 + o[0], i) - .5) * s * jit; } // breaks the moiré of a lattice seen at a grazing angle
      const x = o[0] + U[0] * u + V[0] * vv + nv[0] * .03, y = o[1] + U[1] * u + V[1] * vv + nv[1] * .03, z = o[2] + U[2] * u + V[2] * vv + nv[2] * .03;
      const sp = recv ? spill(x, y, z) * recv : 0;
      if (t < .016 && sp < (n === 3 ? .045 : .02) && s < .3) continue; // unlit near-black dust only matters far off, where the haze lifts it
      if (sp > .01) { const base = t; t = Math.min(.55, t + sp); if (sp > base * .7) TI = LT >= 4 ? (sp > .15 ? 5 : 4) : (sp > .22 ? 2 : sp > .07 ? 1 : 0); }
      pt(x, y, z, t, s, swap ? rk(j, i) : rk(i, j), TI, n, FLK || fl, g);
    }
  }
}
function area(o, U, V, su, sv, n, field, { k = 1, fl = 0, g = 0, recv = .35, jit = 0, tile = 6, smax = 5 } = {}) { // a big patch in tiles, each with its own pitch
  const nu = Math.ceil(su / tile), nv = Math.ceil(sv / tile), tu = su / nu, tv = sv / nv;
  for (let a = 0; a < nu; a++) for (let b = 0; b < nv; b++) {
    const ou = a * tu, ov = b * tv, q = [0, 1, 2].map(i => o[i] + U[i] * ou + V[i] * ov);
    const s = Math.min(smax, lod(q[0] + (U[0] * tu + V[0] * tv) / 2, q[1] + (U[1] * tu + V[1] * tv) / 2, q[2] + (U[2] * tu + V[2] * tv) / 2, Math.hypot(tu, tv) / 2, n, k));
    sheet(q, U, V, tu, tv, n, s, (u, v, ss) => field(u + ou, v + ov, ss), fl, g, recv, jit);
  }
}
function panel(c, U, V, w, h, n, s, field, fl = 0, g = 0, recv = 0) {
  sheet([c[0] - U[0] * w / 2 - V[0] * h / 2, c[1] - U[1] * w / 2 - V[1] * h / 2, c[2] - U[2] * w / 2 - V[2] * h / 2], U, V, w, h, n, s, field, fl, g, recv);
}
function line(a, b, t, tint, { s = 0, sag = 0, fl = 0, g = 0, recv = .4, n = 0 } = {}) { // a run of dots, optionally a sagging cable
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - sag * 2, (a[2] + b[2]) / 2];
  s = s || lod(m[0], m[1], m[2], L / 2, 0, .6);
  const k = Math.max(1, Math.round(L / s));
  for (let i = 0; i <= k; i++) {
    const f = i / k, A = (1 - f) ** 2, Bq = 2 * f * (1 - f), Cq = f * f;
    const x = A * a[0] + Bq * m[0] + Cq * b[0], y = A * a[1] + Bq * m[1] + Cq * b[1], z = A * a[2] + Bq * m[2] + Cq * b[2];
    let tt = t, ti = tint; if (recv) { const sp = spill(x, y, z) * recv; if (sp > .02) { tt = Math.min(.5, t + sp); if (sp > t) ti = LT >= 4 ? 5 : 1; } }
    pt(x, y, z, tt, -L / k, rk(i), ti, n, fl, g);
  }
}
const longLine = (a, b, t, tint, step = 12, recv = .4) => { const L = Math.abs(b[2] - a[2]), k = Math.ceil(L / step); for (let i = 0; i < k; i++) line([lerp(a[0], b[0], i / k), lerp(a[1], b[1], i / k), lerp(a[2], b[2], i / k)], [lerp(a[0], b[0], (i + 1) / k), lerp(a[1], b[1], (i + 1) / k), lerp(a[2], b[2], (i + 1) / k)], t, tint, { recv }); };

// ---------- lettering ----------
const FONT = { A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110', D: '11110100011000110001100011000111110',
  E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000', G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001',
  I: '01110001000010000100001000010001110', J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
  M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001', O: '01110100011000110001100011000101110', P: '11110100011000111110100001000010000',
  Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001', S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100',
  U: '10001100011000110001100011000101110', V: '10001100011000110001100010101000100', W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
  Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111',
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111', 3: '11111000100010000010000011000101110',
  4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110', 6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000',
  8: '01110100011000101110100011000101110', 9: '01110100011000101111000010001001100', '-': '00000000000000011111000000000000000', '.': '00000000000000000000000000110001100',
  '&': '01100100101010001000101011001001101', "'": '01100001000100000000000000000000000', '!': '00100001000010000100001000000000100', '?': '01110100010000100010001000000000100',
  '/': '00000000010001000100010001000000000', ':': '00000011000110000000011000110000000', '+': '00000001000010011111001000010000000', '#': '01010010101111101010111110101001010',
  '_': '00000000000000000000000000000011111', ',': '00000000000000000000001100010001000', '(': '00010001000100001000010000010000010', ')': '01000001000001000010000100010001000',
  '°': '01100100100110000000000000000000000', '—': '0000000000000000000001111111000000000000000000000',
  // the weather's icons, 7 dots wide: sun, moon, cloud, rain, fog, snow, wind
  '☀': '0001000010001000111001011101001110001000100001000', '☾': '0011100011100111100001110000111000001110000011100',
  '☁': '0000000001100001111000111111111111111111110111110', '☂': '0011000011111011111110000000010101010101000101010',
  '≡': '0000000111111000000000111111000000011111100000000', '❄': '0011000011111011111110000000101010100000000101010',
  '≈': '0001100000001011111000000000111111000000010000110' };
const ICON = { sun: '☀', moon: '☾', cloud: '☁', rain: '☂', fog: '≡', snow: '❄', wind: '≈' };
const gw = ch => ch === ' ' ? 3 : FONT[ch].length / 7; // glyph width in dots (a space is 3)
const mc = document.createElement('canvas'), mx = mc.getContext('2d', { willReadFrequently: true }), MASKS = new Map();
const CJKF = '"PingFang HK","PingFang TC","Hiragino Sans","Heiti TC","Noto Sans CJK TC","Microsoft JhengHei",sans-serif';
const LATF = '"Avenir Next Condensed","Helvetica Neue","Arial Narrow",Arial,sans-serif'; // drawn heavy, so the strokes survive a coarse dot pitch
function textMask(text, vert) { // the sign's characters as an alpha mask plus a soft halo, for neon tubes and their glow
  const key = text + (vert ? '|v' : '|h'); if (MASKS.has(key)) return MASKS.get(key);
  const ch = [...text], cs = 44, pad = 10, cjk = /[⺀-鿿가-힯]/.test(text), font = `${cjk ? 600 : 800} ${Math.round(cs * .86)}px ${cjk ? CJKF : LATF}`;
  mx.font = font;
  const W = vert ? cs + 2 * pad : Math.ceil(mx.measureText(text).width) + 2 * pad, H = vert ? ch.length * cs + 2 * pad : cs + 2 * pad;
  mc.width = W; mc.height = H; mx.font = font; mx.fillStyle = '#fff'; mx.textAlign = 'center'; mx.textBaseline = 'middle';
  mx.strokeStyle = '#fff'; mx.lineWidth = cs * (cjk ? .025 : .06); mx.lineJoin = 'round'; // slightly fattened strokes, so a tube stays continuous at a coarse dot pitch
  const draw = (c, x, y) => { mx.strokeText(c, x, y); mx.fillText(c, x, y); };
  if (vert) ch.forEach((c, i) => draw(c, W / 2, pad + cs * (i + .5) + cs * .03)); else draw(text, W / 2, H / 2 + cs * .03);
  const d = mx.getImageData(0, 0, W, H).data, a = new Float32Array(W * H);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
  const g = blur(blur(a, W, H, 4), W, H, 4);
  const m = { W, H, a, g, cell: cs }; MASKS.set(key, m); return m;
}
function blur(src, W, H, r) { // separable box blur
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < H; y++) { let acc = 0; for (let x = -r; x < W + r; x++) { if (x + r < W) acc += src[y * W + Math.min(W - 1, x + r)]; if (x - r - 1 >= 0) acc -= src[y * W + x - r - 1]; if (x >= 0 && x < W) tmp[y * W + x] = acc / (2 * r + 1); } }
  for (let x = 0; x < W; x++) { let acc = 0; for (let y = -r; y < H + r; y++) { if (y + r < H) acc += tmp[Math.min(H - 1, y + r) * W + x]; if (y - r - 1 >= 0) acc -= tmp[(y - r - 1) * W + x]; if (y >= 0 && y < H) out[y * W + x] = acc / (2 * r + 1); } }
  return out;
}
const perim = (w, h, p) => p < w ? [p, 0] : p < w + h ? [w, p - w] : p < 2 * w + h ? [2 * w + h - p, h] : [0, 2 * (w + h) - p]; // a point p metres round a w×h rectangle
const sample = (m, ch, x, y) => { if (x < 0 || y < 0 || x >= m.W - 1 || y >= m.H - 1) return 0; const i = x | 0, j = y | 0, fx = x - i, fy = y - j, A = m[ch];
  return lerp(lerp(A[j * m.W + i], A[j * m.W + i + 1], fx), lerp(A[(j + 1) * m.W + i], A[(j + 1) * m.W + i + 1], fx), fy); };

// neon colour schemes: [letter core, halo, border tube]; tints 0 deep, 1 accent, 2 warm, 3 white-hot, 4 deep teal, 5 teal, 6 teal-hot
const SCHEMES = [[3, 1, 1], [3, 1, 1], [3, 1, 5], [6, 5, 5], [6, 5, 1], [1, 0, 2], 'box', 'box-teal'];
function signField(sg) { // shades one sign face: neon letters with a halo and a border tube, or a lit box with letters cut out
  const m = sg.mask, k = Math.min((sg.w - 2 * sg.mg) / m.W, (sg.h - 2 * sg.mg) / m.H), ox = (sg.w - m.W * k) / 2, oy = (sg.h - m.H * k) / 2, sc = sg.scheme;
  return (u, v, s) => {
    const x = (u - ox) / k, y = (sg.h - v - oy) / k, a = sample(m, 'a', x, y), g = sample(m, 'g', x, y), e = Math.min(u, sg.w - u, v, sg.h - v);
    if (typeof sc === 'string') { // light box: a glowing panel, characters knocked out of it
      const teal = sc === 'box-teal';
      if (e < s * .6) { TI = teal ? 6 : 3; return .55; }
      TI = teal ? 5 : 2; return a > .45 ? -1 : (.42 + .12 * (1 - Math.abs(v / sg.h - .5) * 2)) * (1 - a * 1.6);
    }
    if (a > .5) { TI = sc[0]; return .8 + .12 * a; }
    if (sg.tube && Math.abs(e - sg.tube) < s * .5) { TI = sc[2]; return .62; }
    if (g > .14 && !sg.noHalo) { TI = sc[1]; return .12 + .34 * g; }
    return -1;
  };
}

// 5×7 dot letters with a border tube: the road's lettering, as neon. vert stacks the letters down a blade sign; a light box
// (scheme 'box' or 'box-teal') is a lit panel of dots with the letters left dark. keep: the letters' dots are never thinned
// with distance, so a live sign's words stay whole (they merge into solid tubes far off) instead of breaking up.
function dotSign(c, U, n, text, w, h, sc, fl = 0, g = 0, ignite = false, duMax = .1, keep = false) {
  const glyphs = [...text], vert = sc.vert, box = typeof sc.scheme === 'string', tint = box ? (sc.scheme === 'box' ? [3, 2, 3] : [6, 5, 6]) : sc.scheme || sc;
  const cols = vert ? 5 : glyphs.reduce((k, ch) => k + gw(ch) + 1, 0) - 1, rows = vert ? glyphs.length * 9 - 2 : 7;
  const du = Math.min((h - .3) / (rows + 1), (w - .4) / (cols + 1), duMax), on = new Set();
  let col = 0;
  glyphs.forEach((ch, li) => {
    const gwid = gw(ch), x0 = vert ? 0 : col, y0 = vert ? li * 9 : 0;
    if (ch !== ' ') for (let j = 0; j < 7; j++) for (let i = 0; i < gwid; i++) if (FONT[ch][j * gwid + i] === '1') on.add((x0 + i) + ',' + (y0 + j));
    col += gwid + 1;
  });
  const put = (k, j, tone, ti, f) => { const u = (k - (cols - 1) / 2) * du; pt(c[0] + U[0] * u, c[1] + ((rows - 1) / 2 - j) * du, c[2] + U[2] * u, tone, du, keep ? 0 : rk(k & 255, j & 255), ti, n, f, g); };
  if (box) { const mk = Math.floor(((w - .25) / du - cols) / 2), mj = Math.floor(((h - .25) / du - rows) / 2); // the panel's own dots, the letters knocked out
    for (let j = -mj; j < rows + mj; j++) for (let k = -mk; k < cols + mk; k++) if (!on.has(k + ',' + j)) put(k, j, .4 + .1 * (1 - Math.abs(j / Math.max(1, rows - 1) - .5) * 2), tint[1], fl); }
  else for (const key of on) { const [k, j] = key.split(',').map(Number); put(k, j, .86, tint[0], ignite ? 100 + clamp(k / Math.max(1, cols - 1)) : fl); }
  tube(c, U, n, w, h, du, tint[2], ignite ? 101 : fl, g);
  return du;
}
function tube(c, U, n, w, h, du, tint, fl, g = 0) { // a neon tube just inside a sign's edge
  const bw = w - .2, bh = h - .2, k = Math.round(2 * (bw + bh) / (du * .9));
  for (let q = 0; q < k; q++) { const [u, v] = perim(bw, bh, q / k * 2 * (bw + bh)); pt(c[0] + U[0] * (u - bw / 2), c[1] + v - bh / 2, c[2] + U[2] * (u - bw / 2), .6, -du * .9, rk(q), tint, n, fl, g); }
}

// ---------- the world ----------
// shop words in English only; the signs that matter (time, date, weather, dashboards) are built from the context below
const LAT = ['HOTEL', 'BAR', 'TEA', 'NOODLES', 'KARAOKE', 'TAILOR', 'OPTICAL', 'BAKERY', 'PHARMACY', 'CAFE', 'DIM SUM', 'JADE', 'CLUB', 'BOOKS', 'RADIO', 'GOLD', 'OPEN', 'CONGEE', 'WATCHES', 'FLOWERS'];
const BLADE = ['HOTEL', 'BAR', 'TEA', 'OPEN', 'CAFE', 'JADE', 'GOLD', 'CLUB', 'TOYS', 'BOOKS'];
const pathClear = (x, y, z, r) => near(x, y, z) > r;
const B = [];
function row(side, zFrom, zTo) { let z = zFrom; while (z > zTo + .1) { let w = R(5, 8.6); if (z - w < zTo + 4.5) w = z - zTo; B.push({ side, z0: z, z1: z - w }); z -= w; } }
// each door's shop is one 7 m building under its sign; ordinary blocks fill the street between them
for (const side of [1, -1]) {
  let z = 22;
  for (const d of DOORS.filter(q => q.side === side).sort((a, b) => b.z - a.z)) { row(side, z, d.z + 3.5); B.push({ side, z0: d.z + 3.5, z1: d.z - 3.5, door: d }); z = d.z - 3.5; }
  row(side, z, ZEND);
}
for (const b of B) {
  b.floors = b.door ? 6 : b.z1 < -240 ? pick([3, 4, 4, 5]) : b.z0 > -60 ? pick([5, 6, 6, 7, 7, 8]) : pick([5, 5, 6, 6, 7, 7, 8, 9, 11, 14]); // near the start, under the camera's eye line // low blocks on the waterfront keep the harbour view open
  b.h = GF + b.floors * FL + .6; b.id = rnd() * 997; b.depth = R(11, 15);
  b.bal = !!b.door || rnd() < .4; b.ac = !b.bal && rnd() < .85; b.nwin = Math.max(2, Math.round((b.z0 - b.z1) / 2.3)); b.lit = b.door ? .45 : R(.22, .5); b.cool = rnd() < .45;
  const w = b.z0 - b.z1, units = b.door ? 1 : w > 6.4 && rnd() < .55 ? 2 : 1;
  b.shops = Array.from({ length: units }, (_, i) => ({ z1: b.z1 + i * w / units, w: w / units, open: !!b.door || rnd() < .82, teal: !b.door && rnd() < .2, b: b.door ? .62 : R(.36, .58) }));
}
const SIGNS = [];
for (const b of B) for (const sh of b.shops) {
  const zc = sh.z1 + sh.w / 2, xf = b.side * XF;
  if (sh.open) light(xf - b.side * 1.3, 1.5, zc, 3.4, .42 * sh.b, sh.teal ? 5 : 2);
  if (b.door || rnd() < .12) continue; // a door's sign is drawn once the destination's name is known
  SIGNS.push({ kind: 'face', side: b.side, z: zc, x: xf - b.side * .12, w: sh.w - .7, h: .82, y: 3.68, text: (rnd(), pick(LAT)), vert: false, scheme: pick(SCHEMES), fl: rnd() < .06 ? 1 + rnd() * 40 : 0 });
}
// the owner's dashboards hang over the street, nearest first: big, bright and clear of every flight's path
const SLOTS = SLOT_AT.map(([side, z, y, w], i) => ({ side, z, y, w, h: w * .34, x: side * (XF - .35 - w / 2), door: DOORS[i], scheme: [[3, 1, 1], [6, 5, 5], [3, 1, 5], [6, 5, 1]][i % 4] })).filter(s => pathClear(s.x, s.y, s.z, s.w / 2 + 3.4));
// does sign s stand between the opening shot and sign q? (their outlines seen from the first camera overlap, s nearer)
function hides(s, q) {
  const view = o => { const pts = [-1, 1].flatMap(a => [-1, 1].map(b => [o.x + a * o.w / 2, o.y + b * o.h / 2, o.z])).map(([x, y, z]) => [Math.atan2(x, -z), Math.atan2(y - C0[1], -z)]);
    return [Math.min(...pts.map(p => p[0])), Math.max(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[1]))]; };
  const a = view(s), b = view(q), m = .012;
  return s.z > q.z && a[0] < b[1] + m && a[1] > b[0] - m && a[2] < b[3] + m && a[3] > b[2] - m;
}
// the live signs: big neon frames up on the roofs, facing back up the street toward the opening shot
const INFO = [];
for (const [key, side, before, w, h, scheme] of [['time', -1, -24, 9, 4, [3, 1, 1]], ['date', 1, -22, 10, 3.2, [6, 5, 5]], ['weather', 1, -38, 11.5, 3.4, [3, 1, 5]]]) {
  const b = B.find(q => q.side === side && q.z0 < before && q.floors <= 9 && !q.door && !q.info); if (!b) continue;
  b.info = true; const x = side * (XF + w / 2 + .6), z = b.z0 - 1.8, prev = INFO.filter(f => f.side === side).at(-1);
  let y = Math.max(b.h, ...B.filter(q => q.side === side && q.z0 > b.z0 && q.z0 < b.z0 + 16).map(q => q.h)) + 1.2 + h / 2; // clear of the roofs just in front
  if (prev) y = Math.max(y, C0[1] - (C0[1] - prev.y - prev.h / 2) * z / prev.z + h / 2 + .8); // and seen above the frame in front of it
  INFO.push({ key, side, x, z, w, h, y, roof: b.h, scheme });
}
for (const side of [-1, 1]) for (let z = 18; z > ZEND + 4; z -= R(3.2, 6.4)) { // signs hung out over the road, overlapping down the street
  const blade = rnd() < .4, L = blade ? R(.9, 1.5) : R(2.4, 5.2), H = blade ? R(3.2, 7.5) : R(1.3, 2.8), y0 = pick([4.9, 6.3, 7.9, 9.7, 11.8, 14.2]) + R(0, .7);
  if (y0 < 9 && nearDoor(side, z, 6)) continue; // nothing low hangs edge-on in front of a door's shop
  const x = side * (XF - .35 - L / 2);
  if (!pathClear(x, y0 + H / 2, z, Math.max(L, H) / 2 + 3.4)) continue; // nothing brushes past the lens
  const vert = blade, text = vert ? pick(BLADE) : (rnd(), pick(LAT)), s = { kind: 'proj', side, z, x, w: L, h: H, y: y0 + H / 2, text, vert, scheme: pick(SCHEMES), fl: rnd() < .1 ? 1 + rnd() * 40 : 0, chase: !vert && rnd() < .08 };
  if (!SLOTS.some(q => q.side === side && Math.abs(q.z - z) < 4.2 && Math.abs(q.y - s.y) < (q.h + H) / 2 + 2.5 || hides(s, q))) SIGNS.push(s); // dashboard signs hang here, in plain view
}
// two vertical signs frame each door's shop in the final shot; now and then one flickers gently
for (const d of DOORS) for (const f of [1, -1]) SIGNS.push({ kind: 'proj', side: d.side, z: d.z + f * 4.2, x: d.side * (XF - .9), w: 1.1, h: 2, y: 5.6, text: pick(['OPEN', 'EPOCH', 'TEA', 'BAR', 'JADE']), vert: true, scheme: f > 0 ? [6, 5, 5] : [3, 1, 1], fl: f < 0 && rnd() < .5 ? 7 : 0 });
for (const s of SIGNS) light(s.kind === 'face' ? s.x - s.side * .8 : s.x, s.y, s.z, Math.max(s.w, s.h) * .55 + 1.5, typeof s.scheme === 'string' ? .34 : .3, typeof s.scheme === 'string' ? (s.scheme === 'box' ? 2 : 5) : s.scheme[1]);
for (const d of DOORS) light(d.side * (XF - .9), 4.05, d.z, 3.2, .4, 1); // a door sign's own spill (the destination's sign is drawn once its name is known)
for (const s of SLOTS) light(s.x, s.y, s.z, s.w * .55 + 1.5, .34, s.scheme[1]);
for (const f of INFO) light(f.x, f.y, f.z + 1, 6, .3, f.scheme[1]);
const LAMPS = [];
for (let z = 10, side = -1; z > ZEND + 5; z -= 33, side = -side) if (!nearDoor(side, z, 7)) { LAMPS.push({ side, z }); light(side * 4.3, 8.3, z, 8.5, .22, 2); }
binLights();

function facade(b) {
  const side = b.side, xf = side * XF, w = b.z0 - b.z1, n = side > 0 ? 2 : 1, U = [0, 0, 1], V = [0, 1, 0];
  const field = (u, v, s) => {
    if (v < GF) { // street level: lit shop interiors between dark pillars, or a shutter
      const sh = b.shops.find(q => u >= q.z1 - b.z1 - 1e-6 && u <= q.z1 - b.z1 + q.w + 1e-6) || b.shops[0], lu = u - (sh.z1 - b.z1);
      if (lu < .3 || lu > sh.w - .3 || v > 3.02) return .015;
      if (!sh.open) { TI = 1; return s < .09 && (v * 8.5) % 1 < .3 ? .1 : .04; }
      TI = sh.teal ? 5 : 2;
      if (v > 2.62) { TI = sh.teal ? 6 : 3; return sh.b * 1.2; } // strip lights along the ceiling
      const back = sh.b * (.42 + .22 * v / 2.6); // the lit back wall, brighter toward the ceiling lights
      if (s > .13) return back;
      const sv = (v - .3) % .62, item = (lu + hash(Math.floor((v - .3) / .62), b.id) * .4) % .38;
      if (sv < .06) return sh.b * .9; // a shelf edge catching the light
      return sv < .34 && item < .24 ? sh.b * .12 : back; // goods in a row, in silhouette
    }
    const k = Math.floor((v - GF) / FL), ly = v - GF - k * FL, cw = w / b.nwin, c = Math.floor(u / cw), lu = u / cw - c;
    if (k >= b.floors) return ly < .6 && s < .5 ? (ly > .48 ? .09 : .015) : .015; // parapet
    if (ly < .12 && s < .4) return .055; // floor band
    if (lu > .16 && lu < .84 && ly > .8 && ly < 2.45) {
      if (Math.abs(lu - .5) < .03 && s < .13) return .01;
      const hs = hash(b.id + c * 7.31, k * 3.17), q = hash(b.id + c, k + 9);
      if (hs < b.lit) { // lit rooms, some with one curtain drawn; one in nine switches off for a while now and then
        if (hash(b.id * 7 + c, k * 3 + 1) < .11) FLK = 300 + hash(c + b.id, k * 5);
        TI = q < .12 ? 3 : q < .7 ? 2 : 1; const curtain = hash(c * 3 + b.id, k * 7) < .4 && lu > .5 ? .45 : 1;
        return (.22 + .3 * hash(c + b.id * 3, k)) * curtain * (.8 + .2 * (ly - .8) / 1.65);
      }
      if (b.cool && hs > .88) { TI = q < .4 ? 6 : 5; return .3; }
      return .02;
    }
    return .012;
  };
  const strips = b.door ? [] : [[0, GF]]; // a door's shop draws its own street level (doorShop)
  for (let y = GF; y < b.h - 1e-6; y += FL) strips.push([y, Math.min(b.h, y + FL)]);
  for (const [y0, y1] of strips) { // one strip per storey, each with its own dot pitch
    area([xf, y0, b.z1], U, V, w, y1 - y0, n, (u, v, ss) => field(u, v + y0, ss), { recv: y0 < GF ? .5 : .22, k: b.door ? .8 : 1, tile: 4.5 });
  }
  if (!b.door) box(xf, 0, b.z1, xf + side * b.depth, b.h, b.z0);
  // storey details: balconies with a lit rail, or air-con boxes under the windows
  for (let k = 0; k < b.floors; k++) {
    const y = GF + k * FL;
    if (b.bal && k > 0) { // the first floor over the shops stays flat: that is where the signs hang
      const d = .85, s = lod(xf - side * d, y + .5, (b.z0 + b.z1) / 2, w / 2, n);
      box(xf, y - .14, b.z1 + .1, xf - side * d, y + 1.05, b.z0 - .1);
      sheet([xf - side * d, y - .14, b.z1 + .1], U, V, w - .2, 1.19, n, s, (u, v) => v > 1.05 ? (TI = 1, .22) : v < .1 ? .06 : .015);
      if (s < .35) sheet([xf, y + 1.05, b.z1 + .1], [0, 0, 1], [-side, 0, 0], w - .2, d, 3, s, () => .02);
    } else if (b.ac) for (let c = 0; c < b.nwin; c++) {
      if (hash(b.id + c * 3.3, k * 5.1) < .42) continue;
      const zc = b.z1 + (c + .5) * w / b.nwin + R(-.25, .25), y0 = y + .22, s = Math.min(.09, lod(xf, y0, zc, .5, n));
      box(xf, y0, zc - .37, xf - side * .5, y0 + .48, zc + .37);
      sheet([xf - side * .5, y0, zc - .37], U, V, .74, .48, n, s, (u, v, ss) => (u < ss || u > .74 - ss || v > .48 - ss) ? (TI = 1, .14) : ss < .05 && (v * 14) % 1 < .35 ? .08 : .035);
      sheet([xf, y0 + .48, zc - .37], [0, 0, 1], [-side, 0, 0], .74, .5, 3, s, () => .07);
    }
  }
  // canopy over each shop, with downlights along its edge
  for (const sh of b.shops) {
    const z0 = sh.z1 + .15, z1 = sh.z1 + sh.w - .15, zc = (z0 + z1) / 2;
    box(xf, 3.02, z0, xf - side * .9, 3.16, z1);
    line([xf - side * .9, 3.12, z0], [xf - side * .9, 3.12, z1], .2, 2, { n });
    if (sh.open) for (let z = z0 + .5, i = 0; z < z1 - .3; z += 1.05) pt(xf - side * .55, 3.0, z, .85, -1.05, rk(i++), 3, 0);
  }
  // roof: a parapet rim, water tanks, the odd antenna with a slow red light
  const rs = lod(xf + side * b.depth / 2, b.h, (b.z0 + b.z1) / 2, Math.hypot(w, b.depth) / 2, 3);
  area([xf, b.h, b.z1], [0, 0, 1], [side, 0, 0], w, b.depth, 3, (u, v, s) => {
    const e = Math.min(u, w - u, v, b.depth - v); if (e < Math.max(.3, s * .8)) { TI = 1; return .15; }
    return .015 + .05 * (hash(Math.floor(u / 1.7) + b.id, Math.floor(v / 1.7)) > .8);
  }, { recv: 0 });
  for (let i = 0, nt = (rnd() * 3) | 0; i < nt; i++) {
    const tz = R(b.z1 + 1.5, b.z0 - 1.5), tx = xf + side * R(2, b.depth - 2), th = R(1.2, 2.2);
    box(tx - .8, b.h, tz - .7, tx + .8, b.h + th, tz + .7);
    sheet([tx - .8, b.h + th, tz - .7], [0, 0, 1], [1, 0, 0], 1.4, 1.6, 3, Math.max(rs, .12), (u, v, s) => Math.min(u, 1.4 - u, v, 1.6 - v) < s ? (TI = 1, .12) : .03, 0, 0, false);
  }
  if (rnd() < .35) { // a rooftop hut with its door open and lit
    const hz = R(b.z1 + 1.5, b.z0 - 2.5), hx = xf + side * R(3, b.depth - 3);
    box(hx - 1.2, b.h, hz - 1, hx + 1.2, b.h + 2.4, hz + 1);
    sheet([hx - 1.2, b.h, hz + 1.02], [1, 0, 0], [0, 1, 0], 2.4, 2.4, 4, Math.max(rs, .1), (u, v) => u > .8 && u < 1.6 && v < 2 ? (TI = 2, .55) : v > 2.25 ? (TI = 1, .14) : .02, 0, 0, 0);
  }
  if (rnd() < .25) { const ax = xf + side * R(2, b.depth - 2), az = R(b.z1 + 1, b.z0 - 1), ah = R(3, 6); line([ax, b.h, az], [ax, b.h + ah, az], .1, 1, { recv: false }); pt(ax, b.h + ah + .1, az, .8, .25, .5, 1, 0, 200 + rnd() * 6); }
}
function sideWalls() { // the tops of party walls that stand above a lower neighbour face up or down the street
  for (const side of [-1, 1]) {
    const row = B.filter(b => b.side === side);
    row.forEach((b, i) => {
      const prev = row[i - 1], next = row[i + 1];
      for (const [nb, z, n] of [[prev, b.z0, 4], [next, b.z1, 5]]) {
        const y0 = nb ? nb.h : 0; if (b.h - y0 < 2) continue;
        const x0 = side * XF;
        area([x0, y0, z], [side, 0, 0], [0, 1, 0], b.depth, b.h - y0, n, (u, v) => {
          const c = Math.floor(u / 2.6), k = Math.floor((v + y0) / FL), lu = u / 2.6 - c, ly = (v + y0) / FL - k;
          if (lu > .3 && lu < .7 && ly > .3 && ly < .78 && hash(b.id + c * 5 + n, k) < .22) { TI = 2; return .4; }
          return v > b.h - y0 - .25 ? (TI = 1, .09) : .012;
        }, { recv: .3 });
      }
    });
  }
}
function towers() { // taller blocks set back behind the tenements, and a far skyline under the hills
  const grid = (o, U, wu, hv, n, k, id, lit, far) => area(o, U, [0, 1, 0], wu, hv, n, (u, v, s) => {
    const c = Math.floor(u / 2.2), k = Math.floor(v / 3.2), lu = u / 2.2 - c, ly = v / 3.2 - k;
    if (v > hv - Math.max(.4, s)) { TI = 1; return far ? .3 : .1; }
    if (far && (u < s * 1.2 || u > wu - s * 1.2)) { TI = 1; return .16; } // the tower's edges, so it reads as a building
    if (far) { const q = hash(id + Math.floor(u / 7), Math.floor(v / 7)); if (q > lit) return -1; TI = q < lit * .35 ? 6 : q < lit * .55 ? 3 : 2; return .3 + .3 * hash(id, Math.floor(v / 7)); } // a whole office floor lit, seen from across the water
    if (lu > .2 && lu < .8 && ly > .3 && ly < .82) { const q = hash(id + c * 3.7, k * 1.3); if (q < lit) { TI = q < lit * .35 ? 6 : q < lit * .5 ? 3 : 2; return far ? .45 + .2 * hash(c, k) : .2 + .3 * hash(c, k + id); } }
    return far ? -1 : .012;
  }, { k, g: far ? 2 : 0, recv: 0, tile: far ? 40 : 8 });
  for (const side of [-1, 1]) for (let z = -95; z > -215; z -= R(14, 26)) { // only in the middle distance: the opening looks over the near rooftops
    const x0 = side * R(24, 34), d = R(12, 20), w = R(12, 20), h = R(30, 66) * clamp(1 - (-z - 60) / 330, .4, 1), id = rnd() * 99; // stepping down toward the waterfront
    box(x0, 0, z - w, x0 + side * d, h, z);
    grid([x0, 0, z - w], [0, 0, 1], w, h, side > 0 ? 2 : 1, 1.1, id, R(.2, .45), false);
    grid([x0 + (side > 0 ? 0 : -d), 0, z], [1, 0, 0], d, h, 4, 1.1, id + 1, R(.2, .45), false);
  }
  for (let i = 0; i < 70; i++) { // the island across the harbour: office towers, lit floor by floor
    const x = R(-760, 760), z = R(-700, -1150), w = R(18, 42), h = R(60, 230) * (1 - .5 * Math.abs(x) / 760) * (rnd() < .08 ? 1.4 : 1), id = rnd() * 99;
    box(x - w / 2, 0, z - w, x + w / 2, h, z, 2);
    grid([x - w / 2, 0, z], [1, 0, 0], w, h, 4, 1.1, id, R(.25, .55), true);
    if (h > 150) pt(x, h + .5, z - w / 2, .85, 4, 0, 1, 0, 200 + rnd() * 6, 2);
  }
  // hills: a dark ridge cut out of the glowing sky, rimmed with dots, a few lights on the slopes
  const ridge = x => 55 + 120 * noise1(x / 520 + 3.1) + 30 * noise1(x / 150 + 7), Z = -1700;
  for (let x = -2200; x < 2200; x += 40) quad([x, 0, Z], [x + 40, 0, Z], [x + 40, ridge(x + 40), Z], [x, ridge(x), Z], 2);
  for (let x = -2200; x < 2200; x += 7) pt(x, ridge(x) - 1, Z + 2, .2, -7, rk(Math.round(x / 7) & 255), 1, 0, 0, 2);
  for (let i = 0; i < 70; i++) { const x = R(-1200, 1200), y = ridge(x) * R(.15, .85); pt(x, y, Z + 3, R(.25, .55), 7, .5, pick([2, 2, 3, 6]), 0, 0, 2); }
}
function sky() { // a back sheet far beyond everything: the city's crimson glow, brightest low down the street
  const sp = .0052, Rs = 3000;
  for (let j = 0, e = -.01; e < .5; j++, e += sp * .866) for (let i = 0, a = -1 + (j & 1) * sp / 2; a < 1.35; i++, a += sp / Math.cos(Math.min(e, 1))) {
    const glow = Math.exp(-Math.max(0, e) / .13), core = Math.exp(-((a / .6) ** 2));
    const t = .02 + .62 * glow * (.4 + .6 * core) + .07 * Math.exp(-Math.max(0, e) / .35);
    pt(Math.sin(a) * Math.cos(e) * Rs, Math.sin(e) * Rs, -Math.cos(a) * Math.cos(e) * Rs, t, sp * Rs, rk(i, j), e < .07 ? 1 : 0, 0, 0, 1);
  }
}
function street() { // pavements, asphalt, kerbside double yellow lines, tram rails, all catching the spill
  for (let z = 22; z > ZEND; z -= 4) {
    for (const [x0, x1, kind] of [[-XF, -KERB, 0], [-KERB, KERB, 1], [KERB, XF, 0]]) {
      area([x0, 0, z - 4], [1, 0, 0], [0, 0, 1], x1 - x0, 4, 3, () => kind ? .006 : .012, { k: 1.15, recv: .3, tile: 2.8 }); // tiles: the road at the camera's feet is fine, a few metres off coarser
    }
  }
  for (const side of [-1, 1]) {
    longLine([side * KERB, .14, 22], [side * KERB, .14, ZEND], .05, 1, 12, .5);
    for (const d of [.42, .56]) longLine([side * (KERB - d), .02, 22], [side * (KERB - d), .02, ZEND], .07, 2, 12, .3); // kerbside double yellow lines
    for (const r of [-.53, .53]) longLine([side * 1.6 + r, .03, 22], [side * 1.6 + r, .03, ZEND], .03, 1, 12, .7);
    longLine([side * 1.6, 5.9, 22], [side * 1.6, 5.9, ZEND], .05, 1, 12, 0); // tram contact wires
  }
  line([-XF - 6, 1.05, ZEND - 2], [XF + 6, 1.05, ZEND - 2], .14, 2, { s: .4 }); // the harbour railing
  for (let z = 20; z > ZEND + 3; z -= 9) for (const x of [-3.3, 3.3]) line([x, .02, z], [x, .02, z - 3], .09, 3, { recv: .3 }); // dashed lane lines
  for (let z = 4; z > ZEND + 5; z -= 30) { // tram wire spans and their poles
    for (const side of [-1, 1]) if (!nearDoor(side, z, 7)) line([side * 5.75, 0, z], [side * 5.75, 7.3, z], .07, 1);
    if (pathClear(0, 6.6, z, 3.5)) line([-5.75, 7.0, z], [5.75, 7.0, z], .05, 1, { sag: .4, recv: 0 });
  }
  for (let z = 14; z > ZEND + 5; z -= R(5, 13)) { // loose cables strung across between the facades
    const y = R(7.5, 19), y2 = y + R(-1.5, 1.5);
    if (pathClear(0, y, z, 4)) line([-XF, y, z], [XF, y2, z + R(-2, 2)], .05, 1, { sag: R(.3, 1.3), recv: .2 });
  }
  for (const L of LAMPS) { // street lamps: a pole, an arm over the road, a white-hot head
    const x = L.side * 5.9, hx = L.side * 4.3;
    line([x, 0, L.z], [x, 8.6, L.z], .1, 1); line([x, 8.6, L.z], [hx, 8.45, L.z], .1, 1);
    pt(hx, 8.38, L.z, .95, .3, 0, 3, 0);
  }
}
function signs() { // every word in the dot font, crisp at any distance
  for (const sg of SIGNS) {
    if (sg.kind === 'face') { box(sg.x, sg.y - sg.h / 2, sg.z - sg.w / 2, sg.x + sg.side * .1, sg.y + sg.h / 2, sg.z + sg.w / 2); dotSign([sg.x - sg.side * .04, sg.y, sg.z], [0, 0, sg.side], sg.side > 0 ? 2 : 1, sg.text, sg.w, sg.h, sg, sg.fl); continue; }
    box(sg.x - sg.w / 2, sg.y - sg.h / 2, sg.z - .05, sg.x + sg.w / 2, sg.y + sg.h / 2, sg.z + .05);
    for (const f of [1, -1]) dotSign([sg.x, sg.y, sg.z + f * .08], [f, 0, 0], f > 0 ? 4 : 5, sg.text, sg.w, sg.h, sg, sg.fl);
    line([sg.side * XF, sg.y + sg.h / 2 + .2, sg.z], [sg.x - sg.side * sg.w / 2, sg.y + sg.h / 2 + .2, sg.z], .07, 1);
    if (sg.chase) for (const f of [1, -1]) { const bw = sg.w + .12, bh = sg.h + .12, k = Math.round(2 * (bw + bh) / .22); // marquee bulbs round the frame
      for (let q = 0; q < k; q++) { const [u, v] = perim(bw, bh, q / k * 2 * (bw + bh)); pt(sg.x + f * (u - bw / 2), sg.y + v - bh / 2, sg.z + f * .09, .7, -.22, rk(q), 3, f > 0 ? 4 : 5, 50 + (q % 4) / 4); } }
  }
}
// moving things: each in its own group, slid along the street every frame
const MOVERS = [
  { g: 3, x: -1.6, z: -96, v: -2.4, kind: 'tram', away: true },   // tram heading away on the left track: its back toward us
  { g: 4, x: 1.6, z: -236, v: 3.2, kind: 'tram', away: false },   // tram coming up the right track: its front toward us
  { g: 5, x: -3.9, z: -36, v: -7.5, kind: 'taxi', away: true },
  { g: 6, x: 3.9, z: -178, v: 6.5, kind: 'taxi', away: false },
  { g: 9, x: -3.9, z: -150, v: -5.2, kind: 'taxi', away: true },
  { g: 10, x: 3.9, z: -290, v: 5.8, kind: 'taxi', away: false },
  { g: 11, x: -3.9, z: -250, v: -6.2, kind: 'taxi', away: true },
];
// Traffic keeps the wall clock, so the start page and the transition that follows it agree on where every car is.
const LOOP = [-360, 30], wrapZ = z => { const L = LOOP[1] - LOOP[0]; return LOOP[0] + (((z - LOOP[0]) % L) + L) % L; };
const moverZ = (m, clock) => wrapZ(m.z + m.v * clock);
// During the flight a vehicle never shares the lens's space or stands between it and the shop: one still short of
// its zone eases to a stop, as at a tram stop; one already in it speeds clear before the camera arrives. [from, to, by]
// The zones follow the flight r: the tram track it lands on, and the lanes it crosses to reach the shop (the far-side taxis never meet it).
const HAZ = (m, r) => { const own = m.x * r.side < 0; return Math.abs(m.x) > 3 ? (own ? null : [r.z - 5.8, r.z + 10, r.tTurn]) : own ? [r.z - 8, r.zLow + 8, r.tLow] : [r.z - 9.5, r.z + 16, r.tTurn]; }; // vehicle centres: the bodies reach 6 m (tram) or 2.3 m (taxi) beyond
function flightZ(m, zs, t, r) {
  const H = HAZ(m, r), free = zs + m.v * t; if (!H) return free;
  const d = Math.sign(m.v), sp = Math.abs(m.v), entry = d > 0 ? H[0] : H[1], exit = d > 0 ? H[1] : H[0];
  if (d * (zs + m.v * END) < d * entry || d * zs >= d * exit) return free; // never gets there, or already past it
  const room = d * entry - 3 - d * zs;
  if (room > 0) { const r = Math.max(room, sp * sp / 12); return zs + d * r * (1 - Math.exp(-sp * t / r)); } // brakes at 12 m/s² at most, into the 3 m margin if need be
  const tA = H[2], need = d * exit + 2 - d * (zs + m.v * tA); if (need <= 0) return free;
  const a = 2 * need / (tA * tA), tt = Math.min(t, tA);
  return free + d * (.5 * a * tt * tt + a * tA * Math.max(0, t - tA));
}
function vehicles() {
  for (const m of MOVERS) {
    const g = m.g;
    if (m.kind === 'tram') {
      const L = 12, Wd = 2.3, H = 4.7, x0 = m.x - Wd / 2, z0 = m.z - L / 2, s = .11;
      box(x0, .35, z0, x0 + Wd, H, z0 + L, g);
      const face = (u, v) => { // the end facing us: two decks of lit windows, a destination box, head or tail lights
        if (v > 4.15 && v < 4.5 && u > .55 && u < 1.75) { TI = 3; return .78; }
        if ((v > 1.35 && v < 2.25 || v > 2.95 && v < 3.9) && u > .2 && u < 2.1 && Math.abs(u - 1.15) > .06) { TI = 2; return .55; }
        if (v > .6 && v < .9 && (u < .45 || u > 1.85)) { TI = m.away ? 1 : 3; return .95; }
        if (v > 2.35 && v < 2.85) { TI = 5; return .22; }
        return v < .45 ? -1 : (TI = 0, .06);
      };
      sheet([x0, .35, z0 + L + .04], [1, 0, 0], [0, 1, 0], Wd, H - .35, 4, s, (u, v) => face(u, v + .35), 0, g, false);
      const sideX = m.x < 0 ? x0 + Wd + .04 : x0 - .04;
      sheet([sideX, .35, z0], [0, 0, 1], [0, 1, 0], L, H - .35, m.x < 0 ? 1 : 2, s, (u, v) => {
        v += .35; if ((v > 1.35 && v < 2.25 || v > 2.95 && v < 3.9) && (u % 1.15) > .14 && u > .3 && u < L - .3) { TI = 2; return .5; }
        if (v > 2.35 && v < 2.85) { TI = hash(Math.floor(u / 3), m.g) > .5 ? 5 : 1; return .2; }
        return (TI = 0, .05);
      }, 0, g, false);
      sheet([x0, H + .03, z0], [1, 0, 0], [0, 0, 1], Wd, L, 3, .2, (u, v) => (u < .25 || u > Wd - .25) ? (TI = 1, .1) : .03, 0, g, false);
      line([m.x, H, m.z], [m.x, 5.85, m.z - 2], .25, 2, { s: .1, g, recv: false });
      if (!m.away) sheet([m.x - 1.4, .02, z0 + L + 1], [1, 0, 0], [0, 0, 1], 2.8, 14, 3, .22, (u, v) => .3 * Math.exp(-(((u - 1.4) / 1) ** 2)) * Math.exp(-v / 6), 0, g, false);
    } else {
      const L = 4.5, Wd = 1.75, H = 1.45, x0 = m.x - Wd / 2, z0 = m.z - L / 2, s = .065;
      box(x0, .2, z0, x0 + Wd, H, z0 + L, g);
      sheet([x0, .2, z0 + L + .03], [1, 0, 0], [0, 1, 0], Wd, H - .2, 4, s, (u, v) => {
        v += .2;
        if (v > .62 && v < .82 && (u < .32 || u > Wd - .32)) { TI = m.away ? 1 : 3; return 1; }
        if (v > .95 && v < 1.35 && u > .2 && u < Wd - .2) return (TI = 0, .05);
        return (TI = 0, .16);
      }, 0, g, false);
      sheet([x0, H + .02, z0 + .4], [1, 0, 0], [0, 0, 1], Wd, L - .8, 3, s, (u, v) => (u < .12 || u > Wd - .12) ? (TI = 0, .2) : .1, 0, g, false);
      panel([m.x, H + .2, z0 + L * .55], [1, 0, 0], [0, 1, 0], .7, .2, 4, .05, () => (TI = 3, .7), 0, g);
      if (!m.away) sheet([m.x - 1, .02, z0 + L + .5], [1, 0, 0], [0, 0, 1], 2, 9, 3, .2, (u, v) => .28 * Math.exp(-(((u - 1) / .7) ** 2)) * Math.exp(-v / 4), 0, g, false);
      else sheet([m.x - .9, .02, z0 + L + .1], [1, 0, 0], [0, 0, 1], 1.8, 2.2, 3, .16, (u, v) => (TI = 1, .2 * Math.exp(-v / .9)), 0, g, false);
    }
  }
}
function doorShop(d, dest) { // a door's shop: display windows, a glass double door (the destination's leaves are groups 7 and 8), a bright interior behind it
  const sd = d.side, xf = sd * XF, zc = d.z, z1 = zc - 3.5, n = sd > 0 ? 2 : 1, U = [0, 0, 1], V = [0, 1, 0], X = [sd, 0, 0], s = Math.max(.06, lod(xf, 2, zc, 4)), dz0 = zc - .95, dz1 = zc + .95, DH = 2.55, VD = VEST;
  // the building occluder leaves a doorway open onto a lit vestibule, deep enough for the camera to go in
  box(xf, DH, z1, xf + sd * 13, 30, zc + 3.5); box(xf, 0, z1, xf + sd * 13, DH, dz0); box(xf, 0, dz1, xf + sd * 13, DH, zc + 3.5); box(xf + sd * (VD + .05), 0, dz0, xf + sd * 13, DH, dz1);
  sheet([xf + sd * VD, 0, dz0], U, V, 1.9, DH, n, s, (u, v) => (TI = v > 2 ? 3 : 2, .62 + .2 * Math.exp(-(((u - .95) / .5) ** 2))), 0, 0, false);
  sheet([xf, .01, dz0], X, [0, 0, 1], VD, 1.9, 3, s, (u) => (TI = 1, .22 * (1 - u / (VD * 1.6))), 0, 0, false);
  for (const [z, nz] of [[dz0, 4], [dz1, 5]]) sheet([xf, 0, z], X, V, VD, DH, nz, s, (u, v) => (TI = 1, .1 + .08 * u / VD + (v > 2.3 ? .1 : 0)), 0, 0, false);
  for (let x = .9; x < VD - .4; x += 1.1) pt(xf + sd * x, DH - .04, zc, .9, .09, .5, 3, 0); // downlights along the ceiling
  const field = (u, v) => { // storefront around the door
    const z = z1 + u;
    if (z > dz0 - .02 && z < dz1 + .02 && v < DH) return -1;
    if (u < .3 || u > 6.7 || v > 3.02) return .015;
    if (v > .45 && v < 2.9 && (z < dz0 - .25 || z > dz1 + .25)) { // display windows
      TI = v > 2.55 ? 3 : 2; if (v > 2.55) return .6;
      const sv = (v - .45) % .7, item = (u + Math.floor((v - .45) / .7) * .17) % .45;
      return sv < .05 ? .42 : sv < .36 && item < .26 ? .05 : .2 + .14 * (v - .45) / 2.1; // shelves, goods in silhouette
    }
    if (z < dz0 - .02 || z > dz1 + .02) { TI = 1; return Math.abs(z - (dz0 - .14)) < .05 || Math.abs(z - (dz1 + .14)) < .05 ? .3 : .03; }
    return .015;
  };
  sheet([xf, 0, z1], U, V, 7, GF, n, s, field);
  for (const [g, a, b] of [[7, dz0, zc], [8, zc, dz1]]) // door leaves: frame and a brass pull; the glass stays clear. Only the destination's slide.
    sheet([xf - sd * .04, 0, a], U, V, b - a, DH, n, s * .84, (u, v) => {
      const e = Math.min(u, b - a - u, v, DH - v); if (e < .07) { TI = 2; return .5; }
      if (Math.abs(u - (g === 7 ? b - a - .14 : .14)) < .03 && v > .9 && v < 1.7) { TI = 3; return .9; }
      return -1;
    }, 0, d === dest ? g : 0, false);
  for (const dz of [0, -.6, .6]) pt(xf - sd * .5, 2.9, zc + dz, .9, .1, .5, 3, 0);
}

// ---------- names and the live signs ----------
function cleanName(raw) {
  const cut = [...String(raw || '').trim()].slice(0, N).join('').trim() || 'Epoch';
  const plain = cut.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  return [...plain].every(c => c === ' ' || FONT[c]) ? { text: plain, font: true } : { text: cut, font: false };
}
console.assert(cleanName('Daily rhythm planner').text === 'DAILY RHYTHM P' && cleanName('  ').text === 'EPOCH' && cleanName('Café').text === 'CAFE' && !cleanName('日常').font, 'shop sign name rules');
const signText = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split('').filter(c => c === ' ' || FONT[c]).join('').replace(/\s+/g, ' ').trim().slice(0, 18);
const COND = { 'partly cloudy': 'CLOUDY' }; // the sign keeps to one short word
function infoText(key, c) {
  const now = new Date();
  if (key === 'time') return signText(c.time || now.toTimeString().slice(0, 5));
  if (key === 'date') return signText(c.date || now.toDateString().slice(0, 10));
  const w = c.weather;
  if (w === null) return 'HOTEL'; // Show weather is off: the frame is just a hotel sign
  if (!w || typeof w.temp !== 'number') return '—';
  return signText((ICON[w.icon] ? ICON[w.icon] + ' ' : '') + w.temp + '° ' + (COND[w.condition] || w.condition || ''));
}
console.assert(infoText('weather', { weather: { temp: 12, icon: 'cloud', condition: 'partly cloudy' } }) === '☁ 12° CLOUDY' && infoText('weather', { weather: { temp: null } }) === '—' && infoText('weather', { weather: null }) === 'HOTEL', 'weather sign rules');
const DECOR = ['NOODLES', 'TAILOR', 'TEA', 'HOTEL', 'BAR', 'JADE', 'CAFE', 'GOLD']; // a slot without a dashboard keeps a shop word
const slotDash = (c, i) => (Array.isArray(c.dashboards) ? c.dashboards : PV ? [{ name: 'Work', slug: 'work' }, { name: 'Personal', slug: 'personal' }, { name: 'Studio', slug: 'studio' }] : [])[i] || null;
const destOf = c => { const list = Array.isArray(c.dashboards) ? c.dashboards : null, d = list && list.find(x => x.slug === c.to || x.name === c.to); return { name: d ? d.name : c.to, dashboard: !!d || (!list && c.to !== 'home') }; };
function capture(fn) { const keep = PN, keepO = ON; fn(); const out = { pts: PB.slice(keep * STRIDE, PN * STRIDE), occ: OB.slice(keepO * 4, ON * 4) }; PN = keep; ON = keepO; return out; }
const heroSign = (name, d) => capture(() => { // the destination's name over its door
  const nm = cleanName(name), sd = d.side, x = sd * (XF - .14), yc = 4.05, H = 1.4, zc = d.z, U = [0, 0, sd], n = sd > 0 ? 2 : 1;
  if (nm.font) { // letters ignite left to right, the border tube with the last one
    const cols = [...nm.text].reduce((n, c) => n + gw(c) + 1, 0) - 1, w = clamp(cols * .14 + .9, 3.6, 6.8);
    box(x, yc - H / 2, zc - w / 2, sd * XF, yc + H / 2, zc + w / 2);
    dotSign([x - sd * .02, yc, zc], U, n, nm.text, w, H, [3, 1, 1], 0, 0, true, .14, true); // the only sign lettered this large
  } else { // characters outside the dot font (Chinese, Korean, ...) are drawn from the system font as neon
    const mask = textMask(nm.text, false), w = clamp(mask.W / mask.H * 1.1 + .8, 3.6, 6.8), sg = { w, h: H, mg: .06, scheme: [3, 1, 1], mask, tube: 0, noHalo: true };
    box(x, yc - H / 2, zc - w / 2, sd * XF, yc + H / 2, zc + w / 2);
    panel([x - sd * .02, yc, zc], U, [0, 1, 0], w, H, n, .032, signField(sg), 101); tube([x - sd * .02, yc, zc], U, n, w, H, .12, 1, 101);
  }
});
const hangSign = (s, name, decor) => capture(() => { // a dashboard's sign out over the street, lettered on both faces (an empty slot keeps a quiet shop word)
  const nm = decor ? { text: name, font: true } : cleanName(name), sc = decor ? [1, 0, 0] : s.scheme;
  box(s.x - s.w / 2, s.y - s.h / 2, s.z - .05, s.x + s.w / 2, s.y + s.h / 2, s.z + .05);
  if (nm.font) for (const f of [1, -1]) dotSign([s.x, s.y, s.z + f * .08], [f, 0, 0], f > 0 ? 4 : 5, nm.text, s.w, s.h, sc, 0, 0, false, decor ? .1 : .2, !decor);
  else { const sg = { w: s.w, h: s.h, mg: .1, scheme: sc, mask: textMask(nm.text, false), tube: .1, noHalo: true }; for (const f of [1, -1]) panel([s.x, s.y, s.z + f * .07], [f, 0, 0], [0, 1, 0], s.w, s.h, f > 0 ? 4 : 5, .045, signField(sg)); }
  line([s.side * XF, s.y + s.h / 2 + .2, s.z], [s.x - s.side * s.w / 2, s.y + s.h / 2 + .2, s.z], .07, 1, { recv: false });
});
const infoSign = (f, text) => capture(() => { // a rooftop frame on two legs
  box(f.x - f.w / 2, f.y - f.h / 2, f.z - .1, f.x + f.w / 2, f.y + f.h / 2, f.z + .1);
  dotSign([f.x, f.y, f.z + .12], [1, 0, 0], 4, text, f.w, f.h, f.scheme, 0, 0, false, .3, true);
  for (const dx of [-f.w / 2 + .4, f.w / 2 - .4]) line([f.x + dx, f.roof, f.z], [f.x + dx, f.y - f.h / 2, f.z], .08, 1, { recv: false });
});

// ---------- build ----------
let BUILD_MS = 0; const COUNTS = {};
function buildWorld(dest) { // dest: the door the flight goes through (its leaves slide); the world is otherwise the same in every mode
  const t0b = performance.now(), phase = (k, f) => { const n = PN; f(); COUNTS[k] = PN - n; };
  phase('facades', () => { for (const b of B) facade(b); }); phase('doors', () => { for (const d of DOORS) doorShop(d, dest); }); phase('walls', sideWalls); phase('towers', towers); phase('sky', sky); phase('street', street); phase('signs', signs); phase('vehicles', vehicles);
  BUILD_MS = performance.now() - t0b;
}

// ---------- GL ----------
const stage = document.getElementById('stage') || document.body, canvas = document.querySelector('canvas');
const api = window.hkStreet = { N, END, RM, mode: MODE, reduce: REDUCE, ready: false, frames: 0, build: null, setDoor: null, marks: {} };
let gl = null;
const VS_PTS = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos; layout(location=1) in vec4 a_p; layout(location=2) in vec3 a_q;
uniform mat4 u_vp; uniform vec3 u_cam; uniform float u_f, u_px, u_time, u_mirror, u_motion, u_ignite, u_maxp, u_gain; uniform vec3 u_off[12]; uniform vec3 u_pal[7];
out vec4 v_col; out vec2 v_rs; out float v_bloom;
const vec3 NV[6] = vec3[6](vec3(0), vec3(1,0,0), vec3(-1,0,0), vec3(0,1,0), vec3(0,0,1), vec3(0,0,-1));
const vec3 AA[6] = vec3[6](vec3(0), vec3(0,0,1), vec3(0,0,1), vec3(1,0,0), vec3(1,0,0), vec3(1,0,0));
const vec3 AB[6] = vec3[6](vec3(0), vec3(0,1,0), vec3(0,1,0), vec3(0,0,1), vec3(0,1,0), vec3(0,1,0));
void cull(){ gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; v_col = vec4(0); v_rs = vec2(0); v_bloom = 0.; }
void main(){
  int g = int(a_q.z + .5), ni = int(a_q.y + .5);
  vec3 p = g == 1 ? u_cam + a_pos : a_pos + u_off[g];
  float t = a_p.x * u_gain, fl = a_p.w;
  if (fl > 0. && fl < 50.) { // a faulty tube: soft breathing and a rare quick stutter
    float x = fract(u_time * .19 + fl * .618), k = .9 + .1 * sin(u_time * 1.7 + fl * 9.);
    if (x < .05) k *= .3 + .7 * step(.5, fract(x * 70.));
    t *= mix(1., k, u_motion);
  } else if (fl >= 50. && fl < 100.) t *= mix(1., .35 + .65 * step(.5, fract(fl - u_time * .9)), u_motion);
  else if (fl >= 100. && fl < 200.) { float on = clamp((u_ignite * 1.2 - (fl - 100.)) * 5., 0., 1.); t *= on < 1. ? on * (.5 + .5 * step(.4, fract(u_time * 17. + fl * 13.))) : 1.; }
  else if (fl >= 300.) { float ph = fract(u_time / 90. + (fl - 300.) * 7.31); t *= mix(1., .08 + .92 * (smoothstep(0., .05, ph) * (1. - smoothstep(.72, .77, ph))), u_motion); } // slow light changes: a room's lamp goes off, then on again
  else if (fl >= 200.) t *= mix(1., .2 + .8 * pow(.5 + .5 * sin(u_time * 2.2 + fl), 6.), u_motion);
  vec3 n = NV[ni], q = p; float refl = 1.;
  if (u_mirror > .5) { // wet asphalt: bright dots mirrored under the road, strongest at grazing angles
    if (t < .3 || g == 1 || p.y < .5) { cull(); return; }
    q = vec3(p.x, -p.y, p.z); n.y = -n.y;
    vec3 d = q - u_cam; float a = u_cam.y / max(1e-3, u_cam.y - q.y); vec3 hit = u_cam + d * a;
    float cosv = abs(d.y) / length(d), fres = .12 + .88 * pow(1. - cosv, 4.);
    refl = fres * (hit.z < -331. ? .6 : abs(hit.x) < 5.5 ? .5 : .12); // harbour water, wet asphalt, damp pavement
    if (refl < .02) { cull(); return; }
  }
  vec4 c = u_vp * vec4(q, 1.);
  if (c.w < .25) { cull(); return; }
  float dist = length(u_cam - q), spx = abs(a_p.y) * u_f / c.w, fA = 1., fB = 1.;
  vec3 dv = (u_cam - q) / dist;
  if (ni > 0) { // each lattice axis is thinned by how much it is squashed on screen, so a wall seen edge-on keeps even spacing instead of streaking
    if (dot(n, dv) <= 0.) { cull(); return; }
    float a = dot(AA[ni], dv), b = dot(AB[ni], dv); fA = sqrt(max(1. - a * a, .01)); fB = sqrt(max(1. - b * b, .01));
  }
  bool ln = a_p.y < 0.;
  float rA = (mod(a_p.z, 256.) + .5) / 256., rB = (floor(a_p.z / 256.) + .5) / 256.;
  // a halftone screen: thin both axes toward one square cell on screen, never finer than a few pixels
  float sA = spx * fA, sB = ln ? 0. : spx * fB, pitch = ln ? max(4., sA) : max(4.6, sqrt(sA * sB)), kA = min(1., sA / pitch), kB = ln ? 1. : min(1., sB / pitch);
  float fade = smoothstep(rA, rA + .1, kA * 1.1) * smoothstep(rB, rB + .1, kB * 1.1) * smoothstep(.8, 2.6, dist);
  if (fade <= .001) { cull(); return; }
  pitch = min(pitch, u_maxp);
  if (ln) t *= exp(-dist / 150.); // wires and rails fade into the distance instead of converging into a bright fan
  else if (g != 1 && g != 2) { float fog = 1. - exp(-dist / 190.); t = mix(t, .08, fog * .5); } // haze: far walls lift toward one soft tone
  vec2 ndc = c.xy / c.w; float vx = ndc.x * .5, vy = .05 - ndc.y * .5, vig = 1. - clamp((vx * vx * 1.2 + vy * vy * 1.6) * 1.15, 0., .6);
  float v = (.55 + .45 * min(t, 1.)) * vig * refl, r = .433 * pitch * sqrt(pow(max(t * refl, 0.), 1.25)) * (.8 + .2 * vig) * fade * u_px;
  if (r < .32) { cull(); return; }
  float lv = floor(min(1., v) * 8.), alpha = (.25 + .75 * (lv + 1.) / 8.) * (u_mirror > .5 ? .8 : 1.);
  if (r < .7) { alpha *= (r / .7) * (r / .7); r = .7; }
  int ti = int(a_q.x + .5);
  ti = ti <= 3 ? ti : clamp(ti, 4, 6);
  vec3 col = u_pal[ti];
  if (g != 1 && g != 2) col = mix(col, u_pal[0] * .9 + u_pal[1] * .25, (1. - exp(-dist / 220.)) * .45);
  gl_Position = c; gl_PointSize = 2. * r + 2.;
  v_col = vec4(col, alpha); v_rs = vec2(r, 2. * r + 2.);
  float bw = ti == 2 || ti == 3 || ti == 6 ? 1. : ti == 5 ? .7 : ti == 1 ? .35 : 0.;
  v_bloom = bw * smoothstep(.38, .62, v);
}`;
const FS_PTS = `#version 300 es
precision mediump float;
in vec4 v_col; in vec2 v_rs; in float v_bloom;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){ float d = length(gl_PointCoord - .5) * v_rs.y, a = clamp(v_rs.x - d + .5, 0., 1.) * v_col.a; if (a <= .002) discard; o0 = vec4(v_col.rgb * a, a); o1 = vec4(v_col.rgb * a * v_bloom, a * v_bloom); }`;
const VS_OCC = `#version 300 es
layout(location=0) in vec4 a_p; uniform mat4 u_vp; uniform vec3 u_off[12]; uniform float u_mirror;
void main(){ vec3 p = a_p.xyz + u_off[int(a_p.w + .5)]; if (u_mirror > .5) p.y = -p.y; gl_Position = u_vp * vec4(p, 1.); }`;
const FS_OCC = `#version 300 es
precision mediump float; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; void main(){ o0 = vec4(0,0,0,1); o1 = vec4(0,0,0,1); }`;
const VS_FULL = `#version 300 es
out vec2 uv; void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const FS_DOWN = `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D u_t; uniform vec2 u_d; out vec4 o;
void main(){ o = .25 * (texture(u_t, uv + u_d * vec2(-1,-1)) + texture(u_t, uv + u_d * vec2(1,-1)) + texture(u_t, uv + u_d * vec2(-1,1)) + texture(u_t, uv + u_d * vec2(1,1))); }`;
const FS_BLUR = `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D u_t; uniform vec2 u_d; out vec4 o;
void main(){ vec4 s = vec4(0); float w = 0.; for (int i = -6; i <= 6; i++) { float k = exp(-float(i * i) / 8.); s += texture(u_t, uv + u_d * float(i)) * k; w += k; } o = s / w; }`;
const FS_COMP = `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D u_s, u_g, u_b; uniform float u_fade, u_glow, u_lift; out vec4 o;
void main(){ vec3 s = texture(u_s, uv).rgb, g = texture(u_g, uv).rgb * u_glow, b = texture(u_b, uv).rgb * .6;
  vec3 c = s + g * (1. - s); c = c + b * (1. - c);
  c = mix(c, (1. - exp(-c * (1. + 5. * u_lift))) * vec3(1., .94, .86), min(1., u_lift * 3.)); // the doorway's light floods the frame: exposure up, highlights to warm white
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  o = vec4(c * u_fade + (n - .5) / 255., 1.); }`;
let PP, PO, PD, PBL, PC, WORLD, WORLD_OCC, EMPTY_VAO, half = false;
function prog(vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(p, i), name = a.name.replace('[0]', ''); u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
function litFirst(data) { // the dots bright enough to show in the wet road first, so its mirrored pass draws only those
  const n = data.length / STRIDE, out = new Float32Array(data.length); let a = 0, b = n;
  for (let i = 0; i < n; i++) out.set(data.subarray(i * STRIDE, i * STRIDE + STRIDE), (data[i * STRIDE + 3] >= .3 ? a++ : --b) * STRIDE);
  out.lit = a; return out;
}
function pointVAO(data) {
  const vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  for (const [loc, size, off] of [[0, 3, 0], [1, 4, 3], [2, 3, 7]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, off * 4); }
  gl.bindVertexArray(null); return { vao, buf, n: data.length / STRIDE, lit: data.lit ?? data.length / STRIDE };
}
function occVAO(data) {
  const vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0); gl.bindVertexArray(null); return { vao, buf, n: data.length / 4 };
}
const dropVAO = v => { if (v) { gl.deleteVertexArray(v.vao); gl.deleteBuffer(v.buf); } };
function target(w, h, fmt, depth = false, two = false) {
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const tex = []; for (let i = 0; i < (two ? 2 : 1); i++) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt === 'half' ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, fmt === 'half' ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); tex.push(t);
  }
  let rb = null; if (depth) { rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb); }
  return { fb, tex, rb, w, h };
}
let T = null, DW = 0, DH = 0, UPX = 1, LW = 1280, LH = 800;
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2), cw = Math.max(1, innerWidth), ch = Math.max(1, innerHeight);
  const cap = Math.min(1, Math.sqrt((MODE === 'background' ? 4.2e6 : 6.5e6) / (cw * ch * dpr * dpr))); // big windows render a capped buffer, scaled up by the compositor; the start page a little less
  const w = Math.round(cw * dpr * cap), h = Math.round(ch * dpr * cap);
  if (w === DW && h === DH) return false;
  DW = canvas.width = w; DH = canvas.height = h;
  const DK = clamp(Math.min(cw / 1280, ch / 800), .75, 1.6); // like the road: big screens draw bolder dots, not more of them
  UPX = dpr * cap * DK; LW = w / UPX; LH = h / UPX;
  if (T) for (const k in T) { gl.deleteFramebuffer(T[k].fb); T[k].tex.forEach(t => gl.deleteTexture(t)); if (T[k].rb) gl.deleteRenderbuffer(T[k].rb); }
  const f = half ? 'half' : 'rgba8', q = [Math.max(1, w >> 2), Math.max(1, h >> 2)], e = [Math.max(1, w >> 3), Math.max(1, h >> 3)];
  T = { scene: target(w, h, 'rgba8', true, true), g1: target(...q, f), g2: target(...q, f), b1: target(...q, f), b2: target(...e, f), b3: target(...e, f) };
  return true;
}
const PAL = (() => { // the road's palette: deep, accent, warm, white-hot, plus one quiet teal for a few signs
  const hx = h => [16, 8, 0].map(s => (parseInt(h.slice(1), 16) >> s & 255) / 255), mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
  const acc = hx('#ff6a2b'), teal = hx('#3fd8c8');
  return new Float32Array([mix(acc, hx('#5a0f3c'), .55), acc, mix(acc, [1, 1, 1], .3), mix(acc, [1, 1, 1], .7), mix(teal, hx('#0b2633'), .5), teal, mix(teal, [1, 1, 1], .62)].flat());
})();
function mats(c, aspect) {
  const fovY = Math.max(46 * DEG, 2 * Math.atan(.66 / aspect)), f = 1 / Math.tan(fovY / 2), n = .25, far = 6000;
  const P = new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + n) / (n - far), -1, 0, 0, 2 * far * n / (n - far), 0]);
  const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  const F = [sy * cp, sp, -cy * cp], Rt = [cy, 0, sy], Up = [Rt[1] * F[2] - Rt[2] * F[1], Rt[2] * F[0] - Rt[0] * F[2], Rt[0] * F[1] - Rt[1] * F[0]], p = c.pos, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const Vw = new Float32Array([Rt[0], Up[0], -F[0], 0, Rt[1], Up[1], -F[1], 0, Rt[2], Up[2], -F[2], 0, -dot(Rt, p), -dot(Up, p), dot(F, p), 1]);
  const M = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += P[k * 4 + j] * Vw[i * 4 + k]; M[i * 4 + j] = s; }
  return { vp: M, flog: (LH / 2) * f };
}
let door = 0;
api.setDoor = p => { door = clamp(p); api.marks.door = Math.max(api.marks.door || 0, door); }; // 0 closed, 1 leaves slid fully apart
function offsets(f) {
  const o = new Float32Array(36);
  for (const m of MOVERS) { const zs = moverZ(m, f.clock0); o[m.g * 3 + 2] = (f.t > 0 && f.route ? flightZ(m, zs, f.t, f.route) : moverZ(m, f.clock)) - m.z; }
  o[7 * 3 + 2] = -.92 * door; o[8 * 3 + 2] = .92 * door;
  return o;
}
function pass(fbo, w, h) { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo ? fbo.fb : null); gl.viewport(0, 0, w, h); }
function full(pr, tex, uniforms) {
  gl.useProgram(pr.p); gl.bindVertexArray(EMPTY_VAO);
  tex.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
  for (const [k, v] of Object.entries(uniforms)) typeof v === 'number' ? (k.startsWith('u_t') || k === 'u_s' || k === 'u_g' || k === 'u_b' ? gl.uniform1i(pr.u[k], v) : gl.uniform1f(pr.u[k], v)) : gl.uniform2fv(pr.u[k], v);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
const DYN = new Map(); // live signs: key -> { text, pts, occ, gain }
function setSign(key, text, build) { // (re)builds one live sign when its words change
  const d = DYN.get(key); if (d && d.text === text) return false;
  const geo = build(); if (d) { dropVAO(d.pts); dropVAO(d.occ); }
  DYN.set(key, { gain: 1, ...d, text, pts: pointVAO(geo.pts), occ: occVAO(geo.occ) }); return true;
}
let lastVP = null;
// f: { cam, clock, clock0, t, route, ignite, fade, lift, gains }
function render(f) {
  resize();
  const c = f.cam, m = mats(c, DW / DH), off = offsets(f), S = T.scene; lastVP = m.vp;
  pass(S, DW, DH); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  gl.clearColor(0, 0, 0, 1); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
  for (const mirror of [1, 0]) {
    gl.disable(gl.BLEND); gl.depthMask(true); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 4);
    gl.useProgram(PO.p); gl.uniformMatrix4fv(PO.u.u_vp, false, m.vp); gl.uniform3fv(PO.u.u_off, off); gl.uniform1f(PO.u.u_mirror, mirror);
    for (const o of [WORLD_OCC, ...[...DYN.values()].map(d => d.occ)]) { gl.bindVertexArray(o.vao); gl.drawArrays(gl.TRIANGLES, 0, o.n); }
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(PP.p); const u = PP.u;
    gl.uniformMatrix4fv(u.u_vp, false, m.vp); gl.uniform3fv(u.u_cam, c.pos); gl.uniform1f(u.u_f, m.flog); gl.uniform1f(u.u_px, UPX); gl.uniform1f(u.u_time, f.clock % 3600);
    gl.uniform1f(u.u_mirror, mirror); gl.uniform1f(u.u_motion, REDUCE ? 0 : 1); gl.uniform1f(u.u_ignite, f.ignite); gl.uniform1f(u.u_maxp, 18); gl.uniform3fv(u.u_off, off); gl.uniform3fv(u.u_pal, PAL);
    gl.uniform1f(u.u_gain, 1); gl.bindVertexArray(WORLD.vao); gl.drawArrays(gl.POINTS, 0, mirror ? WORLD.lit : WORLD.n);
    for (const [k, d] of DYN) { gl.uniform1f(u.u_gain, (f.gains && f.gains[k]) || 1); gl.bindVertexArray(d.pts.vao); gl.drawArrays(gl.POINTS, 0, d.pts.n); }
    if (mirror) { gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); }
  }
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
  const q = T.g1, e = T.b2;
  // glow: the whole picture, softly blurred (the road's 6 px glow); bloom: only warm and white-hot dots, blurred wide
  pass(T.g1, q.w, q.h); full(PD, [S.tex[0]], { u_t: 0, u_d: [1 / DW, 1 / DH] });
  const gs = 6 * UPX / 4 / 2; pass(T.g2, q.w, q.h); full(PBL, [T.g1.tex[0]], { u_t: 0, u_d: [gs / q.w, 0] }); pass(T.g1, q.w, q.h); full(PBL, [T.g2.tex[0]], { u_t: 0, u_d: [0, gs / q.h] });
  pass(T.b1, q.w, q.h); full(PD, [S.tex[1]], { u_t: 0, u_d: [1 / DW, 1 / DH] });
  pass(T.b2, e.w, e.h); full(PD, [T.b1.tex[0]], { u_t: 0, u_d: [.5 / q.w, .5 / q.h] });
  const bs = 18 * UPX / 8 / 2; pass(T.b3, e.w, e.h); full(PBL, [T.b2.tex[0]], { u_t: 0, u_d: [bs / e.w, 0] }); pass(T.b2, e.w, e.h); full(PBL, [T.b3.tex[0]], { u_t: 0, u_d: [0, bs / e.h] });
  pass(null, DW, DH); full(PC, [S.tex[0], T.g1.tex[0], T.b2.tex[0]], { u_s: 0, u_g: 1, u_b: 2, u_fade: f.fade, u_glow: .62 + .8 * (f.lift || 0), u_lift: f.lift || 0 });
  api.frames++;
}
function initGL(dest = null) {
  gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, preserveDrawingBuffer: !!PV, powerPreference: MODE === 'background' ? 'low-power' : 'high-performance' });
  if (!gl) return false;
  buildWorld(dest); api.build = { points: PN, occluders: ON / 3, ms: Math.round(BUILD_MS), counts: COUNTS, slots: SLOTS.length };
  PP = prog(VS_PTS, FS_PTS); PO = prog(VS_OCC, FS_OCC); PD = prog(VS_FULL, FS_DOWN); PBL = prog(VS_FULL, FS_BLUR); PC = prog(VS_FULL, FS_COMP);
  WORLD = pointVAO(litFirst(PB.subarray(0, PN * STRIDE))); WORLD_OCC = occVAO(OB.subarray(0, ON * 4)); EMPTY_VAO = gl.createVertexArray(); half = !!gl.getExtension('EXT_color_buffer_float');
  return true;
}

// ---------- the live signs from the context ----------
let ctx = {};
function liveSigns(c) {
  let changed = false;
  for (const f of INFO) changed = setSign('info:' + f.key, infoText(f.key, c), () => infoSign(f, infoText(f.key, c))) || changed;
  SLOTS.forEach((s, i) => { const d = slotDash(c, i), text = d ? d.name : DECOR[i % DECOR.length]; s.dash = d; changed = setSign('slot:' + i, (d ? 'd:' : 'w:') + text, () => hangSign(s, text, !d)) || changed; });
  return changed;
}
// screen rectangles of the dashboard signs (CSS px), nearest first: for hover, click and tests
function signRects() {
  if (!lastVP) return [];
  const M = lastVP, W = innerWidth, H = innerHeight, out = [];
  for (const [i, s] of SLOTS.entries()) {
    if (!s.dash) continue;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, ok = true;
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [s.x + dx * s.w / 2, s.y + dy * s.h / 2, s.z + .1], w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15];
      if (w < .3) { ok = false; break; }
      const sx = ((M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12]) / w * .5 + .5) * W, sy = (.5 - (M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13]) / w * .5) * H;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    if (ok && x1 > 0 && y1 > 0 && x0 < W && y0 < H) out.push({ slot: i, key: 'slot:' + i, slug: s.dash.slug, name: s.dash.name, x: x0, y: y0, w: x1 - x0, h: y1 - y0, d: -s.z });
  }
  return out.sort((a, b) => a.d - b.d);
}
api.signRects = signRects;

// ---------- start page ----------
const BG = { par: [0, 0], vel: [0, 0], aim: [0, 0], moved: -1e9, inside: false, hot: null, gains: {}, last: 0, drawn: -1e9, busy: true, raf: 0, leaving: false, frozen: null, stopped: true };
const paused = () => document.hidden || ctx.visible === false;
function bgFrame(now) {
  const dt = Math.min(.1, (now - (BG.last || now)) / 1000); BG.last = now;
  if (!REDUCE) { // a heavy camera on a slider: a critically damped spring toward the cursor, back to rest once the pointer rests or leaves
    const k = BG.leaving ? 9 : 3.2, want = BG.inside && now - BG.moved < 4000 && !BG.leaving ? BG.aim : [0, 0];
    for (const i of [0, 1]) { BG.vel[i] += ((want[i] - BG.par[i]) * k * k - 2 * k * BG.vel[i]) * dt; BG.par[i] += BG.vel[i] * dt; }
  }
  let busy = Math.hypot(...BG.vel) > .002 || Math.hypot(...BG.par) > .002;
  for (const [key] of DYN) if (key.startsWith('slot:')) {
    const want = key === BG.hot && !BG.leaving ? 1.55 : 1, g = BG.gains[key] || 1, next = REDUCE || BG.frozen ? want : g + (want - g) * (1 - Math.exp(-dt * 10));
    BG.gains[key] = Math.abs(next - want) < .005 ? want : next; busy = busy || BG.gains[key] !== want;
  }
  const clock = BG.frozen ? BG.frozen.clock : REDUCE ? 0 : Date.now() / 1000;
  render({ cam: startCam(REDUCE ? null : BG.par), clock, clock0: clock, t: 0, ignite: 1, fade: 1, lift: 0, gains: BG.gains });
  return busy;
}
function wake() { // every animation frame while something moves or the pointer is about (60 fps at most), 30 fps once idle; nothing while hidden
  if (BG.raf || paused()) return;
  BG.stopped = false;
  BG.raf = requestAnimationFrame(function tick(now) {
    BG.raf = 0; if (paused()) return;
    if (now - BG.drawn < (BG.busy || now - BG.moved < 4000 ? 13 : 29)) { BG.raf = requestAnimationFrame(tick); return; } // a fast display skips frames
    BG.drawn = now; BG.busy = bgFrame(now);
    if (!api.ready) requestAnimationFrame(announce);
    if (BG.frozen || REDUCE && !BG.busy) return; // reduced motion draws only when something changes
    BG.raf = requestAnimationFrame(tick);
  });
}
const stop = () => { cancelAnimationFrame(BG.raf); BG.raf = 0; BG.stopped = true; };
function hit(x, y) { return signRects().find(r => x >= r.x - 4 && x <= r.x + r.w + 4 && y >= r.y - 4 && y <= r.y + r.h + 4) || null; }
function startPage() {
  liveSigns(ctx); wake();
  addEventListener('pointermove', e => {
    BG.inside = true; BG.moved = performance.now(); BG.aim = [(e.clientX / innerWidth - .5) * 2, (e.clientY / innerHeight - .5) * 2];
    const h = hit(e.clientX, e.clientY), key = h ? h.key : null; if (key !== BG.hot) { BG.hot = key; stage.style.cursor = h ? 'pointer' : ''; }
    wake();
  });
  document.addEventListener('pointerleave', () => { BG.inside = false; BG.hot = null; stage.style.cursor = ''; wake(); });
  addEventListener('click', e => {
    const h = hit(e.clientX, e.clientY); if (!h || BG.leaving) return;
    // settle the camera and the sign first, so the transition starts from exactly this picture
    BG.leaving = true; BG.hot = null; wake();
    setTimeout(() => { BG.par = [0, 0]; BG.vel = [0, 0]; for (const k in BG.gains) BG.gains[k] = 1; stop(); wake(); epochPlugin.openDashboard(h.slug); setTimeout(() => { BG.leaving = false; }, 2000); }, REDUCE ? 0 : 80);
  });
  document.addEventListener('visibilitychange', () => (paused() ? stop() : wake()));
  addEventListener('resize', () => { if (REDUCE) wake(); });
}
// a dashboard's background: the shop's warm light, a still and quiet field of dots behind the widgets
function shopLight() {
  const g2 = canvas.getContext('2d'), draw = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2), W = canvas.width = Math.round(innerWidth * dpr), H = canvas.height = Math.round(innerHeight * dpr), s = 9 * dpr;
    g2.fillStyle = '#09090a'; g2.fillRect(0, 0, W, H);
    for (let j = 0, y = s / 2; y < H; j++, y += s * .866) for (let x = (j & 1) * s / 2; x < W + s; x += s) {
      const top = Math.exp(-((y / H) ** 2) / .08) * (.6 + .4 * Math.exp(-(((x / W) - .5) ** 2) / .12)), edge = Math.exp(-(((x / W) - 1) ** 2) / .02) * Math.exp(-(((y / H) - .6) ** 2) / .1) * .5, v = .5 * top + .25 * edge;
      if (v < .03) continue;
      g2.fillStyle = edge > top ? `rgba(63,216,200,${(.08 + .25 * v).toFixed(3)})` : `rgba(255,${(150 + 60 * v) | 0},${(90 + 60 * v) | 0},${(.08 + .3 * v).toFixed(3)})`;
      g2.beginPath(); g2.arc(x, y, s * .42 * Math.sqrt(v), 0, 7); g2.fill();
    }
  };
  draw(); addEventListener('resize', draw); requestAnimationFrame(announce); setTimeout(announce, 250);
}
function announce() { if (api.ready) return; api.ready = true; api.marks.ready = performance.now(); epochPlugin.ready(); } // once, after the first frame is up

// ---------- transition ----------
const TR = { t0: 0, clock0: 0, end: END, fromHome: false, dest: null, slot: -1, route: DOORS[DOORS.length - 1].route, cam: null, frozen: null, finished: false, timer: 0 };
// The destination's sign: the dashboards hang in list order, so the place of c.to in the list gives the clicked sign's slot,
// side and depth (a click, a / command or the bar all name the same dashboard). No sign: the door without one.
function destDoor(c) {
  const d = destOf(c), i = SLOTS.findIndex((_, k) => { const x = slotDash(c, k); return !!x && (x.slug === c.to || x.name === d.name); });
  return { slot: i, door: i >= 0 ? SLOTS[i].door : DOORS[DOORS.length - 1] };
}
function flightFrame(t) {
  const r = TR.route;
  if (REDUCE) { // a fade to the shop with the name, held, then into the dashboard; nothing moves
    const shop = t >= RM.down || !TR.fromHome, fade = TR.fromHome ? (shop ? clamp((t - RM.down) / (RM.up - RM.down)) : 1 - t / RM.down) : clamp(t / RM.up);
    return { cam: TR.cam = shop ? r.shop : startCam(null), clock: 0, clock0: 0, t: 0, ignite: 1, fade, lift: 0, opacity: 1 - clamp((t - RM.out[0]) / (RM.out[1] - RM.out[0])), gains: {} };
  }
  const q = r.sig(t); // metres along the path at t seconds
  api.setDoor(ease((q - r.sB + 3) / 5.5)); // the doors part as the camera comes round to face them
  if (q > r.L - 1.1) api.marks.inside = true; // past the door's frame
  return { cam: TR.cam = r.at(q, t), clock: TR.clock0 + t, clock0: TR.clock0, t, route: r, ignite: ease((q - r.sA + 8) / (r.sB - r.sA + 6)), fade: TR.fromHome ? 1 : clamp(t / .3),
    lift: ease((q - r.L + 2.6) / 2.6), opacity: 1 - ease((t - END + .2) / .2),
    gains: TR.dest ? { [TR.dest]: 1 + .6 * sstep(t / .35) * (1 - sstep((q / r.sA - .7) / .3)) } : {} }; // the destination's sign lights up as the camera sets off
}
function finish() { if (TR.finished) return; TR.finished = true; clearTimeout(TR.timer); api.marks.done = performance.now(); epochPlugin.done(); }
function flightAt(t) {
  const f = flightFrame(Math.min(t, TR.end)); render(f); stage.style.opacity = String(f.opacity);
  if (TR.frozen && t >= TR.end) finish();
}
function flight(c, dd) {
  const d = destOf(c);
  TR.fromHome = c.from === 'home'; TR.slot = dd.slot; TR.dest = dd.slot >= 0 ? 'slot:' + dd.slot : null; TR.route = dd.door.route; TR.end = REDUCE ? RM.end : END; TR.clock0 = REDUCE ? 0 : Date.now() / 1000;
  liveSigns(c); setSign('hero', d.name, () => heroSign(d.name, dd.door));
  if (PV && PV.t != null) { TR.frozen = { t: +PV.t }; flightAt(+PV.t); api.ready = true; epochPlugin.ready(); return; }
  TR.t0 = performance.now(); flightAt(0); // the first frame now: it is the start page's picture, so the source can go
  requestAnimationFrame(() => requestAnimationFrame(announce)); setTimeout(announce, 250);
  TR.timer = setTimeout(finish, TR.end * 1000); // the end keeps time even when no frame is drawn (a hidden window)
  const frame = now => { if (TR.finished || TR.frozen) return; flightAt((now - TR.t0) / 1000); requestAnimationFrame(frame); }; // every animation frame
  requestAnimationFrame(frame);
}
function cover() { // home, or a space: a dark cover that fades to show what is already behind it
  stage.style.background = '#000'; canvas.style.display = 'none';
  const go = () => { if (api.ready) return; announce();
    stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: REDUCE ? 125 : 175, easing: 'ease-out', fill: 'forwards' }).finished.then(finish, finish); };
  requestAnimationFrame(() => requestAnimationFrame(go)); setTimeout(go, 250); TR.timer = setTimeout(finish, 1000);
}

// ---------- Epoch glue ----------
let started = false;
function begin(c) {
  ctx = c || {};
  if (started) { // a new minute, new weather, renamed dashboards, shown or hidden
    if (MODE === 'background' && gl && !ctx.dashboard) { const changed = liveSigns(ctx); if (paused()) stop(); else if (changed || BG.stopped) wake(); }
    return;
  }
  started = true;
  if (MODE === 'background' && ctx.dashboard) return shopLight();
  if (MODE === 'transition' && !destOf(ctx).dashboard) return cover();
  const dd = MODE === 'transition' ? destDoor(ctx) : null;
  if (!initGL(dd && dd.door)) { epochPlugin.ready(); if (MODE === 'transition') epochPlugin.done(); return; } // no WebGL2: skip straight to the destination
  if (MODE === 'background') { if (PV && PV.t != null) { BG.frozen = { clock: Date.now() / 1000 }; } startPage(); }
  else flight(ctx, dd);
}
// Fixed moments for previews, screenshots and tests: hold({t, clock}) freezes the transition at t (and the scene clock), or the start page's clock.
api.hold = ({ t = 0, clock } = {}) => {
  if (!gl) return false;
  if (MODE === 'background') { BG.frozen = { clock: clock ?? Date.now() / 1000 }; BG.last = 0; stop(); BG.par = [0, 0]; BG.vel = [0, 0]; bgFrame(performance.now()); return true; }
  clearTimeout(TR.timer); TR.frozen = { t }; if (clock != null) TR.clock0 = clock - t; flightAt(t); return true;
};
api.state = () => ({ mode: MODE, ready: api.ready, frames: api.frames, paused: MODE === 'background' && paused(), visible: ctx.visible !== false, reduce: REDUCE,
  signs: Object.fromEntries([...DYN].map(([k, d]) => [k, d.text])), gains: { ...BG.gains }, door, marks: { ...api.marks },
  flight: MODE === 'transition' && TR.cam ? { slot: TR.slot, side: TR.route.side, z: TR.route.z, length: Math.round(TR.route.L), end: TR.end, yaw: Math.round(TR.cam.yaw / DEG), x: +TR.cam.pos[0].toFixed(2) } : null });
epochPlugin.onContext(begin);
})();
