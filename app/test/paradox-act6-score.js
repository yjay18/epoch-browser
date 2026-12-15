/* Node-only coverage of the eight Shadow play cues at live and review pace. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {
  boundaries, chapters, cue, shot, screenEdge, printCamera, printRays, classicLamps, classicCenter, projectionBasis, lampStops,
  scoreClock, impression, cityDistance, cityPieces, drawingField, drawingPasses, fieldSize, polygonDistance, stairPieces, alongRay, stairLamp,
} = require('../pages/visualizer/paradox-act6');

// The print and each cutout must start on the same stone pier. Project
// the vault into screen space, locate the point on the receiver, then
// use the renderer's wall matrix to recover the original bay.
const cathedral = require('../pages/visualizer/paradox-act5');
const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
for (const aspect of [9/16,1,4/3,16/9,21/9,32/9]) {
  const {eye, lens} = printCamera(0, aspect);
  for (let frame=0; frame<=64; frame++) {
    const camera=cathedral.engravingCamera(frame/183);
    const {forward,rx,ux,projection}=cathedral.basis(camera);
    const matrix=printRays(projection,aspect);
    for (let bay=0; bay<8; bay++) for (const [x,y] of [[-4.65,0],[-4.65,12.2],[0,17.95],[4.65,12.2],[4.65,0]]) {
      const point=[x,y,90+6*bay], delta=point.map((v,i)=>v-camera[0][i]);
      const distance=dot(delta,forward)*camera[2];
      const z=eye[2]-dot(delta,rx)/distance*eye[0]/lens;
      const h=eye[1]+(dot(delta,ux)/distance-camera[9])*eye[0]/lens;
      const ray=[0,1,2].map(i=>z*matrix[i]+h*matrix[i+3]+matrix[i+6]);
      assert.ok(ray[2]>0);
      assert.ok(Math.hypot(...delta.map((d,i)=>d-ray[i]*delta[2]/ray[2]))<1e-10);
    }
  }
}

// The glass plate fills the frame without clipping a corner at any of
// the aspect ratios used by the full, tile and mini views. No leaf can
// catch up to the camera or change the ordering of the shadow stack.
for (const aspect of [9/16, 1, 4/3, 16/9, 21/9, 32/9]) {
  const start = printCamera(0, aspect);
  const halfWidth = start.eye[0] * aspect / (2 * start.lens);
  assert.ok(start.aim[2]-halfWidth >= 0 && start.aim[2]+halfWidth <= 8);
  assert.ok(start.aim[1]-start.eye[0]/(2 * start.lens) > 0);
  let prev = start;
  for (let frame=1; frame<=719; frame++) {
    const camera=printCamera(frame/719, aspect);
    assert.ok(camera.reveal >= prev.reveal && camera.print <= prev.print);
    assert.ok(camera.nave <= prev.nave && camera.gather >= prev.gather);
    assert.ok(Math.hypot(...camera.eye.map((n,i)=>n-prev.eye[i])) < .04);
    let last = camera.eye[0] - 1;
    for (let j=0; j<8; j++) {
      const blank = classicCenter[0]+(3.5-j)*.018;
      const bay = 5.49-(1.57+j*6/19);
      const x = (blank+(bay-blank)*camera.nave)*camera.reveal;
      assert.ok(x>=0 && (!camera.reveal || x<last));
      last=x;
    }
    prev=camera;
  }
  const delta = [prev.eye,prev.aim,prev.lens].flat().map((n,i)=>n-shot(0,0).flat()[i]);
  assert.ok(Math.hypot(...delta)<1e-12);
  assert.equal(prev.nave+prev.print, 0);
}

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
for (const [i, progress] of lampStops.slice(1,-1).entries()) {
  const lamp = classicLamps[i];
  const [eye, aim] = shot(three, progress);
  const view = eye.map((x, i) => x - center[i]);
  const cast = lamp.map((x, i) => x - center[i]);
  const dot = view.reduce((sum, x, i) => sum + x * cast[i], 0);
  assert.ok(dot / (Math.hypot(...view) * Math.hypot(...cast)) > .99,
    `Three-lamp camera misses the projection axis at ${progress}`);
  assert.ok(Math.hypot(...view) < Math.hypot(...cast), 'Camera should sit in front of the bulb');
  assert.deepEqual(aim, center);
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
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
for (let i = 1; i < chapters.length; i++) {
  const [eye, aim, lens] = shot(i - 1, 1);
  const [nextEye, nextAim, nextLens] = shot(i, 0);
  assert.ok(Math.max(distance(eye, nextEye), distance(aim, nextAim), Math.abs(lens - nextLens)) < 1e-8,
    `Camera jumps entering ${chapters[i]}`);
}

// Sample the rendered frame of reference, including its roll at the overhead lamp.
const normalized = v => v.map(x => x / Math.hypot(...v));
const withinTwoDegrees = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0) > Math.cos(2 * Math.PI / 180);
let previous;
const crossings = [];
for (let frame = 0; frame <= 180 * 30; frame++) {
  const { index, progress } = cue(frame / 15, 360);
  const [eye, aim] = shot(index, progress);
  const forward = normalized(aim.map((v, i) => v - eye[i]));
  const right = normalized([-forward[2], 0, forward[0]]);
  assert.ok(distance(eye, aim) > 2.4, `Lens passes through its subject at frame ${frame}`);
  const pastEdge = Math.max(0, eye[2] - screenEdge(frame / 15));
  assert.ok(Math.hypot(eye[0], pastEdge) > .75, `Lens meets the screen at frame ${frame}`);
  if (previous) {
    assert.ok(distance(eye, previous.eye) < .13, `Camera teleports at frame ${frame}`);
    assert.ok(withinTwoDegrees(forward, previous.forward) && withinTwoDegrees(right, previous.right),
      `Camera whips or rolls at frame ${frame}`);
    if ((eye[0] < 0) !== (previous.eye[0] < 0)) {
      assert.ok(pastEdge > 3, 'Camera should clear the outside edge of the paper');
      crossings.push(chapters[index]);
    }
  }
  previous = { eye, forward, right };
}
assert.deepEqual(crossings, ['screen', 'stairs']);
// Use the browser fixture itself, with a stub for its unrelated energy noise.
const window = { EpochViz: { util: {
  clamp: (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x)),
  fract: x => x - Math.floor(x),
  noise3: () => 0,
} } };
vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/audio'), 'utf8'), { window });
const musical = scoreClock(), quiet = scoreClock();
let barPhase = 0;
const fixtureDrops = [];
for (let frame=0;frame<=10800;frame++) {
  const audio=window.EpochVizAudio.fixture(frame/60,null);
  if(audio.drop) fixtureDrops.push(frame/30);
  const bar=audio.barPhase<barPhase-.5;
  barPhase=audio.barPhase;
  musical.advance(frame/30,360,audio.drop,bar);
  // A quiet song with its bar shifted one beat must finish both phrases.
  quiet.advance(frame/30,360,false,frame%120===30);
}
assert.deepEqual(fixtureDrops,[96,288]);
assert.deepEqual(musical.fired,[{beat:96,trigger:'drop'},{beat:288,trigger:'drop'}]);
assert.deepEqual(quiet.fired,[{beat:97,trigger:'bar'},{beat:289,trigger:'bar'}]);
const reviewClock=scoreClock(), homeClock=scoreClock();
for (let beat=0;beat<=480;beat+=.25) {
  const onBar=beat%4===0;
  reviewClock.advance(beat,72,false,onBar);
  homeClock.advance(beat,480,beat===127||beat===383,onBar);
}
assert.deepEqual(reviewClock.fired,[{beat:20,trigger:'bar'},{beat:60,trigger:'bar'}]);
assert.deepEqual(homeClock.fired,[{beat:127,trigger:'drop'},{beat:383,trigger:'drop'}]);

// The score may wait just short of a bar. Neither that hold nor the
// downbeat should remove the existing hatch or switch the light instantly.
for (const length of [72, 180, 360, 480]) {
  for (const centre of [96, 288]) {
    const held = impression(centre - .005, length);
    const on = impression(centre, length);
    assert.equal(held.flash, 0);
    assert.equal(on.flash, 0);
    assert.equal(on.wet, 1);
    assert.ok(Math.abs(held.register - on.register) < .001);
    let last = held, peak = 0;
    for (let frame = 0; frame <= 4 * length / 24; frame++) {
      const current = impression(centre + frame * 24 / length, length);
      assert.ok(Math.abs(current.flash - last.flash) < .28);
      assert.ok(current.draw >= last.draw && current.wet >= .58);
      peak = Math.max(peak, current.flash);
      last = current;
    }
    assert.ok(peak >= .58 && last.flash < .01 && last.draw === 1);
  }
}

const pieces=cityPieces();
assert.ok(pieces.length>=300&&pieces.length<=600);
const buckets=new Map();
for (const piece of pieces) {
  const ranges=[0,1].map(k=>piece.points.map(q=>q[k]));
  for(let y=Math.floor(Math.min(...ranges[1])*10);y<=Math.floor(Math.max(...ranges[1])*10);y++) {
    for(let x=Math.floor(Math.min(...ranges[0])*10);x<=Math.floor(Math.max(...ranges[0])*10);x++) {
      const key=y*80+x;
      if(!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key).push(piece.points);
    }
  }
}
const field=drawingField(), [width,height]=fieldSize;
// A paused or interrupted warm-up resumes the same drawing. The
// scheduler may run out of idle turns, including on a manual seek.
const layers=drawingPasses();
for(let i=0;i<37;i++)assert.equal(layers.next().done,false);
const resumed=drawingField(layers);
assert.deepEqual(resumed,field);
function rasterDistance(x,y,channel) {
  const u=x*width/8-.5,v=y*height/5.5-.5;
  const ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy;
  const pixel=(i,j)=>field[(Math.min(height-1,Math.max(0,j))*width+Math.min(width-1,Math.max(0,i)))*4+channel];
  return ((pixel(ix,iy)*(1-fx)+pixel(ix+1,iy)*fx)*(1-fy)+
    (pixel(ix,iy+1)*(1-fx)+pixel(ix+1,iy+1)*fx)*fy)/255*.32-.16;
}
const metrics=[];
for (let image=0;image<2;image++) {
  let target=0,picked=0,leak=0;
  for(let j=0;j<550;j++) for(let i=0;i<800;i++) {
    const x=(i+.413)/100,y=(j+.627)/100;
    const inside=cityDistance(x,y,image)<=0;
    const cells=buckets.get(Math.floor(y*10)*80+Math.floor(x*10));
    // The mesh on its projection rays is its wall cell, clipped by the actual
    // bilinear WebGL texture, with the same edge tolerance as the shader.
    const filled=cells&&rasterDistance(x,y,image)<=.0009&&
      cells.some(poly=>polygonDistance(x,y,poly)<=0);
    if(inside) { target++; if(filled) picked++; }
    else if(filled) leak++;
  }
  assert.ok(picked/target>=.995, `Image ${image} coverage ${picked/target}`);
  assert.ok(leak/target<.005, `Image ${image} leak ${leak/target}`);
  metrics.push(`${(picked/target*100).toFixed(3)}% coverage, ${(leak/target*100).toFixed(3)}% leak`);
}

const steps=stairPieces(), first=steps[0], last=steps.at(-1);
const project=point=>{
  const factor=stairLamp[0]/(stairLamp[0]-point[0]);
  return [2,1].map(k=>stairLamp[k]+(point[k]-stairLamp[k])*factor);
};
let error=0;
for (const [end,start] of [[last.tread[1],first.tread[0]],[last.tread[2],first.tread[3]]]) {
  const a=alongRay(stairLamp,end,last.depth), b=alongRay(stairLamp,start,first.depth);
  assert.ok(distance(a,b)>2, 'The join must have a visible gap in the room');
  error=Math.max(error,distance(project(a),project(b))*1080/5.5);
}
assert.ok(error<=.5,`The stair ends miss by ${error} px`);
console.log(`paradox-act6: eight camera cues, drops at ${fixtureDrops.join(' and ')}, ${pieces.length} pieces (${metrics.join(' / ')}), stair gap ${error.toFixed(5)} px ok`);
