/* Node-only checks for the cathedral score. */
'use strict';

const assert = require('node:assert/strict');
const { chapters, cue, shot, basis, cityPoint } = require('../pages/visualizer/paradox-act5');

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

// The glass is the floor of a scale model. Trace the same rays from
// both coordinate systems, including the corners on wide and tall displays.
const rose=shot(3,1), overhead=shot(4,0), first=basis(rose), next=basis(overhead);
const gap=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const ray=(camera,b,x,y,t)=>camera[0].map((e,i)=>
  e+t*(x*b.projection[i]+y*b.projection[i+3]+b.projection[i+6]));
for (const aspect of [9/16,1,4/3,16/9,21/9,32/9]) {
  for (const x of [-.5*aspect,0,.5*aspect]) for (const y of [-.5,0,.5]) {
    const source=cityPoint(ray(rose,first,x,y,8));
    assert.ok(gap(source,ray(overhead,next,x,y,8/.18))<1e-8);
  }
}
let previous;
for (let frame=0;frame<=720;frame++) {
  const shot4=shot(4,frame/720), [eye]=shot4;
  const {forward}=basis(shot4);
  assert.ok(eye[1]>=1.32-1e-8 && Math.abs(eye[0])<3);
  if (eye[1]>11 && eye[1]<19) {
    // Stay inside the uncovered bays, below the spring line before closing.
    assert.ok(Math.abs(eye[2])<17 && frame/720<.535);
  }
  if(previous) {
    assert.ok(eye[1]<=previous.eye[1]);
    assert.ok(gap(forward,previous.forward)<.007);
  }
  previous={eye,forward};
}
const floor=shot(4,1), flooded=shot(5,0);
assert.ok(gap(floor[0],flooded[0])<1e-9);
assert.ok(gap(basis(floor).projection,basis(flooded).projection)<1e-9);
for (const hz of [29,30,59,60,120]) {
  const before=shot(3,1-.93/(hz*3));
  assert.ok(gap(cityPoint(before[0]),overhead[0])<.84);
  assert.ok(gap(shot(4,1-.93/(hz*3.9))[0],flooded[0])<.17);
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
