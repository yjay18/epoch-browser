/* Node-only coverage of the eight Shadow play cues at live and review pace. */
'use strict';

const assert = require('node:assert/strict');
const { boundaries, chapters, cue, shot, classicLamps, classicCenter, projectionBasis } = require('../pages/visualizer/paradox-act6');

assert.equal(boundaries[0], 0);
assert.equal(boundaries.at(-1), 360);
for (const duration of [72, 128, 360, 480]) {
  const visited = new Map();
  for (let beat = 0; beat <= duration; beat += .25) {
    const { name, index, progress } = cue(beat, duration);
    assert.equal(name, chapters[index]);
    assert.ok(progress >= 0 && progress <= 1);
    if (visited.has(name)) assert.ok(progress > visited.get(name));
    visited.set(name, progress);
  }
  assert.deepEqual([...visited.keys()], chapters);
  assert.deepEqual(cue(duration + 12, duration), { index: 7, name: 'night', progress: 1 });

  // At 120 BPM the eye must change position in every full eight-second window.
  for (let i = 0; i < chapters.length; i++) {
    const span = (boundaries[i + 1] - boundaries[i]) * duration / 360;
    for (let start = 0; start + 16 <= span; start++) {
      const eyes = [0, 4, 8, 12, 16].map((offset) => shot(i, (start + offset) / span)[0]);
      assert.ok(eyes.some((eye) => Math.hypot(...eye.map((x, j) => x - eyes[0][j])) > .018), chapters[i]);
    }
  }
}
const three = chapters.indexOf('three');
const center = classicCenter;
for (const [i, progress] of [.61, .72, .83].entries()) {
  const lamp = classicLamps[i];
  const view = shot(three, progress)[0].map((x, i) => x - center[i]);
  const cast = lamp.map((x, i) => x - center[i]);
  const dot = view.reduce((sum, x, i) => sum + x * cast[i], 0);
  assert.ok(dot / (Math.hypot(...view) * Math.hypot(...cast)) > .99,
    `Three-lamp camera misses the projection axis at ${progress}`);
}
// Along each actual lamp ray, the other two normalized coordinates stay fixed.
const basis = projectionBasis(center, classicLamps);
const coordinates = (point) => {
  const q = point.map((n, i) => n - center[i]);
  const v = basis.map((axis) => q.reduce((sum, n, i) => sum + n * axis[i], 0));
  const w = 1 - v.reduce((sum, n, i) => sum + n * basis[i][3], 0);
  return v.map((n) => n / w);
};
for (const [i, lamp] of classicLamps.entries()) {
  const axis = [0, 2, 1][i];
  const sample = [2.67, 2.98, 2.82];
  const a = coordinates(sample);
  for (const scale of [.63, 1.27, 1.73]) {
    const b = coordinates(lamp.map((n, j) => n + (sample[j] - n) * scale));
    for (let j = 0; j < 3; j++) {
      if (j !== axis) assert.ok(Math.abs(a[j] - b[j]) < 1e-10);
    }
  }
}
const screen = chapters.indexOf('screen');
assert.ok(shot(screen, .1)[0][0] > 0);
assert.ok(shot(screen, .7)[0][0] < 0);
assert.ok(shot(screen, 1)[0][0] < 0);
console.log('paradox-act6: eight moving cues at live and review pace with three physical projection axes and a two-sided screen crossing ok');
