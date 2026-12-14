const assert=require('node:assert/strict');
const {epilogue}=require('../pages/visualizer/paradox-act7');
const {camera,unroll,printBed,endpoint,onSheet,framing,contourLines,tribarLift,thickness,fold,vertex,fragment}=require('../pages/visualizer/paradox-act8');
const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
function project(point,b,aspect){
  const c=camera(b,aspect),v=point.map((x,i)=>x-c.eye[i]);
  const w=c.parallel*c.focus-(1-c.parallel)*dot(v,c.back);
  return [c.right,c.up].map(axis=>540*c.lens*2.65*dot(v,axis)/w);
}
for(const beat of [215.2,244,272.8])for(let j=0;j<3;j++){
  const a=project(endpoint(j,1),beat),b=project(endpoint((j+1)%3,0),beat);
  const gap=Math.hypot(a[0]-b[0],a[1]-b[1]);
  assert(beat===244||j<2?gap<.5:gap>40,JSON.stringify({beat,j,gap}));
}
const axes=[0,1,2].map(j=>endpoint(j,1).map((v,i)=>v-endpoint(j,0)[i]));
for(let j=0;j<3;j++)assert(Math.abs(dot(axes[j],axes[(j+1)%3]))<1e-10);
const unitAxes=axes.map(dir=>dir.map(x=>x/.64));
const point=(p,v)=>p.map((x,j)=>x+v.reduce((n,k,i)=>n+k*unitAxes[i][j],0));
const gap=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const aspects=[.414,.5625,.75,1,1.33,16/9,2.4];
// Every point of the line that becomes the crease must belong both
// to the flat paper and to the bar viewed along the reading axis.
for(let j=0;j<3;j++){
  const [a,b,k]=contourLines[2-j];
  for(let n=0;n<=128;n++){
    const p=endpoint(j,0).map((x,i)=>x+axes[j][i]*n/128),s=onSheet(p);
    assert(Math.abs(s[2])<1e-10 && Math.abs(a*s[0]+b*s[1]+k)<1e-10);
    for(const aspect of aspects)assert(gap(project(s,244,aspect),project(p,244,aspect))<1e-7);
  }
}
// The whole bevel coincides through the reading angle, even while
// dollying. Each bar clears the sheet, including the cut on leg three.
for(let n=0;n<=288;n++){
  const beat=208+n/4,h=thickness(beat);
  if(h>0)assert.equal(fold(beat),1);
  if(tribarLift(beat)>0)assert(h>0);
  for(const x of [-h,h])for(const y of [-h,h]){
    const vertices=[[-h,x,y],[.64+h,x,y],[.64+x,-h,y],[.64+x,.64+h,y],
      [.64+x,.64+y,-h],[.64+x,.64+y,.64+y-2*h]];
    for(const v of vertices){
      const p=point(endpoint(0,0),v),s=onSheet(p);
      assert(p[2]>.01);
      s[2]=.001+.0025*p[2];
      const q=p.map((x,j)=>s[j]+(x-s[j])*tribarLift(beat));
      for(const aspect of aspects){
        const c=camera(beat,aspect),[sx,sy]=project(q,beat,aspect);
        const horizontal=(sx/540-framing(c,aspect,beat))/aspect;
        const vertical=sy/540-.19*(1-1/c.lens)/.98;
        assert(Math.max(Math.abs(horizontal),Math.abs(vertical))<.94);
      }
    }
  }
}
for(const aspect of aspects)for(const beat of [242,243.09,244,245.71,246]){
  const h=thickness(beat);
  for(let n=0;n<=32;n++){
    const x=(2*n/32-1)*h;
    const a=point(endpoint(0,0),[x,h,-h]),b=point(endpoint(2,1),[x,h,-h]);
    assert(gap(project(a,beat,aspect),project(b,beat,aspect))<1e-7);
  }
  assert(Math.abs(camera(beat+.01,aspect).zoom-camera(beat,aspect).zoom)>.0001);
}
// Evaluate the Gaussian centres, scales and amplitudes from the vertex program.
const lobes=[...vertex.matchAll(/([+-]?\.?\d+)\*bump\(q,vec2\(([^)]+)\),vec2\(([^)]+)\)\)/g)].map(m=>{
  const [x,y]=m[2].split(',').map(Number),[sx,sy=sx]=m[3].split(',').map(Number);
  return [Number(m[1]),x,y,sx,sy];
});
assert.equal(lobes.length,4);
const height=(x,y)=>lobes.reduce((z,[a,c,d,s,t])=>z+a*(c<0?Math.exp(-1*(((x-c)/s)**2+((y-d)/t)**2)**2):1/(1+((x-c)/s)**2+((y-d)/t)**2)),0);
const e=.0001;
function jacobian(fn,x,y){
  const a=fn(x+e,y),b=fn(x-e,y),c=fn(x,y+e),d=fn(x,y-e);
  return [a.map((v,i)=>(v-b[i])/(2*e)),c.map((v,i)=>(v-d[i])/(2*e))];
}
const centers=[...fragment.matchAll(/,vec2\(([-.\d]+),([-.\d]+)\),([-.\d]*)\*?twist/g)].map(m=>[+m[1],+m[2],m[3]?+m[3]:1]);
assert.equal(centers.length,3);
function turn(x,y,c,d,strength){
  const u=x-c,v=y-d,a=strength*Math.exp(-5.5*(u*u+v*v));
  return [c+u*Math.cos(a)-v*Math.sin(a),d+u*Math.sin(a)+v*Math.cos(a)];
}
for(const strength of [0,.53,.95,1.37])for(let x=-1.76;x<1.77;x+=.04)for(let y=-1.03;y<1.61;y+=.04){
  const flow=(u,v)=>centers.reduce(([a,b],[c,d,k])=>turn(a,b,c,d,k*strength),[u,v]);
  const [[ax,bx],[ay,by]]=jacobian(flow,x,y);
  assert(Math.abs(ax*by-bx*ay-1)<.0001);
  const [[ux,vx],[uy,vy]]=jacobian((u,v)=>{
    const [a,b]=flow(u,v);
    return [a,b+1.26*(.24*Math.exp(-(((a-.48)/.39)**2+((b+.26)/.55)**2))+.19*Math.atan(7*(b+.26))*Math.exp(-(((a-.48)/.39)**2+((b+.26)/.55)**2)))];
  },x,y);
  assert(Math.hypot(vx,vy)>.1 && Math.hypot(vx+.18*ux,vy+.18*uy)>.1);
  const ring=(u,v)=>{
    const [a,b]=turn(u,v,.50434,.76259,.65*strength/1.37);
    const sides=contourLines.map(([i,j,k])=>a*i+b*j+k);
    const m=Math.max(...sides),t=Math.min(1,Math.abs(m)/.17);
    return [m+t*t*(3-2*t)*Math.log(sides.reduce((n,x)=>n+Math.exp((x-m)*15),0))/15];
  };
  // A rounded distance has a critical point inside. The exterior ink
  // must stay regular even on the way into a sharp crease.
  if(ring(x,y)[0]>-.005){const [[dx],[dy]]=jacobian(ring,x,y);assert(Math.hypot(dx,dy)>.15);}
  for(const [a,b] of [[e,0],[0,e]]){
    const l=height(x-a,y-b),m=height(x,y),r=height(x+a,y+b);
    assert(Math.abs(r-l)<.001 && Math.abs(r-2*m+l)<.000001);
  }
}
// The last leaf must fill the lens at the moment we stop drawing it.
for(const aspect of [.5625,1,1.6,16/9,21/9,32/9]){
  const head=camera(0,aspect);
  for(const p of [.59,.599,.60,.601,.61]){
    const {half,pose:[yaw,elev,span,x,,z,persp]}=epilogue(p,aspect);
    assert([yaw,z,persp,elev-Math.PI/2,x-2.5].every(n=>Math.abs(n)<1e-10));
    assert(Math.abs(span/1.53-half)<1e-10);
    assert(half*aspect<2.5 && half<3.6);
    const c=camera(0,aspect),chart=unroll(c,aspect,p);
    for(const [u,v] of [[0,0],[1,1],[0,.7],[.52,.62]]){
      const xy=[(2*u-1)*chart.half*aspect,.49+(2*v-1)*chart.half,0];
      const ray=xy.map((n,j)=>n-c.eye[j]);
      const w=-dot(ray,c.back);
      assert(Math.abs(2.65*dot(ray,c.right)/w/aspect-(2*u-1))<1e-10);
      assert(Math.abs(2.65*dot(ray,c.up)/w-(2*v-1))<1e-10);
    }
  }
  let before;
  for(let n=0;n<=707;n++){
    const p=n/707,bed=camera(0,aspect),s=unroll(bed,aspect,p);
    // Preserve the entire original illustration, including both reticles.
    assert(s.fit*1.53<s.half*aspect && s.fit*.83<s.half);
    assert(s.span*1.832<=s.stop+1e-10);
    if(p>=.557)assert(Math.abs(s.span*1.832-s.stop)<1e-10);
    if(p<=.6)assert.equal(s.nib,0);
    if(s.rows>0&&s.rows<.94){
      assert(Math.abs(s.nib-(-1.67+3.34*s.rows))<1e-9);
      assert(Math.abs(s.rail+1)<1e-9);
    }
    // The enamel setting clears the page before the mount closes.
    assert(.002+.19*s.lift-(.001+.012*s.lift)>.13*s.lift+.049*s.assembly-1e-10);
    if(before){
      for(const field of ['lift','assembly','unwind','span','rows','catcher','stop']){
        assert(s[field]>=before[field]-1e-10);
      }
      assert(Math.abs(s.nib-before.nib)<.041 && Math.abs(s.rail-before.rail)<.018);
    }
    before=s;
  }
  const last=camera(0,aspect),job=unroll(last,aspect,1);
  for(const key of ['eye','right','up','back']){
    assert(Math.hypot(...last[key].map((x,j)=>x-head[key][j]))<1e-10);
  }
  assert(Math.abs(job.rail+1-1/23)<1e-10 && job.nib===1.67 && job.rows===1);
}
console.log('Last leaf registered to the plotter at six aspect ratios');
// Sample the laser head, corners and an interior mark as the gantry moves.
// Project them with the vertex shader's camera, then recover the print
// position with the exact homography used in the handover.
for(const aspect of [.55,1,1.6,16/9,2.4,3.8]){
  let last=-Infinity;
  for(let i=0;i<=113;i++){
    const p=i/113,c=camera(360+p*12,aspect);
    const {matrix:m,half,centre,rail,nib}=printBed(c,aspect,p);
    assert(half*aspect<1.77 && centre-half>-1.03 && centre+half<2.63);
    assert(rail>=last);last=rail;
    if(i===0)assert(Math.abs(rail+1-1/23)<1e-8 && nib===0);
    if(p>=.78)assert(rail>centre+half+.1);
    for(const [x,y] of [[nib,rail],[-half*aspect,centre-half],[half*aspect,centre+half],[.12,.33]]){
      const v=[x-c.eye[0],y-c.eye[1],-c.eye[2]];
      const sx=2.65*dot(v,c.right)/(-dot(v,c.back)*aspect),sy=2.65*dot(v,c.up)/-dot(v,c.back);
      const [rx,ry,rw]=[0,1,2].map(j=>m[j]*sx+m[j+3]*sy+m[j+6]);
      assert(rw>0 && Math.hypot(rx/rw-x,ry/rw-y)<1e-8);
      if(p>=.78)assert(Math.hypot(sx-x/(half*aspect),sy-(y-centre)/half)<1e-8);
    }
  }
}
console.log('Plotter perspective, surface, scalar fields and moving print registration ok');
