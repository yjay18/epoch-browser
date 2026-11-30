/*
 * Paradox — a journey through impossible architecture. Flat tiles fold into stairs that loop back on
 * themselves, cubes line up into a triangle that cannot exist, towers grow storey by storey on the kick,
 * paper cut-outs extrude with the bass, a cube turns inside out, islands float over water that reflects
 * other buildings, an op-art pillar field plays the spectrum, an endless lattice flies past, arches
 * spiral into themselves, and nocturne worlds emerge under a total eclipse: a split obsidian monolith,
 * a sunken Escher stairwell abyss, and a midnight colonnade over black mirror water. Chapters are seeded
 * and change on bars (small transitions) and on drops and section changes (big ones), through 16
 * transitions that never follow themselves — including eclipse nightfall and dimensional rift tears.
 *
 * Rendering: instanced boxes, prisms, cylinders, arches and spheres in one WebGL2 pass with a sun shadow
 * map, 4x MSAA, fog, rim glow and soft contact shading over a painted or eclipsed sky; a camera that
 * morphs between isometric (orthographic) and perspective; a composite pass for screen-space transitions
 * (portal, Droste window, tile flip, paper fold, inversion wipe, mirror, eclipse nightfall, rift tear).
 * Works completely standalone without lyrics; when lyrics are enabled, painted letters extrude into 3D
 * type as each word is sung and the chorus hook word rises as a monument.
 *
 * `pose()` on the instance is a screenshot hook (hidden shots harness only): it fixes the journey on a
 * chapter or a transition at a given progress.
 */
(function () {
  'use strict';
  const { clamp, lerp, createRng } = DotViz.util;
  const PI = Math.PI, TAU = PI * 2, ISO = Math.atan(1 / Math.SQRT2);
  const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const ease5 = (x) => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10); };
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  // ---------------------------------------------------------------- meshes (unit size, centred)
  function pv(o, p, n) { o.push(p[0], p[1], p[2], n[0], n[1], n[2]); }
  function tri(o, a, b, c, n) { pv(o, a, n); pv(o, b, n); pv(o, c, n); }
  function quad(o, a, b, c, d, n) { tri(o, a, b, c, n); tri(o, a, c, d, n); }
  function boxMesh() {
    const o = [], s = 0.5;
    quad(o, [s, -s, -s], [s, s, -s], [s, s, s], [s, -s, s], [1, 0, 0]);
    quad(o, [-s, -s, s], [-s, s, s], [-s, s, -s], [-s, -s, -s], [-1, 0, 0]);
    quad(o, [-s, s, -s], [-s, s, s], [s, s, s], [s, s, -s], [0, 1, 0]);
    quad(o, [-s, -s, s], [-s, -s, -s], [s, -s, -s], [s, -s, s], [0, -1, 0]);
    quad(o, [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s], [0, 0, 1]);
    quad(o, [s, -s, -s], [-s, -s, -s], [-s, s, -s], [s, s, -s], [0, 0, -1]);
    return o;
  }
  // A closed 2D outline (star-shaped around the origin) extruded along z from -0.5 to 0.5.
  function extrudeMesh(pts, smooth) {
    const o = [], n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      tri(o, [0, 0, 0.5], [a[0], a[1], 0.5], [b[0], b[1], 0.5], [0, 0, 1]);
      tri(o, [0, 0, -0.5], [b[0], b[1], -0.5], [a[0], a[1], -0.5], [0, 0, -1]);
      const ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey) || 1;
      const fn = [ey / l, -ex / l, 0];
      const na = smooth ? [a[0] * 2, a[1] * 2, 0] : fn, nb = smooth ? [b[0] * 2, b[1] * 2, 0] : fn;
      pv(o, [a[0], a[1], -0.5], na); pv(o, [b[0], b[1], -0.5], nb); pv(o, [b[0], b[1], 0.5], nb);
      pv(o, [a[0], a[1], -0.5], na); pv(o, [b[0], b[1], 0.5], nb); pv(o, [a[0], a[1], 0.5], na);
    }
    return o;
  }
  function archMesh() {
    const o = [], S = 12, R = 0.25;
    const cols = [[-0.5, -0.5], [-0.25, -0.5]];
    const mid = [];
    for (let k = 0; k <= S; k++) {
      const x = -R + (2 * R * k) / S;
      mid.push([x, Math.sqrt(Math.max(0, R * R - x * x))]);
    }
    const caps = (z, nz) => {
      const strip = (x0, b0, x1, b1) => (nz > 0
        ? quad(o, [x0, b0, z], [x1, b1, z], [x1, 0.5, z], [x0, 0.5, z], [0, 0, 1])
        : quad(o, [x1, b1, z], [x0, b0, z], [x0, 0.5, z], [x1, 0.5, z], [0, 0, -1]));
      strip(-0.5, -0.5, -0.25, -0.5);
      strip(0.25, -0.5, 0.5, -0.5);
      for (let k = 0; k < S; k++) strip(mid[k][0], mid[k][1], mid[k + 1][0], mid[k + 1][1]);
    };
    caps(0.5, 1); caps(-0.5, -1);
    const h = 0.5;
    quad(o, [-h, -h, h], [-h, h, h], [-h, h, -h], [-h, -h, -h], [-1, 0, 0]);
    quad(o, [h, -h, -h], [h, h, -h], [h, h, h], [h, -h, h], [1, 0, 0]);
    quad(o, [-h, h, -h], [-h, h, h], [h, h, h], [h, h, -h], [0, 1, 0]);
    quad(o, [-h, -h, h], [-h, -h, -h], [-R, -h, -h], [-R, -h, h], [0, -1, 0]);
    quad(o, [R, -h, h], [R, -h, -h], [h, -h, -h], [h, -h, h], [0, -1, 0]);
    quad(o, [-R, -h, -h], [-R, 0, -h], [-R, 0, h], [-R, -h, h], [1, 0, 0]);
    quad(o, [R, -h, h], [R, 0, h], [R, 0, -h], [R, -h, -h], [-1, 0, 0]);
    for (let k = 0; k < S; k++) {
      const a = mid[k], b = mid[k + 1];
      const na = [-a[0] / R, -a[1] / R, 0], nb = [-b[0] / R, -b[1] / R, 0];
      pv(o, [a[0], a[1], -h], na); pv(o, [a[0], a[1], h], na); pv(o, [b[0], b[1], h], nb);
      pv(o, [a[0], a[1], -h], na); pv(o, [b[0], b[1], h], nb); pv(o, [b[0], b[1], -h], nb);
    }
    return o;
  }
  function sphereMesh() {
    const o = [], A = 10, B = 16;
    const p = (i, j) => {
      const th = (i / A) * PI, ph = (j / B) * TAU;
      return [0.5 * Math.sin(th) * Math.cos(ph), 0.5 * Math.cos(th), 0.5 * Math.sin(th) * Math.sin(ph)];
    };
    for (let i = 0; i < A; i++) {
      for (let j = 0; j < B; j++) {
        const a = p(i, j), b = p(i + 1, j), c = p(i + 1, j + 1), d = p(i, j + 1);
        for (const v of [a, b, c, a, c, d]) pv(o, v, [v[0] * 2, v[1] * 2, v[2] * 2]);
      }
    }
    return o;
  }
  const circle = [];
  for (let i = 0; i < 28; i++) circle.push([0.5 * Math.cos((i / 28) * TAU), 0.5 * Math.sin((i / 28) * TAU)]);
  const MESH_SRC = [boxMesh, () => extrudeMesh([[0, 0.5], [-0.5, -0.5], [0.5, -0.5]], false),
    () => extrudeMesh(circle, true), archMesh, sphereMesh];
  const BOX = 0, PRISM = 1, CYL = 2, ARCH = 3, BALL = 4;
  const CAP = [3200, 700, 700, 500, 300];

  // ---------------------------------------------------------------- shaders
  const VS = `#version 300 es
layout(location=0) in vec3 aP;
layout(location=1) in vec3 aN;
layout(location=2) in vec4 iA;
layout(location=3) in vec4 iB;
layout(location=4) in vec4 iQ;
layout(location=5) in vec4 iC;
uniform mat4 uVP;
uniform mat4 uLVP;
uniform float uTwist;
uniform vec3 uCen;
uniform float uRefl;
uniform float uMirror;
uniform float uTime;
uniform vec3 uFlatA, uFlatB, uFlatOA, uFlatOB;
out vec3 vW; out vec3 vN; out vec3 vL; out vec3 vS; out vec3 vLN; out vec4 vLS;
flat out vec4 vM;
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vec3 w = iA.xyz + qrot(iQ, aP * iB.xyz);
  vec3 n = qrot(iQ, aN / max(iB.xyz, vec3(1e-3)));
  // Paper transition: squash the world onto a card along a view axis (sign picks the chapter).
  if (iC.z != 0.0) {
    vec3 fn = iC.z > 0.0 ? uFlatA : uFlatB;
    vec3 fo = iC.z > 0.0 ? uFlatOA : uFlatOB;
    w -= fn * dot(w - fo, fn) * abs(iC.z) * 0.97;
  }
  if (uTwist != 0.0) {
    float a = uTwist * (w.y - uCen.y);
    float c = cos(a), s = sin(a);
    vec3 d = w - uCen;
    w = uCen + vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
    n = vec3(c * n.x - s * n.z, n.y, s * n.x + c * n.z);
  }
  if (uRefl > 0.5) {
    w.y = 2.0 * uMirror - w.y;
    n.y = -n.y;
    w.x += sin(w.y * 2.3 + uTime * 1.6) * 0.07;
  }
  vW = w; vN = n; vL = aP; vS = iB.xyz; vLN = aN;
  vM = vec4(iA.w, iB.w, iC.x, iC.y);
  vLS = uLVP * vec4(w, 1.0);
  gl_Position = uVP * vec4(w, 1.0);
  gl_Position.z += iC.w * gl_Position.w;
}`;

  const DITHER = `
float bayer(vec2 p) {
  ivec2 i = ivec2(mod(p, 4.0));
  int k = i.x + i.y * 4;
  float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
  return (m[k] + 0.5) / 16.0;
}`;

  const SHADOW_FS = `#version 300 es
precision highp float;
flat in vec4 vM;
out vec4 o;
${DITHER}
void main() {
  if (vM.z < 0.999 && vM.z < bayer(gl_FragCoord.xy)) discard;
  o = vec4(1.0);
}`;

  const SCENE_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vW; in vec3 vN; in vec3 vL; in vec3 vS; in vec3 vLN; in vec4 vLS;
flat in vec4 vM;
out vec4 o;
uniform sampler2DShadow uShadow;
uniform vec2 uShTexel;
uniform int uPcf;
uniform vec3 uMat[16];
uniform vec3 uSun, uSunCol, uSkyCol, uGndCol, uFogCol, uGlowCol;
uniform vec3 uTarget, uFwd;
uniform float uFogNear, uFogFar, uHFog, uEdge, uRefl, uWater, uTime, uExpo, uRipple, uDark;
${DITHER}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  if (vM.z < 0.999 && vM.z < bayer(gl_FragCoord.xy)) discard;
  int mi = int(vM.x + 0.5);
  vec3 base = uMat[mi];
  vec3 n = normalize(vN);
  float sh = 1.0;
  vec3 sc = vLS.xyz / vLS.w * 0.5 + 0.5;
  if (uRefl < 0.5 && sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) {
    sc.z -= 0.0012 + 0.0025 * (1.0 - max(dot(n, uSun), 0.0));
    if (uPcf > 1) {
      sh = 0.0;
      for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) sh += texture(uShadow, vec3(sc.xy + vec2(x, y) * uShTexel * 1.6, sc.z));
      sh /= 9.0;
    } else sh = texture(uShadow, sc);
  }
  float ndl = max(dot(n, uSun), 0.0);
  vec3 amb = mix(uGndCol, uSkyCol, 0.5 + 0.5 * n.y);
  float hb = (vL.y + 0.5) * vS.y;
  float ao = 1.0 - 0.42 * exp(-hb * 1.8) * (1.0 - abs(n.y));
  vec3 an = abs(vLN);
  vec3 e3 = (0.5 - abs(vL)) * vS;
  float ed = 9.0;
  if (an.x < 0.5) ed = min(ed, e3.x);
  if (an.y < 0.5) ed = min(ed, e3.y);
  if (an.z < 0.5) ed = min(ed, e3.z);
  float line = (1.0 - smoothstep(0.0, 0.04, ed)) * uEdge;
  vec3 col = base * (amb * ao * 0.8 + uSunCol * ndl * sh * 1.05);
  col += mix(base * 0.25, base * 0.65 + uGlowCol * 0.16, uDark) * line;
  if (uDark > 0.01) {
    float rim = pow(1.0 - max(dot(n, -uFwd), 0.0), 2.6) * uDark;
    col += (uSkyCol * 0.9 + uGlowCol * 0.24) * rim * (0.45 + 0.55 * sh);
  }
  col += base * vM.y * (2.4 + 0.95 * uDark) + uGlowCol * vM.w;
  float alpha = 1.0;
  if (uWater > 0.5) {
    float d = length(vW.xz);
    float rip = sin(d * 4.0 - uTime * 1.8) * 0.5 + 0.5;
    float ring = exp(-abs(d - uRipple * 9.0) * 3.0) * (1.0 - clamp(uRipple, 0.0, 1.0));
    vec3 wCol = mix(uFogCol * 0.42 + uSunCol * (rip * 0.015 + ring * 0.25) + base * 0.1,
                    uFogCol * 0.22 + uGlowCol * (rip * 0.014 + ring * 0.62) + base * 0.08, uDark);
    col = wCol;
    alpha = mix(0.5, 0.34, uDark);
  }
  float fz = dot(vW - uTarget, uFwd);
  float fog = smoothstep(uFogNear, uFogFar, fz);
  float hf = uRefl > 0.5 ? 0.0 : smoothstep(uHFog, uHFog - 5.0, vW.y);
  col = mix(col, uFogCol, clamp(max(fog, hf), 0.0, 1.0) * 0.94);
  if (uRefl > 0.5) col = mix(col, uFogCol * mix(0.55, 0.3, uDark), mix(0.35, 0.22, uDark));
  col = aces(col * uExpo);
  o = vec4(pow(col, vec3(1.0 / 2.2)), alpha);
}`;

  const SKY_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform vec2 uRes;
uniform float uRoll, uTime, uMix, uBass, uBeat;
uniform vec3 uTopA, uHorA, uLowA, uSunA; uniform vec3 uSkyA; // sun x, sun y, horizon
uniform vec3 uTopB, uHorB, uLowB, uSunB; uniform vec3 uSkyB;
uniform float uSunRA, uSunRB;
uniform int uStyleA, uStyleB;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 sky(vec2 q, vec3 top, vec3 hor, vec3 low, vec3 sunc, vec3 sp, float sr, int st) {
  float y = q.y - sp.z;
  vec3 c = mix(hor, top, smoothstep(0.0, 0.8, y));
  c = mix(c, low, smoothstep(0.0, -0.7, y));
  if (sr > 0.0) {
    float d = length(q - sp.xy);
    if (st == 4) {
      // Total solar eclipse: blazing corona, diamond-ring crescent and pitch-black occulting disc.
      vec2 dir = normalize(q - sp.xy + vec2(1e-4));
      float diam = pow(max(0.0, dot(dir, normalize(vec2(0.62, 0.78)))), 5.0);
      c += sunc * (exp(-max(0.0, d - sr) * 15.0) * (0.85 + 0.45 * uBeat) + exp(-d * 3.6) * 0.28);
      c += sunc * (1.2 + 1.4 * diam) * smoothstep(0.011, 0.0, abs(d - sr * 1.02));
      c += sunc * 0.22 * smoothstep(0.0035, 0.0, abs(d - sr * (1.42 + 0.08 * uBeat)));
      c = mix(c, top * 0.14, smoothstep(sr + 0.004, sr - 0.003, d));
    } else {
      // A paper sun: a soft halo, a disc lighter at the top and a thin ring that breathes with the beat.
      c += sunc * exp(-d * 3.4) * 0.2;
      c = mix(c, sunc * (1.0 + 0.3 * (q.y - sp.y) / sr), smoothstep(sr + 0.0025, sr - 0.0025, d));
      c += sunc * 0.22 * smoothstep(0.004, 0.0, abs(d - sr * (1.22 + 0.06 * uBeat)));
    }
  }
  if (st == 1) {
    float m = sin(length(q - vec2(-0.35, 0.12)) * 56.0 + uTime * 0.7) * sin(length(q - vec2(0.38, -0.06)) * 56.0 - uTime * 0.5);
    c = mix(c, c * 0.74, smoothstep(-0.05, 0.05, m) * (0.3 + 0.3 * uBass));
  } else if (st == 2) {
    vec2 g = fract(q * 20.0) - 0.5;
    c += hor * smoothstep(0.11, 0.04, length(g)) * (0.18 + 0.3 * uBass);
  } else if (st == 3) {
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float h = sp.z - 0.12 - fi * 0.1 + 0.05 * sin(q.x * (2.2 + fi) + fi * 1.7 + uTime * 0.04 * (fi + 1.0));
      c = mix(c, mix(hor, low, 0.3 + fi * 0.2), (1.0 - smoothstep(h - 0.002, h + 0.002, q.y)) * 0.85);
    }
  } else if (st == 4) {
    // Nocturne starfield + vertical aurora veil + distant eclipse horizon silhouette.
    vec2 sc = q * 34.0;
    vec2 id = floor(sc);
    vec2 gv = fract(sc) - 0.5;
    float h1 = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
    float h2 = fract(sin(dot(id, vec2(269.5, 183.3))) * 43758.5453);
    if (h1 > 0.84) {
      vec2 off = (vec2(h1, h2) - 0.5) * 0.62;
      float tw = 0.55 + 0.45 * sin(uTime * (1.8 + h2 * 3.5) + h1 * 40.0);
      float stVis = smoothstep(-0.05, 0.35, y) * (sr > 0.0 ? smoothstep(sr * 1.08, sr * 1.35, length(q - sp.xy)) : 1.0);
      c += sunc * smoothstep(0.085, 0.015, length(gv - off)) * tw * stVis * (0.38 + 0.35 * uBeat);
    }
    float veil = sin(q.x * 6.5 + uTime * 0.14) * sin(q.x * 11.0 - uTime * 0.09);
    c += hor * max(0.0, veil) * exp(-abs(y - 0.18) * 5.0) * (0.28 + 0.35 * uBass);
    for (int i = 0; i < 2; i++) {
      float fi = float(i);
      float r = 0.24 + fi * 0.17 + uBeat * 0.012;
      float dd = abs(length(q - sp.xy) - r);
      c += sunc * 0.12 * smoothstep(0.0025, 0.0, dd);
    }
  } else {
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      vec2 cen = vec2(sin(uTime * 0.025 + fi * 2.1) * 0.7, sp.z + 0.22 + 0.12 * cos(uTime * 0.03 + fi * 1.3));
      float r = 0.06 + fi * 0.045 + uBeat * 0.008;
      float dd = abs(length(q - cen) - r);
      c += hor * 0.35 * smoothstep(0.003, 0.0, dd);
    }
  }
  return c;
}
void main() {
  vec2 q = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float c = cos(uRoll), s = sin(uRoll);
  q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);
  vec3 col = sky(q, uTopA, uHorA, uLowA, uSunA, uSkyA, uSunRA, uStyleA);
  if (uMix > 0.001) col = mix(col, sky(q, uTopB, uHorB, uLowB, uSunB, uSkyB, uSunRB, uStyleB), uMix);
  o = vec4(pow(aces(col), vec3(1.0 / 2.2)), 1.0);
}`;

  const COMP_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D uA;
