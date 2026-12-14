/* Node-only checks for the cathedral score. */
'use strict';

const assert = require('node:assert/strict');
const { chapters, cue, shot } = require('../pages/visualizer/paradox-act5');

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

// Keep the lens on the lower side of the water through the whole
// close-up. The field, focus and rolled basis must survive a skipped frame.
const limit=shot(6,0).flat();
for (const hz of [29,30,59,60,120]) {
  const arrive=shot(5,1-.93/(hz*4.3)).flat();
  assert.ok(Math.max(...arrive.map((v,i)=>Math.abs(limit[i]-v)))<.02, 'Lens jumped at the capital');
}
assert.ok(shot(5,0)[0][1]>0);
for (let frame=0; frame<=180; frame++) {
  const [eye,aim,lens,roll,world]=shot(6,frame/180);
  assert.ok(eye[1]<0 && aim[1]<0 && aim[2]>eye[2]);
  assert.ok(lens>.7 && lens<1.1 && Math.abs(roll-Math.PI)<.03);
  assert.equal(world,2);
}

console.log('paradox-act5: eight cues at live and review pace ok');
