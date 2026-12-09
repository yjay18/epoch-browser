const assert=require('node:assert/strict');
const {barPoint,cue,field}=require('../pages/visualizer/paradox-act8');
for(let j=0;j<3;j++)for(const p of [.1,.5,.9]){
  const a=barPoint(j,1,p),b=barPoint((j+1)%3,0,p);
  const gap=Math.hypot(a[0]-b[0],a[1]-b[1])*540;
  assert(p===.5?gap<.5:gap>40);
}
for(const beat of [20,75,134,176,242,300,355])for(const f of [0,1]){
  const s=cue(beat,360);
  for(let x=-1.43;x<=1.43;x+=.02){
    let prev=-Infinity;
    for(let j=0;j<106;j++){
      const y=field(x,-.68+j*1.36/106,s,f,1);
      assert(y>prev);prev=y;
    }
  }
}
console.log('Plotter projection and line separation ok');
