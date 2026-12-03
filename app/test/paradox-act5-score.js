/* Node-only checks for the cathedral score. */
'use strict';

const assert = require('node:assert/strict');
const { chapters, cue } = require('../pages/visualizer/paradox-act5');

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

console.log('paradox-act5: eight cues at live and review pace ok');
