/* Node-only geometry and kinematics checks for the Paradox watch movement. */
'use strict';

const assert = require('node:assert/strict');
const {
  movementLayout, patentStudy, profiles, pitchRadius, toothAngle,
  train, oddTrain, oddRear, escapeWheel, escapeRadius, wheelAngle, wheelApproach, seatWheel, dolly, deckView, chapters, strikeTime, platingSpan, platingEnd,
} = require('../pages/visualizer/paradox-act4');

// Every plate, post and tooth must be solid before the defocus channel
// goes back to storing camera depth, even without sampling the endpoint.
const strikeParts=movementLayout({beat:0,reveal:0}).parts.filter(p=>!p.id.startsWith('odd-'));
for (const part of strikeParts) {
  const start=strikeTime(part.id);
  assert.ok(start>=0 && start+platingSpan<platingEnd, 'coating incomplete on '+part.id);
}
for (const [i] of train.entries()) {
  const on=strikeTime('train-'+i);
  if (i) {
    const prev=strikeTime('train-'+(i-1));
    assert.ok(on>prev && on<prev+platingSpan);
  }
  assert.ok(on+platingSpan<strikeTime('mainplate'));
}
assert.ok(strikeTime('mainspring')<strikeTime('train-0'));
assert.ok(strikeTime('escape-wheel')<strikeTime('cage-upper'));

// The glass is aligned to the actual tip of the escape wheel at its
// final orthographic half-span, independent of the number of teeth.
const escapeTip = Math.max(...profiles.get(escapeWheel.n).map(([x,y])=>Math.hypot(x,y)));
assert.ok(Math.abs(escapeTip / (2 * .59) - escapeRadius) < 1e-8);
// The camera turns the secondary dial only after its arrival. Moving the
// clock of the outgoing shot must not disturb that first face-on view.
assert.equal(deckView(27, true), deckView(0, false));
assert.equal(deckView(2, false), 0);
assert.equal(deckView(17, false), 1);
// The plate may change size fivefold. Measure speed in frame heights and
// log zoom, including cadences that never sample the exact end of a shot.
for (const [wide, close, turn] of [[5.26, 1.05, 0], [1.05, 5.26, 0], [2.67, 3.56, 1], [1, 1, 0]]) {
  const a = { size: wide, target: [0, 0, 0], pitch: .4, yaw: .7, focus: 0 };
  const b = { size: close, target: [2, -1, 0], pitch: 0, yaw: 3.3, focus: .3 };
  for (const hz of [29, 60]) {
    const n = hz * 4.77;
    let last = a;
    for (let frame = 1; frame <= Math.ceil(n); frame++) {
      const shot = dolly(a, b, frame / n, 0, Boolean(turn));
      assert.ok(shot.yaw >= last.yaw && shot.yaw - last.yaw < 4.6 / n);
      assert.ok(shot.target[0] >= last.target[0] && (shot.target[0] - last.target[0]) / last.size < 2.7 / n);
      assert.ok(Math.abs(Math.log(shot.size / last.size)) < 2.2 / n);
      last = shot;
    }
    assert.ok(Math.abs(last.size - close) < 1e-10 && Math.abs(last.target[0] - 2) < 1e-10);
  }
}

// Every possible stop of the cage must rotate to the nearest lead, in
// one direction, and finish before the brass gives way to the glass.
for (let angle = -60; angle < 60; angle += .071) {
  const end = seatWheel(angle, .42), lead = (end + .18) / (Math.PI / 4) - .5;
  assert.equal(seatWheel(angle, .175), angle);
  assert.ok(Math.abs(lead - Math.round(lead)) < 1e-10);
  assert.ok(Math.abs(end - angle) <= Math.PI / 8 + 1e-11);
  for (const fps of [29, 60]) {
    let remaining = Math.abs(end - angle);
    for (let frame = fps; frame <= 2.5 * fps; frame++) {
      const current = seatWheel(angle, frame / (fps * 6));
      assert.ok(Math.abs(end - current) <= remaining + 1e-11);
      assert.ok((end - current) * (end - angle) >= -1e-11);
      remaining = Math.abs(end - current);
    }
    assert.ok(remaining < 1e-11);
  }
}
// Each speed starts from the actual tooth and arrives at the same locked
// pose. An immediate jump may have no lead, a normal exit has up to a bar.
for (const home of [true, false]) for (const lead of [0, 0.25, 3.98, 4]) {
  const start = 173.43, length = lead + .14 * (home ? 16 : 12);
  const final = wheelApproach(start, lead, length, home);
  assert.equal(final.progress, 1);
  assert.equal(final.beat, final.stop);
  assert.deepEqual(wheelApproach(start, lead, length + 4, home), final);
  for (const fps of [30, 60, 120]) {
    let prev = wheelApproach(start, lead, 0, home);
    assert.equal(prev.beat, start);
    const dt = 2 / fps;
    for (let t = dt; t <= length + dt; t += dt) {
      const step = wheelApproach(start, lead, t, home);
      assert.equal(step.stop, final.stop);
      assert.ok(step.beat >= prev.beat && step.beat - prev.beat <= dt + 1e-8);
      assert.ok(step.progress >= prev.progress && step.progress <= 1);
      prev = step;
    }
    assert.ok(Math.abs(prev.beat - final.stop) < 1e-8);
  }
}

