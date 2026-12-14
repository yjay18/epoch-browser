/* Rigid cut panels, their hinges, and the swept V and parallel linkages. */
'use strict';
const assert=require('node:assert/strict');
const {bars,scene,linkage,fold,gutterV,gutterBox,camera,prologue}=require('../pages/visualizer/paradox-act7');
const delta=(a,b)=>a.map((v,i)=>v-b[i]);
const distance=(a,b)=>Math.hypot(...delta(a,b));
const near=(a,b,context)=>assert.ok(Math.abs(a-b)<1e-7,context+' '+a+' != '+b);
function panelLengths(panel){
  const lengths=[];
  for(let j=1;j<panel.length;j++)for(let k=0;k<j;k++)lengths.push(distance(panel[j],panel[k]));
  return lengths;
}
const dot=(a,b)=>a.reduce((sum,n,i)=>sum+n*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
// Strict segment/triangle penetration. Shared ink planes, glued creases and
// the flat packet at closure permit contact along an edge or within a plane.
function pierces(a,b,triangle){
  const ray=delta(b,a),edge=delta(triangle[1],triangle[0]),far=delta(triangle[2],triangle[0]);
  const normal=cross(ray,far),det=dot(edge,normal);
  if(Math.abs(det)<1e-10)return false;
  const offset=delta(a,triangle[0]),other=cross(offset,edge);
  const u=dot(offset,normal)/det,v=dot(ray,other)/det,t=dot(far,other)/det;
  const eps=1e-6;
  return u>eps && v>eps && u+v<1-eps && t>eps && t<1-eps;
}
function clear(panels,context){
  const triangles=[];
  for(const [id,panel] of panels.entries()){
    if(!panel.mount)continue;
    const points=panel.points;
    for(let n=1;n<points.length-1;n++){
      const vertices=[points[0],points[n],points[n+1]];
      const bound=fn=>[0,1,2].map(k=>fn(...vertices.map(v=>v[k])));
      triangles.push({vertices,id,min:bound(Math.min),max:bound(Math.max)});
    }
  }
  triangles.sort((a,b)=>a.min[0]-b.min[0]);
  for(let i=0;i<triangles.length;i++){
    const a=triangles[i];
    for(let j=i+1;j<triangles.length && triangles[j].min[0]<=a.max[0]+1e-9;j++){
      const b=triangles[j];
      if(a.id===b.id || [1,2].some(k=>a.min[k]>b.max[k]+1e-9 || b.min[k]>a.max[k]+1e-9))continue;
      for(let k=0;k<3;k++){
        const next=(k+1)%3;
        assert.ok(!pierces(a.vertices[k],a.vertices[next],b.vertices) &&
          !pierces(b.vertices[k],b.vertices[next],a.vertices),context+' overlapping panels '+a.id+' / '+b.id);
      }
    }
  }
}
function panels(theta,i=4,p=.55,beat=158,impulse=0){
  const result=[];
  scene({i,p,beat,kick:impulse,snare:impulse,drop:impulse,theta},(points,style,uv,tag,mount)=>{
    if(mount)result.push({points,mount,tag,style});
  });
  return result;
}
// The last room and first spread share an orthographic projection. At
// either extreme of the print a ray must still hit paper, never the desk.
for(const aspect of [.6,1,16/9,2.4,3.8]){
  const {pose,print:[half,s,c,y]}=prologue(0,aspect);
  near(pose[0],Math.PI/2,'square to the open book');
  near(pose[2]/1.53,half,'room print size');
  assert.ok(half*aspect<3.6 && (half-y*c)/s<5 && half/c+y<5);
  assert.deepEqual(prologue(1,aspect).pose.map(x=>+x.toFixed(7)),camera(0,0,0));
}
let printReference;
for(let step=0;step<=48;step++){
  const lifted=[];
  scene({i:0,p:0,beat:0,kick:0,snare:0,lift:step/48},(points,style,uv,tag,mount)=>{
    if(mount)lifted.push({points,mount});
  });
  assert.ok(lifted.length>100);
  clear(lifted,'theatre '+step);
  const lengths=lifted.map(p=>panelLengths(p.points));
  printReference??=lengths;
  lengths.forEach((v,n)=>v.forEach((length,k)=>near(length,printReference[n][k],'theatre panel '+n)));
}
const open=panels(Math.PI);
const reference=open.map(p=>panelLengths(p.points));
let count=0;
for(let degrees=0;degrees<=180;degrees+=2){
  const theta=degrees*Math.PI/180, axes=linkage(theta);
  near(Math.hypot(...axes),1,'drive rod');
  const v=gutterV(theta,.67,.91,2.36,-2.60);
  for(const anchor of [1,3]){
    near(distance(v[0],v[anchor]),.91,'glue hinge');
    near(distance(v[2],v[anchor]),Math.hypot(.91,2.36),'V cheek');
  }
  near(distance(v[0],v[2]),2.36,'ridge');
  const b=gutterBox(theta,.57,.40,-1.74);
  near(distance(b[0],b[1]),distance(b[2],b[3]),'top and base');
  near(distance(b[0],b[3]),distance(b[1],b[2]),'uprights');
  near(b[3][0]*Math.sin(theta)-b[3][1]*Math.cos(theta),0,'left glue on leaf');
  near(b[1][1],0,'right glue on leaf');
  // Both V cheeks stay on opposite sides of the plane through the ridge and gutter.
  const sided=p=>p[0]*Math.sin(theta/2)-p[1]*Math.cos(theta/2);
  assert.ok(sided(v[1])*sided(v[3])<=1e-12);
  near(sided(v[2]),0,'attached central hinge');
  // The parallel strip stays inside the wedge; its opposite faces are
  // separated by a strictly positive signed area at every interior angle.
  if(degrees>0 && degrees<180)assert.ok(b[2][1]*b[1][0]>0 && sided(v[1])>0);
  if(degrees===0){
    for(const point of [...v,...b,fold([1,3,2],axes)])near(point[1],0,'closed fold');
  }
  const solved=panels(theta);
  assert.equal(solved.length,open.length);
  clear(solved,'city at '+degrees);
  solved.forEach(({points,mount},index)=>{
    const lengths=panelLengths(points);
    lengths.forEach((value,k)=>near(value,reference[index][k],'panel '+index+' angle '+degrees));
    // Undo the rigid leaf rotation to check the local page plane, including
    // every side return, pivot, inner step and cut arch at full closure.
    for(const [x,y] of points){
      const elevation=y*Math.cos(mount[4])-x*Math.sin(mount[4])-mount[5];
      assert.ok(elevation>=-1e-7,'panel passes through its mounting leaf');
      if(degrees===0)near(elevation,0,'flat cut panel');
    }
    count++;
  });
}
const cityReference=panels(Math.PI,3).map(panel=>panelLengths(panel.points));
for(let degrees=0;degrees<=180;degrees+=2){
  const city=panels(degrees*Math.PI/180,3);
  assert.equal(city.length,cityReference.length);
  clear(city,'V stair at '+degrees);
  city.forEach(({points,mount},index)=>{
    panelLengths(points).forEach((value,k)=>near(value,cityReference[index][k],'city linkage'));
    for(const [x,y] of points){
      const elevation=y*Math.cos(mount[4])-x*Math.sin(mount[4])-mount[5];
      assert.ok(elevation>=-1e-7,'city piece crosses leaf');
      if(!degrees)near(elevation,0,'flat city');
    }
  });
}
// Project each mounted piece back onto its own page and compare every pair
// of convex panel footprints with the separating-axis theorem.
for(let degrees=0;degrees<=30;degrees++){
  const theta=degrees*Math.PI/180;
  const pieces=panels(theta,6).map(({points,mount})=>({
    mount,side:mount[0]===0?(mount[4]===0?1:-1):Math.sign(mount[0]),
    face:points.map(([x,y,z])=>[x*Math.cos(mount[4])+y*Math.sin(mount[4]),z])
  }));
  for(const piece of pieces){
    const xs=piece.face.map(v=>v[0]),zs=piece.face.map(v=>v[1]);
    piece.bounds=[Math.min(...xs),Math.max(...xs),Math.min(...zs),Math.max(...zs)];
  }
  function overlaps(a,b){
    for(const face of [a,b]){
      const area=face.reduce((v,[x,z],i)=>{const [u,w]=face[(i+1)%face.length];return v+x*w-z*u;},0);
      if(Math.abs(area)<1e-8)return false;
      for(let i=0;i<face.length;i++){
        const [x,z]=face[i],[u,w]=face[(i+1)%face.length];
        if(Math.hypot(u-x,w-z)<1e-9)continue;
        const project=([a,b])=>(w-z)*a-(u-x)*b;
        const l=a.map(project),r=b.map(project);
        if(Math.min(Math.max(...l),Math.max(...r))-Math.max(Math.min(...l),Math.min(...r))<=1e-8)return false;
      }
    }
    return true;
  }
  for(const [i,a] of pieces.entries())for(const b of pieces.slice(i+1)){
    const [l,r,t,d]=a.bounds,[x,y,z,w]=b.bounds;
    if(l>=y || x>=r || t>=w || z>=d)continue;
    if(a.side===b.side && a.mount!==b.mount)assert.ok(!overlaps(a.face,b.face),'closure footprint '+degrees+' '+a.mount+' / '+b.mount);
  }
}
// Every new spread must already be there at the end of the preceding
// turn. An unobstructed camera alone cannot catch a swapped insert.
for(const impulse of [0,1]){
  for(let i=1;i<=5;i++){
    const beat=bars[i+1]*4;
    const before=panels(undefined,i,1,beat,impulse);
    const after=panels(undefined,i+1,0,beat,impulse);
    assert.equal(before.length,after.length,'leaf at beat '+beat);
    before.forEach(({points,style},j)=>{
      assert.equal(style,after[j].style);
      assert.equal(points.length,after[j].points.length);
      points.forEach((v,k)=>near(distance(v,after[j].points[k]),0,'insert '+j+' at beat '+beat));
    });
  }
  for(const [i,start] of [[1,0],[3,.74],[5,.75]]){
    for(let n=0;n<=32;n++){
      const p=start+(1-start)*n/32,beat=4*(bars[i]+(bars[i+1]-bars[i])*p);
      clear(panels(undefined,i,p,beat,impulse),'leaf at beat '+beat+' kick '+impulse);
    }
  }
}
const turnReference=new Map();
for(let j=0;j<=96;j++){
  const p=j/96;
  const turning=panels(Math.PI,2,p,52+p*44);
  clear(turning,'turn '+j);
  // A turn has four populated faces until the leaves meet at its endpoint.
  if(j%24){
    const spread=Math.floor(j/24),lengths=turning.map(panel=>panelLengths(panel.points));
    if(!turnReference.has(spread))turnReference.set(spread,lengths);
    const ref=turnReference.get(spread);
    assert.equal(lengths.length,ref.length);
    lengths.forEach((v,n)=>v.forEach((length,k)=>near(length,ref[n][k],'turning panel '+n)));
  }
  clear(panels(Math.PI,4,p,176+p*44),'tab '+j);
  // During closure the tower is parked and the audio impulse offsets its drive.
  clear(panels(undefined,6,p,288+p*48,1),'closure on kick '+j);
}
// Read the actual square landing meshes, then project their separation
// through the scored camera. A mismatched stair or camera breaks the lock.
const landings=panels(Math.PI,5,.5,254).filter(({points})=>
  points.length===4 && points.every(v=>Math.abs(v[1]-points[0][1])<1e-8) &&
  Math.abs(distance(points[0],points[1])-.38)<1e-8 && Math.abs(distance(points[1],points[2])-.38)<1e-8);
assert.equal(landings.length,5);
const centre=panel=>panel.points[0].map((_,k)=>panel.points.reduce((sum,v)=>sum+v[k],0)/4);
const separation=delta(centre(landings.at(-1)),centre(landings[0]));
function projectedGap(progress){
  const [yaw,pitch,span,x,y,z,persp]=camera(5,progress,220+68*progress);
  if(progress===.5)assert.equal(persp,0);
  const eye=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)];
  const right=[Math.cos(yaw),0,-Math.sin(yaw)],up=cross(eye,right);
  const project=panel=>{
    const d=delta(centre(panel),[x,y,z]),w=(1-persp*dot(d,eye))*span/1.53;
    return [dot(d,right)/w,dot(d,up)/w];
  };
  return Math.hypot(...delta(project(landings.at(-1)),project(landings[0])));
}
assert.ok(Math.abs(separation[1])>1);
near(projectedGap(.5),0,'registered stair ends');
assert.ok(projectedGap(.1)>.15 && projectedGap(.93)>.15);
console.log('Pop-up book checked '+count+' cut panels across 91 opening angles, attached gutter hinges and separated linkage cheeks ok.');
