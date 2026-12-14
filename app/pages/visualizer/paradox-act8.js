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
  function camera(b){
    const hero=ease((b-16)/65)*(1-ease((b-302)/54));
    const orbit=ease((b-188)/24)*(1-ease((b-277)/28));
    const tilt=.605+.19*ease((b-74)/27)*(1-ease((b-142)/32))+.15*(1-hero)+.05*Math.sin((b-244)*.035);
    const yaw=-.32+.12*Math.sin((b-244)*.025)+orbit*.59*Math.sin((b-244)*.036);
    const lens=1+9*(1-ease(Math.abs(b-244)/26));
    const zoom=lens*(3.65-1.75*hero+.045*Math.sin((b-244)*.044));
    const back=[Math.sin(yaw)*Math.cos(tilt),-Math.cos(yaw)*Math.cos(tilt),Math.sin(tilt)];
    const right=unit(cross([0,0,1],back)),up=cross(back,right);
    const target=[.08*Math.sin((b-244)*.033),-.53*(1-ease((b-24)/80))-.04, .06];
    target[2]+=.30*orbit;
    return {eye:add(target,back,zoom),right,up,back,zoom,tilt,lens};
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
    const sweep=ease((p-.35)/.48),write=ease((p-.83)/.17);
    const rows=write;
    const rail=2.57-3.57*sweep+ease((write-.94)/.06)/23;
    const nib=-1.67*ease((p-.58)/.25)+3.34*write;
    const follow=ease((p-.61)/.175)*(1-ease((p-.79)/.21));
    const focus=add(start,add(aim,start,-1),pull);
    focus[0]+=(nib*.77-focus[0])*follow;
    focus[1]+=((rail+.135)-focus[1])*follow;
    const range=half*2.65*(1-pull)+cam.zoom*pull;
    cam.eye=add(focus,cam.back,range*(1-.39*follow));
    return {half,rail,nib,rows};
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
  const joints=[add(lock.eye,lock.back,-lock.zoom-.48)];
  for(const axis of axes)joints.push(add(joints.at(-1),axis,.64));
  function endpoint(j,end){return joints[j+end];}
  const heightGL=`
float bump(vec2 q,vec2 c,vec2 scale){vec2 d=(q-c)/scale;float r=dot(d,d);return c.x<0.?exp(-r*r):1./(1.+r);}
float height(vec2 q){return relief*(.42*bump(q,vec2(-.52,.04),vec2(.43,.48))
 -.35*bump(q,vec2(.48,-.26),vec2(.24,.32))-.16*bump(q,vec2(.48,-.26),vec2(.13))
 +shoulder*.19*bump(q,vec2(.63,.62),vec2(.26,.24)));}`;
  const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 point;
uniform vec3 eye,right,up,back,origin,axisA,axisB,axisC;
uniform float lens,aspect,relief,shoulder,kind;
out vec3 world,local;
${heightGL}
void main(){
 local=point;
 world=kind<.5?vec3(point.xy,height(point.xy)):origin+axisA*point.x+axisB*point.y+axisC*point.z;
 vec3 v=world-eye;
 float w=-dot(v,back);
 gl_Position=vec4((2.65*lens*dot(v,right)-.24*(lens-1.)/9.*w)/aspect,2.65*lens*dot(v,up)-.19*(lens-1.)/9.*w,w*.99-.10,w);
}`;
  const fragment=`#version 300 es
precision highp float;
in vec3 world,local;
uniform vec3 frameX,frameY,frameZ,accent,cutA,cutB,lockEye,lockRight,lockUp,lockBack;
uniform float relief,kind,seed,rows,twist,density,rings,rail,nib,evening,wet,pencil,music,printing,imprint,mono;
out vec4 color;
float noise(vec2 p){vec3 h=fract(vec3(p.xyx)*.1031);h+=dot(h,h.yzx+33.33);return fract((h.x+h.y)*h.z);}
vec2 turn(vec2 p,vec2 c,float gain){
 vec2 d=p-c;float a=gain*exp(-dot(d,d)*5.5);
 return c+mat2(cos(a),sin(a),-sin(a),cos(a))*d;
}
float stroke(float phase){
 float w=max(.0001,fwidth(phase)),d=abs(fract(phase+.5)-.5);
 return mix(1.-smoothstep(.45*w,1.4*w,d),.28,smoothstep(.22,.37,w));
}
vec3 ink(float phase){float unresolved=smoothstep(.22,.37,fwidth(phase));return mix(mod(floor(phase+.5),3.)<1.?accent:vec3(.055,.032,.022),(accent+2.*vec3(.055,.032,.022))/3.,unresolved);}
// Copperplate astronomical chart on the loose tracing sheet. The sheet
// curls around the carriage as it is lifted from the cotton underneath.
float rule(float d,float w,float px){return 1.-smoothstep(w,w+px,abs(d));}
vec3 planisphere(vec2 q,float px,float grain) {
 vec2 d=q-vec2(0.,.49);
 float r=length(d),a=atan(d.y,d.x+.00001);
 float turn=a* .159154943;
 vec3 midnight=vec3(.039,.098,.172),blue=vec3(.091,.204,.295);
 vec3 leaf=mix(vec3(.74,.414,.118),vec3(1.,.839,.432),.53+.47*sin(a*2.7+r*5.));
 vec3 parchment=vec3(.932,.838,.649);
 vec3 col=mix(blue,midnight,smoothstep(.04,1.6,r))+.034*grain;
 float axis=min(abs(d.x),abs(d.y));
 float spokes=rule(sin(12.*a)*r*.083,.0003,px);
 float grid=rule(min(abs(fract(d.x*4.+.5)-.5),abs(fract(d.y*4.+.5)-.5))*.25,.00042,px);
 col=mix(col,parchment,.11*grid+.17*spokes+.15*rule(axis,.001,px));
 vec2 cell=d*12.,ip=floor(cell);
 float star=noise(ip+seed);
 vec2 p=fract(cell)-.5-.56*(vec2(noise(ip+.1),noise(ip+.3))-.5);
 float pin=rule(length(p),.005+.042*star,px*12.)*smoothstep(.66,.93,star);
 col=mix(col,parchment,pin);
 float arcs=max(rule(r-.676,.003,px),rule(r-.703,.001,px));
 arcs=max(arcs,rule(r-.572,.0012,px));
 float minor=abs(fract(turn*144.+.5)-.5);
 float major=abs(fract(turn*24.+.5)-.5);
 float compass=max(rule(major,.012,px*4.),rule(minor,.027,px*19.)*.65);
 float tick=compass*rule(r-.64,mix(.009,.028,step(major,.04)),px);
 col=mix(col,leaf,max(arcs,tick));
 float sun=.228+.218*pow(abs(cos(a*8.)),12.)+.066*pow(abs(cos(a*16.)),4.);
 if(r<sun)col=mix(vec3(.84,.392,.078),leaf,.22+.78*step(0.,sin(a*16.)));
 col=mix(col,parchment,rule(r-.194,.002,px));
 if(r<.174)col=mix(midnight,leaf,1.-smoothstep(.13,.135,length(d+vec2(.064,-.015))));
 float orbit=0.;
 for(int i=0;i<3;i++){
   float b=.43+1.02*float(i),c=cos(b),s=sin(b);
   vec2 local=mat2(c,s,-s,c)*d;
   vec2 ellipse=vec2(1.35-.155*float(i),.441+.046*float(i));
   float ring=length(local/ellipse);
   orbit=max(orbit,rule(ring-1.,.0016,px*1.6));
   float t=i==0?.62:i==1?3.58:2.43;
   vec2 centre=ellipse*vec2(cos(t),sin(t));
   float z=length(local-centre);
   float planet=.030+.019*float(i);
   col=mix(col,leaf,rule(z-planet-.021,.002,px));
   if(z<planet)col=mix(vec3(.803,.269,.121),parchment,smoothstep(-.4,.74,(local.y-centre.y)/planet));
 }
 float reticle=rule(length(vec2(abs(d.x)-1.21,d.y))-.082,.002,px);
 return mix(col,leaf,max(reticle,.91*orbit))+.018*grain;
}
void main(){
 vec2 q=world.xy;
 float grain=noise(floor(q*1950.)+seed)-.5;
 vec3 normal=normalize(cross(dFdx(world),dFdy(world)));
 vec3 paper=vec3(.965,.889,.746)*(1.+.113*(dot(normal,normalize(vec3(-.6,.48,.65)))-.65)+.08*min(0.,world.z)-.055*evening);
 paper+=.026*grain+.008*(noise(floor(q*vec2(180.,850.)))-.5);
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
 if(imprint>0.){
   // A relief impression in the fibres is all the chart leaves behind.
   // Paired lips catch the raking light on opposite sides of the die.
   vec2 d=q-vec2(0.,.49);
   float px=max(.0006,length(fwidth(q))*.52);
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
   float die=.21*engraving-.09*ridge+.13*web+.105*wash;
   col-=vec3(.69,.85,.85)*imprint*die;
 }
 float row=(uv.y+1.00)*23.;
 float index=floor(row+.5);
 float travel=clamp((uv.x+1.67)/3.34,0.,1.);if(mod(index,2.)>0.)travel=1.-travel;
 float mark=step(0.,index)*step(index+travel,rows)*step(abs(uv.x),1.67);
 float endDist=length(vec2(abs(uv.x)-1.67,(row-index)/23.));
 float bead=(1.-smoothstep(.0012,.0038,endDist))*step(index+travel,rows)*step(0.,index);
 col=mix(col,ink(row),max(bead,stroke(row)*mark));
 if(pencil>.5){
   float px=max(.0007,length(fwidth(q))*.57);
   float lift=rail-q.y;
   if(lift>0.){
     float bend=exp(-lift*25.);
     vec3 vellum=planisphere(q+vec2(0.,.037*bend),px,grain);
     col=vellum*(.96-.19*bend)+.15*vec3(.99,.74,.36)*exp(-abs(lift-.073)*52.);
   }
 }
 if(density>0.){
 float second=(uv.y+.18*uv.x+.94)*(16.5+density*6.);
 col=mix(col,ink(second+1.),stroke(second)*min(1.,density*4.));
 }
 if(rings>0.){
 vec2 r=turn(q-vec2(.20,.24),vec2(0.,.04),.62+.54*music);
 vec3 sides=vec3(-r.y-.13,.86*r.x+.49*r.y-.16,-.91*r.x+.41*r.y-.18);
 float m=max(sides.x,max(sides.y,sides.z));
 float distance=m+log(dot(exp((sides-m)*13.),vec3(1.)))/13.;
 float ring=distance*30.5;
 if(distance<rings)col=mix(paper,ink(ring),stroke(ring)*smoothstep(-.005,.003,distance));
 }
 col*=1.-.16*smoothstep(0.,.6,rings)*exp(-dot((q-vec2(.23,.18))/vec2(.35,.16),(q-vec2(.23,.18))/vec2(.35,.16)))*(.65+.35*stroke(q.y*32.));
 float barShadow=exp(-abs(q.y-rail+.071)*21.);
 float boxShadow=length((q-vec2(nib+.042,rail-.086))*vec2(.76,.97));
 col*=1.-.24*barShadow-.28*(1.-smoothstep(.042,.147,boxShadow));
 float pool=1.-smoothstep(.002,.006,length(q-vec2(nib,rail)));
 col=mix(col,mix(vec3(.10,.06,.04),vec3(.91,.70,.49),wet),pool);
 float edge=max(abs(q.x)-1.77,abs(q.y-.80)-1.83)+.002*grain;
 float grainLine=sin(q.y*201.+3.*sin(q.x*2.+q.y*18.));
 float grainRing=sin(14.*q.y+1.07*grainLine+.25*sin(q.x*1.03));
 vec3 wood=vec3(.278,.153,.104)+vec3(.12,.083,.05)*(.53+.33*grainRing+.14*grainLine)+.04*grain;
 float gutter=abs(q.x)-1.77;
 vec3 steel=vec3(.077,.090,.096)+.019*grain;
 float groove=1.-smoothstep(.023,.026,abs(gutter-.064));
 float stop=1.-smoothstep(.001,.007,abs(q.y-.80)-1.93);
 wood=mix(wood,steel,groove*stop);
 wood+=vec3(.58,.39,.19)*rule(abs(gutter-.064)-.026,.002,.003)*stop;
 float guide=abs(fract(q.y*23.)-.5);
 wood+=vec3(.54,.39,.19)*rule(guide,.025,.048)*rule(gutter-.121,.012,.003)*stop;
 col=mix(col,wood*(1.-.37*exp(-max(edge,0.)*38.)),smoothstep(-.001,.001,edge));
 }else if(kind<1.5){
 vec3 ray=world-lockEye;
 vec2 read=2.65*vec2(dot(ray,lockRight),dot(ray,lockUp))/-dot(ray,lockBack);
 vec2 seam=vec2(dot(cutA,vec3(read,1.)),dot(cutB,vec3(read,1.)));
 vec2 seamPx=seam/max(fwidth(seam),vec2(.0001));
 if(min(seam.x,seam.y)<0.)discard;
 vec3 d=abs(local);bool cap=d.x>.9999;bool side=d.y>.9999 && !cap;
 vec2 face=cap?local.yz:side?local.xz:local.xy;
 // Coplanar faces share a world-space hatch through both solid elbows.
 vec3 coord=vec3(dot(world,frameX),dot(world,frameY),dot(world,frameZ));
 vec3 facing=abs(vec3(dot(normal,frameX),dot(normal,frameY),dot(normal,frameZ)));
 float phase=facing.x>.8?coord.y*105.+coord.z*29.:
             facing.y>.8?coord.z*104.-coord.x*31.:coord.x*108.+coord.y*22.;
 col=mix(paper,ink(phase),stroke(phase));
 vec2 border=(1.-abs(face))/max(fwidth(face),vec2(.0001));
 col=mix(vec3(.09,.052,.03),col,smoothstep(.35,1.5,min(min(border.x,border.y),min(seamPx.x,seamPx.y))));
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
    const drawLyrics=globalThis.DotVizParadoxLyrics?.create(ctx,8)||(()=>{});
    const G=ctx.gl,gl=G.gl,seed=ctx.rand();
    let surface,present,sampler,snareRow=0,previousChapter=-1;
    let W=2,H=2,beat=0,tail=0,posed=null,s=cue(0,360),program,vao,indices,depth,dw,dh;
    const uniforms={};
    const scalar=(k,v)=>gl.uniform1f(uniforms[k],v);
    const vector=(k,v)=>gl.uniform3fv(uniforms[k],v);
    const review=new URLSearchParams(location.search).has('shots') && location.hash.includes('t=');
    const reviewLength=Number(new URLSearchParams(location.hash.slice(1)).get('acts'))||(ctx.mode==='home'?128:72);
    function init(){
      program=G.createProgram(vertex,fragment);
      for(const k of 'eye right up back origin axisA axisB axisC lens aspect relief shoulder kind frameX frameY frameZ accent seed rows twist density rings rail nib evening wet pencil music printing imprint mono cutA cutB lockEye lockRight lockUp lockBack'.split(' '))uniforms[k]=gl.getUniformLocation(program,k);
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
      gl.bindBuffer(gl.ARRAY_BUFFER,G.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,G.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(faces),gl.STATIC_DRAW);
      present=G.createFullscreenProgram(`#version 300 es
precision highp float;in vec2 v_uv;uniform sampler2D sheet;out vec4 color;
void main(){color=texture(sheet,v_uv);}`);
      sampler=gl.getUniformLocation(present,'sheet');
      depth=G.createRenderbuffer();surface=G.createTarget(2,2,{type:"byte"});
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
      prepareHandoff(k,r){if(r==='in'){beat=tail=0;s=cue(0,360);posed=null;}},
      get stats(){return {chapter:chapters[s.i],beat};},
      frame(audio,t,dt,opts={}){
        if(!program)init();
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
        const {i,p,b}=s,w=opts.outW||W,h=opts.outH||H,cam=camera(b+(posed?0:tail));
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
        for(const k of ['eye','right','up','back'])vector(k,cam[k]);
        const energy=clamp((audio.bass||0)*.5+(audio.section==='drop'?.55:audio.section==='build'?.27:0));
        const active=ease((b-76)/24)*(1-ease((b-192)/16));
        const swirl=ease((b-144)/16)*(1-ease((b-207)/25));
        let rows=i===0?2+p:i===1?3+p*58:i===2?61+ease(p*2)*107:i===5?168-ease(p)*165:i===6?3:168;
        rows=sheet?sheet.rows:rows*.5;
        if(posed||opts.handoff||i!==previousChapter)snareRow=0;
        previousChapter=i;
        if(i===1||i===5){
          const direction=i===1?1:-1;
          if(audio.snare?.hit)snareRow=Math.floor(direction*rows)+1;
          if(snareRow)rows=direction*Math.max(direction*rows,snareRow);
        }
        const row=Math.floor(rows),fraction=rows-row;
        const nib=sheet?.nib??plate?.nib??((row%2?1-fraction:fraction)*3.34-1.67);
        const rail=sheet?.rail??plate?.rail??(i>1&&i<5?2.3:row/23-1.00);
        const params={lens:cam.lens,aspect:w/h,kind:0,seed,relief:active*(.78+.48*energy),shoulder:ease((b-105)/18),rows,
          twist:swirl*(.53+.84*energy),density:swirl*(.52+.48*energy),rings:2.4*ease((b-208)/21)*(1-ease((b-272)/16)),
          rail,nib,printing:plate?1:0,music:energy,mono:ctx.palette?.id==='mono'?1:0,evening:ease((b-310)/50),wet:audio.hat?.hit?1:0,pencil:sheet && opts.handoff.p<.83?1:0,imprint:1-ease((b-36)/42)};
        for(const [k,v] of Object.entries(params))scalar(k,v);
        vector('accent',ctx.palette?.id==='mono'?[.34,.31,.29]:[.67,.17,.074]);
        gl.drawElements(gl.TRIANGLES,indices,gl.UNSIGNED_SHORT,0);
        if(i===4){
          const half=.041*ease(p*10)*(1-ease((p-.90)/.10));
          if(half>.0001){
            vector('frameX',axes[0]);vector('frameY',axes[1]);vector('frameZ',axes[2]);
            vector('lockEye',lock.eye);vector('lockRight',lock.right);vector('lockUp',lock.up);vector('lockBack',lock.back);
            const n=unit(add(axes[0],axes[2]));
            const seam=[dot(n,lock.right),dot(n,lock.up),0];
            for(let j=0;j<3;j++){
              vector('cutA',j===0?seam:[0,0,1]);vector('cutB',j===2?seam.map(x=>-x):[0,0,1]);
              const extension=j===0?.14:half;
              box(1,add(joints[j],axes[j],-extension),add(joints[j+1],axes[j],j===2?.14:half),half,half,axes[(j+1)%3]);
            }
          }
        }
        if(i<2||i>4){
          // Twin brass and steel rails carry an enamel slide. Its dark
          // silhouette remains in front of both the chart and the print.
          box(2,[-1.85,rail+.026,.093],[1.85,rail+.026,.093],.021,.025);
          box(4,[-1.85,rail-.024,.098],[1.85,rail-.024,.098],.013,.018);
          for(const side of [-1,1]){
            const x=side*1.832;
            box(2,[x-.044,rail,.063],[x+.044,rail,.063],.084,.062);
          }
          box(3,[nib-.086,rail,.13],[nib+.086,rail,.13],.067,.049);
          box(2,[nib-.024,rail-.055,.114],[nib+.024,rail-.055,.114],.031,.039);
          box(4,[nib,rail-.077,.116],[nib+.001,rail,audio.kick?.hit ? .002 : .014],.009,.009);
        }
        gl.bindVertexArray(null);gl.disable(gl.DEPTH_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);gl.viewport(0,0,w,h);
        gl.useProgram(present);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,surface.texture);
        gl.uniform1i(sampler,0);G.drawFullscreen();
        if(!opts.journeyLyrics)drawLyrics(audio,t,w,h);
        return plate;
      },drawLyrics,dispose(){surface?.dispose();}
    };
  }
  if(typeof module!=='undefined')module.exports={cue,cuts,chapters,camera,unroll,printBed,endpoint,vertex,fragment};
  if(typeof DotViz!=='undefined')DotViz._paradoxActs.act8={create};
})();
