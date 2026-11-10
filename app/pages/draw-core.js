// Whiteboard scene rules and geometry as pure functions (§159): shared by the page, main's validation and the Node checks.
(function (root) {
'use strict';
const TYPES = ['pen', 'rect', 'ellipse', 'diamond', 'line', 'arrow', 'text', 'image'];
const COLOURS = ['ink', 'muted', 'accent'], WIDTHS = [1, 2, 4], ROUGH = [0, 1, 2];
const LIMITS = { elements: 5000, points: 20000, text: 5000, bytes: 4 * 1024 * 1024, coord: 1e6, size: [8, 400] };
const ASSET = /^dot-asset:[a-f0-9]{32}\.(?:png|jpg|gif|webp)$/;
const bad = () => { throw Error('Invalid drawing'); };
const num = (v, lo = -LIMITS.coord, hi = LIMITS.coord) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const linear = type => type === 'pen' || type === 'line' || type === 'arrow';

/** A clean copy of one element, or throws. Nothing outside these fields survives. */
function element(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e) || !/^[a-z0-9]{8}$/.test(e.id) || !TYPES.includes(e.type)) bad();
  if (![e.x, e.y].every(v => num(v)) || ![e.w, e.h].every(v => num(v, 0)) || !COLOURS.includes(e.stroke) || !WIDTHS.includes(e.width) || !ROUGH.includes(e.rough) || !Number.isInteger(e.seed) || e.seed < 0 || e.seed > 0x7fffffff) bad();
  if (e.fill !== undefined && !COLOURS.includes(e.fill)) bad();
  const out = { id: e.id, type: e.type, x: e.x, y: e.y, w: e.w, h: e.h, stroke: e.stroke, ...(e.fill ? { fill: e.fill } : {}), width: e.width, rough: e.rough, seed: e.seed };
  if (linear(e.type)) {
    const p = e.points;
    if (!Array.isArray(p) || p.length % 2 || p.length < 2 || p.length > LIMITS.points * 2 || e.type !== 'pen' && p.length !== 4 || !p.every(v => num(v))) bad();
    out.points = p.slice();
  } else if (e.type === 'text') {
    if (typeof e.text !== 'string' || !e.text || e.text.length > LIMITS.text || e.text.includes('\0') || !num(e.size, ...LIMITS.size)) bad();
    out.text = e.text; out.size = e.size;
  } else if (e.type === 'image') {
    if (typeof e.ref !== 'string' || !ASSET.test(e.ref)) bad();
    out.ref = e.ref;
  }
  return out;
}
/** A clean copy of a whole scene, or throws: version, count and unique ids. Main also caps its stored bytes. */
function scene(s) {
  if (!s || typeof s !== 'object' || s.v !== 1 || !Array.isArray(s.elements) || s.elements.length > LIMITS.elements) bad();
  const elements = s.elements.map(element);
  if (new Set(elements.map(e => e.id)).size !== elements.length) bad();
  return { v: 1, elements };
}
/** The image references a scene uses. */
const assets = s => [...new Set(s.elements.filter(e => e.type === 'image').map(e => e.ref))];

