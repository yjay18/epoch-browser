// Perspective plotter on an embossed cotton sheet.
(function () {
  'use strict';
  const chapters=['last','ruling','relief','interference','triangle','lift','blank'];
  const cuts=[0,24,80,144,208,280,336,360];
  const clamp=x=>Math.max(0,Math.min(1,x));
  const ease=x=>{x=clamp(x);return x*x*(3-2*x);};
  function cue(beat,length){
    const b=Math.min(359.999999,Math.max(0,beat*360/length));
    const i=cuts.findIndex((v,j)=>j>0 && v>b)-1;
    return {i,p:(b-cuts[i])/(cuts[i+1]-cuts[i]),b};
  }
  const add=(a,b,k=1)=>a.map((v,i)=>v+k*b[i]);
  const unit=a=>a.map(v=>v/Math.hypot(...a));
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
  // Three single strokes lead into sixteen traversals by a five-pen comb.
  // Read the same score backwards for the lift. The paper cannot rise
  // until the carriage has cleared the last area of relief.
  function carriage(b) {
    const single = b < 24 || b >= 328;
    const run = b < 24 ? 1 + b/8 : b < 88 ? (b-24)/4 : b <= 280 ? 16
      : b < 328 ? (328-b)/3 : b < 336 ? 4-(b-328)/4 : 2-.58*ease((b-336)/11);
    const stride = single ? 1 : 5;
    const pass = Math.floor(run), f = run-pass;
    const first = single ? pass : 4+5*pass;
    // Leave the pen up over the return at the ends. Integrating a short
    // ramp keeps line speed uniform and gives the slide a soft landing.
    const u = clamp(f/.84), edge = Math.min(u,1-u), v = edge/.13;
    const travel = (edge<.13 ? .13*v**3*(1-.5*v) : edge-.065)/.87;
    const stroke = u<.5 ? travel : 1-travel;
    const advance = ease((f-.84)/.16);
    const nib = ((first%2 ? 1-stroke : stroke)-.5)*3.34;
    const rail = -1+(first+stride*advance)/23;
    const rows = first+stride*stroke;
    const park = ease((b-87.36)/.64)*(1-ease((b-280)/.48));
    const fan = ease((b-22.72)/1.28)*(1-park)*(1-ease((b-328)/.64));
    const lifted = Math.max(Math.sin(Math.PI*advance),park,ease((b-347)/3));
    return {nib,rail,rows,fan,lifted};
  }

  // Limit how much of a transient can reach the entire sheet in a
  // single frame. The shared spectrum envelope still drives the relief.
  function sheetMotion(previous, bass, section, dt) {
    const target=clamp(bass*.56+(section==='drop'?.44:section==='build'?.24:0));
    return previous+(target-previous)*(1-Math.exp(-dt*2.35));
  }

  function camera(b,aspect=16/9){
    const hero=ease((b-32)/62)*(1-ease((b-302)/54));
    // Ease through the reading eye and give a full bar to the illusion.
    // Interpolate inverse focal length so the start of the telephoto
    // move cannot whip the ruling from one side of the frame to the other.
    const d=Math.abs(b-244);
    const hold=Math.max(0,d-2)*ease((d-2)/11)+2*ease((d-10)/20);
    const t=Math.sign(b-244)*hold;
    const orbit=ease((b-182)/32)*(1-ease((b-270)/32));
    const tilt=.605+.19*ease((b-74)/27)*(1-ease((b-142)/32))+.15*(1-hero)+.05*Math.sin(t*.035);
    const yaw=-.32+.12*Math.sin(t*.025)+orbit*.59*Math.sin(t*.036);
    const lens=1/(.02+.98*ease(Math.abs(t)/40));
    // Give the carriage its whole width on a tall screen. As the
    // sheet rises, return to the same optical centre for the tribar.
    const extra=Math.max(0,1.58/Math.max(.32,aspect)-1);
    const zoom=lens*(3.65-1.75*hero+.055*Math.sin((b-244)*.063))*(1+extra*(1-.76*hero));
    const back=[Math.sin(yaw)*Math.cos(tilt),-Math.cos(yaw)*Math.cos(tilt),Math.sin(tilt)];
    const right=unit(cross([0,0,1],back)),up=cross(back,right);
    const target=[.08*Math.sin(t*.033),-.53*(1-ease((b-20)/52))-.04+.21*ease((b-28)/34)*(1-ease((b-62)/36)), .06];
    target[2]+=.30*orbit;
    return {eye:add(target,back,zoom),right,up,back,zoom,tilt,lens,
      parallel:ease((lens-2)/30),focus:zoom+.225};
  }
  // Face-on chart embedded in the book. Hold registration through the
  // switch of render targets, then travel to the exact opening camera.
  function unroll(cam,aspect,p){
    const half=Math.min(1.13,1.56/aspect),pull=ease((p-.61)/.39);
    const start=[0,.49,0],aim=add(cam.eye,cam.back,-cam.zoom);
    const yaw=Math.atan2(cam.back[0],-cam.back[1])*pull;
    const tilt=Math.PI/2+(cam.tilt-Math.PI/2)*pull;
    cam.back=[Math.sin(yaw)*Math.cos(tilt),-Math.cos(yaw)*Math.cos(tilt),Math.sin(tilt)];
    cam.right=[Math.cos(yaw),Math.sin(yaw),0];cam.up=cross(cam.back,cam.right);
    // The astronomical engraving opens directly into the instrument.
    // The moon becomes its bearing, the orbits straighten into the rails,
    // and only then does the pen travel down the page for the first line.
    const lift=ease((p-.27)/.238),assembly=ease((p-.35)/.252);
    const unwind=ease((p-.286)/.302),catcher=ease((p-.491)/.095);
    const fit=Math.min(1,half*aspect/1.557,half/.85);
    const catcherAt=1.26*fit;
    const stop=catcherAt+(1.832-catcherAt)*ease((p-.555)/.183),span=stop*ease((p-.384)/.173)/1.832;
    const sweep=ease((p-.62)/.198),write=ease((p-.818)/.182);
    const rows=write;
    const rail=.49-1.49*sweep+ease((write-.94)/.06)/23;
    const nib=-1.67*ease((p-.60)/.218)+3.34*write;
    const follow=ease((p-.61)/.18)*(1-ease((p-.80)/.20));
    const focus=add(start,add(aim,start,-1),pull);
    focus[0]+=(nib*(.24+.56*ease((1.38-aspect)/1.04))-focus[0])*follow;
    focus[1]+=((rail+.186)-focus[1])*follow;
    const range=half*2.65*(1-pull)+cam.zoom*pull;
    cam.eye=add(focus,cam.back,range*(1-.18*follow));
    return {half,rail,nib,rows,lift,assembly,unwind,span,catcher,stop,fit};
  }
  // Lay a print on the bed with a border on all sides. Its final view is
  // exactly one texel grid of the next act, for any window aspect ratio.
  function printBed(cam,aspect,p){
    const half=Math.min(1.35,1.53/aspect),centre=.49;
    const sweep=ease(p/.57),approach=ease(p/.78);
    const rail=-1+1/23+3.68*sweep;
    // The head follows the centre of the engraving. The whole roller transfers
    // the plate, including the registration marks, just behind the head.
    const nib=.43*Math.sin(Math.PI*sweep*3)*Math.sin(Math.PI*sweep);
    const aim=add(cam.eye,cam.back,-cam.zoom);
    const yaw=Math.atan2(cam.back[0],-cam.back[1])*(1-approach);
    const tilt=cam.tilt+(Math.PI/2-cam.tilt)*approach;
    const back=[Math.sin(yaw)*Math.cos(tilt),-Math.cos(yaw)*Math.cos(tilt),Math.sin(tilt)];
    const right=[Math.cos(yaw),Math.sin(yaw),0],up=cross(back,right);
    const target=add(aim,add([0,centre,0],aim,-1),approach);
    const eye=add(target,back,cam.zoom+(2.65*half-cam.zoom)*approach);
    Object.assign(cam,{eye,right,up,back});
    // Intersect a screen ray with z=0. Divide by the third coordinate in
    // the shader so perspective and the moving rail agree between samples.
    const matrix=[right.map(x=>x*aspect/2.65),up.map(x=>x/2.65),back.map(x=>-x)].flatMap(ray=>[
      eye[2]*ray[0]-eye[0]*ray[2],eye[2]*ray[1]-eye[1]*ray[2],-ray[2],
    ]);
    return {matrix,half,centre,rail,nib};
  }
  const lock=camera(244);
  const axes=[75,-45,195].map(angle=>{
    const t=angle*Math.PI/180;
    return add(add(lock.back.map(v=>v/Math.sqrt(3)),lock.right,Math.sqrt(2/3)*Math.cos(t)),lock.up,Math.sqrt(2/3)*Math.sin(t));
  });
  const joints=[add(lock.eye,lock.back,-lock.zoom-.225)];
  for(const axis of axes)joints.push(add(joints.at(-1),axis,.64));
  function endpoint(j,end){return joints[j+end];}
  // Lay each bar down along the parallel reading direction. At full
  // height two of the joints are solid. The third only meets in projection.
  function onSheet(pt) {
    return add(pt,lock.back,-pt[2]/lock.back[2]);
  }
  const plan=joints.slice(0,3).map(onSheet);
  const contourLines=[2,1,0].map(i=>{
    const a=plan[i],b=plan[(i+1)%3];
    // Order the outward normals bottom, right, left.
    const n=unit([a[1]-b[1],b[0]-a[0]]);
    return [...n,-dot(n,a)];
  });
  const tribarLift=b=>ease((b-211)/14)*(1-ease((b-252)/12));
  const thickness=b=>.050*ease((b-208)/8)*(1-ease((b-260)/7));
  const fold=b=>ease((b-168)/40)*(1-ease((b-267)/13));
  // A tall viewport follows the centroid of the rising drawing. Project
  // both free ends independently as they pass on opposite sides of it.
  function framing(cam,aspect,b) {
    const shift=.24*(1-1/cam.lens)/.98;
    const follow=ease((1.15-aspect)/.64)*ease((b-169)/39)*(1-ease((b-267)/24));
    if(!follow)return shift;
    const lift=tribarLift(b);
    let centre=0;
    for(let i=0;i<4;i++){
      const v=add(add(plan[i%3],add(joints[i],plan[i%3],-1),lift),cam.eye,-1);
      const w=cam.parallel*cam.focus-(1-cam.parallel)*dot(v,cam.back);
      centre+=(i===0||i===3 ? .5 : 1)*2.65*cam.lens*dot(v,cam.right)/w;
    }
    return shift+follow*(centre/3-shift);
  }
  const heightGL=`
float bump(vec2 q,vec2 c,vec2 scale){vec2 d=(q-c)/scale;float r=dot(d,d);return c.x<0.?exp(-r*r):1./(1.+r);}
float height(vec2 q){return relief*(.42*bump(q,vec2(-.52,.04),vec2(.43,.48))
 -.35*bump(q,vec2(.48,-.26),vec2(.24,.32))-.16*bump(q,vec2(.48,-.26),vec2(.13))
 +shoulder*.19*bump(q,vec2(.63,.62),vec2(.26,.24)));}`;
  const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 point;
uniform vec3 eye,right,up,back,origin,axisA,axisB,axisC;
uniform float lens,aspect,relief,shoulder,kind,assembly,lift;
uniform vec3 lockBack,frameX,frameY,frameZ,pivot;
uniform float mitre,gauge,focus,parallel,shift;
out vec3 world,local,solid;
${heightGL}
void main(){
 local=point;
 if(kind>4.5 && kind<5.5 && dot(point.xy,point.xy)>.5){
   float a=atan(point.y,point.x);
   float tips=.228+.218*pow(abs(cos(a*8.)),12.)+.066*pow(abs(cos(a*16.)),4.);
   local.xy*=mix(tips/.177,1.,assembly);
 }
 world=kind<.5?vec3(point.xy,height(point.xy)):origin+axisA*local.x+axisB*local.y+axisC*local.z;
 if(kind>.5 && kind<1.5 && point.x>.5 && mitre>.5){
   // Seen along X+Y+Z, y-z = 2h is the exact lower edge of the
   // first bar. Cut the last bar on that sight plane. It closes the
   // elbow at the reading angle and shows real end grain either side.
   vec3 cut=frameZ-frameY;
   world-=axisA*((dot(cut,world-pivot)+2.*gauge)/dot(cut,axisA));
 }
 solid=world;
 if(kind>.5 && kind<1.5){
   vec2 base=world.xy-lockBack.xy*(world.z/lockBack.z);
   world=mix(vec3(base,.001+.0025*world.z),world,lift);
 }
 vec3 v=world-eye;
 // Come to parallel projection with the reading eye. A long lens
 // alone would still leave a hairline between the two mitred ends.
 float depth=-dot(v,back);
 float w=mix(depth,focus,parallel);
 float z=mix(depth*.99-.10*lens,(depth-focus)*.5,parallel);
 vec2 frame=2.65*lens*vec2(dot(v,right),dot(v,up))-vec2(shift,.19*(1.-1./lens)/.98)*w;
 gl_Position=vec4(frame.x/aspect,frame.y,z,w);
}`;
  const fragment=`#version 300 es
precision highp float;
in vec3 world,local,solid;
uniform vec3 pivot;
uniform float gauge,lens;
uniform vec3 frameX,frameY,frameZ,accent;
uniform float relief,kind,seed,rows,twist,density,rings,rail,nib,evening,wet,pencil,music,printing,imprint,mono,assembly,unwind,chartScale,scaleInk,lift;
uniform mat3 contours,castEnds;
uniform vec3 freeEnd;
float segment(vec2 q,vec2 a,vec2 b){
 vec2 v=b-a;
 return length(q-a-v*clamp(dot(q-a,v)/max(dot(v,v),.00001),0.,1.));
}
out vec4 color;
float noise(vec2 p){vec3 h=fract(vec3(p.xyx)*.1031);h+=dot(h,h.yzx+33.33);return fract((h.x+h.y)*h.z);}
vec2 turn(vec2 p,vec2 c,float gain){
 vec2 d=p-c;float a=gain*exp(-dot(d,d)*5.5);
 return c+mat2(cos(a),sin(a),-sin(a),cos(a))*d;
}
uniform sampler2D stock;
float fibre(vec2 p) { return textureLod(stock,p*(1./256.),0.).r; }
float footprint(float v) { return max(.0001,length(vec2(dFdx(v),dFdy(v)))); }
float stroke(float phase){
 // Filter across a line's normal. A diagonal must weigh the same as a
 // horizontal. Stop resolving individual strokes below three pixels.
 float w=footprint(phase);
 float halfWidth=.83*scaleInk;
 float d=abs(fract(phase+.5)-.5)/w;
 float line=1.-smoothstep(halfWidth-.59,halfWidth+.59,d);
 float average=min(.38,2.*halfWidth*w);
 return mix(line,average,smoothstep(.204,.35,w));
}
vec3 ink(float phase){
 float unresolved=smoothstep(.204,.35,footprint(phase));
 vec3 carbon=vec3(.043,.024,.016);
 return mix(mod(floor(phase+.5),3.)<1.?accent:carbon,(accent+2.*carbon)/3.,unresolved);
}
// The last illustration is already printed on this cotton sheet. Its
// planets ride their own elliptical paths to the ends of the two rails.
float rule(float d,float w,float px){return 1.-smoothstep(w,w+px,abs(d));}
vec3 planisphere(vec2 q,float px,float grain,vec3 paper) {
 vec2 d=(q-vec2(0.,rail))/chartScale;
 float r=length(d),a=atan(d.y,d.x+.00001),turn=a*.159154943;
 vec3 midnight=vec3(.039,.099,.156),blue=vec3(.106,.256,.313);
 vec3 leaf=mix(vec3(.512,.228,.057),vec3(.947,.674,.229),.49+.44*cos(a*3.+4.*r));
 vec3 parchment=paper*vec3(.989,.959,.919);
 float traces=1.-smoothstep(.03,.94,unwind);
 float border=max(abs(d.x)-1.506,abs(d.y)-.803);
 float rim=rule(abs(border)-.021,.0018,px);
 float corner=length(abs(d)-vec2(1.48,.776));
 rim=max(rim,rule(corner-.080,.002,px)*step(border,0.));
 vec3 col=mix(paper,parchment,.61*traces*(1.-smoothstep(-.17,.03,border)));
 col=mix(col,midnight,.57*rim*traces);
 float axis=min(abs(d.x),abs(d.y));
 float spokes=rule(sin(12.*a)*r*.083,.0003,px);
 float grid=rule(min(abs(fract(d.x*4.+.5)-.5),abs(fract(d.y*4.+.5)-.5))*.25,.00042,px);
 float plate=1.-smoothstep(-.019,-.017,border);
 col=mix(col,blue,traces*plate*(.17*grid+.17*spokes+.35*rule(axis,.001,px)));
 vec2 cell=d*10.,ip=floor(cell);
 float star=noise(ip+seed);
 vec2 p=fract(cell)-.5-.56*(vec2(noise(ip+.1),noise(ip+.3))-.5);
 float pin=rule(length(p),.007+.045*star,px*10.)*smoothstep(.52,.98,star);
 col=mix(col,midnight,traces*pin*plate);
 float arcs=max(rule(r-.676,.003,px),rule(r-.703,.002,px));
 arcs=max(arcs,rule(r-.572,.0012,px));
 float minor=abs(fract(turn*144.+.5)-.5);
 float major=abs(fract(turn*24.+.5)-.5);
 float compass=max(rule(major,.012,px*4.),rule(minor,.027,px*19.)*.65);
 float tick=compass*rule(r-.64,mix(.014,.028,step(major,.04)),px);
 float engraving=rule(r-.555,.005,px)+rule(r-.712,.003,px);
 col=mix(col,midnight,max(arcs,tick)*traces);
 col=mix(col,leaf,engraving*traces);
 float shade=rule(sin(a*32.+r*5.)*r*.031,.0005,px);
 float inner=1.-smoothstep(.55,.559,r);
 col=mix(col,blue,.48*shade*traces*inner);
 // The longitude lines straighten beside the same three moving planets.
 for(int i=0;i<3;i++){
   float h=float(i);
   float pull=smoothstep(h*.064,.86+.07*h,unwind);
   float b=(i==0?.402:i==1?-.465:.071)*(1.-pull),c=cos(b),s=sin(b);
   vec2 local=mat2(c,s,-s,c)*d;
   vec2 ellipse=mix(vec2(1.31-.092*h,.394+.104*h),vec2(1.26,.029),pull);
   float ring=length(local/ellipse);
   float dist=(ring-1.)*max(.1,ring)/max(length(local/(ellipse*ellipse)),.1);
   float t=i==0?1.13:i==1?3.694:4.19;
   t=mix(t,i==0?0.:i==1?3.141593:4.712389,pull);
   vec2 centre=ellipse*vec2(cos(t),sin(t));
   float z=length(local-centre);
   float planet=mix(.041+.014*h,.052,pull);
   vec3 path=i==1?accent:midnight;
   col=mix(col,path,rule(dist,.0017,px)*.98);
   col=mix(col,path,.42*rule(abs(dist)-.014,.0008,px));
   col=mix(col,leaf,rule(z-planet-.021,.002,px));
   float sphere=sqrt(max(0.,1.-pow(min(z/planet,1.),2.)));
   float sun=clamp(dot((local-centre)/planet,vec2(-.52,.62))+.58*sphere,0.,1.);
   col=mix(col,mix(path,parchment,sun*.89),1.-smoothstep(planet-px,planet+px,z));
 }
 float reticle=rule(length(vec2(abs(d.x)-1.21,d.y))-.082,.002,px);
 return mix(mix(col,leaf,traces*reticle),paper,smoothstep(.87,1.,unwind));
}
void main(){
 vec2 q=world.xy;
 float grain=fibre(q*1240.+seed)-.5;
 vec3 normal=normalize(cross(dFdx(world),dFdy(world)));
 float sun=dot(normal,normalize(vec3(-.57,.54,.67)));
 float warm=1.-smoothstep(-1.85,2.02,q.x-q.y*.49);
 float tooth=fibre(q*138.)-.5;
 float pulp=fibre(q*vec2(17.,41.))-.5;
 vec3 paper=vec3(.965,.889,.746)*(1.+.139*(sun-.639)+.062*min(0.,world.z)-.055*evening);
 paper+=.026*grain+.022*tooth+.018*pulp;
 paper*=mix(vec3(.936,.910,.91),vec3(1.047,1.046,1.034),warm);
 vec3 col=paper;
 if(kind<.5){
 vec2 uv=q;
 if(twist>0.)uv=turn(turn(turn(q,vec2(-.76,.18),twist),vec2(.04,-.10),-.93*twist),vec2(.80,.15),twist);
 // At full emboss the y derivative of the deflection remains above .45.
 vec2 funnel=(uv-vec2(.48,-.26))/vec2(.39,.55);
 float depression=exp(-dot(funnel,funnel));
 // Stretch the material coordinate inside the well to pack rows down its back wall.
 uv.y+=relief*(.24*depression+.19*atan(7.*(uv.y+.26))*depression);
 paper*=1.-.32*relief*depression*depression;
 col=paper;
 float platePixel=max(.0006,length(fwidth(q))*.52);
 if(imprint>0. && abs(q.x)<1.46 && abs(q.y-.49)<.78){
   // A relief impression in the fibres is all the chart leaves behind.
   // Paired lips catch the raking light on opposite sides of the die.
   vec2 d=q-vec2(0.,.49);
   float px=platePixel;
   float r=length(d),a=atan(d.y,d.x+.00001);
   float sun=.228+.218*pow(abs(cos(a*8.)),12.)+.066*pow(abs(cos(a*16.)),4.);
   float rim=min(abs(r-sun),min(abs(r-.676),min(abs(r-.703),abs(r-.195))));
   float globe=abs(length(d*vec2(.73,1.56))-1.);
   float lat=abs(length(d*vec2(1.09,1.56))-1.);
   float arc=min(min(globe,lat),rim);
   float stepDown=abs(arc-.006);
   float engraving=rule(arc,.0016,px);
   float ridge=rule(stepDown,.001,px);
   float web=rule(abs(fract(a*22.9183+.5)-.5),.016,px*28.)*rule(r-.64,.024,px);
   float wash=(1.-smoothstep(.17,.18,r))*(.5+.5*cos(a+.5));
   float die=(.21*engraving-.09*ridge+.13*web+.105*wash)*smoothstep(.48,1.,unwind);
   col-=vec3(.69,.85,.85)*imprint*die;
 }
 float row=(uv.y+1.)*23.;
 float index=floor(row+.5);
 // The grouped pens have the same x coordinate. The next group starts
 // on the side where its predecessor finished, even on the way back.
 float start=index<4.?index:4.+5.*floor((index-4.)/5.);
 float travel=clamp((uv.x+1.67)/3.34,0.,1.);
 if(mod(start,2.)>0.)travel=1.-travel;
 float written=step(start+travel*(index<4.?1.:5.),rows)*step(0.,index)*step(index,83.);
 float mark=written*step(abs(uv.x),1.67);
 float endDist=length(vec2(abs(uv.x)-1.67,(row-index)/23.));
 float bead=(1.-smoothstep(.0012,.0038,endDist))*written;
 col=mix(col,ink(row),max(bead,stroke(row)*mark));
 if(pencil>.5){
   float px=platePixel;
   col=planisphere(q,px/chartScale,grain,col);
 }
 if(rings>0.){
   // Fold this very family of ruled lines over the three seams of
   // the drawing. At zero lift, 33-row has the *same* ink parity
   // and spacing as row. No expanding boundary replaces the pattern.
   vec2 centre=vec2(.50434,.76259);
   vec2 r=turn(uv,centre,(.34+.31*music)*(1.-rings));
   vec3 sides=contours*vec3(r,1.);
   float m=max(sides.x,max(sides.y,sides.z));
   // Only the central ruling takes the exact sharp corners of the
   // bars. The surrounding turns stay rounded on the paper.
   float radius=smoothstep(.0,.17,abs(m));
   float d=m+radius*log(dot(exp((sides-m)*15.),vec3(1.)))/15.;
   float ring=mix(33.-row,d*23.,rings);
   float weight=mix(1.,smoothstep(.001,.006,footprint(ring)),smoothstep(.0,.16,rings));
   float line=stroke(ring)*weight;
   float gap=smoothstep(-.116,-.081,d+1.-rings);
   col=mix(paper,ink(ring),mark*line*gap);
   // Hatched penumbra cast by the rising bars and the third free end.
   vec2 a=castEnds[0].xy, b=castEnds[1].xy, c=castEnds[2].xy;
   float shadow=min(segment(q,a,b),min(segment(q,b,c),segment(q,c,freeEnd.xy)));
   float contact=exp(-max(0.,shadow-.035)*mix(60.,13.,lift))*lift;
   col=mix(col,vec3(.11,.055,.025),contact*(.045+.19*stroke((q.y+.22*q.x)*56.)));
 }
 if(density>0. && rings<.44){
   float second=(uv.y+.18*uv.x+.94)*(16.5+density*6.);
   float strength=min(1.,density*4.)*(1.-smoothstep(.0,.44,rings));
   col=mix(col,ink(second+1.),stroke(second)*strength);
 }
 float barShadow=exp(-abs(q.y-rail+.071)*21.)*smoothstep(.72,1.,unwind)
   *(1.-smoothstep(1.16*chartScale,1.81*chartScale,abs(q.x)));
 float casting=length(q-vec2(nib+.042*assembly,rail-.032*assembly));
 col*=1.-.29*assembly*(1.-smoothstep(.006,.102,casting-.15*(1.-assembly)));
 float boxShadow=length((q-vec2(nib+.042,rail-.086))*vec2(.76,.97));
 col*=1.-.24*barShadow-.28*assembly*(1.-smoothstep(.042,.147,boxShadow));
 float pool=1.-smoothstep(.002,.006,length(q-vec2(nib,rail)));
 col=mix(col,mix(vec3(.10,.06,.04),vec3(.91,.70,.49),wet),pool);
 // The sheet has a torn lip, a narrow raw edge and a shadow on the
 // walnut. Keep the worktop grain fixed to the bed through the orbit.
 float along=abs(q.x)-1.77,across=abs(q.y-.80)-1.83;
 float fray=fibre(q*53.)-.5;
 float edge=max(along,across)+.009*fray+.005*grain;
 float aa=clamp(max(length(dFdx(q)),length(dFdy(q))),.0005,.08);
 float w=edge+.029;
 float deckle=1.-smoothstep(.001,.009+aa,abs(w)+fray*.008);
 col=mix(col,paper*.79,deckle*.21);
 if(edge>-.04){
   vec2 cut=vec2(q.x*.64,q.y*3.65);
   float heart=fibre(cut+.5);
   float arc=q.y+.077*sin(q.x*.81+q.y*2.7)+.043*heart;
   float ring=arc*58.+1.8*heart+.62*sin(cut.y*2.);
   float curl=sin(ring)*.55+.45*sin(ring*1.72);
   float hair=fibre(vec2(q.x*4.,arc*143.))-.5;
   float wide=fibre(vec2(q.x*.87,arc*24.))-.5;
   float vein=1.-smoothstep(.16,.33,abs(fract(arc*6.4+hair*.22)-.5));
   float silk=1.-smoothstep(.005,.037,aa);
   vec3 wood=vec3(.42,.238,.137)+vec3(.115,.076,.044)*(.54*heart+wide*1.4+(hair*.55+vein*.22+curl*.23)*silk);
   float light=1.-smoothstep(-2.01,2.4,q.x*.76-q.y*.41);
   wood*=.66+.52*light;
   wood+=vec3(.16,.092,.03)*exp(-abs(.74*q.x-q.y-.79)*1.51);
   float gutter=abs(q.x)-1.77;
   vec3 steel=vec3(.072,.075,.075)+.02*grain;
   float groove=1.-smoothstep(.024,.024+aa,abs(gutter-.064));
   float stop=1.-smoothstep(.001,.007,abs(q.y-.80)-1.93);
   wood=mix(wood,steel,groove*stop);
   wood+=vec3(.58,.39,.19)*rule(abs(gutter-.064)-.026,.002,aa)*stop;
   float guide=abs(fract(q.y*23.)-.5);
   wood+=vec3(.54,.39,.19)*rule(guide,.03,aa*19.)*rule(gutter-.121,.012,aa)*stop*silk;
   float gap=max(abs(q.x-.021)-1.77,abs(q.y-.772)-1.83);
   wood*=1.-.40*exp(-max(gap,0.)*24.);
   float cutFace=(1.-smoothstep(.002,.012+aa,edge))*(1.-smoothstep(.012,.036,aa));
   wood=mix(wood,vec3(.62,.463,.288)+grain*.08,cutFace);
   col=mix(col,wood,smoothstep(-aa*.57,aa*.57,edge));
 }
 }else if(kind<1.5){
 // Where two bars meet, outline the union of their exposed faces.
 vec3 point=solid-pivot;
 vec3 coord=vec3(dot(point,frameX),dot(point,frameY),dot(point,frameZ));
 vec3 facing=abs(normalize(cross(dFdx(coord),dFdy(coord))));
 float h=gauge,L=.64,edge,phase;
 if(max(facing.x,max(facing.y,facing.z))<.93){
   edge=coord.x<L*.5 ? max(abs(coord.y),abs(coord.z))-h
                     : max(abs(coord.x-L),abs(coord.y-L))-h;
   phase=coord.x+coord.y+coord.z;
   paper*=.72;
 }else if(facing.x>.8){
   edge=min(max((coord.x>L?-h:h)-coord.y,abs(coord.z)-h),
            max(abs(coord.y-L)-h,-h-coord.z));
   edge=max(edge,coord.y-L-h);
   phase=coord.y-coord.z;
 }else if(facing.y>.8){
   edge=coord.y<L*.5 ? max(coord.x-(coord.y>0.?L-h:L+h),abs(coord.z)-h)
                     : max((coord.y<L?h:-h)-coord.z,abs(coord.x-L)-h);
   if(coord.y<L*.5){
     // The last leg continues the first face through the mitre.
     float elbow=max(abs(coord.x)-h,coord.z-h);
     edge=mix(edge,min(edge,elbow),smoothstep(5.,33.,lens));
     edge=max(edge,-h-coord.x);
   }
   phase=coord.z-coord.x;
 }else{
   edge=min(max(coord.x-L-h,abs(coord.y)-h),
            max(abs(coord.x-L)-h,coord.y-(coord.z>0.?L-h:L+h)));
   edge=max(edge,-h-min(coord.x,coord.y));
   phase=coord.x-coord.y;
 }
 phase*=92.*scaleInk;
 float border=-edge/footprint(edge);
 col=mix(paper,ink(phase),stroke(phase));
 col=mix(vec3(.09,.052,.03),col,smoothstep(.48,1.65,border/scaleInk));
 }else if(kind>4.5){
 // A solid fluted sunburst, enamelled on its upper face. Its sixteen
 // points retract against the rim as the centre becomes the pen bearing.
 vec2 q=local.xy;
 float r=length(q),a=atan(q.y,q.x+.000001);
 float px=clamp(fwidth(r),.001,.25);
 float sun=.5+.5*cos(a*2.5+.32+8.*assembly);
 vec3 metal=mix(vec3(.54,.214,.027),vec3(1.,.817,.391),sun);
 float bevel=1.-smoothstep(.001,.036+px,abs(r-.952));
 vec3 night=vec3(.032,.086,.138);
 col=metal*(.77+.22*step(0.,sin(a*16.))+.07*grain);
 col+=vec3(.34,.26,.07)*bevel;
 if(local.z>.995){
   float ray=abs(fract(a*7.63944)-.5);
   col=mix(col,night,.66*rule(ray,.018,px*4.)*step(1.,r));
   float rim=max(rule(r-.89,.015,px),rule(r-1.045,.012,px));
   col=mix(col,night,rim);
   float cusp=length(q-vec2(.177,.19));
   float moon=(1.-smoothstep(.675-px,.675+px,r))*smoothstep(.6-px,.6+px,cusp);
   vec3 enamel=night*(.98+.41*q.y)+.08*exp(-abs(q.y-.49-q.x*.28)*6.);
   col=mix(col,mix(enamel,metal,moon),1.-smoothstep(.792-px,.792+px,r));
   col+=vec3(.98,.81,.54)*rule(r-.75,.008,px)*.48;
   col+=vec3(.66,.38,.117)*exp(-length(q-vec2(.3,.26))*14.);
   if(kind>5.5) {
     vec3 metal=vec3(.82,.43,.115)*(.80+.23*sin(a*2.7+.6));
     col=mix(metal,night,rule(r-.63,.15,px)*.86);
     col=mix(col,night,.79*rule(q.x*.81+q.y*.59,.073,px)*(1.-smoothstep(.39,.5,r)));
   }
 }else col*=.55+.28*abs(normal.x+.58*normal.y);
 }else{
 float face=abs(dot(normal,normalize(vec3(-.5,-.4,.8))));
 float band=abs(local.z)>.999?local.y:local.z;
 float sheen=exp(-abs(band-.53)*6.)+.36*exp(-abs(band+.82)*13.);
 float bevel=smoothstep(.845,.98,abs(band));
 float score=sin(world.x*640.+world.z*76.)*.022+.067*grain;
 vec3 metal=kind<2.5?vec3(.76,.441,.149):kind<3.5?vec3(.049,.086,.117):vec3(.65,.67,.65);
 col=metal*(.69+.38*face+score-.20*bevel);
 col+=vec3(1.,.89,.72)*((kind>2.5&&kind<3.5?.083:.43)*sheen+.09*bevel);
 if(kind>2.5 && kind<3.5 && abs(local.z)>.999){
   vec2 p=local.xy;
   float stud=length(p*vec2(1.,.78));
   float pin=min(length(abs(p)-vec2(.77,.68)),abs(stud-.47));
   col=mix(col,vec3(.83,.58,.29),1.-smoothstep(.04,.095,pin));
   col=mix(col,accent+.15*(p.y+.8),1.-smoothstep(.22,.31,stud));
 }
 }
 // Coverage carries the real gantry into the composite in front of the ink.
 color=vec4(mix(col,vec3(dot(col,vec3(.27,.64,.09))),mono),kind>.5?1.-printing:1.);
}`;
  function create(ctx){
    const drawLyrics=globalThis.EpochVizParadoxLyrics?.create(ctx,8)||(()=>{});
    const G=ctx.gl,gl=G.gl,seed=ctx.rand();
    let surface,present,sampler,stock,movement=0;
    let W=2,H=2,beat=0,tail=0,posed=null,s=cue(0,360),program,vao,indices,sealCount,flatOffset,depth,dw,dh;
    const uniforms={};
    const scalar=(k,v)=>gl.uniform1f(uniforms[k],v);
    const vector=(k,v)=>gl.uniform3fv(uniforms[k],v);
    const review=new URLSearchParams(location.search).has('shots') && location.hash.includes('t=');
    const reviewLength=Number(new URLSearchParams(location.hash.slice(1)).get('acts'))||(ctx.mode==='home'?128:72);
    function warmup(){
      program ||= G.createProgram(vertex,fragment);
      return true;
    }
    function init(){
      warmup();
      for(const k of 'eye right up back origin axisA axisB axisC lens aspect relief shoulder kind frameX frameY frameZ accent seed rows twist density rings rail nib evening wet pencil music printing imprint mono assembly unwind chartScale scaleInk stock lift pivot gauge contours castEnds freeEnd mitre lockBack focus parallel shift'.split(' '))uniforms[k]=gl.getUniformLocation(program,k);
      // A tiny repeatable paper grain. Sampling a filtered texel keeps
      // the fibres anchored to the sheet without rehashing four corners
      // at every octave of cotton, walnut grain and torn edge.
      const grain=new Uint8Array(256*256);
      let state=0x6bbe91c7;
      for(let j=0;j<grain.length;j++){
        state^=state<<13;state^=state>>>17;state^=state<<5;
        grain[j]=state>>>24;
      }
      stock=G.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,stock);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,256,256,0,gl.RED,gl.UNSIGNED_BYTE,grain);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
      vao=G.createVertexArray();gl.bindVertexArray(vao);
      const n=({mini:64,tile:40,home:80})[ctx.quality]||192,points=[],faces=[];
      for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){
        // Outer cells carry the desk out to the horizon; concentrate tessellation on the print.
        const u=x===0?-20:x===n?20:(x/n-.5)*3.9;
        const v=y===0?-18:y===n?28:(y/n-.5)*4.2+.67;
        points.push(u,v,0);
        const a=y*(n+1)+x,b=a+n+1;
        if(x<n && y<n)faces.push(a,a+1,b,b,a+1,b+1);
      }
      indices=faces.length;const start=points.length/3;
      for(let i=0;i<8;i++)points.push(i&1?1:-1,i&2?1:-1,i&4?1:-1);
      for(const [a,b,c,d] of [[0,1,2,3],[4,5,6,7],[0,2,4,6],[1,3,5,7],[0,1,4,5],[2,3,6,7]])faces.push(...[a,b,c,c,b,d].map(i=>start+i));
      // Separate top and side triangles keep the face normal of the
      // physical medallion and the narrow edge crisp at a grazing angle.
      const centre=points.length/3, sides=256;
      points.push(0,0,1,0,0,-1);
      const base=points.length/3;
      for(let j=0;j<sides;j++){
        const a=2*Math.PI*j/sides,x=Math.cos(a),y=Math.sin(a);
        points.push(x,y,1,x,y,-1);
        const first=base+j*2,next=base+((j+1)%sides)*2;
        faces.push(centre,first,next,centre+1,next+1,first+1,first,first+1,next,next,next+1,first+1);
      }
      sealCount=sides*12;
      // The unembossed sheet is a single plane. Use the same four
      // corners and interpolated world coordinates without the grid.
      const last=n*(n+1);
      flatOffset=faces.length*Uint16Array.BYTES_PER_ELEMENT;
      faces.push(0,n,last,last,n,last+n);
      gl.bindBuffer(gl.ARRAY_BUFFER,G.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,G.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(faces),gl.STATIC_DRAW);
      present=G.createFullscreenProgram(`#version 300 es
precision highp float;in vec2 v_uv;uniform sampler2D sheet;out vec4 color;
void main(){color=texture(sheet,v_uv);}`);
      sampler=gl.getUniformLocation(present,'sheet');
      depth=G.createRenderbuffer();surface=G.createTarget(2,2,{type:"byte"});
    }
    function bearing(kind,x,y,z,radius,thickness) {
      scalar('kind',kind);vector('origin',[x,y,z]);
      vector('axisA',[radius,0,0]);vector('axisB',[0,radius,0]);vector('axisC',[0,0,thickness]);
      gl.drawElements(gl.TRIANGLES,sealCount,gl.UNSIGNED_SHORT,(indices+36)*2);
    }
    function box(kind,a,b,width,height,sectionSide){
      const axis=add(b,a,-1),side=sectionSide||unit(cross(axis,[0,0,1])),top=unit(cross(side,axis));
      scalar('kind',kind);vector('origin',add(a,axis,.5));vector('axisA',axis.map(x=>x*.5));
      vector('axisB',side.map(x=>x*width));vector('axisC',top.map(x=>x*height));
      gl.drawElements(gl.TRIANGLES,36,gl.UNSIGNED_SHORT,indices*2);
    }
    return {
      resize(w,h){W=w;H=h;},pose(v){posed=v;},trace(){return [];},
      isMorphing(){return false;},isReadyForExit(){return true;},
      prepareHandoff(k,r){if(r==='in'){beat=tail=movement=0;s=cue(0,360);posed=null;}},
      warmup,
      get stats(){return {chapter:chapters[s.i],beat};},
      frame(audio,t,dt,opts={}){
        if(!surface)init();
        const duration=opts.durationBeats||(review?reviewLength:ctx.mode==='home'?480:360);
        // Drift while waiting for the bar. The final sweep then takes the
        // camera to the exact normal of the bed.
        const advance=dt*(audio.bpm||120)/60;
        if(!posed && !opts.handoff){
          beat+=advance;
          tail=Math.max(0,beat-duration)*360/duration;
        }else if(!posed && opts.handoff?.role==='out')tail+=advance;
        s=cue(beat,duration);
        if(posed){const i=Math.max(0,chapters.indexOf(posed.a)),p=clamp(posed.p??.5);s={i,p,b:cuts[i]+p*(cuts[i+1]-cuts[i])};}
        if(opts.handoff)s=cue(opts.handoff.role==='in'?0:360,360);
        const {i,b}=s,w=opts.outW||W,h=opts.outH||H,cam=camera(b+(posed?0:tail),w/h);
        const plate=opts.handoff?.role==='out'?printBed(cam,w/h,opts.handoff.p):null;
        const sheet=opts.handoff?.role==='in'?unroll(cam,w/h,opts.handoff.p):null;
        const budget=({tile:115200,mini:360000,home:920000})[ctx.quality]||w*h;
        const scale=Math.min(1,Math.sqrt(budget/(w*h))),iw=Math.round(w*scale),ih=Math.round(h*scale);
        surface.resize(iw,ih);surface.bind();
        if(dw!==iw||dh!==ih){
          gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
          gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,iw,ih);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
          dw=iw;dh=ih;
        }
        gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL);
        gl.clearColor(.55,.38,.24,1);gl.clearDepth(1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        gl.useProgram(program);gl.bindVertexArray(vao);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,stock);
        gl.uniform1i(uniforms.stock,0);
        for(const k of ['eye','right','up','back'])vector(k,cam[k]);
        const response=ctx.response;
        const bass=response?.bass??audio.bass??0;
        movement=sheetMotion(movement,bass,audio.section,posed?9:dt);
        const energy=movement;
        const active=ease((b-84)/24)*(1-ease((b-188)/20));
        const swirl=ease((b-144)/23)*(1-ease((b-185)/23));
        const press=carriage(b);
        const {nib,rail}=sheet||plate||press;
        const rows=sheet?.rows??press.rows;
        const fan=sheet||plate?0:press.fan;
        const raised=sheet?0:plate?1:press.lifted;
        const wet=(1-raised)*clamp((response?.treble||0)*.56+(response?.hit||0)*.34+(audio.hat?.hit ? .35 : 0));
        const params={lens:cam.lens,focus:cam.focus,parallel:cam.parallel,shift:framing(cam,w/h,b),aspect:w/h,kind:0,seed,relief:active*(.78+.48*energy),shoulder:ease((b-105)/18),rows,
          twist:swirl*(.53+.84*energy),density:swirl*(.52+.48*energy),rings:fold(b),lift:tribarLift(b),
          rail,nib,printing:plate?1:0,music:energy,mono:ctx.palette?.id==='mono'?1:0,evening:ease((b-310)/50),wet,
          scaleInk:Math.min(1.51,Math.max(.66,ih/1040)),chartScale:sheet?1+(sheet.fit-1)*(1-ease((opts.handoff.p-.594)/.19)):1,assembly:sheet?.assembly??1,
          unwind:sheet?.unwind??1,pencil:sheet&&sheet.unwind<1?1:0,imprint:1-ease((b-36)/42)};
        for(const [k,v] of Object.entries(params))scalar(k,v);
        vector('accent',ctx.palette?.id==='mono'?[.34,.31,.29]:[.67,.17,.074]);
        if(params.rings>0){
          const projected=joints.map((v,j)=>add(plan[j%3],add([v[0]+v[2]*.32,v[1]-.23*v[2],0],plan[j%3],-1),params.lift));
          gl.uniformMatrix3fv(uniforms.contours,false,[0,1,2].flatMap(i=>contourLines.map(n=>n[i])));
          gl.uniformMatrix3fv(uniforms.castEnds,false,projected.slice(0,3).flat());
          vector('freeEnd',projected[3]);
        }
        if(params.relief>0) gl.drawElements(gl.TRIANGLES,indices,gl.UNSIGNED_SHORT,0);
        else gl.drawElements(gl.TRIANGLES,6,gl.UNSIGNED_SHORT,flatOffset);
        if(i===4){
          const half=thickness(b);
          if(half>.0001){
            vector('pivot',joints[0]);scalar('gauge',half);
            vector('frameX',axes[0]);vector('frameY',axes[1]);vector('frameZ',axes[2]);
            vector('lockBack',lock.back);
            for(let j=0;j<3;j++){
              scalar('mitre',j-1);
              box(1,add(joints[j],axes[j],-half),add(joints[j+1],axes[j],half),half,half,axes[(j+1)%3]);
            }
          }
        }
        {
          const build=sheet?.assembly??1,span=sheet?.span??1,lift=sheet?.lift??1;
          const radius=.177*(sheet?.fit??1)*(1-build)+.056*build,z=.002+.19*lift,thickness=.001+.012*lift;
          bearing(5,nib,rail,z,radius,thickness);
          if(span>.001){
            const width=1.832*span;
            box(2,[-width,rail+.026*span,.093*span],[width,rail+.026*span,.093*span],.021*span,.025*span);
            box(4,[-width,rail-.024*span,.098*span],[width,rail-.024*span,.098*span],.013*span,.018*span);
            const stop=sheet?.stop??1.832,size=sheet?.catcher??1;
            if(size>.001)for(const side of [-1,1]){
              const x=side*stop;
              box(2,[x-.059*size,rail,.063*size],[x+.059*size,rail,.063*size],.084*size,.062*size);
              bearing(6,x,rail,.137*size,.052*size,.012*size);
            }
          }
          if(build>.001){
            const r=.086*build,z=.13*lift;
            box(3,[nib-r,rail,z],[nib+r,rail,z],.067*build,.049*build);
            box(2,[nib-.024*build,rail-.055*build,z-.016*build],[nib+.024*build,rail-.055*build,z-.016*build],.031*build,.039*build);
            const tip=z*(1.-build)+(.003+.039*raised)*build;
            box(4,[nib,rail-.077*build,z-.014*build],[nib+.001*build,rail,tip],.007*build,.004*build);
            if(fan>.001){
              const spine=4*fan/23;
              box(2,[nib,rail,.064],[nib,rail+spine,.064],.023*fan,.011*fan);
              for(let j=1;j<=4;j++){
                const y=rail+j*fan/23;
                box(4,[nib,y,.064],[nib+.001*fan,y,.064+fan*(tip-.064)],.008*fan,.005*fan);
              }
            }
          }
        }
        gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
        gl.bindVertexArray(null);gl.disable(gl.DEPTH_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);gl.viewport(0,0,w,h);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(present);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,surface.texture);
        gl.uniform1i(sampler,0);G.drawFullscreen();
        if(!opts.journeyLyrics)drawLyrics(audio,t,w,h);
        return plate;
      },drawLyrics,dispose(){surface?.dispose();}
    };
  }
  if(typeof module!=='undefined')module.exports={cue,cuts,chapters,camera,unroll,printBed,carriage,sheetMotion,endpoint,onSheet,framing,contourLines,tribarLift,thickness,fold,vertex,fragment};
  if(typeof EpochViz!=='undefined')EpochViz._paradoxActs.act8={create};
})();