uniform sampler2D uB;
uniform int uType;
uniform float uP, uTime, uVig, uLift, uSeed;
uniform vec2 uRes;
uniform vec3 uRim;
const float PI = 3.14159265;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1)) + uSeed) * 43758.5453); }
vec3 SA(vec2 uv) { return texture(uA, clamp(uv, 0.0, 1.0)).rgb; }
vec3 SB(vec2 uv) { return texture(uB, clamp(uv, 0.0, 1.0)).rgb; }
float archSD(vec2 q) {
  vec2 d = abs(q - vec2(0.0, -0.5)) - vec2(0.5, 0.5);
  float box = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  return min(box, length(q) - 0.5);
}
void main() {
  vec2 uv = v_uv;
  float asp = uRes.x / uRes.y;
  vec2 c = (uv - 0.5) * vec2(asp, 1.0);
  float p = clamp(uP, 0.0, 1.0);
  float e = p * p * (3.0 - 2.0 * p);
  vec3 col;
  if (uType == 1) {
    float s = mix(0.015, 3.4, pow(e, 1.6));
    vec2 q = (c - vec2(0.0, -0.22)) / s;
    float d = archSD(q) * s;
    vec3 a = SA(0.5 + (uv - 0.5) * (1.0 - 0.4 * e));
    vec3 b = SB(0.5 + (uv - 0.5) * mix(0.5, 1.0, e));
    col = d < 0.0 ? b : a;
    col += uRim * (exp(-abs(d) * 70.0) * 1.3 + exp(-abs(d) * 10.0) * 0.3) * (1.0 - e);
    col *= d > 0.0 ? 1.0 - 0.35 * exp(-d * 18.0) * (1.0 - e) : 1.0;
  } else if (uType == 2) {
    float w = 0.3;
    vec2 q = c / pow(1.0 / w, e);
    vec2 win = vec2(0.5 * asp, 0.5) * w;
    int lvl = 0;
    for (int i = 0; i < 5; i++) {
      if (abs(q.x) < win.x && abs(q.y) < win.y) { q /= w; lvl++; } else break;
    }
    vec2 suv = q / vec2(asp, 1.0) + 0.5;
    col = (lvl % 2 == 0) ? SA(suv) : SB(suv);
    vec2 dd = abs(q) - win;
    float fr = abs(max(dd.x, dd.y));
    col = mix(col, uRim, smoothstep(0.016, 0.004, fr) * 0.85);
    if (lvl >= 1) col = mix(SA(uv), col, smoothstep(0.0, 0.12, p));
    if (lvl >= 2) col = mix(col, SB(uv), smoothstep(0.72, 1.0, p));
  } else if (uType == 3) {
    float k = 4.5, a = 0.57735;
    vec2 g = vec2(a * c.x + c.y, -a * c.x + c.y) * k;
    vec2 id = floor(g);
    vec2 gc = id + 0.5;
    vec2 cs = vec2((gc.x - gc.y) / (2.0 * a * k), (gc.x + gc.y) / (2.0 * k));
    float delay = clamp(0.5 + cs.x * 0.28 + cs.y * 0.3, 0.0, 1.0) * 0.5 + hash(id) * 0.1;
    float lp = clamp((p - delay) / 0.4, 0.0, 1.0);
    float fx = cos(lp * PI);
    float sx = max(abs(fx), 1e-3);
    vec2 src = cs + vec2((c.x - cs.x) / sx, c.y - cs.y);
    vec2 gs = vec2(a * src.x + src.y, -a * src.x + src.y) * k;
    bool inside = floor(gs) == id;
    vec2 suv = src / vec2(asp, 1.0) + 0.5;
    vec3 face = fx > 0.0 ? SA(suv) : SB(suv);
    face *= 0.5 + 0.5 * sx;
    vec2 f = fract(gs) - 0.5;
    face = mix(face, uRim, smoothstep(0.44, 0.5, max(abs(f.x), abs(f.y))) * 0.5 * (1.0 - sx));
    col = inside ? face : mix(SA(uv), SB(uv), lp) * 0.3;
  } else if (uType == 4) {
    vec2 n = normalize(vec2(1.0, 0.3));
    float x = dot(c, n);
    float th = e * PI, ct = cos(th), st = sin(th);
    col = x < 0.0 ? SA(uv) : SB(uv);
    if (abs(ct) > 1e-3) {
      float s = x / ct;
      if (s > 0.0 && s < 1.6) {
        if (ct > 0.0) col = SA((c + n * (s - x)) / vec2(asp, 1.0) + 0.5) * (0.55 + 0.45 * ct);
        else col = SB(uv) * (0.65 + 0.35 * -ct);
      }
    }
    col *= 1.0 - 0.4 * exp(-abs(x) * 12.0) * st;
  } else if (uType == 5) {
    float r = length(c);
    float front = e * 1.7;
    float inside = smoothstep(front, front - 0.02, r);
    vec3 b = SB(uv);
    b = mix(1.0 - b, b, clamp((front - r) * 4.0, 0.0, 1.0));
    col = mix(SA(uv), b, inside);
    col = mix(col, 1.0 - col, exp(-abs(r - front) * 28.0) * 0.75 * (1.0 - e * 0.5));
  } else if (uType == 6) {
    float k = sin(p * PI);
    float N = floor(mix(1.0, 7.0, k)) * 2.0;
    float a = atan(c.y, c.x), r = length(c);
    float seg = 2.0 * PI / N;
    float m = mod(a + uTime * 0.2, seg);
    m = min(m, seg - m);
    vec2 kuv = vec2(cos(m), sin(m)) * r * (1.0 - 0.18 * k) / vec2(asp, 1.0) + 0.5;
    vec2 suv = mix(uv, kuv, smoothstep(0.0, 0.35, k));
    col = mix(SA(suv), SB(suv), smoothstep(0.42, 0.58, p));
  } else if (uType == 7) {
    // Eclipse shadow wipe: totality sweeps outward with a blazing corona & diamond-ring flare.
    vec2 orig = vec2(0.0, 0.04);
    vec2 q = c - orig;
    float r = length(q);
    float rad = mix(0.02, length(vec2(asp, 1.0)) * 0.78, pow(e, 1.35));
    float d = r - rad;
    vec2 dir = q / max(r, 1e-4);
    float fade = sin(p * PI);
    float warp = exp(-abs(d) * 14.0) * 0.018 * fade;
    vec2 uvA = uv + dir * warp;
    vec2 uvB = 0.5 + (uv - 0.5) * mix(1.12, 1.0, e) - dir * warp * 0.6;
    vec3 a = SA(uvA);
    a *= 1.0 - 0.58 * exp(-max(0.0, d) * 6.5) * fade;
    vec3 b = SB(uvB);
    float inside = smoothstep(0.014, -0.014, d);
    col = mix(a, b, inside);
    float diam = pow(max(0.0, dot(dir, normalize(vec2(0.64, 0.76)))), 7.0);
    float ring = exp(-abs(d) * 58.0) * (1.35 + 1.55 * diam) + exp(-abs(d) * 12.0) * 0.36;
    float innerHalo = exp(-max(0.0, -d) * 18.0) * 0.25;
    col += uRim * (ring + innerHalo) * (1.0 - 0.85 * pow(e, 2.2));
  } else if (uType == 8) {
    // Dimensional architectural rift: Scene A cleaves diagonally & shears apart, exposing Scene B inside.
    float ang = -0.46 + sin(uSeed * 1.7) * 0.24;
    vec2 n = vec2(cos(ang), sin(ang));
    vec2 t = vec2(-n.y, n.x);
    float dist = dot(c, n);
    float halfW = mix(0.0, length(vec2(asp, 1.0)) * 0.68, pow(e, 1.25));
    float sgn = dist >= 0.0 ? 1.0 : -1.0;
    float fade = 1.0 - pow(e, 2.5);
    if (abs(dist) < halfW) {
      vec2 uvB = 0.5 + (uv - 0.5) * mix(1.18, 1.0, e);
      col = SB(uvB);
      float wall = halfW - abs(dist);
      col *= 1.0 - 0.55 * exp(-wall * 14.0) * fade;
      col += uRim * (exp(-wall * 70.0) * 1.65 + exp(-wall * 15.0) * 0.34) * fade;
    } else {
      vec2 shift = (n * halfW + t * halfW * 0.34) * sgn;
      vec2 uvA = (c - shift) / vec2(asp, 1.0) + 0.5;
      col = SA(uvA);
      float edge = abs(dist) - halfW;
      col *= 0.82 + 0.18 * (1.0 - e);
      col += uRim * (exp(-edge * 80.0) * 1.45 + exp(-edge * 20.0) * 0.26) * fade;
    }
  } else {
    col = SA(uv);
  }
  vec2 d = uv - 0.5;
  col *= 1.0 - uVig * dot(d, d) * 1.6;
  col += uLift;
  float g = hash(gl_FragCoord.xy + fract(uTime) * 91.0);
  o = vec4(col + (g - 0.5) / 160.0, 1.0);
}`;

  const QUAD_VS = `#version 300 es
