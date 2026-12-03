/* Paradox VI — Shadow play. One paper sculpture, three incompatible projections. */
(function () {
  'use strict';

  const chapters = ['lamp', 'three', 'morph', 'city', 'colour', 'screen', 'stairs', 'night'];
  const boundaries = [0, 40, 85, 132, 190, 233, 273, 323, 360];
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (x) => { const t = clamp(x); return t * t * (3 - 2 * t); };
  const blend = (a, b, t) => a.map((n, i) => mix(n, b[i], t));
  const minus = (a, b) => a.map((n, i) => n - b[i]);
  const unit = (a) => { const d = Math.hypot(...a); return a.map((n) => n / d); };
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

  function cue(beat, duration) {
    const at = clamp(beat / duration) * 360;
    const index = boundaries.findIndex((end) => end > at) - 1;
    const i = index < 0 ? chapters.length - 1 : index;
    return { index: i, name: chapters[i], progress: (at - boundaries[i]) / (boundaries[i + 1] - boundaries[i]) };
  }

  function shot(index, p) {
    const bow = Math.sin(Math.PI * p);
    switch (index) {
      case 0: return [[8.9-1.10*p,3.54-.25*p,9.1-1.04*p], [1.73,2.38,1.73], 1.38];
      case 1: {
        const orbit = [[7.8,3.29,8.06], [7.98,2.66,8.41], [6.91,4.59,.08],
          [.09,4.58,6.91], [3.23,6.83,2.93], [7.47,2.98,7.91]];
        const stops = [0,.50,.61,.72,.83,1];
        const i = Math.max(0, stops.findLastIndex((stop) => stop <= p) - Number(p === 1));
        const f = smooth((p-stops[i])/(stops[i+1]-stops[i]));
        const eye = blend(orbit[i],orbit[i+1],f);
        const inspect = smooth((p-.50)/.11)*(1-smooth((p-.83)/.13));
        return [eye,blend([1.76,2.33,1.76],[2.52,2.64,2.51],inspect),mix(1.30,1.10,inspect)];
      }
      case 2: return [[7.47+.76*p,2.98+1.50*p,7.91+.43*p], [1.89,2.42+.27*p,1.78], 1.36];
      case 3: return [[8.08+1.82*bow,4.27+.60*p,8.65-.85*p], [1.94,2.34,1.78], 1.31];
      case 4: return [[8.28-1.43*p,2.76-1.13*bow,8.1+.77*p], [2.05,1.75-.20*bow,1.96], 1.22];
      case 5: {
        const retreat = smooth((p-.18)/.40);
        return [[mix(6.85,-5.24,retreat),mix(2.76,2.21,retreat)-.21*bow,mix(8.87,4.02,retreat)+.18*bow],
          [mix(2.05,0,retreat),mix(1.75,1.89,retreat),mix(1.96,4.02,retreat)+.07*p], mix(1.22,1.03,retreat)];
      }
      case 6: return [[6.94-.55*bow,3.11+.42*bow,8.22+.48*p], [1.75+.10*p,1.61+.28*p,2.54], 1.39-.11*p];
      default: return [[7.45+1.76*p,3.49-.10*bow,8.65+1.11*p], [1.81,1.98-.19*p,2.48-.24*p], 1.32-.04*p];
    }
  }

  if (typeof module !== 'undefined') module.exports = { chapters, boundaries, cue, shot };
  if (typeof DotViz === 'undefined') return;

  const head = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
`;
  const state = `
#define LAMPS 9
uniform vec4 uLamp[LAMPS];
uniform vec4 uAim[LAMPS];
uniform vec3 uJoint[LAMPS], uAnchor[LAMPS];
uniform vec4 uConeA[3];
uniform vec3 uCenter;
uniform vec4 uStage, uMusic;
uniform vec2 uCut;
uniform float uClock, uNight, uPeel, uNave, uBack, uPanel, uShatter;
uniform int uCount;
const vec3 INK=vec3(.019,.013,.012);
const vec3 RED=vec3(.77,.22,.115);
const float ROOT=.7071067812;
vec3 side(vec3 f) { return normalize(cross(f,vec3(0,1,.005))); }
float hash(vec2 p) {
  vec3 q=fract(vec3(p.xyx)*.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float wash(vec2 p) {
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float box2(vec2 p,vec2 b) { vec2 q=abs(p)-b; return max(q.x,q.y); }
float box3(vec3 p,vec3 b) { vec3 q=abs(p)-b; return max(q.x,max(q.y,q.z)); }
float tri(vec2 p) { return max(-p.y-.65,abs(p.x)*.83+p.y*.55-.49); }
float arch(vec2 p, float halfWidth, float spring) {
  return max(length(vec2(abs(p.x)+halfWidth*.70,max(0.,p.y-spring)*.78))-halfWidth*1.70,-p.y-1.12);
}
float staircase(vec2 p) {
  float stepX=floor(clamp((p.x+.97)*3.6,0.,6.));
  vec2 q=vec2(-.97+stepX/3.6,-.95);
  float h=(7.-stepX)*.255;
  float d=box2(p-q-vec2(.144,h*.5),vec2(.145,h*.5));
  return min(d,box2(p-q-vec2(-.135,(h+.255)*.5),vec2(.140,(h+.255)*.5)) + (stepX<1.?3.:0.));
}
vec2 rot(vec2 p,float a) { return mat2(cos(a),sin(a),-sin(a),cos(a))*p; }
vec2 chart(vec3 p,int i) {
  return i==0?p.zy:i==1?p.xy:vec2(p.x-p.z,-p.x-p.z)*ROOT;
}
float planeAxis(vec3 p,int i) { return i==0?p.x:i==1?p.z:p.y; }
vec2 coneUV(vec3 p,int i,out float inverseT) {
  vec3 l=uLamp[i].xyz;
  float axis=planeAxis(l,i);
  inverseT=(axis-planeAxis(p,i))/axis;
  return (chart(l,i)+(chart(p,i)-chart(l,i))/max(.05,inverseT)-uConeA[i].xy)*uConeA[i].zw;
}
vec3 cones(vec3 p) {
  float k; vec2 s=coneUV(p,0,k);
  float a=mix(box2(s,vec2(.91,.97)),staircase(vec2(-s.x,s.y)),uStage.x)*k/uConeA[0].z;
  s=coneUV(p,1,k);
  float circ=length(s)-1.;
  float outer=min(arch(s,.82,-.10),length(s*vec2(1.06,1.12)+vec2(0,.27))-1.0);
  float lancet=max(outer,-arch(s+vec2(0,.28),.38,-.01));
  float b=mix(circ,lancet,uStage.x)*k/uConeA[1].z;
  s=coneUV(p,2,k);
  float t=tri(s);
  float c=mix(t,max(t,-tri((s+vec2(0,.075))*1.98)),uStage.x)*k/uConeA[2].z;
  return vec3(a,b,c);
}
float curtain(vec2 q,float row) {
  float x=q.x;
  vec2 a=vec2(x,q.y-row);
  float span=box2(a-vec2(0,-.17),vec2(1.83,.57));
  vec2 repeatArch=vec2(mod(x+.24,.48)-.24,a.y+.41);
  return max(span,-arch(repeatArch,.159,-.027));
}
float elevation(vec2 q,bool flip) {
  if(flip) q.x=-q.x;
  float d=min(curtain(q,-.22),curtain(q,-.96));
  float pointed=max(arch(q-vec2(-.61,.14),.48,.21),-arch(q-vec2(-.61,-.01),.31,.16));
  d=min(d,pointed);
  vec2 p=q-vec2(.91,.16);
  float tower=min(box2(p,vec2(.227,.98)),box2(p-vec2(0,1.14),vec2(.159,.233)));
  tower=min(tower,max(abs(p.x)*2.8+p.y-1.79,1.33-p.y));
  float balcony=box2(p-vec2(0,.90),vec2(.274,.047));
  d=min(d,min(tower,balcony));
  return min(d,max(staircase(vec2(-q.x+.37,q.y-.19)*vec2(1.46,1.48)),.14-q.x));
}
float cityMap(vec3 p) {
  vec3 q=p-uCenter;
  float k; vec2 a=coneUV(p,0,k), b=coneUV(p,1,k);
  float pair=max(elevation(a*vec2(.94,1.26)+vec2(.23,.41),false),
    elevation(b*vec2(.91,1.24)+vec2(-.36,.41),true));
  float depth=box3(q-vec3(0.,-.23,0.),vec3(1.84,1.35,1.74));
  float sheets=abs(rot(q.xz,.73).y+.34*q.y)-.125;
  float folded=abs(rot(q.xz,-.94).y-.31*q.y+.14)-.09;
  return max(max(pair*.41,depth),min(sheets,folded))+(1.-uStage.y)*.45;
}
float colouredSet(vec3 p) {
  vec3 q=p-uCenter;
  vec3 a=q-vec3(-.57,-.24,.20);
  float portal=max(box3(a,vec3(.11,.88,.59)),-arch(a.zy+vec2(0.,.30),.395,.16));
  vec3 b=q-vec3(.49,-.02,-.42);
  float tower=max(box3(b,vec3(.279,1.02,.18)),abs(b.x)*1.20+b.y-1.05);
  vec3 c=q-vec3(.02,-.56,.54);
  float stair=max(abs(c.z)-.23,staircase(c.xy*vec2(1.48,1.73)+vec2(.04,-.43))*.55);
  vec3 r=q; r.xz=rot(r.xz,.81); r.xy=rot(r.xy,-.36);
  float paper=max(abs(r.z)-.039,tri(r.xy*1.4+vec2(.20,.01))*.69);
  float hoop=length(vec2(length(q.xy+vec2(.10,-.18))-.75,q.z+.42-q.x*.42))-.015;
  return min(min(portal,tower),min(min(stair,paper),hoop));
}
float solidStairs(vec3 p) {
  float s=1.-uPeel;
  vec3 q=p-vec3(.19+1.20*s,.0,3.91-.33*s);
  q.z+=q.x*.25;
  float d=box3(q-vec3(1.46,1.12,0),vec3(1.47,1.13,.58));
  if(d>.14) return d;
  float width=mix(.17,.57,uPeel);
  d=2.;
  for(int j=0;j<10;j++) {
    float tread=float(j), x=(tread+.5)*.29, y=(10.-tread)*.222;
    float low=j==0||j>6?0.:y-.24;
    vec3 a=q-vec3(x,(y+low)*.5,0.);
    d=min(d,box3(a,vec3(.147,(y-low)*.5,width)));
  }
  return d+max(0.,.04-uPeel)*25.;
}
float fragments(vec3 p) {
  vec3 q=p-uCenter-vec3(.48,.16,-.18);
  float gather=smoothstep(.24,.81,uNight);
  q=mix(q,p-uCenter,gather);
  float drift=uShatter*mix(.82,.31,gather);
  q.xz=rot(q.xz,.30+uShatter*.22);
  float d=5.;
  for(int i=0;i<5;i++) {
    float j=float(i), a=j*2.39996+uClock*.23;
    vec3 r=q-vec3(cos(a),sin(j*.8+.17*uClock),sin(a))*drift;
    r.xy=rot(r.xy,a);
    r*=1.+gather*.88;
    float fold=abs(r.x)*.31;
    d=min(d,max(tri(r.xy*(2.9+.20*j))/(2.9+.20*j),abs(r.z-fold)-.015));
  }
  vec3 r=q; r.yz=rot(r.yz,.48+uShatter*.32);
  float wire=length(vec2(length(r.xy)-.74-uShatter*.12,r.z))-.016;
  wire=max(wire,abs(r.y+.1)-.48);
  return min(d,wire)+gather*.105;
}
float naveHoops(vec3 p) {
  vec3 l=uLamp[0].xyz, f=uAim[0].xyz, r=side(f), up=cross(r,f), q=p-l;
  vec3 a=vec3(dot(q,r),dot(q,up),dot(q,f));
  // The cathedral's bays are six units apart. This model uses the same spacing
  // at 1:19 scale, with a lowered spring line and the lamp at the vanishing point.
  float spacing=6./19.;
  float d=10.;
  float gate=clamp(floor((a.z-1.86)/spacing+.5),0.,6.);
  for(int i=-1;i<=1;i++) {
    float j=clamp(gate+float(i),0.,6.);
    float depth=mix(2.52,1.86+j*spacing,uNave);
    vec2 k=rot(a.xy-vec2(0,.063),(1.-uNave)*(j-3.)*.45)*vec2(1.,.85);
    float shape=arch(k,.36,.065);
    float edge=max(max(abs(shape)-.018,abs(a.z-depth)-.023),-k.y-.49);
    vec2 pillar=vec2(abs(k.x)-.366,k.y+.207);
    edge=min(edge,max(box2(pillar,vec2(.033,.276)),abs(a.z-depth)-.045));
    vec2 aisle=vec2(abs(k.x)-.448,k.y-.018);
    float flying=max(abs(arch(aisle,.155,-.095))-.016,-aisle.y-.39);
    edge=min(edge,max(flying,abs(a.z-depth)-.019));
    d=min(d,edge);
  }
  return d;
}
float mirroredCity(vec2 q) {
  float side=abs(q.x);
  vec2 a=vec2(side-.62,q.y);
  float gate=max(arch(a,.48,.12),-arch(a+vec2(0,.17),.324,.08));
  float bridge=box2(vec2(side-2.19,q.y+.88),vec2(1.26,.72));
  float bay=mod(side-.12,.50)-.25;
  float upper=max(arch(vec2(bay,(q.y+.53)*1.46),.166,.16),-q.y-.80);
  float lower=arch(vec2(bay,(q.y+1.30)*1.80),.18,.16);
  bridge=max(bridge,-min(upper,lower));
  float stairs=staircase(vec2(1.40-side,q.y-.28)*vec2(1.12,1.45));
  float tall=box2(vec2(side-2.28,q.y-.21),vec2(.205,1.19));
  tall=min(tall,box2(vec2(side-2.28,q.y-1.55),vec2(.123,.193)));
  tall=min(tall,max(abs(side-2.28)*5.7+q.y-2.07,1.70-q.y));
  float low=box2(vec2(side-3.32,q.y+.12),vec2(.25,.87));
  float edge=min(min(gate,bridge),min(min(tall,low),stairs));
  return max(edge,-q.y-1.62);
}
float screenSet(vec3 p) {
  vec3 l=uLamp[0].xyz;
  float t=l.x/max(.10,l.x-p.x);
  vec3 q=l+(p-l)*t;
  vec2 uv=(q.zy-vec2(4.0,1.68))*vec2(1.06,1.03);
  float face=mirroredCity(uv)/t;
  float panel=p.x-1.85-.24*sin((q.z-4.)*1.46)*uPanel;
  return max(abs(panel)-.085,face*.65)+(1.-uPanel)*.174;
}
vec3 form(vec3 p) {
  vec3 d=cones(p);
  return vec3(d.x,d.y+(uCut.x-1.)*3.,d.z+(uCut.y-1.)*3.);
}
float sculpture(vec3 p) {
  vec3 q=p-uCenter;
  if(uNave>.94) return naveHoops(p);
  if(uPanel>.80) return screenSet(p);
  if(uStage.z>.998 && uPanel<.005) return colouredSet(p);
  float debris=4.;
  if(uShatter>.001) {
    debris=fragments(p)+(1.-uShatter)*.20;
    if(uNight>.24) {
      float close=smoothstep(.28,.80,uNight);
      vec3 r=q; r.xz=rot(r.xz,-.53);
      float plate=box3(r+vec3(0.,-.13,0.),vec3(.43,.64,.020));
      float crease=box3(r-vec3(.025,-.485,.22),vec3(.44,.022,.28)*vec3(1.,1.,close));
      debris=mix(min(debris,min(plate,crease)+(1.-close)*.073),min(plate,crease),close);
    }
  }
  if(uShatter>.985) return debris;
  vec3 d=form(p);
  float hull=max(max(d.x,d.y),d.z);
  float bound=box3(q,vec3(1.63,1.44,1.61));
  // A folded sheet catches every ray in the first cone. Its back fold stays
  // broad while a square frame, curved ribbon and gussets read edge-on.
  vec3 r=q;
  r.xz=rot(r.xz,-.62);
  float fold=r.x+.41*abs(r.y-.10)-.78*r.z-.08;
  float paperSlab=abs(fold)-.057;
  vec2 opening=rot(vec2((q.x-q.z)*ROOT,q.y-.095),.29);
  float aperture=box2(opening,vec2(.33,.31))+.043*abs(opening.y+opening.x);
  float built=mix(paperSlab,-aperture,smoothstep(.04,.82,uCut.x));
  if(uStage.y>.16) built=max(built,-paperSlab-.27*uStage.y);
  float spine=max(abs(box2(r.yz,vec2(.73,.78)))-.033,abs(r.x+.28)-.040);
  vec3 ribbon=q;
  ribbon.xy=rot(ribbon.xy,.80+.29*uStage.x);
  ribbon.xz=rot(ribbon.xz,-.70);
  float band=max(abs(length(ribbon.yz)-.77)-.027,abs(ribbon.x+.09)-.17);
  float gusset=max(abs(r.x-.53*r.y+.31*r.z-.31)-.035,
    tri(rot(r.yz,1.29)*1.62+vec2(.19,.0))*.44);
  float frame=min(spine,min(band,gusset));
  float loop=length(vec2(length(ribbon.xy*vec2(.92,1.))-1.02,ribbon.z+.16))-.014;
  float hoop=length(vec2(length(rot(r.yz,.39)*vec2(.91,1.13))-.92,r.x-.56*r.z))-.015;
  float strut=length(vec2(r.x+.49*r.y-.24,r.z-.38*r.y+.14))-.016;
  strut=max(strut,abs(r.y)-.98);
  float wire=min(loop,min(hoop,strut));
  float face=max(bound,max(hull,min(built,frame)));
  face=min(face,max(wire,hull-(.08+.48*uStage.y)*uStage.x));
  if(uStage.y>.002) face=min(face,cityMap(p)+uPanel*.29);
  if(uPanel>.005) face+=uPanel*.44;
  if(uStage.z>.003) {
    // The thin gel pieces must survive until the screen starts casting.
    float foldAway=smoothstep(.65,.80,uPanel)*.42;
    face=min(face+uStage.z*.45,colouredSet(p)+(1.-uStage.z)*.16+foldAway);
  }
  if(uPanel>.005) face=min(face,screenSet(p));
  if(uShatter>.001) face=min(face+uShatter*.32,debris);
  if(uNave>.005) face=min(face+max(0.,uNave-.45)*.19,naveHoops(p)+(1.-uNave)*.25);
  return face;
}
vec2 interval(vec3 ro,vec3 rd,vec3 center,vec3 halfSize) {
  vec3 inv=1./(sign(rd+vec3(1.e-6))*max(abs(rd),vec3(1.e-6)));
  vec3 a=(center-halfSize-ro)*inv,b=(center+halfSize-ro)*inv;
  vec3 n=min(a,b), f=max(a,b);
  return vec2(max(n.x,max(n.y,n.z)),min(f.x,min(f.y,f.z)));
}
vec3 traceObject(vec3 ro,vec3 rd,float limit,int steps) {
  vec3 center=uCenter, dims=vec3(1.79,1.48,1.73);
  if(uNave>.005) { center=mix(center,uLamp[0].xyz+uAim[0].xyz*2.68,uNave); dims=vec3(2.15,1.90,2.09); }
  if(uPanel>.005) dims=vec3(2.25,1.83,2.34);
  if(uShatter>.55) dims=vec3(1.72,1.45,1.70);
  vec2 span=interval(ro,rd,center,dims);
  vec2 stair=interval(ro,rd,vec3(1.66,1.02,3.62),vec3(1.65,1.06,.87));
  if(uPeel>.044) span=vec2(min(span.x,stair.x),max(span.y,stair.y));
  float t=max(span.x,.018), end=min(span.y,limit);
  float nearest=.34, nearestT=limit;
  for(int i=0;i<82;i++) {
    if(t>end||i>=steps) break;
    vec3 p=ro+t*rd;
    float d=sculpture(p);
    if(uPeel>.044) d=min(d,solidStairs(p));
    if(d<nearest) { nearest=d; nearestT=t; }
    if(d<.0026) return vec3(t,-.016,t);
    t+=max(.006,d*mix(.58,.42,uStage.y));
  }
  return vec3(limit,nearest,nearestT);
}
`;

  const camera = `
uniform vec3 uEye, uForward, uRight, uUp;
uniform vec2 uRes;
uniform float uLens;
vec3 ray() {
  vec2 q=(v_uv-.5)*vec2(uRes.x/uRes.y,1.);
  return normalize(uForward*uLens+uRight*q.x+uUp*q.y);
}
vec3 gel(int i) {
  int band=i==4?2:i%3;
  return band==0?vec3(1.,.29,.21):band==1?vec3(.17,.43,1.):vec3(1.,.75,.26);
}
vec3 lampTint(int i) { return mix(vec3(1.,.73,.41),gel(i),uStage.z); }
`;
  const shadowFS = head + state + `
void main() {
  vec2 tile=floor(v_uv*3.);
  int i=int(tile.x)+3*int(tile.y);
  if(i>=uCount||uLamp[i].w<.003) { o=vec4(1,0,1,1); return; }
  vec3 f=uAim[i].xyz, r=side(f), up=cross(r,f);
  vec2 v=(fract(v_uv*3.)*2.-1.)*uAim[i].w;
  vec3 hit=traceObject(uLamp[i].xyz,normalize(f+r*v.x+up*v.y),18.,63);
  float depth=hit.z/24.*255.;
  o=vec4(floor(depth)/255.,fract(depth),clamp(hit.y*5.4+.12,0.,1.),1.);
}`;
  const sceneFS = head + state + camera + `
uniform sampler2D uMaps, uNavePrint;
uniform vec3 uPaper, uWash;
uniform float uMapSize, uStrokeScale;
uniform int uSteps, uCast, uHasPrint;
uniform float uPrint;

float stroke(float v,float width,float aa) { return 1.-smoothstep(width-aa,width+aa,abs(v)); }
// Each row is a run of ink strokes with its own spacing, pressure and lift.
float pen(vec2 q,float angle,float density,float pixel) {
  vec2 a=rot(q,angle);
  float row=floor(a.y*density);
  float seed=hash(vec2(row,angle*29.));
  float travel=a.x*(2.5+seed*3.)+seed*9.7;
  float cell=floor(travel), t=fract(travel);
  float ink=hash(vec2(cell,row));
  float lean=(seed-.5)*.24+.085*sin(t*4.4+seed*6.28)+.025*sin(a.x*38.+row);
  float lift=smoothstep(.016,.14,t)*(1.-smoothstep(.76+ink*.18,.985,t));
  float press=(.69+.38*ink)*(.73+.27*sin(t*3.14159));
  float w=clamp(pixel*density*1.05,.074,.275)*press*lift;
  float aa=clamp(pixel*density*.60,.035,.43);
  float line=stroke(fract(a.y*density)-.5-lean,w,aa)*smoothstep(.018,.19,lift);
  return mix(line,.37,smoothstep(.37,.80,pixel*density));
}
float hatch(vec2 q,float angle,float density,float pixel,float dark) {
  float one=pen(q,angle,density,pixel);
  float two=pen(q,angle-1.11,density*.88,pixel)*smoothstep(.37,.81,dark);
  return max(one,two);
}
vec2 paperUV(vec3 p,int wall) { return wall==0?p.zy:wall==1?p.xy:p.xz; }
vec3 paper(vec2 q,float n,float tooth) {
  float fibre=wash(rot(q,.30)*vec2(57.,421.));
  float striation=wash(rot(q,-.57)*vec2(281.,42.));
  vec2 strands=rot(q,.24)+vec2(.10*sin(q.y*4.3),0);
  float thread=pow(wash(strands*vec2(43.,8.5)),14.);
  return uPaper*(.990+(n-.5)*.056+(tooth-.5)*.043+(fibre+striation-1.)*.043-thread*.13);
}
vec3 receiver(vec3 ro,vec3 rd,out int wall,out float depth) {
  if(uBack>.5) { wall=0; depth=max(.022,-ro.x/max(rd.x,.0001)); return ro+rd*depth; }
  vec3 t=ro/-min(rd,vec3(-.0001));
  if(rd.x>=0.) t.x=55.;
  if(rd.y>=0.) t.y=55.;
  if(rd.z>=0.) t.z=55.;
  depth=min(55.,min(t.x,min(t.y,t.z)));
  wall=t.x==depth?0:t.z==depth?1:2;
  return ro+rd*depth;
}
vec3 mapTap(int i,vec3 v, float axial) {
  vec3 f=uAim[i].xyz,r=side(f),up=cross(r,f);
  vec2 q=.5+.5*vec2(dot(v,r),dot(v,up))/(axial*uAim[i].w);
  if(max(abs(q.x-.5),abs(q.y-.5))>.498) return vec3(24.,1.,0.);
  vec2 pix=clamp(q,vec2(.5/uMapSize),vec2(1.-.5/uMapSize));
  vec2 tile=vec2(float(i%3),float(i/3));
  vec3 tap=texture(uMaps,(tile+pix)/3.).rgb;
  return vec3((tap.r+tap.g/255.)*24.,tap.b,1.);
}
vec3 paintedRoom(vec3 p,int wall,float aa) {
  vec2 q=paperUV(p,wall);
  float cloud=wash(q*.57)*.74+wash(q*2.7+6.5)*.26;
  float tooth=hash(floor(q*384.));
  vec3 page=paper(q,cloud,tooth);
  vec2 center=v_uv-.5;
  float vignette=dot(center*vec2(1.,.89),center*vec2(1.,.89));
  float pixel=aa*uStrokeScale;
  float dusk=mix(.47,.69,uStage.w);
  vec3 color=page*(dusk-.26*vignette)*vec3(1.,.934,.858);
  float flood=wash(q*.23+9.3)+.19*wash(q*.79);
  vec3 blue=vec3(.254,.264,.443)*(.81+.37*flood+.048*(tooth-.5)-vignette*.77);
  blue=mix(blue,vec3(.112,.129,.297),smoothstep(.28,.65,vignette)*.72);
  color=mix(color,blue,uNight);

  vec2 pencil=q+.012*sin(q.yx*2.7)+.004*sin(q.yx*19.);
  float seam=stroke(min(abs(q.x),abs(q.y)),.009,aa);
  float horizon=stroke(pencil.y-2.27,.004,aa)*float(wall!=2);
  vec2 pencilRay=wall==2?pencil:pencil-vec2(.02,2.27);
  float len=length(pencilRay);
  float slope=atan(pencilRay.y,pencilRay.x);
  float fan=stroke(fract(slope*1.27+.11)-.5,.008,aa/max(len,.20));
  float guides=(.13*fan+.30*horizon)*(.66+.34*cloud);
  float draw=smoothstep(.06,.84,uStage.w+.19*uMusic.z);
  guides*=1.-smoothstep(8.7*draw-.38,8.7*draw+.30,len);

  float wobble=.021*sin(q.x*19.+q.y*13.)+.013*sin(q.x*43.-q.y*31.);
  float pools=0., fringe=0., contour=0., pattern=0., core=0., hits=0.;
  vec2 strongest=vec2(0.), directions=vec2(0.);
  vec3 light=vec3(0.), unblocked=vec3(0.);
  if(uBack>.5) color=page*vec3(.94,.77,.57);
  for(int i=0;i<LAMPS;i++) {
    if(i>=uCount) break;
    float strength=uLamp[i].w;
    if(strength<.003) continue;
    vec3 v=p-uLamp[i].xyz;
    float ax=dot(v,uAim[i].xyz), dist=length(v);
    float angle=ax/max(.01,dist);
    float beam=smoothstep(.65,.978,angle)*strength;
    if(uBack>.5) {
      float halo=length(p.zy-(uLamp[i].zy+vec2(0.,-.43)));
      color+=vec3(.56,.44,.28)*(exp(-halo*halo*.96)*.29+exp(-halo*halo*18.)*.56+(1.-smoothstep(.103,.202,halo))*.82)*strength;
      beam=max(beam,strength*.19);
    }
    if(beam<.003 || (uBack>.5 && i!=0)) continue;
    bool solo=uStage.y<.025 && uStage.z<.06 && uNave<.005 && uPanel<.005 && uNight<.01 && uPeel<.01;
    vec3 tap=uCast==0||(solo&&wall!=i)?vec3(24.,1.,0.):mapTap(i,v,ax);
    float behind=smoothstep(.03,.46,dist-tap.x);
    float soft=mix(.065,.106,uBack)+.103*uNight;
    if(uBack>.5 && uPanel>.965 && uCast>0) {
      float d=mirroredCity((q-vec2(4.,1.68))*vec2(1.06,1.03));
      tap=vec3(dist-2.,.105+d*1.26,1.);
    }
    float body=(1.-smoothstep(.101-soft,.101+soft,tap.y))*behind;
    float wetEdge=.29+.38*(cloud-.47)+.17*(wash(q*10.4)-.5);
    float rim=(1.-smoothstep(wetEdge-.064,wetEdge+.068,tap.y))*tap.z*behind;
    float edge=stroke(tap.y-.110+wobble*.46,.029-uBack*.004,.032)*behind;
    float inkWeight=clamp(strength*1.35,0.,1.)*(i>=3?mix(.80,.46,uStage.y):1.);
    float thin=i<3?1.:.43;
    fringe=max(fringe,rim*inkWeight*thin);
    contour=max(contour,edge*inkWeight*thin);
    float darkness=body*inkWeight;
    core=max(core,darkness);
    pattern+=darkness;
    if(darkness>strongest.x) {
      strongest=vec2(darkness,strongest.x);
      directions=vec2(float(i),directions.x);
    } else if(darkness>strongest.y) {
      strongest.y=darkness;
      directions.y=float(i);
    }
    float pool=beam*mix(.95,.60,smoothstep(3.,10.,dist));
    pools+=pool;
    vec3 c=lampTint(i)*max(pool,strength*.015);
    light+=c*(1.-body*.99);
    unblocked+=c;
    hits+=body;
  }

  float bright=1.-exp(-pools*1.46);
  color+=page*vec3(.48,.37,.22)*bright*(1.-uBack)*mix(1.,.69,uNight);
  color=mix(color,INK,seam*.79*(1.-uBack)+guides*.44*(1.-.72*uNight)*(1.-uBack*.45));
  if(wall==2 && uNight>.01) {
    vec2 rq=rot(q-vec2(3.90,3.54),-.12);
    float mn=box2(rq,vec2(1.34,.83));
    float toothEdge=(wash(q*14.)-.5)*.075;
    float moon=(1.-smoothstep(-.046,.10,mn+(cloud-.5)*.10+toothEdge))*uNight;
    color+=vec3(.14,.14,.205)*exp(-9.*max(0.,mn))*uNight;
    color=mix(color,vec3(.93,.878,.755)*(.94+.08*cloud+.045*(tooth-.5)),moon*.96);
  }
  float gelInk=0.;
  if(uStage.z>.001) {
    vec3 ratio=(light+vec3(.054))/(unblocked+vec3(.054));
    vec3 additive=pow(clamp(ratio,.038,1.),vec3(1.12));
    vec3 lit=page*(.87+.13*bright);
    color=mix(color,lit*additive+(light-unblocked*.42)*.12,uStage.z*(1.-uBack));
    gelInk=smoothstep(2.4,3.75,hits);
  }

  float tide=max(fringe-core*.82,0.);
  float soak=(.65+.35*wash(q*27.+cloud*3.))*(.88+.20*(tooth-.5));
  float pooling=stroke(fringe-.46,.244,.145)*smoothstep(.04,.44,tide);
  float bleed=(tide*.43+pooling*.40+core*smoothstep(1.4,2.9,pattern)*.19)*soak*(.51+.50*uStage.x+.24*uStage.y+.22*uMusic.w);
  bleed*=mix(1.,.17,uStage.z)*(1.-.76*uBack)*(1.-.49*uNight);
  vec3 pigment=mix(uWash*vec3(1.07,.69,.65),uWash*vec3(.77,.43,.33),pooling*.80);
  color=mix(color,pigment,clamp(bleed,0.,.86));
  if(core>.002 || contour>.002) {
    float form=smoothstep(.24,.74,cloud+.21*uStage.x+.15*uMusic.x);
    float dark=(.15+.71*form)*core;
    vec2 angle=.50+directions*.634+float(wall)*.257;
    float density=mix(20.3,24.4,uMusic.x);
    float first=pen(q,angle.x,density,pixel)*strongest.x;
    float second=pen(q,mix(angle.x-1.10,angle.y,smoothstep(.02,.38,strongest.y)),density*.88,pixel)*max(dark,strongest.y);
    float third=pen(q,1.66,18.3,pixel)*smoothstep(1.29,2.5,pattern)*.70;
    float weight=(.11+.17*form)*core+.92*max(first,max(second,third));
    float silhouette=contour*mix(.84,.52,uBack)*(1.-.64*uNight);
    float detail=0., reserve=0.;
    if(uBack>.5) {
      vec2 s=(q-vec2(4.,1.68))*vec2(1.06,1.03);
      float a=abs(s.x);
      float stair=stroke(fract((s.y+.91)*7.5)-.5,.035,.048)*smoothstep(.8,1.15,a)*(1.-smoothstep(1.62,1.81,a));
      float mullion=stroke(a-2.38+.10*s.y,.013,aa);
      detail=max(stair,mullion)*.45*core;
    } else if(uStage.x>.01 && uNave<.1) {
      float inv; vec2 s=coneUV(p,wall,inv);
      if(wall==0) {
        float run=(-s.x+.97)*3.6;
        float z=(s.y+.95)*3.92-.32*s.x;
        float landing=fract(z);
        float nosing=stroke(landing-.58,.046,.039);
        float climb=smoothstep(.02,.08,-s.x*.97+s.y*.72+.24);
        reserve=(smoothstep(.53,.60,landing)-smoothstep(.78,.85,landing))*climb;
        detail=max(nosing*climb,stroke(fract(run)-.5,.019,.036)*reserve);
      } else if(wall==1) {
        float d=arch(s+vec2(0,.27),.51,.02);
        reserve=(1.-smoothstep(.049,.086,abs(d)))*.76;
        detail=max(stroke(d-.043,.012,.018),stroke(d+.043,.012,.018));
      } else {
        // Three rotated mitres give the inner and outer triangle different face orders.
        float angle=atan(s.x,s.y+.08);
        vec2 face=rot(s+vec2(0.,.08),floor((angle+1.0472)/2.0944)*2.0944);
        float top=face.y-abs(face.x)*.46;
        float joint=face.x+.49*(face.y+.32)-.25;
        reserve=smoothstep(.14,.21,top)*(1.-smoothstep(.017,.048,joint));
        detail=max(stroke(joint,.018,.021),stroke(top-.168,.020,.023));
      }
      reserve*=uStage.x*core;
      detail*=uStage.x*core;
    }
    weight=weight*(1.-reserve*.88)+detail*.83;
    weight=mix(weight,weight*.18+gelInk*.94,uStage.z);
    weight=max(weight,silhouette*mix(1.,.49,uStage.z));
    vec3 ink=mix(INK,vec3(.030,.040,.093),uNight);
    ink=mix(ink,vec3(.128,.081,.054),uBack*.76);
    color=mix(color,ink,clamp(weight,0.,1.));
  }

  if(tide>.025 && uMusic.y>.095 && uStage.x>.10) {
    vec2 blot=q*8.6;
    vec2 j=floor(blot), offset=vec2(hash(j),hash(j+17.))*.65-.32;
    float size=.021+.087*hash(j-14.);
    float drop=1.-smoothstep(size-.017,size+.028,length(fract(blot)-.5-offset));
    float splash=drop*smoothstep(.66,.91,hash(j+9.))*smoothstep(.095,.46,uMusic.y)*smoothstep(.035,.25,tide);
    color=mix(color,INK,splash*(1.-uBack));
  }
  if(wall<2 && uBack<.5) {
    float inv; vec2 s=coneUV(p,wall,inv);
    float angle=atan(s.y,s.x);
    float radius=length(s*vec2(.88,1.));
    float arc=stroke(radius-1.23+.008*sin(angle*29.),.003,.018);
    float reach=smoothstep(-.7,-.43,angle)*(1.-smoothstep(.28,max(.29,2.65*draw+.10),angle));
    float ticks=stroke(fract(angle*2.8)-.5,.035,.026)*stroke(radius-1.23,.052,.025);
    float rule=stroke(s.x*.73+s.y-.83,.003,.012)*(1.-smoothstep(.72,2.8,radius));
    color=mix(color,INK,(arc*reach+ticks+rule*.44)*(.09+.17*uStage.x)*draw*(1.-core)*(1.-uNight*.85)*(1.-uPeel*.70));
  }
  if(uNave>.005 && wall==0) {
    // At registration the camera is normal to the wall. This same chart is
    // left on the paper while the eye backs away and the hoops separate.
    vec2 printQ=vec2(4.13-q.x,q.y-2.13)*(.98/2.89);
    vec2 uv=printQ/vec2(uRes.x/uRes.y,1.)+.5;
    float area=smoothstep(.0,.065,min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y)));
    vec2 r=(q-vec2(4.13,1.43))*vec2(.73,.85);
    float hotspot=exp(-dot(r,r)*15.);
    color=mix(color,vec3(1.,.839,.551),hotspot*.86*uNave*(1.-core*.94));
    if(uHasPrint>0 && area>.001) {
      vec4 stone=texture(uNavePrint,uv);
      vec2 texel=1./vec2(textureSize(uNavePrint,0));
      vec4 dx=texture(uNavePrint,uv+vec2(texel.x,0.))-texture(uNavePrint,uv-vec2(texel.x,0.));
      vec4 dy=texture(uNavePrint,uv+vec2(0.,texel.y))-texture(uNavePrint,uv-vec2(0.,texel.y));
      float value=dot(stone.rgb,vec3(.23,.66,.11));
      float edges=abs(dot(dx.rgb,vec3(.23,.66,.11)))+abs(dot(dy.rgb,vec3(.23,.66,.11)))+
        1.24*(abs(dx.a)+abs(dy.a));
      float tone=(1.-smoothstep(.049,.34,value))*smoothstep(.02,.12,stone.a);
      float raster=hatch(printQ,.77,213.,pixel/3.,tone);
      float density=.18*tone+.80*raster*tone+edges*2.83;
      vec3 glyph=mix(page*.93,INK,clamp(density,0.,.97));
      float candle=smoothstep(.12,.38,stone.r-stone.b)*smoothstep(.26,.65,value);
      glyph=mix(glyph,vec3(1.,.65,.268),candle*(.68+.21*uPrint));
      float fade=area*uPrint;
      color=mix(color,glyph,fade);
    }
  }
  return color;
}

vec3 normalOf(vec3 p, bool steps) {
  vec2 e=vec2(.0031,0.);
  if(steps) return normalize(vec3(solidStairs(p+e.xyy)-solidStairs(p-e.xyy),solidStairs(p+e.yxy)-solidStairs(p-e.yxy),solidStairs(p+e.yyx)-solidStairs(p-e.yyx)));
  return normalize(vec3(sculpture(p+e.xyy)-sculpture(p-e.xyy),sculpture(p+e.yxy)-sculpture(p-e.yxy),sculpture(p+e.yyx)-sculpture(p-e.yyx)));
}
vec3 sculptureInk(vec3 p, vec3 rd, float depth) {
  bool steps=uPeel>.044 && solidStairs(p)<.007;
  vec3 n=normalOf(p,steps);
  vec3 q=p-uCenter;
  float lighting=.0;
  for(int i=0;i<4;i++) {
    if(i>=uCount) break;
    lighting+=max(0.,dot(n,normalize(uLamp[i].xyz-p)))*uLamp[i].w;
  }
  float shade=.76+.20*smoothstep(.05,1.08,lighting+.41*max(0.,n.y));
  float edge=1.-smoothstep(.12,.25,abs(dot(n,rd)));
  float crease=0., faceInk=0.;
  if(!steps && uNave<.005 && uPanel<.1 && uShatter<.56) {
    vec3 d=form(p);
    float pair=max(max(d.x,d.y),d.z);
    float third=min(abs(d.x-d.y)+pair-max(d.x,d.y),min(abs(d.y-d.z)+pair-max(d.y,d.z),abs(d.z-d.x)+pair-max(d.z,d.x)));
    crease=(1.-smoothstep(.006,.019,third))*smoothstep(-.032,-.005,pair);
    vec3 r=q; r.xz=rot(r.xz,-.62);
    float fold=r.x+.41*abs(r.y-.10)-.78*r.z-.08;
    crease=max(crease,stroke(r.y-.10,.009,.009)*smoothstep(.032,.048,abs(fold))*(1.-smoothstep(.058,.073,abs(fold))));
    vec3 ribbon=q; ribbon.xy=rot(ribbon.xy,.80+.29*uStage.x); ribbon.xz=rot(ribbon.xz,-.70);
    float band=stroke(abs(ribbon.x+.09)-.17,.010,.009)*(1.-smoothstep(.024,.043,abs(length(ribbon.yz)-.77)));
    crease=max(crease,band*.94);
    float wire=length(vec2(length(ribbon.xy*vec2(.92,1.))-1.02,ribbon.z+.16));
    float hoop=length(vec2(length(rot(r.yz,.39)*vec2(.91,1.13))-.92,r.x-.56*r.z));
    float strut=length(vec2(r.x+.49*r.y-.24,r.z-.38*r.y+.14));
    faceInk=(1.-smoothstep(.014,.028,min(wire,min(hoop,strut+max(0.,abs(r.y)-.98)))))*.95;
  }
  if(steps) {
    vec3 r=p-vec3(.19+1.20*(1.-uPeel),0.,3.91-.33*(1.-uPeel));
    r.z+=r.x*.25;
    float tread=floor(clamp(r.x/.29,0.,9.));
    float y=(10.-tread)*.222;
    float side=abs(r.z)-mix(.17,.57,uPeel);
    float nosing=abs(r.y-y);
    float upright=abs(r.x-(tread+.5)*.29)-.145;
    float e=min(max(abs(side),nosing),min(max(abs(upright),nosing),max(abs(upright),abs(side))));
    crease=max(crease,stroke(e,.008,.009));
    faceInk=.07*abs(n.z)+.72*(1.-max(0.,n.y))*hatch(r.xy+vec2(r.z*.38,0.),.65,46.,depth/(uLens*1080.),.28);
  }
  float rough=wash(q.xy*3.5+q.z);
  vec3 col=uPaper*vec3(1.00,.960,.898)*shade;
  col=mix(col,vec3(.71,.42,.29),(.34+.22*rough)*(1.-shade));
  col+=vec3(.082,.043,.023)*max(0.,dot(n,normalize(vec3(-.88,.17,.48))));
  vec2 faceUV=abs(n.x)>max(abs(n.y),abs(n.z))?q.zy:abs(n.y)>abs(n.z)?q.xz:q.xy;
  float lines=hatch(faceUV,.61,33.,depth/(uLens*1080.),.51);
  col=mix(col,INK,lines*(1.-smoothstep(.755,.906,shade))*.61);
  col=mix(col,INK,max(faceInk,max(edge*.99,crease*.98)));
  return mix(col,col*vec3(.55,.62,.83),uNight*.63);
}

// Analytic capsule for the pins and rods, capped cones for the hardware.
vec2 rod(vec3 ro,vec3 rd,vec3 a,vec3 b,float r) {
  vec3 ab=b-a, q=ro-a;
  float vv=dot(ab,ab), vd=dot(ab,rd), vq=dot(ab,q), dq=dot(rd,q);
  float s=clamp((vq-vd*dq)/max(.001,vv-vd*vd),0.,1.);
  float t=dot(a+ab*s-ro,rd);
  float d2=dot(q+rd*t-ab*s,q+rd*t-ab*s)/(r*r);
  return vec2(t,d2);
}
float frustum(vec3 q,vec3 rd,vec3 f,float h,float base,float taper,float lim,out vec3 normal) {
  float y=dot(q,f), dz=dot(rd,f);
  vec3 v=q-f*y, d=rd-f*dz;
  float rad=base+y*taper, slope=dz*taper;
  float a=dot(d,d)-slope*slope,b=dot(v,d)-rad*slope,c=dot(v,v)-rad*rad;
  float disc=b*b-a*c;
  float best=lim;
  if(disc>=0. && abs(a)>.00001) {
    float sq=sqrt(disc);
    vec2 t=vec2(-b-sq,-b+sq)/a;
    for(int k=0;k<2;k++) {
      float s=y+t[k]*dz;
      if(t[k]>.02 && t[k]<best && s>-h && s<0.) {
        best=t[k]; normal=normalize(normalize(v+best*d)-taper*f);
      }
    }
  }
  return best;
}
vec3 hardware(vec3 ro,vec3 rd,vec3 color,inout float depth) {
  for(int i=0;i<LAMPS;i++) {
    if(i>=uCount) break;
    vec3 l=uLamp[i].xyz, f=uAim[i].xyz, joint=uJoint[i], end=uAnchor[i];
    float gain=uLamp[i].w;
    float cameraDist=length(l-ro);
    if(cameraDist<(uCut.y>.9 && uStage.x<.08?2.45:.61) ||
      (gain<.003 && (uNight<.01 || i>=5))) continue;
    float size=i>2?.94:1.12;
    vec3 brass=vec3(.61,.44,.227);
    vec2 a=rod(ro,rd,l-f*.47*size,joint,.030*size);
    vec2 b=rod(ro,rd,joint,end,.030*size);
    vec2 pivot=rod(ro,rd,joint-f*.055,joint+f*.055,.068*size);
    vec3 anchorLine=end-joint;
    vec3 offset=side(normalize(anchorLine))*.081*size;
    vec3 springStart=joint+offset+anchorLine*.09, springEnd=joint+offset+anchorLine*.34;
    vec2 spring=rod(ro,rd,springStart,springEnd,.043*size);
    for(int k=0;k<4;k++) {
      vec2 m=k==0?a:k==1?b:k==2?pivot:spring;
      if(m.x>.02 && m.x<depth && m.y<1.12) {
        float glint=exp(-abs(sqrt(m.y)-.35)*5.);
        vec3 metal=brass*(.64+.57*glint)*mix(1.,.54,uNight);
        if(k==3) {
          float coil=dot(ro+rd*m.x-springStart,normalize(anchorLine));
          metal*=.53+.47*smoothstep(-.58,.28,cos(coil*138.));
        }
        float stroke=smoothstep(.48,.92,m.y);
        color=mix(color,mix(metal,INK,stroke),1.-smoothstep(.88,1.11,m.y));
        if(m.y<.83) depth=m.x;
      }
    }
    vec3 rel=ro-l;
    float along=-dot(rel,rd);
    vec3 near=rel+along*rd;
    if(along-.68>depth || along<.02 || dot(near,near)>.45*size*size) continue;
    vec3 n=vec3(0,1,0);
    float tz=frustum(rel,rd,f,.40*size,.263*size,.48,depth,n);
    float y=dot(rel+tz*rd,f)/size;
    if(tz<depth) {
      float highlight=pow(max(0.,dot(n,normalize(vec3(.32,.68,.39)))),5.);
      float rib=sin(atan(n.x+n.z,n.y)*165.);
      float rim=exp(-abs(y+.015)*101.);
      color=vec3(.079,.074,.068)+vec3(.20,.186,.154)*highlight+vec3(.009)*rib+vec3(.51,.32,.13)*rim;
      color=mix(color,color*vec3(.63,.67,1.),uNight);
      depth=tz;
    }
    tz=frustum(rel+f*.395*size,rd,f,.168*size,.084*size,.041,depth,n);
    if(tz<depth) {
      float gleam=pow(max(0.,dot(n,normalize(vec3(.50,.83,.3)))),4.);
      color=brass*(.64+.79*gleam)*mix(1.,.57,uNight);
      depth=tz;
    }
    float dn=dot(rd,f);
    if(dn<-.00001) {
      float t=-dot(rel,f)/dn;
      if(t>0. && t<depth) {
        float r=length(rel+t*rd)/size;
        if(r<.267) {
          float bulb=1.-smoothstep(.077,.110,r);
          float glaze=exp(-r*r*16.);
          float filament=1.-smoothstep(.005,.015,abs(r-.034));
          vec3 enamel=mix(vec3(.082,.077,.090),vec3(.75,.56,.30)*lampTint(i),clamp(gain,0.,1.));
          color=enamel*(.73+.30*glaze)+lampTint(i)*gain*(.82*bulb+.31*glaze+.23*filament);
          color=mix(color,INK,smoothstep(.236,.265,r)*.92);
          depth=t;
        }
      }
    }
  }
  return color;
}

void main() {
  vec3 rd=ray();
  float depth; int wall;
  vec3 p=receiver(uEye,rd,wall,depth);
  vec2 q=paperUV(p,wall);
  float aa=clamp(length(fwidth(q))*.47,.002,.034);
  vec3 color;
  if(uBack<.5) {
    vec3 obj=traceObject(uEye,rd,depth,uSteps);
    if(obj.x<depth) {
      depth=obj.x;
      color=sculptureInk(uEye+rd*depth,rd,depth);
    } else {
      color=paintedRoom(p,wall,aa);
      float edgeWidth=obj.z/(uLens*954.);
      float outline=1.-smoothstep(edgeWidth*.65,edgeWidth*1.23,obj.y);
      color=mix(color,INK,outline*.87);
    }
    color=hardware(uEye,rd,color,depth);
  } else color=paintedRoom(p,wall,aa);
  o=vec4(clamp(color,0.,1.),min(depth/20.,1.));
}`;

  const hazeFS = head + state + camera + `
uniform sampler2D uScene;
void main() {
  vec3 rd=ray(), rgb=vec3(0.);
  float depth=texture(uScene,v_uv).a*20.;
  if(uBack<.5) {
    for(int i=0;i<LAMPS;i++) {
      if(i>=uCount) break;
      if(uLamp[i].w<.003) continue;
      vec3 l=uLamp[i].xyz, f=uAim[i].xyz;
      vec3 v=uEye-l;
      float cosa=dot(rd,f), vo=dot(v,rd), vf=dot(v,f);
      float den=max(.035,1.-cosa*cosa);
      float t=clamp((cosa*vf-vo)/den,.03,depth);
      vec3 q=v+rd*t;
      float axis=dot(q,f), r=length(q-f*axis);
      float radius=(.24+axis*.32)*uAim[i].w/.55;
      float core=1.-smoothstep(.06,1.10,r/max(.1,radius));
      float veil=wash(q.xy*3.4+q.z+uClock*.11)*.38+.63;
      float extent=smoothstep(.03,.41,axis)*(1.-smoothstep(4.0,8.0,axis));
      float eyeT=clamp(-dot(v,rd),.02,depth+.26);
      vec3 bulbQ=v+rd*eyeT;
      float bulb=exp(-dot(bulbQ,bulbQ)*13.);
      rgb+=lampTint(i)*uLamp[i].w*(core*extent*veil*(.105+.15*uNight+.072*uMusic.w)+bulb*.36);
    }
  }
  o=vec4(rgb/(1.+max(max(rgb.r,rgb.g),rgb.b)*3.1),depth/20.);
}`;
  const presentFS = head + `
uniform sampler2D uScene, uHaze;
uniform vec2 uTexel;
uniform float uClock,uDust,uFocus;
void main() {
  vec4 scene=texture(uScene,v_uv);
  vec2 nearest=(floor(v_uv/uTexel-.5)+.5)*uTexel;
  vec2 f=clamp((v_uv-nearest)/uTexel,0.,1.);
  vec3 sum=vec3(0.); float total=0.;
  for(int j=0;j<2;j++) for(int i=0;i<2;i++) {
    vec2 k=vec2(float(i),float(j));
    vec4 h=texture(uHaze,nearest+k*uTexel);
    vec2 w=mix(1.-f,f,k);
    float a=w.x*w.y/(1.+120.*abs(h.a-scene.a));
    sum+=h.rgb*a; total+=a;
  }
  if(uFocus>0.) {
    float blur=smoothstep(.07,.49,abs(scene.a*20.-uFocus));
    vec2 d=uTexel*vec2(.53,.78)*blur;
    vec3 soft=texture(uScene,v_uv+d).rgb+texture(uScene,v_uv-d).rgb+
      texture(uScene,v_uv+vec2(d.x,-d.y)).rgb+texture(uScene,v_uv+vec2(-d.x,d.y)).rgb;
    scene.rgb=mix(scene.rgb,soft*.25,blur*.69);
  }
  vec3 color=scene.rgb+sum/max(.0001,total);
  vec2 pt=v_uv*vec2(1021.,647.)+vec2(uClock*1.1,uClock*-.47);
  float fleck=fract(sin(dot(floor(pt),vec2(127.1,311.7)))*43758.5453);
  float dust=smoothstep(.998,.9995,fleck)*(1.-smoothstep(.07,.43,length(fract(pt)-.5)));
  color+=dust*vec3(.23,.18,.094)*uDust;
  o=vec4(clamp(color,0.,1.),1.);
}`;
  const displayFS = head + `uniform sampler2D uImage;
void main() { o=vec4(texture(uImage,v_uv).rgb,1.); }`;

  // The key lamps sit opposite the surfaces their cones constrain. The other heads
  // sweep across those same pieces and project distinct views of the city.
  const lamps = [
    [5.28,3.83,.77], [.77,3.83,5.28], [2.91,5.11,2.77],
    [5.76,3.24,2.01], [2.01,3.22,5.76], [4.36,5.15,1.64],
    [1.64,5.22,4.36], [5.92,2.06,3.11], [3.11,2.12,5.92],
  ];
  const anchors = [
    [8.52,4.57,.14], [.12,4.52,8.53], [3.30,8.24,2.62],
    [8.32,3.28,1.31], [1.25,3.31,8.68], [5.82,7.88,1.2],
    [1.1,7.93,5.74], [8.71,1.04,3.09], [3.07,1.09,8.81],
  ];
  const sizeByQuality = { full: 1536, home: 825, mini: 340, tile: 192 };
  const atlasByQuality = { full: 218, home: 104, mini: 72, tile: 48 };

  function layout(progress, clock, morph, city, colour, night, peel, nave, growth, kick) {
    const center = [2.52+.08*Math.sin(clock*.51), 2.64+.07*Math.sin(clock*.59), 2.51+.08*Math.sin(clock*.37+.8)];
    for (let i=0;i<3;i++) center[i]=mix(center[i],[2.93,1.41,2.43][i],night);
    const cut=[smooth((progress-.111)/.034),smooth((progress-.153)/.032)];
    const count = progress >= boundaries[3]/360-.010 ? 9 : progress > .104 ? 3 : 1;
    const src = [], axes = [], pins = [], arm = [], cone = [];
    for (let i=0;i<9;i++) {
      const a=lamps[i].map((v,k)=>v+Math.sin(clock*(.39+k*.12)+i*2.7+k)*(.062+.16*city));
      const entry=i===0?.12+.88*smooth(progress/.030):i<3?cut[i-1]:smooth((city-(i-3)*.064)*2.7);
      const flash=Math.sin(entry*Math.PI)*(1.02+.18*Math.sin(clock*49.+i*17.));
      const cooling=smooth((night-.05-(8-i)*.062)/.29);
      const out=i===0?1:Math.pow(1-cooling,1.58);
      const gelOn=i===2||i>4?1-colour:1;
      if(i===2) { a[1]-=.40; a[2]+=.055; }
      if(i===0||i===1) a[1]+=.76*colour;
      if(i===3) for(let j=0;j<3;j++) a[j]=mix(a[j],[.45,3.84,2.23][j],colour);
      if(i===4) for(let j=0;j<3;j++) a[j]=mix(a[j],[2.12,3.78,.44][j],colour);
      if(i===3||i===4) {
        const sign=i===3?1:-1;
        a[0]+=sign*.29*colour; a[2]-=sign*.29*colour; a[1]-=.62*colour;
      }
      if(i>2) for(let j=0;j<3;j++) a[j]=mix(a[j],anchors[i][j],.72*(1-entry)*(1-night)*(1-colour));
      if(i===0) { a[1]-=night*.44; a[2]+=.66*night; }
      if(i===0 && nave>.005) {
        a[0]=mix(a[0],5.49,nave); a[1]=mix(a[1],3.89,nave); a[2]=mix(a[2],.80,nave);
      }
      if(i===2 && peel>.003) a[1]+=.68*peel;
      let aim=center.slice();
      if(i===2) aim=blend(aim,[2.43,1.35,2.52],(1-city)*(.42-.27*morph));
      if(i>2) {
        aim[0]+=Math.sin(i*2.399)*.48*city;
        aim[2]+=Math.cos(i*2.399)*.45*city;
        aim[1]-=.31+.76*colour;
      }
      if(i===0) aim=blend(aim,[2.52,2.56,2.62],nave);
      const f=unit(minus(aim,a));
      const strength=(Math.max(i===0?nave*.92:0,entry)+flash*.32)*out*gelOn*(.84+.27*kick)*
        (i>2?(.55+.36*growth):1.)*(i===0?1:1-.79*peel);
      const end=i===3?blend(anchors[i],[.13,5.54,4.52],colour):
        i===4?blend(anchors[i],[4.67,5.49,.12],colour):anchors[i];
      const joint=blend(a,end,.54);
      joint[1]+=(i===2?.37:(i%2===0?.34:.24))*(1-night*.43);
      src.push(...a,strength);
      axes.push(...f,i===2?.76:.64+city*.12);
      pins.push(...joint);
      arm.push(...end);
      if(i<3) {
        const axis=[0,2,1][i];
        const k=(a[axis]-center[axis])/a[axis];
        const point=a.map((n,j)=>n+(center[j]-n)/k);
        const x=i===0?point[2]:i===1?point[0]:(point[0]-point[2])*Math.SQRT1_2;
        const y=i===2?(-point[0]-point[2])*Math.SQRT1_2:point[1];
        const initial=[[.25,.13,.67,.67],[.013,.084,.88,.80],[-.34,0,1.29,.99]][i];
        const basic=i===0?blend(initial,[.17,.094,.74,.747],cut[1]):
          i===2?[-.315,.17,1.22,.84]:initial;
        const folded=[[-.044,.386,.81,.90],[.036,-.096,.81,.61],[-.206,-.019,1.27,.80]][i];
        const [dx,dy,rx,ry]=blend(basic,folded,morph);
        cone.push(x+dx/k,y+dy/k,k/rx,k/ry);
      }
    }
    return { center,count,src,axes,pins,arm,cone,cut };
  }

  (DotViz._paradoxActs = DotViz._paradoxActs || {}).act6 = {
    create(ctx) {
      const G=ctx.gl, gl=G.gl;
      function program(src) {
        const p=G.createFullscreenProgram(src), u={};
        for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++) {
          const { name }=gl.getActiveUniform(p,i);
          u[name.replace(/\[0\]$/,'')]=gl.getUniformLocation(p,name);
        }
        return {p,u};
      }
      // Compile lazily because Settings creates tiles for all designs and most journeys begin at I.
      let shadow, scene, haze, present, display, maps, material, volume, image;
      function init() {
        shadow=program(shadowFS); scene=program(sceneFS); haze=program(hazeFS);
        present=program(presentFS); display=program(displayFS);
        maps=G.createTarget(2,2,{type:'byte'}); material=G.createTarget(2,2,{type:'byte'});
        volume=G.createTarget(2,2,{type:'byte'}); image=G.createTarget(2,2,{type:'byte'});
      }
      function bind(tex,slot,location) {
        gl.activeTexture(gl.TEXTURE0+slot);
        gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.uniform1i(location,slot);
      }
      const reviewHash = new URLSearchParams(location.hash.slice(1));
      const fixed = new URLSearchParams(location.search).get('shots')==='1' && reviewHash.has('t');
      const review = Number(reviewHash.get('acts'));
      function duration(home) { return fixed ? (review>0 ? Math.max(4,review) : home?128:72) : home?480:360; }
      let W=2,H=2,beat=0,posed=null,previous=-1;
      let kick=0,snare=0,hats=0,energy=0,growth=.27;
      const trace=[];
      return {
        resize(w,h) { W=w; H=h; },
        pose(spec) { posed=spec; },
        trace() { return trace.slice(); },
        get stats() { return { act:6, beat:+beat.toFixed(2), chapter:chapters[previous] }; },
        isMorphing() { return false; },
        isReadyForExit() { return true; },
        prepareHandoff(kind,role) {
          if(role==='in') { beat=0; previous=-1; posed=null; kick=0; snare=0; hats=0; energy=0; growth=.27; }
        },
        frame(audio,t,dt,opts={}) {
          if(!shadow) init();
          const w=opts.outW||W,h=opts.outH||H,quality=ctx.quality||'full',home=ctx.mode==='home';
          const length=opts.durationBeats||duration(home);
          const handoff=opts.handoff;
          if(!posed && !handoff) beat+=dt*(audio.bpm>0?Math.max(60,Math.min(190,audio.bpm)):120)/60;
          const scored=cue(beat,length);
          const index=posed ? Math.max(0,chapters.indexOf(posed.a)) : scored.index;
          const p=posed ? clamp(posed.p ?? (posed.at==null?.55:posed.at/16)) : scored.progress;
          const at=mix(boundaries[index],boundaries[index+1],p)/360;
          if(!posed && !handoff && previous!==index) {
            if(trace.length) trace.at(-1).end=+t.toFixed(2);
            trace.push({t:+t.toFixed(2),end:-1,kind:'shadow-cue',a:chapters[previous]||chapters[index],b:chapters[index],held:false,beats:length*(boundaries[index+1]-boundaries[index])/360});
            if(trace.length>32) trace.shift();
            previous=index;
          }
          if(posed || (handoff && fixed)) {
            growth=audio.section==='drop'?1:audio.section==='build'?.62:.25;
            kick=.22+.51*growth; snare=growth*.60; hats=growth*.81; energy=.20+.58*growth;
          } else {
            kick=audio.kick?.hit?audio.kick.strength:kick*Math.exp(-dt*5.2);
            snare=audio.snare?.hit?audio.snare.strength:snare*Math.exp(-dt*6.2);
            hats=audio.hat?.hit?audio.hat.strength:hats*Math.exp(-dt*4.8);
            energy=mix(energy,.76*(audio.bass||0)+.24*(audio.level||0),1-Math.exp(-dt*2.0));
            growth=mix(growth,audio.section==='drop'?1:audio.section==='build'?.62:.25,1-Math.exp(-dt*1.6));
          }
          let clock=posed ? (posed.at ?? p*12) : beat*.5;
          let morph=smooth((at-.233)/.084)*(1-smooth((at-.882)/.052));
          let city=smooth((at-.342)/.064)*(1-smooth((at-.744)/.042))*(.69+.31*growth);
          let colour=smooth((at-.521)/.045)*(1-smooth((at-.660)/.052));
          let night=smooth((at-.886)/.099);
          let peel=smooth((at-.754)/.083)*(1-smooth((at-.894)/.056));
          let light=.17+.83*smooth((at-.023)/.17);
          let [eye,aim,lens]=shot(index,p);
          let nave=0, print=0, back=index===5&&eye[0]<0?1:0;
          let shatter=smooth((at-.777)/.055);
          const panel=index===5?smooth((p+.09)/.46):index===6?1-smooth(p/.23):
            index===4?.10*smooth((p-.83)/.17):0;
          if(handoff?.kind==='5to6') {
            const hp=handoff.p;
            const pull=smooth((hp-.45)/.27), orbit=smooth((hp-.56)/.42);
            nave=1-smooth((hp-.83)/.17);
            print=1-smooth((hp-.44)/.28);
            const head=shot(0,0);
            eye=blend([2.89+2.06*pull,2.13,4.13],head[0],orbit);
            aim=blend([0,2.13,4.13],head[1],orbit);
            lens=mix(.98,head[2],orbit);
            clock=0; morph=0; city=0; colour=0; night=0; peel=0; shatter=0; light=.73-.56*orbit; back=0;
          } else if(handoff?.kind==='6to1') {
            const hp=handoff.p;
            [eye,aim,lens]=shot(7,1);
            eye=blend(eye,[8.41,3.60,8.42],smooth(hp));
            clock=180+hp*2.; morph=0; city=0; colour=0; night=1; peel=0; shatter=1; light=1; back=0;
          }
          const forward=unit(minus(aim,eye)), right=unit(cross(forward,[0,1,0])), up=cross(right,forward);
          const dyn=layout(handoff?.kind==='5to6'?0:handoff?.kind==='6to1'?1:at,clock,morph,city,colour,night,peel,nave,growth,kick);
          const budget=sizeByQuality[quality]||sizeByQuality.full;
          const large=w*h>3.2e6;
          const busy=city>.22&&colour<.998&&panel<.80;
          // While the gel set and the screen both cast, resolve the approach
          // from a smaller target at UHD. The straight-on screen keeps full detail.
          const assembly=index===5&&back<.5;
          const width=Math.max(2,Math.round(Math.min(w,budget,large?(assembly?832:busy?1120:index<3?1536:1360):budget)));
          const height=Math.max(2,Math.round(h*width/w));
          const atlas=Math.min(atlasByQuality[quality]||atlasByQuality.full,large?(assembly?114:busy?158:196):218);
          const resolveW=Math.min(w,large?1680:1920), resolveH=Math.max(2,Math.round(h*resolveW/w));
          const buffered=resolveW<w;
          maps.resize(atlas*3,atlas*3); material.resize(width,height);
          volume.resize(Math.ceil(width/3),Math.ceil(height/3));
          if(buffered) image.resize(resolveW,resolveH);
          const base=[.976,.940,.853], red=[.775,.257,.142];
          const pal=ctx.palette;
          const paper=pal.id==='dot'?base:blend(base,pal.rgb[2].map(n=>n/255),.17);
          const ink=pal.id==='dot'?red:blend(red,pal.rgb[0].map(n=>n/255),.30);
          const gain=(ctx.intensity||1)*(home?.66:1);
          gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
          gl.colorMask(true,true,true,true);
          function use(prog) {
            gl.useProgram(prog.p);
            const u=prog.u;
            gl.uniform4fv(u.uLamp,dyn.src); gl.uniform4fv(u.uAim,dyn.axes);
            gl.uniform3fv(u.uJoint,dyn.pins); gl.uniform3fv(u.uAnchor,dyn.arm);
            gl.uniform4fv(u.uConeA,dyn.cone); gl.uniform3fv(u.uCenter,dyn.center);
            gl.uniform2fv(u.uCut,dyn.cut);
            gl.uniform4f(u.uStage,morph,city,colour,light);
            gl.uniform4f(u.uMusic,kick*gain,snare*gain,hats*gain,energy*gain);
            gl.uniform1f(u.uClock,clock); gl.uniform1f(u.uNight,night); gl.uniform1f(u.uPeel,peel);
            gl.uniform1f(u.uNave,nave); gl.uniform1f(u.uBack,back); gl.uniform1f(u.uPanel,panel); gl.uniform1f(u.uShatter,shatter); gl.uniform1i(u.uCount,dyn.count);
            gl.uniform3fv(u.uEye,eye); gl.uniform3fv(u.uForward,forward);
            gl.uniform3fv(u.uRight,right); gl.uniform3fv(u.uUp,up);
            gl.uniform2f(u.uRes,w,h); gl.uniform1f(u.uLens,lens);
          }
          // Uniforms pruned by one of the shared passes use WebGL's no-op null locations.
          for(const prog of [shadow,scene,haze]) for(const key of [
            'uLamp','uAim','uJoint','uAnchor','uConeA','uCenter','uCut','uStage','uMusic','uClock','uNight','uPeel','uNave','uBack',
            'uPanel','uShatter','uCount','uEye','uForward','uRight','uUp','uRes','uLens',
          ]) prog.u[key] ??= null;
          const casts=ctx.settings?.shadows!==false;
          if(casts) { maps.bind(); use(shadow); G.drawFullscreen(); }
          material.bind(); use(scene);
          bind(maps.texture,0,scene.u.uMaps);
          const plate=handoff?.source;
          bind(plate||maps.texture,1,scene.u.uNavePrint);
          gl.uniform1i(scene.u.uHasPrint,plate?1:0);
          gl.uniform1f(scene.u.uPrint,print);
          gl.uniform1f(scene.u.uMapSize,atlas);
          gl.uniform1f(scene.u.uStrokeScale,large?height/864:h/1080);
          gl.uniform3fv(scene.u.uPaper,paper); gl.uniform3fv(scene.u.uWash,ink);
          gl.uniform1i(scene.u.uCast,casts?1:0);
          gl.uniform1i(scene.u.uSteps,quality==='tile'?39:quality==='mini'?47:large&&assembly?42:large&&busy?51:68);
          G.drawFullscreen();
          volume.bind(); use(haze); bind(material.texture,0,haze.u.uScene); G.drawFullscreen();
          gl.bindFramebuffer(gl.FRAMEBUFFER,buffered?image.fbo:opts.outFbo||null);
          gl.viewport(0,0,resolveW,resolveH);
          gl.useProgram(present.p);
          bind(material.texture,0,present.u.uScene); bind(volume.texture,1,present.u.uHaze);
          gl.uniform2f(present.u.uTexel,1/volume.width,1/volume.height);
          gl.uniform1f(present.u.uFocus,index===6&&!handoff?Math.hypot(...minus(eye,[1.44,1.18,3.76])):0);
          gl.uniform1f(present.u.uClock,clock); gl.uniform1f(present.u.uDust,(.18+hats*.65)*gain);
          G.drawFullscreen();
          if(buffered) {
            gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);
            gl.viewport(0,0,w,h);
            gl.useProgram(display.p); bind(image.texture,0,display.u.uImage);
            G.drawFullscreen();
          }
        },
        dispose() {
          for(const target of [maps,material,volume,image]) target?.dispose();
          for(const prog of [shadow,scene,haze,present,display]) if(prog) gl.deleteProgram(prog.p);
        },
      };
    },
  };
})();
