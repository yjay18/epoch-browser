/*
 * Paradox III — a living sketchbook: ink, graphite pencil, and watercolour on pale cotton paper.
 *
 * Six impossible architectural spreads (Penrose staircase, inside-out Necker cube, receding perspective
 * corridor, infinite Möbius compass study, pleated origami pavilion, and swinging blueprint elevation)
 * share one continuous pool of hand-drawn calligraphic ribbons. Every transition is a continuous
 * transformation of the same strokes on one unbroken sheet — un-drawing and re-sketching, lifting
 * off the paper into a rotating 3D wireframe and flattening back into a new drawing, folding along
 * origami creases, streaming into pen ribbons through a build to slam on the drop, sliding along
 * drafting rails, or swirling through a blooming watercolour blot.
 *
 * Rendering: WebGL2 in two lightweight passes — a procedural cold-press cotton paper + watercolour
 * wash + crease shader, followed by instanced calligraphic stroke ribbons (India ink, dry graphite
 * construction lines, cross-hatching, accent ink, and paper-plane drop shadows for lifted 3D lines).
 * Deterministic on the fixed clock; works standalone with lyrics off.
 */
(function () {
  'use strict';
  const { clamp, lerp, createRng } = DotViz.util;
  const PI = Math.PI, TAU = PI * 2, ISO = Math.atan(1 / Math.SQRT2);
  const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const ease5 = (x) => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10); };
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  // ---------------------------------------------------------------- shaders
  const PAPER_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform vec2 uRes;
uniform float uTime, uBass, uKick, uLift, uFold, uFoldAng, uVig, uHome;
uniform int uBlobCount;
uniform vec3 uPaper, uInk, uWashA, uWashB, uWashC;
uniform vec4 uBlob[14];
uniform vec4 uBlobC[14];

float h21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm3(vec2 p) {
  float v = 0.0, a = 0.52;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = m * p * 2.04 + vec2(17.1, 31.7);
    a *= 0.48;
  }
  return v;
}

void main() {
  float asp = uRes.x / uRes.y;
  vec2 p = (v_uv - 0.5) * vec2(asp * 2.0, 2.0);

  // Cold-press cotton paper tooth + soft fibre weave (computed once per pixel for 4K speed)
  float tooth = vnoise(gl_FragCoord.xy * 0.42);
  float coarse = fbm3(p * 3.6 + vec2(2.3, 1.7));
  float fine = vnoise(p * 28.0) * 0.65 + vnoise(p * 62.0) * 0.35;
  float fibre = (vnoise(p * vec2(130.0, 14.0)) + vnoise(p * vec2(14.0, 130.0))) * 0.5;
  vec3 col = uPaper * (0.955 + 0.045 * coarse + 0.024 * (fine - 0.5) + 0.018 * (tooth - 0.5) + 0.012 * (fibre - 0.5));

  // Faint archival sketchbook margin border & subtle centre binding crease
  vec2 mDist = abs(v_uv - 0.5);
  float borderX = smoothstep(0.0022, 0.0, abs(mDist.x - 0.455)) * step(mDist.y, 0.435);
  float borderY = smoothstep(0.0028, 0.0, abs(mDist.y - 0.435)) * step(mDist.x, 0.455);
  float spine = exp(-abs(p.x) * 28.0) * 0.055;
  col = mix(col, uInk, (borderX + borderY) * 0.075);
  col *= 1.0 - spine;

  // Faint drafting ruling grid (subtle, breathes gently with bass)
  vec2 gp = abs(fract(p * 3.0 + 0.5) - 0.5);
  float gLine = smoothstep(0.012, 0.0, min(gp.x, gp.y));
  col = mix(col, uInk, gLine * (0.022 + 0.014 * uBass) * (1.0 - uLift * 0.4));

  // Origami paper fold shadow & bright crease ridge when folding
  if (uFold > 0.005) {
    vec2 fn = vec2(cos(uFoldAng), sin(uFoldAng));
    float fd = dot(p, fn);
    float crease = exp(-abs(fd) * 26.0) * uFold;
    float shade = smoothstep(0.0, 0.75, fd) * uFold * 0.16;
    float hl = smoothstep(0.0, -0.5, fd) * uFold * 0.045;
    col *= 1.0 - shade + hl;
    col = mix(col, uInk, crease * 0.24);
    vec2 fn2 = vec2(-fn.y, fn.x);
    float fd2 = dot(p, fn2);
    col = mix(col, uInk, exp(-abs(fd2) * 32.0) * uFold * 0.14);
  }

  // Living watercolour washes: precomputed organic fBm warp + darker dried pigment rim
  float wNoiseA = coarse - 0.5;
  float wNoiseB = vnoise(p * 7.8 + vec2(4.1, 9.2)) - 0.5;
  float kickBoost = 1.0 + 0.05 * uKick;
  for (int i = 0; i < 14; i++) {
    if (i >= uBlobCount) break;
    vec4 b = uBlob[i];
    if (b.w < 0.004 || b.z < 0.005) continue;
    vec4 bc = uBlobC[i];
    vec2 q = p - b.xy;
    float r = length(q);
    if (r > b.z * 1.62) continue;
    float ang = atan(q.y, q.x);
    float warp = wNoiseA * 0.36 + wNoiseB * 0.16
               + 0.11 * sin(ang * 3.0 + bc.w) + 0.06 * cos(ang * 5.0 - bc.w * 1.3)
               + 0.04 * sin(ang * 7.0 + bc.w * 0.7);
    float d = r / b.z + warp;
    float body = smoothstep(1.06, 0.42, d);
    float edgeRing = exp(-pow((d - 0.92) * 7.5, 2.0)) * 0.68;
    float granulation = 0.78 + 0.42 * fine;
    float amt = clamp((body * 0.58 + edgeRing * 0.50) * b.w * kickBoost * granulation, 0.0, 0.80);
    vec3 pig = mix(col, col * mix(vec3(1.0), bc.rgb, 0.86), amt * 0.76);
    pig = mix(pig, bc.rgb * (0.86 - 0.18 * edgeRing), amt * 0.42);
    col = pig;
  }

  // Gentle warm archival vignette (steady cotton paper — never strobes on kicks!)
  vec2 vd = v_uv - 0.5;
  float vig = 1.0 - uVig * dot(vd, vd) * 0.68;
  col *= vig;
  col += (tooth - 0.5) * 0.012;
  col = mix(col, uPaper * 0.88, uHome * 0.12);
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  // Instanced calligraphic stroke ribbon shader.
  // Each stroke has 10 segments along u (0..1) x 2 sides v (-1..1).
  // Vertex attributes (instanced):
  //   iP0 (location 2): xyz = start world pos, w = stroke width (px at 1080p)
  //   iP1 (location 3): xyz = end world pos,   w = reveal (0..1, fraction drawn)
  //   iM0 (location 4): x = alpha, y = kind (0 ink, 1 pencil, 2 hatch, 3 accent, 4 eraser), z = seed, w = wobble
  const STROKE_VS = `#version 300 es
layout(location=0) in vec2 aUV; // x = u (0..1), y = v (-1..1)
layout(location=1) in vec4 iP0;
layout(location=2) in vec4 iP1;
layout(location=3) in vec4 iM0;
uniform mat4 uVP;
uniform vec2 uRes;
uniform float uTime, uKick, uBass, uShadow, uScale, uDepthBias;
out vec2 vUV;
out float vKind, vAlpha, vSeed, vRev, vWidth;

float hash1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }

void main() {
  float rev = clamp(iM0.x > 0.002 ? iP1.w : 0.0, 0.0, 1.0);
  if (rev < 0.003 || iM0.x < 0.003) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float kind = iM0.y;
  float seed = iM0.z;
  float wob = iM0.w;

  // Architectural corner overshoot fades in cleanly on completed ends so active drawing tips stay exact
  float over = kind < 0.5 ? 0.032 : (kind < 1.5 ? 0.075 : 0.018);
  float over0 = over * smoothstep(0.0, 0.25, rev);
  float over1 = over * smoothstep(0.92, 1.0, rev);
  float uEff = mix(-over0, rev + over1, aUV.x);
  float uClamped = clamp(uEff, -0.1, 1.1);

  vec3 p0 = iP0.xyz;
  vec3 p1 = iP1.xyz;
  if (uShadow > 0.5) {
    // Project lifted 3D strokes softly onto the flat paper plane (y = 0) with directional desk-lamp offset
    p0 = vec3(p0.x + p0.y * 0.24, 0.0, p0.z + p0.y * 0.28);
    p1 = vec3(p1.x + p1.y * 0.24, 0.0, p1.z + p1.y * 0.28);
  }
  vec3 wp = mix(p0, p1, uClamped);

  vec4 c0 = uVP * vec4(p0, 1.0);
  vec4 c1 = uVP * vec4(p1, 1.0);
  vec4 cp = uVP * vec4(wp, 1.0);
  if (cp.w <= 0.02) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec2 ndc0 = c0.xy / max(c0.w, 0.02);
  vec2 ndc1 = c1.xy / max(c1.w, 0.02);
  vec2 scr0 = ndc0 * uRes * 0.5;
  vec2 scr1 = ndc1 * uRes * 0.5;
  vec2 dir = scr1 - scr0;
  float len = length(dir);
  vec2 tang = len > 0.25 ? dir / len : vec2(1.0, 0.0);
  vec2 perp = vec2(-tang.y, tang.x);

  // Subtle hand-drawn wrist wobble (bow + micro-tremor)
  float s1 = sin(aUV.x * 3.14159265);
  float bow = (hash1(seed * 3.1) - 0.5) * 2.0 * s1 * min(len * 0.028, 5.5) * wob;
  float trem = (sin(aUV.x * 11.0 + seed * 19.0) * 0.55 + cos(aUV.x * 23.0 - seed * 7.0) * 0.45) * 0.85 * wob * s1;
  float offPx = bow + trem;

  // Calligraphic pressure profile: slight swell in middle + ink pooling near ends + kick pressure boost
  float baseW = iP0.w * uScale;
  float pressure = 0.78 + 0.34 * sin(aUV.x * 3.14159265 + hash1(seed) * 0.8);
  // Fountain-pen ink pool at stroke start & active drawing tip
  float endPool = (kind < 0.5 || (kind > 2.5 && kind < 3.5))
    ? 1.0 + 0.28 * exp(-aUV.x * 16.0) + 0.32 * exp(-(1.0 - aUV.x) * 18.0)
    : 1.0;
  float kickW = (kind < 0.5 || kind > 2.5) ? (1.0 + 0.44 * uKick) : (1.0 + 0.24 * uBass);
  float halfW = max(0.85, baseW * pressure * endPool * kickW * (uShadow > 0.5 ? 1.55 : 1.0));
  // Taper softly if stroke is shorter than 1.5 px
  halfW *= smoothstep(0.15, 2.0, len * rev);

  vec2 scrOff = perp * (offPx + aUV.y * (halfW + 1.15));
  vec2 ndcOff = (scrOff * 2.0) / uRes;
  float zOut = uShadow > 0.5 ? cp.z : (cp.z - uDepthBias * cp.w);
  gl_Position = vec4(cp.xy + ndcOff * cp.w, zOut, cp.w);

  vUV = vec2(aUV.x, aUV.y * (halfW + 1.15) / max(halfW, 0.5));
  vKind = kind;
  vAlpha = iM0.x * (uShadow > 0.5 ? 0.22 : 1.0);
  vSeed = seed;
  vRev = rev;
  vWidth = halfW;
}`;

  const FACE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in float aTint;
uniform mat4 uVP;
out vec3 vNorm;
out float vTint;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  vNorm = aNorm;
  vTint = aTint;
}`;

  const FACE_FS = `#version 300 es
