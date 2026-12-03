/* Node-only coverage of the eight Shadow play cues at live and review pace. */
'use strict';

const assert = require('node:assert/strict');
const { boundaries, chapters, cue, shot } = require('../pages/visualizer/paradox-act6');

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
const center = [2.52, 2.64, 2.51];
for (const [progress, lamp] of [
  [.61, [5.28, 3.83, .77]],
  [.72, [.77, 3.83, 5.28]],
  [.83, [2.91, 4.71, 2.825]],
]) {
  const view = shot(three, progress)[0].map((x, i) => x - center[i]);
  const cast = lamp.map((x, i) => x - center[i]);
  const dot = view.reduce((sum, x, i) => sum + x * cast[i], 0);
  assert.ok(dot / (Math.hypot(...view) * Math.hypot(...cast)) > .99,
    `Three-lamp camera misses the projection axis at ${progress}`);
}
const screen = chapters.indexOf('screen');
assert.ok(shot(screen, .1)[0][0] > 0);
assert.ok(shot(screen, .7)[0][0] < 0);
assert.ok(shot(screen, 1)[0][0] < 0);
console.log('paradox-act6: eight moving cues at live and review pace with three lamp-axis visits and a two-sided screen crossing ok');