const EPS = 0.00015;
const { sin, cos, abs, hypot, min, max } = Math;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

function rectangle(p) {
  const x = p.length / 2, y = p.width / 2;
  const u = cos(p.angle || 0), v = sin(p.angle || 0);
  return [[-x, -y], [x, -y], [x, y], [-x, y]].map(([a, b]) => [p.x + a * u - b * v, p.y + a * v + b * u]);
}

function rectangleOverlap(a, b) {
  for (const p of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const axis = [p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]];
      const x = a.map((v) => dot(v, axis)), y = b.map((v) => dot(v, axis));
      if (min(max(...x), max(...y)) - max(min(...x), min(...y)) < EPS * hypot(...axis)) return false;
    }
  }
  return true;
}

function discRect(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  const u = cos(b.angle || 0), v = sin(b.angle || 0);
  const x = abs(dx * u + dy * v), y = abs(-dx * v + dy * u);
  const minR = hypot(max(0, x - b.length / 2), max(0, y - b.width / 2));
  const maxR = hypot(x + b.length / 2, y + b.width / 2);
  return minR + EPS < a.r && maxR - EPS > (a.ri || 0);
}

function outline(p) {
  const u = cos(p.angle), v = sin(p.angle);
  return profiles.get(p.n).map(([x, y]) => [p.x + x * u - y * v, p.y + x * v + y * u]);
}

