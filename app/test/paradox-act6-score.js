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
const screen = chapters.indexOf('screen');
assert.ok(shot(screen, .1)[0][0] > 0);
assert.ok(shot(screen, .7)[0][0] < 0);
assert.ok(shot(screen, 1)[0][0] > 0);
console.log('paradox-act6: eight moving cues at live and review pace and a two-sided screen crossing ok');