uniform vec4 uQuad;
out vec2 v_uv;
void main() {
  int id = gl_VertexID;
  vec2 c = vec2((id == 1 || id == 2 || id == 4) ? 1.0 : 0.0, (id == 2 || id == 4 || id == 5) ? 1.0 : 0.0);
  v_uv = c;
  gl_Position = vec4(mix(uQuad.xy, uQuad.zw, c), 0.0, 1.0);
}`;

  const TYPE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D uT;
uniform vec2 uDir;
uniform vec2 uShOff;
uniform int uN, uSteps;
uniform vec4 uRect[16];
uniform float uDepth[16], uFold[16], uGlow[16], uAlpha[16];
uniform vec3 uPaint, uLit, uSide, uSideFar;
float cov(int i, vec2 uv) {
  vec4 r = uRect[i];
  float f = max(uFold[i], 0.02);
  vec2 q = vec2(uv.x, r.y + (uv.y - r.y) / f);
  if (q.x < r.x || q.x > r.z || q.y < r.y || q.y > r.w) return 0.0;
  return texture(uT, q).a;
}
void main() {
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uN) break;
    float a = uAlpha[i];
    if (a < 0.003) continue;
    vec4 r = uRect[i];
    vec2 ext = uDir * uDepth[i];
    if (v_uv.x < r.x - 0.01 || v_uv.x > r.z + ext.x + uShOff.x + 0.01 || v_uv.y > r.w + 0.01 || v_uv.y < r.y + ext.y + uShOff.y - 0.01) continue;
    float front = cov(i, v_uv);
    float body = 0.0, bt = 0.0;
    if (uDepth[i] > 0.002) {
      float st = 1.0 / float(uSteps);
      for (int k = 1; k <= 64; k++) {
        if (k > uSteps) break;
        float s = float(k) * st;
        float cv = cov(i, v_uv - ext * s);
        if (cv > 0.35) {
          // Refine where the extrusion starts so its sides shade smoothly instead of in bands.
          float lo = s - st, hi = s;
          for (int j = 0; j < 3; j++) { float m = 0.5 * (lo + hi); if (cov(i, v_uv - ext * m) > 0.35) hi = m; else lo = m; }
          body = cv; bt = hi; break;
        }
      }
    }
    float shd = cov(i, v_uv - ext - uShOff) * 0.55;
    vec3 fc = mix(uPaint, uLit, uGlow[i]);
    vec3 bc = mix(uSide, uSideFar, bt) * (0.85 + uGlow[i] * 0.3);
    vec4 layer = vec4(0.0, 0.0, 0.0, shd);
    layer = vec4(bc * body, body) + layer * (1.0 - body);
    layer = vec4(fc * front, front) + layer * (1.0 - front);
    acc += layer * a * (1.0 - acc.a);
  }
  o = acc;
}`;

  // ---------------------------------------------------------------- small mat4 helpers (column-major)
  function mul(o, a, b) {
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  }
  function lookAt(o, ex, ey, ez, tx, ty, tz, ux, uy, uz) {
    let fx = tx - ex, fy = ty - ey, fz = tz - ez;
    let l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
    let sx = fy * uz - fz * uy, sy = fz * ux - fx * uz, sz = fx * uy - fy * ux;
    l = Math.hypot(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l;
    const vx = sy * fz - sz * fy, vy = sz * fx - sx * fz, vz = sx * fy - sy * fx;
    o[0] = sx; o[1] = vx; o[2] = -fx; o[3] = 0;
    o[4] = sy; o[5] = vy; o[6] = -fy; o[7] = 0;
    o[8] = sz; o[9] = vz; o[10] = -fz; o[11] = 0;
    o[12] = -(sx * ex + sy * ey + sz * ez); o[13] = -(vx * ex + vy * ey + vz * ez); o[14] = fx * ex + fy * ey + fz * ez; o[15] = 1;
    return o;
  }
  function perspective(o, fovy, asp, n, f) {
    const t = 1 / Math.tan(fovy / 2);
    o.fill(0);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f);
    return o;
  }
  function ortho(o, r, t, n, f) {
    o.fill(0);
    o[0] = 1 / r; o[5] = 1 / t; o[10] = -2 / (f - n); o[14] = -(f + n) / (f - n); o[15] = 1;
    return o;
  }

  // ---------------------------------------------------------------- journey vocabulary
  const CHAPTERS = ['stairs', 'triangle', 'towers', 'cutouts', 'cube', 'islands', 'moire', 'lattice', 'spiral', 'eclipse', 'abyss', 'cathedral'];
  // Composite transitions blend two separately rendered scenes; the rest happen inside one world.
  const COMPOSITE = { portal: 1, droste: 2, tiles: 3, paperfold: 4, invert: 5, mirror: 6, eclipse: 7, rift: 8 };
  const BIG = ['shatter', 'gravity', 'droste', 'portal', 'invert', 'morph', 'extrude', 'paper', 'eclipse', 'rift'];
  const SMALL = ['fold', 'twist', 'reveal', 'tiles', 'paperfold', 'mirror', 'extrude', 'portal', 'morph', 'paper', 'eclipse', 'rift'];
  const CALM = ['fold', 'reveal', 'tiles', 'extrude', 'twist', 'paper', 'eclipse'];
  const DOT_LITE = [255, 236, 218];

  DotViz.register({
    id: 'paradox',
    name: 'Paradox',
    description: 'A journey through impossible architecture: tiles fold into endless stairs, towers grow on the kick, the world turns on the drop.',
    kind: 'gl',
    accent: '255,179,107',
    settings: [
      { key: 'pace', label: 'Pace', type: 'range', min: 0.5, max: 2, step: 0.1, default: 1 },
      { key: 'shadows', label: 'Shadows', type: 'toggle', default: true },
    ],
    create(ctx) {
      const G = ctx.gl, gl = G.gl;
      const rand = createRng(Math.floor(ctx.rand() * 4294967295));

      // ---- programs
      const uniformsOf = (p) => {
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
          const info = gl.getActiveUniform(p, i);
          u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
        }
        return u;
      };
      const prog = (vs, fs) => { const p = G.createProgram(vs, fs); return { p, u: uniformsOf(p) }; };
      const scene = prog(VS, SCENE_FS);
      const shadowP = prog(VS, SHADOW_FS);
      const sky = prog(G.FULLSCREEN_VERT, SKY_FS);
      const comp = prog(G.FULLSCREEN_VERT, COMP_FS);
      const typeP = prog(QUAD_VS, TYPE_FS);
      const emptyVao = G.createVertexArray();

      // ---- meshes and instance lists
      const meshes = MESH_SRC.map((make) => {
        const data = new Float32Array(make());
        const vbo = G.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        return { vbo, count: data.length / 6 };
      });
      function makeList(m, cap) {
        const data = new Float32Array(cap * 16), buf = G.createBuffer(), vao = G.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, meshes[m].vbo);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
        for (let k = 0; k < 4; k++) {
          gl.enableVertexAttribArray(2 + k);
          gl.vertexAttribPointer(2 + k, 4, gl.FLOAT, false, 64, k * 16);
          gl.vertexAttribDivisor(2 + k, 1);
        }
        gl.bindVertexArray(null);
        return { m, cap, data, buf, vao, n: 0 };
      }
      const OPA = CAP.map((c, m) => makeList(m, c));
      const REF = CAP.map((c, m) => makeList(m, c >> 1));
      const GLS = makeList(BOX, 8);
      const ALL = [...OPA, ...REF, GLS];

      // ---- render targets: MSAA scene, resolved A/B, shadow map
      const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
      const msaaFbo = G.createFramebuffer(), msaaColor = G.createRenderbuffer(), msaaDepth = G.createRenderbuffer();
      const tA = G.createTarget(4, 4, { type: 'byte' }), tB = G.createTarget(4, 4, { type: 'byte' });
      const shadowTex = G.createTexture(), shadowFbo = G.createFramebuffer();
      let shadowSize = 0;
      function sizeShadow(n) {
        if (n === shadowSize) return;
        shadowSize = n;
        gl.bindTexture(gl.TEXTURE_2D, shadowTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, n, n, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
        gl.drawBuffers([gl.NONE]);
        gl.readBuffer(gl.NONE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }

      const BUDGET = { full: 3.0e6, home: 1.1e6, mini: 0.35e6, tile: 0.2e6 };
      let W = 0, H = 0, rw = 0, rh = 0, lastQ = '', dyn = 1, dynAt = 0, samples = 0;
      function sizeTargets() {
        const q = ctx.quality;
        const sc = Math.min(1, Math.sqrt((BUDGET[q] || BUDGET.full) / Math.max(1, W * H))) * dyn;
        rw = Math.max(2, Math.round(W * sc));
        rh = Math.max(2, Math.round(H * sc));
        samples = Math.min(q === 'full' || q === 'home' ? 4 : 2, maxSamples);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaColor);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, rw, rh);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaDepth);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, rw, rh);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaColor);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msaaDepth);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        tA.resize(rw, rh);
        tB.resize(rw, rh);
        sizeShadow(q === 'full' ? 2048 : q === 'home' ? 1024 : 512);
        lastQ = q;
      }

      // ---- palette (linear) and per-chapter materials
      const pal = { slot: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], bg: [0, 0, 0], lite: [0, 0, 0], id: '' };
      const toLin = (rgb, out) => { for (let i = 0; i < 3; i++) out[i] = Math.pow(rgb[i] / 255, 2.2); return out; };
      function syncPalette() {
        const p = ctx.palette;
        if (p.id === pal.id) return;
        pal.id = p.id;
        for (let i = 0; i < 5; i++) toLin(p.rgb[i], pal.slot[i]);
        toLin(p.bgRgb, pal.bg);
        toLin(p.id === 'dot' ? DOT_LITE : p.rgb[2], pal.lite);
      }
      const mix3 = (o, k, a, b, t, s = 1) => { for (let i = 0; i < 3; i++) o[k + i] = (a[i] + (b[i] - a[i]) * t) * s; };
      // mats: 0 stone, 1-3,5 pastel (or obsidian in dark chapters) accents, 4 deep, 6 glow, 7 water
      function chapterLook(c) {
        const s = c.slots.map((i) => pal.slot[i]);
        const m = c.mats, L = pal.lite, k = c.sky;
        if (c.def.dark) {
          mix3(m, 0, pal.bg, s[3], 0.14, 0.44);
          for (let i = 0; i < 3; i++) m[i] += 0.01;
          mix3(m, 3, pal.bg, s[0], 0.30, 0.56);
          mix3(m, 6, pal.bg, s[1], 0.28, 0.54);
          mix3(m, 9, pal.bg, s[2], 0.22, 0.48);
          mix3(m, 12, pal.bg, s[3], 0.06, 0.24);
          for (let i = 12; i < 15; i++) m[i] += 0.004;
          mix3(m, 15, pal.bg, s[3], 0.32, 0.64);
          mix3(m, 18, s[0], L, 0.56, 1.25);
          mix3(m, 21, pal.bg, s[1], 0.12, 0.30);
          mix3(k.top, 0, pal.bg, s[3], 0.03, 0.14);
          mix3(k.hor, 0, pal.bg, s[1], 0.16, 0.34);
          mix3(k.low, 0, pal.bg, s[0], 0.04, 0.15);
          mix3(k.sun, 0, L, s[0], 0.46, 1.65);
          mix3(k.fog, 0, k.hor, k.top, 0.55, 0.88);
          mix3(k.amb, 0, k.hor, L, 0.14, 0.38);
          mix3(k.gnd, 0, pal.bg, s[0], 0.10, 0.26);
          for (let i = 0; i < 3; i++) k.gnd[i] += 0.008;
          return;
        }
        mix3(m, 0, L, s[0], 0.06, 0.92);
        mix3(m, 3, s[0], L, 0.38);
        mix3(m, 6, s[1], L, 0.3);
        mix3(m, 9, s[2], L, 0.22);
        mix3(m, 12, pal.bg, s[3], 0.3);
        for (let i = 12; i < 15; i++) m[i] += 0.015;
        mix3(m, 15, s[3], L, 0.25);
        mix3(m, 18, s[0], L, 0.1);
        mix3(m, 21, pal.bg, s[1], 0.45);
        mix3(k.top, 0, pal.bg, s[3], 0.07);
        mix3(k.hor, 0, pal.bg, s[1], 0.4);
        mix3(k.low, 0, pal.bg, s[0], 0.14);
        mix3(k.sun, 0, L, s[1], 0.45, 1.35);
        mix3(k.fog, 0, k.hor, k.low, 0.08, 0.95);
        mix3(k.amb, 0, k.hor, L, 0.12, 0.6);
        mix3(k.gnd, 0, pal.bg, s[0], 0.3, 0.9);
        for (let i = 0; i < 3; i++) k.gnd[i] += 0.02;
      }

      // ---- emit: one instance into the current list, through the active transition modifier
      let QX = 0, QY = 0, QZ = 0, QW = 1, TINT = 0, VIS = 1, BIAS = 0;
      let LISTS = OPA, ROLE = 0, TK = '', TP = 0, MATOFF = 0, WYAW = 0, NEXTI = 0, SWEEP = 0;
      let CX = 0, CY = 0, CZ = 0, CR = 1, GY = 0;
      const I = { x: 0, y: 0, z: 0, sx: 1, sy: 1, sz: 1, qx: 0, qy: 0, qz: 0, qw: 1, vis: 1, flat: 0 };
      // Paper transition: how flat each chapter is, its card normals (A, B) and card centres.
      let PFA = 0, PFB = 0;
      const FLAT = new Float32Array(12);
      function rot(ax, ay, az, a) {
        const s = Math.sin(a / 2);
        QX = ax * s; QY = ay * s; QZ = az * s; QW = Math.cos(a / 2);
      }
      // Pre-multiply the pending rotation by another axis-angle (applied after it).
      function rotThen(ax, ay, az, a) {
        const s = Math.sin(a / 2), bx = ax * s, by = ay * s, bz = az * s, bw = Math.cos(a / 2);
        const x = bw * QX + bx * QW + by * QZ - bz * QY, y = bw * QY - bx * QZ + by * QW + bz * QX;
        const z = bw * QZ + bx * QY - by * QX + bz * QW, w = bw * QW - bx * QX - by * QY - bz * QZ;
        QX = x; QY = y; QZ = z; QW = w;
      }
      // Rotate the current instance about a pivot (world space).
      function turn(ax, ay, az, a, px, py, pz) {
        const s = Math.sin(a / 2), bx = ax * s, by = ay * s, bz = az * s, bw = Math.cos(a / 2);
        const vx = I.x - px, vy = I.y - py, vz = I.z - pz;
        const cx = by * vz - bz * vy + bw * vx, cy = bz * vx - bx * vz + bw * vy, cz = bx * vy - by * vx + bw * vz;
        I.x = px + vx + 2 * (by * cz - bz * cy); I.y = py + vy + 2 * (bz * cx - bx * cz); I.z = pz + vz + 2 * (bx * cy - by * cx);
        const x = bw * I.qx + bx * I.qw + by * I.qz - bz * I.qy, y = bw * I.qy - bx * I.qz + by * I.qw + bz * I.qx;
        const z = bw * I.qz + bx * I.qy - by * I.qx + bz * I.qw, w = bw * I.qw - bx * I.qx - by * I.qy - bz * I.qz;
        I.qx = x; I.qy = y; I.qz = z; I.qw = w;
      }
      let PVON = false, PAX = 0, PAY = 0, PAZ = 0, PANG = 0, PPX = 0, PPY = 0, PPZ = 0;
      function pivotNext(ax, ay, az, a, px, py, pz) { PVON = true; PAX = ax; PAY = ay; PAZ = az; PANG = a; PPX = px; PPY = py; PPZ = pz; }
      function center(x, y, z, r, ground) { CX = x; CY = y; CZ = z; CR = Math.max(1, r); GY = ground === undefined ? y : ground; }
      function modify(idx) {
        const h = hash(idx * 1.37 + 0.3), out = ROLE === 1, p = TP;
        const dx = I.x - CX, dz = I.z - CZ, dl = Math.hypot(dx, dz), dn = clamp(dl / CR);
        switch (TK) {
          case 'fold': {
            const k = out ? ease(clamp(clamp(p * 1.6) * 1.5 - dn * 0.5)) : 1 - ease(clamp(clamp((p - 0.35) * 1.6) * 1.5 - dn * 0.5));
            if (out && k > 0.97) { I.vis = 0; return; }
            if (!out && k > 0.995) { I.vis = 0; return; }
            const ax = dl > 0.01 ? -dz / dl : 1, az = dl > 0.01 ? dx / dl : 0;
            turn(ax, 0, az, k * PI * 0.5 * (out ? 1 : -1), I.x, I.y - I.sy * 0.5, I.z);
            break;
          }
          case 'shatter': {
            if (out) {
              const k = clamp(p * 1.5 - h * 0.5);
              if (k <= 0) break;
              const ux = dx + (h - 0.5) * 2, uy = 2 + h * 4, uz = dz + (hash(idx + 9) - 0.5) * 2, ul = Math.hypot(ux, uy, uz) || 1;
              const m = k * k * 16;
              I.x += (ux / ul) * m; I.y += (uy / ul) * m; I.z += (uz / ul) * m;
              turn(0.6, 0.48, 0.64, k * 6 * (h - 0.4), I.x, I.y, I.z);
              const s = 1 - k; I.sx *= s; I.sy *= s; I.sz *= s;
            } else {
              const k = 1 - ease(clamp((p - 0.3) * 1.8 - h * 0.4));
              if (k > 0.999) { I.vis = 0; return; }
              I.y += k * k * 14;
              turn(0.48, 0.6, 0.64, k * 4, I.x, I.y, I.z);
            }
            break;
          }
          case 'extrude': {
            const k = out ? ease5(clamp(p * 2.15)) : 1 - ease5(clamp((p - 0.44) * 2.15 - dn * 0.18));
            const flat = 1 - 0.94 * k;
            I.y = GY + (I.y - GY) * flat;
            I.sy = Math.max(0.05, I.sy * flat);
            if (out) {
              const s = 1 - ease(clamp((p - 0.42) / 0.14));
              I.sx *= s; I.sz *= s;
              if (s < 0.02) I.vis = 0;
            } else {
              const s = ease(clamp((p - 0.36) / 0.16));
              I.sx *= s; I.sz *= s;
              if (s < 0.02) I.vis = 0;
            }
            break;
          }
          case 'reveal': {
            const u = (dx * Math.cos(SWEEP) + dz * Math.sin(SWEEP)) / CR, f = p * 2.8 - 1.4;
            const v = out ? clamp((u - f + 0.25) / 0.3) : 1 - clamp((u - f + 0.05) / 0.3);
            const crest = Math.max(0, 1 - Math.abs(u - f) * 3);
            I.y += crest * crest * 0.8;
            const s = Math.sqrt(v); I.sx *= s; I.sy *= s; I.sz *= s;
            if (v < 0.02) I.vis = 0;
            break;
          }
          case 'twist': {
            const swap = 0.5 + (h - 0.5) * 0.14;
            if (out ? p > swap : p < swap) { I.vis = 0; return; }
            break;
          }
          case 'gravity': {
            if (out) {
              const k = clamp(p * 1.7 - h * 0.7);
              I.y -= k * k * 18;
              const s = 1 - k * k * k; I.sx *= s; I.sy *= s; I.sz *= s;
            } else {
              const k = 1 - ease(clamp((p - 0.35) * 1.7 - h * 0.5));
              if (k > 0.999) { I.vis = 0; return; }
              I.y -= k * k * 18;
            }
            break;
          }
          case 'paper': {
            // A squashes onto a card along its view axis and turns away; B turns in as a card and inflates.
            I.flat = out ? PFA : -PFB;
            const v = out ? 1 - ease(clamp((p - 0.7 - (1 - dn) * 0.12) / 0.18)) : ease(clamp((p - 0.1 - dn * 0.18) / 0.22));
            if (v < 0.02) { I.vis = 0; return; }
            I.sx *= v; I.sy *= v; I.sz *= v;
            break;
          }
          case 'morph': {
            const v = out ? 1 - clamp((p - 0.18 - (1 - dn) * 0.3) * 5) : clamp((p - 0.42 - dn * 0.25) * 4);
            if (v < 0.02) { I.vis = 0; return; }
            const s = ease(v); I.sx *= s; I.sy *= s; I.sz *= s;
            break;
          }
        }
      }
      function E(m, x, y, z, sx, sy, sz, mat, em) {
        I.x = x; I.y = y; I.z = z; I.sx = sx; I.sy = sy; I.sz = sz;
        I.qx = QX; I.qy = QY; I.qz = QZ; I.qw = QW; I.vis = VIS; I.flat = 0;
        const tint = TINT, bias = BIAS;
        QX = QY = QZ = 0; QW = 1; TINT = 0; VIS = 1; BIAS = 0;
        const idx = NEXTI++;
        if (PVON) { PVON = false; turn(PAX, PAY, PAZ, PANG, PPX, PPY, PPZ); }
        if (WYAW) turn(0, 1, 0, WYAW, CX, 0, CZ);
        if (ROLE) modify(idx);
        if (I.vis < 0.01) return;
        const L = LISTS[m];
        if (L.n >= L.cap) return;
        const d = L.data, o = L.n++ * 16;
        d[o] = I.x; d[o + 1] = I.y; d[o + 2] = I.z; d[o + 3] = mat + MATOFF;
        d[o + 4] = I.sx; d[o + 5] = I.sy; d[o + 6] = I.sz; d[o + 7] = em || 0;
        d[o + 8] = I.qx; d[o + 9] = I.qy; d[o + 10] = I.qz; d[o + 11] = I.qw;
        d[o + 12] = Math.min(1, I.vis); d[o + 13] = tint; d[o + 14] = I.flat; d[o + 15] = bias;
      }

      // ---------------------------------------------------------------- chapters
      // Each: init(r) -> params; build(e, P) emits instances; cam(e, P, c) fills the camera; style: sky.
      const CH = {
        stairs: {
          style: 0,
          // Penrose stairs: an open spiral whose end lines up with its start along the view axis, so the
          // orthographic camera sees a loop that climbs forever. The rise per step follows the elevation.
          init(r) {
            const a = 4 + ((r() * 2) | 0), c = 2, el = 0.74 + r() * 0.08;
            const path = [];
            let x = 0, z = 0;
            for (const [ux, uz, len] of [[1, 0, a], [0, 1, a], [-1, 0, c], [0, -1, c]]) for (let i = 0; i < len; i++) { path.push([x, z, ux, uz]); x += ux; z += uz; }
            const n = path.length;
            let mx = 0, mz = 0;
            for (const s of path) { mx += s[0]; mz += s[1]; }
            const fl = [];
            for (let i = 0; i < 16; i++) fl.push([r() * 2 - 1, r() * 2 - 1, r() * 2 - 1, r(), (r() * 3) | 0]);
            const win = [];
            for (let i = 0; i < n; i++) win.push(r());
            return { a, c, n, path, el, rise: ((a - c) * Math.SQRT2 * Math.tan(el)) / n, mx: mx / n, mz: mz / n, fl, win };
          },
          build(e, P) {
            const n = P.n, rise = P.rise, yb = -2.6, A = P.a;
            center(P.mx, 1, P.mz, P.a + 1, -4);
            // A stepped plinth under the tower, a dark course and a cornice ring it like a building.
            E(BOX, A / 2, yb - 0.2, A / 2, A + 1.9, 0.4, A + 1.9, 4, 0);
            E(BOX, A / 2, yb - 0.75, A / 2, A + 3.1, 0.7, A + 3.1, 0, 0);
            E(BOX, A / 2, yb - 1.4, A / 2, A + 1.2, 0.6, A + 1.2, 5, 0);
            const ballF = e.lb, bi = Math.floor(ballF) % n, bf = ballF - Math.floor(ballF);
            for (let i = 0; i < n; i++) {
              const [x, z, ux, uz] = P.path[i];
              // The flat plan folds up storey by storey, then the treads breathe with the bass.
              const k = ease(clamp(e.lb * 1.4 - i * 0.3 + 0.6));
              const wave = e.bass * 0.16 * e.K * Math.sin((i / n) * TAU * 2 - e.lb * PI);
              const top = (i * rise + wave) * k + yb * 0.04 * (1 - k);
              const side = i < P.a ? 1 : i < 2 * P.a ? 2 : i < 2 * P.a + P.c ? 3 : 5;
              const body = top - 0.55 - yb;
              E(BOX, x, yb + body / 2, z, 1, body, 1, 0, 0);
              E(BOX, x, yb + 0.9, z, 1.03, 0.22, 1.03, 4, 0);
              E(BOX, x, top - 0.3, z, 1, 0.5, 1, side, 0);
              // A window or a door on the walls the camera sees.
              const wv = P.win[i];
              if (wv > 0.45 && k > 0.9) {
                const ox = uz, oz = -ux;
                if (ox > 0 || oz > 0) {
                  const wy = yb + 1.7 + (top - yb - 2.6) * wv, lit = hash(i * 5.1 + Math.floor(e.lt * 0.7)) > 0.7 - e.hat * 0.4;
                  if (wv > 0.85) {
                    E(BOX, x + ox * 0.5, wy - 0.25, z + oz * 0.5, ox ? 0.06 : 0.42, 0.6, oz ? 0.06 : 0.42, 4, 0);
                    if (ox) rot(0, 1, 0, PI / 2);
                    E(CYL, x + ox * 0.5, wy + 0.05, z + oz * 0.5, 0.42, 0.42, 0.06, 4, 0);
                  } else E(BOX, x + ox * 0.5, wy, z + oz * 0.5, ox ? 0.06 : 0.3, 0.42, oz ? 0.06 : 0.3, lit ? 6 : 4, lit ? 0.8 : 0);
                }
              }
              // The tread folds over onto its column like a turned page.
              TINT = i === bi ? e.kick * 0.5 : 0;
              if (k < 0.999) pivotNext(-uz, 0, ux, (1 - k) * PI, x - ux * 0.5, top, z - uz * 0.5);
              E(BOX, x, top + 0.04, z, 1.04, 0.1, 1.04, 0, 0);
            }
            // A glowing ball hops one step per beat around the loop, forever climbing.
            const p0 = P.path[bi], p1 = bi + 1 < n ? P.path[bi + 1] : [P.path[0][0] + P.a - P.c, P.path[0][1] + P.a - P.c];
            const y0 = bi * rise, y1 = (bi + 1) * rise;
            const f = ease(bf);
            E(BALL, lerp(p0[0], p1[0], f), lerp(y0, y1, f) + 0.36 + Math.sin(PI * bf) * 0.7, lerp(p0[1], p1[1], f), 0.42, 0.42, 0.42, 6, 0.55 + 0.6 * e.kick);
            // Floating paper tiles: flat squares and discs that flip on the snare and thicken into blocks with the bass.
            for (let i = 0; i < P.fl.length; i++) {
              const [fx, fy, fz, fr, kind] = P.fl[i];
              const R = P.a * 1.9;
              const x = P.mx + fx * R, y = 1.5 + fy * 3.6 + Math.sin(e.lt * 0.5 + fr * 9) * 0.3, z = P.mz + fz * R;
              if (Math.hypot(x - P.mx, z - P.mz) < P.a * 0.9) continue;
              const thick = 0.04 + e.bass * e.K * 0.7 * fr + e.drop * 0.3;
              rot(0, 1, 0, e.lt * 0.3 * (fr - 0.5) + fr * 6);
              rotThen(1, 0, 0, PI * ((e.snares + i) % 2) * ease(e.snPh) + (kind === 2 ? PI / 2 : 0));
              const s = 0.3 + fr * 0.35;
              if (kind === 2) E(CYL, x, y, z, s, s, thick, 1 + (i % 3), 0);
              else E(BOX, x, y, z, s, thick, s, 1 + (i % 3), e.hat * (fr > 0.7 ? 0.4 : 0));
            }
          },
          cam(e, P, c) {
            c.tx = P.a / 2; c.ty = P.n * P.rise * 0.3 - 1.2; c.tz = P.a / 2;
            c.yaw = PI / 4 + 0.012 * Math.sin(e.lt * 0.31) * e.K; c.elev = P.el; c.size = P.a * 0.95 + 2.2; c.persp = 0;
            c.sunAz = -0.45; c.sunEl = 0.62; c.lr = P.a * 2 + 5; c.fogN = 3; c.fogF = 16;
          },
        },

        triangle: {
          style: 0,
          init(r) {
            const L = 5 + ((r() * 3) | 0);
            const cubes = [];
            for (let i = 0; i < L; i++) cubes.push([i, 0, 0, 1]);
            for (let j = 0; j < L; j++) cubes.push([L, j, 0, 2]);
            for (let k = 0; k < L; k++) cubes.push([L, L, k, 3]);
            let cx = 0, cy = 0, cz = 0;
            for (const q of cubes) { cx += q[0]; cy += q[1]; cz += q[2]; }
            const n = cubes.length;
            const tri = [];
            for (let i = 0; i < 12; i++) tri.push([r() * 2 - 1, r() * 2 - 1, r(), r()]);
            return { L, cubes, cx: cx / n, cy: cy / n, cz: cz / n, dir: r() < 0.5 ? 1 : -1, tri };
          },
          build(e, P) {
            center(P.cx, P.cy, P.cz, P.L, P.cy - P.L);
            const n = P.cubes.length;
            // Turns once every two bars and settles where the ends meet; the impossible joint lights up.
            const f = (e.lb / 8) % 1;
            const spin = ease5(clamp((f - 0.5) / 0.45)) * TAU * P.dir;
            const sm = Math.abs(spin % TAU), aligned = 1 - clamp(Math.min(sm, TAU - sm) * 3);
            const wave = (e.lb * 2) % n;
            const cs = Math.cos(spin), sn = Math.sin(spin);
            for (let i = 0; i < n; i++) {
              const [x, y, z, m] = P.cubes[i];
              const dx = x - P.cx, dz = z - P.cz;
              const rx = P.cx + cs * dx + sn * dz, rz = P.cz - sn * dx + cs * dz;
              let d = Math.abs(i - wave); d = Math.min(d, n - d);
              const s = 0.9 + 0.16 * Math.exp(-d * d * 0.4) * (0.4 + e.bass + e.kick) * e.K;
              rot(0, 1, 0, spin);
              if (i >= n - 2) BIAS = 0.02 * aligned;
              TINT = (i === 0 || i === n - 1) ? 0.35 * aligned * e.kick : 0;
              E(BOX, rx, y, rz, s, s, s, m, 0);
            }
            // Small impossible triangles spin in the screen plane behind it: turning about the view axis keeps them impossible.
            const v = 1 / Math.sqrt(3), ra = [1 / Math.SQRT2, 0, -1 / Math.SQRT2], up = [-1 / Math.sqrt(6), 2 / Math.sqrt(6), -1 / Math.sqrt(6)];
            for (let g = 0; g < 3; g++) {
              const gx = (g - 1) * P.L * 1.25, gy = (g === 1 ? 1 : -0.6) * P.L * 0.55;
              const sc = 0.32 + 0.1 * g, ang = e.lt * (0.25 + g * 0.1) * (g % 2 ? -1 : 1) + g;
              const ox = P.cx + ra[0] * gx + up[0] * gy - v * 14, oy = P.cy + up[1] * gy - v * 14, oz = P.cz + ra[2] * gx + up[2] * gy - v * 14;
              for (let i = 0; i < n; i++) {
                const [x, y, z, m] = P.cubes[i];
                const thick = sc * (0.7 + 0.5 * e.bass * e.K);
                const px = ox + (x - P.cx) * sc, py = oy + (y - P.cy) * sc, pz = oz + (z - P.cz) * sc;
                rot(v, v, v, ang);
                // position rotated about the view axis through the ghost centre
                const qx = px - ox, qy = py - oy, qz = pz - oz;
                const c = Math.cos(ang), s = Math.sin(ang), dot = (qx + qy + qz) * v;
                const cx = v * qz - v * qy, cy = v * qx - v * qz, cz = v * qy - v * qx;
                const wx = qx * c + cx * s + v * dot * (1 - c), wy = qy * c + cy * s + v * dot * (1 - c), wz = qz * c + cz * s + v * dot * (1 - c);
                if (i >= n - 2) BIAS = 0.02;
                E(BOX, ox + wx, oy + wy, oz + wz, thick, thick, thick, m === 1 ? 5 : m, 0);
              }
            }
            // Paper triangles drift and thicken into prisms with the bass.
            for (let i = 0; i < P.tri.length; i++) {
              const [tx, ty, tr, ts] = P.tri[i];
              const x = P.cx + tx * P.L * 1.6 + 2, y = P.cy + ty * P.L * 0.9, z = P.cz - tx * P.L * 1.2 - 2;
              rot(0, 1, 0, PI / 4 + e.lt * 0.4 * (tr - 0.5));
              rotThen(0, 0, 1, e.lt * 0.2 + tr * 6);
              const s = 0.5 + ts * 0.7;
              E(PRISM, x, y + Math.sin(e.lt * 0.6 + tr * 7) * 0.4, z, s, s, 0.04 + e.bass * e.K * 0.6 * ts, 1 + (i % 4), e.hat * 0.3 * tr);
            }
          },
          cam(e, P, c) {
            c.tx = P.cx; c.ty = P.cy; c.tz = P.cz;
            c.yaw = PI / 4; c.elev = ISO; c.size = P.L * 1.05 + 1.2; c.persp = 0;
            c.sunAz = 0.3; c.sunEl = 0.75; c.lr = P.L * 2 + 3; c.fogN = 10; c.fogF = 30;
          },
        },

        towers: {
          style: 3,
          init(r) {
            const G2 = 4 + ((r() * 2) | 0), list = [];
            for (let i = 0; i < G2; i++) {
              for (let j = 0; j < G2; j++) {
                if (r() < 0.18) continue;
                list.push({ x: (i - (G2 - 1) / 2) * 2.3, z: (j - (G2 - 1) / 2) * 2.3, H: 2 + ((r() * 6) | 0), off: r() * 6, roof: (r() * 3) | 0, mat: 1 + ((r() * 3) | 0), i, j });
              }
            }
            const bridges = [];
            for (const a of list) for (const b of list) if ((b.i === a.i + 1 && b.j === a.j) || (b.j === a.j + 1 && b.i === a.i)) if (r() < 0.45) bridges.push([a, b]);
            return { G: G2, list, bridges };
          },
          build(e, P) {
            center(0, 0, 0, P.G * 1.4, 0);
            E(BOX, 0, -0.2, 0, P.G * 2.3 + 0.8, 0.4, P.G * 2.3 + 0.8, 4, 0);
            const grow = (e.kicks * 0.5 + e.lb * 0.2) % 16;
            const SH = 0.8;
            const top = new Map();
            for (const t of P.list) {
              const raw = clamp(grow - t.off, 0, t.H + 0.999);
              const full = Math.floor(raw), part = raw - full;
              const shown = Math.min(t.H, full + (part > 0 ? 1 : 0));
              for (let s = 0; s < shown; s++) {
                const newest = s === full && full < t.H;
                const k = newest ? ease(part * 2.5) : 1;
                const pop = newest ? 1 + 0.25 * Math.sin(PI * clamp(part * 2.5)) : 1;
                const y = s * SH + SH * 0.5 * k;
                E(BOX, t.x, y, t.z, 1.3 * pop, SH * k, 1.3 * pop, s % 2 ? 0 : t.mat, 0);
                E(BOX, t.x, s * SH + 0.04, t.z, 1.46, 0.08, 1.46, 0, 0);
                const lit = hash(t.x * 3.1 + t.z * 7.7 + s * 1.3 + Math.floor(e.lt * 1.5)) > 0.62 - e.hat * 0.3 - e.drop * 0.4;
                E(BOX, t.x + 0.66, y + 0.04, t.z, 0.06, 0.36 * k, 0.32, lit ? 6 : 4, lit ? 0.9 : 0);
                E(BOX, t.x, y + 0.04, t.z + 0.66, 0.32, 0.36 * k, 0.06, lit ? 6 : 4, lit ? 0.9 : 0);
              }
              const h = shown * SH;
              top.set(t, full >= t.H ? h : -1);
              if (full >= t.H) {
                if (t.roof === 0) { E(PRISM, t.x, h + 0.35, t.z, 1.4, 0.7, 1.4, 5, 0); }
                else if (t.roof === 1) E(BALL, t.x, h + 0.2, t.z, 1.05, 1.05, 1.05, 3, e.kick * 0.25);
                else { E(BOX, t.x, h + 0.08, t.z, 1.0, 0.16, 1.0, 0, 0); E(CYL, t.x, h + 0.5 + e.bass * 0.4, t.z, 0.5, 0.5, 0.5, 6, 0.4 + e.kick * 0.8); }
              }
            }
            for (const [a, b] of P.bridges) {
              const ha = top.get(a), hb = top.get(b);
              if (ha < 0 || hb < 0) continue;
              const h = Math.min(ha, hb);
              const alongX = b.i !== a.i;
              if (!alongX) rot(0, 1, 0, PI / 2);
              E(ARCH, (a.x + b.x) / 2, h - 0.5, (a.z + b.z) / 2, 1.1, 1.0, 0.9, 0, 0);
            }
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 2.4; c.tz = 0;
            c.yaw = PI / 4 + Math.sin(e.lt * 0.05) * 0.35; c.elev = 0.55; c.size = P.G * 1.45 + 1.6; c.persp = 0.12;
            c.twist = 0.075 * e.drop * (0.5 + e.bass + 0.5 * e.kick) * e.K;
            c.sunAz = -0.6; c.sunEl = 0.55; c.lr = P.G * 2 + 6; c.fogN = 8; c.fogF = 26;
          },
        },

        cutouts: {
          style: 3,
          // A pop-up paper theatre: rows of flat cut-outs facing the camera (hills, a sun, mountains, towers,
          // arches, trees) that extrude toward you as the bass rises and flatten back to paper in breaks.
          init(r) {
            const ROWS = [[-7, 3, [4, 4, 0]], [-3.6, 4, [2, 3, 2, 1]], [-0.6, 5, [1, 5, 3, 5, 2]], [2.6, 4, [5, 0, 5, 1]]];
            const SIZE = [[4.5, 7], [2.6, 4.2], [1.6, 2.6], [0.9, 1.5]];
            const MATS = [1, 2, 3, 5], list = [];
            ROWS.forEach(([v, n, kinds], row) => {
              for (let k = 0; k < n; k++) {
                const u = ((k + 0.5) / n * 2 - 1) * (9 - row) + (r() - 0.5) * 2.2;
                const [s0, s1] = SIZE[row];
                list.push({ type: kinds[(k + ((r() * 2) | 0)) % kinds.length], u, v: v + (r() - 0.5) * 0.8, s: s0 + r() * (s1 - s0), mat: MATS[(row + k + ((r() * 2) | 0)) % 4], band: 4 + ((r() * 80) | 0), ph: r(), row });
              }
            });
            const conf = [];
            for (let i = 0; i < 18; i++) conf.push([r() * 2 - 1, r(), r() * 2 - 1, r()]);
            return { list, conf };
          },
          build(e, P) {
            center(0, 1.5, 0, 9, 0);
            E(BOX, 0, -0.15, 0, 90, 0.3, 90, 0, 0);
            const flip = e.snares % P.list.length, Y = PI / 4, rx = Math.cos(Y), rz = -Math.sin(Y), tx = Math.sin(Y), tz = Math.cos(Y);
            for (let i = 0; i < P.list.length; i++) {
              const s = P.list[i];
              const band = e.spec ? e.spec[s.band] : e.bass;
              const depth = (0.04 + (band * 1.5 * e.K + e.drop * 0.45) * (0.5 + s.row * 0.2)) * (1 - e.brk * 0.85);
              const hop = Math.max(0, Math.sin(PI * clamp((e.bp - s.ph * 0.2) * 3))) * 0.25 * e.kick * (s.row > 1 ? 1 : 0);
              const x = rx * s.u + tx * s.v, z = rz * s.u + tz * s.v, m = s.mat, sz = s.s;
              const turn = Y + Math.sin(e.lt * 0.3 + s.ph * 6) * 0.06 + (i === flip ? ease(e.snPh) * TAU : 0);
              rot(0, 1, 0, turn);
              if (s.type === 0) E(CYL, x, sz * 0.5 + 0.6 + hop, z, sz, sz, depth, m, s.row ? 0 : 0.25);
              else if (s.type === 1) E(ARCH, x, sz * 0.6 + hop, z, sz, sz * 1.2, depth, m, 0);
              else if (s.type === 2) E(PRISM, x, sz * 0.5 + hop, z, sz * 1.2, sz, depth, m, 0);
              else if (s.type === 3) {
                E(BOX, x, sz * 0.75 + hop, z, sz * 0.55, sz * 1.5, depth, m, 0);
                rot(0, 1, 0, turn);
                E(PRISM, x, sz * 1.5 + sz * 0.2 + hop, z, sz * 0.7, sz * 0.4, depth, 0, 0);
              } else if (s.type === 4) E(CYL, x, 0, z, sz * 2, sz * 2, depth * 0.7, m, 0);
              else {
                E(BOX, x, sz * 0.25 + hop, z, sz * 0.14, sz * 0.5, depth, 4, 0);
                rot(0, 1, 0, turn);
                E(PRISM, x, sz * 0.95 + hop, z, sz * 0.8, sz * 1.1, depth, m, 0);
              }
            }
            for (let i = 0; i < P.conf.length; i++) {
              const [cx, cy, cz, cr] = P.conf[i];
              const y = 8 - ((e.lt * (0.5 + cr * 0.6) + cy * 8) % 8);
              rot(cr, 1, 0.3, e.lt * (1 + cr * 2));
              E(BOX, cx * 8, y, cz * 8, 0.3, 0.02 + e.hat * 0.2, 0.3, 1 + (i % 3), e.hat * 0.5);
            }
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 2.2; c.tz = 0;
            c.yaw = PI / 4 + Math.sin(e.lt * 0.1) * 0.1; c.elev = 0.3; c.size = 7.4; c.persp = 0.35;
            c.sunAz = -0.7; c.sunEl = 0.5; c.lr = 17; c.fogN = 8; c.fogF = 30;
          },
        },

        cube: {
          style: 1,
          init(r) { return { n: 3 + ((r() * 2) | 0), spin: r() < 0.5 ? 1 : -1, ax: (r() * 3) | 0 }; },
          build(e, P) {
            center(0, 0, 0, P.n * 1.2, -P.n);
            const n = P.n, half = (n - 1) / 2, rmin = n % 2 ? 0 : 0.5;
            const sp = 1.06 + 0.14 * e.kick * e.K + 0.25 * e.bass * e.K + e.drop * 0.1;
            const bar = Math.floor(e.lb / 4), f = (e.lb / 4) % 1, p = ease5(clamp((f - 0.5) / 0.45)), par = bar & 1;
            const yaw = e.lt * 0.18 * P.spin;
            const cy = Math.cos(yaw), sy = Math.sin(yaw);
            const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], A = axes[(bar + P.ax) % 3];
            let idx = 0;
            for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) {
              const x = i - half, y = j - half, z = k - half;
              const r = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
              const r2 = half + rmin - r;
              const ratio = r > 0 ? r2 / r : 1;
              const s = lerp(par ? ratio : 1, par ? 1 : ratio, p) * sp;
              const px = x * s, py = y * s, pz = z * s;
              rot(A[0], A[1], A[2], p * PI * 0.5);
              rotThen(0, 1, 0, yaw);
              const m = r >= half ? 1 : r >= half - 1 ? 2 : 3;
              TINT = hash(idx * 3.3 + Math.floor(e.lt * 4)) > 0.92 ? e.hat * 0.6 : 0;
              E(BOX, cy * px + sy * pz, py, -sy * px + cy * pz, 0.96, 0.96, 0.96, m, 0);
              idx++;
            }
            // An impossible frame turns the other way: one beam sits behind where it should be in front.
            const R = (n * 0.5 + 0.9) * sp, fy = -yaw * 0.7, c2 = Math.cos(fy), s2 = Math.sin(fy), th = 0.16;
            for (let b = 0; b < 12; b++) {
              const ax = b >> 2, u = b & 1 ? 1 : -1, v = b & 2 ? 1 : -1;
              const pt = ax === 0 ? [0, u * R, v * R] : ax === 1 ? [u * R, 0, v * R] : [u * R, v * R, 0];
              const sz = ax === 0 ? [2 * R + th, th, th] : ax === 1 ? [th, 2 * R + th, th] : [th, th, 2 * R + th];
              rot(0, 1, 0, fy);
              if (b === 5) BIAS = 0.03;
              E(BOX, c2 * pt[0] + s2 * pt[2], pt[1], -s2 * pt[0] + c2 * pt[2], sz[0], sz[1], sz[2], 0, e.kick * 0.15);
            }
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 0; c.tz = 0;
            c.yaw = PI / 4; c.elev = ISO; c.size = P.n * 1.35 + 1.4; c.persp = 0.05;
            c.sunAz = 0.2; c.sunEl = 0.8; c.lr = P.n * 2 + 3; c.fogN = 8; c.fogF = 24;
          },
        },

        islands: {
          style: 0,
          init(r) {
            const K = 4, list = [];
            for (let i = 0; i < K; i++) {
              const a = (i / K) * TAU + r() * 0.6;
              list.push({ x: Math.cos(a) * 4.6, z: Math.sin(a) * 4.6, y: -0.8 + r() * 3, w: 2.2 + r(), type: i % 4, ph: r() * 6, fall: r() < 0.5 });
            }
            return { list };
          },
          build(e, P) {
            center(0, 0, 0, 7, -4);
            const WY = -4;
            const isl = (t, type, glow) => {
              const y = t.y + Math.sin(e.lt * 0.6 + t.ph) * 0.25 + e.bass * 0.25 * e.K;
              E(BOX, t.x, y, t.z, t.w, 0.5, t.w, 2, 0);
              E(BOX, t.x, y - 0.55, t.z, t.w * 0.8, 0.6, t.w * 0.8, 4, 0);
              E(BOX, t.x, y - 1.15, t.z, t.w * 0.55, 0.6, t.w * 0.55, 4, 0);
              E(BOX, t.x, y - 1.75, t.z, t.w * 0.28, 0.6, t.w * 0.28, 4, 0);
              const b = y + 0.25;
              if (type === 0) {
                for (let s = 0; s < 3; s++) E(BOX, t.x, b + 0.35 + s * 0.7, t.z, 0.9 - s * 0.12, 0.7, 0.9 - s * 0.12, s % 2 ? 0 : 1, 0);
                E(PRISM, t.x, b + 2.4, t.z, 0.9, 0.6, 0.9, 5, 0);
              } else if (type === 1) {
                E(ARCH, t.x, b + 0.7, t.z, 1.4, 1.4, 0.45, 0, 0);
                E(BALL, t.x, b + 1.75, t.z, 0.7, 0.7, 0.7, 6, glow);
              } else if (type === 2) {
                for (let s = 0; s < 3; s++) E(BOX, t.x, b + 0.2 + s * 0.4, t.z, 1.6 - s * 0.5, 0.4, 1.6 - s * 0.5, s === 2 ? 3 : 0, 0);
              } else {
                for (let s = 0; s < 4; s++) {
                  rot(1, 0, 0, PI / 2);
                  E(CYL, t.x + (s & 1 ? 0.5 : -0.5), b + 0.6, t.z + (s & 2 ? 0.5 : -0.5), 0.22, 0.22, 1.2, 0, 0);
                }
                rot(1, 0, 0, PI / 2);
                E(CYL, t.x, b + 1.28, t.z, 1.5, 1.5, 0.16, 1, 0);
              }
              return y;
            };
            const tops = [];
            for (const t of P.list) tops.push(isl(t, t.type, 0.4 + e.kick * 0.8) + 0.25);
            // Stair bridges between islands; one step lights per beat.
            for (let i = 0; i < P.list.length; i++) {
              const a = P.list[i], b = P.list[(i + 1) % P.list.length];
              const ya = tops[i], yb = tops[(i + 1) % P.list.length];
              const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
              const steps = 9, yaw = Math.atan2(dx, dz);
              for (let s = 1; s < steps; s++) {
                const f = s / steps;
                if (f * len < a.w * 0.45 || (1 - f) * len < b.w * 0.45) continue;
                rot(0, 1, 0, yaw);
                TINT = Math.floor(e.lb * 2) % steps === s ? 0.4 * e.kick : 0;
                E(BOX, a.x + dx * f, lerp(ya, yb, f) - 0.06, a.z + dz * f, 0.7, 0.12, len / steps * 0.8, 0, 0);
              }
              if (a.fall) {
                // A thin sheet of light falls from the island into the water.
                const x = a.x + a.w * 0.5 + 0.03, top = ya - 0.3, len = top - WY;
                E(BOX, x, (top + WY) / 2, a.z, 0.04, len, 0.42, 2, 0.15);
                for (let s = 0; s < 3; s++) E(BOX, x + 0.02, top - ((e.lt * 2.2 + (s * len) / 3) % len), a.z, 0.04, 0.5, 0.44, 6, 0.5 + e.hat * 0.5);
              }
            }
            // The water reflects other buildings than the ones above it.
            LISTS = REF;
            for (const t of P.list) isl(t, (t.type + 2) % 4, 0.6);
            LISTS = OPA;
            LISTS = [GLS];
            E(0, 0, WY, 0, 60, 0.04, 60, 7, 0);
            LISTS = OPA;
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 0; c.tz = 0;
            c.yaw = PI / 4 + e.lt * 0.03; c.elev = 0.5; c.size = 8.6; c.persp = 0.18;
            c.sunAz = -0.3; c.sunEl = 0.5; c.lr = 13; c.fogN = 7; c.fogF = 26; c.water = -4;
          },
        },

        moire: {
          style: 1,
          init(r) { return { N: 13, sp: 0.72, tw: 0.2 + r() * 0.3 }; },
          build(e, P) {
            center(0, 0, 0, P.N * 0.5, 0);
            const N = P.N, half = (N - 1) / 2, maxR = half * P.sp * 1.42;
            E(BOX, 0, -0.1, 0, N * P.sp + 1.5, 0.2, N * P.sp + 1.5, 4, 0);
            const ring = (e.lb % 1) * maxR * 1.3;
            for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
              const x = (i - half) * P.sp, z = (j - half) * P.sp, r = Math.hypot(x, z);
              const bin = Math.min(127, 4 + ((r / maxR) * 80) | 0);
              const sp = e.spec ? e.spec[bin] : e.bass;
              const h = 0.15 + sp * 2.6 * e.K * (0.55 + e.bass) + 0.35 * Math.sin(r * 1.4 - e.lb * PI * 0.5) * (0.35 + e.mid) + 0.35;
              rot(0, 1, 0, r * P.tw + e.lt * 0.25);
              const em = Math.exp(-Math.abs(r - ring) * 2.2) * (0.3 + e.kick) * 0.8;
              E(BOX, x, h / 2, z, 0.5, Math.max(0.05, h), 0.5, (i + j) % 2 ? 0 : 4, em);
            }
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 0.6; c.tz = 0;
            c.yaw = PI / 4 + e.lt * 0.06; c.elev = 0.86; c.size = 6.4; c.persp = 0.22;
            c.sunAz = -0.9; c.sunEl = 0.5; c.lr = 11; c.fogN = 6; c.fogF = 20;
          },
        },

        lattice: {
          style: 2,
          init(r) {
            const boxes = [];
            for (let i = 0; i < 8; i++) boxes.push([(r() * 5) | 0, (r() * 5) | 0, (r() * 5) | 0, r()]);
            return { S: 3, N: 5, boxes };
          },
          build(e, P) {
            const S = P.S, N = P.N, span = N * S, h = (N - 1) / 2 * S;
            center(0, 0, 0, span * 0.6, -h);
            const sh = (e.lb * 0.5) % S;
            const th = 0.17;
            for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
              const u = a * S - h - sh, v = b * S - h - sh;
              E(BOX, 0, u, v, span, th, th, 0, 0);
              E(BOX, u, 0, v, th, span, th, 1, 0);
              E(BOX, u, v, 0, th, th, span, 2, 0);
            }
            for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
              const s = 0.42 + 0.18 * e.kick * e.K;
              const lit = hash(i * 7 + j * 13 + k * 29 + Math.floor(e.lt * 3)) > 0.85;
              E(BOX, i * S - h - sh, j * S - h - sh, k * S - h - sh, s, s, s, lit ? 6 : 3, lit ? 0.5 + e.hat : 0);
            }
            for (const [i, j, k, r] of P.boxes) {
              const t = 0.04 + e.bass * e.K * 1.1 * r;
              rot(0.3, 1, 0.2, e.lt * (0.5 + r));
              E(BOX, i * S - h - sh + S / 2, j * S - h - sh + S / 2, k * S - h - sh + S / 2, 1.1, t, 1.1, 5, e.kick * 0.3);
            }
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 0; c.tz = 0;
            c.yaw = PI / 4 + e.lt * 0.07; c.elev = 0.5 + Math.sin(e.lt * 0.11) * 0.25; c.size = 2.4; c.persp = 0.95;
            c.roll = Math.sin(e.lt * 0.13) * 0.25 * e.K;
            c.sunAz = -0.5; c.sunEl = 0.7; c.lr = 9; c.fogN = 1.5; c.fogF = 7.5;
          },
        },

        spiral: {
          style: 3,
          init(r) { return { n: 24, k: 0.885, th: 0.24 + r() * 0.12, dir: r() < 0.5 ? 1 : -1 }; },
          build(e, P) {
            center(0, 0, -9, 7, -4);
            const step = e.lb * 0.25, ph = step % 1, base = Math.floor(step);
            for (let i = 0; i < P.n; i++) {
              const f = i - ph;
              if (f < -0.25) continue;
              const fadeOut = clamp((P.n - 2 - f) / 3);
              const s = 6.2 * Math.pow(P.k, f) * fadeOut;
              const z = 0.35 - f * 1.35;
              const a = f * P.th * P.dir + e.lt * 0.08 * P.dir;
              const gi = i + base;
              const cs = Math.cos(a), sn = Math.sin(a);
              // Shift arch slightly along its local up vector so the hollow opening sits dead-center on the tunnel axis.
              const ox = -sn * 0.08 * s, oy = cs * 0.08 * s;
              rot(0, 0, 1, a);
              const pulse = (gi % 4 === 0) ? 0.22 + e.kick * 0.65 : 0;
              E(ARCH, ox, oy, z, s, s * 1.15, 0.22 * s * (1 + e.bass * 0.55 * e.K), 1 + (gi % 4), pulse);
              // Inner luminous keystone orb gliding along the spiral wall
              if (gi % 2 === 0 && f > 0.4) {
                const rr = 0.21 * s, ba = a + PI * 0.5;
                E(BALL, Math.cos(ba) * rr, Math.sin(ba) * rr, z, 0.065 * s, 0.065 * s, 0.065 * s, 6, 0.55 + e.hat * 0.7 + e.kick * 0.5);
              }
            }
            // Distant vanishing beacon at the heart of the spiral
            const beaconS = 0.55 + 0.3 * e.bass * e.K + 0.25 * e.kick;
            E(BALL, 0, 0, -24, beaconS, beaconS, beaconS, 6, 1.0 + e.drop * 0.6);
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 0; c.tz = -2.2;
            c.yaw = Math.sin(e.lt * 0.18) * 0.05; c.elev = 0.015; c.size = 1.95; c.persp = 0.82;
            c.roll = Math.sin(e.lt * 0.15) * 0.09 * e.K;
            c.sunAz = 0.55; c.sunEl = 0.55; c.lr = 14; c.fogN = 5; c.fogF = 27;
          },
        },

        eclipse: {
          style: 4,
          dark: true,
          // Obsidian monolith sanctuary split down the center, ringed by impossible tilted stone orbits under a total eclipse.
          init(r) {
            const pillars = [];
            for (let i = 0; i < 10; i++) {
              const a = (i / 10) * TAU + r() * 0.18, rad = 5.4 + r() * 2.2;
              pillars.push({ x: Math.cos(a) * rad, z: Math.sin(a) * rad, h: 1.6 + r() * 3.6, w: 0.42 + r() * 0.35, ph: r() * 6, band: 6 + ((r() * 64) | 0) });
            }
            const shards = [];
            for (let i = 0; i < 16; i++) shards.push([r() * TAU, 3.0 + r() * 3.8, -1.2 + r() * 5.8, 0.28 + r() * 0.4, r()]);
            return { pillars, shards, dir: r() < 0.5 ? 1 : -1 };
          },
          build(e, P) {
            center(0, 1.8, 0, 7.5, -2.6);
            const yb = -2.6;
            // Stepped obsidian altar plinth with glowing inlaid channel rings
            E(BOX, 0, yb - 0.25, 0, 8.6, 0.5, 8.6, 4, 0);
            E(BOX, 0, yb + 0.12, 0, 6.2, 0.28, 6.2, 0, 0);
            E(BOX, 0, yb + 0.28, 0, 5.4, 0.05, 5.4, 6, 0.32 + e.kick * 0.55);
            E(BOX, 0, yb + 0.42, 0, 4.9, 0.24, 4.9, 4, 0);

            // Split brutalist monolith halves breathing open on kicks and widening dramatically on drops
            const split = 0.82 + 0.52 * e.drop + 0.18 * e.kick * e.K + 0.14 * e.bass * e.K;
            const mh = 6.2 + 0.65 * e.bass * e.K;
            for (const sgn of [-1, 1]) {
              E(BOX, sgn * split, yb + 0.54 + mh * 0.5, 0, 1.35, mh, 2.0, 0, 0);
              // Crown bevel & recessed obsidian collar bands
              E(BOX, sgn * split, yb + 0.54 + mh + 0.18, 0, 1.5, 0.32, 2.15, 5, 0);
              for (let k = 0; k < 3; k++) {
                const cy = yb + 1.6 + k * 1.7;
                E(BOX, sgn * split, cy, 0, 1.42, 0.14, 2.08, 4, 0);
              }
              // Vertical glowing spectrum light-slits carved into each monolith face
              for (let k = 0; k < 5; k++) {
                const b = e.spec ? e.spec[8 + k * 12] : e.bass;
                const sh = 0.55 + b * 1.15 * e.K;
                const sy = yb + 1.4 + k * 1.08;
                const em = 0.4 + b * 0.9 + e.kick * 0.5;
                E(BOX, sgn * (split - 0.69), sy, 0, 0.08, sh, 0.42, 6, em);
                E(BOX, sgn * split, sy, 1.02, 0.14, sh * 0.85, 0.06, 6, em * 0.9);
              }
            }
            // Twin obsidian lintel bridge suspended impossibly above the split
            E(ARCH, 0, yb + 0.54 + mh + 0.9, 0, split * 2 + 1.7, 1.5, 1.4, 1, 0);

            // Radiant eclipse core hovering inside the split: dark obsidian orb ringed by glowing segmented arcs
            const coreY = yb + 3.45 + Math.sin(e.lt * 1.1) * 0.22;
            const coreR = 0.68 + 0.16 * e.kick * e.K + 0.12 * e.bass * e.K;
            E(BALL, 0, coreY, 0, coreR, coreR, coreR, 4, 0);
            for (let k = 0; k < 12; k++) {
              const a = (k / 12) * TAU + e.lt * 0.8 * P.dir;
              const rR = coreR * 1.12;
              rot(0, 1, 0, -a);
              E(BOX, Math.cos(a) * rR, coreY + Math.sin(a * 2) * 0.08, Math.sin(a) * rR, 0.07, 0.07, 0.34, 6, 0.95 + e.kick * 0.9);
            }

            // Three concentric impossible stone orbital rings tilted on intersecting planes
            for (let ring = 0; ring < 3; ring++) {
              const segs = 16 + ring * 4, rad = 2.85 + ring * 1.05;
              const tiltX = (ring === 0 ? 0.42 : ring === 1 ? -0.55 : 0.18) + Math.sin(e.lt * 0.22 + ring) * 0.12;
              const tiltZ = (ring === 0 ? -0.32 : ring === 1 ? 0.48 : -0.62);
              const spin = e.lt * (0.28 - ring * 0.06) * (ring % 2 ? -1 : 1) * P.dir;
              const cx0 = Math.cos(tiltX), sx0 = Math.sin(tiltX), cz0 = Math.cos(tiltZ), sz0 = Math.sin(tiltZ);
              const beatIdx = Math.floor(e.lb * 2 + ring * 5) % segs;
              for (let i = 0; i < segs; i++) {
                const a = (i / segs) * TAU + spin;
                let px = Math.cos(a) * rad, py = 0, pz = Math.sin(a) * rad;
                // Tilt about X then Z
                const y1 = py * cx0 - pz * sx0, z1 = py * sx0 + pz * cx0;
                const x2 = px * cz0 - y1 * sz0, y2 = px * sz0 + y1 * cz0;
                const lit = i === beatIdx || (ring === 0 && i % 4 === 0);
                rot(0, 1, 0, -a);
                rotThen(1, 0, 0, tiltX);
                rotThen(0, 0, 1, tiltZ);
                const w = (TAU * rad / segs) * 0.68;
                const th = (ring === 0 ? 0.24 : 0.18) + (lit ? 0.08 * e.kick : 0);
                E(BOX, x2, coreY + y2, z1, th, th, w, lit ? 6 : (ring === 1 ? 2 : 0), lit ? 0.65 + e.kick * 0.8 : 0);
              }
            }

            // Outer ring of slender basalt obelisks responding to the spectrum
            for (const p of P.pillars) {
              const b = e.spec ? e.spec[p.band] : e.bass;
              const h = p.h + b * 2.1 * e.K;
              E(BOX, p.x, yb + h * 0.5, p.z, p.w, h, p.w, 4, 0);
              E(BOX, p.x, yb + h + 0.09, p.z, p.w * 0.85, 0.14, p.w * 0.85, 6, 0.35 + b * 0.8 + e.hat * 0.5);
            }
            // Drifting obsidian steps & ember motes
            for (let i = 0; i < P.shards.length; i++) {
              const [ang, rad, y0, sc, fr] = P.shards[i];
              const a = ang + e.lt * 0.08 * P.dir;
              const y = y0 + Math.sin(e.lt * 0.7 + fr * 8) * 0.35;
              rot(fr, 1, 0.2, e.lt * 0.5 + fr * 6);
              const spark = fr > 0.72;
              E(BOX, Math.cos(a) * rad, y, Math.sin(a) * rad, sc, spark ? sc * 0.25 : sc * 0.45, sc, spark ? 6 : 3, spark ? 0.5 + e.hat * 0.9 : 0);
            }
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 1.1; c.tz = 0;
            c.yaw = PI / 4 + Math.sin(e.lt * 0.07) * 0.28; c.elev = 0.26; c.size = 6.6; c.persp = 0.42;
            c.sunAz = -0.35; c.sunEl = 0.42; c.lr = 16; c.fogN = 8; c.fogF = 28;
          },
        },

        abyss: {
          style: 4,
          dark: true,
          // Open cutaway sunken Escher stairwell plunging into a glowing dark abyss, bridged by cantilevered obsidian spans.
          init(r) {
            const towers = [];
            for (let i = 0; i < 4; i++) towers.push({ h: 2.2 + r() * 2.2, ph: r() * 6 });
            return { tiers: 7, span: 6.2, towers, dir: r() < 0.5 ? 1 : -1 };
          },
          build(e, P) {
            center(0, -3.2, 0, 8.5, -14);
            const T = P.tiers, stepH = 2.1, span = P.span;
            const scroll = (e.lb * 0.16) % 1;
            const totalS = 16;
            const walker = Math.floor(e.lb) % totalS, wf = e.lb - Math.floor(e.lb);

            // Outer stepped cutaway rim parapet framing the abyss opening on the far sides (-X, -Z)
            const topHalf = span * 0.5;
            E(BOX, -0.4, 3.85, -topHalf - 1.15, span + 2.4, 0.55, 1.5, 0, 0);
            E(BOX, -topHalf - 1.15, 3.85, 0.35, 1.5, 0.55, span + 1.0, 1, 0);
            for (let k = 0; k < 4; k++) {
              const px = k < 2 ? -topHalf - 1.2 : topHalf + 0.2;
              const pz = k % 2 ? -topHalf - 1.2 : topHalf + 0.2;
              if (px > 0 && pz > 0) continue; // Keep camera corner wide open!
              const th = P.towers[k].h;
              E(BOX, px, 4.1 + th * 0.5, pz, 0.9, th, 0.9, 4, 0);
              E(BOX, px, 4.1 + th + 0.12, pz, 0.72, 0.18, 0.72, 6, 0.55 + e.kick * 0.8);
            }

            for (let ti = 0; ti < T; ti++) {
              const fy = ti - scroll;
              const y = 2.6 - fy * stepH;
              const breathe = 1 + 0.06 * e.drop + 0.03 * e.bass * e.K * Math.sin(fy * 1.2 - e.lb);
              const half = span * 0.5 * breathe;
              const wallTh = 0.62;
              const wave = Math.exp(-Math.abs(fy - (e.lb * 0.65 % T)) * 1.35) * (0.4 + e.kick * 0.8);

              // Two far obsidian shaft walls (-Z and -X): cutaway on +X and +Z lets the camera gaze straight into the chasm!
              E(BOX, 0, y, -half - wallTh * 0.5, half * 2 + wallTh * 2, stepH * 0.92, wallTh, 0, 0);
              E(BOX, -half - wallTh * 0.5, y, 0, wallTh, stepH * 0.92, half * 2, 1, 0);
              // Low cutaway side sills on the near walls so the 3D shaft volume reads unmistakably without blocking the interior
              E(BOX, half + wallTh * 0.5, y - stepH * 0.32, -half * 0.35, wallTh, 0.35, half * 1.3, 4, 0);
              E(BOX, -half * 0.35, y - stepH * 0.32, half + wallTh * 0.5, half * 1.3, 0.35, wallTh, 4, 0);

              // Luminous architectural ledge rails ringing the inside of every tier
              const em = 0.25 + wave * 0.9 + (ti === 0 ? 0.2 : 0);
              E(BOX, 0, y + stepH * 0.44, -half + 0.05, half * 2, 0.08, 0.09, 6, em);
              E(BOX, -half + 0.05, y + stepH * 0.44, 0, 0.09, 0.08, half * 2, 6, em);

              // Continuous descending Escher staircases lining both inner canyon walls
              const stairsPerWall = 5;
              for (let s = 0; s < stairsPerWall; s++) {
                const u = -half + 0.6 + (s / stairsPerWall) * (half * 2 - 1.1);
                const sy = y + stepH * 0.36 - (s / stairsPerWall) * (stepH * 0.48);
                const lit1 = (ti * 5 + s) % totalS === walker;
                E(BOX, u, sy, -half + 0.48, 0.96, 0.16, 0.84, lit1 ? 6 : 5, lit1 ? 0.9 + e.kick * 0.8 : 0);
                const sy2 = y - stepH * 0.12 - (s / stairsPerWall) * (stepH * 0.48);
                const lit2 = (ti * 5 + s + 2) % totalS === walker;
                E(BOX, -half + 0.48, sy2, u, 0.84, 0.16, 0.96, lit2 ? 6 : 3, lit2 ? 0.9 + e.kick * 0.8 : 0);
              }

              // Warm recessed lantern windows & arched alcoves carved into the dark canyon walls
              for (let a = 0; a < 3; a++) {
                const off = (a - 1) * half * 0.56;
                const lit = hash(ti * 9.3 + a * 3.1 + Math.floor(e.lt * 1.4)) > 0.38 - e.hat * 0.35;
                E(BOX, off, y + 0.08, -half + 0.04, 0.42, 0.72, 0.08, lit ? 6 : 4, lit ? 0.85 + e.hat * 0.6 : 0);
                E(BOX, -half + 0.04, y + 0.08, off, 0.08, 0.72, 0.42, lit ? 6 : 4, lit ? 0.85 + e.hat * 0.6 : 0);
              }

              // Impossible cantilevered obsidian arch bridges spanning across the void on alternating tiers
              if (ti % 2 === 1) {
                const rotB = (ti % 4 === 1 ? 0 : PI / 2) + e.drop * 0.14 * Math.sin(e.lt + ti);
                rot(0, 1, 0, rotB);
                E(BOX, 0, y + 0.12, 0, half * 2.02, 0.24, 0.78, 0, 0);
                rot(0, 1, 0, rotB);
                E(ARCH, 0, y - 0.55, 0, half * 1.2, 1.15, 0.56, 2, 0);
                E(BOX, 0, y + 0.3, 0, 0.52, 0.14, 0.52, 6, 0.75 + e.kick * 0.9);
              }
            }

            // Glowing beacon sphere hopping step-by-step down the top tier stairs
            const hopT = ease(wf);
            const hopX = lerp(-span * 0.38, span * 0.38, ((walker % 5) + hopT) / 5);
            E(BALL, hopX, 3.05 + Math.sin(PI * wf) * 0.55, -span * 0.5 + 0.48, 0.44, 0.44, 0.44, 6, 1.0 + e.kick * 0.8);

            // Blazing abyss core mandala glowing far below at the bottom of the well
            const coreY = 2.6 - T * stepH + 1.4;
            const cs = 1.9 + 0.55 * e.bass * e.K + 0.45 * e.kick;
            E(BALL, 0, coreY + 0.4, 0, cs * 0.58, cs * 0.58, cs * 0.58, 6, 1.2 + e.drop * 0.6);
            for (let k = 0; k < 2; k++) {
              const r = cs * (1.05 + k * 0.42);
              for (let s = 0; s < 4; s++) {
                const ang = e.lt * (0.45 - k * 0.75) + (s * PI) / 2 + k * PI * 0.25;
                rot(0, 1, 0, ang);
                E(BOX, Math.cos(ang) * r, coreY + 0.35 + k * 0.35, Math.sin(ang) * r, 0.14, 0.12, r * 1.4, 6, 0.75 + e.kick * 0.8);
              }
            }
          },
          cam(e, P, c) {
            c.tx = 0.3; c.ty = -2.2; c.tz = 0.3;
            c.yaw = PI / 4 + Math.sin(e.lt * 0.08) * 0.12; c.elev = 0.62; c.size = 6.2; c.persp = 0.46;
            c.sunAz = -0.5; c.sunEl = 0.75; c.lr = 16; c.fogN = 6; c.fogF = 27;
          },
        },

        cathedral: {
          style: 4,
          dark: true,
          // Midnight colonnade of tall slender obsidian arches over black mirror water reflecting an inverted ghost-cathedral.
          init(r) {
            const bays = [];
            for (let i = -2; i <= 2; i++) {
              for (let j = -1; j <= 1; j++) {
                if (i === 0 && j === 0) continue;
                bays.push({ x: i * 2.55, z: j * 3.1, h: 3.4 + r() * 2.0, ph: r() * 6, band: 8 + ((r() * 72) | 0), side: j === 0 ? 1 : 0 });
              }
            }
            const motes = [];
            for (let i = 0; i < 20; i++) motes.push([(r() - 0.5) * 12, -1.2 + r() * 6.5, (r() - 0.5) * 8, r()]);
            return { bays, motes };
          },
          build(e, P) {
            center(0, 1.2, 0, 8.5, -2.2);
            const WY = -2.2;
            const drawHall = (ghost) => {
              // Central dark sanctuary altar with glowing floating prism
              const ay = WY + 0.45;
              E(BOX, 0, ay, 0, 2.4, 0.5, 2.4, 0, 0);
              E(BOX, 0, ay + 0.3, 0, 1.8, 0.12, 1.8, 6, 0.45 + e.kick * 0.75);
              if (ghost) {
                // Ghost reflection shows a tall glowing inverted spire under the altar!
                E(BOX, 0, ay + 2.6, 0, 0.7, 4.4, 0.7, 1, 0);
                E(PRISM, 0, ay + 5.2, 0, 1.2, 1.3, 1.2, 6, 0.95 + e.kick * 0.6);
              } else {
                const py = ay + 1.85 + Math.sin(e.lt * 1.3) * 0.28 + e.bass * 0.4 * e.K;
                rot(0, 1, 0, e.lt * 0.55);
                E(PRISM, 0, py, 0, 1.15, 1.45, 1.15, 6, 0.75 + e.kick * 0.9);
                E(ARCH, 0, ay + 2.4, 0, 2.5, 4.2, 0.42, 5, 0);
              }
              // Slender nocturnal arches and luminous suspended lanterns
              for (const b of P.bays) {
                const sp = e.spec ? e.spec[b.band] : e.bass;
                const h = (ghost ? b.h * 1.18 : b.h) + sp * 1.05 * e.K;
                // Stepped plinth rising out of the black water
                E(BOX, b.x, WY + 0.25, b.z, 1.45, 0.5, 1.15, 4, 0);
                if (b.side) rot(0, 1, 0, PI / 2);
                E(ARCH, b.x, WY + 0.5 + h * 0.5, b.z, 1.35, h, 0.45, ghost ? 2 : 0, 0);
                // Crown cornice
                E(BOX, b.x, WY + 0.5 + h + 0.1, b.z, 1.5, 0.16, 0.62, 5, 0);
                // Floating glowing lantern orb suspended inside every arch
                const ly = WY + 1.35 + h * 0.42 + Math.sin(e.lt * 0.9 + b.ph) * 0.22;
                const ls = 0.28 + 0.14 * sp * e.K + 0.1 * e.kick;
                E(BALL, b.x, ly, b.z, ls, ls, ls, 6, (ghost ? 0.85 : 0.65) + sp * 0.6 + e.kick * 0.6);
              }
              // Overhead luminous architectural tie-beams spanning the colonnade
              for (const z of [-3.1, 3.1]) {
                E(BOX, 0, WY + 4.9, z, 11.2, 0.12, 0.16, 1, 0);
                E(BOX, 0, WY + 5.04, z, 11.0, 0.05, 0.08, 6, 0.28 + e.mid * 0.6 + e.kick * 0.45);
              }
            };
            drawHall(false);
            // Firefly ember motes drifting among the arches on hi-hats
            for (let i = 0; i < P.motes.length; i++) {
              const [mx, my, mz, fr] = P.motes[i];
              const y = my + Math.sin(e.lt * (0.7 + fr) + fr * 9) * 0.4;
              const s = 0.07 + 0.08 * e.hat * fr;
              E(BALL, mx, y, mz, s, s, s, 6, 0.55 + e.hat * 1.1);
            }
            // Inverted ghost-cathedral reflected in the black mirror water
            LISTS = REF;
            drawHall(true);
            LISTS = OPA;
            LISTS = [GLS];
            E(0, 0, WY, 0, 240, 0.04, 240, 7, 0);
            LISTS = OPA;
          },
          cam(e, P, c) {
            c.tx = 0; c.ty = 0.7; c.tz = 0;
            c.yaw = PI / 4 + Math.sin(e.lt * 0.055) * 0.22; c.elev = 0.22; c.size = 7.4; c.persp = 0.34;
            c.sunAz = -0.4; c.sunEl = 0.38; c.lr = 16; c.fogN = 7; c.fogF = 24; c.water = -2.2;
          },
        },
      };

      // ---------------------------------------------------------------- journey state
      const SLOT_ORDERS = [[0, 1, 3, 4], [1, 0, 4, 3], [3, 1, 0, 4], [4, 0, 1, 3], [0, 4, 3, 1], [1, 3, 0, 4]];
      function makeChapter(id, seedRand) {
        const r = seedRand || createRng(Math.floor(rand() * 4294967295));
        const dark = !!CH[id].dark;
        return {
          id, def: CH[id], P: CH[id].init(r), lt: 0, lb: 0, kicks: 0, snares: 0, snAt: -9,
          len: 6 + ((r() * 5) | 0), slots: SLOT_ORDERS[(r() * SLOT_ORDERS.length) | 0],
          mats: new Float32Array(24),
          sky: {
            top: [0, 0, 0], hor: [0, 0, 0], low: [0, 0, 0], sun: [0, 0, 0], fog: [0, 0, 0], amb: [0, 0, 0], gnd: [0, 0, 0],
            sx: dark ? (r() - 0.5) * 0.52 : (r() - 0.5) * 1.1,
            sy: dark ? 0.08 + r() * 0.07 : 0.12 + r() * 0.2,
            sr: dark ? 0.082 + r() * 0.022 : (r() < 0.2 ? 0 : 0.06 + r() * 0.07),
          },
          look: '',
        };
      }
      const J = { a: null, b: null, tr: null, hold: false, recent: [], pairs: new Set(), used: {}, lastT: '', roll: 0, rollFrom: 0, rollTo: 0 };
      J.a = makeChapter(CHAPTERS[(rand() * CHAPTERS.length) | 0]);

      function pickNext() {
        let pool = CHAPTERS.filter((id) => id !== J.a.id && !J.recent.includes(id) && !J.pairs.has(J.a.id + '>' + id));
        if (!pool.length) { J.pairs.clear(); pool = CHAPTERS.filter((id) => id !== J.a.id && !J.recent.includes(id)); }
        // Encourage natural day <-> night rhythm so darker scenes contrast regularly with bright ones.
        const darkNow = !!J.a.def.dark;
        const darkPool = pool.filter((id) => !!CH[id].dark);
        const lightPool = pool.filter((id) => !CH[id].dark);
        if (!darkNow && darkPool.length && rand() < 0.42) pool = darkPool;
        else if (darkNow && lightPool.length && rand() < 0.72) pool = lightPool;
        const id = pool[(rand() * pool.length) | 0];
        J.pairs.add(J.a.id + '>' + id);
        J.recent.push(J.a.id);
        if (J.recent.length > 3) J.recent.shift();
        return id;
      }
      function pickTransition(big, home, moodShift) {
        if (moodShift && !home) {
          const shiftPool = ['eclipse', 'rift', 'portal', 'invert'].filter((k) => k !== J.lastT);
          if (shiftPool.length && rand() < 0.78) {
            const k = shiftPool[(rand() * Math.min(2, shiftPool.length)) | 0];
            J.used[k] = (J.used[k] || 0) + 1;
            J.lastT = k;
            return k;
          }
        }
        const src = home ? CALM : big ? BIG : SMALL;
        const pool = src.filter((k) => k !== J.lastT);
        let best = Infinity;
        for (const k of pool) best = Math.min(best, J.used[k] || 0);
        const fresh = pool.filter((k) => (J.used[k] || 0) <= best + 0.5);
        const k = fresh[(rand() * fresh.length) | 0];
        J.used[k] = (J.used[k] || 0) + 1;
        J.lastT = k;
        return k;
      }
      function startTransition(bps, big, home) {
        const nextId = pickNext();
        const moodShift = !!J.a.def.dark !== !!CH[nextId].dark;
        const type = pickTransition(big, home, moodShift);
        J.b = makeChapter(nextId);
        const beats = big ? 4 : 6;
        const dur = clamp(beats / bps, 1.5, 5) * (home ? 1.6 : 1) / (ctx.settings.pace || 1);
        J.tr = { type, p: 0, dur, sweep: rand() * TAU, seed: rand() * 100 };
        J.rollFrom = J.roll;
        J.rollTo = type === 'gravity' ? J.roll + (rand() < 0.5 ? 1 : -1) * PI * (rand() < 0.3 ? 1 : 0.5) : 0;
      }

      // ---------------------------------------------------------------- audio envelopes
      const e = { lt: 0, lb: 0, kicks: 0, snares: 0, snPh: 1, bp: 0, K: 1, bass: 0, mid: 0, high: 0, kick: 0, hat: 0, drop: 0, brk: 0, bld: 0, spec: null };
      let kickE = 0, snareE = 0, hatE = 0, wDrop = 0, wBreak = 0, wBuild = 0, warp = 0, secName = '', secAge = 0, lastBar = 0, rippleAge = 9;
      function env(c, t) {
        e.lt = c.lt; e.lb = c.lb; e.kicks = c.kicks; e.snares = c.snares; e.snPh = clamp((t - c.snAt) * 2);
      }

      // ---------------------------------------------------------------- camera
      const camA = {}, camB = {}, cam = {};
      const VP = new Float32Array(16), LVP = new Float32Array(16), Vm = new Float32Array(16), Pm = new Float32Array(16);
      const fwd = new Float32Array(3), tgt = new Float32Array(3), sunV = new Float32Array(3);
      function camOf(c, out) {
        out.roll = 0; out.water = null; out.twist = 0;
        c.def.cam(e, c.P, out);
      }
      // The view axis of a chapter camera, turned with its world by `yaw`, into FLAT at offset o.
      function flatAxis(c, yaw, o) {
        const el = clamp(c.elev, -1.5, 1.52), y = c.yaw + yaw;
        FLAT[o] = Math.cos(el) * Math.sin(y); FLAT[o + 1] = Math.sin(el); FLAT[o + 2] = Math.cos(el) * Math.cos(y);
      }
      function blendCam(a, b, t, out) {
        for (const k of ['tx', 'ty', 'tz', 'elev', 'size', 'persp', 'sunEl', 'lr', 'fogN', 'fogF', 'roll', 'twist']) out[k] = lerp(a[k] || 0, b[k] || 0, t);
        let dy = (b.yaw - a.yaw) % TAU; if (dy > PI) dy -= TAU; if (dy < -PI) dy += TAU;
        out.yaw = a.yaw + dy * t;
        let ds = (b.sunAz - a.sunAz) % TAU; if (ds > PI) ds -= TAU; if (ds < -PI) ds += TAU;
        out.sunAz = a.sunAz + ds * t;
        out.water = t < 0.5 ? a.water : b.water;
      }
      function matrices(c) {
        const asp = rw / rh;
        const size = c.size * Math.max(1, 1.6 / asp) * (1 - 0.012 * kickE * e.K);
        const fov = lerp(0.012, 1.0, clamp(c.persp));
        const D = size / Math.tan(fov / 2);
        const el = clamp(c.elev, -1.5, 1.52);
        const dx = Math.cos(el) * Math.sin(c.yaw), dy = Math.sin(el), dz = Math.cos(el) * Math.cos(c.yaw);
        const ex = c.tx + dx * D, ey = c.ty + dy * D, ez = c.tz + dz * D;
        fwd[0] = -dx; fwd[1] = -dy; fwd[2] = -dz;
        tgt[0] = c.tx; tgt[1] = c.ty; tgt[2] = c.tz;
        // roll the up vector about the view axis
        let ux = -dy * Math.sin(c.yaw), uy = Math.cos(el), uz = -dy * Math.cos(c.yaw);
        const roll = (c.roll || 0) + J.roll;
        if (roll) {
          const cr = Math.cos(roll), sr = Math.sin(roll);
          const cx = fwd[1] * uz - fwd[2] * uy, cy = fwd[2] * ux - fwd[0] * uz, cz = fwd[0] * uy - fwd[1] * ux;
          ux = ux * cr + cx * sr; uy = uy * cr + cy * sr; uz = uz * cr + cz * sr;
        }
        lookAt(Vm, ex, ey, ez, c.tx, c.ty, c.tz, ux, uy, uz);
        const reach = 40 + size * 4;
        perspective(Pm, fov, asp, Math.max(0.05, D - reach), D + reach);
        mul(VP, Pm, Vm);
        // sun
        sunV[0] = Math.cos(c.sunEl) * Math.sin(c.sunAz + c.yaw); sunV[1] = Math.sin(c.sunEl); sunV[2] = Math.cos(c.sunEl) * Math.cos(c.sunAz + c.yaw);
        lookAt(Vm, c.tx + sunV[0] * 60, c.ty + sunV[1] * 60, c.tz + sunV[2] * 60, c.tx, c.ty, c.tz, 0, 1, 0.001);
        ortho(Pm, c.lr, c.lr, 1, 140);
        mul(LVP, Pm, Vm);
        return roll;
      }

      // ---------------------------------------------------------------- scene rendering
      function clearLists() { for (const L of ALL) L.n = 0; }
      function upload() {
        for (const L of ALL) {
          if (!L.n) continue;
          gl.bindBuffer(gl.ARRAY_BUFFER, L.buf);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, L.data, 0, L.n * 16);
        }
      }
      function drawLists(lists, u) {
        for (const L of lists) {
          if (!L.n) continue;
          gl.uniform1f(u.uEdge, L.m === BOX ? 1 : 0);
          gl.bindVertexArray(L.vao);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, meshes[L.m].count, L.n);
        }
        gl.bindVertexArray(null);
      }
      const MATS = new Float32Array(48);
      function setCommon(u, twist, t) {
        gl.uniform3fv(u.uFlatA, FLAT.subarray(0, 3));
        gl.uniform3fv(u.uFlatB, FLAT.subarray(3, 6));
        gl.uniform3fv(u.uFlatOA, FLAT.subarray(6, 9));
        gl.uniform3fv(u.uFlatOB, FLAT.subarray(9, 12));
        gl.uniform1f(u.uTwist, twist);
        gl.uniform3f(u.uCen, CX, CY, CZ);
        gl.uniform1f(u.uTime, t % 1000);
      }
      // Draw one world (already emitted) into a resolved target.
      function renderWorld(target, c, skyA, skyB, skyMix, styleA, styleB, twist, t, q, darkMix = 0) {
        const roll = matrices(c);
        upload();
        const shadows = ctx.settings.shadows !== false && q !== 'tile';
        if (shadows) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
          gl.viewport(0, 0, shadowSize, shadowSize);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.enable(gl.DEPTH_TEST);
          gl.useProgram(shadowP.p);
          const u = shadowP.u;
          gl.uniformMatrix4fv(u.uVP, false, LVP);
          gl.uniformMatrix4fv(u.uLVP, false, LVP);
          gl.uniform1f(u.uRefl, 0);
          setCommon(u, twist, t);
          drawLists(OPA, u);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
        gl.viewport(0, 0, rw, rh);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        // sky
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(sky.p);
        const s = sky.u;
        gl.uniform2f(s.uRes, rw, rh);
        gl.uniform1f(s.uRoll, roll);
        gl.uniform1f(s.uTime, t % 1000);
        gl.uniform1f(s.uMix, skyMix);
        gl.uniform1f(s.uBass, e.bass);
        gl.uniform1f(s.uBeat, kickE);
        const horizon = 0.12 - (c.elev - 0.5) * 0.45;
        for (const [k, sk, st] of [['A', skyA, styleA], ['B', skyB || skyA, styleB]]) {
          gl.uniform3fv(s['uTop' + k], sk.top);
          gl.uniform3fv(s['uHor' + k], sk.hor);
          gl.uniform3fv(s['uLow' + k], sk.low);
          gl.uniform3fv(s['uSun' + k], sk.sun);
          gl.uniform3f(s['uSky' + k], sk.sx, horizon + sk.sy, horizon);
          gl.uniform1f(s['uSunR' + k], sk.sr);
          gl.uniform1i(s['uStyle' + k], st);
        }
        G.drawFullscreen();
        // world
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.useProgram(scene.p);
        const u = scene.u;
        gl.uniformMatrix4fv(u.uVP, false, VP);
        gl.uniformMatrix4fv(u.uLVP, false, LVP);
        setCommon(u, twist, t);
        gl.uniform3fv(u.uMat, MATS);
        gl.uniform3fv(u.uSun, sunV);
        const sk = skyMix > 0.5 && skyB ? skyB : skyA;
        const lite = pal.lite;
        gl.uniform3f(u.uSunCol,
          lite[0] * lerp(1.05, 0.84, darkMix),
          lite[1] * lerp(1.0, 0.9, darkMix),
          lite[2] * lerp(0.95, 1.12, darkMix));
        gl.uniform3fv(u.uSkyCol, sk.amb);
        gl.uniform3fv(u.uGndCol, sk.gnd);
        gl.uniform3fv(u.uFogCol, sk.fog);
        gl.uniform3f(u.uGlowCol, lite[0], lite[1], lite[2]);
        gl.uniform3fv(u.uTarget, tgt);
        gl.uniform3fv(u.uFwd, fwd);
        gl.uniform1f(u.uFogNear, c.fogN * (1 - 0.3 * e.brk));
        gl.uniform1f(u.uFogFar, c.fogF * (1 - 0.3 * e.brk));
        gl.uniform1f(u.uHFog, (c.water != null ? c.water : GY) - 1.5);
        gl.uniform1f(u.uExpo, (ctx.mode === 'home' ? 0.8 : 1) * (1 + 0.12 * warp * e.K + 0.06 * kickE * e.K));
        gl.uniform1f(u.uRipple, rippleAge);
        gl.uniform1f(u.uDark, darkMix);
        gl.uniform2f(u.uShTexel, 1 / shadowSize, 1 / shadowSize);
        gl.uniform1i(u.uPcf, q === 'full' || q === 'home' ? 9 : 1);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, shadowTex);
        gl.uniform1i(u.uShadow, 0);
        if (!shadows) {
          // an empty shadow map: clear it to far so everything is lit
          gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
          gl.viewport(0, 0, shadowSize, shadowSize);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
          gl.viewport(0, 0, rw, rh);
        }
        gl.uniform1f(u.uWater, 0);
        if (c.water != null) {
          gl.uniform1f(u.uRefl, 1);
          gl.uniform1f(u.uMirror, c.water);
          drawLists(REF, u);
        }
        gl.uniform1f(u.uRefl, 0);
        drawLists(OPA, u);
        if (GLS.n) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.uniform1f(u.uWater, 1);
          drawLists([GLS], u);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
        }
        gl.disable(gl.DEPTH_TEST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msaaFbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.fbo);
        gl.blitFramebuffer(0, 0, rw, rh, 0, 0, rw, rh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      function look(c) {
        const key = pal.id;
        if (c.look !== key) { chapterLook(c); c.look = key; }
      }
      // The card a flattened chapter is printed on: behind its picture, facing its camera, turned with it.
      function paperCard(c, yaw, role, matOff) {
        const el = clamp(c.elev, -1.5, 1.52), dx = Math.cos(el) * Math.sin(c.yaw), dy = Math.sin(el), dz = Math.cos(el) * Math.cos(c.yaw);
        const k = (c.tx - CX) * dx + (c.ty - CY) * dy + (c.tz - CZ) * dz + 0.08 * CR + 0.12, h = c.size * 0.85;
        ROLE = role; MATOFF = matOff; WYAW = yaw;
        rot(1, 0, 0, -el); rotThen(0, 1, 0, c.yaw);
        E(BOX, c.tx - dx * k, c.ty - dy * k, c.tz - dz * k, h * 3, h * 2, 0.05, 0, 0.04);
        ROLE = 0; MATOFF = 0; WYAW = 0;
      }
      function emitChapter(c, role, matOff, t) {
        env(c, t);
        ROLE = role; MATOFF = matOff; NEXTI = 0; LISTS = OPA;
        c.def.build(e, c.P);
        ROLE = 0; MATOFF = 0; WYAW = 0;
      }

      // ---------------------------------------------------------------- lyrics: painted letters that extrude as they are sung
      const timer = globalThis.DotVizLyricTimer ? globalThis.DotVizLyricTimer.createTimer({ onsets: false }) : null;
      const FONT = '-apple-system, "SF Pro Display", system-ui, "Segoe UI", sans-serif';
      function mkSlot(w, h) {
        return { cv: null, g: null, w, h, tex: null, n: 0, rect: new Float32Array(64), lit: new Float32Array(16), born: -9, died: -9, live: false, chorus: false };
      }
      const slots = [mkSlot(2048, 640), mkSlot(2048, 640)];
      const mono = mkSlot(1024, 320);
      let cs = 0, lineId = null, chorusDone = false, hook = null, monAt = -9, monKind = '', monX = 0.5, monY = 0.6, lastWordAt = -9, wordK = 0;
      const U = { depth: new Float32Array(16), fold: new Float32Array(16), glow: new Float32Array(16), alpha: new Float32Array(16) };
      function ensureCanvas(s) {
        if (!s.cv) { s.cv = ctx.createCanvas(s.w, s.h); s.g = s.cv.getContext('2d'); }
      }
      function upTex(s) {
        if (!s.tex) s.tex = G.createTextureFromCanvas(s.cv, { flipY: true });
        else s.tex.update(s.cv);
      }
      function layoutLine(s, words) {
        ensureCanvas(s);
        const g = s.g, Wc = s.w, Hc = s.h, pad = 70;
        g.clearRect(0, 0, Wc, Hc);
        let f = 150, rows = [];
        for (let tries = 0; tries < 8; tries++) {
          rows = [];
          let row = [], x = 0;
          const gap = f * 0.3;
          for (let i = 0; i < Math.min(16, words.length); i++) {
            const sz = words[i].content ? f * 1.1 : f;
            g.font = `800 ${sz}px ${FONT}`;
            const text = words[i].text.toUpperCase();
            const w = g.measureText(text).width;
            if (row.length && x + w > Wc - 2 * pad) { rows.push({ items: row, w: x - gap }); row = []; x = 0; }
            row.push({ i, sz, w, x, text });
            x += w + gap;
          }
          if (row.length) rows.push({ items: row, w: x - gap });
          if (rows.length * f * 1.2 <= Hc - pad * 1.4 && rows.every((r) => r.w <= Wc - 2 * pad)) break;
          f *= 0.86;
        }
        const rowH = f * 1.2, top = (Hc - rows.length * rowH) / 2;
        g.fillStyle = '#fff';
        g.textBaseline = 'alphabetic';
        s.n = 0;
        rows.forEach((r, ri) => {
          const x0 = (Wc - r.w) / 2, base = top + ri * rowH + f * 0.95;
          for (const it of r.items) {
            g.font = `800 ${it.sz}px ${FONT}`;
            g.fillText(it.text, x0 + it.x, base);
            const o = it.i * 4;
            s.rect[o] = (x0 + it.x - 6) / Wc;
            s.rect[o + 1] = 1 - (base + f * 0.08) / Hc;
            s.rect[o + 2] = (x0 + it.x + it.w + 6) / Wc;
            s.rect[o + 3] = 1 - (base - it.sz * 0.8) / Hc;
            s.n = Math.max(s.n, it.i + 1);
          }
        });
        upTex(s);
      }
      function layoutWord(s, text) {
        ensureCanvas(s);
        const g = s.g, Wc = s.w, Hc = s.h, pad = 100;
        g.clearRect(0, 0, Wc, Hc);
        text = text.toUpperCase();
        let f = 220;
        g.font = `900 ${f}px ${FONT}`;
        const w0 = g.measureText(text).width;
        if (w0 > Wc - 2 * pad) f *= (Wc - 2 * pad) / w0;
        g.font = `900 ${f}px ${FONT}`;
        const w = g.measureText(text).width, x = (Wc - w) / 2 - 30, base = Hc / 2 + f * 0.36 - 20;
        g.fillStyle = '#fff';
        g.fillText(text, x, base);
        s.rect[0] = (x - 6) / Wc; s.rect[1] = 1 - (base + f * 0.06) / Hc; s.rect[2] = (x + w + 6) / Wc; s.rect[3] = 1 - (base - f * 0.78) / Hc;
        s.n = 1;
        upTex(s);
      }
      const bare = (w) => w.replace(/'/g, '');
      function lyricsUpdate(t, audio, on) {
        const L = ctx.lyrics;
        if (!on) {
          if (lineId !== null || slots[0].live || slots[1].live || monAt > -9) {
            lineId = null; slots[0].live = slots[1].live = false; monAt = -9; hook = null;
            if (timer) timer.step(null, audio);
          }
          return;
        }
        const line = L.mode === 'synced' ? L.line : null;
        const words = line && line.words && line.words.length ? line : null;
        const id = words ? words.id : null;
        if (id !== lineId) {
          if (slots[cs].live) slots[cs].died = t;
          lineId = id;
          hook = null;
          if (words) {
            cs ^= 1;
            const s = slots[cs];
            layoutLine(s, line.words);
            s.live = true; s.born = t; s.died = -1; s.chorus = !!line.chorus; s.lit.fill(-1);
            if (!line.chorus) chorusDone = false;
            else if (!chorusDone) {
              let k = -1;
              for (const h of L.hook || []) { k = line.words.findIndex((w) => bare(w.text) === bare(h)); if (k >= 0) break; }
              if (k >= 0) { hook = { i: k, at: line.words[k].at, text: bare(line.words[k].text) }; chorusDone = true; }
            }
          }
        }
        if (timer) {
          const res = timer.step(words, audio);
          if (words) {
            const s = slots[cs];
            for (let i = 0; i < s.n; i++) {
              if (s.lit[i] < 0 && Number.isFinite(res.litAt[i])) s.lit[i] = res.fired.includes(i) ? t : t - 1;
            }
          }
        }
        // The hook word rises as a monument so it lands as it is sung.
        if (hook && words && hook.at - line.at <= 0.5) {
          layoutWord(mono, hook.text);
          monAt = t + Math.max(0, hook.at - line.at); monKind = 'hook'; monX = 0.5; monY = 0.62;
          hook = null;
        }
        // Untimed lyrics: a ranked word now and then on a strong beat, as a small monument.
        if (L.mode !== 'synced' && L.words && L.words.length && audio.kick.hit && audio.kick.strength > 0.55 && t - lastWordAt > 3) {
          lastWordAt = t;
          const pool = L.words.slice(0, 6);
          layoutWord(mono, String(pool[wordK++ % pool.length]));
          monAt = t; monKind = 'word';
          monX = 0.3 + hash(t) * 0.4; monY = 0.45 + hash(t + 3) * 0.25;
        }
      }
      function drawType(s, quad, dirPx, steps, shOffPx, colors) {
        gl.useProgram(typeP.p);
        const u = typeP.u;
        const qw = ((quad[2] - quad[0]) / 2) * W, qh = ((quad[3] - quad[1]) / 2) * H;
        gl.uniform4f(u.uQuad, quad[0], quad[1], quad[2], quad[3]);
        gl.uniform2f(u.uDir, (dirPx * 0.62) / qw, (-dirPx * 0.78) / qh);
        gl.uniform2f(u.uShOff, shOffPx / qw, -shOffPx * 1.2 / qh);
        gl.uniform1i(u.uN, s.n);
        gl.uniform1i(u.uSteps, steps);
        gl.uniform4fv(u.uRect, s.rect);
        gl.uniform1fv(u.uDepth, U.depth);
        gl.uniform1fv(u.uFold, U.fold);
        gl.uniform1fv(u.uGlow, U.glow);
        gl.uniform1fv(u.uAlpha, U.alpha);
        gl.uniform3fv(u.uPaint, colors[0]);
        gl.uniform3fv(u.uLit, colors[1]);
        gl.uniform3fv(u.uSide, colors[2]);
        gl.uniform3fv(u.uSideFar, colors[3]);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, s.tex.texture);
        gl.uniform1i(u.uT, 0);
        gl.bindVertexArray(emptyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindVertexArray(null);
      }
      const C = { paint: [0, 0, 0], lit: [0, 0, 0], side: [0, 0, 0], far: [0, 0, 0], hl: [0, 0, 0], hs: [0, 0, 0], hf: [0, 0, 0] };
      function srgb(rgb, k, out, mixTo, t) {
        for (let i = 0; i < 3; i++) out[i] = ((rgb[i] + ((mixTo ? mixTo[i] : rgb[i]) - rgb[i]) * (t || 0)) / 255) * k;
        return out;
      }
      function lyricsDraw(t) {
        const p = ctx.palette, lite = p.id === 'dot' ? DOT_LITE : p.rgb[2];
        srgb(lite, 0.94, C.paint);
        srgb(lite, 1, C.lit, [255, 255, 255], 0.3);
        srgb(p.rgb[0], 0.9, C.side);
        srgb(p.bgRgb, 1, C.far, p.rgb[0], 0.3);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        // Hook monument first so the line stays on top of it.
        if (monAt > -9) {
          const age = t - monAt + 0.5;
          const life = monKind === 'hook' ? 3.4 : 2.0;
          if (age > life) monAt = -9;
          else if (mono.tex) {
            const rise = ease(age / 0.5), out = ease((age - life + 0.6) / 0.6);
            U.fold[0] = rise * (1 - out) + 0.0001 + (age > 0.5 ? 0.06 * Math.sin(clamp((age - 0.5) * 3) * PI) : 0);
            U.depth[0] = ease(age / 0.6) * (1 + 0.25 * kickE * e.K);
            U.glow[0] = age > 0.5 ? 0.35 + 0.65 * Math.exp(-(age - 0.5) * 2) : 0.15;
            U.alpha[0] = 1 - out;
            const big = monKind === 'hook';
            let qhPx = H * (big ? 0.42 : 0.22), qwPx = qhPx * (mono.w / mono.h);
            if (qwPx > W * 0.95) { qhPx *= (W * 0.95) / qwPx; qwPx = W * 0.95; }
            const qwN = (qwPx / W) * 2, qhN2 = (qhPx / H) * 2;
            const cx = monX * 2 - 1, cy = monY * 2 - 1;
            const quad = [cx - qwN / 2, cy - qhN2 / 2, cx + qwN / 2, cy + qhN2 / 2];
            srgb(p.rgb[0], 1, C.hl, lite, 0.35);
            srgb(p.rgb[3], 0.85, C.hs);
            srgb(p.bgRgb, 1, C.hf, p.rgb[3], 0.35);
            const dp = H * (big ? 0.065 : 0.035);
            drawType(mono, quad, dp, Math.min(64, Math.max(10, Math.ceil(dp * (1 + 0.25 * e.K) / 1.6))), H * 0.01, [C.paint, C.hl, C.hs, C.hf]);
          }
        }
        for (const s of slots) {
          if (!s.live || !s.tex) continue;
          if (s.died > 0 && t - s.died > 0.9) { s.live = false; continue; }
          for (let i = 0; i < 16; i++) {
            if (i >= s.n) { U.alpha[i] = 0; continue; }
            const arrive = ease((t - s.born - i * 0.04) / 0.3);
            const leave = s.died > 0 ? ease((t - s.died - i * 0.03) / 0.35) : 0;
            const lit = s.lit[i];
            const age = lit >= 0 ? t - lit : -1;
            const spring = age >= 0 ? 1 - Math.exp(-age * 7) * Math.cos(age * 15) : 0;
            U.depth[i] = age >= 0 ? spring * (1 + 0.3 * kickE * e.K) : 0;
            U.glow[i] = age >= 0 ? 0.55 + 0.45 * Math.exp(-age * 2.2) : 0;
            U.fold[i] = Math.max(0.0001, arrive * (1 - leave));
            U.alpha[i] = (1 - leave) * (0.55 + 0.45 * arrive);
          }
          const scale = s.chorus ? 1.15 : 1;
          let qw = (s.w * (0.072 * H * scale / 150)) / W * 2;
          if (qw > 1.88) qw = 1.88;
          const qh = ((qw / 2) * W * (s.h / s.w) / H) * 2;
          const cy = -0.5;
          const colors = s.chorus ? [C.paint, srgb(p.rgb[1], 1, C.hl, lite, 0.45), C.side, C.far] : [C.paint, C.lit, C.side, C.far];
          const dp = H * 0.02 * scale;
          drawType(s, [-qw / 2, cy - qh / 2, qw / 2, cy + qh / 2], dp, Math.min(48, Math.max(8, Math.ceil(dp * 1.3 / 1.6))), H * 0.004, colors);
        }
        gl.disable(gl.BLEND);
      }

      // ---------------------------------------------------------------- frame
      let lastPhase = 0;
      return {
        resize(w, h) { W = w; H = h; sizeTargets(); },

        // Screenshot hook: hold the journey on chapter `a` (local time `at` beats in), optionally mid-transition to `b`.
        pose(spec) {
          J.a = makeChapter(spec.a, createRng('paradox:' + spec.a + ':' + (spec.seed || 1)));
          J.a.lb = spec.at || 0; J.a.lt = (spec.at || 0) / 2; J.a.kicks = Math.floor((spec.at || 0));
          J.b = null; J.tr = null; J.hold = true; J.roll = spec.roll || 0;
          if (spec.b) {
            J.b = makeChapter(spec.b, createRng('paradox:' + spec.b + ':' + (spec.seed || 1)));
            J.b.lb = spec.bAt || 0; J.b.lt = (spec.bAt || 0) / 2; J.b.kicks = Math.floor(spec.bAt || 0);
            J.tr = { type: spec.tr, p: spec.p || 0.5, dur: 1e9, sweep: 0.6, seed: 3 };
            J.rollFrom = J.roll; J.rollTo = spec.tr === 'gravity' ? J.roll + PI / 2 : 0;
          }
        },

        frame(audio, t, dt) {
          if (ctx.quality !== lastQ) sizeTargets();
          syncPalette();
          const mode = ctx.mode, q = ctx.quality, home = mode === 'home';
          const K = ctx.intensity * (home ? 0.5 : 1);
          e.K = K;

          // adaptive resolution
          if (t - dynAt > 1.2) {
            dynAt = t;
            const ms = ctx.frameMs;
            const nd = ms > 21 ? Math.max(0.55, dyn * 0.9) : ms < 15 && dyn < 1 ? Math.min(1, dyn * 1.05) : dyn;
            if (nd !== dyn) { dyn = nd; sizeTargets(); }
          }

          // envelopes
          if (audio.section !== secName) { secName = audio.section; secAge = 0; }
          secAge += dt;
          const ez = 1 - Math.exp(-dt * 2);
          wDrop += ((secName === 'drop' ? 1 : 0) - wDrop) * ez;
          wBreak += ((secName === 'break' ? 1 : 0) - wBreak) * ez;
          wBuild += ((secName === 'build' ? 1 : 0) - wBuild) * ez;
          if (audio.drop) warp = 1;
          warp *= Math.exp(-dt * 1.2);
          if (audio.kick.hit) { kickE = Math.max(kickE, 0.6 + 0.4 * audio.kick.strength); rippleAge = 0; }
          if (audio.snare.hit) snareE = Math.max(snareE, 0.6 + 0.4 * audio.snare.strength);
          if (audio.hat.hit) hatE = Math.max(hatE, 0.5 + 0.5 * audio.hat.strength);
          kickE *= Math.exp(-dt * 7); snareE *= Math.exp(-dt * 8); hatE *= Math.exp(-dt * 12);
          rippleAge += dt * 0.6;
          e.bass = audio.bass; e.mid = audio.mid; e.high = audio.high; e.kick = kickE; e.hat = hatE;
          e.drop = wDrop; e.brk = wBreak; e.bld = wBuild; e.bp = audio.beatPhase; e.spec = audio.spectrum;

          // chapter clocks
          const pace = (ctx.settings.pace || 1) * (home ? 0.6 : 1);
          const bps = (audio.bpm > 0 ? audio.bpm / 60 : 0.5) * pace * (1 - 0.4 * wBreak);
          for (const c of [J.a, J.b]) {
            if (!c) continue;
            c.lt += dt; c.lb += dt * bps;
            if (audio.kick.hit) c.kicks++;
            if (audio.snare.hit && t - c.snAt > 0.5) { c.snares++; c.snAt = t; }
          }

          // journey: bars and drops move it on
          const barEdge = audio.bpm > 0 ? audio.barPhase < lastPhase - 0.5 : Math.floor(J.a.lb / 4) !== Math.floor((J.a.lb - dt * bps) / 4);
          lastPhase = audio.barPhase;
          if (!J.tr && !J.hold) {
            const bigCue = (audio.drop || (secAge < dt * 1.5 && (secName === 'drop' || secName === 'break'))) && !home;
            if (bigCue && J.a.lb > 8) startTransition(bps, true, home);
            else if (barEdge && J.a.lb / 4 >= J.a.len * (home ? 2 : 1)) startTransition(bps, false, home);
          }
          if (J.tr && !J.hold) {
            J.tr.p += dt / J.tr.dur;
            if (J.tr.p >= 1) { J.a = J.b; J.b = null; J.tr = null; J.roll = J.rollTo; }
          }
          const tr = J.tr;
          if (tr) J.roll = lerp(J.rollFrom, J.rollTo, ease5(tr.p));

          look(J.a);
          if (J.b) look(J.b);
          MATS.set(J.a.mats, 0);
          if (J.b) MATS.set(J.b.mats, 24);

          // ---- scenes
          let compType = 0, compP = 0;
          const darkA = J.a.def.dark ? 1 : 0, darkB = J.b && J.b.def.dark ? 1 : 0;
          if (!tr) {
            clearLists();
            emitChapter(J.a, 0, 0, t);
            camOf(J.a, cam);
            renderWorld(tA, cam, J.a.sky, null, 0, J.a.def.style, 0, cam.twist, t, q, darkA);
          } else if (COMPOSITE[tr.type]) {
            compType = COMPOSITE[tr.type]; compP = tr.p;
            const ep = ease(tr.p);
            clearLists();
            emitChapter(J.a, 0, 0, t);
            camOf(J.a, camA);
            if (tr.type === 'portal') camA.size *= 1 - 0.3 * ep;
            renderWorld(tA, camA, J.a.sky, null, 0, J.a.def.style, 0, camA.twist, t, q, darkA);
            clearLists();
            emitChapter(J.b, 0, 8, t);
            camOf(J.b, camB);
            if (tr.type === 'portal') camB.size *= 1.25 - 0.25 * ep;
            renderWorld(tB, camB, J.b.sky, null, 0, J.b.def.style, 0, camB.twist, t, q, darkB);
          } else {
            const p = tr.p, ep = ease5(p), sn = Math.sin(PI * p);
            clearLists();
            TK = tr.type; TP = p; SWEEP = tr.sweep;
            const paper = tr.type === 'paper', sw = ease5(clamp((p - 0.12) / 0.76)), sd = tr.sweep > PI ? 1 : -1;
            camOf(J.a, camA); camOf(J.b, camB);
            if (paper) {
              PFA = ease(clamp(p / 0.22)); PFB = 1 - ease(clamp((p - 0.74) / 0.24));
              flatAxis(camA, -sw * PI * 0.5 * sd, 0);
              flatAxis(camB, (1 - sw) * PI * 0.5 * sd, 3);
            }
            if (tr.type === 'reveal') WYAW = -ep * PI * 0.5;
            if (paper) WYAW = -sw * PI * 0.5 * sd;
            emitChapter(J.a, 1, 0, t);
            FLAT[6] = CX; FLAT[7] = CY; FLAT[8] = CZ;
            if (paper) paperCard(camA, -sw * PI * 0.5 * sd, 1, 0);
            if (tr.type === 'reveal') WYAW = (1 - ep) * PI * 0.5;
            if (paper) WYAW = (1 - sw) * PI * 0.5 * sd;
            emitChapter(J.b, 2, 8, t);
            FLAT[9] = CX; FLAT[10] = CY; FLAT[11] = CZ;
            if (paper) paperCard(camB, (1 - sw) * PI * 0.5 * sd, 2, 8);
            const bt = tr.type === 'extrude' || tr.type === 'twist' || paper ? ease(clamp((p - 0.3) / 0.4)) : ep;
            blendCam(camA, camB, bt, cam);
            if (paper) { cam.persp *= 1 - Math.min(1, sn * 2); cam.size *= 1 + 0.3 * sn; cam.elev = lerp(cam.elev, 0.3, sn * 0.6); }
            if (tr.type === 'extrude') { cam.elev = lerp(cam.elev, 0.86, Math.pow(sn, 0.75)); cam.persp *= 1 - sn * 0.85; cam.size *= 1 + 0.14 * sn; }
            if (tr.type === 'morph') { cam.persp = lerp(cam.persp, 0.92, sn); cam.size *= 1 - 0.5 * sn; }
            if (tr.type === 'shatter' || tr.type === 'twist' || tr.type === 'gravity') cam.size *= 1 + 0.12 * sn;
            const twist = (tr.type === 'twist' ? sn * 0.9 : 0) + (cam.twist || 0);
            const smix = ease(clamp((p - 0.25) / 0.5));
            renderWorld(tA, cam, J.a.sky, J.b.sky, smix, J.a.def.style, J.b.def.style, twist, t, q, lerp(darkA, darkB, smix));
          }
          TK = ''; ROLE = 0;

          // ---- composite to screen
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, W, H);
          gl.useProgram(comp.p);
          const u = comp.u;
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tA.texture); gl.uniform1i(u.uA, 0);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tB.texture); gl.uniform1i(u.uB, 1);
          gl.uniform1i(u.uType, compType);
          gl.uniform1f(u.uP, compP);
          gl.uniform1f(u.uTime, t % 100);
          gl.uniform2f(u.uRes, W, H);
          gl.uniform1f(u.uVig, home ? 1.1 : 0.75);
          gl.uniform1f(u.uLift, home ? 0 : Math.min(0.07, 0.07 * warp * warp * K));
          gl.uniform1f(u.uSeed, tr ? tr.seed : 0);
          const lite = ctx.palette.id === 'dot' ? DOT_LITE : ctx.palette.rgb[2];
          gl.uniform3f(u.uRim, lite[0] / 255, lite[1] / 255, lite[2] / 255);
          G.drawFullscreen();

          // ---- lyrics (full screen only)
          const L = ctx.lyrics;
          const lyricOn = !!(L && L.enabled && (mode === 'full' || mode === 'alone'));
          lyricsUpdate(t, audio, lyricOn);
          if (lyricOn) lyricsDraw(t);
        },

        dispose() {},
      };
    },
  });
})();
