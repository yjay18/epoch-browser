/* Check the analytic thread inside the last links of Act I. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const DotViz = { util: {} };
vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/paradox-act2'), 'utf8'), { DotViz });
const { braidFrame, threadAt } = DotViz._paradoxBraid;
const tau = 2 * Math.PI;
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' != ' + y);
let samples = 0;
for (const aspect of [9/21, 9/16, 1, 4/3, 16/9, 32/9]) {
  for (let k=0; k<=32; k++) {
    const frame = braidFrame(.24 + .39*k/32, aspect);
    const { turn:m, radius, spread, phase, depth, lens } = frame;
    const start = threadAt(frame, 0), end = threadAt(frame, 3*tau);
    for (let j=0; j<3; j++) close(start[j], end[j]);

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
console.log('Pass • ' + samples + ' points align in the continuous braid');
