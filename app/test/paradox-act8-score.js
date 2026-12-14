const assert=require('node:assert/strict');
const {cuts,cue,camera,carriage,sheetMotion}=require('../pages/visualizer/paradox-act8');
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
// Every deposited line must end at one of the pen tips. Sample either
// side of each turn and of the chapter boundaries at off-beat times.
for(const [beat,rows] of [[0,1],[24,4],[88,84],[280,84],[328,4],[336,2],[360,1.5]]){
  assert(Math.abs(carriage(beat).rows-rows)<1e-10);
}
let prev=carriage(0);
for(let sample=1;sample<=360*193;sample++){
  const beat=sample/193, c=carriage(beat);
  assert(c.rows>=1 && c.rows<=84);
  assert(Math.abs(c.rail-prev.rail)<.004 && Math.abs(c.nib-prev.nib)<.009);
  assert(beat<=280 ? c.rows>=prev.rows : c.rows<=prev.rows);
  const group=c.rows>=4;
  const start=group?4+5*Math.floor((c.rows-4)/5):Math.floor(c.rows);
  const p=(c.rows-start)/(group?5:1);
  if(p>1e-6 && p<1-1e-6){
    const x=(start%2?1-p:p)*3.34-1.67;
    assert(Math.abs(c.nib-x)<1e-8);
    assert(Math.abs(c.rail+1-start/23)<1e-9);
    if(group)assert(Math.abs(1-c.fan)<1e-8);
  }
  prev=c;
}
assert(Math.abs(prev.nib)<1e-10);
assert(Math.abs(prev.rail+1-1/23)<1e-10);
// An abrupt kick cannot switch the entire relief by more than one
// time step, and two half steps at steady pressure have the same effect.
for(const rate of [29,30,59,60,120]){
  const step=1/rate, next=sheetMotion(0,1,'drop',step);
  assert(next>0 && next<=2.35*step);
  assert(Math.abs(next-sheetMotion(sheetMotion(0,1,'drop',step/2),1,'drop',step/2))<1e-10);
}
console.log('Plotter chapter boundaries, nib registration and continuous relief ok');
for(const beat of cuts){
  const c=camera(beat),axes=[c.back,c.right,c.up];
  for(let i=0;i<3;i++)for(let j=i;j<3;j++){
    const dot=axes[i].reduce((n,x,k)=>n+x*axes[j][k],0);
    assert(Math.abs(dot-(i===j?1:0))<1e-10);
  }
  assert(c.eye[2]>0);
}
