/* Node-only checks for the cathedral score and shared Penrose landing. */
'use strict';

const assert = require('node:assert/strict');
const { chapters, cue, stairs } = require('../pages/visualizer/paradox-act5');

for (const duration of [72, 128, 360, 480]) {
  const visited = new Map();
  for (let beat = 0; beat <= duration; beat += .25) {
    const { name, index, progress } = cue(beat, duration);
    const previous = visited.get(name);
    assert.equal(name, chapters[index]);
    assert.ok(progress >= 0 && progress <= 1);
    if (previous != null) assert.ok(progress > previous);
    visited.set(name, progress);
  }
  assert.deepEqual([...visited.keys()], chapters);
  assert.deepEqual(cue(duration + 12, duration), { index: 7, name: 'night', progress: 1 });
}

const { steps, a, c, el, rise } = stairs;
assert.equal(new Set(steps.map(([x, z]) => `${x},${z}`)).size, steps.length);
for (let i = 1; i < steps.length; i++) {
  const [x, z, dx, dz] = steps[i - 1];
  assert.deepEqual(steps[i].slice(0, 2), [x + dx, z + dz]);
}
const [lastX, lastZ, dx, dz] = steps.at(-1);
assert.deepEqual([lastX + dx, lastZ + dz], [a - c, a - c]);
assert.ok(Math.abs(steps.length * rise - Math.SQRT2 * (a - c) * Math.tan(el)) < 1e-10);
console.log('paradox-act5: eight cues at live and review pace and a registered Penrose tread path ok');
