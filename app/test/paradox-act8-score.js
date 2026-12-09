const assert=require('node:assert/strict');
const {cuts,cue}=require('../pages/visualizer/paradox-act8');
for(const duration of [72,360,480]){
  for(let i=0;i<7;i++){
    const start=cuts[i]*duration/360,end=cuts[i+1]*duration/360;
    assert.equal(cue(start,duration).i,i);
    assert.equal(cue(end-.001,duration).i,i);
    assert(cue(end-.001,duration).p>.99);
  }
}
console.log('Plotter chapter boundaries ok');
