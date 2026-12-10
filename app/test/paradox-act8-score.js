const assert=require('node:assert/strict');
const {cuts,cue,camera}=require('../pages/visualizer/paradox-act8');
for(const duration of [72,360,480]){
  for(let start=0;start+16<duration;start++){
    const first=camera(cue(start,duration).b);
    const moves=Array.from({length:16},(_,i)=>camera(cue(start+i+1,duration).b));
    assert(moves.some(v=>Math.abs(v.zoom-first.zoom)+Math.abs(v.tilt-first.tilt)>.0005));
  }
  for(let i=0;i<7;i++){
    const start=cuts[i]*duration/360,end=cuts[i+1]*duration/360;
    assert.equal(cue(start,duration).i,i);
    assert.equal(cue(end-.001,duration).i,i);
    assert(cue(end-.001,duration).p>.99);
  }
}
console.log('Plotter chapter boundaries ok');
for(const beat of cuts){
  const c=camera(beat),axes=[c.back,c.right,c.up];
  for(let i=0;i<3;i++)for(let j=i;j<3;j++){
    const dot=axes[i].reduce((n,x,k)=>n+x*axes[j][k],0);
    assert(Math.abs(dot-(i===j?1:0))<1e-10);
  }
  assert(c.eye[2]>0);
}
