/* Node-only geometry and kinematics checks for the Paradox watch movement. */
'use strict';

const assert = require('node:assert/strict');
const {
  movementLayout, patentStudy, profiles, pitchRadius, toothAngle,
  train, oddTrain, oddRear, escapeWheel, wheelAngle, CROWN, crownSteps, crownRise, crownUv, chapters,
} = require('../pages/visualizer/paradox-act4');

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

function overlap(a, b) {
  if (min(a.hi, b.hi) - max(a.lo, b.lo) < EPS) return false;
  if (a.shape.startsWith('crown') !== b.shape.startsWith('crown')) return false;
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
assert.ok(crownSteps.length * crownRise > 3.9);
assert.ok(CROWN.y < -7);
assert.equal(patentStudy().filter(({ shape }) => shape === 'gear').length, 6);

let sampled = 0, pairChecks = 0;
const errors = new Set();
function checkLayout(options) {
  const { parts } = movementLayout(options);
  const ids = new Set();
  let crownMaxY = -Infinity, watchMinY = Infinity;
  for (let i = 0; i < parts.length; i++) {
    const a = parts[i];
    assert.ok(a.hi > a.lo && Number.isFinite(a.x + a.y + a.hi + a.lo), `invalid solid ${a.id}`);
    assert.ok(!ids.has(a.id), `duplicate solid ${a.id}`);
    ids.add(a.id);
    // Whole-scene separation between the pedestal group and the watch/odd train.
    if (a.shape.startsWith('crown')) {
      for (const x of [a.x - (a.length || a.r * 2) / 2, a.x + (a.length || a.r * 2) / 2]) {
        for (const z of [a.y - (a.width || a.r * 2) / 2, a.y + (a.width || a.r * 2) / 2]) {
          crownMaxY = max(crownMaxY, crownUv(x, a.hi, z)[1] + CROWN.y);
        }
      }
    } else {
      watchMinY = min(watchMinY, a.y - (a.r || hypot(a.length, a.width) / 2));
    }
    for (let j = i + 1; j < parts.length; j++) {
      pairChecks++;
      const b = parts[j];
      if (overlap(a, b)) errors.add(`${a.id} × ${b.id}`);
    }
  }
  assert.ok(crownMaxY + EPS < watchMinY, 'the crown pedestal crosses into the watch stage');
  sampled++;
}

// Chapters share one layout. Probe each of their time spans, the fully meshed tooth cycle,
// escape lock/unlock fractions, partial explosions and both inter-act handovers.
for (let c = 0; c < chapters.length; c++) {
  for (let f = 0; f <= 40; f++) {
    const beat = c * 64 + f * 0.21 / 40 + (f % 14);
    checkLayout({ beat, explode: sin(Math.PI * f / 40) });
  }
}
for (const explode of [0, 0.25, 0.5, 0.75, 1]) {
  for (let f = 0; f <= 20; f++) checkLayout({ beat: f / 20 * 0.21, explode });
}
for (let f = 0; f <= 32; f++) {
  const step = f / 32;
  checkLayout({ beat: f * 0.406, reveal: step, crownBuild: step });
}
assert.equal(errors.size, 0, `interpenetration candidates:\n${[...errors].join('\n')}`);
console.log(`paradox-act4 geometry: ${sampled} layouts, ${pairChecks.toLocaleString('en-US')} solid pairs, 7 precision meshes and beat-locked escapement ok`);
