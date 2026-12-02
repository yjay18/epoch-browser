/*
 * Paradox V — Fractal Cathedral. All the stone and glass is implicit geometry.
 * The water is the threshold of a second, inverted copy of the building.
 */
(() => {
  'use strict';

  // Boundaries are expressed in the 360-beat score. Faster reviews keep every cue.
  const chapters = ['dawn', 'nave', 'vault', 'rose', 'crossing', 'mirror', 'capital', 'night'];
  const boundaries = [0, 38, 89, 134, 180, 218, 263, 309, 360];
  function cue(beat, duration) {
    const position = Math.max(0, Math.min(360, 360 * beat / duration));
    let index = 0;
    while (index < chapters.length - 1 && position >= boundaries[index + 1]) index++;
    return { index, name: chapters[index], progress: (position - boundaries[index]) / (boundaries[index + 1] - boundaries[index]) };
  }

  const stairA = 5, stairC = 2, stairEl = .76;
  const steps = [];
  let x = 0, z = 0;
  for (const [dx, dz, count] of [[1, 0, stairA], [0, 1, stairA], [-1, 0, stairC], [0, -1, stairC]]) {
    for (let i = 0; i < count; i++) {
      steps.push([x, z, dx, dz]);
      x += dx;
      z += dz;
    }
  }
  const rise = (stairA - stairC) * Math.SQRT2 * Math.tan(stairEl) / steps.length;
  const stairs = { a: stairA, c: stairC, el: stairEl, steps, rise };

  if (typeof module !== 'undefined' && module.exports) module.exports = { chapters, cue, stairs };
  if (typeof DotViz === 'undefined') return;

  DotViz._paradoxStairs = stairs;

  const { clamp, lerp } = DotViz.util;
  const smooth = (p) => { const x = clamp(p); return x * x * (3 - 2 * x); };
  const shared = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform vec2 uRes;
uniform vec3 uEye, uForward, uRight, uUp, uSun, uAir;
uniform vec4 uMusic;
uniform float uLens, uTime, uNight, uDive, uRose, uPower, uFocus, uGrowth, uOrtho, uAscend, uRoseLift, uRoseRadius, uRoseGear, uStair, uPortalMove;
uniform int uWorld;
const float PI = 3.14159265, TAU = 6.28318531, FAR = 96.;
const float BAY = 6., PIER = 4., SPRING = 12.2;
float sq(float a) { return a*a; }
float repeat(float x, float period) { return x-period*floor(x/period+.5); }
float hash(vec2 p) {
  vec3 q=fract(vec3(p.xyx)*.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float arch(vec2 p, float w, float h) {
  // A pair of intersecting circular arcs, tangent to the jambs at the spring line.
  vec2 q=vec2(abs(p.x)+w*.46,max(p.y,0.)*(w*1.385/h));
  return (length(q)-w*1.46)*min(1.,h/(w*1.385));
}
float box(vec3 p, vec3 b) {
  vec3 q=abs(p)-b;
  return max(q.x,max(q.y,q.z));
}
vec2 nearest(vec2 a,vec2 b) { return a.x<b.x?a:b; }
vec3 lensOffset(vec2 uv) {
  vec2 q=(uv-.5)*vec2(uRes.x/uRes.y,1.);
  return q.x*uRight+q.y*uUp;
}
vec3 ray(vec2 uv) {
  return normalize(uForward+uLens*(1.-uOrtho)*lensOffset(uv));
}
float surfaceT(vec3 origin,vec3 rd) {
  float t=-origin.y/(rd.y+1e-8);
  return t>0.?t:1e4;
}
vec2 ripple(vec2 p,float eyeZ) {
  float radius=length(p-vec2(.3,eyeZ+9.));
  float waves=sin(radius*8.6-uTime*4.2)*exp(-radius*.17)*(.0007+.004*uMusic.x);
  return vec2(sin(p.y*8.9+p.x*.9+uTime*1.6)+sin(p.x*11.+p.y*2.7-uTime),cos(p.y*7.9+uTime*1.53))*.00055+waves;
}
vec3 path(vec3 origin,vec3 rd,float t,float water,vec2 bend) {
  vec3 p=origin+rd*t;
  p.xz+=bend*max(0.,t-water);
  p.y=abs(p.y);
  return p;
}

bool portalCamera(vec2 uv, inout vec3 origin, inout vec3 direction) {
  if(uWorld!=2 || direction.z<=.015) return false;
  float contact=(28.92-origin.z)/direction.z;
  vec3 at=origin+direction*contact;
  float opening=max(arch(vec2(at.x,at.y-4.92),.472,.847),4.12-at.y);
  if(contact<=0. || opening>=-.012) return false;
  // As the niche fills the screen the entrance rays become the night
  // chapter's opening camera. They continue through the same scaled world.
  vec3 closeRay=normalize(vec3(at.x*.88,.12+(at.y-4.63)*.90,1.));
  vec2 q=(uv-.5)*vec2(uRes.x/uRes.y,1.);
  float pitch=(4.8-1.33)/13.4;
  vec3 forward=normalize(vec3(0.,pitch,1.));
  vec3 up=vec3(0.,forward.z,-forward.y);
  vec3 fullRay=normalize(forward+1.25*(q.x*vec3(1.,0.,0.)+q.y*up));
  direction=normalize(mix(closeRay,fullRay,smoothstep(.22,.88,uPortalMove)));
  origin=mix(vec3(at.x*1.697,.94,26.8),vec3(0.,1.33,55.),uPortalMove);
  return true;
}
`;

  const sceneFS = shared + `
uniform vec3 uTint, uGlassTint;
uniform int uSteps;
uniform float uDoor;

vec2 sector(vec2 p, float n) {
  float a=atan(p.y,p.x);
  float b=repeat(a,TAU/n);
  return length(p)*vec2(cos(b),sin(b));
}
float border(float d,float depth,float width) {
  return max(abs(d)-width,depth);
}
float roundRib(float a,float b,float radius) {
  return length(vec2(a,b))-radius;
}
float mould(float d,float z) {
  // A roll and two slim fillets around each stone ring.
  return min(length(vec2(d,z))-.12,
    min(length(vec2(d-.16,z-.018))-.068,length(vec2(d+.16,z-.018))-.054));
}
float foil(vec2 p,float r) {
  vec2 q=sector(p,5.);
  return min(abs(length(q-vec2(r*.60,0.))-r*.45),abs(length(p)-r*1.11));
}
float tracery(vec2 p,float w,float h,float z,float detail) {
  // Fold a sequence of nested foils along the parent curve. The radial bound
  // confines every opening to the stone arch instead of dropping a jamb.
  vec2 q=vec2(abs(p.x)+w*.46,max(0.,p.y)*(w*1.385/h));
  float r=length(q), a=atan(q.y,q.x);
  float tile=.272;
  float r0=w*1.46;
  float d=100.;
  for(int j=0;j<4;j++) {
    float a0=repeat(a+.022,tile);
    float size=tile*r0*.465;
    vec2 l=vec2(r*cos(a0)-r0+size*.50,r*sin(a0));
    float lobe=length(l)-size*.74;
    float rib=abs(lobe)-max(.012,size*.061);
    d=min(d,length(max(vec2(rib,z-.022),0.))+min(max(rib,z-.022),0.));
    if(float(j)+.5>detail) break;
    r0-=size*.61;
    tile*=.505;
  }
  return max(d,max(-p.y+.39,abs(p.x)-w-.11));
}
float column(vec3 p,float spring) {
  vec2 q=p.xz;
  float r=length(q);
  float body=max(r-.332,p.y-spring);
  if(r<.91) {
    vec2 ab=abs(q);
    float shafts=min(length(ab-vec2(.34,.28))-.20,length(vec2(max(ab.x,ab.y)-.515,min(ab.x,ab.y)))-.168);
    body=max(min(body,shafts),p.y-spring);
    float baseR=.55-.095*smoothstep(.10,.56,p.y)+.020*cos(p.y*44.);
    if(p.y<.65) body=min(body,max(max(ab.x,ab.y)-baseR,p.y-.57));
    float cap=p.y-spring;
    float rim=.473+max(0.,cap)*.18+.017*cos(cap*63.);
    body=min(body,max(abs(cap-.18)-.35,r-rim));
  }
  return body;
}

vec2 rosePattern(vec2 q,float radius) {
  vec2 p=q/radius;
  float r=length(p);
  vec2 fan=sector(p,8.);
  float a=length(fan-vec2(.686,0.));
  vec2 gap=sector(vec2(.92388*p.x+.38268*p.y,-.38268*p.x+.92388*p.y),8.)-vec2(.831,0.);
  vec2 mid=sector(vec2(.92388*p.x+.38268*p.y,-.38268*p.x+.92388*p.y),8.)-vec2(.466,0.);
  float g=length(gap), m=length(mid);
  vec2 flower=p/.340;
  float ring=abs(r-.953)-.030;
  if (r<.350) ring=min(ring,abs(r-.340)-.019);
  else if (a<.264) {
    flower=(fan-vec2(.686,0.))/.245;
    ring=min(ring,abs(a-.245)-.018);
  } else if (g<.116) {
    flower=gap/.105;
    ring=min(ring,abs(g-.105)-.009);
  } else if (m<.104) {
    flower=mid/.086;
    ring=min(ring,abs(m-.086)-.008);
  } else {
    return vec2(min(ring,min(min(abs(a-.245)-.018,abs(g-.105)-.009),abs(m-.086)-.008))*radius,.18);
  }
  float f=length(flower);
  vec2 blade=sector(flower,f>.43?16.:8.);
  float petal=abs(length(vec2((blade.x-.53)*.64,blade.y*2.75))-.247);
  float bud=abs(length(sector(blade-vec2(.802,0.),5.)-vec2(.084,0.))-.061);
  float spoke=max(max(.155-f,f-.92),abs(blade.y)-.018);
  float line=min(min(petal*.67-.008,bud-.018),min(spoke,abs(f-.153)-.024));
  float scale=r<.350?.340:a<.264?.245:g<.116?.105:.086;
  return vec2(min(ring,line*scale)*radius, f);
}

vec2 arcade(vec3 p) {
  float x=abs(p.x), z=repeat(p.z,BAY), h=p.y;
  float along=abs(z), openingZ=repeat(z-3.,BAY);
  float colX=x-PIER;
  float pierBound=max(abs(colX),along)-.73;
  vec2 res=vec2(60.,1.);

  // The middle wall is cut by a full arcade, triforium and clerestory.
  float face=abs(colX)-.20;
  float low=arch(vec2(openingZ,h-4.45),2.64,3.66);
  float high=arch(vec2(openingZ,h-11.74),2.28,2.24);
  float trif=arch(vec2(repeat(z,1.20),h-8.94),.44,.52);
  float wall=max(max(face,h-14.24),max(-low,max(-max(high,9.54-h),-max(trif,8.35-h))));
  res=vec2(wall,1.);
  float frame=max(abs(colX)-.40,abs(low)-.22);
  res=nearest(res,vec2(frame,2.));
  if(abs(low)<.72 && abs(colX)<1.07) {
    res=nearest(res,vec2(mould(low-.064,abs(colX)-.49),2.));
    res=nearest(res,vec2(mould(low-.21,abs(colX)-.33),2.));
  }
  if(h>4.1 && h<8.4 && low<.15 && abs(colX)<.94) {
    float lace=tracery(vec2(openingZ,h-4.68),2.60,3.66,abs(colX)-.18,1.+3.*uGrowth);
    res=nearest(res,vec2(lace,3.));
  }
  // Slim lancets and a quatrefoil set into the clerestory.
  if (h>8.85 && res.x>-.06) {
    float upper=max(high,9.62-h);
    float pane=max(upper,abs(colX)-.067);
    float mullion=max(abs(abs(openingZ)-.83)-.066,h-12.43);
    float lancets=border(arch(vec2(repeat(openingZ,1.52),h-11.52),.68,1.04),abs(colX)-.17,.063);
    float crown=foil(vec2(openingZ,h-12.76),.63)-.049;
    float sash=max(max(upper,min(min(mullion,crown),lancets)),abs(colX)-.18);
    res=nearest(res,vec2(pane,4.));
    res=nearest(res,vec2(sash,3.));
    float bands=min(abs(h-8.23)-.078,min(abs(h-9.46)-.071,abs(h-9.63)-.049));
    res=nearest(res,vec2(max(abs(colX)-.43,bands),2.));
    res=nearest(res,vec2(border(upper,abs(colX)-.37,.112),2.));
  }

  if(pierBound<res.x && h<13.2) res=nearest(res,vec2(column(vec3(colX,h,z),4.45),2.));
  // Engaged shafts continue up to the spring of the high vault.
  float shaft=max(max(length(vec2(colX+.28,z))-.17,h-12.75),3.88-h);
  res=nearest(res,vec2(shaft,2.));

  if (res.x>max(11.04-h,x-4.8)) {
    float vault=arch(vec2(x,h-SPRING),PIER,5.75);
    float yOnly=SPRING-h;
    float skin=max(max(abs(vault-.16)-.14,yOnly-.03),x-PIER-.20);
    res=nearest(res,vec2(skin,1.));
    float transverse=max(roundRib(vault+.035,along*.73,.135),yOnly);
    float ridge=max(x-.065,abs(h-17.90)-.085);
    // Ogives run from corner piers to the crown of the bay. The smaller
    // tiercerons split the span in projection and share its keystone.
    float zz=3.-along;
    float diag=abs(zz-x*.75);
    float branch=abs(zz-x*(.17+.38*smoothstep(.02,3.9,x)));
    float shortBranch=abs(zz-(3.-x*(.17+.29*smoothstep(.02,3.9,x))));
    float ribs=min(transverse,min(ridge,max(roundRib(vault+.13,diag*.69,.111),yOnly)));
    ribs=min(ribs,max(roundRib(vault+.095,min(branch,shortBranch)*.65,.072),yOnly));
    if(uGrowth>.05) {
      float opening=(.59+x*.58);
      float fan=abs(repeat((zz-.12*x*x)/opening,.56))*opening*.55;
      if(uGrowth>.78) fan=min(fan,abs(repeat((zz+.075*x*x)/opening+.13,.45))*opening*.43);
      float lierne=max(roundRib(vault+.061,fan,.021+.025*uGrowth),yOnly+.55);
      ribs=min(ribs,lierne);
    }
    float boss=length(vec3(x*.9,h-17.65,zz))-.23;
    ribs=min(ribs,boss);
    if(uWorld==3 && abs(p.z-37.)<3.6 && x<3.8) {
      vec2 leaf=sector(vec2(p.x,p.z-37.),8.);
      float frill=abs(length(vec2((leaf.x-1.10)*.80,leaf.y*2.34))-.811);
      float wire=min(frill,abs(leaf.y-(.03+.111*sq(leaf.x)))*.78);
      float rose=abs(length(leaf)-(.39+.041*cos(leaf.y*9.)));
      float canopy=roundRib(vault+.15,min(wire,rose),.078);
      ribs=min(ribs,max(canopy,length(leaf)-2.87));
    }
    res=nearest(res,vec2(ribs,3.));
  }

  if(res.x>5.02-x) {
    vec2 q=vec2(openingZ,h-4.9);
    float outer=arch(q,2.30,2.55);
    float cut=max(outer,1.18-h);
    float exterior=max(max(abs(x-7.75)-.21,h-8.72),-cut);
    res=nearest(res,vec2(exterior,1.));
    res=nearest(res,vec2(max(cut,abs(x-7.75)-.046),4.));
    float frameOuter=border(cut,abs(x-7.68)-.27,.14);
    float mullions=max(max(cut,min(abs(openingZ),abs(abs(openingZ)-.96))-.042),abs(x-7.75)-.17);
    res=nearest(res,vec2(min(frameOuter,mullions),3.));
    float sideRoof=arch(vec2(x-5.88,h-5.82),2.12,2.44);
    float cover=max(max(abs(sideRoof-.16)-.15,5.75-h),abs(x-5.88)-2.20);
    res=nearest(res,vec2(cover,1.));
    float web=min(along,abs(3.-along-abs(x-5.88)*1.45));
    res=nearest(res,vec2(max(max(abs(sideRoof)-.092,web-.10),5.72-h),2.));
  }
  return res;
}

vec2 narthex(vec3 p) {
  float z=abs(p.z);
  float d=arch(vec2(p.x,p.y-4.75),2.88,5.02);
  float bound=max(z-.35,max(abs(p.x)-4.24,p.y-13.));
  float face=max(bound,-d);
  float ring=mould(d-.03,z-.37);
  float inner=mould(d+.25,z-.24);
  vec2 res=vec2(face,1.);
  res=nearest(res,vec2(min(ring,inner),2.));
  if(p.y>5.1 && p.y<10. && abs(p.x)<3.05 && z<1.6) {
    // The foils stay attached to the intrados; they don't extend to the floor.
    vec2 q=vec2(abs(p.x)+1.32,(p.y-4.75)*.794);
    float a=atan(q.y,q.x);
    float b=repeat(a,.211);
    vec2 m=length(q)*vec2(cos(b),sin(b))-vec2(4.01,0.);
    float dfoil=max(abs(length(m)-.45)-.066,d-.13);
    dfoil=min(dfoil,max(abs(length(sector(m,3.)-vec2(.21,0.))-.091)-.031,d+.15));
    res=nearest(res,vec2(max(dfoil,z-.24),3.));
  }
  return res;
}

vec2 roseWall(vec3 p) {
  vec2 q=p.xy-vec2(0.,uRoseLift);
  float z=abs(p.z-uRose);
  float r=length(q);
  if(uRoseRadius<3.99 || uRoseGear>=0.) {
    float ring=mould(r-uRoseRadius,z-.075);
    float disk=max(r-uRoseRadius+.025,z-.056);
    return nearest(vec2(ring,3.),vec2(disk,5.));
  }
  float blank=max(z-.53,max(abs(p.x)-4.38,p.y-16.));
  float lancet=arch(vec2(p.x,p.y-6.92),3.99,7.63);
  blank=max(blank,4.02-r);
  vec2 res=vec2(blank,1.);
  float casing=min(mould(lancet,z-.57),min(mould(r-3.98,z-.56),mould(r-4.17,z-.51)));
  res=nearest(res,vec2(casing,2.));
  // A continuously bounded pane eliminates intermittent hits at the narrow
  // radial grooves. Its carved leads are shaded in glass() at the same plane.
  res=nearest(res,vec2(max(r-4.02,z-.14),5.));
  return res;
}

vec2 crossing(vec3 p) {
  // The open cloister turns 90 degrees on its transept. Side branches repeat
  // the same plan at .38 scale and attach to their parent at the next bay.
  vec2 xz=abs(p.xz);
  vec2 q=vec2(min(xz.x,xz.y),max(xz.x,xz.y));
  float h=p.y;
  float depth=1.;
  float d=80., fine=80.;
  for(int i=0;i<4;i++) {
    float side=abs(q.x-3.25*depth);
    float z=repeat(q.y-3.25*depth,4.5*depth);
    float a=arch(vec2(z,h-4.1*depth),1.94*depth,2.58*depth);
    float coping=abs(h-7.15*depth);
    float wall=max(max(side-.20*depth,h-7.2*depth),max(-a,3.02*depth-q.y));
    float extent=i==0?0.:q.y-11.1*depth;
    d=min(d,max(wall,extent));
    fine=min(fine,max(max(border(a,side-.29*depth,.078*depth),3.10*depth-q.y),extent));
    fine=min(fine,max(max(max(side-.30*depth,coping-.115*depth),3.15*depth-q.y),extent));
    vec2 node=vec2(side,abs(z)-2.25*depth);
    float pier=length(node)-.36*depth;
    d=min(d,max(max(max(pier,h-7.32*depth),3.0*depth-q.y),extent));
    float finial=max(max(abs(node.x),abs(node.y))-.46*depth,abs(h-7.31*depth)-.18*depth);
    fine=min(fine,max(max(finial,2.92*depth-q.y),extent));
    float rib=arch(vec2(q.x,h-4.18*depth),3.15*depth,3.31*depth);
    float guide=min(abs(abs(z)-1.96*depth),abs(abs(z)-q.x*.47));
    float spacing=repeat(q.y-3.1*depth,9.*depth);
    float vaulting=max(roundRib(rib,guide*.64,.098*depth),abs(spacing)-2.62*depth);
    fine=min(fine,max(max(vaulting,3.03*depth-q.y),extent));
    vec2 center=q/depth;
    vec2 tracery=sector(center,8.);
    float fillet=min(abs(tracery.y),abs(length(vec2((tracery.x-1.66)*.71,tracery.y*1.6))-1.02));
    float lantern=max(fillet*depth-.054*depth,
      max(abs(h-7.18*depth)-.073*depth,max(center.x,center.y)*depth-3.15*depth));
    fine=min(fine,lantern);
    q=abs(q-vec2(8.9,8.9)*depth);
    q=vec2(min(q.x,q.y),max(q.x,q.y));
    depth*=.38;
    if(min(d,fine)<h-8.0*depth) break;
  }
  return nearest(vec2(d,1.),vec2(fine,3.));
}

vec2 capital(vec3 p) {
  vec3 q=p-vec3(0.,5.04,30.);
  float taper=mix(.92,1.36,smoothstep(-1.03,1.00,q.y));
  vec2 corner=abs(q.xz);
  float face=max(corner.x,corner.y)*.86+min(corner.x,corner.y)*.36;
  float niche=arch(vec2(q.x,q.y+.12),.51,.91);
  float aperture=max(niche,-q.y-.94);
  float head=max(max(face-taper,abs(q.y)-1.04),-aperture);
  float plinth=max(face-1.41+.024*cos(q.y*43.),abs(q.y-1.08)-.23);
  float ledge=max(face-1.05+.028*cos(q.y*39.),abs(q.y+1.02)-.14);
  float stem=min(length(vec2(abs(q.x)-.44,abs(q.z)-.39))-.35,length(q.xz)-.70);
  stem=max(stem,q.y+.90);
  float neck=max(abs(q.y+1.31)-.22,stem-.085);
  vec2 res=vec2(min(min(head,plinth),min(ledge,min(stem,neck))),1.);
  if(q.y>-.99 && q.y<1.03) {
    float front=abs(q.z+(taper-abs(q.x)*.36)/.86);
    float rim=max(max(abs(niche)-.067,front-.16),-q.y-.96);
    float frame=max(max(abs(niche-.141)-.045,front-.18),-q.y-.95);
    vec2 leaf=vec2(abs(q.x),q.y);
    float stalk=abs(leaf.x-(.55+.45*sq(leaf.y+.60)));
    float vine=roundRib(stalk,front*.51,.056);
    float fr=repeat(leaf.y,.28);
    float branch=leaf.x-(.55+.45*sq(leaf.y+.60));
    vec2 leafShape=vec2(branch-.11,fr+branch*.55);
    float petal=length(leafShape*vec2(1.03,1.58))-.123;
    float petalRelief=max(petal,front-(.045+.059*exp(-sq(leafShape.y*13.))));
    float vein=max(abs(leafShape.y)-.010,petal);
    float spiralR=length(leaf-vec2(.91,.70));
    float spiralA=atan(leaf.y-.70,leaf.x-.91);
    float curl=roundRib(abs(spiralR-.12-.032*spiralA),front*.77,.041);
    float flour=min(min(vine,max(petalRelief,-vein-.012)),curl);
    float trefoil=max(foil(q.xy-vec2(0.,.86),.137)-.024,front-.12);
    res=nearest(res,vec2(min(min(rim,frame),min(flour,trefoil)),3.));
  }
  return res;
}

vec2 map(vec3 p) {
  if(uWorld==1) return crossing(p);
  vec2 a=arcade(p);
  if(uWorld==4 && uAscend>.01) {
    // The roof opens above the landing as the lens cranes upward.
    float room=box(p-vec3(0.,20.,94.),vec3(uAscend*11.8,20.,uAscend*12.7));
    a.x=max(a.x,-room);
  }
  if(uWorld==4 && uStair>.0 && max(abs(p.z-94.)-4.2,abs(p.x)-4.2)<a.x) {
    // Act I consumes these same dimensions for its orthographic landing.
    vec3 q=vec3(p.z-91.5,p.y-4.43+(1.-uStair)*8.55,p.x+2.5);
    float stair=min(box(q-vec3(2.5,-2.80,2.5),vec3(3.45,.20,3.45)),
      min(box(q-vec3(2.5,-3.35,2.5),vec3(4.05,.35,4.05)),box(q-vec3(2.5,-4.,2.5),vec3(3.1,.30,3.1))));
    stair=min(stair,box(q-vec3(2.5,-3.66,2.5),vec3(4.11,.065,4.11)));
    if(box(q-vec3(2.5,.4,2.5),vec3(3.1,3.7,3.1))<a.x) {
      ${steps.map(([x,z],i) => {
        const top=i*rise+.09;
        return `stair=min(stair,box(q-vec3(${x.toFixed(2)},${((top-2.6)/2).toFixed(4)},${z.toFixed(2)}),vec3(.503,${((top+2.6)/2).toFixed(4)},.503)));
      `;
      }).join('')}
    }
    a=nearest(a,vec2(stair,6.));
  }
  if(uDoor>.5 && abs(p.z)-.88<a.x) a=nearest(a,narthex(p));
  if(uRose<500. && abs(p.z-uRose)-.9<a.x) a=nearest(a,roseWall(p));
  if(uWorld==2 && max(abs(p.x),abs(p.z-30.))-1.82<a.x) a=nearest(a,capital(p));
  return a;
}
vec2 field(vec3 p,bool miniature) {
  if(!miniature || uPortalMove>.95) return map(p);
  vec2 hit=arcade(p);
  if(abs(p.z-38.)-.88<hit.x) hit=nearest(hit,narthex(p-vec3(0.,0.,38.)));
  if(abs(p.z-47.2)-.59<hit.x) {
    vec2 inset=narthex((p-vec3(0.,0.,47.2))/.67);
    hit=nearest(hit,vec2(inset.x*.67,inset.y));
  }
  return hit;
}
vec3 normal(vec3 p,float e,bool miniature) {
  vec2 k=vec2(e,-e);
  return normalize(k.xyy*field(p+k.xyy,miniature).x+k.yyx*field(p+k.yyx,miniature).x+
    k.yxy*field(p+k.yxy,miniature).x+k.xxx*field(p+k.xxx,miniature).x);
}
float mortar(vec2 p,float scale,float width) {
  vec2 q=p*scale;
  q.x+=mod(floor(q.y),2.)*.5;
  vec2 e=abs(fract(q+.0)-.5);
  return smoothstep(.5-width,.5,max(e.x,e.y));
}
vec3 glass(vec3 p,float material, float t) {
  vec2 q=material>4.5?p.xy:vec2(p.z,p.y);
  vec2 bend=vec2(sin(q.y*13.+sin(q.x*7.)),sin(q.x*14.+sin(q.y*10.)));
  vec2 tile=vec2(q.x+.34*q.y,q.y-.48*q.x)*vec2(7.5,10.)+bend*.24;
  vec2 cell=floor(tile);
  float h=hash(cell);
  float lead=smoothstep(.38,.49,max(abs(fract(tile.x)-.5),abs(fract(tile.y)-.5)));
  lead*=1.-smoothstep(35.,75.,t);
  vec3 amber=vec3(1.,.51,.13), cobalt=vec3(.067,.27,.87);
  vec3 ruby=vec3(.88,.09,.13), jade=vec3(.12,.62,.40);
  vec3 jewel=h<.22?ruby:h<.48?cobalt:h<.63?jade:amber;
  float body=.25+.54*noise(tile*1.71)+.18*noise(q*74.);
  if(material>4.5) {
    vec2 rose=p.xy-vec2(0.,uRoseLift);
    vec2 roseData=rosePattern(rose, uRoseRadius);
    float field=smoothstep(-.003,.039,roseData.x);
    float bevel=(1.-field)*exp(-abs(roseData.x+.019)*39.);
    float petal=roseData.y;
    float radial=length(rose)/uRoseRadius;
    jewel=mix(jewel,amber,.17+.39*(1.-smoothstep(.03,.83,petal)));
    if(radial>.91) jewel=mix(jewel,cobalt,.43);
    body*=.65+.70*pow(max(0.,sin(petal*3.48)),.7);
    body*=.94+.71*uPower+uMusic.x*.55;
    body*=.73+.27*cos(rose.x*1.21+rose.y*.15)+.15*noise(rose*2.);
    vec3 ribs=vec3(.043,.017,.007)+vec3(.24,.100,.029)*bevel*(.63+.37*noise(rose*7.));
    vec3 mosaic=mix(ribs,jewel*body*(1.-lead*.84),field) * mix(vec3(1),uGlassTint,.24);
    if(uRoseGear>=0.) {
      vec2 wheel=rose/uRoseRadius;
      float ring=smoothstep(.78,.82,radial)*(1.-smoothstep(.93,.99,radial));
      float tooth=smoothstep(.14,.37,cos(atan(wheel.y,wheel.x)*15.))*smoothstep(.93,.96,radial);
      float arm=(1.-smoothstep(.025,.070,abs(sector(wheel,4.).y)))*smoothstep(.12,.27,radial);
      vec3 brass=mix(vec3(.048,.019,.009),vec3(.83,.39,.11),max(max(ring,tooth),arm));
      brass+=vec3(.89,.076,.06)*(1.-smoothstep(.09,.23,radial));
      mosaic=mix(brass,mosaic,uRoseGear);
    }
    return mosaic;
  } else {
    jewel=mix(jewel,cobalt,.64+uNight*.17);
    body*=.47+.37*pow(max(0.,sin(q.x*2.35+q.y*2.1)),4.);
  }
  return mix(jewel,jewel*uGlassTint,.26)*body*(1.-lead*.84);
}
vec3 stone(vec3 p,vec3 n,float material,float t) {
  vec3 absN=abs(n);
  vec2 q=absN.x>.68?p.zy:absN.y>.68?p.xz:p.xy;
  float coarse=noise(q*.82+.6*material);
  float grain=noise(q*61.7), pits=noise(q*173.);
  float joints=mortar(q+vec2(.016*sin(q.y*13.8),.007*sin(q.x*20.8)),1.95,.020);
  if(material==2.) joints=min(joints,.20)+.49*smoothstep(.45,.497,abs(fract(p.y*1.44)-.5));
  if(uWorld==2 && length(p.xz-vec2(0.,30.))<1.78) joints*=.14;
  float blemish=.48+.40*coarse+.14*grain+.16*pits+.07*noise(q*5.2);
  vec3 limestone=mix(vec3(.32,.23,.133),vec3(.69,.53,.323),coarse*.71)*uTint;
  float sun=max(0.,dot(n,normalize(vec3(-.72,.59,-.34))));
  float narthexShade=uDoor>.5?mix(.38,1.,smoothstep(-2.,3.,p.z)):1.;
  float archLocal=arch(vec2(repeat(p.z-3.,BAY),p.y-4.45),2.64,3.66);
  float crevice=.70+.30*smoothstep(.04,.40,abs(archLocal+.08));
  float caustic=.45+.55*sq(cos((p.z+.28*p.x-.36*p.y)*.52));
  float sky=max(0.,dot(n,vec3(.41,.70,.38)));
  float bounce=max(0.,dot(n,vec3(.68,-.47,.38)));
  float floorLight=exp(-p.y*.29);
  float alcove=1.-smoothstep(4.2,7.4,abs(p.x));
  float arcadeOcclusion=.57+.43*abs(n.x);
  vec3 lit=vec3(.039,.065,.114)+uSun*sun*(.31+.46*caustic)*(1.-uNight*.87)*arcadeOcclusion
    +sky*mix(vec3(.19,.16,.12),vec3(.08,.19,.42),uNight)*(.35+.65*alcove)+bounce*vec3(.074,.115,.17)*(.76+.35*floorLight);
  float trim=material==3.?1.:material==2.?.31:0.;
  float glint=pow(max(0.,sin(p.z*.73+p.y*.47-uTime*6.)),22.)*uMusic.y;
  float polished=pow(max(0.,dot(n,normalize(vec3(-.66,.35,-.67)))),4.);
  vec3 gold=uSun*vec3(.61,.39,.17)*trim*polished*(.46+1.45*glint);
  vec3 c=(limestone*lit*blemish*(1.-.43*joints)*crevice+gold)*narthexShade;
  if(uWorld==1) c+=uSun*vec3(.40,.27,.12)*max(0.,dot(n,vec3(-.44,.86,-.25)))*(.37+.63*exp(-max(0.,p.x+5.)*.064));
  if(uWorld==2 && length(p.xz-vec2(0.,30.))<1.7)
    c+=uSun*vec3(.19,.109,.045)*sun*(.35+.65*noise(q*14.));
  if(uWorld==3 && p.y>13.3) {
    float z=p.z-37., r=length(vec2(p.x,z));
    vec2 f=sector(vec2(p.x,z),8.);
    float edge=abs(length(vec2(f.x-.34*r,f.y*2.2))-(.23+.40*r));
    float curve=abs(f.y-(.015+.108*sq(f.x)));
    float filigree=exp(-edge*23.)+exp(-abs(f.y)*38.)+exp(-curve*61.);
    vec2 l=sector(f-vec2(.70,0.),5.);
    float leaf=exp(-abs(length(l-vec2(.12,0.))-.081)*40.);
    float quilt=.38+.62*sq(cos(f.x*41.+f.y*29.)*sin(f.y*21.));
    c+=uSun*exp(-r*r*.156)*(.185+.73*filigree+.41*leaf)*(.55+.45*quilt);
  }
  if(uNight>.01 && trim>.01) {
    vec2 qn=vec2(p.y+abs(repeat(p.z,BAY))*.71,p.x+p.z*1.34);
    float along=material==2.? qn.x*17.9 : qn.y*23.1;
    float edge=1.-smoothstep(.033,.13,abs(archLocal-.035));
    float base=exp(-abs(p.y-.34)*31.);
    float alongBase=smoothstep(.40,.63,abs(repeat(p.z,BAY)));
    float line=material==2.?max(edge*smoothstep(4.0,4.49,p.y),base*(1.-alongBase)):.67;
    float across=p.x*23.8+p.y*17.6-p.z*11.2;
    float point=pow(.5+.5*cos(across),material==2.?4.:7.);
    float flame=pow(.5+.5*cos(along),20.)*point*line;
    float bounce=pow(.5+.5*cos(along),5.)*.037*line;
    float flicker=.85+.15*sin(uTime*5.2+floor(along/TAU)*.83);
    c+=vec3(1.61,.64,.19)*(flame*.95+bounce)*uNight*flicker*(.81+.55*glint);
  }
  return c;
}
void main() {
  vec3 rd=ray(v_uv);
  vec3 origin=uEye+lensOffset(v_uv)*13.9*uOrtho*max(1.,1.60*uRes.y/uRes.x);
  bool miniNave=portalCamera(v_uv,origin,rd);
  float water=surfaceT(origin,rd);
  vec2 bend=water<FAR?ripple((origin+water*rd).xz,origin.z)*(1.-uDive*.75):vec2(0);
  float depth=.07;
  vec2 hit=vec2(0.);
  bool found=false;

  // Nearby forms get subpixel termination, while the mist hides the coarser
  // far tracing. None of the samples or targets depends on a previous frame.
  for(int i=0;i<58;i++) {
    if(i>=uSteps || depth>FAR) break;
    vec3 p=path(origin,rd,depth,water,bend);
    hit=field(p,miniNave);
    if(hit.x<.006+depth*.00105) { found=true; break; }
    depth+=max(.012,hit.x*.94);
  }
  if(!found) depth=FAR;
  vec3 p=path(origin,rd,depth,water,bend);
  bool under=origin.y+rd.y*depth<0.;
  vec3 horizon=uAir*(.83+.28*exp(-abs(rd.y)*8.));
  float farGlow=exp(-abs(rd.x)*8.5-abs(rd.y)*5.);
  horizon+=mix(vec3(.043,.061,.071),vec3(.022,.067,.135),uNight)*farGlow;
  vec3 c=horizon;
  if(found) {
    float e=.004+.00058*depth;
    vec3 n=normal(p,e,miniNave);
    c=hit.y>3.5 && hit.y<6.?glass(p,hit.y,depth):stone(p,n,hit.y,depth);
    if(hit.y==6.) {
      vec3 q=vec3(p.z-91.5,p.y-4.43+(1.-uStair)*8.55,p.x+2.5);
      float side=max(abs(q.x-2.5),abs(q.z-2.5));
      float fascia=smoothstep(.031,.082,abs(fract(q.y*2.2+.22)-.5));
      vec3 dusk=vec3(.21,.158,.09)*(.34+.68*max(0.,dot(n,vec3(-.52,.71,-.39))));
      vec3 day=vec3(.60,.31,.16)*(.59+.77*max(0.,dot(n,vec3(-.5,.62,.48))));
      if(q.y< -2.61) day*=vec3(1.+smoothstep(3.1,4.05,side)*.24,.81,.72);
      if(q.y> -2.6) {
        float archSide=arch(vec2(repeat(abs(n.x)>.4?q.x:q.z,1.),q.y+1.57),.22,.38);
        day*=1.-(1.-smoothstep(-.02,.08,archSide))*smoothstep(-1.96,-1.89,q.y)*.34*(1.-abs(n.y));
        day*=.72+.28*fascia;
      }
      dusk+=uSun*.020*fascia;
      dusk*=1.-uNight*.41;
      c=mix(dusk,day,uAscend*.91);
    }
    float mist=1.-exp(-depth*(.024+.010*uMusic.w+.021*exp(-p.y*.19)));
    c=mix(c,horizon,mist*(hit.y==6.?.34:1.));
  }
  if(under) {
    vec3 teal=vec3(.16,.94,.88);
    c*=mix(vec3(.52,.67,.76),teal,uDive);
    c+=vec3(.004,.032,.039)*uDive;
  }
  if(water<depth && uAscend<.85) {
    vec2 w=(origin+rd*water).xz;
    float tile=mortar(w,1.02,.022);
    float fres=pow(max(0.,1.-abs(rd.y)),3.);
    float r=length(w-vec2(.3,origin.z+9.));
    float wave=pow(.5+.5*cos(r*10.-uTime*4.4),16.)*exp(-r*.37);
    vec3 pool=vec3(.009,.015,.022)*(1.-.70*tile)+vec3(.001,.028,.028)*uDive;
    float mirror=mix(.56,.96,fres);
    c=mix(pool,c,mix(mirror,.95,uDive));
    c=mix(c,horizon*vec3(.52,.67,.76),smoothstep(21.,86.,water)*(1.-uDive));
    c+=vec3(.36,.72,.69)*wave*(.006+uDive*.21+uMusic.x*.034);
  }
  if(miniNave) {
    float dwarf=1.-smoothstep(.24,.91,uPortalMove);
    float beam=exp(-sq((rd.x+.61*rd.y)*13.))*exp(-depth*.034);
    c=mix(c,vec3(.027,.073,.105),.15*dwarf)+uSun*.18*beam*dwarf;
    depth=mix(length(vec3(0.,5.04,28.92)-uEye),depth,smoothstep(.53,.96,uPortalMove));
  }
  if(uDive<.5 && uWorld!=1) {
    vec3 aerial=horizon*vec3(.76,.87,.96);
    float veil=smoothstep(29.,92.,depth)*exp(-abs(rd.x)*2.7-abs(rd.y)*3.1);
    c=mix(c,aerial,veil*.69);
  }
  if(uDive>.5) {
    float rippleLine=.005*sin(rd.x*18.+uTime*1.02)+.0016*cos(rd.x*43.-uTime*.43);
    float meniscus=exp(-abs(rd.y+uEye.y*.070-rippleLine)*420.);
    float presence=1.-smoothstep(.19,1.05,abs(uEye.y));
    c+=vec3(.17,.39,.39)*meniscus*presence;
  }
  o=vec4(clamp(c*.39,0.,1.),min(depth/FAR,1.));
}`;

  const volumeFS = shared + `
uniform sampler2D uScene;
uniform float uDoorFlag;
float rayTube(vec3 origin,vec3 rd,float stop,float gate,float offset,float width) {
  // Closest approach in the two coordinates perpendicular to a slanted
  // cylinder. The interval weight clips the analytic Gaussian to the hit.
  vec2 a=vec2((origin.x+.76*(origin.y-6.3)+.79+offset)/width,
    (origin.z+.42*origin.x-.21*origin.y-gate)/(.78+width*.48));
  vec2 v=vec2((rd.x+.76*rd.y)/width,(rd.z+.42*rd.x-.21*rd.y)/(.78+width*.48));
  float inv=1./max(.014,dot(v,v));
  float close=-dot(a,v)*inv;
  float sigma=sqrt(inv);
  float nearT=clamp(close,0.,stop);
  float clip=smoothstep(-1.6,.70,close/sigma)*smoothstep(-1.50,.72,(stop-close)/sigma);
  vec3 p=origin+rd*nearT;
  float visible=smoothstep(-7.6,-5.7,p.x)*(1.-smoothstep(4.5,7.5,p.x));
  return exp(-dot(a+v*nearT,a+v*nearT))*clip*sigma*exp(-nearT*.048)*visible;
}
void main() {
  vec3 rd=ray(v_uv), origin=uEye;
  portalCamera(v_uv,origin,rd);
  float depth=texture(uScene,v_uv).a*FAR;
  float stop=min(depth,80.);
  float period=18.;
  float first=floor((origin.z-9.)/period)*period+5.0;
  vec3 light=vec3(0);
  float water=surfaceT(origin,rd);
  // Continue the integration on the far side of the water plane.
  vec3 warm=uSun*(.155+.046*uMusic.x)*uPower;
  if(uDoorFlag>.5) warm*=1.41;
  bool submerged=origin.y<0.;
  vec3 nearOrigin=vec3(origin.x,abs(origin.y),origin.z);
  vec3 nearRay=vec3(rd.x,rd.y*(submerged?-1.:1.),rd.z);
  vec3 reflectionOrigin=origin+rd*min(stop,water);
  vec3 reflectionRay=vec3(rd.x,abs(rd.y),rd.z);
  vec3 teal=vec3(.064,.30,.34);
  vec3 nearColor=submerged?mix(warm*vec3(.36,.52,.67),teal,uDive):warm;
  vec3 farColor=submerged?warm:mix(warm*vec3(.37,.56,.67),teal,uDive);
  for(int i=0;i<6;i++) {
    float gate=first+period*float(i);
    if(uDoorFlag>.5 && gate<1.) continue;
    float key=rayTube(nearOrigin,nearRay,min(stop,water),gate,0.,.77);
    float split=rayTube(nearOrigin,nearRay,min(stop,water),gate+.62,.56,.235);
    light+=nearColor*(key+.37*split);
    if(water<stop) {
      float reflectTime=stop-water;
      float reflection=rayTube(reflectionOrigin,reflectionRay,reflectTime,gate,-.13,.82);
      light+=farColor*reflection*exp(-water*.052)*smoothstep(0.,3.5,reflectTime);
    }
  }
  if(uRose<500.) {
    vec2 q=(v_uv-.5)*vec2(uRes.x/uRes.y,1.);
    float r=length(q*vec2(1.,1.4));
    float spoke=pow(.5+.5*cos(atan(q.y,q.x)*16.+.12*sin(r*25.)),6.);
    float spill=exp(-r*4.4)*(.071+.085*spoke);
    vec3 spectral=mix(vec3(.12,.029,.08),vec3(.82,.43,.12),.65+.35*sin(q.x*11.+q.y*5.));
    light+=spectral*spill*uPower;
    light*=.76;
  }
  if(uWorld==3) {
    vec2 q=(v_uv-.5)*vec2(uRes.x/uRes.y,1.);
    float r=length(q);
    float halo=exp(-r*r*5.2);
    float spokes=pow(.5+.5*cos(atan(q.y,q.x)*12.+r*4.),6.);
    light+=uSun*halo*(.074+.028*spokes);
  }
  if(uWorld==4) light*=1.-uAscend*.85;
  if(uWorld==1) {
    vec2 q=v_uv-vec2(.15,.90);
    light+=uSun*exp(-length(q*vec2(1.35,1.))*5.2)*.28;
  }
  vec2 delta=1.75/uRes;
  vec3 highlights=texture(uScene,v_uv+delta).rgb+texture(uScene,v_uv-delta).rgb
    +texture(uScene,v_uv+vec2(delta.x,-delta.y)).rgb+texture(uScene,v_uv+vec2(-delta.x,delta.y)).rgb;
  light+=max(highlights*.25-.20,0.)*.50;
  vec2 dust=gl_FragCoord.xy*.91+vec2(uTime*.09,-uTime*.19);
  vec2 tile=floor(dust), st=fract(dust);
  float seed=hash(tile);
  float mote=exp(-sq(length(st-vec2(.18+.64*seed,.2+.6*hash(tile+7.)))*5.5));
  float spark=smoothstep(.957,.994,seed)*mote*(.35+.65*sq(sin(uTime*1.4+seed*170.)));
  light+=uSun*spark*min(.4,length(light))*(.26+.62*uMusic.z);
  o=vec4(clamp(light*.65,0.,1.),min(depth/FAR,1.));
}`;

  const presentFS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D uScene,uVolume;
uniform vec2 uSceneTexel,uVolumeTexel,uOut;
uniform float uFocus,uNight,uGlow;

vec3 grade(vec3 col) {
  col=max(col,0.);
  vec3 film=col*(2.51*col+.03)/(col*(2.43*col+.59)+.14);
  return pow(clamp(film,0.,1.),vec3(.4545));
}
void main() {
  vec4 scene=texture(uScene,v_uv);
  vec2 q=(v_uv-.5)*vec2(uOut.x/uOut.y,1.);
  vec2 pos=v_uv/uVolumeTexel-.5;
  vec2 f=fract(pos), start=(floor(pos)+.5)*uVolumeTexel;
  // Bilateral reconstruction keeps shafts behind the masonry that stopped them.
  vec4 a=texture(uVolume,start);
  vec4 b=texture(uVolume,start+vec2(uVolumeTexel.x,0.));
  vec4 c=texture(uVolume,start+vec2(0.,uVolumeTexel.y));
  vec4 d=texture(uVolume,start+uVolumeTexel);
  vec4 w=vec4((1.-f.x)*(1.-f.y),f.x*(1.-f.y),(1.-f.x)*f.y,f.x*f.y);
  w*=1./(1.+24.*abs(vec4(a.a,b.a,c.a,d.a)-scene.a));
  vec3 volume=(a.rgb*w.x+b.rgb*w.y+c.rgb*w.z+d.rgb*w.w)/max(.001,dot(w,vec4(1)));
  ivec2 pixel=ivec2(v_uv/uSceneTexel);
  vec4 solid=texelFetch(uScene,pixel,0);
  vec3 col=mix(scene.rgb,solid.rgb,smoothstep(.012,.065,abs(scene.a-solid.a))*.53)/.39;
  if(uFocus>0.) {
    float radius=clamp(abs(scene.a*96.-uFocus)/(2.2+scene.a*6.),0.,1.)*5.9;
    if(radius>.6) {
      vec3 blur=scene.rgb*2.;
      for(int i=0;i<8;i++) {
        float a=float(i)*.785398;
        vec2 shift=vec2(cos(a),sin(a))*uSceneTexel*radius;
        blur+=texture(uScene,v_uv+shift).rgb;
      }
      col=mix(col,blur/(10.*.39),smoothstep(.65,3.8,radius)*.91);
    }
  }
  vec3 glow=max(volume-.08,vec3(0.));
  col+=volume/.65+glow*glow*uGlow;
  float vignette=1.-.31*smoothstep(.24,1.07,length(q));
  col*=vignette*(1.-uNight*.15);
  o=vec4(grade(col),1.);
}`;

  // Eye and target are in architectural units. A pose also carries the lens,
  // roll, scene, water state, rose position, focus distance and doorway flag.
  function shot(index, p) {
    const S = smooth(p);
    switch (index) {
      case 0: {
        const z = lerp(-15.9, 1.0, Math.pow(p,1.67));
        return [[.22 * (1-S), 1.36 + .23 * S, z], [0, 4.65, z + 13.8], 1.26, 0, 0, 0, 600, 0, 1];
      }
      case 1: {
        const z = 1 + p * 35;
        return [[.66 * Math.sin(p * 4.1), 1.36 + .56 * S, z], [.28 * Math.sin(p * 5), 4.9 + p * .55, z + 13], 1.25, 0, 0, 0, 600, 0, 1];
      }
      case 2: {
        const z = lerp(36, 37.03, S);
        return [[.2 * (1-S), 1.92 + 4.9 * S, z], [0, lerp(4.2, 19.0, S), z + lerp(12, .09, S)], 1.25 + S * .53, .012 + .06 * S, 3, 0, 600, 0, 1];
      }
      case 3: {
        const z = 46.25 + 3.20 * S;
        return [[.31 * Math.sin(p * 3.1), 1.22 + .48 * S, z], [0, 3.24 + .33 * S, 58], 1.16, .025 * (1-S), 0, 0, 58, 0, 0];
      }
      case 4:
        return [[lerp(0, 8.9, S*S), lerp(31.3, 10.1, S), lerp(-1.8, 7.7, S*S)], [lerp(0, 8.9, S*S), 1.6, lerp(.1, 8.9, S*S)], 1.05, -.018 + .032 * S, 1, 0, 600, 0, 0];
      case 5: {
        const z = 7.9 + p * 18;
        return [[-.31 * (1-S), 1.6 - 4.1 * smooth((p-.11)/.83), z], [0, 2.16 - 4.7 * S, z + 17], 1.10, Math.PI * smooth((p-.51)/.49), 0, 1, 600, 0, 0];
      }
      case 6: {
        const z = lerp(23.6, 28.75, S);
        return [[lerp(-.73, 0, S), lerp(5.41, 4.68, S), z], [0, lerp(5.27, 4.69, S), 28.95 + .15 * S], .79 + .23 * S, -.026 * (1-S), 2, 0, 600, Math.max(.19, (28.91-z) + .36 * Math.sin(p*8.1)), 0];
      }
      default: {
        const z = 55 + p * 25;
        return [[.44 * Math.sin(p * 4), 1.33 + .33 * S, z], [.18 * Math.sin(p * 4), 4.8 + .18 * S, z + 13.4], 1.25, .028 * Math.sin(p * 5), 4, 0, 600, 0, 0];
      }
    }
  }

  const sunlight = [[1,.76,.45],[1,.82,.56],[1,.83,.50],[1,.61,.26],[1,.82,.49],[1,.43,.20],[1,.78,.49],[.36,.59,1.]];
  const air = [[.016,.031,.052],[.023,.041,.067],[.026,.041,.060],[.054,.031,.033],[.012,.045,.099],[.069,.026,.023],[.025,.046,.069],[.012,.028,.064]];
  const normalize = (v) => { const l = Math.hypot(...v); return v.map((a) => a / l); };
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const sceneBudget = { full: 1360, home: 880, mini: 490, tile: 288 };
  const displayFS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D uImage;
void main() { o=texture(uImage,v_uv); }`;

  (DotViz._paradoxActs = DotViz._paradoxActs || {}).act5 = {
    create(ctx) {
      const G = ctx.gl, gl = G.gl;
      function program(src) {
        const p = G.createFullscreenProgram(src), u = {};
        for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++) {
          const { name } = gl.getActiveUniform(p,i);
          u[name] = gl.getUniformLocation(p,name);
        }
        return { p,u };
      }
      const base=program(sceneFS), fog=program(volumeFS), resolve=program(presentFS), display=program(displayFS);
      const scene=G.createTarget(2,2,{ type:'byte' });
      const volume=G.createTarget(2,2,{ type:'byte' });
      const image=G.createTarget(2,2,{ type:'byte' });
      let W=2,H=2, beat=0, posed=null, kick=0, snare=0, hats=0, energy=0, growth=.48, lastCue=-1;
      const trace=[];
      return {
        resize(w,h) { W=w; H=h; },
        pose(spec) { posed=spec; },
        trace() { return trace.slice(); },
        get stats() { return { act: 5, beat: +beat.toFixed(2), chapter: chapters[lastCue] }; },
        isMorphing() { return false; },
        isReadyForExit() { return true; },
        prepareHandoff(kind,role) {
          if(role==='in') { beat=0; lastCue=-1; }
        },
        frame(audio,t,dt,opts={}) {
          const w=opts.outW||W, h=opts.outH||H, quality=ctx.quality || 'full';
          const bpm=clamp(audio.bpm||120,60,190);
          const duration=opts.durationBeats||(ctx.mode==='home'?480:360);
          if(!opts.handoff && !posed) beat+=dt*bpm/60;
          const state=cue(beat,duration);
          let index=posed ? Math.max(0,chapters.indexOf(posed.a)) : state.index;
          let progress=posed ? clamp(posed.p ?? (posed.at==null?.43:posed.at/16)) : state.progress;
          let camera=shot(index,progress);
          const portal=index===6?smooth((progress-.53)/.47):0;
          let night=index===7?1:index===6?smooth((progress-.69)/.31):0;
          let focus=camera[7]*(1-smooth((portal-.27)/.49)), ortho=0, ascend=0;
          let stair=index===7?smooth((progress-.64)/.34):0;
          let roseLift=index===3?5.20:7.16, roseRadius=4.02, roseGear=-1;
          const handoff=opts.handoff;
          if(handoff?.kind==='4to5' && handoff.role==='in') {
            const p=handoff.p, withdraw=smooth((p-.47)/.53);
            index=3;
            const dawn=shot(0,0);
            const mixVector=(a,b)=>a.map((v,i)=>lerp(v,b[i],withdraw));
            const aim=mixVector([0,7.16,-1.7],dawn[1]);
            camera=[mixVector([0,7.16,-12.1],dawn[0]),aim,lerp(1.27,dawn[2],withdraw),0,0,0,-1.7,0,1];
            roseGear=smooth((p-.25)/.30);
            roseLift=lerp(7.16,21.0,smooth((p-.64)/.345));
            roseRadius=lerp(4.02,.08,smooth((p-.78)/.22));
            if(p>.97) camera[6]=600;
            focus=0;
          }
          if(handoff?.kind==='5to1' && handoff.role==='out') {
            const p=handoff.p;
            const glide=smooth(p/.37), crane=smooth((p-.36)/.39);
            const endY=4.43+steps.length*rise*.3-1.2;
            const start=shot(7,1);
            const aim=start[1].map((v,i)=>lerp(v,[0,endY,94][i],glide));
            const staging=[0,5.9,84.8];
            const horizontal=Math.cos(stairEl)*Math.SQRT1_2*18;
            const high=[horizontal,endY+18*Math.sin(stairEl),94+horizontal];
            // Advance inside the nave before craning through the open bay.
            // An orbit from the first eye crosses the foreground arcade.
            const eye=start[0].map((v,i)=>lerp(lerp(v,staging[i],glide),high[i],crane));
            const distance=Math.hypot(...eye.map((v,i)=>v-aim[i]));
            stair=1;
            ascend=smooth((p-.11)/.44);
            ortho=smooth((p-.42)/.30);
            night=1-.60*ascend;
            camera=[eye,aim,lerp(1.25,13.9/distance,crane),start[3]*(1-glide),4,0,600,0,0];
            focus=0;
          }
          if(!posed && !handoff && lastCue!==index) {
            if(trace.length) trace.at(-1).end=t;
            trace.push({ t, end:-1, kind:'cathedral-cue', a:chapters[lastCue]||chapters[index], b:chapters[index], held:false, beats:duration*(boundaries[index+1]-boundaries[index])/360 });
            if(trace.length>32) trace.shift();
            lastCue=index;
          }
          if(posed) {
            const attack=audio.section==='drop'?.82:audio.section==='build'?.56:.26;
            kick=attack; snare=attack*.56; hats=attack*.58; energy=attack*.69;
            growth=audio.section==='drop'?1:audio.section==='build'?.76:.43;
          } else {
            kick=audio.kick?.hit ? audio.kick.strength : kick*Math.exp(-dt*9.5);
            snare=audio.snare?.hit ? audio.snare.strength : snare*Math.exp(-dt*5.5);
            hats=audio.hat?.hit ? audio.hat.strength : hats*Math.exp(-dt*3.9);
            energy=lerp(energy,.72*(audio.bass||0)+.28*(audio.level||0),1-Math.exp(-dt*2.5));
            growth=lerp(growth,audio.section==='drop'?1:audio.section==='build'?.76:.45,1-Math.exp(-dt*.95));
          }
          const intensity=(ctx.intensity||1)*(ctx.mode==='home'?.7:1);
          const clock=posed ? (posed.at ?? 7)+t*.15 : t;
          const power=lerp(index===0?.81:index===3?1.20:index===5?1.22:index===7?.94:1.04,.94,portal)+energy*intensity*.39;
          const [eye,target,lens,roll,world,dive,rose,,door]=camera;
          const large=w*h>3.2e6;
          const budget=sceneBudget[quality] || sceneBudget.full;
          // At UHD the draw-to-screen copy also has a cost. Keep the two
          // expensive lenses on their smaller budgets before reconstruction.
          const cap=index===4 ? (large?1008:1152) : index===6 ? (large?1088:1216) : large?1184:budget;
          const width=Math.max(2,Math.round(Math.min(w,budget,cap)));
          const height=Math.max(2,Math.round(h*width/w));
          scene.resize(width,height);
          volume.resize(Math.ceil(width/2),Math.ceil(height/2));
          const resolveW=Math.min(w,large?1472:1664), resolveH=Math.max(2,Math.round(h*resolveW/w));
          const upsample=resolveW<w;
          if(upsample) image.resize(resolveW,resolveH);
          const forward=normalize(target.map((v,i)=>v-eye[i]));
          const right=normalize(cross([0,1,0],forward));
          const up=cross(forward,right);
          const cs=Math.cos(roll), sn=Math.sin(roll);
          const rx=right.map((v,i)=>v*cs+up[i]*sn), ux=up.map((v,i)=>v*cs-right[i]*sn);
          const palette=ctx.palette;
          const tint=palette.id==='dot'?[1,1,1]:palette.rgb[2].map((v)=>.64+.47*v/255);
          const glassTint=palette.id==='dot'?[1,1,1]:palette.rgb[1].map((v)=>.56+.67*v/255);

          gl.disable(gl.DEPTH_TEST);
          gl.disable(gl.BLEND);
          gl.disable(gl.CULL_FACE);
          gl.disable(gl.SCISSOR_TEST);
          gl.colorMask(true,true,true,true);
          function bind(tex,slot,location) {
            gl.activeTexture(gl.TEXTURE0+slot);
            gl.bindTexture(gl.TEXTURE_2D,tex);
            gl.uniform1i(location,slot);
          }
          const entrance=handoff?.kind==='4to5' ? smooth((handoff.p-.70)/.30) : 0;
          const sun=sunlight[index].map((v,i)=>lerp(lerp(v,sunlight[0][i],entrance),sunlight[7][i],portal));
          const haze=air[index].map((v,i)=>lerp(lerp(lerp(v,air[0][i],entrance),air[7][i],portal),[.25,.12,.17][i],ascend*.7));
          function common(u) {
            gl.uniform2f(u.uRes,w,h);
            gl.uniform3fv(u.uEye,eye); gl.uniform3fv(u.uForward,forward);
            gl.uniform3fv(u.uRight,rx); gl.uniform3fv(u.uUp,ux);
            gl.uniform3fv(u.uSun,sun); gl.uniform3fv(u.uAir,haze);
            gl.uniform4f(u.uMusic,kick*intensity,snare*intensity,hats*intensity,energy*intensity);
            gl.uniform1f(u.uLens,lens); gl.uniform1f(u.uTime,clock);
            gl.uniform1f(u.uOrtho,ortho); gl.uniform1f(u.uAscend,ascend);
            gl.uniform1f(u.uRoseLift,roseLift); gl.uniform1f(u.uRoseRadius,roseRadius);
            gl.uniform1f(u.uRoseGear,roseGear);
            gl.uniform1f(u.uStair,stair); gl.uniform1f(u.uPortalMove,portal);
            gl.uniform1f(u.uNight,night); gl.uniform1f(u.uDive,dive);
            gl.uniform1f(u.uRose,rose); gl.uniform1f(u.uPower,power);
            gl.uniform1f(u.uGrowth,index===2 ? Math.max(.73,growth) : growth);
            gl.uniform1i(u.uWorld,world);
          }
          scene.bind();
          gl.useProgram(base.p);
          common(base.u);
          gl.uniform3fv(base.u.uTint,tint);
          gl.uniform3fv(base.u.uGlassTint,glassTint);
          gl.uniform1f(base.u.uDoor,door);
          gl.uniform1i(base.u.uSteps,quality==='tile'?34:quality==='mini'?42:large?48:index===4?50:58);
          G.drawFullscreen();

          volume.bind();
          gl.useProgram(fog.p);
          common(fog.u);
          gl.uniform1f(fog.u.uDoorFlag,index===0?1:0);
          bind(scene.texture,0,fog.u.uScene);
          G.drawFullscreen();

          gl.bindFramebuffer(gl.FRAMEBUFFER,upsample?image.fbo:opts.outFbo||null);
          gl.viewport(0,0,resolveW,resolveH);
          gl.useProgram(resolve.p);
          const u=resolve.u;
          bind(scene.texture,0,u.uScene);
          bind(volume.texture,1,u.uVolume);
          gl.uniform2f(u.uSceneTexel,1/width,1/height);
          gl.uniform2f(u.uVolumeTexel,1/volume.width,1/volume.height);
          gl.uniform2f(u.uOut,w,h);
          gl.uniform1f(u.uFocus,focus);
          gl.uniform1f(u.uNight,night);
          gl.uniform1f(u.uGlow,1.4+energy*1.75);
          G.drawFullscreen();
          if(upsample) {
            gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);
            gl.viewport(0,0,w,h);
            gl.useProgram(display.p);
            bind(image.texture,0,display.u.uImage);
            G.drawFullscreen();
          }
        },
        dispose() {
          scene.dispose(); volume.dispose(); image.dispose();
        },
      };
    },
  };
})();