function inPoly(p, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[j], [bx, by] = points[i];
    if ((ay > p[1]) !== (by > p[1]) && p[0] < ax + (bx - ax) * (p[1] - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

function crosses(a, b, c, d) {
  if (max(a[0], b[0]) <= min(c[0], d[0]) || max(c[0], d[0]) <= min(a[0], b[0]) ||
      max(a[1], b[1]) <= min(c[1], d[1]) || max(c[1], d[1]) <= min(a[1], b[1])) return false;
  return cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
}

function gearOverlap(a, b) {
  const ap = outline(a), bp = outline(b);
  function near(p, other) {
    return hypot(p[0] - other.x, p[1] - other.y) < other.r + 0.065;
  }
  // An edge is shorter than one module. Only edges that could reach the lens-shaped
  // shared addendum envelope need exact segment intersection and containment tests.
  const ae = ap.map((p, i) => [p, ap[(i + 1) % ap.length]]).filter(([u, v]) => near(u, b) || near(v, b));
  const be = bp.map((p, i) => [p, bp[(i + 1) % bp.length]]).filter(([u, v]) => near(u, a) || near(v, a));
  return ae.some(([u, v]) => be.some(([x, y]) => crosses(u, v, x, y))) ||
    ae.some(([p]) => near(p, b) && inPoly(p, bp)) || be.some(([p]) => near(p, a) && inPoly(p, ap));
}

// A gimbal's local axial interval and both radial limits bound its distance
// from the common center regardless of its world orientation.
function spherical(part, originZ) {
  const offset = part.offset ?? hypot(part.x, part.y);
  const reach = part.r || hypot(part.length, part.width) / 2;
  const near = part.offset ? max(0, offset - reach) : max(0, offset - reach, (part.ri || 0) - offset);
  const centerZ = part.originZ ?? 0;
  const low = part.lo + centerZ - originZ, high = part.hi + centerZ - originZ;
  return [hypot(near, max(0, low, -high)), hypot(offset + reach, max(abs(low), abs(high)))];
}

function gimbalOverlap(a, b) {
  if (a.gimbal === b.gimbal) {
    // The local mesh spans ±1.01 radians. Rotating both sectors by π
    // separates their closed end caps as well as their swept interiors.
    if (a.shape === 'arc' && b.shape === 'arc' &&
        abs(Math.atan2(sin(a.angle - b.angle), cos(a.angle - b.angle))) > 2.02 + EPS) return false;
    const local = (p) => p.offset ? { ...p, x: p.offset * cos(p.angle), y: p.offset * sin(p.angle) } : p;
    return parallelOverlap(local(a), local(b));
  }
  const center = a.originZ ?? b.originZ;
  const [a0, a1] = spherical(a, center);
  const [b0, b1] = spherical(b, center);
  return min(a1, b1) - max(a0, b0) > EPS;
}

function overlap(a, b) {
  if (a.gimbal != null || b.gimbal != null) return gimbalOverlap(a, b);
  return parallelOverlap(a, b);
}

function parallelOverlap(a, b) {
  if (min(a.hi, b.hi) - max(a.lo, b.lo) < EPS) return false;
  if (a.length && b.length) return rectangleOverlap(rectangle(a), rectangle(b));
  if (a.length) return discRect(b, a);
  if (b.length) return discRect(a, b);
  const d = hypot(a.x - b.x, a.y - b.y);
  if (d >= a.r + b.r - EPS) return false;
  if (d + b.r <= (a.ri || 0) + EPS || d + a.r <= (b.ri || 0) + EPS) return false;
  if (a.shape === 'gear' && b.shape === 'gear') return gearOverlap(a, b);
  return true;
}

function validateMeshes(chain) {
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1], b = chain[i];
    const distance = hypot(a.x - b.x, a.y - b.y);
    const target = pitchRadius(a.n) + pitchRadius(b.n);
    assert.ok(abs(distance / target - 1) <= 0.01, 'incorrect center distance');
    for (let tick = 0; tick <= 40; tick++) {
      const beat = tick / 40 * 0.21;
      const heading = Math.atan2(b.y - a.y, b.x - a.x);
      const phase = (heading - wheelAngle(a, beat)) / toothAngle(a.n) +
                    (heading + Math.PI - wheelAngle(b, beat)) / toothAngle(b.n);
      assert.ok(abs(abs(phase - Math.round(phase)) - 0.5) < 1e-8, 'tooth and gullet are out of phase');
      const deltaA = wheelAngle(a, beat) - wheelAngle(a, 0);
      const deltaB = wheelAngle(b, beat) - wheelAngle(b, 0);
      assert.ok(abs(deltaA * a.n + deltaB * b.n) < 1e-8, 'paired angular speeds slip');
    }
  }
}

for (const chain of [train, oddTrain, oddRear]) validateMeshes(chain);
for (const [a, b] of [[oddTrain.at(-1), oddRear[0]], [oddRear.at(-1), oddTrain[0]]]) {
  const projection = hypot(a.x - b.x, a.y - b.y);
  assert.ok(abs(projection - pitchRadius(a.n) - pitchRadius(b.n)) < 1e-10, 'the projected gear loop has a gap');
}
for (let i = 0; i < 16; i++) {
  const travel = wheelAngle(escapeWheel, i + 1) - wheelAngle(escapeWheel, i);
  assert.ok(abs(abs(travel) - toothAngle(escapeWheel.n)) < 1e-10, 'escape wheel did not step one tooth');
  assert.equal(wheelAngle(escapeWheel, i + 0.25), wheelAngle(escapeWheel, i + 0.9), 'escape wheel failed to lock');
}
assert.equal(patentStudy().filter(({ shape }) => shape === 'gear').length, 6);

let sampled = 0, pairChecks = 0;
const errors = new Set();
function checkLayout(options) {
  const { parts } = movementLayout(options);
  const ids = new Set();
  for (let i = 0; i < parts.length; i++) {
    const a = parts[i];
    assert.ok(a.hi > a.lo && Number.isFinite(a.x + a.y + a.hi + a.lo), `invalid solid ${a.id}`);
    assert.ok(!ids.has(a.id), `duplicate solid ${a.id}`);
    ids.add(a.id);
    for (let j = i + 1; j < parts.length; j++) {
      pairChecks++;
      const b = parts[j];
      if (overlap(a, b)) errors.add(`${a.id} × ${b.id}`);
    }
  }
  sampled++;
}

// Chapters share one layout. Probe each of their time spans, the fully meshed tooth cycle,
// escape lock/unlock fractions, partial explosions and the drafting handover.
for (let c = 0; c < chapters.length; c++) {
  for (let f = 0; f <= 40; f++) {
    const beat = c * 64 + f * 0.21 / 40 + (f % 14);
    checkLayout({ beat, explode: sin(Math.PI * f / 40) });
  }
}
for (const explode of [0, 0.25, 0.5, 0.75, 1]) {
  for (let f = 0; f <= 20; f++) checkLayout({ beat: f / 20 * 0.21, explode });
}
for (let f = 0; f <= 120; f++) {
  const step = f / 120;
  checkLayout({ beat: f * 0.406, reveal: step, explode: 0.25 * sin(Math.PI * step) });
}
assert.equal(errors.size, 0, `interpenetration candidates:\n${[...errors].join('\n')}`);
console.log(`paradox-act4 geometry: ${sampled} layouts, ${pairChecks.toLocaleString('en-US')} solid pairs, 7 precision meshes and beat-locked escapement ok`);