precision highp float;
in vec3 vNorm;
in float vTint;
out vec4 o;
uniform vec2 uRes;
uniform vec3 uPaper, uWashA, uWashB;
uniform float uAlpha, uVig, uSunMix;
float h21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
void main() {
  vec3 n = normalize(vNorm);
  if (!gl_FrontFacing) n = -n;
  float ndl = dot(n, normalize(vec3(0.42, 0.84, 0.34)));
  float tooth = h21(floor(gl_FragCoord.xy * 0.55));
  vec2 vd = gl_FragCoord.xy / max(uRes, vec2(1.0)) - 0.5;
  float vig = 1.0 - uVig * dot(vd, vd) * 0.68;
  float shade = (0.835 + 0.145 * (ndl * 0.5 + 0.5)) * vig + (tooth - 0.5) * 0.022;
  vec3 col = uPaper * shade;
  if (vTint > 0.005) {
    col = mix(col, col * mix(vec3(1.0), uWashA * 0.88 + vec3(0.12), 0.34), clamp(vTint, 0.0, 1.0));
  }
  if (uSunMix > 0.005) {
    float sun = max(ndl, 0.0);
    vec3 archCol = mix(uPaper * 0.62 + uWashB * 0.16, uPaper * 1.06 + uWashA * 0.12, sun);
    col = mix(col, archCol * vig, clamp(uSunMix, 0.0, 1.0) * 0.82);
  }
  o = vec4(clamp(col, 0.0, 1.0), uAlpha);
}`;

  const BLIT_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uUvScale;
void main() { o = texture(uTex, v_uv * uUvScale); }`;

  const STROKE_FS = `#version 300 es
precision highp float;
in vec2 vUV;
in float vKind, vAlpha, vSeed, vRev, vWidth;
out vec4 o;
uniform vec3 uInk, uPencil, uAccent, uPaper;
uniform float uShadow;

float h21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}

void main() {
  float d = abs(vUV.y);
  // Crisp anti-aliased edge with organic paper-tooth feathering
  float grain = h21(floor(gl_FragCoord.xy * 0.65) + vec2(vSeed * 13.7, 0.0));
  float fine = h21(floor(gl_FragCoord.xy * 1.2) + vec2(vSeed * 5.3, 17.1));
  float edge = 1.0 - smoothstep(0.68, 1.08 + 0.14 * (grain - 0.5), d);
  if (edge < 0.01) discard;

  if (uShadow > 0.5) {
    float sAlpha = edge * vAlpha * (0.65 + 0.35 * grain);
    o = vec4(uPencil * 0.85, sAlpha);
    return;
  }

  vec3 col = uInk;
  float alpha = edge * vAlpha;

  if (vKind < 0.5) {
    // India ink: rich archival dark line, slight darker pooling at tips, tiny dry-edge bite
    float pool = 1.0 + 0.22 * exp(-vUV.x * 12.0) + 0.26 * exp(-(1.0 - vUV.x) * 14.0);
    float toothBite = mix(0.86, 1.0, grain * 0.6 + (1.0 - d) * 0.4);
    col = uInk * (0.88 + 0.14 * (1.0 - clamp(pool - 1.0, 0.0, 0.4)));
    alpha *= toothBite * min(1.0, 0.92 * pool);
  } else if (vKind < 1.5) {
    // Graphite pencil construction line: dry granular tooth catching paper peaks
    float tooth = smoothstep(0.18, 0.82, grain * 0.65 + fine * 0.35);
    col = uPencil;
    alpha *= (0.38 + 0.58 * tooth) * (1.0 - 0.25 * d);
  } else if (vKind < 2.5) {
    // Cross-hatching graphite/fine-liner: crisp light toothy strokes
    float tooth = smoothstep(0.12, 0.78, grain * 0.55 + fine * 0.45);
    col = mix(uInk, uPencil, 0.55);
    alpha *= (0.48 + 0.48 * tooth);
  } else if (vKind < 3.5) {
    // Accent draughtsman ink (vermilion / cyan / palette primary)
    float pool = 1.0 + 0.25 * exp(-(1.0 - vUV.x) * 14.0);
    col = uAccent * (0.94 + 0.08 * grain);
    alpha *= min(1.0, 0.94 * pool);
  } else {
    // Soft paper-gouache eraser pass
    col = uPaper;
    alpha *= (0.65 + 0.35 * grain);
  }

  // Wet nib highlight at the active drawing tip while stroke is mid-draw
  if (vRev > 0.03 && vRev < 0.97 && vUV.x > 0.92 && vKind < 3.5) {
    float tip = smoothstep(0.92, 1.0, vUV.x);
    col = mix(col, uAccent * 0.75 + uInk * 0.25, tip * 0.5);
    alpha = min(1.0, alpha + tip * 0.28);
  }

  if (alpha < 0.01) discard;
  o = vec4(col, alpha);
}`;

  // ---------------------------------------------------------------- math helpers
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
  function rotY(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]];
  }
  function rotX(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0], c * p[1] - s * p[2], s * p[1] + c * p[2]];
  }
  function rotZ(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2]];
  }

  // ---------------------------------------------------------------- ribbon mesh (10 segments)
  function makeRibbonMesh(segs) {
    const o = [];
    for (let i = 0; i < segs; i++) {
      const u0 = i / segs, u1 = (i + 1) / segs;
      o.push(u0, -1, u1, -1, u1, 1, u0, -1, u1, 1, u0, 1);
    }
    return new Float32Array(o);
  }

  const MAX_STROKES = 1800;
  const MAX_FACES = 1400;
  const MAX_NIB_STROKES = 180;
  const SPREADS = ['stairs', 'cube', 'corridor', 'mobius', 'origami', 'elevation'];
  const MORPHS = ['liftTurn', 'origamiFold', 'redraw', 'ribbonStream', 'slideJoin', 'vortexBloom'];

  // Stroke builder buffer: fixed flat struct arrays (zero GC churn per frame!)
  function makePool(cap) {
    return {
      cap, n: 0, totalLen: 0,
      x0: new Float32Array(cap), y0: new Float32Array(cap), z0: new Float32Array(cap),
      x1: new Float32Array(cap), y1: new Float32Array(cap), z1: new Float32Array(cap),
      w: new Float32Array(cap), rev: new Float32Array(cap),
      a: new Float32Array(cap), kind: new Float32Array(cap),
      seed: new Float32Array(cap), wob: new Float32Array(cap),
      order: new Float32Array(cap), // 0..1 drawing order along spread
      s0: new Float32Array(cap), s1: new Float32Array(cap), // cumulative arc length
    };
  }

  // Solid paper-coloured 3D face triangle buffer (zero GC churn per frame!)
  function makeFacePool(cap) {
    return {
      cap, n: 0,
      v: new Float32Array(cap * 9), // 3 vertices x 3 floats
      tint: new Float32Array(cap),
    };
  }

  // Helper emitting strokes, paper-coloured solid faces, and visible fountain-pen nibs
  function makePen(pool, fpool, npool) {
    let curOrder = 0, curSeed = 1, nibSeed = 1000;
    function reset() {
      pool.n = 0; pool.totalLen = 0; curOrder = 0; curSeed = 1;
      if (fpool) fpool.n = 0;
      if (npool) { npool.n = 0; npool.totalLen = 0; nibSeed = 1000; }
    }
    function lineTo(dst, x0, y0, z0, x1, y1, z1, w, kind, a, rev, wob, ord, seedVal) {
      const i = dst.n;
      if (i >= dst.cap) return;
      dst.n = i + 1;
      dst.x0[i] = x0; dst.y0[i] = y0; dst.z0[i] = z0;
      dst.x1[i] = x1; dst.y1[i] = y1; dst.z1[i] = z1;
      dst.w[i] = w; dst.rev[i] = clamp(rev);
      dst.a[i] = clamp(a); dst.kind[i] = kind;
      dst.seed[i] = seedVal;
      dst.wob[i] = wob;
      dst.order[i] = ord;
      const segLen = Math.max(0.02, Math.hypot(x1 - x0, y1 - y0, z1 - z0));
      dst.s0[i] = dst.totalLen;
      dst.totalLen += segLen;
      dst.s1[i] = dst.totalLen;
    }
    function line(x0, y0, z0, x1, y1, z1, w = 2.2, kind = 0, a = 1, rev = 1, wob = 1, ord = -1) {
      lineTo(pool, x0, y0, z0, x1, y1, z1, w, kind, a, rev, wob, ord >= 0 ? ord : (curOrder += 0.0022), curSeed++ * 0.731);
    }
    function poly(pts, closed, w = 2.2, kind = 0, a = 1, rev = 1, wob = 1, ordBase = -1) {
      const m = closed ? pts.length : pts.length - 1;
      if (m <= 0 || rev <= 0.002) return;
      let total = 0;
      for (let i = 0; i < m; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        total += Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      }
      const target = rev * Math.max(total, 1e-4);
      let acc = 0;
      for (let i = 0; i < m; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        const segLen = Math.max(1e-4, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
        const segRev = rev >= 0.999 ? 1 : clamp((target - acc) / segLen);
        acc += segLen;
        if (segRev <= 0.002) break;
        line(p[0], p[1], p[2], q[0], q[1], q[2], w, kind, a, segRev, wob, ordBase >= 0 ? ordBase + (i / Math.max(1, m)) * 0.15 : -1);
      }
    }
    function boxWire(cx, cy, cz, sx, sy, sz, w = 2.1, kind = 0, a = 1, rev = 1, rotAng = 0, ord = -1) {
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const c = Math.cos(rotAng), s = Math.sin(rotAng);
      const pt = (dx, dy, dz) => [cx + dx * c + dz * s, cy + dy, cz - dx * s + dz * c];
      const v = [
        pt(-hx, -hy, -hz), pt(hx, -hy, -hz), pt(hx, -hy, hz), pt(-hx, -hy, hz),
        pt(-hx, hy, -hz), pt(hx, hy, -hz), pt(hx, hy, hz), pt(-hx, hy, hz),
      ];
      const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
      for (let i = 0; i < 12; i++) {
        const segRev = clamp(rev * 12 - i);
        if (segRev <= 0.002) continue;
        const p = v[edges[i][0]], q = v[edges[i][1]];
        line(p[0], p[1], p[2], q[0], q[1], q[2], w, kind, a, segRev, 1.0, ord >= 0 ? ord + i * 0.006 : -1);
      }
    }
    // Parallel diagonal cross-hatching on a 3D quad (p00, p10, p11, p01)
    function hatchQuad(p00, p10, p11, p01, count, w = 1.15, a = 0.55, rev = 1, ord = -1) {
      if (count <= 0 || rev <= 0.01) return;
      for (let i = 0; i < count; i++) {
        const f = (i + 0.5) / count;
        const sr = clamp(rev * count - i);
        if (sr <= 0.01) continue;
        const u0 = Math.max(0, f * 1.4 - 0.4), v0 = Math.min(1, f * 1.4);
        const u1 = Math.min(1, f * 1.4), v1 = Math.max(0, f * 1.4 - 0.4);
        const bilerp = (u, v, k) => lerp(lerp(p00[k], p10[k], u), lerp(p01[k], p11[k], u), v);
        line(
          bilerp(u0, v0, 0), bilerp(u0, v0, 1), bilerp(u0, v0, 2),
          bilerp(u1, v1, 0), bilerp(u1, v1, 1), bilerp(u1, v1, 2),
          w, 2, a, sr, 0.85, ord >= 0 ? ord + (i / count) * 0.08 : -1
        );
      }
    }
    function circleXZ(cx, cy, cz, r, segs, w = 1.4, kind = 1, a = 0.6, rev = 1, startA = 0, ord = -1) {
      for (let i = 0; i < segs; i++) {
        const sr = clamp(rev * segs - i);
        if (sr <= 0.01) continue;
        const a0 = startA + (i / segs) * TAU, a1 = startA + ((i + 1) / segs) * TAU;
        line(cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r, w, kind, a, sr, 0.9, ord);
      }
    }
    // Solid paper-coloured triangle & quad emitters
    function tri(a, b, c, tint = 0) {
      if (!fpool || fpool.n >= fpool.cap) return;
      const o = fpool.n * 9;
      fpool.v[o] = a[0]; fpool.v[o + 1] = a[1]; fpool.v[o + 2] = a[2];
      fpool.v[o + 3] = b[0]; fpool.v[o + 4] = b[1]; fpool.v[o + 5] = b[2];
      fpool.v[o + 6] = c[0]; fpool.v[o + 7] = c[1]; fpool.v[o + 8] = c[2];
      fpool.tint[fpool.n] = tint;
      fpool.n++;
    }
    function quad(a, b, c, d, tint = 0) {
      tri(a, b, c, tint);
      tri(a, c, d, tint);
    }
    function boxSolid(cx, cy, cz, sx, sy, sz, rotAng = 0, tint = 0) {
      if (!fpool) return;
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const c = Math.cos(rotAng), s = Math.sin(rotAng);
      const pt = (dx, dy, dz) => [cx + dx * c + dz * s, cy + dy, cz - dx * s + dz * c];
      const v = [
        pt(-hx, -hy, -hz), pt(hx, -hy, -hz), pt(hx, -hy, hz), pt(-hx, -hy, hz),
        pt(-hx, hy, -hz), pt(hx, hy, -hz), pt(hx, hy, hz), pt(-hx, hy, hz),
      ];
      quad(v[4], v[7], v[6], v[5], tint); // +Y top
      quad(v[0], v[1], v[2], v[3], tint); // -Y bottom
      quad(v[3], v[2], v[6], v[7], tint); // +Z front
      quad(v[1], v[0], v[4], v[5], tint); // -Z back
      quad(v[2], v[1], v[5], v[6], tint); // +X right
      quad(v[0], v[3], v[7], v[4], tint); // -X left
    }
    // Hollow architectural framed box (solid paper border strips around square window apertures on all 6 faces)
    function boxFrame(cx, cy, cz, sx, sy, sz, rotAng = 0, border = 0.24, tint = 0) {
      if (!fpool) return;
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const c = Math.cos(rotAng), s = Math.sin(rotAng);
      const pt = (dx, dy, dz) => [cx + dx * c + dz * s, cy + dy, cz - dx * s + dz * c];
      const v = [
        pt(-hx, -hy, -hz), pt(hx, -hy, -hz), pt(hx, -hy, hz), pt(-hx, -hy, hz),
        pt(-hx, hy, -hz), pt(hx, hy, -hz), pt(hx, hy, hz), pt(-hx, hy, hz),
      ];
      const faces = [[4,7,6,5],[0,1,2,3],[3,2,6,7],[1,0,4,5],[2,1,5,6],[0,3,7,4]];
      const f = clamp(border, 0.08, 0.42);
      const bl = (p0, p1, p2, p3, u, vv) => [
        lerp(lerp(p0[0], p1[0], u), lerp(p3[0], p2[0], u), vv),
        lerp(lerp(p0[1], p1[1], u), lerp(p3[1], p2[1], u), vv),
        lerp(lerp(p0[2], p1[2], u), lerp(p3[2], p2[2], u), vv),
      ];
      for (let k = 0; k < 6; k++) {
        const p0 = v[faces[k][0]], p1 = v[faces[k][1]], p2 = v[faces[k][2]], p3 = v[faces[k][3]];
        const q0 = bl(p0, p1, p2, p3, f, f), q1 = bl(p0, p1, p2, p3, 1 - f, f);
        const q2 = bl(p0, p1, p2, p3, 1 - f, 1 - f), q3 = bl(p0, p1, p2, p3, f, 1 - f);
        quad(p0, p1, q1, q0, tint);
        quad(p1, p2, q2, q1, tint);
        quad(p2, p3, q3, q2, tint);
        quad(p3, p0, q0, q3, tint);
      }
    }
    // Signature calligraphic fountain-pen nib (or eraser tip) hovering right at the active drawing point
    function nib(x, y, z, dx = 1, dy = 0, dz = 0, opts = {}) {
      const dst = npool || pool;
      const sz = (opts.size || 1.0) * 1.08;
      const eraser = !!opts.eraser;
      const kick = opts.kick || 0;
      const dl = Math.hypot(dx, dy, dz) || 1;
      const tx = dx / dl, ty = dy / dl, tz = dz / dl;
      // 45-deg draughtsman lean so the nib reads unmistakably from both top-down 2D and lifted 3D camera angles
      let ax = 0.78 - tx * 0.22, ay = 0.72 - ty * 0.14, az = 0.46 - tz * 0.22;
      const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
      let sx = az, sy = 0, szv = -ax;
      const sl = Math.hypot(sx, sy, szv) || 1; sx /= sl; sy /= sl; szv /= sl;
      const pt = (aD, sD) => [x + ax * aD * sz + sx * sD * sz, y + ay * aD * sz + sy * sD * sz, z + az * aD * sz + szv * sD * sz];
      const nl = (p, q, w, kind, a) => lineTo(dst, p[0], p[1], p[2], q[0], q[1], q[2], w, kind, a, 1, 0.35, 0.98, nibSeed++ * 0.613);
      const tip = [x, y, z];
      if (eraser) {
        // Wood-cased drafting eraser tip + soft gouache wipe strokes
        const shL = pt(0.24, 0.115), shR = pt(0.24, -0.115);
        const colL = pt(0.58, 0.105), colR = pt(0.58, -0.105);
        const topL = pt(1.42, 0.085), topR = pt(1.42, -0.085);
        nl(tip, shL, 2.5, 4, 0.95); nl(tip, shR, 2.5, 4, 0.95);
        nl(shL, shR, 2.6, 4, 0.95);
        nl(tip, shL, 1.5, 1, 0.76); nl(tip, shR, 1.5, 1, 0.76);
        nl(shL, colL, 1.8, 1, 0.78); nl(shR, colR, 1.8, 1, 0.78);
        nl(colL, colR, 2.1, 0, 0.80);
        nl(colL, topL, 1.3, 1, 0.46); nl(colR, topR, 1.3, 1, 0.46);
        return;
      }
      // Pointed lanceolate fountain-pen nib: shoulders, slit, breather hole, collar accent band & tapered barrel
      const shL = pt(0.36, 0.145), shR = pt(0.36, -0.145);
      const colL = pt(0.70, 0.090), colR = pt(0.70, -0.090);
      const gripL = pt(1.30, 0.075), gripR = pt(1.30, -0.075);
      const topP = pt(2.20, 0);
      const hole = pt(0.32, 0);
      const bandL = pt(0.78, 0.094), bandR = pt(0.78, -0.094);
      // Crisp nib point & shoulders
      nl(tip, shL, 2.6 + kick * 0.5, 0, 0.98);
      nl(tip, shR, 2.6 + kick * 0.5, 0, 0.98);
      nl(shL, colL, 2.2, 0, 0.95);
      nl(shR, colR, 2.2, 0, 0.95);
      nl(colL, colR, 2.3, 0, 0.94);
      // Wet ink slit & accent collar band
      nl(tip, hole, 2.2 + kick * 0.6, 3, 0.98);
      nl(bandL, bandR, 2.6, 3, 0.96);
      // Slender tapered barrel fading gently into the page
      nl(colL, gripL, 1.65, 0, 0.74);
      nl(colR, gripR, 1.65, 0, 0.74);
      nl(gripL, topP, 1.15, 1, 0.42);
      nl(gripR, topP, 1.15, 1, 0.42);
      // Tiny wet ink bead at exact contact tip (clean diamond glint, never a chunky +)
      const rB = (0.045 + 0.025 * kick) * sz;
      const b0 = pt(rB * 1.4, 0), b1 = pt(0, rB), b2 = pt(-rB * 0.8, 0), b3 = pt(0, -rB);
      nl(b0, b1, 2.0, 3, 0.92); nl(b1, b2, 2.0, 3, 0.92);
      nl(b2, b3, 2.0, 3, 0.92); nl(b3, b0, 2.0, 3, 0.92);
      // Optional parabolic hop trail arc behind the nib when hopping on the beat
      if (opts.from) {
        const fx = opts.from[0], fy = opts.from[1], fz = opts.from[2];
        const hopH = opts.hopH || 0.35;
        let px = fx, py = fy, pz = fz;
        for (let s = 1; s <= 4; s++) {
          const u = s / 4;
          const nx = lerp(fx, x, u), nz = lerp(fz, z, u);
          const ny = lerp(fy, y, u) + Math.sin(PI * u) * hopH * 0.55;
          nl([px, py, pz], [nx, ny, nz], 1.4, 3, 0.32 + 0.50 * u);
          px = nx; py = ny; pz = nz;
        }
      }
    }
    return { reset, line, poly, boxWire, hatchQuad, circleXZ, tri, quad, boxSolid, boxFrame, nib };
  }

  // ---------------------------------------------------------------- registration
  DotViz._paradoxActs = DotViz._paradoxActs || {};
  DotViz._paradoxActs.act3 = {
    create(ctx) {
      const G = ctx.gl, gl = G.gl;
      const rand = createRng(Math.floor(ctx.rand() * 4294967295));

      function uniformsOf(p) {
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
          const info = gl.getActiveUniform(p, i);
          u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
        }
        return u;
      }
      const prog = (vs, fs) => { const p = G.createProgram(vs, fs); return { p, u: uniformsOf(p) }; };
      const paperP = prog(G.FULLSCREEN_VERT, PAPER_FS);
      const strokeP = prog(STROKE_VS, STROKE_FS);
      const faceP = prog(FACE_VS, FACE_FS);
      const blitP = prog(G.FULLSCREEN_VERT, BLIT_FS);

      const SEGS = 6;
      const ribVerts = makeRibbonMesh(SEGS);
      const ribVbo = G.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ribVbo);
      gl.bufferData(gl.ARRAY_BUFFER, ribVerts, gl.STATIC_DRAW);

      const instData = new Float32Array(MAX_STROKES * 12);
      const instBuf = G.createBuffer();
      const strokeVao = G.createVertexArray();
      gl.bindVertexArray(strokeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, ribVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      gl.bufferData(gl.ARRAY_BUFFER, instData.byteLength, gl.DYNAMIC_DRAW);
      for (let k = 0; k < 3; k++) {
        gl.enableVertexAttribArray(1 + k);
        gl.vertexAttribPointer(1 + k, 4, gl.FLOAT, false, 48, k * 16);
        gl.vertexAttribDivisor(1 + k, 1);
      }
      gl.bindVertexArray(null);

      // Dedicated foreground nib & ink-splatter buffer (avoids overwriting instBuf mid-frame)
      const nibInstData = new Float32Array(MAX_NIB_STROKES * 12);
      const nibBuf = G.createBuffer();
      const nibVao = G.createVertexArray();
      gl.bindVertexArray(nibVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, ribVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, nibBuf);
      gl.bufferData(gl.ARRAY_BUFFER, nibInstData.byteLength, gl.DYNAMIC_DRAW);
      for (let k = 0; k < 3; k++) {
        gl.enableVertexAttribArray(1 + k);
        gl.vertexAttribPointer(1 + k, 4, gl.FLOAT, false, 48, k * 16);
        gl.vertexAttribDivisor(1 + k, 1);
      }
      gl.bindVertexArray(null);

      // Solid paper-coloured face mesh buffer (pos3 + norm3 + tint1 = 7 floats per vertex)
      const faceVerts = new Float32Array(MAX_FACES * 3 * 7);
      const faceVbo = G.createBuffer();
      const faceVao = G.createVertexArray();
      gl.bindVertexArray(faceVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, faceVbo);
      gl.bufferData(gl.ARRAY_BUFFER, faceVerts.byteLength, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
      gl.bindVertexArray(null);

      // ---- depth-buffered offscreen scene target (RGBA8 texture + DEPTH24 renderbuffer)
      const sceneFbo = G.createFramebuffer();
      const sceneTex = G.createTexture();
      const sceneDepth = G.createRenderbuffer();
      const BUDGET = { full: 3.6e6, home: 1.4e6, mini: 0.4e6, tile: 0.25e6 };
      let W = 2, H = 2, rw = 2, rh = 2, lastQ = '', dyn = 1, dynAt = 0;
      const stats = { rw: 2, rh: 2 };
      function sizeTargets() {
        const q = ctx.quality;
        const sc = Math.min(1, Math.sqrt((BUDGET[q] || BUDGET.full) / Math.max(1, W * H))) * dyn;
        rw = Math.max(2, Math.round(W * sc));
        rh = Math.max(2, Math.round(H * sc));
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, rw, rh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindRenderbuffer(gl.RENDERBUFFER, sceneDepth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, rw, rh);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, sceneDepth);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        stats.rw = rw; stats.rh = rh;
        lastQ = q;
      }

      // ---- palette mapping (archival cotton paper + deep India ink + watercolour washes)
      const col = {
        id: '', paper: [0.91, 0.88, 0.82], ink: [0.10, 0.09, 0.08],
        pencil: [0.38, 0.36, 0.34], washA: [0.88, 0.42, 0.24], washB: [0.35, 0.48, 0.68], washC: [0.62, 0.32, 0.56],
      };
      const rgb01 = (rgb) => [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
      function syncPalette() {
        const p = ctx.palette;
        if (p.id === col.id) return;
        col.id = p.id;
        const c0 = rgb01(p.rgb[0]), c1 = rgb01(p.rgb[1]), c2 = rgb01(p.rgb[2]), c3 = rgb01(p.rgb[3]), bg = rgb01(p.bgRgb);
        // Archival warm paper softened from palette light slot (comfortable brightness, never harsh white)
        const warmPaper = p.id === 'ice' ? [0.89, 0.91, 0.93] : p.id === 'mono' ? [0.89, 0.88, 0.86] : [0.92, 0.89, 0.83];
        for (let i = 0; i < 3; i++) {
          col.paper[i] = clamp(lerp(warmPaper[i], c2[i], 0.22), 0.78, 0.93);
          // Deep India ink tinted lightly by palette dark background (always high contrast!)
          col.ink[i] = clamp(bg[i] * 0.45 + 0.045, 0.04, 0.14);
          col.pencil[i] = clamp(lerp(col.ink[i], col.paper[i], 0.36), 0.22, 0.48);
          col.washA[i] = clamp(c0[i] * 0.92 + 0.05, 0.05, 0.98);
          col.washB[i] = clamp(c1[i] * 0.88 + 0.06, 0.05, 0.96);
          col.washC[i] = clamp(c3[i] * 0.85 + 0.06, 0.05, 0.96);
        }
      }

      // ---- pools & pens (strokes, solid paper faces, foreground nibs)
      const poolA = makePool(MAX_STROKES);
      const poolB = makePool(MAX_STROKES);
      const faceA = makeFacePool(MAX_FACES);
      const faceB = makeFacePool(MAX_FACES);
      const nibPoolA = makePool(MAX_NIB_STROKES);
      const nibPoolB = makePool(MAX_NIB_STROKES);
      const nibPoolLive = makePool(MAX_NIB_STROKES);
      const penA = makePen(poolA, faceA, nibPoolA);
      const penB = makePen(poolB, faceB, nibPoolB);
      const penLive = makePen(nibPoolLive, null, nibPoolLive);

      // ---- watercolour wash blobs (14 slots) + kick ink-splatter flicks (6 bursts)
      const blobPos = new Float32Array(14 * 4);
      const blobCol = new Float32Array(14 * 4);
      const splashes = [];
      for (let i = 0; i < 8; i++) splashes.push({ x: 0, y: 0, r: 0, targetR: 0, alpha: 0, slot: i % 3, seed: 10 + i * 7.3 });
      let splashIdx = 0;

      function triggerSplash(x, y, strength, slot) {
        const s = splashes[splashIdx++ % splashes.length];
        s.x = x; s.y = y;
        s.r = 0.05;
        s.targetR = 0.24 + strength * 0.38;
        s.alpha = 0.36 + strength * 0.38;
        s.slot = slot % 3;
        s.seed += 3.17;
      }

      const splatters = [];
      for (let i = 0; i < 6; i++) splatters.push({ x: 0, y: 0, z: 0, age: 9, life: 0.42, seed: 3 + i * 11.7, strength: 0, count: 10 });
      let splatterIdx = 0;
      function triggerSplatter(x, y, z, strength, count = 10) {
        const sp = splatters[splatterIdx++ % splatters.length];
        sp.x = x; sp.y = y; sp.z = z;
        sp.age = 0;
        sp.life = 0.34 + strength * 0.18;
        sp.strength = strength;
        sp.count = count;
        sp.seed += 5.31;
      }

      // ---------------------------------------------------------------- 6 impossible spreads
      // Each spread: init(r), build(pen, e, P), cam(e, P, c), washes(e, P, outBlobs)
      const SP = {
        stairs: {
          init(r) {
            // Closed 4x4 Escher courtyard staircase (12 continuous perimeter steps around a central well)
            const path = [];
            let x = -1.5, z = -1.5;
            for (const [ux, uz, len] of [[1, 0, 3], [0, 1, 3], [-1, 0, 3], [0, -1, 3]]) {
              for (let i = 0; i < len; i++) { path.push([x, z, ux, uz]); x += ux; z += uz; }
            }
            const doodles = [];
            for (let i = 0; i < 6; i++) doodles.push([(r() - 0.5) * 9.2, (r() - 0.5) * 6.2, 0.36 + r() * 0.34, r()]);
            return { n: path.length, path, rise: 0.24, doodles };
          },
          build(pen, e, P) {
            const n = P.n;
            const drawAll = clamp(0.45 + e.lb * 0.12 + e.bld * 0.35, 0, 1);
            const sparse = 1 - e.brk * 0.68;
            const en = e.en;
            // Architectural pencil construction axes, courtyard diagonals & compass rings
            const gRev = clamp(e.lb * 0.45 + 0.5);
            pen.line(-5.4, 0, 0, 5.4, 0, 0, 1.0, 1, 0.42 * sparse, gRev, 1.0, 0.01);
            pen.line(0, 0, -5.4, 0, 0, 5.4, 1.0, 1, 0.42 * sparse, gRev, 1.0, 0.02);
            pen.circleXZ(0, 0, 0, 3.65 + 0.24 * e.bass * e.K * en, 36, 1.1, 1, 0.42 * sparse, gRev, e.lt * 0.08 * en, 0.04);
            pen.circleXZ(0, 0, 0, 4.25, 32, 0.9, 1, 0.28 * sparse, clamp(e.bld + e.drop + 0.35), -e.lt * 0.06 * en, 0.06);
            // Central courtyard well outline in graphite
            pen.poly([[-0.98, 0, -0.98], [0.98, 0, -0.98], [0.98, 0, 0.98], [-0.98, 0, 0.98]], true, 1.15, 1, 0.5 * sparse, gRev, 0.9, 0.08);

            // Closed Penrose staircase loop: 12 architectural stepped columns rising seamlessly around the courtyard
            const ballF = e.lb * (1 + e.drop * 0.5), bi = Math.floor(ballF) % n, bf = ballF - Math.floor(ballF);
            const hatchN = Math.round((2 + e.bass * 3.5 * e.K * en + e.bld * 3 + e.drop * 4) * sparse);
            const hatchWave = 0.58 + 0.42 * (1 - e.drop * 0.5 + e.drop * 0.5 * ease(e.bp));
            const tops = [];
            for (let i = 0; i < n; i++) {
              const [x, z] = P.path[i];
              const wave = e.bass * (0.14 + 0.28 * e.drop) * e.K * Math.sin((i / n) * TAU * 2 - e.lb * PI);
              // Continuous impossible loop height modulation + energetic drop kick step-lift
              const loopH = 0.72 + ((i % n) / n) * (2.2 + 0.55 * e.drop) + wave + (i === bi ? (0.18 + 0.36 * e.drop) * e.kick * e.K : 0);
              const yTop = loopH * (0.20 + 0.80 * e.lift);
              tops.push(yTop);
              const stepRev = clamp(drawAll * 1.45 - (i / n) * 0.45);
              if (stepRev <= 0.02) continue;
              const isHit = i === bi;
              const inkW = isHit ? 2.8 + e.kick * (0.9 + 0.7 * e.drop) : (2.05 + 0.3 * e.drop);
              const ord = 0.10 + (i / n) * 0.68;
              // Solid paper-coloured block face fill when lifted into 3D
              pen.boxSolid(x, yTop * 0.5, z, 0.95, yTop, 0.95, 0, isHit ? 0.32 + 0.35 * e.kick : 0);
              pen.boxWire(x, yTop * 0.5, z, 0.96, yTop, 0.96, inkW, isHit && e.kick > 0.24 ? 3 : 0, 0.96, stepRev, 0, ord);
              // Crisp architectural tread edge
              pen.line(x - 0.48, yTop, z + 0.48, x + 0.48, yTop, z + 0.48, 2.5, 0, 0.96, stepRev, 0.9, ord + 0.02);
              // Vertical face cross-hatching on both visible front/right risers
              if (hatchN > 0 && yTop > 0.22 && (i % 2 === 0 || e.bld > 0.2 || e.drop > 0.2)) {
                const hRev = stepRev * (i === bi ? clamp(0.45 + bf * 1.2) : hatchWave);
                pen.hatchQuad([x - 0.45, 0.04, z + 0.49], [x + 0.45, 0.04, z + 0.49], [x + 0.45, yTop - 0.04, z + 0.49], [x - 0.45, yTop - 0.04, z + 0.49], hatchN, 1.05 + 0.25 * e.drop, (0.50 + 0.22 * e.drop) * sparse, hRev, ord + 0.04);
                if (e.drop > 0.25 || e.bld > 0.4) {
                  pen.hatchQuad([x + 0.49, 0.04, z + 0.45], [x + 0.49, 0.04, z - 0.45], [x + 0.49, yTop - 0.04, z - 0.45], [x + 0.49, yTop - 0.04, z + 0.45], Math.max(2, hatchN - 1), 1.0, 0.44 * sparse, hRev, ord + 0.05);
                }
              }
            }
            // Impossible redrawn Escher handrail linking step 11 directly back into step 0
            const pLast = P.path[n - 1], pFirst = P.path[0];
            pen.line(pLast[0], tops[n - 1] + 0.14, pLast[1], pFirst[0], tops[0] + 0.14, pFirst[1], 2.2, 3, 0.92, 1, 0.9, 0.80);

            // Signature fountain-pen nib visibly hopping endlessly up the closed staircase on every beat
            const p0 = P.path[bi], p1 = P.path[(bi + 1) % n];
            const f = ease(bf);
            const y0 = tops[bi], y1 = tops[(bi + 1) % n];
            const hopH = (0.55 + 0.55 * e.drop + 0.45 * e.kick);
            const bx = lerp(p0[0], p1[0], f);
            const bz = lerp(p0[1], p1[1], f);
            const by = lerp(y0, y1, f) + 0.06 + Math.sin(PI * bf) * hopH;
            pen.nib(bx, by, bz, p1[0] - p0[0], y1 - y0, p1[1] - p0[1], {
              size: 1.05 + 0.2 * e.drop, kick: e.kick,
              from: [p0[0], y0 + 0.04, p0[1]], hopH,
            });
            // Secondary fountain-pen nib actively cross-hatching the opposite riser during build & drop
            if (e.drop > 0.18 || e.bld > 0.3) {
              const hi = (bi + 6) % n;
              const hp = P.path[hi], hy = tops[hi];
              const hf = (e.lb * 2) % 1;
              const hx = hp[0] + lerp(-0.42, 0.42, hf);
              const hpy = lerp(0.12, Math.max(0.25, hy - 0.08), (hf * 2) % 1);
              pen.nib(hx, hpy, hp[1] + 0.50, 0.8, 0.6, 0, { size: 0.82, kick: e.hat });
            }

            // Marginal doodles & drafting ticks that flick alive on hi-hats
            for (let i = 0; i < P.doodles.length; i++) {
              const [dx, dz, ds, fr] = P.doodles[i];
              if (Math.hypot(dx, dz) < 3.4) continue;
              const ang = e.lt * (0.32 + 0.65 * e.drop) * (fr > 0.5 ? 1 : -1) + e.snares * PI * 0.5 * ease(e.snPh);
              const rev = clamp(0.45 + e.hat * 0.9 + e.bld * 0.55 + e.drop * 0.4);
              const s = ds * (0.85 + 0.34 * e.hat);
              const c = Math.cos(ang) * s, sn = Math.sin(ang) * s;
              const y = (0.35 + fr * 1.4) * e.lift;
              pen.line(dx - c, y, dz - sn, dx + c, y, dz + sn, 1.35 + 0.4 * e.drop, i % 3 === 0 ? 3 : 1, 0.72 * sparse, rev, 1.2, 0.9);
              pen.line(dx - sn, y, dz + c, dx + sn, y, dz - c, 1.35, 1, 0.55 * sparse, rev, 1.2, 0.91);
            }
          },
          cam(e, P, c) {
            const en = e.en;
            c.yaw = PI / 4 + Math.sin(e.lt * (0.16 + 0.24 * en)) * (0.12 + 0.24 * en) + e.lift * 0.24;
            c.elev = lerp(1.24, ISO + 0.06, e.lift) + Math.cos(e.lt * 0.45) * 0.08 * e.drop;
            c.size = 5.2 - (0.18 + 0.46 * e.drop) * e.kick * e.K;
            c.persp = lerp(0.06, 0.24, e.lift);
          },
          washes(e, P, out) {
            out.push([0.0, 0.02, 0.52 + 0.20 * e.bass * e.K * e.en, 0.42 + 0.22 * e.drop, 0]);
            out.push([-0.38, -0.18, 0.36 + 0.10 * e.mid * e.en, 0.28 + 0.10 * e.drop, 1]);
            out.push([0.42, 0.22, 0.32 + 0.12 * e.hat, 0.24 + 0.10 * e.drop, 2]);
          },
        },

        cube: {
          init(r) {
            const ticks = [];
            for (let i = 0; i < 16; i++) ticks.push([i / 16 * TAU, 3.6 + r() * 0.9, r()]);
            return { dir: r() < 0.5 ? 1 : -1, ticks };
          },
          build(pen, e, P) {
            const sparse = 1 - e.brk * 0.68;
            const en = e.en;
            const bar = Math.floor(e.lb / 4), f = (e.lb / 4) % 1;
            const invP = ease5(clamp((f - 0.38) / 0.55));
            const par = bar & 1;
            const spin = e.lt * (0.12 + 0.28 * en) * P.dir + e.snares * PI * (0.18 + 0.16 * e.drop) * ease(e.snPh);

            // Draughtsman's compass circles, tangent lines & angle ticks around the impossible cube
            pen.circleXZ(0, 0, 0, 3.55, 32, 1.1, 1, 0.46 * sparse, 1, spin * 0.3, 0.02);
            pen.circleXZ(0, 0, 0, 4.25 + 0.18 * e.bass * en, 28, 0.95, 1, 0.3 * sparse, clamp(0.5 + e.bld * 0.5 + e.drop * 0.5), -spin * 0.2, 0.04);
            for (let i = 0; i < P.ticks.length; i++) {
              const [a, rad, fr] = P.ticks[i];
              const aa = a + spin * 0.2;
              const l = 0.28 + (0.20 + 0.30 * e.drop) * e.hat * fr;
              pen.line(Math.cos(aa) * rad, 0, Math.sin(aa) * rad, Math.cos(aa) * (rad + l), 0, Math.sin(aa) * (rad + l), 1.15, i % 4 === 0 ? 3 : 1, 0.6 * sparse, 1, 0.8, 0.06);
            }

            // Two nested cubes whose corners smoothly invert inside-out every bar, linked by redrawn diagonal struts!
            const sOuter = lerp(par ? 1.52 : 2.92, par ? 2.92 : 1.52, invP) * (1 + (0.05 + 0.10 * e.drop) * e.kick * e.K);
            const sInner = lerp(par ? 2.92 : 1.52, par ? 1.52 : 2.92, invP) * (1 + (0.04 + 0.09 * e.drop) * e.bass * e.K);
            const cy = 1.68 * e.lift;
            const yScale = 0.20 + 0.80 * e.lift;

            // Solid paper faces: smaller core cube is 100% solid paper; larger outer cube is a solid paper-beamed architectural frame!
            const outerIsBigger = sOuter >= sInner;
            if (outerIsBigger) {
              pen.boxFrame(0, cy, 0, sOuter * 0.99, sOuter * yScale * 0.99, sOuter * 0.99, spin, 0.20, 0.04);
              pen.boxSolid(0, cy, 0, sInner * 0.99, sInner * yScale * 0.99, sInner * 0.99, -spin * 0.65, 0.22 + 0.22 * e.kick);
            } else {
              pen.boxFrame(0, cy, 0, sInner * 0.99, sInner * yScale * 0.99, sInner * 0.99, -spin * 0.65, 0.20, 0.04);
              pen.boxSolid(0, cy, 0, sOuter * 0.99, sOuter * yScale * 0.99, sOuter * 0.99, spin, 0.22 + 0.22 * e.kick);
            }

            // Outer & inner wireframe cubes
            pen.boxWire(0, cy, 0, sOuter, sOuter * yScale, sOuter, 2.55 + (0.5 + 0.7 * e.drop) * e.kick, 0, 0.96, 1, spin, 0.18);
            pen.boxWire(0, cy, 0, sInner, sInner * yScale, sInner, 2.1 + 0.35 * e.drop, 0, 0.90, 1, -spin * 0.65, 0.38);

            // Redrawn corner-to-corner impossible connection struts (accent ink glows during inversion!)
            const hO = sOuter * 0.5, hI = sInner * 0.5;
            const cO = Math.cos(spin), sO = Math.sin(spin), cI = Math.cos(-spin * 0.65), sI = Math.sin(-spin * 0.65);
            const corners = [[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1],[-1,1,-1],[1,1,-1],[1,1,1],[-1,1,1]];
            const accentJoint = Math.sin(PI * invP) > 0.25 || e.kick > 0.30;
            const outerPts = [];
            for (let i = 0; i < 8; i++) {
              const [cx0, cy0, cz0] = corners[i];
              const ox = (cx0 * hO) * cO + (cz0 * hO) * sO, oy = cy + cy0 * hO * yScale, oz = -(cx0 * hO) * sO + (cz0 * hO) * cO;
              const ix = (cx0 * hI) * cI + (cz0 * hI) * sI, iy = cy + cy0 * hI * yScale, iz = -(cx0 * hI) * sI + (cz0 * hI) * cI;
              outerPts.push([ox, oy, oz]);
              pen.line(ox, oy, oz, ix, iy, iz, accentJoint ? 2.3 + 0.5 * e.drop : 1.55, i % 2 === 0 ? 3 : 0, 0.90, 1, 1.0, 0.58 + i * 0.02);
              pen.line(ox - 0.22, oy, oz, ox + 0.22, oy, oz, 1.2, 1, 0.55 * sparse, 1, 0.9, 0.72);
            }

            // Cross-hatching on solid core faces that thickens & sweeps briskly on drop/build
            const hatchN = Math.round((3 + e.bass * 6 * e.K * en + e.bld * 4 + e.drop * 5) * sparse);
            const hCore = outerIsBigger ? hI : hO;
            const cC = outerIsBigger ? cI : cO, sC = outerIsBigger ? sI : sO;
            const ptC = (dx, dy, dz) => [dx * hCore * cC + dz * hCore * sC, cy + dy * hCore * yScale, -dx * hCore * sC + dz * hCore * cC];
            const hRev = clamp(0.65 + 0.35 * ease(e.bp));
            pen.hatchQuad(ptC(-1, -1, 1), ptC(1, -1, 1), ptC(1, 1, 1), ptC(-1, 1, 1), hatchN, 1.1 + 0.25 * e.drop, (0.55 + 0.22 * e.drop) * sparse, hRev, 0.76);
            pen.hatchQuad(ptC(1, -1, 1), ptC(1, -1, -1), ptC(1, 1, -1), ptC(1, 1, 1), Math.max(2, hatchN - 2), 1.05 + 0.2 * e.drop, (0.45 + 0.18 * e.drop) * sparse, hRev, 0.84);

            // Fountain-pen nib hopping around the cube's corners on every beat, redrawing edges as it goes!
            const hopRing = [4, 5, 6, 7, 3, 2, 1, 0];
            const cf = e.lb * (1 + e.drop * 0.5), ci = Math.floor(cf) % 8, bf = cf - Math.floor(cf);
            const pa = outerPts[hopRing[ci]], pb = outerPts[hopRing[(ci + 1) % 8]];
            const ef = ease(bf), hopH = 0.48 + 0.45 * e.drop + 0.35 * e.kick;
            const nx = lerp(pa[0], pb[0], ef), nz = lerp(pa[2], pb[2], ef);
            const ny = lerp(pa[1], pb[1], ef) + Math.sin(PI * bf) * hopH;
            pen.nib(nx, ny, nz, pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2], {
              size: 1.05 + 0.18 * e.drop, kick: e.kick, from: pa, hopH,
            });
            // Secondary nib actively hatching the core face on build/drop
            if (e.drop > 0.18 || e.bld > 0.28) {
              const hf = (e.lb * 2) % 1;
              const pA = ptC(-0.9, -0.9 + hf * 1.8, 1.02), pB = ptC(-0.9 + hf * 1.8, -0.9, 1.02);
              const u = (e.lb * 4) % 1;
              pen.nib(lerp(pA[0], pB[0], u), lerp(pA[1], pB[1], u), lerp(pA[2], pB[2], u), pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2], { size: 0.82, kick: e.hat });
            }
          },
          cam(e, P, c) {
            const en = e.en;
            c.yaw = PI / 4 + Math.sin(e.lt * (0.15 + 0.26 * en)) * (0.16 + 0.28 * en);
            c.elev = lerp(1.30, ISO + 0.04, e.lift) + Math.sin(e.lt * 0.42) * 0.09 * e.drop;
            c.size = 5.2 - (0.15 + 0.45 * e.drop) * e.kick * e.K;
            c.persp = lerp(0.05, 0.28, e.lift);
          },
          washes(e, P, out) {
            out.push([0.08, 0.04, 0.46 + 0.18 * e.bass * e.K * e.en, 0.40 + 0.22 * e.drop, 1]);
            out.push([-0.32, 0.24, 0.34 + 0.10 * e.kick, 0.30 + 0.12 * e.drop, 0]);
            out.push([0.36, -0.26, 0.30, 0.24 + 0.08 * e.drop, 2]);
          },
        },

        corridor: {
          init(r) { return { bays: 11, dir: r() < 0.5 ? 1 : -1 }; },
          build(pen, e, P) {
            const sparse = 1 - e.brk * 0.65;
            const en = e.en;
            const travel = (e.lb * (0.30 + 0.26 * e.drop)) % 1;
            const lift = e.lift;
            // Perspective vanishing guides drawn in pencil radiating from the vanishing core
            const vx = 0, vy = 1.6 * lift, vz = -12;
            for (let k = 0; k < 8; k++) {
              const a = (k / 8) * TAU + PI / 8;
              const rx = Math.cos(a) * 5.2, ry = (1.6 + Math.sin(a) * 3.4) * (0.2 + 0.8 * lift);
              pen.line(vx, vy, vz, rx, ry, 4.5, 1.05, 1, 0.46 * sparse, 1, 0.9, 0.03 + k * 0.01);
            }
            // Receding hand-sketched Gothic/Brutalist arches that glide smoothly past the viewer
            let frontArch = null;
            for (let i = 0; i < P.bays; i++) {
              const f = i - travel;
              if (f < -0.1) continue;
              const z = 3.6 - f * 1.45;
              const depthFade = clamp((P.bays - 1 - f) / 2.5) * clamp((f + 0.1) / 0.45);
              const w = 2.65 + 0.24 * Math.sin(f * 0.9 - e.lb * 0.5) * e.bass * e.K * en;
              const h = (2.9 + 0.32 * e.bass * e.K * en) * (0.22 + 0.78 * lift);
              const isAccent = (Math.floor(e.lb * (0.30 + 0.26 * e.drop)) + i) % 4 === 0;
              const strokeW = (isAccent ? 2.5 + (0.6 + 0.7 * e.drop) * e.kick : 1.95 + 0.3 * e.drop) * (0.65 + 0.35 * clamp(1 - f / P.bays));
              const kind = isAccent ? 3 : 0;
              const ord = 0.12 + (i / P.bays) * 0.68;

              const pts = [
                [-w, 0, z], [-w, h * 0.62, z], [-w * 0.76, h * 0.92, z],
                [0, h * 1.08, z],
                [w * 0.76, h * 0.92, z], [w, h * 0.62, z], [w, 0, z],
              ];
              if (!frontArch && f > 0.35) frontArch = { pts, w, h, z };
              pen.poly(pts, false, strokeW, kind, 0.92 * depthFade, 1, 1.05, ord);
              pen.line(-w, 0, z, w, 0, z, 1.25, 1, 0.5 * depthFade * sparse, 1, 0.9, ord + 0.02);

              // Solid paper-coloured corridor side walls + diagonal wall cross-hatching between consecutive bays
              if (i < P.bays - 1) {
                const z2 = z - 1.45;
                if (depthFade > 0.35) {
                  pen.quad([-w - 0.04, 0, z], [-w - 0.04, 0, z2], [-w - 0.04, h * 0.62, z2], [-w - 0.04, h * 0.62, z], isAccent ? 0.14 : 0);
                  pen.quad([w + 0.04, 0, z2], [w + 0.04, 0, z], [w + 0.04, h * 0.62, z], [w + 0.04, h * 0.62, z2], isAccent ? 0.14 : 0);
                }
                if (sparse > 0.35 && (i % 2 === 0 || e.bld > 0.25 || e.drop > 0.2)) {
                  const hn = Math.round((2 + e.bass * 3.5 * e.K * en + e.bld * 2 + e.drop * 3) * sparse);
                  pen.hatchQuad([-w, 0.1, z], [-w, 0.1, z2], [-w, h * 0.6, z2], [-w, h * 0.6, z], hn, 0.95 + 0.25 * e.drop, (0.44 + 0.2 * e.drop) * depthFade, 1, ord + 0.04);
                  pen.hatchQuad([w, 0.1, z], [w, 0.1, z2], [w, h * 0.6, z2], [w, h * 0.6, z], hn, 0.95 + 0.25 * e.drop, (0.44 + 0.2 * e.drop) * depthFade, 1, ord + 0.05);
                }
              }
            }
            // Vanishing-point ink compass eye pulsing on kicks
            const er = 0.55 + (0.18 + 0.30 * e.drop) * e.kick * e.K + 0.18 * e.bass;
            pen.circleXZ(vx, vy, vz + 0.6, er, 14, 2.2, 3, 0.95, 1, e.lt * 0.8, 0.9);

            // Active nib(s) tracing along the foreground Gothic arch crown & hopping on beats!
            if (frontArch) {
              const pts = frontArch.pts;
              const bf = (e.lb * (1 + e.drop * 0.5)) % 1;
              const seg = Math.min(pts.length - 2, Math.floor(bf * (pts.length - 1)));
              const sf = bf * (pts.length - 1) - seg;
              const pA = pts[seg], pB = pts[seg + 1];
              const hop = Math.sin(PI * ((e.lb * 2) % 1)) * (0.28 + 0.32 * e.drop);
              pen.nib(lerp(pA[0], pB[0], sf), lerp(pA[1], pB[1], sf) + hop, frontArch.z, pB[0] - pA[0], pB[1] - pA[1], 0, {
                size: 1.05 + 0.18 * e.drop, kick: e.kick, from: pA, hopH: hop,
              });
              if (e.drop > 0.18 || e.bld > 0.3) {
                const seg2 = pts.length - 2 - seg;
                const qA = pts[seg2 + 1], qB = pts[seg2];
                pen.nib(lerp(qA[0], qB[0], sf), lerp(qA[1], qB[1], sf), frontArch.z - 1.45, qB[0] - qA[0], qB[1] - qA[1], 0, {
                  size: 0.88, kick: e.hat,
                });
              }
            }
          },
          cam(e, P, c) {
            const en = e.en;
            c.yaw = Math.sin(e.lt * (0.20 + 0.28 * en)) * (0.12 + 0.18 * en);
            c.elev = lerp(1.18, 0.14, e.lift) + Math.cos(e.lt * 0.45) * 0.05 * e.drop;
            c.size = 4.9 - (0.14 + 0.42 * e.drop) * e.kick * e.K;
            c.persp = lerp(0.18, 0.72, e.lift);
          },
          washes(e, P, out) {
            out.push([0.0, 0.06, 0.42 + 0.20 * e.bass * e.K * e.en, 0.44 + 0.22 * e.drop, 0]);
            out.push([-0.55, -0.1, 0.38, 0.26 + 0.10 * e.drop, 1]);
            out.push([0.55, 0.1, 0.38, 0.26 + 0.10 * e.drop, 2]);
          },
        },

        mobius: {
          init(r) {
            const moons = [];
            for (let i = 0; i < 5; i++) moons.push([i / 5 * TAU, 3.8 + r() * 1.1, 0.28 + r() * 0.25, r()]);
            return { segs: 36, dir: r() < 0.5 ? 1 : -1, moons };
          },
          build(pen, e, P) {
            const sparse = 1 - e.brk * 0.65;
            const en = e.en;
            const S = P.segs, R = 2.65 + (0.14 + 0.24 * e.drop) * e.bass * e.K;
            const wHalf = 0.72 + (0.10 + 0.24 * e.drop) * e.kick * e.K + 0.16 * e.bld;
            const spin = e.lt * (0.14 + 0.34 * en) * P.dir;
            const yScale = 0.18 + 0.82 * e.lift;
            const cy = 1.18 * e.lift;

            // Background compass circles & golden-ratio pencil guidelines
            pen.circleXZ(0, 0, 0, R + 1.05, 32, 1.0, 1, 0.42 * sparse, 1, spin * 0.2, 0.02);
            pen.circleXZ(0, 0, 0, R - 1.05, 24, 0.9, 1, 0.32 * sparse, 1, -spin * 0.3, 0.04);
            pen.line(-4.8, 0, 0, 4.8, 0, 0, 0.9, 1, 0.32 * sparse, 1, 0.8, 0.05);
            pen.line(0, 0, -4.8, 0, 0, 4.8, 0.9, 1, 0.32 * sparse, 1, 0.8, 0.06);

            // Möbius strip parametric surface: solid twisted paper ribbon + continuous boundary edges + ruled ribs
            const ptM = (u, v) => {
              const a = u * TAU + spin;
              const halfA = u * PI + e.snares * PI * (0.18 + 0.18 * e.drop) * ease(e.snPh);
              const rr = R + v * wHalf * Math.cos(halfA);
              const px = Math.cos(a) * rr;
              const pz = Math.sin(a) * rr;
              const py = cy + v * wHalf * Math.sin(halfA) * yScale * 1.38 + Math.sin(a * 2 + e.lt * (1 + e.drop)) * (0.14 + 0.20 * e.drop) * e.lift;
              return [px, py, pz];
            };

            const edgeA = [], edgeB = [], mid = [];
            for (let i = 0; i <= S; i++) {
              const u = i / S;
              edgeA.push(ptM(u, 1));
              edgeB.push(ptM(u, -1));
              mid.push(ptM(u, 0));
            }
            const rev = clamp(0.45 + e.lb * 0.12 + e.bld * 0.4, 0, 1);
            // Solid paper-coloured ribbon surface (double-sided in FACE_FS!)
            const solidSegs = Math.floor(S * rev);
            for (let i = 0; i < solidSegs; i++) {
              const isBeatRib = (i % 6) === (Math.floor(e.lb) % 6);
              pen.quad(edgeA[i], edgeB[i], edgeB[i + 1], edgeA[i + 1], isBeatRib ? 0.22 + 0.2 * e.drop : 0.02);
            }
            pen.poly(edgeA, false, 2.55 + (0.45 + 0.75 * e.drop) * e.kick, 0, 0.96, rev, 1.1, 0.12);
            pen.poly(edgeB, false, 2.55 + (0.45 + 0.75 * e.drop) * e.kick, 0, 0.96, rev, 1.1, 0.34);
            pen.poly(mid, false, 1.15, 1, 0.55 * sparse, rev, 0.9, 0.52);

            // Ruled cross-hatching ribs across the Möbius band (thicken & multiply on bass & drop!)
            const step = (sparse > 0.55 || e.drop > 0.2) ? 1 : 2;
            for (let i = 0; i < S; i += step) {
              const a = edgeA[i], b = edgeB[i];
              const isBeatRib = (i % 6) === (Math.floor(e.lb * (1 + e.drop * 0.5)) % 6);
              pen.line(a[0], a[1], a[2], b[0], b[1], b[2], isBeatRib ? 2.2 + 0.6 * e.drop : 1.05 + 0.25 * e.drop, isBeatRib ? 3 : 2, isBeatRib ? 0.94 : (0.50 + 0.22 * e.drop) * sparse, rev, 0.9, 0.62 + (i / S) * 0.2);
            }

            // Signature fountain-pen nibs racing endlessly around the single-sided Möbius loop (hopping on beats!)
            const nibCount = (e.brk > 0.4) ? 1 : 2;
            for (let k = 0; k < nibCount; k++) {
              const tLoop = ((e.lb * (0.10 + 0.10 * e.drop) + k * 0.5) % 1) * 2;
              const u = tLoop % 1, side = tLoop >= 1 ? -0.88 : 0.88;
              const p = ptM(u, side), pPrev = ptM((u - 0.045 + 1) % 1, side);
              const hop = Math.sin(PI * ((e.lb + k * 0.5) % 1)) * (0.24 + 0.38 * e.drop + 0.25 * e.kick);
              pen.line(pPrev[0], pPrev[1], pPrev[2], p[0], p[1], p[2], 3.0 + 1.2 * e.kick, 3, 0.96, 1, 0.7, 0.88);
              pen.nib(p[0], p[1] + hop, p[2], p[0] - pPrev[0], p[1] - pPrev[1], p[2] - pPrev[2], {
                size: (k === 0 ? 1.05 : 0.88) + 0.15 * e.drop, kick: e.kick,
                from: pPrev, hopH: hop,
              });
            }

            // Orbiting compass doodles on hats
            for (let i = 0; i < P.moons.length; i++) {
              const [a0, rad, sz, fr] = P.moons[i];
              const a = a0 + e.lt * (0.22 + 0.45 * e.drop) * (i % 2 ? 1 : -1);
              const mx = Math.cos(a) * rad, mz = Math.sin(a) * rad, my = (0.4 + fr * 1.2) * e.lift;
              const r2 = sz * (0.82 + 0.38 * e.hat);
              pen.circleXZ(mx, my, mz, r2, 20, 1.3, i % 2 ? 3 : 1, 0.68 * sparse, 1, a, 0.92);
            }
          },
          cam(e, P, c) {
            const en = e.en;
            c.yaw = PI / 4 + Math.sin(e.lt * (0.16 + 0.28 * en)) * (0.16 + 0.30 * en);
            c.elev = lerp(1.36, 0.56, e.lift) + Math.cos(e.lt * 0.4) * 0.08 * e.drop;
            c.size = 5.1 - (0.14 + 0.44 * e.drop) * e.kick * e.K;
            c.persp = lerp(0.06, 0.26, e.lift);
          },
          washes(e, P, out) {
            out.push([0.0, 0.0, 0.54 + 0.18 * e.bass * e.K * e.en, 0.38 + 0.20 * e.drop, 2]);
            out.push([0.34, 0.22, 0.32 + 0.10 * e.kick, 0.30 + 0.12 * e.drop, 0]);
            out.push([-0.36, -0.20, 0.30, 0.24 + 0.08 * e.drop, 1]);
          },
        },

        origami: {
          init(r) { return { petals: 8, rings: 3, dir: r() < 0.5 ? 1 : -1 }; },
          build(pen, e, P) {
            const sparse = 1 - e.brk * 0.65;
            const en = e.en;
            const K = P.petals;
            const breath = 0.20 + 0.80 * e.lift + (0.10 + 0.28 * e.drop) * e.kick * e.K + (0.08 + 0.20 * e.drop) * e.bass * e.K;
            const spin = e.lt * (0.10 + 0.30 * en) * P.dir + e.snares * (PI / K) * ease(e.snPh);

            // Underlying crease blueprint drawn in pencil on the flat paper plane (y = 0)
            for (let i = 0; i < K; i++) {
              const a = (i / K) * TAU + spin * 0.5;
              pen.line(0, 0, 0, Math.cos(a) * 4.6, 0, Math.sin(a) * 4.6, 1.0, 1, 0.44 * sparse, 1, 0.85, 0.03);
            }
            pen.circleXZ(0, 0, 0, 4.2, K * 2, 1.05, 1, 0.38 * sparse, 1, spin * 0.5, 0.06);

            // Folded pleated origami star-pavilion rising cleanly along mountain/valley creases
            const ringR = [0.0, 1.45, 2.85, 3.95];
            const ringY = [2.75 * breath, 1.05 * breath, 2.15 * breath, 0.25 * breath];
            const ringA = [0, 0.0, PI / K, 0.0];

            const vert = (ri, i) => {
              const a = (i / K) * TAU + spin + ringA[ri];
              const rad = ringR[ri] * (1 + (ri === 2 ? (0.08 + 0.16 * e.drop) * e.bass * e.K : 0));
              const y = ringY[ri] * (1 + (0.08 + 0.18 * e.drop) * Math.sin(i * 2 - e.lb * PI) * e.bass);
              return [Math.cos(a) * rad, y, Math.sin(a) * rad];
            };

            const apex = [0, ringY[0], 0];
            const hatchN = Math.round((2 + e.bass * 4 * e.K * en + e.bld * 3 + e.drop * 4) * sparse);
            const activeI = Math.floor(e.lb * (1 + e.drop * 0.5)) % K;
            let nibP0 = apex, nibP1 = vert(2, activeI);
            for (let i = 0; i < K; i++) {
              const p1 = vert(1, i), p1n = vert(1, (i + 1) % K);
              const p2 = vert(2, i);
              const p3 = vert(3, i), p3n = vert(3, (i + 1) % K);
              const isAcc = (i % 2) === (Math.floor(e.lb) % 2);
              const ord = 0.14 + (i / K) * 0.66;
              // Solid pleated paper facets so folded origami reads as genuine folded cardstock!
              const facetTint = i === activeI ? 0.28 + 0.25 * e.kick : (isAcc ? 0.08 : 0);
              pen.tri(apex, p1, p1n, facetTint);
              pen.tri(p1, p2, p1n, facetTint * 0.7);
              pen.tri(p1, p3, p2, 0.02);
              pen.tri(p2, p3, p3n, isAcc ? 0.06 : 0);
              pen.tri(p1n, p2, p3n, 0.02);

              // Mountain folds (bold India ink) & valley folds (accent or crisp ink)
              pen.line(apex[0], apex[1], apex[2], p1[0], p1[1], p1[2], 2.4 + (0.45 + 0.7 * e.drop) * e.kick, isAcc ? 3 : 0, 0.96, 1, 0.9, ord);
              pen.line(p1[0], p1[1], p1[2], p1n[0], p1n[1], p1n[2], 1.85, 0, 0.88, 1, 0.9, ord + 0.02);
              pen.line(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], 2.3 + 0.3 * e.drop, 0, 0.95, 1, 0.95, ord + 0.03);
              pen.line(p1n[0], p1n[1], p1n[2], p2[0], p2[1], p2[2], 2.15, 0, 0.92, 1, 0.95, ord + 0.04);
              pen.line(p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], 2.0, 0, 0.9, 1, 1.0, ord + 0.05);
              pen.line(p2[0], p2[1], p2[2], p3n[0], p3n[1], p3n[2], 1.9, 0, 0.86, 1, 1.0, ord + 0.06);
              pen.line(p3[0], p3[1], p3[2], p3n[0], p3n[1], p3n[2], 1.5, 1, 0.65 * sparse, 1, 0.9, ord + 0.07);
              // Cross-hatching on alternating pleated facets
              if (i % 2 === 0 && hatchN > 0) {
                pen.hatchQuad(apex, p1, p2, p1n, hatchN, 1.0 + 0.25 * e.drop, (0.48 + 0.22 * e.drop) * sparse, 1, ord + 0.08);
                pen.hatchQuad(p1, p2, p3n, p3, Math.max(1, hatchN - 1), 0.95 + 0.2 * e.drop, (0.38 + 0.18 * e.drop) * sparse, 1, ord + 0.09);
              }
              if (i === activeI) { nibP0 = p1; nibP1 = p2; }
            }
            // Active fountain-pen nib scoring mountain/valley fold ridges & hopping from petal to petal on the beat!
            const bf = (e.lb * (1 + e.drop * 0.5)) % 1;
            const ef = ease(bf), hopH = 0.45 + 0.45 * e.drop + 0.35 * e.kick;
            pen.nib(lerp(nibP0[0], nibP1[0], ef), lerp(nibP0[1], nibP1[1], ef) + Math.sin(PI * bf) * hopH, lerp(nibP0[2], nibP1[2], ef),
              nibP1[0] - nibP0[0], nibP1[1] - nibP0[1], nibP1[2] - nibP0[2], {
                size: 1.05 + 0.2 * e.drop, kick: e.kick, from: nibP0, hopH,
              });
            if (e.drop > 0.18 || e.bld > 0.3) {
              const opp = (activeI + 4) % K;
              const q0 = vert(2, opp), q1 = vert(3, opp);
              const qf = ease((e.lb * 2) % 1);
              pen.nib(lerp(q0[0], q1[0], qf), lerp(q0[1], q1[1], qf), lerp(q0[2], q1[2], qf), q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2], {
                size: 0.85, kick: e.hat,
              });
            }
          },
          cam(e, P, c) {
            const en = e.en;
            c.yaw = PI / 4 + Math.sin(e.lt * (0.14 + 0.28 * en)) * (0.15 + 0.28 * en);
            c.elev = lerp(1.42, 0.62, e.lift) + Math.sin(e.lt * 0.45) * 0.09 * e.drop;
            c.size = 5.2 - (0.16 + 0.48 * e.drop) * e.kick * e.K;
            c.persp = lerp(0.05, 0.26, e.lift);
          },
          washes(e, P, out) {
            out.push([0.0, 0.0, 0.50 + 0.20 * e.bass * e.K * e.en, 0.42 + 0.22 * e.drop, 0]);
            out.push([-0.34, 0.28, 0.32 + 0.08 * e.kick, 0.28 + 0.10 * e.drop, 2]);
            out.push([0.34, -0.28, 0.32 + 0.08 * e.hat, 0.28 + 0.10 * e.drop, 1]);
          },
        },

        elevation: {
          init(r) {
            const towers = [
              { x: -2.4, z: -0.9, w: 1.15, h: 2.35, dome: true },
              { x: -0.7, z: 0.75, w: 1.32, h: 3.15, dome: false },
              { x: 1.1, z: -0.75, w: 1.22, h: 2.75, dome: true },
              { x: 2.5, z: 0.65, w: 1.05, h: 2.05, dome: false },
            ];
            return { towers, dir: r() < 0.5 ? 1 : -1 };
          },
          build(pen, e, P) {
            const sparse = 1 - e.brk * 0.65;
            const en = e.en;
            const yScale = 0.22 + 0.78 * e.lift;
            const swing = Math.sin(e.lt * (0.20 + 0.32 * en)) * (0.22 + 0.18 * e.drop) * e.lift;
            const cS = Math.cos(swing), sS = Math.sin(swing);
            // Elevation baseline, datum ticks, and drafted dimension line
            pen.line(-4.8, 0, 0, 4.8, 0, 0, 2.2, 0, 0.92, 1, 0.8, 0.02);
            pen.line(-4.5, -0.28, 0, 4.5, -0.28, 0, 1.0, 1, 0.50 * sparse, 1, 0.8, 0.03);
            for (let k = -4; k <= 4; k++) {
              pen.line(k * 1.05, -0.38, 0, k * 1.05, 0.12, 0, 1.0, 1, 0.48 * sparse, 1, 0.7, 0.04);
            }

            // Architectural towers with solid paper-coloured faces, aligned windows, roofs, domes & sky-bridges
            const hatchN = Math.round((3 + e.bass * 4 * e.K * en + e.bld * 3 + e.drop * 4) * sparse);
            const spires = [];
            const activeT = Math.floor(e.lb * (1 + e.drop * 0.5)) % P.towers.length;
            for (let ti = 0; ti < P.towers.length; ti++) {
              const t = P.towers[ti];
              const pulseH = t.h + (e.spec ? e.spec[10 + ti * 18] : e.bass) * (0.45 + 0.75 * e.drop) * e.K;
              const h = pulseH * yScale;
              const z = t.z * e.lift;
              const td = t.w * (0.22 + 0.78 * e.lift);
              const ord = 0.14 + ti * 0.16;
              const tPt = (dx, dy, dz) => [t.x + dx * cS + dz * sS, dy, z - dx * sS + dz * cS];

              // Vertical pencil plumb guide extending neatly above the spire
              pen.line(t.x, 0, z, t.x, h + 1.1, z, 0.95, 1, 0.44 * sparse, 1, 0.75, ord);
              // Solid paper-coloured tower shaft + ink outline
              pen.boxSolid(t.x, h * 0.5, z, t.w * 0.99, h * 0.99, td * 0.99, swing, ti === activeT ? 0.20 + 0.20 * e.kick : 0);
              pen.boxWire(t.x, h * 0.5, z, t.w, h, td, 2.3 + (0.4 + 0.65 * e.drop) * e.kick, 0, 0.96, 1, swing, ord + 0.02);

              // Stepped cornice rings & arched facade windows aligned to the rotated front face
              const fdz = td * 0.5 + 0.015;
              for (let s = 1; s <= 3; s++) {
                const sy = (s / 3.6) * h;
                const cL = tPt(-t.w * 0.56, sy, fdz), cR = tPt(t.w * 0.56, sy, fdz);
                pen.line(cL[0], cL[1], cL[2], cR[0], cR[1], cR[2], 1.55, 0, 0.86, 1, 0.85, ord + 0.04);
                const ww = t.w * 0.18, wh = h * 0.12;
                pen.poly([
                  tPt(-ww, sy - wh, fdz), tPt(-ww, sy - wh * 0.25, fdz), tPt(0, sy, fdz),
                  tPt(ww, sy - wh * 0.25, fdz), tPt(ww, sy - wh, fdz),
                ], false, 1.3, 0, 0.78 * sparse, 1, 0.8, ord + 0.05);
              }
              // Roof spire or hand-sketched dome (with solid paper roof/dome backing!)
              if (t.dome) {
                const r = t.w * 0.48;
                const topCenter = tPt(0, h, 0);
                for (let k = 0; k < 8; k++) {
                  const a0 = (k / 8) * PI, a1 = ((k + 1) / 8) * PI;
                  const p0 = tPt(Math.cos(a0) * r, h + Math.sin(a0) * r * 1.05, 0);
                  const p1 = tPt(Math.cos(a1) * r, h + Math.sin(a1) * r * 1.05, 0);
                  pen.tri(topCenter, p0, p1, 0.14);
                  pen.line(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 2.0, 3, 0.94, 1, 0.9, ord + 0.06);
                }
                const tipY = h + r * 1.05 + 0.45 + 0.24 * e.kick;
                pen.line(t.x, h + r * 1.05, z, t.x, tipY, z, 2.2, 3, 0.95, 1, 0.8, ord + 0.07);
                spires.push([t.x, tipY, z]);
              } else {
                const apexY = h + 0.82 + 0.24 * e.kick;
                const apex = [t.x, apexY, z];
                const fl = tPt(-t.w * 0.5, h, td * 0.5), fr = tPt(t.w * 0.5, h, td * 0.5);
                const bl = tPt(-t.w * 0.5, h, -td * 0.5), br = tPt(t.w * 0.5, h, -td * 0.5);
                pen.tri(fl, fr, apex, 0.08); pen.tri(fr, br, apex, 0.04);
                pen.tri(br, bl, apex, 0.04); pen.tri(bl, fl, apex, 0.08);
                pen.line(fl[0], fl[1], fl[2], apex[0], apex[1], apex[2], 2.2, 0, 0.95, 1, 0.9, ord + 0.06);
                pen.line(fr[0], fr[1], fr[2], apex[0], apex[1], apex[2], 2.2, 0, 0.95, 1, 0.9, ord + 0.07);
                pen.line(bl[0], bl[1], bl[2], apex[0], apex[1], apex[2], 1.8, 0, 0.85, 1, 0.9, ord + 0.07);
                pen.line(br[0], br[1], br[2], apex[0], apex[1], apex[2], 1.8, 0, 0.85, 1, 0.9, ord + 0.07);
                spires.push(apex);
              }
              // Wall cross-hatching on rotated front & side faces
              if (hatchN > 0) {
                pen.hatchQuad(tPt(-t.w * 0.44, 0.1, fdz), tPt(t.w * 0.44, 0.1, fdz), tPt(t.w * 0.44, h * 0.85, fdz), tPt(-t.w * 0.44, h * 0.85, fdz), hatchN, 1.0 + 0.25 * e.drop, (0.50 + 0.22 * e.drop) * sparse, 1, ord + 0.09);
              }
            }
            // Impossible arched sky-bridges linking towers across different Z depths
            for (let i = 0; i < P.towers.length - 1; i++) {
              const a = P.towers[i], b = P.towers[i + 1];
              const y = (1.35 + (i % 2) * 0.65) * yScale;
              const za = a.z * e.lift, zb = b.z * e.lift;
              pen.line(a.x, y, za, b.x, y, zb, 2.1 + 0.4 * e.drop, 3, 0.92, 1, 0.9, 0.82);
              pen.line(a.x, y - 0.28, za, b.x, y - 0.28, zb, 1.35, 0, 0.78, 1, 0.9, 0.84);
              const mx = (a.x + b.x) * 0.5, mz = (za + zb) * 0.5;
              const sw = Math.sin(e.lt * (2.6 + 1.8 * e.drop) + i * 2) * (0.14 + 0.35 * e.snare);
              pen.line(mx, y - 0.28, mz, mx + sw, y - 0.92, mz, 1.2, 1, 0.65 * sparse, 1, 0.8, 0.86);
            }
            // Fountain-pen nib hopping from spire to spire on the beat + drafting sky-bridges!
            const sa = spires[activeT], sb = spires[(activeT + 1) % spires.length];
            const bf = (e.lb * (1 + e.drop * 0.5)) % 1, ef = ease(bf);
            const hopH = 0.55 + 0.5 * e.drop + 0.35 * e.kick;
            pen.nib(lerp(sa[0], sb[0], ef), lerp(sa[1], sb[1], ef) + Math.sin(PI * bf) * hopH, lerp(sa[2], sb[2], ef),
              sb[0] - sa[0], sb[1] - sa[1], sb[2] - sa[2], {
                size: 1.05 + 0.2 * e.drop, kick: e.kick, from: sa, hopH,
              });
            if (e.drop > 0.18 || e.bld > 0.3) {
              const bIdx = Math.floor(e.lb) % (P.towers.length - 1);
              const ta = P.towers[bIdx], tb = P.towers[bIdx + 1];
              const by = (1.35 + (bIdx % 2) * 0.65) * yScale;
              const u = (e.lb * 2) % 1;
              pen.nib(lerp(ta.x, tb.x, u), by, lerp(ta.z * e.lift, tb.z * e.lift, u), tb.x - ta.x, 0, (tb.z - ta.z) * e.lift, {
                size: 0.85, kick: e.hat,
              });
            }
          },
          cam(e, P, c) {
            const en = e.en;
            c.yaw = lerp(0.0, PI * 0.28 + Math.sin(e.lt * (0.16 + 0.28 * en)) * (0.18 + 0.24 * en), e.lift);
            c.elev = lerp(0.14, 0.42, e.lift) + Math.cos(e.lt * 0.4) * 0.06 * e.drop;
            c.size = 5.5 - (0.16 + 0.46 * e.drop) * e.kick * e.K;
            c.persp = lerp(0.04, 0.24, e.lift);
            c.ty = 1.45 * e.lift;
          },
          washes(e, P, out) {
            out.push([-0.15, 0.25, 0.58 + 0.16 * e.bass * e.K * e.en, 0.38 + 0.22 * e.drop, 1]);
            out.push([0.32, -0.10, 0.44 + 0.12 * e.kick, 0.34 + 0.14 * e.drop, 0]);
            out.push([-0.42, -0.22, 0.32, 0.24 + 0.08 * e.drop, 2]);
          },
        },

        // Draughtsman's technical gear study of Act IV's orrery (exit spread for 3 -> 4):
        // Compass-drawn pitch circles, spokes, tooth outlines, balance studies, graduated arcs, and dimension lines,
        // laid out at exact 2.0x scale (cam.size = 5.32) so every circle and gear aligns 1:1 with Act IV's face-on orrery!
        gears: {
          init() {
            const K = 2.0;
            return {
              K,
              rings: [2.38 * K, 2.04 * K, 1.72 * K, 1.44 * K],
              // Exact Act IV orrery gear centers (x, -y) * K, radius * K, tooth count (drawn), spoke count, dir
              wheels: [
                { x:  0.00 * K, z: -0.36 * K, r: 0.74 * K, teeth: 20, spokes: 5, dir:  1 },
                { x: -0.72 * K, z: -0.54 * K, r: 0.58 * K, teeth: 16, spokes: 5, dir: -1 },
                { x:  0.72 * K, z: -0.54 * K, r: 0.56 * K, teeth: 16, spokes: 4, dir:  1 },
                { x: -0.50 * K, z:  0.48 * K, r: 0.64 * K, teeth: 18, spokes: 5, dir: -1 },
                { x:  0.52 * K, z:  0.46 * K, r: 0.60 * K, teeth: 16, spokes: 4, dir:  1 },
              ],
              balances: [
                { x: -1.46 * K, z: 0.12 * K, r: 0.66 * K, side: 1 },
                { x:  1.46 * K, z: 0.08 * K, r: 0.66 * K, side: -1 },
              ],
              arcs: [
                { x: -0.98 * K, z:  0.10 * K, r: 1.70 * K, baseA: PI + 0.12 },
                { x:  0.98 * K, z: -0.08 * K, r: 1.70 * K, baseA: 0.12 },
              ],
            };
          },
          build(pen, e, P) {
            const sparse = 1 - e.brk * 0.45;
            const en = e.en;
            const drawAll = clamp(0.65 + e.lb * 0.14 + e.bld * 0.25, 0, 1);
            const y = 0;

            // 1. Master architectural drafting centerlines, crosshairs & outer diameter dimension lines
            pen.line(-6.3, y, 0, 6.3, y, 0, 1.0, 1, 0.48 * sparse, 1, 0.55, 0.01);
            pen.line(0, y, -5.05, 0, y, 5.05, 1.0, 1, 0.48 * sparse, 1, 0.55, 0.02);
            const rOut = P.rings[0];
            // Top horizontal diameter dimension bar + witness lines & drafting arrowheads
            const dimZ = -rOut - 0.34;
            pen.line(-rOut, y, dimZ, rOut, y, dimZ, 1.15, 1, 0.62 * sparse, 1, 0.45, 0.03);
            pen.line(-rOut, y, -0.35, -rOut, y, dimZ - 0.14, 0.95, 1, 0.44 * sparse, 1, 0.5, 0.03);
            pen.line( rOut, y, -0.35,  rOut, y, dimZ - 0.14, 0.95, 1, 0.44 * sparse, 1, 0.5, 0.03);
            pen.line(-rOut, y, dimZ, -rOut + 0.22, y, dimZ - 0.10, 1.4, 3, 0.85, 1, 0.4, 0.04);
            pen.line(-rOut, y, dimZ, -rOut + 0.22, y, dimZ + 0.10, 1.4, 3, 0.85, 1, 0.4, 0.04);
            pen.line( rOut, y, dimZ,  rOut - 0.22, y, dimZ - 0.10, 1.4, 3, 0.85, 1, 0.4, 0.04);
            pen.line( rOut, y, dimZ,  rOut - 0.22, y, dimZ + 0.10, 1.4, 3, 0.85, 1, 0.4, 0.04);
            // Diagonal compass radius callout leaders with landing shelves & scale ticks
            for (const [ang, rIdx] of [[-0.68, 0], [2.42, 1], [0.72, 2]]) {
              const rr = P.rings[rIdx];
              const lx = Math.cos(ang) * rr, lz = -Math.sin(ang) * rr;
              const ox = Math.cos(ang) * (rOut + 0.62), oz = -Math.sin(ang) * (rOut + 0.62);
              const sgn = ox >= 0 ? 1 : -1;
              pen.line(lx, y, lz, ox, y, oz, 1.05, 1, 0.56 * sparse, 1, 0.5, 0.05);
              pen.line(ox, y, oz, ox + sgn * 0.78, y, oz, 1.25, 3, 0.78 * sparse, 1, 0.45, 0.05);
              pen.line(ox + sgn * 0.24, y, oz - 0.08, ox + sgn * 0.24, y, oz + 0.08, 1.0, 1, 0.6, 1, 0.4, 0.05);
              pen.line(ox + sgn * 0.52, y, oz - 0.08, ox + sgn * 0.52, y, oz + 0.08, 1.0, 1, 0.6, 1, 0.4, 0.05);
            }

            // 2. Four concentric compass-drawn armillary pitch & bezel circles
            const ringSpin = e.lt * (0.08 + 0.12 * en);
            for (let i = 0; i < P.rings.length; i++) {
              const r = P.rings[i];
              const segs = i === 0 ? 44 : i === 1 ? 38 : 32;
              const wInk = i < 2 ? 2.15 + 0.35 * e.kick : 1.75;
              pen.circleXZ(0, y, 0, r, segs, wInk, 0, 0.92, drawAll, ringSpin * (i % 2 ? -0.4 : 0.4), 0.08 + i * 0.05);
              pen.circleXZ(0, y, 0, r * 0.885, Math.max(24, segs - 8), 1.15, 1, 0.56 * sparse, drawAll, -ringSpin * 0.3, 0.10 + i * 0.05);
            }
            // Outer degree ticks around the largest pitch ring (every 30 deg)
            for (let k = 0; k < 12; k++) {
              const a = (k / 12) * TAU;
              const tLen = k % 3 === 0 ? 0.26 : 0.14;
              pen.line(Math.cos(a) * rOut, y, Math.sin(a) * rOut, Math.cos(a) * (rOut + tLen), y, Math.sin(a) * (rOut + tLen), k % 3 === 0 ? 1.5 : 1.0, k % 3 === 0 ? 3 : 1, 0.72 * sparse, 1, 0.4, 0.14);
            }

            // 3. Five interlocking central skeleton gears (pitch circles, tooth outlines, hubs, spokes)
            const tickPhase = (Math.floor(e.lb) + ease(clamp((e.lb % 1) * 3.5))) * (TAU / 18);
            const activeGear = Math.floor(e.lb) % P.wheels.length;
            let nibPos = [rOut, y, 0], nibDir = [0, 0, 1];
            for (let gi = 0; gi < P.wheels.length; gi++) {
              const g = P.wheels[gi];
              const turn = g.dir * tickPhase * (18 / g.teeth) + (PI / g.teeth) * (gi % 2);
              const isHit = gi === activeGear;
              const ord = 0.26 + gi * 0.09;
              // Graphite pitch circle + vermilion arbor crosshair
              pen.circleXZ(g.x, y, g.z, g.r * 0.955, 20, 0.95, 1, 0.46 * sparse, drawAll, turn, ord);
              pen.line(g.x - 0.20, y, g.z, g.x + 0.20, y, g.z, 1.35, 3, 0.86, 1, 0.35, ord);
              pen.line(g.x, y, g.z - 0.20, g.x, y, g.z + 0.20, 1.35, 3, 0.86, 1, 0.35, ord);
              // Crisp inked gear tooth profile (alternating root -> crest -> crest -> root around the wheel)
              const rRoot = g.r * 0.905, rTip = g.r * 1.035;
              const stepA = TAU / g.teeth;
              const pts = [];
              for (let tI = 0; tI < g.teeth; tI++) {
                const a0 = turn + tI * stepA;
                const a1 = a0 + stepA * 0.32;
                const a2 = a0 + stepA * 0.68;
                pts.push([g.x + Math.cos(a0) * rRoot, y, g.z - Math.sin(a0) * rRoot]);
                pts.push([g.x + Math.cos(a1) * rTip,  y, g.z - Math.sin(a1) * rTip]);
                pts.push([g.x + Math.cos(a2) * rTip,  y, g.z - Math.sin(a2) * rTip]);
              }
              pen.poly(pts, true, isHit ? 2.15 + 0.55 * e.kick : 1.75, isHit && e.kick > 0.35 ? 3 : 0, 0.94, drawAll, 0.55, ord + 0.02);
              // Inner skeleton rim, hub & radial spokes
              pen.circleXZ(g.x, y, g.z, g.r * 0.76, 16, 1.35, 0, 0.82, drawAll, turn, ord + 0.04);
              pen.circleXZ(g.x, y, g.z, g.r * 0.24, 10, 1.45, 0, 0.88, drawAll, turn, ord + 0.05);
              for (let s = 0; s < g.spokes; s++) {
                const sa = turn + (s / g.spokes) * TAU;
                pen.line(g.x + Math.cos(sa) * g.r * 0.24, y, g.z - Math.sin(sa) * g.r * 0.24, g.x + Math.cos(sa) * g.r * 0.76, y, g.z - Math.sin(sa) * g.r * 0.76, 1.65, 0, 0.88, drawAll, 0.5, ord + 0.06);
              }
              if (isHit) {
                const na = turn + (e.lb % 1) * TAU;
                nibPos = [g.x + Math.cos(na) * rTip, y, g.z - Math.sin(na) * rTip];
                nibDir = [-Math.sin(na), 0, -Math.cos(na)];
              }
            }

            // 4. Two flanking balance wheels with oscillating spokes, drafted spiral hairspring & kidney bridge contour
            for (let bi = 0; bi < P.balances.length; bi++) {
              const b = P.balances[bi];
              const swing = Math.sin(e.lb * PI + bi * 0.65) * 0.45;
              const ord = 0.68 + bi * 0.08;
              pen.circleXZ(b.x, y, b.z, b.r, 34, 2.05 + 0.35 * e.kick, 0, 0.94, drawAll, swing, ord);
              pen.circleXZ(b.x, y, b.z, b.r * 0.89, 26, 1.1, 1, 0.56 * sparse, drawAll, swing, ord + 0.01);
              pen.circleXZ(b.x, y, b.z, b.r * 0.16, 12, 1.6, 3, 0.92, drawAll, 0, ord + 0.02);
              for (let s = 0; s < 3; s++) {
                const sa = swing + (s * TAU) / 3 + 0.35;
                pen.line(b.x + Math.cos(sa) * b.r * 0.16, y, b.z - Math.sin(sa) * b.r * 0.16, b.x + Math.cos(sa) * b.r * 0.90, y, b.z - Math.sin(sa) * b.r * 0.90, 1.6, 0, 0.88, drawAll, 0.5, ord + 0.03);
              }
              // Smooth 3.5-turn Archimedean hairspring study in fine pencil/ink
              const spPts = [];
              const spSegs = 42;
              for (let k = 0; k <= spSegs; k++) {
                const u = k / spSegs;
                const a = swing * 0.45 + u * TAU * 3.5;
                const rr = lerp(b.r * 0.22, b.r * 0.82, u);
                spPts.push([b.x + Math.cos(a) * rr, y, b.z - Math.sin(a) * rr]);
              }
              pen.poly(spPts, false, 1.05, 1, 0.68 * sparse, drawAll, 0.5, ord + 0.04);
              // Kidney bridge outline in delicate graphite
              const kPts = [];
              for (let k = 0; k < 26; k++) {
                const a = (k / 26) * TAU;
                const tail = Math.exp(-Math.pow(Math.atan2(Math.sin(a + 1.05), Math.cos(a + 1.05)) * 1.45, 2));
                const rr = b.r * 1.24 * (1.0 + 0.44 * tail);
                kPts.push([b.x + b.side * Math.cos(a) * rr, y, b.z - Math.sin(a) * rr]);
              }
              pen.poly(kPts, true, 1.1, 1, 0.52 * sparse, drawAll, 0.6, ord + 0.05);
            }

            // 5. Flanking graduated ivory arc plates (outer/inner bezel arcs, end caps & radial graduation ticks)
            for (let ai = 0; ai < P.arcs.length; ai++) {
              const ar = P.arcs[ai];
              const rAOut = ar.r * 1.015, rAIn = ar.r * 0.705;
              const segs = 20, span = 1.04;
              const pOut = [], pIn = [];
              for (let k = 0; k <= segs; k++) {
                const a = ar.baseA - span + (k / segs) * (span * 2);
                pOut.push([ar.x + Math.cos(a) * rAOut, y, ar.z - Math.sin(a) * rAOut]);
                pIn.push([ar.x + Math.cos(a) * rAIn, y, ar.z - Math.sin(a) * rAIn]);
              }
              pen.poly(pOut, false, 2.0, 0, 0.90, drawAll, 0.5, 0.84);
              pen.poly(pIn, false, 1.75, 0, 0.86, drawAll, 0.5, 0.85);
              pen.line(pOut[0][0], y, pOut[0][2], pIn[0][0], y, pIn[0][2], 1.8, 0, 0.88, drawAll, 0.4, 0.86);
              pen.line(pOut[segs][0], y, pOut[segs][2], pIn[segs][0], y, pIn[segs][2], 1.8, 0, 0.88, drawAll, 0.4, 0.86);
              for (let k = 1; k < 14; k++) {
                const a = ar.baseA - span * 0.92 + (k / 14) * (span * 1.84);
                const maj = k % 5 === 0;
                const rTick = ar.r * (maj ? 0.90 : 0.82);
                pen.line(ar.x + Math.cos(a) * (ar.r * 0.73), y, ar.z - Math.sin(a) * (ar.r * 0.73), ar.x + Math.cos(a) * rTick, y, ar.z - Math.sin(a) * rTick, maj ? 1.45 : 0.95, maj ? 3 : 0, 0.78 * sparse, drawAll, 0.35, 0.87);
              }
            }

            // 6. Central ruby sun callout circle + drafted orrery planet arms
            pen.circleXZ(0, y, -0.04 * P.K, 0.145 * P.K * 1.15, 14, 1.85, 3, 0.94, drawAll, 0, 0.92);
            for (let pi = 0; pi < 3; pi++) {
              const pa = pi * (TAU / 3) + (e.lb * 0.085);
              const pr = (0.88 + pi * 0.30) * P.K;
              const px = Math.cos(pa) * pr, pz = -Math.sin(pa) * pr;
              pen.line(0, y, -0.04 * P.K, px, y, pz, 1.15, 1, 0.62 * sparse, drawAll, 0.4, 0.90);
              pen.circleXZ(px, y, pz, (0.095 + pi * 0.015) * P.K * 1.25, 10, 1.5, pi === 2 ? 3 : 0, 0.86, drawAll, 0, 0.91);
            }

            // 7. Live drafting fountain-pen nibs: ruling the active gear teeth + ticking the outer compass arc!
            pen.nib(nibPos[0], nibPos[1] + 0.04, nibPos[2], nibDir[0], 0, nibDir[2], { size: 1.05, kick: e.kick });
            const compA = -e.lb * 0.55 + 0.4;
            pen.nib(Math.cos(compA) * rOut, 0.04, -Math.sin(compA) * rOut, -Math.sin(compA), 0, -Math.cos(compA), { size: 0.86, kick: e.hat });
          },
          cam(e, P, c) {
            // Exact face-on orthographic patent-plate projection matching Act IV's flat orrery (baseDist = 9.08)!
            c.yaw = Math.sin(e.lt * 0.12) * 0.012;
            c.elev = 1.515;
            c.size = 5.55;
            c.persp = 0.02;
            c.ty = 0;
          },
          washes(e, P, out) {
            out.push([0.0, 0.0, 0.48 + 0.12 * e.bass * e.K, 0.28 + 0.12 * e.drop, 0]);
            out.push([-0.42, 0.04, 0.26, 0.18, 1]);
            out.push([0.42, -0.04, 0.26, 0.18, 1]);
          },
        },
      };

      // ---------------------------------------------------------------- journey state & continuous morphs
      function makeSpread(id, seedRand) {
        const r = seedRand || createRng(Math.floor(rand() * 4294967295));
        return { id, def: SP[id], P: SP[id].init(r), lt: 0, lb: 0, kicks: 0, snares: 0, snAt: -9, len: 5 + ((r() * 3) | 0) };
      }

      const J = {
        a: makeSpread(SPREADS[0], createRng('act3:init:0')),
        b: null, tr: null, hold: false,
        recent: [], lastM: '', usedM: {},
        morphLog: [],
      };
      let poseLift = null, poseMorph = null;

      function pickNextSpread() {
        let pool = SPREADS.filter((id) => id !== J.a.id && !J.recent.includes(id));
        if (!pool.length) pool = SPREADS.filter((id) => id !== J.a.id);
        const id = pool[(rand() * pool.length) | 0];
        J.recent.push(J.a.id);
        if (J.recent.length > 3) J.recent.shift();
        return id;
      }
      function pickMorph(big, home) {
        const src = home ? ['redraw', 'liftTurn', 'slideJoin', 'vortexBloom'] : big ? ['liftTurn', 'origamiFold', 'ribbonStream', 'vortexBloom'] : MORPHS;
        const pool = src.filter((k) => k !== J.lastM);
        let best = Infinity;
        for (const k of pool) best = Math.min(best, J.usedM[k] || 0);
        const fresh = pool.filter((k) => (J.usedM[k] || 0) <= best + 0.5);
        const k = fresh[(rand() * fresh.length) | 0];
        J.usedM[k] = (J.usedM[k] || 0) + 1;
        J.lastM = k;
        return k;
      }
      function startMorph(bps, big, home, tNow, forcedKind, forcedNextId) {
        const nextId = forcedNextId || pickNextSpread();
        const kind = forcedKind || pickMorph(big, home);
        J.b = makeSpread(nextId);
        const beats = big ? 4 : 6;
        const dur = clamp(beats / bps, 1.8, 4.6) * (home ? 1.45 : 1) / (ctx.settings.pace || 1);
        J.tr = { kind, p: 0, dur, ang: (rand() - 0.5) * 0.9, held: false, holdAge: 0, tension: 0, spinPhase: tNow * 2.0, startT: tNow };
        J.morphLog.push({ t: +tNow.toFixed(2), end: -1, beats, kind, a: J.a.id, b: nextId, held: false });
      }

      // ---- audio envelopes (weighted springs with distinct calm / build / drop / break energy!)
      const e = { lt: 0, lb: 0, kicks: 0, snares: 0, snPh: 1, bp: 0, K: 1, en: 0.45, bass: 0, mid: 0, high: 0, kick: 0, snare: 0, hat: 0, drop: 0, brk: 0, bld: 0, lift: 0.25, spec: null };
      let kickE = 0, snareE = 0, hatE = 0, wDrop = 0, wBreak = 0, wBuild = 0, liftE = 0.22, enE = 0.45;
      let secName = '', secAge = 0;

      // ---- camera matrices
      const camA = {}, camB = {}, cam = {};
      const VP = new Float32Array(16), Vm = new Float32Array(16), Pm = new Float32Array(16);
      function buildVP(c, asp) {
        const size = c.size * Math.max(1, 1.6 / asp);
        const fov = lerp(0.015, 0.96, clamp(c.persp));
        const D = size / Math.tan(fov / 2);
        const el = clamp(c.elev, 0.08, 1.52);
        const dx = Math.cos(el) * Math.sin(c.yaw), dy = Math.sin(el), dz = Math.cos(el) * Math.cos(c.yaw);
        const tx = c.tx || 0, ty = c.ty || 0.7 * liftE, tz = c.tz || 0;
        lookAt(Vm, tx + dx * D, ty + dy * D, tz + dz * D, tx, ty, tz, -dy * Math.sin(c.yaw), Math.cos(el), -dy * Math.cos(c.yaw));
        const reach = 18 + size * 1.4;
        perspective(Pm, fov, asp, Math.max(0.5, D - reach), D + reach + 8);
        mul(VP, Pm, Vm);
      }

      // ---- origami fold helper shared between strokes and solid paper faces
      function foldPtWith(px, py, pz, hingeC, hingeS, foldP) {
        const u = px * hingeC + pz * hingeS;
        const v = -px * hingeS + pz * hingeC;
        const ang = (u >= 0 ? 1 : -1) * foldP * PI * 0.42;
        const ru = Math.abs(u) * Math.cos(ang) * (u >= 0 ? 1 : -1);
        const ry = py + Math.abs(u) * Math.sin(Math.abs(ang)) * 0.96;
        return [ru * hingeC - v * hingeS, ry, ru * hingeS + v * hingeC];
      }

      // ---- combine pools A & B into instData through the active continuous transformation
      // Also emits morph-specific live nibs (redraw moving nib + eraser, ribbonStream active nibs) into penLive
      function emitToGpu(morphKind, mp, foldAng, tNow, drawFrac) {
        const nA = poolA.n, nB = poolB.n;
        let outN = 0;
        const push = (x0, y0, z0, x1, y1, z1, w, rev, a, kind, seed, wob) => {
          if (outN >= MAX_STROKES || a < 0.005 || rev < 0.005) return;
          const o = outN * 12;
          instData[o] = x0; instData[o + 1] = y0; instData[o + 2] = z0; instData[o + 3] = w;
          instData[o + 4] = x1; instData[o + 5] = y1; instData[o + 6] = z1; instData[o + 7] = rev;
          instData[o + 8] = a; instData[o + 9] = kind; instData[o + 10] = seed; instData[o + 11] = wob;
          outN++;
        };

        if (!morphKind) {
          if (drawFrac != null && drawFrac < 0.999) {
            const cursor = clamp(drawFrac) * poolA.totalLen;
            let tip = null, dir = null;
            for (let i = 0; i < nA; i++) {
              const s0 = poolA.s0[i], s1 = poolA.s1[i];
              if (s0 >= cursor) break;
              const segLen = Math.max(1e-4, s1 - s0);
              const u = s1 <= cursor ? 1 : clamp((cursor - s0) / segLen);
              if (u <= 0.004) continue;
              if (u < 0.996) {
                const x0 = poolA.x0[i], y0 = poolA.y0[i], z0 = poolA.z0[i];
                const x1 = poolA.x1[i], y1 = poolA.y1[i], z1 = poolA.z1[i];
                tip = [lerp(x0, x1, u), lerp(y0, y1, u), lerp(z0, z1, u)];
                dir = [x1 - x0, y1 - y0, z1 - z0];
              }
              push(poolA.x0[i], poolA.y0[i], poolA.z0[i], poolA.x1[i], poolA.y1[i], poolA.z1[i],
                poolA.w[i] * (u < 0.98 ? 1.16 : 1.0), poolA.rev[i] * u, poolA.a[i],
                (u < 0.98 && poolA.kind[i] === 0) ? 3 : poolA.kind[i], poolA.seed[i], poolA.wob[i]);
            }
            if (tip) penLive.nib(tip[0], tip[1], tip[2], dir[0], dir[1], dir[2], { size: 1.18, kick: e.kick });
            return outN;
          }
          for (let i = 0; i < nA; i++) {
            push(poolA.x0[i], poolA.y0[i], poolA.z0[i], poolA.x1[i], poolA.y1[i], poolA.z1[i],
              poolA.w[i], poolA.rev[i], poolA.a[i], poolA.kind[i], poolA.seed[i], poolA.wob[i]);
          }
          return outN;
        }

        const epG = ease5(mp);
        const snG = Math.sin(PI * epG);

        if (morphKind === 'redraw') {
          // True arc-length un-draw & re-draw: one moving eraser nib un-draws A continuously while one moving fountain-pen nib draws B continuously!
          const eraseFrac = 1 - ease(clamp(mp / 0.64));
          const eraseCursor = eraseFrac * poolA.totalLen;
          const trailA = Math.max(0.4, poolA.totalLen * 0.045);
          let eraseTip = null, eraseDir = null;
          if (eraseFrac > 0.002 && poolA.totalLen > 0) {
            for (let i = 0; i < nA; i++) {
              const s0 = poolA.s0[i], s1 = poolA.s1[i];
              if (s0 >= eraseCursor) break;
              const segLen = Math.max(1e-4, s1 - s0);
              const u = s1 <= eraseCursor ? 1 : clamp((eraseCursor - s0) / segLen);
              if (u <= 0.004) continue;
              const nearTip = clamp((eraseCursor - s1) / trailA);
              if (u < 0.996) {
                const x0 = poolA.x0[i], y0 = poolA.y0[i], z0 = poolA.z0[i];
                const x1 = poolA.x1[i], y1 = poolA.y1[i], z1 = poolA.z1[i];
                eraseTip = [lerp(x0, x1, u), lerp(y0, y1, u), lerp(z0, z1, u)];
                eraseDir = [x0 - x1, y0 - y1, z0 - z1];
              }
              push(poolA.x0[i], poolA.y0[i], poolA.z0[i], poolA.x1[i], poolA.y1[i], poolA.z1[i],
                poolA.w[i] * (0.78 + 0.22 * nearTip), poolA.rev[i] * u, poolA.a[i] * (0.48 + 0.52 * nearTip),
                (u < 0.98 || nearTip < 0.35) ? 1 : poolA.kind[i], poolA.seed[i], poolA.wob[i]);
            }
          }
          const drawFrac = ease(clamp((mp - 0.14) / 0.86));
          const drawCursor = drawFrac * poolB.totalLen;
          const trailB = Math.max(0.4, poolB.totalLen * 0.035);
          let drawTip = null, drawDir = null;
          if (drawFrac > 0.002 && poolB.totalLen > 0) {
            for (let i = 0; i < nB; i++) {
              const s0 = poolB.s0[i], s1 = poolB.s1[i];
              if (s0 >= drawCursor) break;
              const segLen = Math.max(1e-4, s1 - s0);
              const u = s1 <= drawCursor ? 1 : clamp((drawCursor - s0) / segLen);
              if (u <= 0.004) continue;
              const nearTip = clamp((drawCursor - s1) / trailB);
              if (u < 0.996) {
                const x0 = poolB.x0[i], y0 = poolB.y0[i], z0 = poolB.z0[i];
                const x1 = poolB.x1[i], y1 = poolB.y1[i], z1 = poolB.z1[i];
                drawTip = [lerp(x0, x1, u), lerp(y0, y1, u), lerp(z0, z1, u)];
                drawDir = [x1 - x0, y1 - y0, z1 - z0];
              }
              push(poolB.x0[i], poolB.y0[i], poolB.z0[i], poolB.x1[i], poolB.y1[i], poolB.z1[i],
                poolB.w[i] * (u < 0.98 ? 1.12 : 1.0), poolB.rev[i] * u, poolB.a[i],
                (u < 0.98 && poolB.kind[i] === 0) ? 3 : (nearTip < 0.12 && poolB.kind[i] === 0 ? 0 : poolB.kind[i]),
                poolB.seed[i], poolB.wob[i]);
            }
          }
          if (eraseTip) penLive.nib(eraseTip[0], eraseTip[1], eraseTip[2], eraseDir[0], eraseDir[1], eraseDir[2], { eraser: true, size: 1.05 });
          if (drawTip) penLive.nib(drawTip[0], drawTip[1], drawTip[2], drawDir[0], drawDir[1], drawDir[2], { size: 1.15, kick: e.kick });
          return outN;
        }

        if (morphKind === 'liftTurn') {
          const spinA = epG * PI * 0.62;
          const spinB = -(1 - epG) * PI * 0.62;
          const liftY = snG * 1.55;
          const keepA = 1 - ease5(clamp((mp - 0.22) / 0.56));
          const keepB = ease5(clamp((mp - 0.22) / 0.56));
          for (let i = 0; i < nA; i++) {
            if (keepA <= 0.01) break;
            const p0 = rotY([poolA.x0[i], poolA.y0[i] + liftY, poolA.z0[i]], spinA);
            const p1 = rotY([poolA.x1[i], poolA.y1[i] + liftY, poolA.z1[i]], spinA);
            push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2],
              poolA.w[i], poolA.rev[i] * clamp(keepA * 1.4), poolA.a[i] * keepA,
              keepA < 0.45 ? 1 : poolA.kind[i], poolA.seed[i], poolA.wob[i]);
          }
          for (let i = 0; i < nB; i++) {
            if (keepB <= 0.01) break;
            const p0 = rotY([poolB.x0[i], poolB.y0[i] + liftY, poolB.z0[i]], spinB);
            const p1 = rotY([poolB.x1[i], poolB.y1[i] + liftY, poolB.z1[i]], spinB);
            push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2],
              poolB.w[i], poolB.rev[i] * clamp(keepB * 1.4), poolB.a[i] * keepB,
              keepB < 0.35 ? 1 : poolB.kind[i], poolB.seed[i], poolB.wob[i]);
          }
          // Active drafting nib sweeping along the rotating 3D silhouette
          const na = epG * TAU + 0.6;
          penLive.nib(Math.cos(na) * 2.5, 1.4 + liftY * 0.7, Math.sin(na) * 2.5, -Math.sin(na), 0.2, Math.cos(na), { size: 1.05, kick: e.kick });
          return outN;
        }

        if (morphKind === 'origamiFold') {
          const hingeC = Math.cos(foldAng), hingeS = Math.sin(foldAng);
          const foldP = Math.sin(PI * ease(mp));
          const keepA = 1 - ease5(clamp((mp - 0.25) / 0.5));
          const keepB = ease5(clamp((mp - 0.25) / 0.5));
          for (let i = 0; i < nA; i++) {
            if (keepA <= 0.01) break;
            const q0 = foldPtWith(poolA.x0[i], poolA.y0[i], poolA.z0[i], hingeC, hingeS, foldP);
            const q1 = foldPtWith(poolA.x1[i], poolA.y1[i], poolA.z1[i], hingeC, hingeS, foldP);
            push(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], poolA.w[i], poolA.rev[i], poolA.a[i] * keepA, poolA.kind[i], poolA.seed[i], poolA.wob[i]);
          }
          for (let i = 0; i < nB; i++) {
            if (keepB <= 0.01) break;
            const q0 = foldPtWith(poolB.x0[i], poolB.y0[i], poolB.z0[i], hingeC, hingeS, foldP);
            const q1 = foldPtWith(poolB.x1[i], poolB.y1[i], poolB.z1[i], hingeC, hingeS, foldP);
            push(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], poolB.w[i], poolB.rev[i], poolB.a[i] * keepB, poolB.kind[i], poolB.seed[i], poolB.wob[i]);
          }
          // Nib scoring right along the diagonal paper fold crease
          const cu = lerp(-3.6, 3.6, mp);
          penLive.nib(-cu * hingeS, 0.12 + foldP * 0.3, cu * hingeC, -hingeS, 0, hingeC, { size: 1.05, kick: e.kick });
          return outN;
        }

        if (morphKind === 'vortexBloom') {
          const pull = Math.pow(snG, 1.05);
          const rotA = epG * PI * 1.35;
          const rotB = -(1 - epG) * PI * 1.35;
          const sc = 1 - pull * 0.55;
          const keepA = 1 - ease5(clamp((mp - 0.25) / 0.5));
          const keepB = ease5(clamp((mp - 0.25) / 0.5));
          for (let i = 0; i < nA; i++) {
            if (keepA <= 0.01) break;
            const r0 = Math.hypot(poolA.x0[i], poolA.z0[i]);
            const p0 = rotY([poolA.x0[i] * sc, poolA.y0[i] * (1 - pull * 0.3), poolA.z0[i] * sc], rotA + pull * r0 * 0.28);
            const p1 = rotY([poolA.x1[i] * sc, poolA.y1[i] * (1 - pull * 0.3), poolA.z1[i] * sc], rotA + pull * r0 * 0.28);
            push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], poolA.w[i], poolA.rev[i], poolA.a[i] * keepA, poolA.kind[i], poolA.seed[i], poolA.wob[i] * (1 + pull * 0.4));
          }
          for (let i = 0; i < nB; i++) {
            if (keepB <= 0.01) break;
            const r0 = Math.hypot(poolB.x0[i], poolB.z0[i]);
            const p0 = rotY([poolB.x0[i] * sc, poolB.y0[i] * (1 - pull * 0.3), poolB.z0[i] * sc], rotB - pull * r0 * 0.28);
            const p1 = rotY([poolB.x1[i] * sc, poolB.y1[i] * (1 - pull * 0.3), poolB.z1[i] * sc], rotB - pull * r0 * 0.28);
            push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], poolB.w[i], poolB.rev[i], poolB.a[i] * keepB, poolB.kind[i], poolB.seed[i], poolB.wob[i] * (1 + pull * 0.4));
          }
          const va = rotA * 1.4;
          const vr = 2.6 * (1 - pull * 0.5);
          penLive.nib(Math.cos(va) * vr, 0.8 + pull * 0.6, Math.sin(va) * vr, -Math.sin(va), 0, Math.cos(va), { size: 1.02, kick: e.kick });
          return outN;
        }

        // ribbonStream & slideJoin: unified 1-to-1 stroke stream morphs
        const count = Math.min(MAX_STROKES - 96, Math.max(nA, nB));
        const ten = (J.tr && morphKind === 'ribbonStream') ? clamp(J.tr.tension || 0) : 0;
        const spinP = (J.tr && morphKind === 'ribbonStream') ? (J.tr.spinPhase || tNow * 2.0) : tNow * 2.0;
        const tiltX = ten * 0.86;
        const tiltZ = ten * 0.42 * Math.sin(spinP * 0.16 + 0.5);
        const tiltPt = (pt) => rotZ(rotX(pt, tiltX), tiltZ);

        for (let i = 0; i < count; i++) {
          const hasA = i < nA, hasB = i < nB;
          const ia = hasA ? i : (i % Math.max(1, nA));
          const ib = hasB ? i : (i % Math.max(1, nB));
          const ax0 = poolA.x0[ia], ay0 = poolA.y0[ia], az0 = poolA.z0[ia];
          const ax1 = poolA.x1[ia], ay1 = poolA.y1[ia], az1 = poolA.z1[ia];
          const bx0 = poolB.x0[ib], by0 = poolB.y0[ib], bz0 = poolB.z0[ib];
          const bx1 = poolB.x1[ib], by1 = poolB.y1[ib], bz1 = poolB.z1[ib];
          const ord = hasA ? poolA.order[ia] : poolB.order[ib];
          const stagger = clamp((mp * 1.35) - (ord % 1) * 0.35);
          const ep = ease5(stagger);
          const sn = Math.sin(PI * ep);

          if (morphKind === 'ribbonStream') {
            // Escalating 3-strand calligraphic spiral ribbons: radius widens, 3D tilt grows, coils tighten & accelerate!
            const strand = i % 3;
            const tPos = i / Math.max(1, count);
            const coilTurns = lerp(2.2, 4.4, ten);
            const ang0 = tPos * TAU * coilTurns + strand * (TAU / 3) + mp * TAU * 1.4 + spinP * (1.0 + strand * 0.18);
            const ang1 = ang0 + lerp(0.32, 0.64, ten);
            const radBase = lerp(1.55, 3.45, ten) + strand * lerp(0.84, 0.34, ten);
            const wobbleAmp = lerp(0.36, 0.18, ten); // ribbons tighten tauter as tension peaks!
            const rad0 = radBase + Math.sin(ang0 * 2 + ten * 4) * wobbleAmp;
            const rad1 = radBase + Math.sin(ang1 * 2 + ten * 4) * wobbleAmp;
            const yBase = 0.85 + strand * lerp(0.55, 0.25, ten) + ten * 0.55;
            const q0 = tiltPt([Math.cos(ang0) * rad0, yBase + Math.sin(ang0 * 3) * lerp(0.42, 0.24, ten), Math.sin(ang0) * rad0]);
            const q1 = tiltPt([Math.cos(ang1) * rad1, yBase + Math.sin(ang1 * 3) * lerp(0.42, 0.24, ten), Math.sin(ang1) * rad1]);
            const x0 = lerp(lerp(ax0, bx0, ep), q0[0], sn);
            const y0 = lerp(lerp(ay0, by0, ep), q0[1], sn);
            const z0 = lerp(lerp(az0, bz0, ep), q0[2], sn);
            const x1 = lerp(lerp(ax1, bx1, ep), q1[0], sn);
            const y1 = lerp(lerp(ay1, by1, ep), q1[1], sn);
            const z1 = lerp(lerp(az1, bz1, ep), q1[2], sn);
            const wBoost = (1 + sn * (0.28 + 0.35 * ten)) * (strand === 0 ? 1.15 : lerp(1.0, 0.82, ten));
            push(x0, y0, z0, x1, y1, z1,
              lerp(poolA.w[ia], poolB.w[ib], ep) * wBoost,
              lerp(poolA.rev[ia], poolB.rev[ib], ep),
              lerp(hasA ? poolA.a[ia] : 0, hasB ? poolB.a[ib] : 0, ep),
              strand === 0 && sn > 0.45 ? 3 : (ep < 0.5 ? poolA.kind[ia] : poolB.kind[ib]),
              ep < 0.5 ? poolA.seed[ia] : poolB.seed[ib], lerp(1.15, 0.65, ten));
          } else {
            // slideJoin: crisp architectural T-square X-then-Z drafting glide
            const ex = ease5(clamp(stagger * 1.6));
            const ez = ease5(clamp((stagger - 0.3) * 1.55));
            push(lerp(ax0, bx0, ex), lerp(ay0, by0, ez), lerp(az0, bz0, ez),
              lerp(ax1, bx1, ex), lerp(ay1, by1, ez), lerp(az1, bz1, ez),
              lerp(poolA.w[ia], poolB.w[ib], ep), lerp(poolA.rev[ia], poolB.rev[ib], ep),
              lerp(hasA ? poolA.a[ia] : 0, hasB ? poolB.a[ib] : 0, ep),
              ep < 0.5 ? poolA.kind[ia] : poolB.kind[ib],
              ep < 0.5 ? poolA.seed[ia] : poolB.seed[ib], lerp(poolA.wob[ia], poolB.wob[ib], ep));
          }
        }

        // Multiplying construction lines & riding nibs during escalating ribbonStream build!
        if (morphKind === 'ribbonStream' && snG > 0.15) {
          const guideAmt = snG * (0.35 + 0.65 * ten);
          const nGuides = Math.round(4 + ten * 20);
          const outerR = lerp(2.6, 4.8, ten);
          const innerR = lerp(1.2, 2.5, ten);
          for (let g = 0; g < nGuides; g++) {
            const a = (g / nGuides) * TAU + spinP * 0.35;
            const p0 = tiltPt([Math.cos(a) * innerR, 0.6 + ten * 0.6, Math.sin(a) * innerR]);
            const p1 = tiltPt([Math.cos(a + 0.55) * outerR, 1.1 + ten * 0.8, Math.sin(a + 0.55) * outerR]);
            push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.95 + ten * 0.55, 1, guideAmt * (g % 3 === 0 ? 0.82 : 0.52), g % 4 === 0 && ten > 0.4 ? 3 : 1, 80 + g * 1.9, 0.6);
          }
          // Tilted concentric drafting compass arcs that multiply with tension
          const ringCount = 1 + Math.floor(ten * 2.5);
          for (let rc = 0; rc < ringCount; rc++) {
            const rr = lerp(2.0, 4.3, ten) - rc * 0.72;
            const segs = 16;
            for (let k = 0; k < segs; k++) {
              const a0 = spinP * (rc % 2 ? -0.4 : 0.4) + (k / segs) * TAU;
              const a1 = a0 + TAU / segs;
              const q0 = tiltPt([Math.cos(a0) * rr, 0.9 + rc * 0.35, Math.sin(a0) * rr]);
              const q1 = tiltPt([Math.cos(a1) * rr, 0.9 + rc * 0.35, Math.sin(a1) * rr]);
              push(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], 1.05, 1, guideAmt * 0.46, 1, 200 + rc * 20 + k, 0.7);
            }
          }
          // 2 fountain-pen nibs whipping along the leading edge of the ribbon vortex!
          for (let k = 0; k < 2; k++) {
            const na = spinP * (1.0 + k * 0.25) + k * PI;
            const nr = lerp(1.75, 3.65, ten) + k * 0.35;
            const np = tiltPt([Math.cos(na) * nr, 1.0 + ten * 0.55, Math.sin(na) * nr]);
            const nd = tiltPt([-Math.sin(na), 0.1, Math.cos(na)]);
            penLive.nib(np[0], np[1], np[2], nd[0], nd[1], nd[2], { size: 1.02 + 0.22 * ten, kick: e.kick });
          }
        } else if (morphKind === 'slideJoin') {
          const sx = lerp(-3.2, 3.2, epG);
          penLive.nib(sx, 0.35 + liftE * 0.8, Math.sin(epG * PI) * 1.4, 1, 0, 0.3, { size: 1.02, kick: e.kick });
        }
        return outN;
      }

      // ---- pack solid paper-coloured faces into faceVerts with matching morph transform
      function emitFacesToGpu(morphKind, mp, foldAng, solidAmt) {
        if (solidAmt <= 0.01) return { count: 0, alpha: 0 };
        let vOut = 0;
        const pushTri = (a, b, c, tint) => {
          if (vOut + 3 > MAX_FACES * 3) return;
          const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
          const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
          let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
          for (const p of [a, b, c]) {
            const o = vOut * 7;
            faceVerts[o] = p[0]; faceVerts[o + 1] = p[1]; faceVerts[o + 2] = p[2];
            faceVerts[o + 3] = nx; faceVerts[o + 4] = ny; faceVerts[o + 5] = nz;
            faceVerts[o + 6] = tint;
            vOut++;
          }
        };
        const emitPool = (fp, xform) => {
          for (let i = 0; i < fp.n; i++) {
            const o = i * 9;
            const a = xform(fp.v[o], fp.v[o + 1], fp.v[o + 2]);
            const b = xform(fp.v[o + 3], fp.v[o + 4], fp.v[o + 5]);
            const c = xform(fp.v[o + 6], fp.v[o + 7], fp.v[o + 8]);
            pushTri(a, b, c, fp.tint[i]);
          }
        };

        if (!morphKind) {
          emitPool(faceA, (x, y, z) => [x, y, z]);
          return { count: vOut, alpha: solidAmt };
        }

        const epG = ease5(mp);
        const snG = Math.sin(PI * epG);
        if (morphKind === 'liftTurn') {
          const liftY = snG * 1.55;
          if (mp < 0.5) {
            const fade = 1 - ease5(clamp((mp - 0.28) / 0.22));
            if (fade > 0.01) {
              const spinA = epG * PI * 0.62;
              emitPool(faceA, (x, y, z) => rotY([x, y + liftY, z], spinA));
              return { count: vOut, alpha: solidAmt * fade };
            }
          } else {
            const fade = ease5(clamp((mp - 0.50) / 0.22));
            if (fade > 0.01) {
              const spinB = -(1 - epG) * PI * 0.62;
              emitPool(faceB, (x, y, z) => rotY([x, y + liftY, z], spinB));
              return { count: vOut, alpha: solidAmt * fade };
            }
          }
          return { count: 0, alpha: 0 };
        }
        if (morphKind === 'origamiFold') {
          const hingeC = Math.cos(foldAng), hingeS = Math.sin(foldAng);
          const foldP = Math.sin(PI * ease(mp));
          if (mp < 0.5) {
            const fade = 1 - ease5(clamp((mp - 0.28) / 0.22));
            if (fade > 0.01) {
              emitPool(faceA, (x, y, z) => foldPtWith(x, y, z, hingeC, hingeS, foldP));
              return { count: vOut, alpha: solidAmt * fade };
            }
          } else {
            const fade = ease5(clamp((mp - 0.50) / 0.22));
            if (fade > 0.01) {
              emitPool(faceB, (x, y, z) => foldPtWith(x, y, z, hingeC, hingeS, foldP));
              return { count: vOut, alpha: solidAmt * fade };
            }
          }
          return { count: 0, alpha: 0 };
        }
        if (morphKind === 'vortexBloom') {
          const pull = Math.pow(snG, 1.05);
          const sc = 1 - pull * 0.55;
          if (mp < 0.45) {
            const fade = 1 - ease5(clamp((mp - 0.15) / 0.30));
            if (fade > 0.01) {
              const rotA = epG * PI * 1.35;
              emitPool(faceA, (x, y, z) => rotY([x * sc, y * (1 - pull * 0.3), z * sc], rotA + pull * Math.hypot(x, z) * 0.28));
              return { count: vOut, alpha: solidAmt * fade };
            }
          } else if (mp > 0.55) {
            const fade = ease5(clamp((mp - 0.55) / 0.30));
            if (fade > 0.01) {
              const rotB = -(1 - epG) * PI * 1.35;
              emitPool(faceB, (x, y, z) => rotY([x * sc, y * (1 - pull * 0.3), z * sc], rotB - pull * Math.hypot(x, z) * 0.28));
              return { count: vOut, alpha: solidAmt * fade };
            }
          }
          return { count: 0, alpha: 0 };
        }
        // redraw, ribbonStream, slideJoin: faces smoothly dissolve into pure line art during morph, then solidify into B
        if (mp < 0.30) {
          const fade = 1 - ease(clamp(mp / 0.30));
          if (fade > 0.01) {
            emitPool(faceA, (x, y, z) => [x, y, z]);
            return { count: vOut, alpha: solidAmt * fade };
          }
        } else if (mp > 0.70) {
          const fade = ease(clamp((mp - 0.70) / 0.30));
          if (fade > 0.01) {
            emitPool(faceB, (x, y, z) => [x, y, z]);
            return { count: vOut, alpha: solidAmt * fade };
          }
        }
        return { count: 0, alpha: 0 };
      }

      // ---- pack foreground fountain-pen nibs + drop kick ink splatters into nibInstData
      function emitNibsAndSplatters(morphKind, useLiveNibs) {
        let outN = 0;
        const pushNib = (x0, y0, z0, x1, y1, z1, w, rev, a, kind, seed, wob) => {
          if (outN >= MAX_NIB_STROKES || a < 0.005 || rev < 0.005) return;
          const o = outN * 12;
          nibInstData[o] = x0; nibInstData[o + 1] = y0; nibInstData[o + 2] = z0; nibInstData[o + 3] = w;
          nibInstData[o + 4] = x1; nibInstData[o + 5] = y1; nibInstData[o + 6] = z1; nibInstData[o + 7] = rev;
          nibInstData[o + 8] = a; nibInstData[o + 9] = kind; nibInstData[o + 10] = seed; nibInstData[o + 11] = wob;
          outN++;
        };
        const src = (morphKind || useLiveNibs) ? nibPoolLive : nibPoolA;
        for (let i = 0; i < src.n; i++) {
          pushNib(src.x0[i], src.y0[i], src.z0[i], src.x1[i], src.y1[i], src.z1[i],
            src.w[i], src.rev[i], src.a[i], src.kind[i], src.seed[i], src.wob[i]);
        }
        // Authentic dip-pen ink splatter droplets & directional flick arcs on kicks (never a symmetric star!)
        for (let s = 0; s < splatters.length; s++) {
          const sp = splatters[s];
          if (sp.age >= sp.life) continue;
          const p = sp.age / sp.life;
          const fade = (1 - p) * (1 - p);
          const baseAng = hash(sp.seed * 1.3) * TAU;
          const spreadR = 0.35 + ease(p) * (1.85 + sp.strength * 1.25);
          for (let k = 0; k < sp.count; k++) {
            // Directional pen-flick fan (~130 deg cone) with organic droplet sizes & scattered distances
            const fan = (hash(sp.seed + k * 3.1) - 0.5) * 2.3;
            const ang = baseAng + fan;
            const r0 = spreadR * (0.28 + 0.85 * hash(sp.seed + k * 5.7));
            const len = (0.04 + 0.14 * (1 - p)) * (0.5 + 0.9 * hash(sp.seed + k * 2.3));
            const cx = Math.cos(ang), cz = Math.sin(ang);
            const x0 = sp.x + cx * r0, y0 = Math.max(0.03, sp.y * (1 - p * 0.45)), z0 = sp.z + cz * r0;
            const x1 = x0 + cx * len, y1 = y0, z1 = z0 + cz * len;
            const dropW = (1.1 + 1.35 * hash(sp.seed + k * 9.1)) * (0.7 + 0.45 * sp.strength);
            pushNib(x0, y0, z0, x1, y1, z1, dropW, 1, 0.88 * fade, k % 3 === 0 ? 3 : 0, sp.seed + k * 1.7, 0.5);
          }
        }
        return outN;
      }

      // ---------------------------------------------------------------- public instance
      let lastPhase = 0, entryIdx = 0;
      const ENTRY_SPREADS = ['stairs', 'mobius'];
      const EXIT_SPREADS = ['gears'];
      return {
        stats,
        getMorphs() { return J.morphLog.slice(); },
        trace() { return J.morphLog.slice(); },
        isMorphing() { return !!J.tr; },
        isReadyForExit(kind) {
          if (kind === '3to4') return J.a.id === EXIT_SPREADS[0] && !J.tr;
          return !J.tr;
        },
        prepareHandoff(kind, role) {
          if (kind === '2to3' && role === 'in') {
            const id = ENTRY_SPREADS[entryIdx++ % ENTRY_SPREADS.length];
            J.a = makeSpread(id, createRng('act3:entry:' + id + ':' + entryIdx));
            J.a.lb = 0; J.a.lt = 0; J.b = null; J.tr = null; J.hold = false;
            poseLift = null; poseMorph = null; liftE = 0.06;
          } else if (kind === '3to4' && role === 'out') {
            if (J.a.id !== EXIT_SPREADS[0]) {
              J.a = makeSpread(EXIT_SPREADS[0], createRng('act3:exit:gears'));
              J.a.lb = 12; J.a.lt = 6;
            }
            J.b = null; J.tr = null; J.hold = false;
            poseLift = null; poseMorph = null;
          }
        },

        resize(w, h) { W = w; H = h; sizeTargets(); },

        // Deterministic screenshot hook: pose({ a, at, b, tr, p, lift, tension })
        pose(spec) {
          if (!spec) { J.hold = false; poseLift = null; poseMorph = null; return; }
          J.a = makeSpread(spec.a, createRng('act3:' + spec.a + ':' + (spec.seed || 1)));
          J.a.lb = spec.at || 0; J.a.lt = (spec.at || 0) / 2; J.a.kicks = Math.floor(spec.at || 0);
          J.b = null; J.tr = null; J.hold = true;
          poseLift = spec.lift != null ? spec.lift : null;
          poseMorph = null;
          if (spec.b) {
            J.b = makeSpread(spec.b, createRng('act3:' + spec.b + ':' + (spec.seed || 1)));
            J.b.lb = spec.bAt || 6; J.b.lt = (spec.bAt || 6) / 2; J.b.kicks = Math.floor(spec.bAt || 6);
            J.tr = {
              kind: spec.tr || 'liftTurn', p: spec.p != null ? spec.p : 0.5, dur: 1e9, ang: 0.45,
              held: !!spec.held, holdAge: (spec.tension || 0) * 4.8, tension: spec.tension || 0,
              spinPhase: (spec.at || 8) * 1.8, startT: 0,
            };
            poseMorph = J.tr;
          }
        },

        frame(audio, t, dt, opts) {
          if (ctx.quality !== lastQ) sizeTargets();
          syncPalette();
          const outFbo = opts && opts.outFbo ? opts.outFbo : null;
          const outW = (opts && opts.outW) || W, outH = (opts && opts.outH) || H;
          const ho = opts && opts.handoff ? opts.handoff : null;
          const prepareExit = opts && opts.prepareExit ? opts.prepareExit : null;
          const suppressMorph = !!(opts && opts.suppressMorph) || !!ho;
          const hoIn23 = ho && ho.kind === '2to3' && ho.role === 'in' ? clamp(ho.p) : -1;
          const hoOut34 = ho && ho.kind === '3to4' && ho.role === 'out' ? clamp(ho.p) : -1;
          const mode = ctx.mode, q = ctx.quality, home = mode === 'home';
          const K = ctx.intensity * (home ? 0.50 : 1);
          e.K = K;

          // Adaptive resolution
          if (!outFbo && t - dynAt > 1.2) {
            dynAt = t;
            const ms = ctx.frameMs;
            const nd = ms > 21 ? Math.max(0.6, dyn * 0.9) : ms < 14 && dyn < 1 ? Math.min(1, dyn * 1.05) : dyn;
            if (nd !== dyn) { dyn = nd; sizeTargets(); }
          }

          // Section & musical energy envelopes (calm is serene; build escalates; drop is ≥2x energetic; break is quietest)
          if (audio.section !== secName) { secName = audio.section; secAge = 0; }
          secAge += dt;
          if (audio.drop && !home) wDrop = 1;
          const ez = 1 - Math.exp(-dt * 2.6);
          wDrop += ((secName === 'drop' && !home ? 1 : 0) - wDrop) * ez;
          wBreak += ((secName === 'break' ? 1 : 0) - wBreak) * ez;
          wBuild += ((secName === 'build' ? 1 : 0) - wBuild) * ez;

          const targetEn = home ? 0.42 : (secName === 'drop' ? 1.65 : secName === 'build' ? 0.48 + 0.72 * Math.min(1, secAge / 15) : secName === 'break' ? 0.16 : 0.40);
          if (audio.drop && !home) enE = 1.65;
          else enE += (targetEn - enE) * (1 - Math.exp(-dt * 3.2));

          if (audio.kick.hit) {
            const kScale = home ? 0.42 : (0.42 + 0.96 * wDrop + 0.30 * wBuild - 0.24 * wBreak);
            kickE = Math.max(kickE, (0.60 + 0.42 * audio.kick.strength) * kScale);
            // Watercolour blooms & ink splatters scale dramatically with section energy
            if (!home && (wDrop > 0.35 || (wBuild > 0.55 && J.a.kicks % 2 === 0))) {
              const ang = (J.a.kicks * 2.39996) % TAU;
              const rad = 0.22 + hash(J.a.kicks * 1.7) * 0.46;
              triggerSplash(Math.cos(ang) * rad, Math.sin(ang) * rad * 0.65, audio.kick.strength * (wDrop > 0.35 ? 1.28 : 0.75), J.a.kicks % 3);
              if (wDrop > 0.35) {
                const spA = (J.a.kicks * 1.618) * TAU;
                const spR = 1.1 + hash(J.a.kicks * 3.3) * 1.4;
                triggerSplatter(Math.cos(spA) * spR, 0.9 + liftE * 1.1, Math.sin(spA) * spR, 0.85 + 0.5 * audio.kick.strength, 10);
              }
            } else if (!home && secName === 'calm' && J.a.kicks % 4 === 0) {
              const ang = (J.a.kicks * 2.39996) % TAU;
              triggerSplash(Math.cos(ang) * 0.32, Math.sin(ang) * 0.22, audio.kick.strength * 0.45, J.a.kicks % 3);
            }
          }
          if (audio.snare.hit) {
            const sScale = home ? 0.45 : (0.48 + 0.72 * wDrop + 0.25 * wBuild - 0.25 * wBreak);
            snareE = Math.max(snareE, (0.62 + 0.38 * audio.snare.strength) * sScale);
          }
          if (audio.hat.hit) {
            const hScale = home ? 0.45 : (0.50 + 0.70 * wDrop + 0.28 * wBuild - 0.30 * wBreak);
            hatE = Math.max(hatE, (0.55 + 0.45 * audio.hat.strength) * hScale);
          }
          kickE *= Math.exp(-dt * (7.2 + 1.2 * wDrop));
          snareE *= Math.exp(-dt * 8.5);
          hatE *= Math.exp(-dt * 12.0);

          // 2D <-> 3D lift state: flat sketchbook during calm/break, rising through build, full solid 3D stand-up on drop!
          let targetLift = home ? 0.22 : (secName === 'drop' ? 0.98 : secName === 'build' ? 0.28 + 0.54 * Math.min(1, secAge / 14) : secName === 'break' ? 0.06 : 0.22 + 0.10 * Math.sin(t * 0.24));
          if (J.tr && J.tr.kind === 'liftTurn') targetLift = Math.max(targetLift, Math.sin(PI * J.tr.p));
          if (J.tr && J.tr.kind === 'origamiFold') targetLift = Math.max(targetLift, 0.78 * Math.sin(PI * J.tr.p));
          if (J.tr && J.tr.kind === 'ribbonStream' && J.tr.held) targetLift = Math.max(targetLift, 0.45 + 0.45 * (J.tr.tension || 0));
          if (poseLift != null) liftE = poseLift;
          else if (hoIn23 >= 0) liftE = lerp(0.06, 0.22, ease(hoIn23));
          else if (hoOut34 >= 0) liftE = lerp(liftE, 0.0, ease(clamp(hoOut34 / 0.25)));
          else if (J.a.id === 'gears' && !J.tr) liftE += (0.0 - liftE) * (1 - Math.exp(-dt * 4.5));
          else liftE += (targetLift - liftE) * (1 - Math.exp(-dt * (audio.drop ? 11.0 : 3.2)));

          e.bass = audio.bass; e.mid = audio.mid; e.high = audio.high;
          e.kick = kickE; e.snare = snareE; e.hat = hatE;
          e.drop = wDrop; e.brk = wBreak; e.bld = wBuild; e.bp = audio.beatPhase;
          e.lift = clamp(liftE); e.en = enE; e.spec = audio.spectrum;

          // Clocks (drop drives a noticeably brisker draughtsman tempo while calm stays measured)
          const pace = (ctx.settings.pace || 1) * (home ? 0.65 : 1);
          const bps = (audio.bpm > 0 ? audio.bpm / 60 : 0.5) * pace * (1 - 0.38 * wBreak);
          const ltRate = 1 + 0.55 * wDrop - 0.40 * wBreak;
          for (const s of [J.a, J.b]) {
            if (!s) continue;
            s.lt += dt * ltRate; s.lb += dt * bps;
            if (audio.kick.hit) s.kicks++;
            if (audio.snare.hit && t - s.snAt > 0.38) { s.snares++; s.snAt = t; }
          }

          // Journey & continuous transformation scheduler
          const barEdge = audio.bpm > 0 ? audio.barPhase < lastPhase - 0.5 : Math.floor(J.a.lb / 4) !== Math.floor((J.a.lb - dt * bps) / 4);
          lastPhase = audio.barPhase;

          if (!J.tr && !J.hold && !ho && prepareExit === '3to4' && J.a.id !== EXIT_SPREADS[0]) {
            if (barEdge || J.a.lb > 4) startMorph(bps, false, home, t, 'redraw', EXIT_SPREADS[0]);
          } else if (!J.tr && !J.hold && !suppressMorph && !(prepareExit === '3to4' && J.a.id === EXIT_SPREADS[0])) {
            if (audio.drop && !home) {
              startMorph(bps, true, home, t, 'liftTurn');
              triggerSplash(0, 0, 1.45, 0);
              triggerSplatter(0, 1.4, 0, 1.4, 16);
            } else if (secName === 'build' && secAge > 10.5 && J.a.lb > 5 && !home) {
              // Start a ribbonStream near the end of build and escalate tension continuously until drop releases it!
              startMorph(bps, true, home, t, 'ribbonStream');
              J.tr.held = true;
              J.tr.holdAge = 0;
              J.tr.tension = 0;
              if (J.morphLog.length) J.morphLog[J.morphLog.length - 1].held = true;
            } else if (barEdge && J.a.lb / 4 >= J.a.len * (home ? 1.8 : 1)) {
              startMorph(bps, secName === 'drop', home, t);
            }
          }
          if (J.tr && !J.hold) {
            const ten = J.tr.tension || 0;
            J.tr.spinPhase = (J.tr.spinPhase || t * 2.0) + dt * (2.2 + 8.0 * ten * ten);
            if (J.tr.held && secName === 'build') {
              // Escalate held tension smoothly across the build toward 1.0 before drop hits!
              J.tr.holdAge = (J.tr.holdAge || 0) + dt;
              J.tr.tension = clamp(J.tr.holdAge / 4.8);
              J.tr.p += (0.48 - J.tr.p) * Math.min(1, dt * 2.4);
            } else {
              if (J.tr.held) {
                // Decisive first-frame drop release impulse (zero tension snap!)
                J.tr.held = false;
                J.tr.dur = clamp(1.5 / bps, 0.72, 1.2);
                J.tr.p = Math.min(0.92, J.tr.p + 0.11);
                triggerSplash(0, 0, 1.5, 0);
                triggerSplatter(0, 1.5, 0, 1.45, 16);
              }
              J.tr.tension = (J.tr.tension || 0) * Math.exp(-dt * 2.4);
              J.tr.p += dt / J.tr.dur * (audio.drop ? 3.5 : 1);
              if (J.tr.p >= 1) {
                if (J.morphLog.length) J.morphLog[J.morphLog.length - 1].end = +t.toFixed(2);
                J.a = J.b; J.b = null; J.tr = null;
              }
            }
          }

          // Update watercolour splashes & ink splatters
          for (const sp of splashes) {
            if (sp.alpha <= 0.002) continue;
            sp.r += (sp.targetR - sp.r) * Math.min(1, dt * 4.8);
            sp.alpha *= Math.exp(-dt * (0.46 + wBreak * 0.25));
          }
          for (const sp of splatters) {
            if (sp.age < sp.life) sp.age += dt;
          }

          // Emit spread A (and spread B if mid-transformation)
          penA.reset();
          penLive.reset();
          e.lt = J.a.lt; e.lb = J.a.lb; e.kicks = J.a.kicks; e.snares = J.a.snares; e.snPh = clamp((t - J.a.snAt) * 2.4);
          camA.ty = undefined;
          J.a.def.build(penA, e, J.a.P);
          J.a.def.cam(e, J.a.P, camA);

          const washesA = [], washesB = [];
          J.a.def.washes(e, J.a.P, washesA);

          const tr = J.tr;
          let morphKind = '', mp = 0, foldAmt = 0, foldAng = 0.45;
          if (tr && J.b) {
            penB.reset();
            e.lt = J.b.lt; e.lb = J.b.lb; e.kicks = J.b.kicks; e.snares = J.b.snares; e.snPh = clamp((t - J.b.snAt) * 2.4);
            camB.ty = undefined;
            J.b.def.build(penB, e, J.b.P);
            J.b.def.cam(e, J.b.P, camB);
            J.b.def.washes(e, J.b.P, washesB);
            morphKind = tr.kind; mp = clamp(tr.p); foldAng = tr.ang;
            const ep = ease5(mp);
            cam.yaw = lerp(camA.yaw, camB.yaw, ep);
            cam.elev = lerp(camA.elev, camB.elev, ep);
            cam.size = lerp(camA.size, camB.size, ep) * (1 + 0.08 * Math.sin(PI * mp));
            cam.persp = lerp(camA.persp, camB.persp, ep);
            if (morphKind === 'origamiFold') foldAmt = Math.sin(PI * ease(mp));
            if (morphKind === 'ribbonStream' && tr.tension > 0.01) {
              // Camera escalates tilt & draws closer as held build tension peaks
              cam.yaw += tr.tension * 0.45;
              cam.elev = clamp(cam.elev - tr.tension * 0.28, 0.28, 1.45);
              cam.size *= (1 - tr.tension * 0.14);
            }
          } else {
            cam.yaw = camA.yaw; cam.elev = camA.elev; cam.size = camA.size; cam.persp = camA.persp;
          }

          // Desk-camera drift: serene & slow in calm/break, livelier 3D architectural sweep in drop!
          const isGearStudy = J.a.id === 'gears' && !tr;
          const driftAmp = (0.65 + 1.35 * wDrop - 0.35 * wBreak) * (isGearStudy ? 0.12 : 1.0);
          cam.yaw += Math.sin(t * (0.16 + 0.34 * wDrop)) * 0.05 * driftAmp;
          cam.tx = Math.sin(t * (0.20 + 0.35 * wDrop)) * 0.14 * driftAmp;
          const baseTy = tr ? lerp(camA.ty != null ? camA.ty : 0.65 * liftE, camB.ty != null ? camB.ty : 0.65 * liftE, ease5(mp)) : (camA.ty != null ? camA.ty : 0.65 * liftE);
          cam.ty = baseTy + Math.cos(t * (0.19 + 0.28 * wDrop)) * 0.06 * driftAmp;
          cam.tz = Math.cos(t * (0.16 + 0.32 * wDrop)) * 0.14 * driftAmp;
          if (hoOut34 >= 0) {
            // Lock face-on patent-plate camera for exact 1:1 pixel registration with Act IV's flat drafted orrery!
            const align = ease(clamp(hoOut34 / 0.18));
            cam.yaw = lerp(cam.yaw, 0.0, align);
            cam.elev = lerp(cam.elev, 1.52, align);
            cam.persp = lerp(cam.persp, 0.02, align);
            cam.size = lerp(cam.size, 5.55, align);
            cam.tx *= (1 - align);
            cam.ty *= (1 - align);
            cam.tz *= (1 - align);
          }

          // Pack watercolour washes (up to 6 spread washes + 8 live kick splashes = 14)
          blobPos.fill(0); blobCol.fill(0);
          const palCols = [col.washA, col.washB, col.washC];
          let bi = 0;
          const pushWash = (x, y, r, alpha, slot, seed) => {
            if (bi >= 14 || alpha < 0.004) return;
            const c = palCols[slot % 3];
            blobPos[bi * 4] = x; blobPos[bi * 4 + 1] = y; blobPos[bi * 4 + 2] = r; blobPos[bi * 4 + 3] = alpha;
            blobCol[bi * 4] = c[0]; blobCol[bi * 4 + 1] = c[1]; blobCol[bi * 4 + 2] = c[2]; blobCol[bi * 4 + 3] = seed;
            bi++;
          };
          const wFadeA = tr ? 1 - ease(mp) : 1;
          for (let i = 0; i < Math.min(3, washesA.length); i++) {
            const [x, y, r, al, sl] = washesA[i];
            pushWash(x + Math.sin(t * 0.15 + i) * 0.04, y + Math.cos(t * 0.13 + i) * 0.03, r, al * wFadeA, sl, 1.5 + i * 4.1);
          }
          if (tr) {
            const wFadeB = ease(mp);
            for (let i = 0; i < Math.min(3, washesB.length); i++) {
              const [x, y, r, al, sl] = washesB[i];
              pushWash(x, y, r, al * wFadeB, sl, 18.2 + i * 3.7);
            }
            if (morphKind === 'vortexBloom') {
              pushWash(0, 0, 0.2 + 0.55 * Math.sin(PI * mp), 0.55 * Math.sin(PI * mp), 0, 41.3);
            }
          }
          for (const sp of splashes) pushWash(sp.x, sp.y, sp.r, sp.alpha, sp.slot, sp.seed);

          // Pack strokes, solid paper-coloured faces, and foreground nibs/splatters to GPU
          const drawFrac = hoIn23 >= 0 ? ease(clamp((hoIn23 - 0.06) / 0.84)) : 1;
          const strokeCount = emitToGpu(morphKind, mp, foldAng, t, drawFrac);
          const solidAmt = ease(clamp((liftE - 0.24) / 0.38));
          const facePack = emitFacesToGpu(morphKind, mp, foldAng, solidAmt);
          const nibCount = emitNibsAndSplatters(morphKind, hoIn23 >= 0 && drawFrac < 0.999);

          gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
          if (strokeCount > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, instData, 0, strokeCount * 12);
          if (facePack.count > 0) {
            gl.bindBuffer(gl.ARRAY_BUFFER, faceVbo);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, faceVerts, 0, facePack.count * 7);
          }
          if (nibCount > 0) {
            gl.bindBuffer(gl.ARRAY_BUFFER, nibBuf);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, nibInstData, 0, nibCount * 12);
          }

          // ---- render into depth-buffered offscreen sceneFbo, then blit cleanly to output target
          const vrw = outFbo ? Math.min(rw, outW) : rw;
          const vrh = outFbo ? Math.min(rh, outH) : rh;
          gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
          gl.viewport(0, 0, vrw, vrh);
          gl.depthMask(true);
          gl.clearDepth(1.0);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.disable(gl.DEPTH_TEST);

          // Pass 1: Cotton paper + watercolour washes + creases
          gl.disable(gl.BLEND);
          gl.useProgram(paperP.p);
          const pu = paperP.u;
          gl.uniform2f(pu.uRes, vrw, vrh);
          gl.uniform1f(pu.uTime, t % 1000);
          gl.uniform1f(pu.uBass, e.bass);
          gl.uniform1f(pu.uKick, kickE);
          gl.uniform1f(pu.uLift, liftE);
          gl.uniform1f(pu.uFold, foldAmt);
          gl.uniform1f(pu.uFoldAng, foldAng);
          gl.uniform1f(pu.uVig, home ? 0.95 : 0.65);
          gl.uniform1f(pu.uHome, home ? 1 : 0);
          gl.uniform1i(pu.uBlobCount, bi);
          gl.uniform3fv(pu.uPaper, col.paper);
          gl.uniform3fv(pu.uInk, col.ink);
          gl.uniform3fv(pu.uWashA, col.washA);
          gl.uniform3fv(pu.uWashB, col.washB);
          gl.uniform3fv(pu.uWashC, col.washC);
          gl.uniform4fv(pu.uBlob, blobPos);
          gl.uniform4fv(pu.uBlobC, blobCol);
          G.drawFullscreen();

          buildVP(cam, vrw / Math.max(1, vrh));
          const su = strokeP.u;
          const bindStrokeUniforms = (depthBias) => {
            gl.useProgram(strokeP.p);
            gl.uniformMatrix4fv(su.uVP, false, VP);
            gl.uniform2f(su.uRes, vrw, vrh);
            gl.uniform1f(su.uTime, t % 1000);
            gl.uniform1f(su.uKick, kickE * K);
            gl.uniform1f(su.uBass, e.bass * K);
            gl.uniform1f(su.uScale, Math.max(0.65, vrh / 1080));
            gl.uniform1f(su.uDepthBias, depthBias);
            gl.uniform3fv(su.uInk, col.ink);
            gl.uniform3fv(su.uPencil, col.pencil);
            gl.uniform3fv(su.uAccent, col.washA);
            gl.uniform3fv(su.uPaper, col.paper);
          };

          // Pass 2: Soft paper drop shadow whenever lifted into 3D
          if (strokeCount > 0 && liftE > 0.25 && q !== 'tile') {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            bindStrokeUniforms(0.0);
            gl.bindVertexArray(strokeVao);
            gl.uniform1f(su.uShadow, 1.0);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, SEGS * 6, strokeCount);
          }

          // Pass 3: Paper-coloured solid 3D faces with hardware depth occlusion (lifted 3D reads solid; flat stays line art!)
          const hasFaces = facePack.count > 0 && facePack.alpha > 0.01;
          if (hasFaces) {
            // While lifting (0 < alpha < 1), draw un-occluded strokes underneath so back edges veil smoothly into paper
            if (facePack.alpha < 0.98 && strokeCount > 0) {
              gl.enable(gl.BLEND);
              gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
              gl.disable(gl.DEPTH_TEST);
              bindStrokeUniforms(0.0);
              gl.bindVertexArray(strokeVao);
              gl.uniform1f(su.uShadow, 0.0);
              gl.drawArraysInstanced(gl.TRIANGLES, 0, SEGS * 6, strokeCount);
            }
            gl.enable(gl.DEPTH_TEST);
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(2.5, 4.0);
            gl.useProgram(faceP.p);
            const fu = faceP.u;
            gl.uniformMatrix4fv(fu.uVP, false, VP);
            gl.uniform2f(fu.uRes, vrw, vrh);
            gl.uniform3fv(fu.uPaper, col.paper);
            gl.uniform3fv(fu.uWashA, col.washA);
            gl.uniform3fv(fu.uWashB, col.washB);
            gl.uniform1f(fu.uAlpha, facePack.alpha);
            gl.uniform1f(fu.uVig, home ? 0.95 : 0.65);
            gl.uniform1f(fu.uSunMix, 0);
            gl.bindVertexArray(faceVao);
            if (facePack.alpha >= 0.98) {
              gl.disable(gl.BLEND);
              gl.depthMask(true);
              gl.depthFunc(gl.LEQUAL);
              gl.drawArrays(gl.TRIANGLES, 0, facePack.count);
            } else {
              // Depth pre-pass prevents overlapping semi-transparent paper faces from double-blending
              gl.colorMask(false, false, false, false);
              gl.depthMask(true);
              gl.depthFunc(gl.LEQUAL);
              gl.disable(gl.BLEND);
              gl.drawArrays(gl.TRIANGLES, 0, facePack.count);
              gl.colorMask(true, true, true, true);
              gl.depthMask(false);
              gl.depthFunc(gl.EQUAL);
              gl.enable(gl.BLEND);
              gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
              gl.drawArrays(gl.TRIANGLES, 0, facePack.count);
            }
            gl.disable(gl.POLYGON_OFFSET_FILL);
          }

          // Pass 4: Hero ink, graphite & cross-hatching ribbons (depth-tested against solid paper faces!)
          if (strokeCount > 0) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            if (hasFaces) {
              gl.enable(gl.DEPTH_TEST);
              gl.depthFunc(gl.LEQUAL);
              gl.depthMask(false);
            } else {
              gl.disable(gl.DEPTH_TEST);
            }
            bindStrokeUniforms(0.0);
            gl.bindVertexArray(strokeVao);
            gl.uniform1f(su.uShadow, 0.0);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, SEGS * 6, strokeCount);
          }

          // Pass 5: Active calligraphic fountain-pen nibs & kick ink splatters hovering cleanly above the drawing
          if (nibCount > 0) {
            gl.disable(gl.DEPTH_TEST);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            bindStrokeUniforms(0.0);
            gl.bindVertexArray(nibVao);
            gl.uniform1f(su.uShadow, 0.0);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, SEGS * 6, nibCount);
          }

          gl.bindVertexArray(null);
          gl.disable(gl.BLEND);
          gl.disable(gl.DEPTH_TEST);
          gl.depthMask(true);

          // Present sceneTex cleanly to the target framebuffer (screen or offscreen handover FBO)
          gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo);
          gl.viewport(0, 0, outW, outH);
          gl.useProgram(blitP.p);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sceneTex);
          gl.uniform1i(blitP.u.uTex, 0);
          gl.uniform2f(blitP.u.uUvScale, vrw / rw, vrh / rh);
          G.drawFullscreen();
          gl.bindTexture(gl.TEXTURE_2D, null);
        },

        dispose() {},
      };
    },
  };
})();
