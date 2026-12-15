/*
 * Paradox II · Cosmic light and glass
 *
 * One rotating object in a distance field. The three lobes of the
 * trefoil are the axes of the blown glass. Closing their major radius
 * brings the facets together. Meridians emerge from the solid, level
 * with the tide, and leave the stone hanging over the still water.
 *
 * The six score cues remain knot, vault, fold, well, tide and drift.
 * Ripples follow kicks. The pearls lift from the sea, answer the hats
 * and wind back onto the thread. A drop can release a held change in
 * shape without advancing the camera or the geometry in one step.
 *
 * Sharpness stack: analytic pixel-cone anti-aliasing for thin glowing strands/rings/threads and fractal
 * seams, Halton sub-pixel ray jitter resolved through a 1920x1080 reprojected temporal super-resolution
 * pass (Catmull-Rom history + YCoCg variance clipping in reversible HDR space), two bloom levels, and an
 * edge-aware RCAS composite with tone mapping.
 *
 * `pose()` on the instance is a screenshot hook (hidden shots harness only).
 */
(function () {
  'use strict';
  const { clamp, lerp } = EpochViz.util;
  const TAU = Math.PI * 2;
  const FAR = 46;
  const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const sstep = (a, b, x) => ease((x - a) / (b - a));

  const HEAD = '#version 300 es\nprecision highp float;\nin vec2 v_uv;\nout vec4 o;\n';

  // Halton(2, 3) 8-point sub-pixel jitter sequence (deterministic, centred on 0).
  const HALTON = [
    [0.0, 0.0], [-0.25, -0.166667], [0.25, 0.166667], [-0.375, -0.388889],
    [0.125, -0.055556], [-0.125, 0.277778], [0.375, -0.277778], [-0.4375, 0.055556],
  ];

  const SCENE = HEAD + `
uniform vec2 uRes, uJit;
uniform float uTime, uFov, uFar, uBubble, uSeed, uDispBoost;
uniform vec3 uRo;
uniform mat3 uCam;
uniform int uA, uSteps, uHits;
uniform float uK, uForm, uJewel, uHaze, uMinStep, uDye;
uniform vec3 uPal[5];
uniform vec3 uBg;
uniform float uHat, uGrade;
uniform vec4 uMood;       // energy, tension, shock radius, shock strength
uniform vec4 uSun;        // xyz direction, w strength
uniform mat3 uSilkR;
uniform vec3 uSilkP;
uniform vec4 uSilk;       // flow, spread, filament radius, pulse phase
uniform vec4 uSilk2;      // thickness, glow, ring radius, beadMix (1=lantern beads, 0=continuous rope)
uniform vec4 uVault;      // twist, gauge, rib phase, glow
uniform vec4 uFold;       // facet shift, seam light, pulse phase, pressure
uniform vec3 uRingC, uRadii;
uniform mat3 uRingR[3];
uniform vec4 uTide;       // level, curvature, wave height, glow
uniform vec4 uRip[4];     // s, z, age, strength
uniform vec4 uDrift;      // rise, pulse phase, radius scale, glow
uniform vec4 uDrift2;     // thread phase, hat phase, drop burst, knot pull

const float TAU = 6.28318530718;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float hash1(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
vec3 hash3(vec3 p) { return vec3(hash1(p), hash1(p + 7.31), hash1(p + 19.17)); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }

// A closed loop through the four accent colours (slot 2 is the light).
vec3 palc(float x) {
  x = fract(x) * 4.0;
  int i = int(x);
  vec3 a = i == 0 ? uPal[0] : i == 1 ? uPal[1] : i == 2 ? uPal[3] : uPal[4];
  vec3 b = i == 0 ? uPal[1] : i == 1 ? uPal[3] : i == 2 ? uPal[4] : uPal[0];
  float f = fract(x);
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}

float gPix;
vec3 gRd;
bool gShade;

// ---------------------------------------------------------------- the six fields
// Each returns a distance, a volumetric glow density (e) and a surface colour with one spare value (m).
float wSilk(vec3 p, out vec3 e, out vec4 m) {
  vec3 q = uSilkR * (p - uSilkP);
  float bead = uSilk2.w;
  float ringR = uSilk2.z + 1.4 * bead * bead;
  float spr = uSilk.y + 1.35 * bead * bead;
  vec2 cs = vec2(length(q.xy) - ringR, q.z);
  e = vec3(0.0); m = vec4(0.0);
  float maxR = spr + uSilk.z + mix(uSilk2.x, 0.2, bead);
  float bound = length(cs) - maxR;
  if (bound > 0.55) return bound * 0.85;
  float a = atan(q.y, q.x);
  cs = rot(a * (2.0 / 3.0) + uSilk.x) * cs;
  float sec = TAU / 3.0;
  float an = atan(cs.y, cs.x);
  float id1 = floor(an / sec + 0.5);
  an -= id1 * sec;
  vec2 pt = length(cs) * vec2(cos(an), sin(an)) - vec2(spr, 0.0);
  pt = rot(a * 5.0 - uSilk.x * 2.0) * pt;
  float sec2 = TAU / 4.0;
  float an2 = atan(pt.y, pt.x);
  float id2 = floor(an2 / sec2 + 0.5);
  an2 -= id2 * sec2;
  vec2 pf = length(pt) * vec2(cos(an2), sin(an2)) - vec2(uSilk.z, 0.0);
  float pfLen = length(pf);
  float d = pfLen - uSilk2.x;
  float beadCore = 0.0;
  if (bead > 0.001) {
    // Lanterns threaded along the trefoil braid: spherical beads that elongate and fuse into silk strands.
    float bPh = fract((a / TAU) * 7.0 - uSilk.x * 0.35 + id2 * 0.25 + id1 * 0.333) - 0.5;
    float bArc = abs(bPh) * (TAU * ringR / 7.0);
    float stretch = mix(0.22, 1.0, bead * bead);
    float scatter=smoothstep(.66,1.,bead);
    float bRad=mix(uSilk2.x*1.1,.19,bead*bead)*(1.-scatter);
    float dBead = length(vec2(pfLen, bArc * stretch)) - bRad;
    float dThread = pfLen - mix(uSilk2.x,.011,bead)+scatter*.084;
    d = smin(dThread, dBead+.075*scatter*scatter, .045*(1.-.5*bead));
    beadCore = smoothstep(bRad * 1.15, 0.0, length(vec2(pfLen, bArc * stretch))) * bead;
  }
  if (gShade && d < 0.38) {
    float u = a / TAU;
    float pulse = pow(0.5 + 0.5 * cos(TAU * (u * 3.0 - uSilk.w)), 14.0);
    vec3 c = palc(u + id2 * 0.25 + uTime * 0.02);
    // Warm and cool strands stay distinct as they cross. The fine
    // filaments have a bright travelling crest and a darker return.
    float turning=.5+.5*cos(a*(2./3.)+uSilk.x+id1*sec);
    vec3 silk=mix(vec3(.051,.27,.68),vec3(.87,.309,.062),smoothstep(.29,.80,turning));
    c=mix(silk,c,.37);
    c=mix(c,uPal[2],.54*max(pulse,beadCore*.85));
    float rEff = max(0.032, gPix * 1.05);
    float g = uSilk2.y * (.41 + 1.47*pulse + 1.3*beadCore)*(1.-smoothstep(.76,1.,bead));
    e = c * g / (1.0 + (d * d) / (rEff * rEff));
    m = vec4(c*(.76+1.86*pulse+1.4*beadCore),0.);
  }
  return d * 0.62;
}

// The glass grows from the three local strand axes used by wSilk.
// Shrinking the major radius to zero gathers the lobes into one
// faceted crystal. Its raised seams can then leave the surface as rings.
float wGlass(vec3 p, out vec3 e, out vec4 m) {
  vec3 q = uSilkR * (p - uSilkP);
  float r = length(q);
  e = vec3(0.); m = vec4(0.);
  if (r > 3.9) return r - 3.55;
  float kiln = max(smoothstep(0.,1.,uForm),smoothstep(.0,.48,uDye));
  float pleat = max(smoothstep(1.,2.,uForm),uDye);
  float unroll = max(smoothstep(2.,3.,uForm),uDye);
  float lobes = 1.-pleat, gem = pleat*(1.-unroll);
  vec3 n = q/max(.0001,r);
  float a = atan(q.y,q.x);
  float ra = length(q.xy);
  vec2 chart = vec2(ra-uSilk2.z*lobes,q.z);
  float turn = a*(2./3.) + uSilk.x;
  vec2 tc = rot(turn)*chart;
  float sector = TAU/3.;
  float sectorId = floor(.5+atan(tc.y,tc.x)/sector);
  tc = rot(sectorId*sector)*tc-vec2(uSilk.y*lobes,0.);
  float side = turn+sectorId*sector;
  float phi = atan(tc.y,tc.x);
  float shoulder = smoothstep(.08,.81,ra)*smoothstep(.0,.37,length(tc));
  float flute = cos(6.*phi+3.*a-.8*uVault.x);
  float curl = cos(3.*a+side+uVault.x);
  float relief = shoulder*lobes*kiln*(.049*flute+.08*curl);
  float gauge = mix(.008,uVault.y,kiln);
  float d = length(tc) - (gauge+relief)*lobes - uJewel*pleat;

  // Mirror the same eight faces into forty-eight facet sectors. Repeated
  // smaller cuts in the sector are solid steps in the surface normal.
  vec3 v = abs(n);
  if (v.x<v.y) v.xy=v.yx;
  if (v.x<v.z) v.xz=v.zx;
  if (v.y<v.z) v.yz=v.zy;
  float plane = max(v.x*.96,max((v.x+v.y)*.705,(v.x+v.y+v.z)*.57735));
  vec2 uv = v.yz/max(.001,v.x);
  float ridge = min(uv.x-uv.y,min(1.-uv.x,uv.y));
  float teeth = abs(fract(3.*ridge + uFold.x)-.5);
  float scale = 1./max(.7,plane)-1.;
  float fin = abs(fract(8.*ridge+.2*uFold.x)-.5);
  float ridgeDepth = .43*min(.24,ridge) - .125*teeth + .042*fin;
  d -= gem*(uJewel*scale+ridgeDepth);
  // Surface tension rounds the stone. The pen pulls its upper edge
  // away from the contact and leaves a little heel of wet ink below.
  vec3 axis=normalize(vec3(.81,.55,.013));
  float neck=smoothstep(.33,1.,dot(p-uSilkP,axis)/max(.001,r));
  d-=uJewel*uDye*(.126*neck*neck-.039+.036*n.y*n.y);

  if (gShade && d < .24) {
    float fw=max(.002,gPix);
    float strand = a*9.+phi*3.-uVault.z;
    float rim = 1.-smoothstep(.045,.15+7.*fw,abs(sin(strand)));
    float band = pow(.5+.5*cos(phi*2.+side+uSilk.x),3.);
    float point = pow(.5+.5*cos(3.*a-TAU*uSilk.w),14.);
    vec3 cyan = mix(vec3(.015,.39,.69),uPal[4],.17);
    vec3 fire = mix(vec3(1.,.303,.042),uPal[0],.46);
    vec3 tint = mix(cyan,fire,smoothstep(.22,.85,.5+.5*cos(side)));
    vec3 gold = mix(uPal[2],fire,.55);
    vec3 glass = tint*(.07+.45*band+.31*point)+gold*rim*(.17+.28*point);
    float seam = 1.-smoothstep(.004,.006+.7*fw,ridge);
    float boss = 1.-smoothstep(.016,.027+fw*1.35,teeth);
    float ripple = pow(.5+.5*cos(11.*v.x+8.*v.y+22.*v.z-uFold.z),5.);
    float hair = 1.-smoothstep(.007,.025+fw*3.,abs(fract(uv.x*21.+uv.y*9.)-.5));
    vec3 mineral = mix(vec3(.006,.011,.056),cyan,.179+.32*teeth-.128*cos(18.*ridge));
    mineral *= .18+.76*ripple+.13*uFold.w;
    mineral += gold*(.84*seam+.44*boss)*(.26+.91*ripple);
    mineral += vec3(.32,.54,.91)*hair*(.21+.53*ripple)*smoothstep(.15,.024,ridge);
    m = vec4(mix(glass,mineral,pleat),pleat);
    e = mix(tint*point*.116*uVault.w,gold*seam*ripple*.27*uFold.y,pleat)*lobes/(1.+710.*d*d);
  }
  return d*mix(.51,.89,unroll);
}

// The three gilded meridians share a centre until they descend onto
// the sea. Moving spheres on the rails retain the speed of the score.
float wWell(vec3 p, out vec3 e, out vec4 m) {
  vec3 q = p - uRingC;
  e=vec3(0.); m=vec4(0.);
  float bnd=length(q)-uRadii.z-.13;
  if (bnd>.36) return bnd;
  float d=100.;
  for(int i=0;i<3;i++) {
    vec3 r=uRingR[i]*q;
    float R=uRadii[i];
    float arc=atan(r.z,r.x)+uSilk.x*(.59+.12*float(i))+float(i)*2.1;
    vec2 h=vec2(length(r.xz)-R,r.y);
    float bead=length(vec3(h,2.*abs(sin(arc*.5))*R))-.092;
    float rail=length(h)-.015;
    float rib=length(vec2(abs(h.x)-.072,h.y))-.0068;
    rail=min(rail,rib+.018*(1.-smoothstep(.62,1.,cos(arc*6.))));
    float di=min(rail,bead);
    if(gShade && di<.168) {
      float pulse=pow(.5+.5*cos(arc*2.+TAU*uSilk.w),8.);
      float spark=pow(.5+.5*cos(arc*36.),27.);
      vec3 c=mix(vec3(.037,.253,.697),vec3(.864,.257,.039),float(i)*.45);
      c=mix(c,uPal[2],.22+.56*pulse+.2*spark);
      e+=c*uVault.w*(.071+.412*pulse+.19*spark)/(1.+dot(h,h)*1150.);
      if(di<d)m=vec4(c*(.76+1.6*pulse+.75*spark+(bead<rail?2.3:0.)),0.);
    }
    d=min(d,di);
  }
  return d*.92;
}

float wTide(vec3 p, out vec3 e, out vec4 m) {
  float yy = p.y - uTide.x, k = uTide.y, x = p.x;
  float h = yy-k*x*x/(1.+.037*x*x);
  vec2 w = vec2(x, p.z);
  float t = uTime;
  float w1 = sin(w.x * 0.55 + w.y * 0.38 + t * 1.1);
  float w2 = sin(-w.x * 0.83 + w.y * 0.71 + t * 1.5 + w1 * 0.9);
  float crest = 1.0 - abs(sin(w.x * 0.9 - w.y * 1.25 + t * 1.3 + w2 * 0.7));
  float fine = 0.5 * (sin(w.x * 3.1 + w.y * 2.3 - t * 2.4 + w2 * 2.0) + sin(-w.x * 1.7 + w.y * 4.1 + t * 1.9 + w1 * 1.6));
  float wave = w1 * 0.42 + w2 * 0.3 + crest * crest * 0.5 + fine * 0.07;
  float rg = 0.0;
  if (h - wave * uTide.z < 1.2) for (int i = 0; i < 4; i++) {
    float r = length(w - uRip[i].xy), age = uRip[i].z;
    float ring = exp(-pow((r - age * 5.0) * 3.2, 2.0)) * uRip[i].w * exp(-age * 1.25);
    rg += ring;
  }
  wave += rg * 0.32;
  float zen = 1.-smoothstep(14.,42.,length(p.xz-uRo.xz));
  wave *= uTide.z * zen;
  float d = (h - wave)*.64;
  e = vec3(0.0); m = vec4(0.0);
  if (d > 0.6) return d;
  float lum = pow(crest, 8.0) * (.17 + .81 * smoothstep(-.4,.7,w2)) + rg * 1.2 + max(fine, 0.0) * crest * uHat * 1.3;
  lum *= zen;
  vec3 foam = mix(vec3(.023,.274,.418),vec3(.093,.526,.47),.5+.5*sin(w.x*.67+w.y*.37));
  vec3 c = mix(foam,uPal[3],.22)*lum*uTide.w+uPal[2]*rg*rg*.41*uTide.w;
  e = c * 0.13 / (1.0 + d * d * 55.0);
  m = vec4(c + uPal[3] * 0.012, 0.0);
  return d;
}

// Helper for Drift: returns (local offset inside cell, active radius; <=0 means empty cell).
vec4 driftCell(vec3 cell, out vec3 h) {
  h = fract(hash1(cell) * vec3(1.0, 57.0, 113.0));
  if (length(cell.xy) < 0.85) return vec4(0.0);
  // Subtle arch bias: denser around the surrounding celestial nave.
  float nave = abs(length(cell.xy) - 2.2);
  float thresh = mix(0.32, 0.48, smoothstep(0.0, 3.0, nave));
  if (h.x < thresh) return vec4(0.0);
  vec3 off = (h - 0.5) * 1.45 + 0.24 * sin(uDrift.x * (0.45 + h.yzx) + h * TAU);
  float beat = pow(0.5 + 0.5 * cos(TAU * (uDrift.y - length(cell) * 0.13)), 6.0);
  float r = mix(.23,.734,h.z*h.z) * uDrift.z * (1.0 + 0.12 * beat);
  // Protect the camera path even when a row is moving vertically.
  // Taper the whole bead before it reaches the near plane.
  float clearance=length(cell.xz*5.4+off.xz-uRo.xz);
  r*=smoothstep(3.76,8.48,clearance);
  if(uA==4 && cell.y>1.5) r*=smoothstep(.48+.173*h.y,.927,uK);
  return vec4(off,r);
}

float wDrift(vec3 p, out vec3 e, out vec4 m) {
  e = vec3(0.0); m = vec4(0.0);
  if (uDrift.z < .006) return 14.;
  // Lift intact rows from under the water. Compressing a whole lattice
  // into its surface consumes the tracing budget in empty cells and
  // hides the distant stone before the first bead has appeared.
  float emergence = uA==4?smoothstep(.073,.93,uK):1.;
  vec3 q = p;
  q.y += 9.19*(1.-emergence);
  if(uA==4 && uK<.48 && q.y>8.1) return q.y-7.5;
  float pull = uDrift2.w;
  if (pull > 0.001) {
    vec3 rel = q - uSilkP;
    float rxy = length(rel.xy);
    rel.xy = rot(pull*pull*(.93/(1.+.14*rxy)))*rel.xy;
    rel.xy *= 1.0 + 0.136 * pull * smoothstep(2.0, 9.0, rxy);
    q = uSilkP + rel;
  }
  const float C = 5.4;
  vec3 cell = floor(q / C + 0.5);
  vec3 f = q - cell * C;
  float edge=.5*C-max(abs(f.x),max(abs(f.y),abs(f.z)))+.54;

  vec3 h;
  vec4 node = driftCell(cell, h);
  if (node.w <= 0.0) return edge;
  vec3 off = node.xyz;
  float r = node.w;
  vec3 dv = f - off;
  float l = length(dv);
  float dOrb = l - r;
  if (!gShade) return min(dOrb, edge);

  if (dOrb < 0.14) {
    vec3 c = mix(palc(h.y+cell.z*.07),mix(vec3(.021,.263,.71),vec3(.864,.257,.039),h.z*h.x),.53);
    float beat = pow(0.5 + 0.5 * cos(TAU * (uDrift.y - length(cell) * 0.13)), 6.0);
    float hatSlot = fract(h.x * 11.7 + h.y * 5.3);
    float hatSpark = pow(max(0.,cos(TAU*(hatSlot-uDrift2.y))),8.)*uHat*3.7+uDrift2.z*2.2;
    float core = l / max(r * 0.25, 0.05);
    vec3 ax = normalize(h - 0.5 + vec3(0.02, 0.35, -0.02));
    float eq = abs(dot(dv, ax)) / max(r, 0.05);
    float haloRing = exp(-eq * eq * 55.0) * smoothstep(0.62, 0.98, l / max(r, 0.05)) * smoothstep(1.12, 0.98, l / max(r, 0.05));
    vec3 coreCol = mix(c, uPal[2], 0.42 + 0.52 * clamp(hatSpark * 0.25, 0.0, 1.0));
    e += coreCol * uDrift.w * (1.1 + 4.2 * beat + hatSpark) / (1.0 + core * core * core * core) / max(r, 0.2);
    e += mix(c, uPal[2], 0.5) * haloRing * uDrift.w * (1.2 + hatSpark * 0.45);
    m = vec4(c * 0.06 + mix(c, uPal[2], 0.65) * haloRing * (0.65 + hatSpark * 0.25), 0.0);
  }
  // Analytic ray-to-segment gossamer light thread to dominant-axis neighbor (pure crisp starlight, zero smoky sheath).
  float d = min(dOrb, edge);
  float threadFade = (1.0 - smoothstep(0.28, 0.68, pull)) * smoothstep(0.28, 0.85, uDrift.z);
  if (dOrb > 0.02 && threadFade > 0.01) {
    vec3 af = abs(f);
    vec3 stepV = af.x >= af.y && af.x >= af.z ? vec3(f.x >= 0.0 ? 1.0 : -1.0, 0.0, 0.0)
               : af.y >= af.z                 ? vec3(0.0, f.y >= 0.0 ? 1.0 : -1.0, 0.0)
                                              : vec3(0.0, 0.0, f.z >= 0.0 ? 1.0 : -1.0);
    vec3 nc = cell + stepV, nh;
    vec4 nb = driftCell(nc, nh);
    if (nb.w > 0.0) {
      float lh = hash1(min(cell, nc) * 1.37 + max(cell, nc) * 2.91);
      float form=clamp(smoothstep(.18,.85,.5+.5*sin(lh*TAU+uDrift.x*.32))+uDrift2.z*.46+pull*.28,0.,1.);
      form*=threadFade*smoothstep(.007,.16,min(node.w,nb.w));
      if (lh > 0.22 && form > 0.05) {
        vec3 ab = nb.xyz+stepV*C-off;
        float ab2 = dot(ab, ab), ra = dot(gRd, ab);
        float tSeg = clamp((dot(dv, ab) - dot(dv, gRd) * ra) / max(ab2 - ra * ra, 1e-3), 0.0, 1.0);
        vec3 sp = off + ab * tSeg;
        float sRay = dot(sp - f, gRd);
        if (sRay > 0.0 && sRay <= d) {
          float dRay = length((f + gRd * sRay) - sp);
          float rEff = max(0.016, gPix * 0.92);
          float endFade = smoothstep(0.,.14,tSeg)*(1.-smoothstep(.86,1.,tSeg));
          float core = exp(-(dRay * dRay) / (rEff * rEff * 1.35)) * endFade;
          if (core > 0.005) {
            float travel = pow(0.5 + 0.5 * cos(TAU * (tSeg - uDrift2.x * 0.45 + lh)), 10.0);
            float hatPulse = pow(max(0.0, cos(TAU * (lh - uDrift2.y))), 6.0) * uHat;
            vec3 tc = mix(palc(lh + 0.15), uPal[2], 0.45 + 0.5 * max(travel, hatPulse));
            float br = form * uDrift.w * (.62 + 2.4 * travel * (.51+uHat*1.12) + 2.4*hatPulse + 1.3*uDrift2.z + .8*pull);
            e += tc * br * core / max(d, 0.16);
          }
        }
      }
    }
  }
  return d;
}

// Distances select a real surface at each sample. Preserve the material
// of that surface through the normal, depth and refraction passes.
const int LIGHT=0, GLASS=1, WATER=2, PEARL=3;
int surface;
float map(vec3 p, out vec3 e, out vec4 m) {
  surface = LIGHT;
  float d=100.;
  vec3 glow;
  vec4 body;
  e=vec3(0.); m=vec4(0.);
  if (uA==0 || (uA==5 && uK>.001)) {
    if (uForm < .41 && uDye < .31) d=wSilk(p,e,m);
  }
  if ((uForm>.015 || uDye>.001) && uJewel>.006) {
    float pane=wGlass(p,glow,body);
    if(pane<d) { d=pane; m=body; surface=GLASS; }
    e+=glow;
  }
  if (uForm>2. && uForm<4. && uDye<.91) {
    float wire=wWell(p,glow,body);
    if(wire<d) { d=wire; m=body; surface=LIGHT; }
    e+=glow;
  }
  if (uA==4 || (uA==3 && uK>0.)) {
    float sea=wTide(p,glow,body);
    if(sea<d){d=sea; m=body; surface=WATER;}
    e+=glow;
  }
  if (uA==5 || (uA==4 && uK>.01)) {
    float glass=wDrift(p,glow,body);
    if(glass<d) {d=glass; m=body; surface=PEARL;}
    e+=glow;
  }
  return max(d,uBubble-length(p-uRo));
}

vec3 normalAt(vec3 p) {
  vec3 e; vec4 m;
  gShade = false;
  vec2 h = vec2(1.0, -1.0) * 0.0025;
  vec3 n = normalize(h.xyy * map(p + h.xyy, e, m) + h.yyx * map(p + h.yyx, e, m) + h.yxy * map(p + h.yxy, e, m) + h.xxx * map(p + h.xxx, e, m));
  gShade = true;
  return n;
}

// A pair of long studio reflections models the curvature of polished glass.
vec3 studio(vec3 v) {
  float slant = dot(v,vec3(.39,.91,.14));
  float strip = pow(max(0.,1.-abs(slant-.38)*2.),12.)*smoothstep(-.4,.33,v.x);
  float lower = pow(max(0.,1.-abs(v.x+v.z*.24+.42)*2.1),18.)*smoothstep(.2,-.4,v.y);
  float edge = pow(max(0.,dot(v,normalize(vec3(-.6,.46,-.31)))),82.);
  return vec3(1.,.84,.61)*(strip*1.1+edge*1.76)+vec3(.35,.68,1.)*lower;
}
vec3 worldLight(vec3 p, vec3 n, vec3 rd, vec4 m, float cosv) {
  vec3 q = uSilkR*(p-uSilkP)/uJewel;
  float hard = smoothstep(1.,2.,uForm);
  float liquid = smoothstep(2.,3.,uForm);
  vec3 moon = normalize(vec3(-.66,.47,-.36));
  float sun = dot(n,moon);
  float rim = pow(1.-cosv,3.);
  vec3 v = reflect(rd,n);
  vec3 tint = m.rgb;
  if(liquid>0.) {
    // Belts on the rotating stone follow its latitude, including around
    // the back at the terminator. A low harmonic carries smaller eddies.
    float lat = q.y + .088*sin(4.*q.z+2.6*q.x+.46*uTime)+.035*sin(11.*q.x-7.*q.z+.39*uTime);
    lat+=sin(18.*q.x-11.*q.z+.16*uTime)*.016;
    float h = sin(13.*lat + .84*sin(4.*q.x-2.*q.z+.27*uTime));
    float whorl = .5+.5*sin(26.*lat+1.6*h+sin(11.*q.x+5.*q.z+.47*uTime));
    float wave = .5+.5*sin(41.*lat+5.*whorl+1.3*h);
    vec3 lacquer=mix(vec3(.006,.026,.097),vec3(.057,.48,.66),smoothstep(.19,.89,whorl));
    lacquer=mix(lacquer,vec3(.96,.54,.265),smoothstep(.59,.96,h)*(.66+.26*wave));
    lacquer=mix(lacquer,vec3(.74,.85,.85),pow(wave,6.)*(.25+.46*whorl));
    tint=mix(tint,lacquer,liquid);
  }
  vec3 c=tint*(.14+1.31*max(0.,sun)+.14*max(0.,n.y));
  c+=mix(vec3(.014,.084,.195),vec3(.034,.009,.008),liquid)*pow(max(0.,-sun),3.);
  c+=mix(vec3(.063,.26,.7),vec3(1.,.44,.14),smoothstep(-.38,.66,sun))*rim*.57;
  c+=studio(v)*(.78+.46*rim-.63*liquid);
  c+=mix(vec3(.29,.55,.91),uPal[2],.54)*pow(max(0.,dot(v,moon)),76.)*.86;
  c+=mix(vec3(.03,.074,.15),uPal[3]*.04,.17)*hard*(1.-max(0.,sun));
  if(uDye>.0) {
    vec3 dyed=vec3(.002,.00078,.003)+.012*tint;
    float glint=pow(max(0.,dot(v,normalize(vec3(-.57,.79,-.08)))),142.);
    dyed+=mix(vec3(.136,.071,.036),vec3(.043,.079,.161),n.y*.5+.5)*rim;
    dyed+=studio(v)*.46+vec3(1.,.959,.83)*glint*1.6;
    c=mix(c,dyed,smoothstep(.088,.99,uDye));
  }
  return c;
}

vec3 sky(vec3 rd, float starK, float lightK) {
  vec3 c = uBg * 0.25;
  float n = sin(rd.x * 2.1 + 0.3) * sin(rd.y * 2.7 + 1.3 + uTime * 0.03) * sin(rd.z * 1.9 - 0.7);
  float n2 = sin(rd.x * 4.3 + 2.0 - uTime * 0.02) * sin(rd.y * 3.1 - 0.4) * sin(rd.z * 5.3 + 1.1);
  c += uPal[4] * 0.026 * smoothstep(-0.2, 1.0, n) + uPal[3] * 0.018 * smoothstep(0.0, 1.0, n2);
  vec3 l = uPal[0] * 2.0 * pow(max(dot(rd, vec3(0.27, 0.53, 0.8)), 0.0), 50.0);
  l += uPal[1] * 1.7 * pow(max(dot(rd, vec3(-0.78, 0.2, 0.59)), 0.0), 60.0);
  l += uPal[4] * 1.8 * pow(max(dot(rd, vec3(0.5, -0.62, -0.6)), 0.0), 36.0);
  l += uPal[3] * 1.4 * pow(max(dot(rd, vec3(-0.45, -0.5, 0.74)), 0.0), 50.0);
  l += uPal[2] * 3.2 * pow(max(dot(rd, vec3(-0.3, 0.8, -0.52)), 0.0), 110.0);
  l += uPal[4] * 0.42 * smoothstep(0.35, 1.0, rd.y) + uPal[3] * 0.32 * smoothstep(0.4, 1.0, -rd.y);
  l += uPal[1] * 0.35 * pow(max(rd.z, 0.0), 3.0) + uPal[4] * 0.38 * pow(max(-rd.z, 0.0), 2.0);
  l += uPal[2] * 0.48 * pow(1.0 - abs(rd.y), 12.0);
  c+=l*lightK*.67;
  vec3 g=normalize(vec3(-.72,.38,.96));
  c+=mix(vec3(.043,.129,.367),uPal[4],.08)*pow(max(dot(rd,g),0.),4.)*.29;
  c+=vec3(.21,.072,.118)*pow(max(0.,dot(rd,normalize(vec3(.53,-.42,.84)))),5.)*.096;
  float sd = max(dot(rd, uSun.xyz), 0.0);
  float sea = uSun.w;
  vec3 air = vec3(.009,.051,.157)*pow(max(0.,1.-abs(rd.y-.15)),3.);
  vec3 daylight = mix(vec3(.051,.27,.54),vec3(.85,.28,.117),pow(sd,7.));
  daylight = mix(daylight,vec3(1.,.51,.207),pow(sd,107.));
  float amber = exp(-10.*abs(rd.y+.018));
  vec3 aureole = vec3(.66,.213,.093)*(.34*pow(sd,23.)+.47*pow(sd,106.));
  c += sea*(air+daylight*amber*.63+aureole+vec3(.07,.105,.197)*pow(1.-abs(rd.y),27.));
  // A second, fine layer of light behind the sculpture.
  vec3 tiny = rd*176.;
  vec3 slot = floor(tiny);
  float pick = hash1(slot);
  float dotStar = 1.-smoothstep(.028,.28,length(fract(tiny)-.5));
  c+=mix(vec3(.143,.244,.48),uPal[2],.54)*step(.961,pick)*dotStar*starK*(.47+.31*sin(uTime*1.6+pick*481.));
  vec3 q = rd * 70.0, id = floor(q);
  float h = hash1(id);
  if (starK > 0.0 && h > 0.9) {
    float s = smoothstep(0.16, 0.0, length(fract(q) - 0.5 + (hash3(id + 3.0) - 0.5) * 0.6));
    c += s * s * mix(uPal[2], palc(h * 9.0), 0.35) * (h - 0.9) * 22.0 * starK;
  }
  return c;
}

void main() {
  vec2 jUv = v_uv + uJit / uRes;
  vec2 uv = (jUv * 2.0 - 1.0) * vec2(uRes.x / uRes.y, 1.0);
  vec3 rd = normalize(uCam * vec3(uv, uFov));
  gRd = rd;
  gShade = true;
  float pxCone = 2.0 / (uRes.y * uFov);
  float jit = hash1(vec3(gl_FragCoord.xy, uSeed));
  vec3 p = uRo + rd * jit * 0.09;
  vec3 col = vec3(0.0), thr = vec3(1.0), disp = vec3(0.0);
  float tt = 0.0, side = 1.0, firstT = uFar;
  int hits = 0;
  bool open = true;
  vec3 haze = mix(vec3(.019,.044,.123),uPal[3]*.27,.28)*uHaze*(.45+.55*uMood.x);

  for (int i = 0; i < uSteps; i++) {
    gPix = max(0.002, tt * pxCone);
    vec3 e; vec4 m;
    float d = map(p, e, m) * side;
    int kind=surface;
    bool isThin=side>0. && kind==LIGHT;
    float hard = max(uDye,smoothstep(1.,1.95,uForm));
    vec4 mt = kind==GLASS ? vec4(.88*(1.-hard),.78,1.31,hard) :
              kind==WATER ? vec4(0.,1.,1.33,0.) :
              kind==PEARL ? vec4(.88,1.,1.32,0.) : vec4(0.,.12,1.,0.);
    float eps = max(0.0015, tt * pxCone * 0.45);

    // Analytic sub-pixel cone coverage for thin glowing strands & rings (Knot, Well): eliminates stair-stepping.
    if (isThin && d < gPix * 0.95) {
      float cov = smoothstep(gPix * 0.95, -gPix * 0.2, d);
      if (cov > 0.01) {
        if (cov > 0.22 && firstT >= uFar * 0.98) firstT = tt;
        float shock = exp(-pow((length(p - uRo) - uMood.z) * 0.6, 2.0)) * uMood.w;
        col += thr * m.rgb * (1.0 + shock * .53) * cov;
        thr *= (1.0 - cov * 0.94);
        if (max(thr.r, max(thr.g, thr.b)) < 0.025) { open = false; break; }
      }
      float adv = max(gPix * 0.75, 0.022);
      tt += adv;
      p += rd * adv;
      if (tt >= uFar-.0001) break;
      continue;
    }

    if (d < eps) {
      p += rd * d;
      p += rd * map(p, e, m) * side;
      vec3 n = normalAt(p) * side;
      n = dot(n, rd) > 0.0 ? -n : n;
      if (side > 0.0) {
        if (firstT >= uFar * 0.98) firstT = tt;
        float cosv = max(dot(-rd, n), 0.0);
        float f0 = mt.z > 1.01 ? 0.05 : 0.04;
        float fr = (f0 + (1.0 - f0) * pow(1.0 - cosv, 5.0)) * mt.y;
        float shock = exp(-pow((length(p - uRo) - uMood.z) * 0.6, 2.0)) * uMood.w;
        vec3 surf = m.rgb * (1.0 + shock * .53);
        if (kind==GLASS) {
          surf=worldLight(p,n,rd,m,cosv)*(1.+shock*.31);
        } else if (kind==WATER) {
          vec3 echo = reflect(rd,n);
          float lamp = max(0.,dot(echo,uSun.xyz));
          float path=exp(-19.*abs(echo.x-uSun.x))*smoothstep(-.2,.3,echo.z);
          float fres=pow(max(0.,1.-cosv),2.);
          vec3 blue=mix(vec3(.002,.021,.081),vec3(.026,.12,.195),fres);
          vec3 gleam=vec3(1.,.44,.165)*(.15*path+pow(lamp,181.)*.46+pow(lamp,915.)*1.58);
          surf+=uSun.w*(blue+.68*sky(echo,0.,.042)*fres + gleam);
        } else if (mt.x>.5) {
          surf+=palc(dot(p,vec3(.05,.11,.07))+uTime*.01)*pow(1.-cosv,3.)*.22;
        }
        float refK = mt.z > 1.3 && mt.x < 0.5 ? 0.08 : mt.w > 0.5 ? 0.45 : mt.x > 0.5 ? 0.65 : 1.0;
        col += thr * (surf * (1.0 - mt.x * 0.5) + sky(reflect(rd, n), 0.3, refK) * fr);
        thr *= mt.x * (1.0 - fr);
        hits++;
        if (mt.x < 0.03) { open = false; break; }
        if (hits >= uHits) { thr *= 0.3; break; }
      }
      float ior = max(mt.z, 1.0001);
      vec3 r2 = refract(rd, n, side > 0.0 ? 1.0 / ior : ior);
      if (dot(r2, r2) < 0.5) {
        rd = reflect(rd, n);
        p += n * eps * 3.0;
      } else {
        disp += (r2 - rd) * side;
        rd = r2;
        p -= n * eps * 3.0;
        side = -side;
      }
      gRd = rd;
      continue;
    }

    float dt = min(uFar-tt,max(d*.93,(side<0. ? .018 : .0032)+uMinStep*tt));
    if (side < 0.0) thr *= exp(-dt * 0.78 * (1.0 - palc(dot(p, vec3(0.05, 0.11, 0.07)) + uTime * 0.01)));
    float shock = exp(-pow((length(p - uRo) - uMood.z) * 0.6, 2.0)) * uMood.w;
    col += thr * (e * (1.0 + shock * .53) + haze) * dt;
    thr *= exp(-0.028 * dt);
    if (max(thr.r, max(thr.g, thr.b)) < 0.02) { open = false; break; }
    tt += dt;
    p += rd * dt;
    if (tt >= uFar-.0001) break;
  }
  if (open) {
    vec3 s;
    float dl = dot(disp, disp);
    if (dl > 1e-4) {
      vec3 dd = disp * (0.07 * uDispBoost);
      s = vec3(sky(normalize(rd - dd), 0.0, 0.7).r, sky(rd, 0.0, 0.7).g, sky(normalize(rd + dd), 0.0, 0.7).b);
    } else s = sky(rd, 1.0, 0.04);
    col += thr * s;
  }
  // Keep the tonal hierarchy of the crystal in other palettes.
  if(uGrade>.0) {
    float Y=dot(col,vec3(.2126,.7152,.0722));
    vec3 hue=mix(uPal[4],uPal[0],smoothstep(-.68,.78,(col.r-col.b)/max(.002,Y)));
    hue=mix(hue,uPal[2],.173+.6*smoothstep(.15,.83,Y));
    col=mix(col,hue*Y/max(.12,dot(hue,vec3(.2126,.7152,.0722))),uGrade);
  }
  o = vec4(clamp(col, vec3(0.0), vec3(48.0)), clamp(firstT, 0.05, uFar));
}`;

  // Temporal Super-Resolution resolve pass: reprojects history via exact 3D camera + depth,
  // samples history with 5-tap Catmull-Rom, and clips in reversible HDR YCoCg space to avoid ghosting.
  const TAA = HEAD + `
uniform sampler2D uCur, uHist;
uniform vec2 uRtTexel, uScale, uMaxUv, uJit, uRes, uHistTexel;
uniform vec3 uRo, uPrevRo;
uniform mat3 uCam, uPrevCam;
uniform float uFov, uPrevFov, uBlend;

vec3 toYCoCg(vec3 c) {
  return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
vec3 fromYCoCg(vec3 c) {
  float t = c.x - c.z;
  return max(vec3(t + c.y, c.x + c.z, t - c.y), vec3(0.0));
}
vec3 compHDR(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 invHDR(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.02); }

vec3 sampleCatmullRom(sampler2D tex, vec2 uv, vec2 texel) {
  vec2 pos = uv / texel;
  vec2 center = floor(pos - 0.5) + 0.5;
  vec2 f = pos - center;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = f2 - 0.5 * (f3 + f);
  vec2 w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  vec2 w3 = 0.5 * (f3 - f2);
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 w12 = w1 + w2;
  vec2 tc0 = (center - 1.0) * texel;
  vec2 tc12 = (center + w2 / max(w12, vec2(1e-4))) * texel;
  vec2 tc3 = (center + 2.0) * texel;
  vec3 res = texture(tex, vec2(tc12.x, tc0.y)).rgb * (w12.x * w0.y)
           + texture(tex, vec2(tc0.x, tc12.y)).rgb * (w0.x * w12.y)
           + texture(tex, vec2(tc12.x, tc12.y)).rgb * (w12.x * w12.y)
           + texture(tex, vec2(tc3.x, tc12.y)).rgb * (w3.x * w12.y)
           + texture(tex, vec2(tc12.x, tc3.y)).rgb * (w12.x * w3.y);
  float wSum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(res / max(wSum, 1e-4), vec3(0.0));
}

void main() {
  vec2 cUv = clamp((v_uv - uJit) * uScale, uRtTexel * 0.5, uMaxUv);
  vec4 c0 = texture(uCur, cUv);
  // Keep the coverage of this sample, never the projected history. The
  // handover needs the edges of the real geometry on this frame.
  float coverage=clamp((${FAR}.0-c0.a)/14.,0.,1.);
  if (uBlend >= 0.99) {
    o = vec4(clamp(c0.rgb,vec3(0.),vec3(48.)),coverage);
    return;
  }
  // 5-tap cross neighborhood stats in compressed HDR YCoCg space + closest foreground depth.
  vec3 y0 = toYCoCg(compHDR(max(c0.rgb, vec3(0.0))));
  vec4 sN = texture(uCur, clamp(cUv + vec2(0.0, -uRtTexel.y), uRtTexel * 0.5, uMaxUv));
  vec4 sS = texture(uCur, clamp(cUv + vec2(0.0,  uRtTexel.y), uRtTexel * 0.5, uMaxUv));
  vec4 sW = texture(uCur, clamp(cUv + vec2(-uRtTexel.x, 0.0), uRtTexel * 0.5, uMaxUv));
  vec4 sE = texture(uCur, clamp(cUv + vec2( uRtTexel.x, 0.0), uRtTexel * 0.5, uMaxUv));
  float minD = min(c0.a, min(min(sN.a, sS.a), min(sW.a, sE.a)));
  vec3 yN = toYCoCg(compHDR(max(sN.rgb, vec3(0.0))));
  vec3 yS = toYCoCg(compHDR(max(sS.rgb, vec3(0.0))));
  vec3 yW = toYCoCg(compHDR(max(sW.rgb, vec3(0.0))));
  vec3 yE = toYCoCg(compHDR(max(sE.rgb, vec3(0.0))));
  vec3 mu = (y0 + yN + yS + yW + yE) * 0.2;
  vec3 m2 = (y0 * y0 + yN * yN + yS * yS + yW * yW + yE * yE) * 0.2;
  vec3 sigma = sqrt(max(m2 - mu * mu, vec3(0.0)));
  vec3 boxMin = mu - 1.25 * sigma;
  vec3 boxMax = mu + 1.25 * sigma;

  // Reproject world point at closest depth into previous frame camera.
  float asp = uRes.x / uRes.y;
  vec2 sc = (v_uv * 2.0 - 1.0) * vec2(asp, 1.0);
  vec3 rd = normalize(uCam * vec3(sc, uFov));
  vec3 P = uRo + rd * minD;
  vec3 pq = transpose(uPrevCam) * (P - uPrevRo);
  vec2 prevUv = ((pq.xy / max(pq.z, 0.02)) * uPrevFov / vec2(asp, 1.0)) * 0.5 + 0.5;

  vec3 curC = compHDR(max(c0.rgb, vec3(0.0)));
  if (pq.z <= 0.02 || any(lessThan(prevUv, vec2(0.001))) || any(greaterThan(prevUv, vec2(0.999)))) {
    o = vec4(clamp(c0.rgb,vec3(0.),vec3(48.)),coverage);
    return;
  }
  vec3 histRaw = sampleCatmullRom(uHist, prevUv, uHistTexel);
  vec3 histY = clamp(toYCoCg(compHDR(histRaw)), boxMin, boxMax);
  vec3 histC = fromYCoCg(histY);

  float vel = length(prevUv - v_uv);
  float alpha = clamp(uBlend + vel * 9.0, uBlend, 0.72);
  vec3 blended = invHDR(mix(histC, curC, alpha));
  o = vec4(clamp(blended,vec3(0.),vec3(48.)),coverage);
}`;

  const BRIGHT = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel, uUv;
void main() {
  vec2 q = v_uv * uUv;
  vec3 c = texture(uTex, min(q + uTexel * vec2(-1.0, -1.0), uUv)).rgb + texture(uTex, min(q + uTexel * vec2(1.0, -1.0), uUv)).rgb
         + texture(uTex, min(q + uTexel * vec2(-1.0, 1.0), uUv)).rgb + texture(uTex, min(q + uTexel * vec2(1.0, 1.0), uUv)).rgb;
  c = min(c * 0.25, 12.0);
  float l = max(c.r, max(c.g, c.b));
  o = vec4(c * smoothstep(0.35, 1.4, l), 1.0);
}`;
  const BLUR = HEAD + `
uniform sampler2D uTex; uniform vec2 uDir;
void main() {
  vec3 c = texture(uTex, v_uv).rgb * 0.227027;
  c += (texture(uTex, v_uv + uDir * 1.384615).rgb + texture(uTex, v_uv - uDir * 1.384615).rgb) * 0.316216;
  c += (texture(uTex, v_uv + uDir * 3.230769).rgb + texture(uTex, v_uv - uDir * 3.230769).rgb) * 0.070270;
  o = vec4(c, 1.0);
}`;

  // Edge-aware sharpening and the colour finish work from the resolved image.
  const COMPOSITE = HEAD + `
uniform sampler2D uScene, uBloom, uWide;
uniform float uExpo, uCA, uVig, uTime, uBloomAmt, uSharp, uGrain, uMark;
uniform vec2 uTexel;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 c = v_uv - 0.5;
  vec2 off = c * dot(c, c) * uCA;
  vec3 e = vec3(
    texture(uScene, clamp(v_uv + off, vec2(0.0), vec2(1.0))).r,
    texture(uScene, v_uv).g,
    texture(uScene, clamp(v_uv - off, vec2(0.0), vec2(1.0))).b
  );
  // Two diagonal taps constrain the sharpened image to the local HDR range.
  vec3 d1 = texture(uScene, v_uv + vec2( uTexel.x,  uTexel.y) * 0.75).rgb;
  vec3 d2 = texture(uScene, v_uv + vec2(-uTexel.x, -uTexel.y) * 0.75).rgb;
  vec3 avg = 0.5 * (d1 + d2);
  vec3 col = clamp(e + (e - avg) * uSharp, min(e, min(d1, d2)) * 0.94, max(e, max(d1, d2)) * 1.06);

  col += (texture(uBloom, v_uv).rgb * 0.55 + texture(uWide, v_uv).rgb * 0.75) * uBloomAmt;
  col *= uExpo;
  col = col * (2.51 * col + 0.03) / (col * (2.43 * col + 0.59) + 0.14);
  col *= 1.0 - uVig * dot(c, c) * 1.45;
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  col += (hash(gl_FragCoord.xy + uTime * 61.0) - 0.5) * uGrain;
  float cover=1.;
  if (uMark>.5) {
    vec2 h=uTexel*.64;
    cover=texture(uScene,v_uv).a*.5+.125*(
        texture(uScene,v_uv+h).a+texture(uScene,v_uv-h).a+
        texture(uScene,v_uv+vec2(h.x,-h.y)).a+texture(uScene,v_uv+vec2(-h.x,h.y)).a);
  }
  o=vec4(col,cover);
}`;

  const PRESENT = HEAD + `
uniform sampler2D uImage;
uniform float uTime;
void main() {
  vec4 colour=texture(uImage,v_uv);
  float noise = fract(sin(dot(gl_FragCoord.xy + uTime * 61.0, vec2(127.1, 311.7))) * 43758.5453) - 0.5;
  o=vec4(colour.rgb+noise*(1.4/255.),colour.a);
}`;

  function makeProgram(G, src) {
    const gl = G.gl, p = G.createFullscreenProgram(src), u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  // Column-major 3x3 helpers (out = a * b).
  const rx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, s, 0, -s, c]; };
  const ry = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; };
  const rz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, -s, c, 0, 0, 0, 1]; };
  function mul(a, b) {
    const o = new Array(9);
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) o[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
    return o;
  }
  function spring(s, target, w, z, dt) {
    const n = Math.max(1, Math.ceil(dt / 0.006)), h = dt / n;
    for (let i = 0; i < n; i++) { s.v += (-w * w * (s.x - target) - 2 * z * w * s.v) * h; s.x += s.v * h; }
    return s.x;
  }

  // Parametrise the same (3,2) torus knot used by wSilk. Each lap ends
  // on the neighbouring strand. Three laps close the single length of silk.
  function braidFrame(p, aspect) {
    const pitch=.88+.29*Math.sin(3.7*p-.76);
    const yaw=.37-.66*p, roll=.42-.84*p;
    const turn=mul(mul(rx(pitch),ry(yaw)),rz(roll));
    const radius=2.02, spread=.77+.13*Math.sin(6.*p), phase=-.88+1.62*p;
    const lens=2.06, depth=(8.86-1.6*p)*Math.max(1,1.04/aspect);
    return {pitch,yaw,roll,turn,radius,spread,phase,lens,depth};
  }

  function threadAt(frame,a) {
    const {turn:m,radius,spread,phase}=frame;
    const theta=a*2/3+phase;
    const r=radius+spread*Math.cos(theta);
    const x=r*Math.cos(a),y=r*Math.sin(a),z=spread*Math.sin(theta);
    // wSilk's matrix maps the world into the turning braid. Its transpose
    // maps these centres back. Act I's camera points along negative Z.
    return [m[0]*x+m[1]*y+m[2]*z, m[3]*x+m[4]*y+m[5]*z, -m[6]*x-m[7]*y-m[8]*z];
  }
  // Back-project the pen's contact into the orbit camera. Interpolating
  // the two transverse coordinates lets the tip meet the same moving
  // stone under arbitrary pitch, roll, lens and aspect changes.
  function stoneAt(eye,cam,x,y,z,tip,contact,aspect,lens) {
    if (tip && contact) {
      x=lerp(x,(tip[0]*2-1)*z*aspect/lens,contact);
      y=lerp(y,(tip[1]*2-1)*z/lens,contact);
    }
    return [0,1,2].map(i=>eye[i]+cam[i]*x+cam[3+i]*y+cam[6+i]*z);
  }
  EpochViz._paradoxBraid={braidFrame,threadAt,stoneAt};

  const WORLDS = ['knot', 'vault', 'fold', 'well', 'tide', 'drift'];
  const WORLD_BEATS = [27, 24, 27, 30, 25, 28], MORPH = 8;
  const BUDGET = { full: .735e6, home: .48e6, mini: .30e6, tile: .12e6 };
  const TAA_BUDGET = { full: 1.56e6, home: 1.00e6, mini: 0.30e6, tile: 0.12e6 };
  const STEPS = { full: 64, home: 56, mini: 50, tile: 38 };

  EpochViz._paradoxActs = EpochViz._paradoxActs || {};
  EpochViz._paradoxActs.act2 = {
    create(ctx) {
      const drawLyrics = globalThis.EpochVizParadoxLyrics?.create(ctx, 2) || (() => {});
      const G = ctx.gl, gl = G.gl;
      const scene = makeProgram(G, SCENE), taa = makeProgram(G, TAA);
      const bright = makeProgram(G, BRIGHT), blur = makeProgram(G, BLUR), comp = makeProgram(G, COMPOSITE);
      const present = makeProgram(G, PRESENT);
      let finished = null;
      const rt = G.createTarget(4, 4, { type: 'half' });
      const hist = G.createPingPong(4, 4, { type: 'half' });
      const bA = G.createTarget(4, 4, { type: 'half' }), bB = G.createTarget(4, 4, { type: 'half' });
      const wA = G.createTarget(4, 4, { type: 'half' }), wB = G.createTarget(4, 4, { type: 'half' });
      let W = 0, H = 0, rw = 0, rh = 0, tw = 0, th = 0, lastQ = '', resMul = 1, perfT = 0;
      let histValid = false, frameIdx = 0, lastPalId = '';
      let prevRo = [0, 0, 0], prevCam = [1, 0, 0, 0, 1, 0, 0, 0, 1], prevFov = 1.55;

      function sizeTargets() {
        const q = ctx.quality;
        const sc = Math.min(1, Math.sqrt((BUDGET[q] || BUDGET.full) / Math.max(1, W * H)));
        rw = Math.max(2, Math.round(W * sc)); rh = Math.max(2, Math.round(H * sc));
        const tsc = Math.min(1, Math.sqrt((TAA_BUDGET[q] || TAA_BUDGET.full) / Math.max(1, W * H)));
        tw = Math.max(rw, Math.round(W * tsc)); th = Math.max(rh, Math.round(H * tsc));
        rt.resize(rw, rh);
        hist.resize(tw, th);
        hist.clear(0, 0, 0, 1);
        bA.resize(Math.max(2, rw >> 2), Math.max(2, rh >> 2)); bB.resize(bA.width, bA.height);
        wA.resize(Math.max(2, rw >> 4), Math.max(2, rh >> 4)); wB.resize(wA.width, wA.height);
        lastQ = q;
        histValid = false;
      }

      // ---- journey state
      let cur = 0, K = 0, worldBeats = 0, morphing = false, morphDur = MORPH, held = false, heldBeats = 0, posed = null;
      let restTilt = 0;
      let beats = 0, camZ = 0, speed = 1.2, tension = 0, flash = 0, shockR = 99, shockS = 0, energy = 0.45, bass = 0;
      let dropBurst = 0, hatPhase = 0, lastHomeRip = -1;
      let hEnv = 0, ripSlot = 0, driftRise = 0, flow = 0, pulsePhase = 0;
      const kickS = { x: 0, v: 0 }, snareS = { x: 0, v: 0 }, rollS = { x: 0, v: 0 }, dropS = { x: 0, v: 0 };
      const fovS = { x: 1.55, v: 0 }, bassS = { x: 0, v: 0 };
      const rip = new Float32Array(16), palLin = new Float32Array(15), ringM = new Float32Array(27);
      for (let i = 0; i < 4; i++) rip[i * 4 + 2] = 99;

      let entryIdx = 0;
      const morphLog = [];
      return {
        resize(w, h) { W = w; H = h; sizeTargets(); },
        isMorphing() { return morphing || K > 0.001; },
        trace() { return morphLog; },
        prepareHandoff(kind, role) {
          if (kind === '1to2' && role === 'in') {
            cur = (entryIdx++ % 2 === 0) ? 0 : 5; // knot or drift
            K = 0; worldBeats = 2; morphing = false; held = false; posed = null;
            histValid = false; frameIdx = 0;
          }
        },

        // Screenshot hook: { a: 'fold', k: 0.5, f: 0.4 } holds the journey on a world or mid-morph.
        pose(spec) {
          posed = spec ? { a: Math.max(0, WORLDS.indexOf(spec.a)), k: spec.k || 0, f: spec.f === undefined ? 0.4 : spec.f } : null;
          histValid = false;
          frameIdx = 0;
        },
        get stats() { return { rw, rh, tw, th, resMul, world: WORLDS[cur], next: WORLDS[(cur + 1) % 6], K, morphing, held }; },

        drawLyrics,
        frame(audio, t, dt, opts) {
          if (ctx.quality !== lastQ) sizeTargets();
          const outFbo = opts && opts.outFbo ? opts.outFbo : null;
          const outW = (opts && opts.outW) || W, outH = (opts && opts.outH) || H;
          const ho = opts && opts.handoff ? opts.handoff : null;
          const suppressMorph = !!(opts && opts.suppressMorph) || !!ho;
          const pal = ctx.palette;
          if (pal.id !== lastPalId) { lastPalId = pal.id; histValid = false; }
          if (!outFbo) {
            perfT += dt;
            if (perfT > 1.5) {
              perfT = 0;
              const ms = ctx.frameMs, low = ctx.quality === 'tile' || ctx.quality === 'home';
              const next = ms > (low ? 40 : 19.5) ? Math.max(0.55, resMul * 0.88) : ms < (low ? 35 : 17.2) ? Math.min(1, resMul * 1.05) : resMul;
              resMul = next;
            }
          }
          const q = ctx.quality, home = ctx.mode === 'home', calm = home ? 0.45 : 1, I = ctx.intensity * calm;
          const sec = audio.section, bpm = clamp(audio.bpm || 100, 60, 190), db = dt * bpm / 60;
          beats += db;

          // ---- audio: envelopes for light, springs for mass
          if (audio.kick.hit) {
            kickS.v += 9 * (0.5 + 0.5 * audio.kick.strength);
            rollS.v += (ctx.rand() - 0.5) * (sec === 'drop' ? 2.4 : 0.8);
          }
          if (audio.snare.hit) snareS.v+=7;
          if (audio.hat.hit) {
            hEnv = Math.max(hEnv, 0.45 + 0.55 * audio.hat.strength);
            hatPhase = (hatPhase + 0.37) % 1;
          } else if (home) {
            // Gentle ambient twinkle in calm home placement where hat hits may be suppressed.
            hatPhase = (hatPhase + dt * 0.14) % 1;
            hEnv = Math.max(hEnv, 0.22 * (0.5 + 0.5 * Math.sin(beats * TAU * 0.5)));
          }
          hEnv *= Math.exp(-dt * 11);
          spring(kickS, 0, 16, 0.3, dt); spring(snareS, 0, 22, 0.35, dt); spring(rollS, 0, 5, 0.5, dt);
          spring(dropS, 0, 9.5, 0.28, dt);
          bass += (audio.bass - bass) * (1 - Math.exp(-dt / (audio.bass > bass ? 0.02 : 0.16)));
          spring(bassS, bass, 14, 0.45, dt);

          const ant = Math.pow(sstep(0.65, 1, audio.beatPhase), 2) * (sec === 'break' ? 0.3 : 1);
          const punch = (kickS.x - .094 * ant) * I;
          tension = sec === 'build' ? Math.min(1, tension + db / 28) : tension * Math.exp(-dt * 6);
          const eTarget = home ? 0.42 : (sec === 'drop' ? 1 : sec === 'build' ? 0.55 + 0.25 * tension : sec === 'break' ? 0.32 : sec === 'intro' ? 0.4 : 0.5);
          energy += (eTarget - energy) * (1 - Math.exp(-dt * (eTarget > energy ? 9 : 1.2)));

          if (audio.drop && !home) {
            flash = 1; shockR = 0; shockS = 1;
            kickS.v += 6; dropBurst = 1; dropS.v += 8;
            // Tide drop: cascade all four bioluminescent rings immediately.
            if (cur === 4) {
              for (let i = 0; i < 4; i++) {
                rip[i * 4] = (i - 1.5) * 2.4;
                rip[i * 4 + 1] = camZ + 5 + i * 3.2;
                rip[i * 4 + 2] = i * 0.06;
                rip[i * 4 + 3] = 1.0;
              }
            }
          }
          flash *= Math.exp(-dt * 2.3);
          dropBurst *= Math.exp(-dt * 0.82);
          shockR += dt * 26; shockS *= Math.exp(-dt * 0.9);
          const db0 = dropBurst * (home ? 0.12 : 1), ds = Math.max(-0.3, dropS.x) * (home ? 0.12 : 1);

          // ---- journey: beats per world, a morph over the last two bars; a build holds it early,
          // and a drop fires the active world's drop response first, then launches the next morph from it.
          let nxt, Ke, f;
          if (posed) { cur = posed.a; K = posed.k; f = posed.f; } else {
            const userPace = (ctx.settings && ctx.settings.pace) || 1;
            const worldLength = WORLD_BEATS[cur];
            const pace = (sec === 'drop' ? 1.2 : cur === 5 ? 1.15 : 1.0) * userPace;
            worldBeats += db * pace;
            if (audio.drop && !home && !suppressMorph) {
              if (morphing && held) {
                held = false;
                morphDur = Math.min(morphDur, 2.8);
              } else if (!morphing) {
                // Ride the active world's own drop spectacle for 4 beats, then launch the next morph from that momentum.
                worldBeats = Math.max(worldBeats, worldLength - MORPH - 4);
              }
            }
            if (!morphing && !suppressMorph && worldBeats >= worldLength - MORPH) {
              morphing = true;
              morphDur = MORPH;
              held = sec === 'build';
              heldBeats = 0;
              morphLog.push({ t: +t.toFixed(2), end: -1, kind: 'act2-morph', a: WORLDS[cur], b: WORLDS[(cur + 1) % 6], held, beats: MORPH });
            }
            if (morphing) {
              if (held) {
                heldBeats += db;
                if (sec !== 'build' || heldBeats >= 8) held = false;
              }
              const stepK = (db * pace) / morphDur;
              K = held ? Math.min(K + stepK, Math.max(K, 0.32)) : K + stepK;
              if (K >= 1) {
                if (morphLog.length) morphLog[morphLog.length - 1].end = +t.toFixed(2);
                cur = (cur + 1) % 6; K = 0; worldBeats = 0; morphing = false;
              }
            }
            f = Math.min(1, worldBeats / worldLength);
          }
          const hoIn12 = ho && ho.kind === '1to2' && ho.role === 'in' ? clamp(ho.p) : -1;
          const free = hoIn12<0 ? 1 : ease((hoIn12-.63)/.37);
          const thread = hoIn12<0 ? null : braidFrame(hoIn12,outW/outH);
          nxt = (cur + 1) % 6;
          // Even on the alternate Drift arrival the first strand is a
          // solid knot. Let that braid loosen into the lantern field.
          Ke = thread && cur===5 ? 1-free : ease(K);
          const wt = [0, 0, 0, 0, 0, 0];
          wt[cur] = 1 - Ke; wt[nxt] = Ke;

          // ---- camera: always moving forward; calm and unhurried in home placement
          const hoOut23 = ho && ho.kind === '2to3' && ho.role === 'out' ? clamp(ho.p) : -1;
          const sTarget = home
            ? 0.68 + 0.18 * Math.sin(beats * 0.12)
            : (sec === 'drop' ? 3.4 : sec === 'build' ? 1.5 - 1.1 * tension : sec === 'break' ? 0.55 : 1.25);
          const drying=hoOut23<0 ? 0 : ease((hoOut23-.011)/.307);
          const contact=hoOut23<0 ? 0 : ease((hoOut23-.161)/.154);
          const drain=hoOut23<0 ? 0 : ease((hoOut23-.28)/.218);
          const hoSpd = hoIn12 >= 0 ? lerp(1.45, 1.0, ease(hoIn12)) : hoOut23 >= 0 ? lerp(1.0, 0.32, ease(hoOut23)) : 1.0;
          speed += (sTarget * hoSpd - speed) * (1 - Math.exp(-dt * (sTarget > speed ? 8 : 1.5)));
          camZ += (speed + Math.max(0, kickS.x) * 2.1 * energy * I * (hoOut23 >= 0 ? lerp(1, 0.35, ease(hoOut23)) : 1) + ds * 1.4) * dt;
          const bt = beats * TAU;
          restTilt += ((sec === 'break' && !home ? 1 : 0) - restTilt) * (1 - Math.exp(-dt * 2.5));
          const sway = free * calm * (0.6 + 0.4 * energy) * (hoOut23 >= 0 ? lerp(1, 0.25, ease(hoOut23)) : 1);
          const ro = [0.42 * Math.sin(bt / 40) * sway, 0.3 * Math.sin(bt / 28 + 1.3) * sway, camZ];
          const yaw = (0.2 * Math.sin(bt / 32) + 0.07 * Math.sin(bt / 12 + 2)) * sway;
          const pitch = (0.1 * Math.sin(bt / 24 + 0.7) + 0.03 * Math.sin(bt / 9)) * sway + .036 * wt[4];
          const roll = free*(1.-.72*wt[4])*(.14*Math.sin(bt/64)*sway+rollS.x*.086*I+.18*restTilt*Math.sin(bt/48)) * (hoOut23 >= 0 ? lerp(1, 0.2, ease(hoOut23)) : 1);
          const cam = mul(mul(ry(yaw), rx(-pitch)), rz(roll));
          let fovTarget = home ? 1.56 : (1.55 + .15 * tension - .074 * flash - .046 * (sec === 'drop' ? 1 : 0));
          if (hoIn12 >= 0) fovTarget = lerp(1.26, fovTarget, ease(hoIn12));
          spring(fovS, fovTarget, 7, 0.42, dt);
          const fov = thread ? lerp(thread.lens,fovS.x-.05*punch,free) : fovS.x-.05*punch;

          // ---- per-world parameters (with signature build anticipation + drop burst in every world)
          const homeDim = home ? 0.72 : 1;
          flow += dt * (0.25 + 0.5 * energy + 0.46 * db0) + Math.max(0, kickS.x) * dt * 1.2;
          // A periodic speed change keeps the pulse moving through the
          // downbeat. A fractional power would teleport its crest each beat.
          pulsePhase = beats + .094*Math.sin(bt);
          // Track one centre in front of the orbiting camera. The knot
          // changes section and folds in on itself without crossing the lens.
          const form = cur===5 ? 0 : Math.min(4,cur+Ke);
          const hot = sstep(0,1,form);
          const angular = sstep(1,2,form);
          const release = sstep(2,3,form);
          const descent = sstep(3,4,form);
          const fromDrift = cur===5;
          const far = cur===4 ? 1 : descent;
          const away = cur===4 ? Ke : 0;
          const open = .5+.5*Math.cos(audio.barPhase*TAU);
          const portrait = Math.max(1,1.12/(outW/outH));
          const distance = (6.29 - .36*hot - .81*angular + 1.27*release +
            (fromDrift ? 2.*(1.-Ke) : 0) - .13*ds) * portrait;
          const nearDist=thread ? lerp(thread.depth,distance,free) : distance;
          const base = lerp(lerp(nearDist,29,descent),6.4,drying);
          const ox = free*(.29*Math.sin(bt/26)+.17*release)*(1.-descent);
          const oy = free*.16*Math.sin(bt/23)+descent*3.89;
          const knotP=stoneAt(ro,cam,ox,oy,base,ho?.tip,contact,outW/outH,fov);
          if(thread && !free) flow=thread.phase;
          const pitchSilk=.97+.27*Math.sin(bt/29+1.3)+angular*(.54*Math.sin(bt/46+1)-.37);
          const yawSilk=.36*Math.sin(bt/32)+.12*rollS.x+.16*ds+angular*.37*Math.cos(bt/48);
          const spin=flow*.25;
          const knotR = thread ? mul(mul(rx(lerp(thread.pitch,pitchSilk,free)),ry(lerp(thread.yaw,yawSilk,free))),
            rz(lerp(thread.roll,spin,free))) : mul(mul(rx(pitchSilk),ry(yawSilk)),rz(spin));
          const spread = .77+.12*bassS.x+.064*punch-.095*tension+.13*ds+.042*hot;
          const filament = Math.max(.02,.076+.036*Math.max(-.4,punch)+.029*snareS.x+.074*ds)*(1.-.73*sstep(0,.27,form));
          const knotThick = .021 + .012*energy + .006*ds;
          const stoneR = (1.89+.12*open+.093*punch+.157*ds)*(1.-release) + (1.233+.065*punch+.104*ds)*release;
          const beadR=.286*base*Math.min(1,outW/outH)/fov;
          const currentR=cur===5 ? 0 : lerp(stoneR,1.93,descent)*(1.-away*.999);
          const jewel=lerp(currentR,beadR,drying)*(1.-drain);
          const naturalRing = 2.04-.12*tension+.16*ds-.48*hot;
          const knotRing = thread ? lerp(thread.radius,naturalRing,free) : naturalRing;
          const knotBead = fromDrift ? (1 - Ke) : 0;

          // The meridians first grow inside the stone. The three
          // independent orbital planes level out as they meet the tide.
          const seaLevel = ro[1]-1.32-85*drying*drying-(cur===3 ? 18*(1.-Ke)**2 : 22*ease((away-.34)/.66)**2);
          const ringC = [lerp(knotP[0],ro[0],descent),lerp(knotP[1],seaLevel-.93,descent),lerp(knotP[2],camZ+10,descent)];
          const radii = [0,1,2].map(i=>lerp(.64,1.761+.621*i,release)*(1.+.056*punch-.069*tension+.13*ds)*(1.+1.47*descent)*(1.-sstep(.0,.75,drying)));
          for (let i=0;i<3;i++) {
            const k=1.-descent;
            const tilt=.64*Math.sin(bt/(33+i*7)+i*2.35)+.16*i;
            const turn=(.88*Math.sin(flow*(.46-.11*i)+i)+.6*i);
            ringM.set(mul(rx(tilt*k),rz(turn*k)),i*9);
          }

          // The swell stays low enough for an unbroken horizon.
          const curl = cur === 4 ? (.019 + .007*ds + .016*Math.sin(beats*.29)) * sstep(0.06, 0.42, f) * (1 - sstep(0, 0.7, Ke)) : 0;
          const waveH = (.19 + .125*bassS.x + .04*punch + .16*ds*wt[4]) * (0.6 + 0.4 * energy) * (1 + 0.8 * (cur === 4 ? Ke * Ke : 0));
          if (audio.kick.hit && wt[4] > 0.05) {
            const i = (ripSlot = (ripSlot + 1) % 4) * 4;
            rip[i] = ro[0] + (ctx.rand() - 0.5) * 9; rip[i + 1] = camZ + 4 + ctx.rand() * 11; rip[i + 2] = 0; rip[i + 3] = 0.6 + 0.4 * audio.kick.strength;
          } else if (home && wt[4] > 0.1) {
            const bar = Math.floor(beats / 4);
            if (bar !== lastHomeRip) {
              lastHomeRip = bar;
              const i = (ripSlot = (ripSlot + 1) % 4) * 4;
              rip[i] = ro[0] + (ctx.rand() - 0.5) * 7; rip[i + 1] = camZ + 6 + ctx.rand() * 10; rip[i + 2] = 0; rip[i + 3] = 0.55;
            }
          }
          for (let i = 0; i < 4; i++) rip[i * 4 + 2] += dt;

          // The stars draw together and wind back onto the same beaded rope.
          driftRise += dt * (0.22 + 0.3 * energy + 0.45 * db0 * wt[5]);
          const orbScale = (cur===5 ? 1.-sstep(.22,.96,Ke) : sstep(.154,.78,Ke))*(1.+.04*punch+.17*ds*wt[5])*(1.-drying);

          for (let i = 0; i < 5; i++) for (let c = 0; c < 3; c++) palLin[i * 3 + c] = Math.pow(pal.rgb[i][c] / 255, 2.2);

          // ---- scene pass into corner of rt with deterministic Halton sub-pixel jitter
          const morphCost = 4*Ke*(1-Ke);
          const hoRes = outFbo ? 0.78 : 1.0;
          const upscale = q === 'full' && outW * outH > 2.2 * tw * th;
          // Let the temporal resolve reconstruct heavier distance fields at large
          // output sizes. Drift in particular traces every lantern's exit surface.
          const largeBudget = upscale ? 1-.07*wt[1]-.075*wt[2]-.05*wt[3]-.14*wt[4]-.23*wt[5] : 1;
          const dyn = resMul * hoRes * (1-.17*morphCost)*(1-.05*wt[1]-.14*wt[5]) * largeBudget;
          const vw = Math.max(2, Math.round(rw * dyn)), vh = Math.max(2, Math.round(rh * dyn));
          const [jx, jy] = HALTON[frameIdx & 7];
          frameIdx++;

          rt.bind();
          gl.viewport(0, 0, vw, vh);
          gl.useProgram(scene.p);
          const u = scene.u;
          gl.uniform2f(u.uRes, vw, vh);
          gl.uniform2f(u.uJit, jx, jy);
          gl.uniform1f(u.uTime, t);
          gl.uniform1f(u.uSeed, frameIdx % 64);
          gl.uniform1f(u.uFov, fov);
          gl.uniform1f(u.uFar, FAR);
          gl.uniform1f(u.uBubble, 0.34);
          gl.uniform1f(u.uDispBoost, 1 + 1.35 * db0 * wt[1]);
          gl.uniform3f(u.uRo, ro[0], ro[1], ro[2]);
          gl.uniformMatrix3fv(u.uCam, false, cam);
          gl.uniform1i(u.uA, cur);
          gl.uniform1i(u.uSteps, STEPS[q] || 70);
          gl.uniform1i(u.uHits, 2);
          gl.uniform1f(u.uK, Ke);
          gl.uniform1f(u.uMinStep, .00017*wt[1] + .0036*(wt[4]+wt[5]));
          gl.uniform1f(u.uHaze, 0.0004 + 0.0011 * wt[2] + 0.0007 * wt[1]);
          gl.uniform3fv(u.uPal, palLin);
          gl.uniform3f(u.uBg, Math.pow(pal.bgRgb[0] / 255, 2.2), Math.pow(pal.bgRgb[1] / 255, 2.2), Math.pow(pal.bgRgb[2] / 255, 2.2));
          gl.uniform1f(u.uHat,hEnv*(home ? .55 : ctx.intensity));
          gl.uniform1f(u.uGrade,pal.id==='epoch' ? 0 : pal.id==='mono' ? 1 : .68);
          gl.uniform4f(u.uMood, energy, tension, shockR, shockS * I);
          const sl = Math.max(.001,Math.hypot(...knotP.map((x,i)=>x-ro[i])));
          gl.uniform4f(u.uSun,(knotP[0]-ro[0])/sl,(knotP[1]-ro[1])/sl,(knotP[2]-ro[2])/sl,far*(1.-away)*homeDim*(1.-drying));
          gl.uniformMatrix3fv(u.uSilkR, false, knotR);
          gl.uniform3f(u.uSilkP, knotP[0], knotP[1], knotP[2]);
          gl.uniform4f(u.uSilk, flow, thread?lerp(thread.spread,spread,free):spread, lerp(.047,filament,free), pulsePhase);
          const lamp = lerp(.32,.43+.45*energy+.28*Math.max(0,punch)+.36*ds*wt[0],free);
          gl.uniform4f(u.uSilk2, lerp(.019, knotThick, free), lamp * homeDim, knotRing, knotBead);
          gl.uniform1f(u.uForm,cur===5 && hoOut23>=0 ? 4 : form);
          gl.uniform1f(u.uDye,drying);
          gl.uniform1f(u.uJewel,jewel);
          gl.uniform4f(u.uVault,flow,.451+.046*punch+.037*open+.055*ds,flow*1.41,.59+.23*energy+.26*punch+.11*ds);
          gl.uniform4f(u.uFold,.14*open+.061*ds,.55+.26*energy+.13*punch,flow*2.1,open);
          gl.uniform3f(u.uRingC,ringC[0],ringC[1],ringC[2]);
          gl.uniform3f(u.uRadii,radii[0],radii[1],radii[2]);
          gl.uniformMatrix3fv(u.uRingR, false, ringM);
          gl.uniform4f(u.uTide, seaLevel, curl, waveH, (.34 + .41*energy+.38*punch+.59*ds*wt[4]) * homeDim);
          gl.uniform4fv(u.uRip, rip);
          gl.uniform4f(u.uDrift, driftRise, beats * 0.5, orbScale, (.67+.48*energy+.44*Math.max(0,snareS.x)*I) * homeDim);
          gl.uniform4f(u.uDrift2, beats * 0.5 + flow * 0.25, hatPhase, Math.max(0,ds)*wt[5], fromDrift ? Ke : 0);
          G.drawFullscreen();

          // ---- temporal super-resolution resolve (rt -> hist.write at tw x th)
          const taaBlend = !histValid || dt > 0.09 ? 1.0 : clamp((0.18 + 0.12 * Math.max(flash, db0)) * Math.min(2.2, dt * 60), 0.16, 0.72);
          hist.write.bind();
          gl.useProgram(taa.p);
          const tu = taa.u;
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, rt.texture); gl.uniform1i(tu.uCur, 0);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, hist.read.texture); gl.uniform1i(tu.uHist, 1);
          gl.uniform2f(tu.uRtTexel, 1 / rw, 1 / rh);
          gl.uniform2f(tu.uScale, vw / rw, vh / rh);
          gl.uniform2f(tu.uMaxUv, (vw - 0.5) / rw, (vh - 0.5) / rh);
          gl.uniform2f(tu.uJit, jx / vw, jy / vh);
          gl.uniform2f(tu.uRes, tw, th);
          gl.uniform2f(tu.uHistTexel, 1 / tw, 1 / th);
          gl.uniform3f(tu.uRo, ro[0], ro[1], ro[2]);
          gl.uniform3f(tu.uPrevRo, prevRo[0], prevRo[1], prevRo[2]);
          gl.uniformMatrix3fv(tu.uCam, false, cam);
          gl.uniformMatrix3fv(tu.uPrevCam, false, prevCam);
          gl.uniform1f(tu.uFov, fov);
          gl.uniform1f(tu.uPrevFov, prevFov);
          gl.uniform1f(tu.uBlend, taaBlend);
          G.drawFullscreen();
          hist.swap();
          histValid = true;
          prevRo = ro; prevCam = cam; prevFov = fov;

          // ---- bloom from temporally resolved image
          const bloomOn = q !== 'tile';
          if (bloomOn) {
            gl.useProgram(bright.p);
            gl.uniform2f(bright.u.uUv, 1, 1);
            EpochVizBloom.blurBright(G, { bright, blur, rt: hist.read, bA, bB, rw: tw, rh: th, step: 1 });
            gl.useProgram(blur.p);
            wA.bind(); gl.bindTexture(gl.TEXTURE_2D, bA.texture); gl.uniform2f(blur.u.uDir, 1 / bA.width, 0); G.drawFullscreen();
            for (let i = 0; i < 2; i++) {
              wB.bind(); gl.bindTexture(gl.TEXTURE_2D, wA.texture); gl.uniform2f(blur.u.uDir, 1.5 / wA.width, 0); G.drawFullscreen();
              wA.bind(); gl.bindTexture(gl.TEXTURE_2D, wB.texture); gl.uniform2f(blur.u.uDir, 0, 1.5 / wA.height); G.drawFullscreen();
            }
          }

          // Above the resolved image's pixel budget, finish at its native
          // scale and expand the colour image with one sample per output pixel.
          if (upscale) {
            if (!finished) finished = G.createTarget(tw, th, { type: 'byte' });
            else if (finished.width !== tw || finished.height !== th) finished.resize(tw, th);
            finished.bind();
          } else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo);
            gl.viewport(0, 0, outW, outH);
          }
          gl.useProgram(comp.p);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hist.read.texture); gl.uniform1i(comp.u.uScene, 0);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bA.texture); gl.uniform1i(comp.u.uBloom, 1);
          gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, wA.texture); gl.uniform1i(comp.u.uWide, 2);
          const hoStrandBoost = hoOut23 >= 0 ? 1 + 0.18 * Math.sin(Math.PI * hoOut23) : hoIn12 >= 0 ? lerp(.66, 1, free) : 1;
          gl.uniform1f(comp.u.uBloomAmt, bloomOn ? (home ? 0.22 : 0.28 + 0.14 * energy) * (hoOut23 >= 0 ? lerp(1, 0.55, ease(hoOut23)) : 1) : 0);
          gl.uniform1f(comp.u.uExpo, (home ? 0.82 : 1.0) * (0.96 + 0.22 * energy + .064 * ds * calm + 0.08 * Math.max(0,punch) - 0.12 * tension) * hoStrandBoost);
          // Subtle chromatic aberration (3x tighter than v1) so thin rings and seams stay razor sharp.
          gl.uniform1f(comp.u.uCA, (home ? 0.002 : (0.004 + 0.015 * tension + .012 * ds + 0.007 * Math.max(0,punch)) * calm) * (hoOut23 >= 0 ? (1 - ease(hoOut23)) : 1));
          gl.uniform1f(comp.u.uVig, home ? 0.62 : 0.52 + 0.26 * tension);
          gl.uniform1f(comp.u.uTime, t % 100);
          gl.uniform1f(comp.u.uGrain, upscale ? 0 : 1.4 / 255);
          gl.uniform1f(comp.u.uMark, hoOut23>=0 ? 1 : 0);
          gl.uniform1f(comp.u.uSharp, q === 'tile' ? 0.15 : (hoOut23 >= 0 ? lerp(0.42, 0.58, ease(hoOut23)) : 0.42));
          gl.uniform2f(comp.u.uTexel, 1 / tw, 1 / th);
          G.drawFullscreen();
          if (upscale) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo);
            gl.viewport(0, 0, outW, outH);
            gl.useProgram(present.p);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, finished.texture);
            gl.uniform1i(present.u.uImage, 0);
            gl.uniform1f(present.u.uTime, t % 100);
            G.drawFullscreen();
          }
          if (!opts?.journeyLyrics) drawLyrics(audio, t, outW, outH);
        },

        dispose() { rt.dispose(); hist.dispose(); bA.dispose(); bB.dispose(); wA.dispose(); wB.dispose(); finished?.dispose(); },
      };
    },
  };
})();