// ---- geometry ----
const bounds = e => ({ x: e.x, y: e.y, w: e.w, h: e.h });
function union(list) {
  if (!list.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of list) { x0 = Math.min(x0, e.x); y0 = Math.min(y0, e.y); x1 = Math.max(x1, e.x + e.w); y1 = Math.max(y1, e.y + e.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** Absolute points [x,y,...] -> the box they span and the same points relative to it. */
function fromPoints(abs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < abs.length; i += 2) { x0 = Math.min(x0, abs[i]); y0 = Math.min(y0, abs[i + 1]); x1 = Math.max(x1, abs[i]); y1 = Math.max(y1, abs[i + 1]); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, points: abs.map((v, i) => v - (i % 2 ? y0 : x0)) };
}
const absolute = e => e.points.map((v, i) => v + (i % 2 ? e.y : e.x));
const translate = (e, dx, dy) => ({ ...e, x: e.x + dx, y: e.y + dy });
/** Map an element from box `from` to box `to` (both with positive size): the selection's resize. */
function scale(e, from, to) {
  const sx = from.w ? to.w / from.w : 1, sy = from.h ? to.h / from.h : 1;
  const out = { ...e, x: to.x + (e.x - from.x) * sx, y: to.y + (e.y - from.y) * sy, w: e.w * sx, h: e.h * sy };
  if (e.points) out.points = e.points.map((v, i) => v * (i % 2 ? sy : sx));
  if (e.type === 'text') out.size = Math.max(LIMITS.size[0], Math.min(LIMITS.size[1], e.size * sy));
  return out;
}
const snap = (v, step) => step ? Math.round(v / step) * step : v;

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function polylineDistance(px, py, pts, closed) {
  let best = Infinity; const n = pts.length / 2;
  if (n === 1) return Math.hypot(px - pts[0], py - pts[1]);
  for (let i = 0; i < n - (closed ? 0 : 1); i++) { const j = (i + 1) % n; best = Math.min(best, segmentDistance(px, py, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1])); }
  return best;
}
/** The exact outline of a shape, without jitter: what hit-testing and clean strokes use. */
function outline(e) {
  const { x, y, w, h } = e;
  if (e.type === 'rect' || e.type === 'text' || e.type === 'image') return { pts: [x, y, x + w, y, x + w, y + h, x, y + h], closed: true };
  if (e.type === 'diamond') return { pts: [x + w / 2, y, x + w, y + h / 2, x + w / 2, y + h, x, y + h / 2], closed: true };
  if (e.type === 'ellipse') { const pts = []; for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; pts.push(x + w / 2 + Math.cos(a) * w / 2, y + h / 2 + Math.sin(a) * h / 2); } return { pts, closed: true }; }
  return { pts: absolute(e), closed: false };
}
function inside(e, px, py) {
  const u = e.w ? (px - e.x) / e.w : .5, v = e.h ? (py - e.y) / e.h : .5;
  if (e.type === 'ellipse') return (u - .5) ** 2 + (v - .5) ** 2 <= .25;
  if (e.type === 'diamond') return Math.abs(u - .5) + Math.abs(v - .5) <= .5;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1;
}
/** Is the point on this element? Filled shapes, text and images take their whole area; outlines take `tol` around the line. */
function hit(e, px, py, tol = 6) {
  const t = tol + e.width;
  if (px < e.x - t || py < e.y - t || px > e.x + e.w + t || py > e.y + e.h + t) return false;
  if (e.type === 'text' || e.type === 'image') return inside(e, px, py);
  const o = outline(e);
  return !!e.fill && !linear(e.type) && inside(e, px, py) || polylineDistance(px, py, o.pts, o.closed) <= t;
}
/** Is the element wholly inside the marquee box? */
const enclosed = (e, r) => e.x >= r.x && e.y >= r.y && e.x + e.w <= r.x + r.w && e.y + e.h <= r.y + r.h;
/** The topmost element under a point, or null. */
function pick(elements, px, py, tol) { for (let i = elements.length - 1; i >= 0; i--) if (hit(elements[i], px, py, tol)) return elements[i]; return null; }

// ---- strokes: clean, soft or sketchy, always the same for one element (its seed) ----
function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function wobble(ax, ay, bx, by, amp, rand, out) {
  const len = Math.hypot(bx - ax, by - ay), n = Math.max(2, Math.min(12, Math.round(len / 28))), nx = len ? -(by - ay) / len : 0, ny = len ? (bx - ax) / len : 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n, edge = i === 0 || i === n ? .45 : 1, o = (rand() - .5) * 2 * amp * edge, along = (rand() - .5) * amp * .6;
    out.push(ax + (bx - ax) * t + nx * o + (len ? (bx - ax) / len : 0) * along, ay + (by - ay) * t + ny * o + (len ? (by - ay) / len : 0) * along);
  }
}
function arrowHead(e) {
  const p = absolute(e), dx = p[2] - p[0], dy = p[3] - p[1], len = Math.hypot(dx, dy);
  if (!len) return [];
  const size = Math.min(12 + e.width * 3, len / 2), a = Math.atan2(dy, dx), spread = .45;
  return [p[2] - Math.cos(a - spread) * size, p[3] - Math.sin(a - spread) * size, p[2], p[3], p[2] - Math.cos(a + spread) * size, p[3] - Math.sin(a + spread) * size];
}
/**
 * The polylines to stroke for an element: [{ pts, closed, smooth }]. Text and images have none.
 * Rough 0 is exact, 1 wobbles each edge once, 2 draws it twice like a quick hand.
 */
