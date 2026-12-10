/* Pop-up book chapter coverage, continuous camera travel and stair registration. */
'use strict';
const assert = require('node:assert/strict');
const {chapters,bars,cue,camera,closing}=require('../pages/visualizer/paradox-act7');
assert.equal(bars[0],0);
assert.equal(bars.at(-1),90);
for(const length of [72,128,360,480]){
  assert.ok(Math.abs(closing(1,length))<1e-8);
  assert.equal(closing(0,length),Math.PI);
  const start=bars[6]*length/90,span=(bars[7]-bars[6])*length/90;
  let moving=false;
  for(let n=1;n<=Math.floor(span*32);n++){
    const a=closing((n-1)/(span*32),length),b=closing(n/(span*32),length);
    assert.ok(b<=a+1e-9);
    const step=a-b>1e-10;
    if(step && !moving){
      const on=start+(n-1)/32;
      assert.ok(Math.abs(on-4*Math.round(on/4))<.032,'closure begins on bar downbeat');
    }
    moving=step;
  }
  const visited=new Set();
  for(let beat=0;beat<=length;beat+=.125){
    const {i,p,beat:score}=cue(beat,length);
    assert.ok(p>=0 && p<=1);
    assert.ok(Math.abs((bars[i]+p*(bars[i+1]-bars[i]))*4-score)<1e-8);
    visited.add(chapters[i]);
  }
  assert.deepEqual([...visited],chapters);
  for(let i=0;i<chapters.length;i++){
    const span=(bars[i+1]-bars[i])*length/90;
    for(let start=0;start+16<=span;start++){
      const poses=[0,4,8,12,16].map(k=>{
        const p=(start+k)/span;
        return camera(i,p,(bars[i]+p*(bars[i+1]-bars[i]))*4);
      });
      // During optical registration the eye holds while the arrows advance.
      const moving=poses.some(v=>v.some((x,j)=>Math.abs(x-poses[0][j])>.002));
      if(i===6)assert.deepEqual(poses[0],poses.at(-1));
      assert.ok(i===6 || moving || (i===5 && (start+8)/span>=.44 && (start+8)/span<=.58),chapters[i]);
    }
    if(i<7)assert.deepEqual(camera(i,1,bars[i+1]*4).map(n=>n.toFixed(7)),camera(i+1,0,bars[i+1]*4).map(n=>n.toFixed(7)));
  }
}
assert.equal(bars[3]*4,96);
const [yaw,pitch]=camera(5,.5,254);
assert.equal(yaw,.56);
assert.equal(pitch,.57);
assert.notEqual(camera(5,.92,280)[0],yaw);
console.log('Pop-up book covers eight chapters at four durations, with continuous chapter cameras and a stair lock ok.');
