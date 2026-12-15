/* Check the analytic thread inside the last links of Act I. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const EpochViz = { util: { lerp: (a,b,t) => a+(b-a)*t } };
vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/paradox-act2'), 'utf8'), { EpochViz });
const { braidFrame, threadAt, stoneAt } = EpochViz._paradoxBraid;
const tau = 2 * Math.PI;
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' != ' + y);
let samples = 0;
for (const aspect of [9/21, 9/16, 1, 4/3, 16/9, 32/9]) {
  for (let k=0; k<=32; k++) {
    const frame = braidFrame(.24 + .39*k/32, aspect);
    const { turn:m, radius, spread, phase, depth, lens } = frame;
    const start = threadAt(frame, 0), end = threadAt(frame, 3*tau);
    for (let j=0; j<3; j++) close(start[j], end[j]);

    // The ink is another object in this camera, pinned to a screen
    // coordinate from a second perspective projection. Re-project it.
    const tip=[.12+.67*k/32,.72-.51*k/32], eye=[.3,-.08,975+k/3];
    for (const t of [0,.5,1]) {
      const centre=stoneAt(eye,m,.31,-.23,depth,tip,t,aspect,lens);
      const q=centre.map((v,i)=>v-eye[i]);
      const row=i=>q[0]*m[i]+q[1]*m[i+1]+q[2]*m[i+2];
      close(row(6),depth);
      close(.5+.5*row(0)*lens/(depth*aspect),(.5+.5*.31*lens/(depth*aspect))*(1-t)+tip[0]*t);
      close(.5+.5*row(3)*lens/depth,(.5-.5*.23*lens/depth)*(1-t)+tip[1]*t);
    }

    for (let i=0; i<270; i++) {
      const a = i*tau/90;
      const [x,y,z] = threadAt(frame,a);
      // Act I looks down -Z. Act II's shader looks down +Z, then
      // changes basis into the rotating ring and takes the nearest arm.
      const u=m[0]*x + m[3]*y - m[6]*z;
      const v=m[1]*x + m[4]*y - m[7]*z;
      const w=m[2]*x + m[5]*y - m[8]*z;
      const r=Math.hypot(u,v)-radius;
      close(Math.hypot(r,w),spread);
      const angle=Math.atan2(w,r) - 2*Math.atan2(v,u)/3 - phase;
      close(Math.cos(angle*3),1);
      assert.ok(depth-z > 0);
      assert.ok(Math.max(Math.abs(x)/aspect,Math.abs(y))*lens < depth-z);
      samples++;
    }
  }
}
console.log('Pass • ' + samples + ' braid points and ink projection at six aspect ratios');
