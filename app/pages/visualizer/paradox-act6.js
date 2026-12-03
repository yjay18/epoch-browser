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
      case 0: return [[8.9-.76*p, 3.64-.32*p, 9.1-.73*p], [1.73, 2.22, 1.73], 1.38];
      case 1: return [[8.14-1.6*p, 3.32-.80*bow+.15*p, 8.37+.66*bow], [1.79+.18*p, 2.22+.29*bow, 1.78], 1.31];
      case 2: return [[6.54+2.35*p, 3.47+.73*bow, 8.37+.7*p], [1.97, 2.22+.27*bow, 1.78], 1.30];
      case 3: return [[8.89+.65*bow, 3.47+.65*p, 9.07-.69*p], [1.97, 2.20, 1.78], 1.30];
      case 4: return [[8.89-1.44*p, 4.12-2.27*bow-.4*p, 8.38+.53*p], [1.97-.15*p, 2.13-.5*bow, 1.78+.17*p], 1.30];
      case 5: {
        const retreat = smooth((p-.27)/.40), release = smooth((p-.85)/.15);
        const eye = [mix(7.45,-4.95,retreat),3.72-1.42*retreat,8.91-4.91*retreat-.29*bow];
        const aim = [1.82*(1-retreat),2.13-.08*retreat,1.95+2.02*retreat];
        return [blend(eye, [8.14,3.8,8.65], release), blend(aim,[1.70,1.96,2.18],release), mix(1.30,1.06,retreat*(1-release))];
      }
      case 6: return [[8.14-.42*bow, 3.80+.45*bow, 8.65+1.05*p], [1.70+.14*p, 1.96+.12*p, 2.18], 1.31];
      default: return [[8.14+.93*p,3.80-.65*p,9.70-.78*p], [1.84,2.08-.15*p,2.18-.31*p], 1.31];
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
uniform float uClock, uNight, uPeel, uNave, uBack, uPanel, uShatter;
uniform int uCount;
const vec3 INK=vec3(.078,.050,.039);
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
  float depth=box3(q-vec3(0.,-.23,0.),vec3(1.68,1.21,1.54));
  float sheets=abs(rot(q.xz,.73).y+.34*q.y)-.125;
  float folded=abs(rot(q.xz,-.94).y-.31*q.y+.14)-.09;
  return max(max(pair*.41,depth),min(sheets,folded))+(1.-uStage.y)*.45;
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
  float bridge=max(curtain(vec2(side-2.33,q.y),-.14),1.08-side);
  bridge=min(bridge,max(curtain(vec2(side-2.26,q.y),-.90),1.05-side));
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
  return max(abs(panel)-.075,face*.65)+(1.-uPanel)*.42;
}
float sculpture(vec3 p) {
  vec3 q=p-uCenter;
  if(uNave>.94) return naveHoops(p);
  if(uPanel>.965) return screenSet(p);
  float debris=4.;
  if(uShatter>.001) {
    debris=fragments(p)+(1.-uShatter)*.20;
    if(uNight>.24) {
      float close=smoothstep(.28,.80,uNight);
      vec3 r=q; r.xz=rot(r.xz,-.53);
      float plate=box3(r,vec3(.43,.48,.022));
      float crease=box3(r-vec3(.025,-.405,.22),vec3(.44,.021,.28)*vec3(1.,1.,close));
      debris=min(debris,min(plate,crease)+(1.-close)*.073);
    }
  }
  if(uShatter>.985) return debris;
  vec3 d=cones(p);
  float hull=max(max(d.x,d.y),d.z);
  float bound=box3(q,vec3(1.40,1.31,1.40));
  vec2 cut=rot(vec2((q.x-q.z)*ROOT,q.y),-.06);
  float hole=length(cut*vec2(1.10,1.0))-.46+uStage.x*.11;
  float face=max(max(hull,bound),-hole);
  vec3 turn=q;
  turn.xy=rot(turn.xy,.55+uStage.x*.21);
  turn.xz=rot(turn.xz,-.68);
  float band=abs(length(turn.xy)-.61)-.023;
  float ribbon=max(band,abs(turn.z)-.28);
  float loop=length(vec2(length(turn.yz)-.71,turn.x+.15))-(.014+.012*uStage.y);
  float spine=max(abs(box2(turn.yz,vec2(.55,.65)))-.023,abs(turn.x+.09)-.075);
  float crease=max(abs(q.z+q.x-.24)*ROOT-.013,tri(cut*vec2(1.7,1.3)+vec2(0.,.67)));
  float cutaway=max(hull, min(min(ribbon,loop),min(spine,crease)));
  face=min(face,cutaway);
  if(uStage.y>.002) face=min(face,cityMap(p)+uPanel*.29);
  if(uPanel>.005) face=min(face+uPanel*.36,screenSet(p));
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
  vec3 center=uCenter, dims=vec3(1.72,1.29,1.62);
  if(uNave>.005) { center=mix(center,uLamp[0].xyz+uAim[0].xyz*2.68,uNave); dims=vec3(2.15,1.90,2.09); }
  if(uPanel>.005) dims=vec3(2.12,1.70,2.14);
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
  int band=i%3;
  return band==0?vec3(1.,.21,.095):band==1?vec3(.16,.29,1.):vec3(1.,.62,.12);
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
uniform float uMapSize;
uniform int uSteps, uCast, uHasPrint;

float stroke(float v,float width,float aa) { return 1.-smoothstep(width-aa,width+aa,abs(v)); }
float hatch(vec2 q,float speed,float weight,float width) {
  vec2 a=rot(q,.77);
  float wobble=.11*sin(a.x*10.4+a.y*6.9)+.055*sin(a.x*42.1)+.028*sin(a.y*51.7);
  float v=a.y*speed+wobble, w=a.x*(speed*.96)-wobble*.64;
  float va=min(fwidth(v)*.52,.40), wa=min(fwidth(w)*.52,.40);
  float press=.91+.115*sin(floor(v)*2.399+a.x*5.13);
  float lift=.88+.16*sin(floor(w)*3.976+a.y*4.68);
  float one=stroke(fract(v)-.5,width*press,va);
  float two=stroke(fract(w)-.5,width*.90*lift,wa)*weight;
  return max(one,two);
}
vec2 paperUV(vec3 p,int wall) { return wall==0?p.zy:wall==1?p.xy:p.xz; }
vec3 paper(vec2 q,float n,float tooth) {
  float fibre=wash(rot(q,.30)*vec2(57.,421.));
  float striation=wash(rot(q,-.57)*vec2(281.,42.));
  return uPaper*(.987+(n-.5)*.064+(tooth-.5)*.058+(fibre+striation-1.)*.035);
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
vec3 paintedRoom(vec3 p,int wall,vec3 rd) {
  vec2 q=paperUV(p,wall);
  float cloud=wash(q*1.17)*.72+wash(q*3.7+6.5)*.28;
  float tooth=hash(floor(q*384.));
  vec3 color=paper(q,cloud,tooth);
  float vignette=dot(v_uv-.5,v_uv-.5);
  float warm=wall==0?.985:wall==1?.945:1.04;
  float dusk=(1.-uStage.w)*.17;
  color*=warm-dusk-.14*vignette;
  vec3 blue=vec3(.206,.219,.386)*(.73+.34*cloud+tooth*.12-vignette*.39);
  blue-=vec3(.039,.036,.023)*smoothstep(.54,.65,cloud);
  color=mix(color,blue,uNight);
  float aa=clamp(length(fwidth(q))*.60,.003,.027);
  float vertical=abs(q.x);
  float corner=min(vertical,abs(q.y));
  if(wall==2) corner=min(abs(q.x),abs(q.y));
  float seam=stroke(corner,.011,aa);
  color=mix(color,INK,seam*.79*(1.-uBack));
  vec2 grid=abs(fract(q*.52+.5)-.5)/.52;
  float construction=stroke(min(grid.x,grid.y),.004,aa)*(.15+.23*uMusic.z);
  vec2 tick=abs(fract(q*2.08+.5)-.5)/2.08;
  float marks=max(stroke(grid.x,.004,aa)*stroke(tick.y,.042,aa),stroke(grid.y,.004,aa)*stroke(tick.x,.042,aa));
  float ruler=stroke(abs(q.y-(wall==2?q.x*.63:2.13)),.005,aa);
  color=mix(color,INK,(construction*(.43+.47*cloud)+marks*.16+ruler*.12)*(1.-uNight*.45));
  float core=0., fringe=0., contour=0., pattern=0., count=0.;
  vec3 light=vec3(.11), unblocked=vec3(.11);
  if(uBack>.5) { light=vec3(.36); unblocked=light; color*=vec3(1.02,.92,.79); }
  for(int i=0;i<LAMPS;i++) {
    if(i>=uCount) break;
    float strength=uLamp[i].w;
    if(strength<.003) continue;
    vec3 v=p-uLamp[i].xyz;
    float ax=dot(v,uAim[i].xyz), dist=length(v);
    float angle=ax/max(.01,dist);
    float beam=smoothstep(.70,.968,angle)*strength;
    if(uBack>.5) {
      float halo=length(p.zy-(uLamp[i].zy+vec2(0.,-.43)));
      color+=vec3(.52,.41,.19)*(exp(-halo*halo*2.8)*.21+exp(-halo*halo*53.)*.64+(1.-smoothstep(.13,.225,halo))*.73)*strength;
      beam=max(beam,strength*.19);
    }
    if(beam<.005 || (uBack>.5 && i!=0)) continue;
    vec3 tap=uCast==0?vec3(24.,1.,0.):mapTap(i,v,ax);
    float behind=smoothstep(.02,.24,dist-tap.x);
    float body=(1.-smoothstep(.055,.218,tap.y))*behind;
    float rim=(1.-smoothstep(.11,.47,tap.y+(cloud-.51)*.19))*tap.z*behind;
    float edge=stroke(tap.y-.11,.048,.045)*behind;
    float inkWeight=clamp(strength*1.30,0.,1.)*(i>=3?mix(.90,.58,uStage.y):1.);
    core=max(core,body*inkWeight);
    fringe=max(fringe,rim*inkWeight);
    contour=max(contour,edge*inkWeight);
    pattern+=body*inkWeight;
    count+=strength;
    vec3 c=lampTint(i)*beam;
    light+=c*(1.-body*.95);
    unblocked+=c;
  }
  float vermilion=max(fringe-core*.73,0.)*(.21+.46*uStage.x+.31*uStage.y+.19*uMusic.w)*(1.-.84*uStage.z)*(1.-uBack*.66);
  float backlight=uBack*(.13+.20*cloud);
  float moon=0.;
  if(wall==2 && uNight>.01) {
    vec2 rq=rot(q-vec2(3.62,3.54),-.04);
    float mn=box2(rq,vec2(1.31,.86));
    moon=(1.-smoothstep(-.046,.10,mn+(cloud-.5)*.11))*uNight;
    color=mix(color,vec3(.91,.859,.71)*(.89+.16*cloud+.045*(tooth-.5)),moon*.93);
  }
  if(uStage.z>.001) {
    vec3 ratio=light/max(vec3(.12),unblocked);
    color*=mix(vec3(1),pow(clamp(ratio,.08,1.),vec3(1.18)),uStage.z*.92);
    color+=max(light-unblocked*.42,0.)*.065*uStage.z;
  }
  color+=vec3(.111,.078,.027)*min(1.0,dot(light,vec3(.32)))*(.38+.55*uNight)*(1.-moon);
  float paperBleed=vermilion*(.58+.42*wash(q*18.+cloud*2.13));
  color=mix(color,mix(uWash,vec3(.47,.153,.102),uNight),clamp(paperBleed,0.,.70));
  if(core>.002 || contour>.002) {
    vec2 d=q+.004*sin(q.yx*19.+uClock*1.1)*(.35+uMusic.y);
    float crossHatch=hatch(d,22.,.79+.21*uMusic.x,.125+.055*uMusic.x);
    float extra=hatch(rot(d,.55),28.,.33,.102)*smoothstep(1.10,2.35,pattern);
    float line=max(crossHatch,extra);
    float weight=(.23+.72*line+.15*contour)*core;
    weight*=mix(1.,.24,uStage.z);
    weight*=mix(1.,.91,uBack);
    if(wall==0 && uBack<.5 && uStage.x>.01 && uNave<.1) {
      float inv; vec2 s=coneUV(p,0,inv);
      float y=(s.y+.95)*3.92;
      float run=(-s.x+.97)*3.6;
      float zone=smoothstep(.03,.07,-s.x*.97+s.y*.72+.24);
      float riser=stroke(fract(y-s.x*.26)-.5,.039,.037);
      float tread=smoothstep(.50,.55,fract(y-s.x*.26))*(1.-smoothstep(.74,.82,fract(y-s.x*.26)));
      float bevel=stroke(fract(run)-.5,.021,.040);
      float inner=stroke(s.x*.76+s.y+.26,.011,.021);
      weight*=1.-uStage.x*(zone*(riser*.28+tread*.73)+inner*.43+bevel*.17);
    } else if(wall==1 && uStage.x>.01) {
      float inv; vec2 s=coneUV(p,1,inv);
      float moulding=stroke(arch(s+vec2(0,.27),.51,.02),.026,.018);
      weight*=1.-moulding*.63*uStage.x;
    } else if(wall==2 && uStage.x>.01) {
      float inv; vec2 s=coneUV(p,2,inv);
      float mitre=stroke(abs(rot(s,.50).x)-.23,.019,.018);
      weight*=1.-mitre*.53*uStage.x;
    }
    if(uHasPrint>0 && wall==0) {
      vec3 f=uAim[0].xyz, r=side(f), up=cross(r,f), v=p-uLamp[0].xyz;
      float z=dot(v,f);
      // Project the night plate from the same vanishing point that casts the hoops.
      vec2 uv=vec2(dot(v,r)*(uRes.y/uRes.x),dot(v,up))*2.59/max(.1,z)+vec2(.5,.41);
      vec3 plate=texture(uNavePrint,clamp(uv,vec2(.012),vec2(.988))).rgb;
      float tone=1.-smoothstep(.07,.67,dot(plate,vec3(.24,.64,.12)));
      float printWeight=(.27+.32*line+.33*tone)*core;
      weight=mix(weight,printWeight,uNave);
    }
    vec3 pigment=mix(INK,vec3(.078,.104,.239),uNight);
    color=mix(color,pigment,clamp(weight,0.,.97));
  }
  vec2 blot=q*9.5;
  vec2 j=floor(blot), offset=vec2(hash(j),hash(j+17.))*.57-.29;
  float spray=stroke(length(fract(blot)-.5-offset),.027+.060*hash(j-14.),.035);
  float splash=spray*smoothstep(.59,.78,hash(j+9.))*max(fringe-core,0.)*(.45+uMusic.y*.7)*uStage.x;
  color=mix(color,INK,splash);
  if(wall<2) {
    float inv; vec2 s=coneUV(p,wall,inv);
    float radius=length(s*vec2(.86,1.));
    float guides=stroke(radius-1.27,.005,.018)*(.47+.53*cos(s.x*11.+s.y*8.));
    float crosses=stroke(s.x*1.27+s.y-.87,.004,.014)*smoothstep(1.82,.82,radius);
    color=mix(color,INK,(max(0.,guides)+crosses)*.27*uStage.x*(1.-core)*(.85+.15*uMusic.z));
  }
  color+=vec3(.165,.102,.056)*backlight;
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
  float shade=.73+.26*max(0.,dot(n,normalize(vec3(.15,.85,-.37))));
  float edge=1.-smoothstep(.12,.27,abs(dot(n,rd)));
  float crease=0., faceInk=0.;
  if(!steps && uNave<.005 && uShatter<.56) {
    vec3 d=cones(p);
    float pair=max(max(d.x,d.y),d.z);
    float third=min(abs(d.x-d.y)+pair-max(d.x,d.y),min(abs(d.y-d.z)+pair-max(d.y,d.z),abs(d.z-d.x)+pair-max(d.z,d.x)));
    crease=(1.-smoothstep(.007,.026,third))*smoothstep(-.044,-.006,pair);
    float weld=stroke(abs(q.x-q.z)*.58+q.y*.77-.39,.007,.008);
    crease=max(crease,weld*.63);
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
    faceInk=.28*abs(n.z)+.36*(1.-max(0.,n.y))*hatch(r.xy+vec2(r.z*.38,0.),22.,.22,.094);
  }
  float rough=wash(q.xy*3.5+q.z);
  vec3 col=uPaper*vec3(1.05,1.018,.968)*shade;
  col=mix(col,vec3(.79,.62,.47),(.19+.11*rough)*(1.-shade));
  col+=vec3(.15,.077,.034)*max(0.,dot(n,normalize(vec3(-.88,.17,.48))));
  float lines=hatch(q.xy+q.z*vec2(.41,.44),33.,.28,.074);
  col=mix(col,INK,lines*(1.-smoothstep(.72,.86,shade))*.36);
  col=mix(col,INK,max(faceInk,max(edge*.77,crease*.83)));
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
    float size=i>2?.83:1.26;
    vec3 brass=vec3(.61,.44,.227);
    vec2 a=rod(ro,rd,l-f*.47*size,joint,.030*size);
    vec2 b=rod(ro,rd,joint,end,.030*size);
    vec2 pivot=rod(ro,rd,joint-f*.055,joint+f*.055,.068*size);
    for(int k=0;k<3;k++) {
      vec2 m=k==0?a:k==1?b:pivot;
      if(m.x>.02 && m.x<depth && m.y<1.12) {
        float glint=exp(-abs(sqrt(m.y)-.35)*5.);
        vec3 metal=brass*(.64+.57*glint)*mix(1.,.54,uNight);
        float stroke=smoothstep(.44,.90,m.y);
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
      float rib=sin(atan(n.x+n.z,n.y)*232.);
      float rim=exp(-abs(y+.015)*101.);
      color=vec3(.079,.074,.068)+vec3(.20,.186,.154)*highlight+vec3(.009)*rib+vec3(.12,.080,.047)*rim;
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
          float bulb=1.-smoothstep(.082,.098,r);
          float glaze=exp(-r*r*16.);
          vec3 enamel=mix(vec3(.136,.117,.091),vec3(.75,.56,.30)*lampTint(i),clamp(gain,0.,1.));
          color=enamel*(.73+.30*glaze)+lampTint(i)*gain*(.56*bulb+.25*glaze);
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
  vec3 color=paintedRoom(p,wall,rd);
  if(uBack<.5) {
    vec3 obj=traceObject(uEye,rd,depth,uSteps);
    if(obj.x<depth) {
      depth=obj.x;
      color=sculptureInk(uEye+rd*depth,rd,depth);
    }
    color=hardware(uEye,rd,color,depth);
  }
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
      float radius=(.25+axis*.31)*uAim[i].w/.55;
      float core=1.-smoothstep(.06,1.10,r/max(.1,radius));
      float veil=wash(q.xy*3.4+q.z+uClock*.11)*.38+.63;
      float extent=smoothstep(.03,.41,axis)*(1.-smoothstep(4.0,8.0,axis));
      float bulb=exp(-dot(q,q)*22.);
      rgb+=lampTint(i)*uLamp[i].w*(core*extent*veil*(.058+.086*uNight+.04*uMusic.w)+bulb*.12);
    }
  }
  o=vec4(rgb/(1.+max(max(rgb.r,rgb.g),rgb.b)*3.1),depth/20.);
}`;
  const presentFS = head + `
uniform sampler2D uScene, uHaze;
uniform vec2 uTexel;
uniform float uClock,uDust;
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
    for (let i=0;i<3;i++) center[i]=mix(center[i],[2.67,2.09,2.69][i],night);
    const count = progress > .356 ? 9 : progress > .09 ? 3 : 1;
    const src = [], axes = [], pins = [], arm = [], cone = [];
    for (let i=0;i<9;i++) {
      const a=lamps[i].map((v,k)=>v+Math.sin(clock*(.39+k*.12)+i*2.7+k)*(.062+.16*city));
      const entry=i<3?(i===0?(.10+.90*smooth(progress/.027)):smooth((progress-.081-.021*i)/.040)):smooth((city-(i-3)*.07)*2.8);
      const out=i===0?1:1-smooth((night-.11-(8-i)*.067)/.20);
      if(i>2) for(let j=0;j<3;j++) a[j]=mix(a[j],anchors[i][j],.72*(1-entry)*(1-night));
      if(i===0) { a[1]+=night*.37; a[2]+=.52*night; }
      if(i===0 && nave>.005) {
        a[0]=mix(a[0],5.49,nave); a[1]=mix(a[1],3.89,nave); a[2]=mix(a[2],.80,nave);
      }
      if(i===2 && peel>.003) a[1]+=.68*peel;
      let aim=center.slice();
      if(i>2) {
        aim[0]+=Math.sin(i*2.399)*.48*city;
        aim[2]+=Math.cos(i*2.399)*.45*city;
        aim[1]-=.30+.33*colour;
      }
      if(i===0) aim=blend(aim,[2.52,2.56,2.62],nave);
      const f=unit(minus(aim,a));
      const strength=Math.max(i===0?nave*.86:0,entry)*out*(.83+.24*kick)*(i>2?(.55+.35*growth):1.)*(i===0?1:1-.79*peel);
      const end=anchors[i];
      const joint=blend(a,end,.54);
      joint[1]+=(i===2?.37:(i%2===0?.34:.24))*(1-night*.43);
      src.push(...a,strength);
      axes.push(...f,i===2?.50:.59+city*.08);
      pins.push(...joint);
      arm.push(...end);
      if(i<3) {
        const axis=[0,2,1][i];
        const k=(a[axis]-center[axis])/a[axis];
        const point=a.map((n,j)=>n+(center[j]-n)/k);
        const x=i===0?point[2]:i===1?point[0]:(point[0]-point[2])*Math.SQRT1_2;
        const y=i===2?(-point[0]-point[2])*Math.SQRT1_2:point[1];
        const basic=[[.15,.095,.75,.77],[.013,.084,.88,.80],[-.34,0,1.29,.99]][i];
        const folded=[[-.044,.386,.81,.90],[.036,-.096,.81,.61],[-.206,-.019,1.27,.80]][i];
        const [dx,dy,rx,ry]=blend(basic,folded,morph);
        cone.push(x+dx/k,y+dy/k,k/rx,k/ry);
      }
    }
    return { center,count,src,axes,pins,arm,cone };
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
          let city=smooth((at-.342)/.064)*(1-smooth((at-.739)/.040))*(.66+.34*growth);
          let colour=smooth((at-.527)/.038)*(1-smooth((at-.637)/.041));
          let night=smooth((at-.886)/.099);
          let peel=smooth((at-.754)/.083)*(1-smooth((at-.894)/.056));
          let light=.16+.84*smooth((at-.025)/.17);
          let [eye,aim,lens]=shot(index,p);
          let nave=0, back=index===5&&eye[0]<0?1:0;
          let shatter=smooth((at-.777)/.055);
          const panel=index===5?smooth((p-.20)/.25)*(1-smooth((p-.83)/.17)):0;
          if(handoff?.kind==='5to6') {
            const hp=handoff.p, pull=smooth((hp-.30)/.59);
            nave=1-smooth((hp-.81)/.18);
            const head=shot(0,0);
            eye=blend([4.01,2.77,4.45],head[0],pull);
            aim=blend([0,2.24,4.09],head[1],pull);
            lens=mix(1.05,head[2],pull);
            clock=0; morph=0; city=0; colour=0; night=0; peel=0; shatter=0; light=.28; back=0;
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
          const width=Math.max(2,Math.round(Math.min(w,budget,large?1304:budget)));
          const height=Math.max(2,Math.round(h*width/w));
          const atlas=Math.min(atlasByQuality[quality]||atlasByQuality.full,large?180:218);
          const resolveW=Math.min(w,large?1680:1920), resolveH=Math.max(2,Math.round(h*resolveW/w));
          const buffered=resolveW<w;
          maps.resize(atlas*3,atlas*3); material.resize(width,height);
          volume.resize(Math.ceil(width/3),Math.ceil(height/3));
          if(buffered) image.resize(resolveW,resolveH);
          const base=[.950,.906,.810], red=[.775,.257,.142];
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
            'uLamp','uAim','uJoint','uAnchor','uConeA','uCenter','uStage','uMusic','uClock','uNight','uPeel','uNave','uBack',
            'uPanel','uShatter','uCount','uEye','uForward','uRight','uUp','uRes','uLens',
          ]) prog.u[key] ??= null;
          const casts=ctx.settings?.shadows!==false;
          if(casts) { maps.bind(); use(shadow); G.drawFullscreen(); }
          material.bind(); use(scene);
          bind(maps.texture,0,scene.u.uMaps);
          const plate=handoff?.source;
          bind(plate||maps.texture,1,scene.u.uNavePrint);
          gl.uniform1i(scene.u.uHasPrint,plate?1:0);
          gl.uniform1f(scene.u.uMapSize,atlas);
          gl.uniform3fv(scene.u.uPaper,paper); gl.uniform3fv(scene.u.uWash,ink);
          gl.uniform1i(scene.u.uCast,casts?1:0);
          gl.uniform1i(scene.u.uSteps,quality==='tile'?39:quality==='mini'?47:67);
          G.drawFullscreen();
          volume.bind(); use(haze); bind(material.texture,0,haze.u.uScene); G.drawFullscreen();
          gl.bindFramebuffer(gl.FRAMEBUFFER,buffered?image.fbo:opts.outFbo||null);
          gl.viewport(0,0,resolveW,resolveH);
          gl.useProgram(present.p);
          bind(material.texture,0,present.u.uScene); bind(volume.texture,1,present.u.uHaze);
          gl.uniform2f(present.u.uTexel,1/volume.width,1/volume.height);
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