function strokes(e) {
  if (e.type === 'text' || e.type === 'image') return [];
  if (e.type === 'pen') return [{ pts: absolute(e), closed: false, smooth: true }];
  const base = outline(e), head = e.type === 'arrow' ? arrowHead(e) : null;
  if (!e.rough) return [{ pts: base.pts, closed: base.closed, smooth: e.type === 'ellipse' }, ...(head && head.length ? [{ pts: head, closed: false }] : [])];
  const rand = rng(e.seed), amp = e.rough === 1 ? 1.1 : 2.4, passes = e.rough === 1 ? 1 : 2, out = [];
  for (let pass = 0; pass < passes; pass++) {
    if (e.type === 'ellipse') {
      const pts = [], n = 40, phase = rand() * 6.283, lift = (rand() - .5) * amp;
      for (let i = 0; i <= n + (pass ? 2 : 0); i++) {
        const a = i / n * Math.PI * 2 + (pass ? .12 : 0), r = 1 + (Math.sin(a * 2 + phase) * amp + lift) / Math.max(8, Math.min(e.w, e.h) / 2) * .6;
        pts.push(e.x + e.w / 2 + Math.cos(a) * e.w / 2 * r, e.y + e.h / 2 + Math.sin(a) * e.h / 2 * r);
      }
      out.push({ pts, closed: !pass && e.rough === 1, smooth: true });
    } else {
      const n = base.pts.length / 2;
      for (let i = 0; i < n - (base.closed ? 0 : 1); i++) { const j = (i + 1) % n, pts = []; wobble(base.pts[i * 2], base.pts[i * 2 + 1], base.pts[j * 2], base.pts[j * 2 + 1], amp, rand, pts); out.push({ pts, closed: false, smooth: true }); }
    }
    if (head && head.length) for (let i = 0; i < 2; i++) { const pts = []; wobble(head[i * 2], head[i * 2 + 1], head[i * 2 + 2], head[i * 2 + 3], amp * .6, rand, pts); out.push({ pts, closed: false, smooth: true }); }
  }
  return out;
}
/** SVG path data for one polyline; smooth ones run through their midpoints. */
function pathData(s) {
  const p = s.pts, n = p.length / 2, f = v => Math.round(v * 100) / 100;
  if (n === 1) return `M${f(p[0])} ${f(p[1])}l.01 0`;
  let d = `M${f(p[0])} ${f(p[1])}`;
  if (s.smooth && n > 2) { for (let i = 1; i < n - 1; i++) d += `Q${f(p[i * 2])} ${f(p[i * 2 + 1])} ${f((p[i * 2] + p[i * 2 + 2]) / 2)} ${f((p[i * 2 + 1] + p[i * 2 + 3]) / 2)}`; d += `L${f(p[n * 2 - 2])} ${f(p[n * 2 - 1])}`; }
  else for (let i = 1; i < n; i++) d += `L${f(p[i * 2])} ${f(p[i * 2 + 1])}`;
  return d + (s.closed ? 'Z' : '');
}
const xml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
/**
 * A standalone SVG of the scene. palette: { ink, muted, accent, bg? } as colours; images: { ref: dataURL }.
 */
function toSVG(s, palette, images = {}, font = 'sans-serif', pad = 24) {
  const b = union(s.elements) || { x: 0, y: 0, w: 1, h: 1 }, x = Math.floor(b.x - pad), y = Math.floor(b.y - pad), w = Math.ceil(b.w + pad * 2), h = Math.ceil(b.h + pad * 2);
  let body = palette.bg ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${xml(palette.bg)}"/>` : '';
  for (const e of s.elements) {
    const colour = xml(palette[e.stroke]);
    if (e.type === 'image') { if (images[e.ref]) body += `<image x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" preserveAspectRatio="none" href="${xml(images[e.ref])}"/>`; continue; }
    if (e.type === 'text') { body += `<text x="${e.x}" y="${e.y}" font-family="${xml(font)}" font-size="${e.size}" fill="${colour}" xml:space="preserve">` + e.text.split('\n').map((line, i) => `<tspan x="${e.x}" dy="${i ? e.size * 1.25 : e.size}">${xml(line)}</tspan>`).join('') + '</text>'; continue; }
    if (e.fill && !linear(e.type)) body += `<path d="${pathData({ ...outline(e), smooth: e.type === 'ellipse' })}" fill="${xml(palette[e.fill])}" fill-opacity=".14" stroke="none"/>`;
    for (const stroke of strokes(e)) body += `<path d="${pathData(stroke)}" fill="none" stroke="${colour}" stroke-width="${e.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${body}</svg>`;
}

/** Undo and redo over whole element lists (elements are never mutated, so a state is one array). */
function History(initial, cap = 200) {
  let past = [], present = initial, future = [], last = '';
  return {
    get state() { return present; },
    get canUndo() { return past.length > 0; }, get canRedo() { return future.length > 0; },
    /** group: consecutive records with the same non-empty group are one step (a drag, a run of nudges). */
    record(next, group = '') { if (next === present) return; if (!group || group !== last) { past.push(present); if (past.length > cap) past.shift(); } present = next; future = []; last = group; },
    breakGroup() { last = ''; },
    undo() { if (!past.length) return null; future.push(present); present = past.pop(); last = ''; return present; },
    redo() { if (!future.length) return null; past.push(present); present = future.pop(); last = ''; return present; },
    reset(state) { past = []; future = []; present = state; last = ''; }
  };
}
const id = (rand = Math.random) => Array.from({ length: 8 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(rand() * 36)]).join('');

const api = { TYPES, COLOURS, WIDTHS, ROUGH, LIMITS, ASSET, element, scene, assets, bounds, union, fromPoints, absolute, translate, scale, snap, outline, hit, enclosed, pick, rng, strokes, pathData, toSVG, History, id, linear };
if (typeof module === 'object') module.exports = api; else root.DotDrawCore = api;
})(globalThis);
