/*
 * Paradox — one continuous three-act journey (Act I: Impossible Architecture, Act II: Cosmic Light & Glass,
 * Act III: Living Sketchbook) joined into a single unbroken shot with three signature in-world handovers:
 *   1 -> 2  Dive into an architectural lantern whose refractive glass aperture opens into the cosmic light world.
 *   2 -> 3  Luminous cosmic strands cool and condense into wet India ink as darkness bleaches into cotton paper.
 *   3 -> 1  A lifted 3D sketch fills with sunlight and colour and extrudes into solid sunlit architecture.
 *
 * Outside an inter-act handover, only the active act renders directly to screen with zero extra overhead.
 * During a handover, both acts render into adaptive-budget offscreen targets with clean GL state resets between
 * them and combine through a dedicated physical handover shader. Exposes backward-compatible `pose()` and
 * `trace()` hooks for hidden shots, 4K timing, and video recording harnesses.
 */
(function () {
  'use strict';
  const { clamp, lerp, createRng } = DotViz.util;
  const PI = Math.PI;
  const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };

  const HEAD = '#version 300 es\nprecision highp float;\nin vec2 v_uv;\nout vec4 o;\n';

  // Handover 1 -> 2: Dive into a glowing architectural lantern opening into the cosmic light world.
  const HO_1TO2_FS = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes;
uniform float uP, uTime, uKick;
uniform vec3 uPal0, uPal1, uPal2;
const float PI = 3.14159265;

void main() {
  if (uP <= 0.0005) { o = texture(uA, v_uv); return; }
  if (uP >= 0.9995) { o = texture(uB, v_uv); return; }
  float asp = uRes.x / max(uRes.y, 1.0);
  vec2 d = v_uv - 0.5;
  vec2 q = d * vec2(asp, 1.0);
  float r = length(q);
  float ang = atan(q.y, q.x);
  vec2 dir = q / max(r, 1e-4);

  // Opening glass lantern aperture: starts as a faceted lantern core, accelerates open as the camera dives through.
  float openP = smoothstep(0.06, 0.95, uP);
  float maxR = length(vec2(asp * 0.5, 0.5)) * 1.24;
  float fluteAmt = smoothstep(0.0, 0.16, uP) * (1.0 - smoothstep(0.45, 0.85, uP));
  float flute = 1.0 + 0.028 * cos(ang * 6.0 + uTime * 0.4) * fluteAmt;
  float rad = maxR * pow(openP, 1.62) * flute;

  // Outside the portal: Act I architecture rushes past radially with warm lantern glow on surrounding walls.
  float tunnelPush = 0.24 * pow(openP, 1.35) * smoothstep(rad * 0.8, rad + 0.42, r);
  vec2 uvA = clamp(0.5 + d * (1.0 - tunnelPush), vec2(0.001), vec2(0.999));
  vec3 colA = texture(uA, uvA).rgb;

  // Inside the portal: Act II cosmic world viewed through a refractive crystal lantern lens.
  // When the lantern is small, strong crystal-globe magnification frames the entire glowing light world inside it,
  // then smoothly opens to 1:1 scale as the camera dives through.
  float normR = clamp(r / max(rad, 0.001), 0.0, 1.0);
  float lensAmt = smoothstep(0.0, 0.14, uP) * (1.0 - smoothstep(0.58, 0.96, uP));
  float globeZoom = mix(1.0, 2.35, (1.0 - smoothstep(0.16, 0.70, uP)) * smoothstep(0.0, 0.12, uP));
  float barrel = mix(1.0, 0.72 + 0.28 * normR * normR, lensAmt * 0.75);
  vec2 uvB = clamp(0.5 + d * globeZoom * barrel, vec2(0.001), vec2(0.999));

  float rimW = mix(0.026, 0.072, openP);
  float rimEnv = sin(PI * uP);
  float rimBand = exp(-pow((r - rad) / rimW, 2.0)) * rimEnv;
  vec2 caOff = (dir / vec2(asp, 1.0)) * (rimBand * 0.015 * (1.0 - 0.35 * uP));
  vec3 colB = vec3(
    texture(uB, clamp(uvB + caOff, vec2(0.001), vec2(0.999))).r,
    texture(uB, uvB).g,
    texture(uB, clamp(uvB - caOff, vec2(0.001), vec2(0.999))).b
  );
  // Subtle warm lantern-core radiance inside the small crystal globe so the emerging aperture always glows like a jewel.
  float coreJewel = smoothstep(0.0, 0.14, uP) * (1.0 - smoothstep(0.24, 0.56, uP)) * (1.0 - normR * normR * 0.6);
  colB += mix(uPal0, uPal2, 0.65) * coreJewel * 0.36;

  float soft = mix(0.018, 0.095, openP);
  float inPortal = (1.0 - smoothstep(rad - soft, rad + soft, r)) * smoothstep(0.0, 0.09, uP);
  // Ensure clean full takeover near uP -> 1 even in extreme corners.
  inPortal = mix(inPortal, 1.0, smoothstep(0.88, 0.99, uP));

  // Warm lantern glow cast onto Act I architecture + refractive prismatic glass rim highlight.
  vec3 warmGold = mix(uPal0, uPal2, 0.56);
  vec3 prismRim = mix(uPal1, uPal2, 0.62);
  float spill = exp(-max(0.0, r - rad) * 4.4) * rimEnv * (0.28 + 0.10 * uKick);
  colA += warmGold * spill * (1.0 - inPortal);

  vec3 col = mix(colA, colB, inPortal);
  float specAng = 0.55 + 0.45 * clamp(dot(dir, normalize(vec2(-0.55, 0.65))), 0.0, 1.0);
  col += mix(warmGold, prismRim, 0.45) * rimBand * specAng * (0.48 + 0.18 * uKick) * (1.0 - smoothstep(0.85, 0.99, uP));
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  // Handover 2 -> 3: Glowing cosmic strands cool into wet India ink as dark space turns organically into cotton paper.
  const HO_2TO3_FS = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes;
uniform float uP, uTime, uKick;
uniform vec3 uPaper, uInk, uWashA, uWashB;
const float PI = 3.14159265;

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
    p = m * p * 2.03 + vec2(13.7, 29.1);
    a *= 0.48;
  }
  return v;
}

void main() {
  if (uP <= 0.0005) { o = texture(uA, v_uv); return; }
  if (uP >= 0.9995) { o = texture(uB, v_uv); return; }
  float asp = uRes.x / max(uRes.y, 1.0);
  vec2 p = (v_uv - 0.5) * vec2(asp * 2.0, 2.0);

  vec3 colA = texture(uA, v_uv).rgb;
  vec3 colB = texture(uB, v_uv).rgb;

  // Cold-press paper fibre & broad sumi-e watercolour absorption front (non-linear organic wave, never a plain dissolve).
  float nCoarse = fbm3(p * 1.42 + vec2(3.1, -1.7));
  float nMed = vnoise(p * 4.8 + vec2(nCoarse * 1.6, -nCoarse * 1.2));
  float tooth = vnoise(gl_FragCoord.xy * 0.46);
  float fibre = 0.5 * (vnoise(p * vec2(96.0, 12.0)) + vnoise(p * vec2(12.0, 96.0)));

  // Organic watercolour absorption blooms from the centre + secondary cotton-paper pools.
  float pool1 = length(p - vec2(-0.18, 0.10)) * 0.42;
  float pool2 = length(p - vec2(0.38, -0.20)) * 0.46;
  float radial = clamp(min(pool1, pool2), 0.0, 1.0);

  // Dark cosmic space absorbs into paper slightly earlier; bright glowing filaments linger briefly before quenching to ink!
  float peakA = max(colA.r, max(colA.g, colA.b));
  float strand = smoothstep(0.14, 0.68, peakA);
  float core = smoothstep(0.36, 0.92, peakA);
  float front = nCoarse * 0.36 + nMed * 0.16 + radial * 0.34 + strand * 0.14;

  // Local paper-soak progress spread smoothly across uP 0..1 (broad organic watercolour edge at early, mid, and late).
  float sweep = uP * 1.32 - 0.16;
  float soak = smoothstep(front - 0.25, front + 0.25, sweep);
  float wetRim = 4.0 * soak * (1.0 - soak);

  // Archival cotton paper texture emerging as darkness bleaches away.
  vec3 paperTex = uPaper * (0.955 + 0.045 * nCoarse + 0.025 * (tooth - 0.5) + 0.015 * (fibre - 0.5));
  vec3 hueA = colA / max(peakA, 0.06);

  // Glowing strands invert and condense into dark wet India ink + watercolour pigment right on the paper tooth!
  vec3 pigColor = mix(uWashA * 0.62 + uWashB * 0.22, hueA * 0.65, 0.45);
  vec3 cooledStrand = mix(paperTex, mix(pigColor, uInk, smoothstep(0.18, 0.78, core)), strand * (0.86 + 0.14 * tooth));

  // Wet-edge capillary watercolour drying ring along the advancing absorption boundary.
  vec3 dampPaper = mix(paperTex, paperTex * mix(vec3(1.0), pigColor * 0.82 + vec3(0.12), 0.55), wetRim * (0.45 + 0.28 * tooth));

  // Cool from luminous colA -> damp ink-condensed paper -> drying watercolour under-wash.
  float coolToInk = smoothstep(0.10, 0.58, soak);
  vec3 midState = mix(colA, mix(dampPaper, cooledStrand, strand), coolToInk);
  midState += mix(uWashA, uInk, 0.45) * wetRim * strand * 0.18;

  // Detect Act III's live-drawn ink strokes & watercolour washes relative to bare cotton paper.
  float drawnB = clamp(length(uPaper - colB) * 2.7, 0.0, 1.0);
  float revealB = smoothstep(0.42, 0.96, soak) * smoothstep(0.18, 0.92, uP);
  float strokeTakeover = clamp(revealB + drawnB * smoothstep(0.24, 0.70, soak) * 0.82, 0.0, 1.0);
  vec3 col = mix(midState, colB, strokeTakeover);
  col = mix(col, colB, smoothstep(0.88, 0.995, uP));
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  // Handover 3 -> 1: Lifted solid 3D sketch fills in with sunlight, sky, and extruded architectural mass.
  const HO_3TO1_FS = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes, uTexel;
uniform float uP, uTime, uKick;
uniform vec3 uPaper, uInk, uPal0, uPal1, uPal2;
const float PI = 3.14159265;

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

void main() {
  if (uP <= 0.0005) { o = texture(uA, v_uv); return; }
  if (uP >= 0.9995) { o = texture(uB, v_uv); return; }

  vec3 colA = texture(uA, v_uv).rgb;
  vec3 colB = texture(uB, v_uv).rgb;
  // Crisp architectural edge detection on incoming Act I blocks (2 cheap taps).
  vec3 colBx = texture(uB, clamp(v_uv + vec2(uTexel.x * 1.4, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 colBy = texture(uB, clamp(v_uv + vec2(0.0, uTexel.y * 1.4), vec2(0.0), vec2(1.0))).rgb;
  float edgeB = smoothstep(0.045, 0.24, length(colB - colBx) + length(colB - colBy));

  float lumA = dot(colA, vec3(0.299, 0.587, 0.114));
  float paperLum = dot(uPaper, vec3(0.299, 0.587, 0.114));
  // Sketchbook India ink & graphite strokes from Act III.
  float inkA = smoothstep(0.11, 0.46, paperLum - lumA);
  // Subtle paper-tooth grain that stays on the rising painted surfaces before solidifying into matte 3D stone.
  float tooth = vnoise(gl_FragCoord.xy * 0.52);
  float nWave = vnoise(v_uv * 5.2 + vec2(1.7, 3.4));

  // Organic architectural-core outward fill + directional sunlight wash (zero straight diagonal band).
  float sunCoord = dot(v_uv - 0.5, vec2(0.45, -0.52)) + 0.5;
  float radCenter = clamp(length((v_uv - 0.5) * vec2(1.18, 1.05)) * 1.15, 0.0, 1.0);
  float fillFront = radCenter * 0.44 + sunCoord * 0.28 + nWave * 0.22 + (1.0 - inkA) * 0.06;
  float fill = smoothstep(fillFront - 0.22, fillFront + 0.22, uP * 1.38 - 0.19);

  // Phase 1: Architectural mass & surrounding paper fill with sunlit colour; subtle cotton tooth breathes on surfaces.
  vec3 filled = mix(colA, colB, fill);
  float cardGrain = sin(PI * uP) * (1.0 - smoothstep(0.68, 0.96, uP));
  filled *= 1.0 + (tooth - 0.5) * 0.042 * cardGrain;

  // Phase 2: Act III ink dissolves cleanly while crisp blueprint contours hug Act I's rising, extruding 3D blocks!
  float inkKeepA = inkA * smoothstep(0.0, 0.14, uP) * (1.0 - smoothstep(0.28, 0.66, uP));
  float inkBuildB = edgeB * smoothstep(0.12, 0.42, uP) * (1.0 - smoothstep(0.64, 0.95, uP));
  float inkLine = clamp(max(inkKeepA * 0.75, inkBuildB * 0.72), 0.0, 0.85);
  vec3 col = mix(filled, uInk * 0.92 + colB * 0.18, inkLine);

  // Phase 3: Warm directional architectural sunlight glaze unifying paper warmth and sunlit 3D sky.
  float sunWarm = exp(-pow(fill - 0.5, 2.0) * 14.0) * sin(PI * uP);
  col += mix(uPal1, uPal2, 0.62) * sunWarm * (0.11 + 0.04 * uKick);

  col = mix(col, colB, smoothstep(0.88, 0.99, uP));
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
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

  function resetGL(gl) {
    if (typeof DotVizGL !== 'undefined' && DotVizGL.resetState) DotVizGL.resetState();
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthFunc(gl.LEQUAL);
  }

  const HO_KINDS = ['1to2', '2to3', '3to1'];
  const HO_BUDGET = { full: 1.60e6, home: 0.90e6, mini: 0.35e6, tile: 0.18e6 };

  DotViz.register({
    id: 'paradox',
    name: 'Paradox',
    description: 'One continuous three-act journey: impossible architecture, cosmic light and glass, and a living sketchbook.',
    kind: 'gl',
    accent: '255,179,107',
    settings: [
      { key: 'pace', label: 'Pace', type: 'range', min: 0.5, max: 2, step: 0.1, default: 1 },
      { key: 'shadows', label: 'Shadows', type: 'toggle', default: true },
    ],
    create(ctx) {
      const G = ctx.gl, gl = G.gl;
      const actsNs = DotViz._paradoxActs || {};
      if (!actsNs.act1 || !actsNs.act2 || !actsNs.act3) {
        throw new Error('Paradox join requires act1, act2, and act3 to be loaded first.');
      }

      // Deterministic per-act context proxies sharing live getters (mode, quality, palette, settings, etc.).
      const rootSeed = Math.floor(ctx.rand() * 4294967295);
      function makeSubCtx(tag) {
        const subRand = createRng('paradox-join:' + tag + ':' + rootSeed);
        return {
          canvas: ctx.canvas,
          c: ctx.c,
          ctx2d: ctx.ctx2d,
          gl: ctx.gl,
          get mode() { return ctx.mode; },
          get quality() { return ctx.quality; },
          get palette() { return ctx.palette; },
          get intensity() { return ctx.intensity; },
          get frameMs() { return ctx.frameMs; },
          get sprites() { return ctx.sprites; },
          get lyrics() { return ctx.lyrics; },
          get settings() { return ctx.settings; },
          rand: subRand,
          createCanvas: ctx.createCanvas,
        };
      }

      const acts = [
        actsNs.act1.create(makeSubCtx('act1')),
        actsNs.act2.create(makeSubCtx('act2')),
        actsNs.act3.create(makeSubCtx('act3')),
      ];

      // Handover shaders (tiny fullscreen programs compiled once).
      const hoProgs = {
        '1to2': makeProgram(G, HO_1TO2_FS),
        '2to3': makeProgram(G, HO_2TO3_FS),
        '3to1': makeProgram(G, HO_3TO1_FS),
      };

      // Adaptive-budget offscreen handover targets (allocated lazily on first handover).
      let hoA = null, hoB = null;
      let W = 2, H = 2, hoW = 2, hoH = 2, lastQ = '';
      function computeHoSize() {
        const q = ctx.quality;
        const budget = HO_BUDGET[q] || HO_BUDGET.full;
        const sc = Math.min(1, Math.sqrt(budget / Math.max(1, W * H)));
        hoW = Math.max(2, Math.round(W * sc));
        hoH = Math.max(2, Math.round(H * sc));
        lastQ = q;
      }
      function ensureHoTargets() {
        computeHoSize();
        if (!hoA) {
          hoA = G.createTarget(hoW, hoH, { type: 'byte' });
          hoB = G.createTarget(hoW, hoH, { type: 'byte' });
        } else {
          hoA.resize(hoW, hoH);
          hoB.resize(hoW, hoH);
        }
      }

      // Palette colour helpers matching Act III's archival paper & India ink across all 5 palettes.
      const pal = {
        id: '',
        p0: [1, 0.42, 0.1], p1: [1, 0.7, 0.42], p2: [0.95, 0.94, 0.91],
        paper: [0.91, 0.88, 0.82], ink: [0.09, 0.08, 0.07],
        washA: [0.88, 0.42, 0.24], washB: [0.35, 0.48, 0.68],
      };
      function syncPalette() {
        const p = ctx.palette;
        if (p.id === pal.id) return;
        pal.id = p.id;
        const c0 = p.rgb[0].map((v) => v / 255);
        const c1 = p.rgb[1].map((v) => v / 255);
        const c2 = p.rgb[2].map((v) => v / 255);
        const bg = p.bgRgb.map((v) => v / 255);
        const warmPaper = p.id === 'ice' ? [0.89, 0.91, 0.93] : p.id === 'mono' ? [0.89, 0.88, 0.86] : [0.92, 0.89, 0.83];
        for (let i = 0; i < 3; i++) {
          pal.p0[i] = c0[i]; pal.p1[i] = c1[i]; pal.p2[i] = c2[i];
          pal.paper[i] = clamp(lerp(warmPaper[i], c2[i], 0.22), 0.78, 0.93);
          pal.ink[i] = clamp(bg[i] * 0.45 + 0.045, 0.04, 0.14);
          pal.washA[i] = clamp(c0[i] * 0.92 + 0.05, 0.05, 0.98);
          pal.washB[i] = clamp(c1[i] * 0.88 + 0.06, 0.05, 0.96);
        }
      }

      // ---- Three-act journey state
      let curAct = 0;          // 0 = Act I, 1 = Act II, 2 = Act III
      let actBeats = 0;        // beats elapsed in the current act
      let ho = null;           // active handover: { from, to, kind, beats, dur, p, startT, posed }
      let posed = false;       // true when locked by pose()
      let lastBarPhase = 0;
      let totalBeats = 0;
      let kickE = 0;
      const handoffLog = [];

      function startHandoff(fromIdx, tNow, home) {
        const toIdx = (fromIdx + 1) % 3;
        const kind = HO_KINDS[fromIdx];
        const dur = home ? 16 : 12; // 6 s @ 120 BPM (8 s in calm home mode)
        if (acts[toIdx].prepareHandoff) acts[toIdx].prepareHandoff(kind, 'in');
        if (acts[fromIdx].prepareHandoff) acts[fromIdx].prepareHandoff(kind, 'out');
        ho = { from: fromIdx, to: toIdx, kind, beats: 0, dur, p: 0, startT: tNow, posed: false };
        handoffLog.push({ t: +tNow.toFixed(2), end: -1, kind: 'handoff-' + kind, a: 'act' + (fromIdx + 1), b: 'act' + (toIdx + 1), held: false, beats: dur });
      }

      function renderHandoffPass(kind, p, t) {
        const prog = hoProgs[kind];
        const u = prog.u;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, W, H);
        gl.useProgram(prog.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hoA.texture); gl.uniform1i(u.uA, 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, hoB.texture); gl.uniform1i(u.uB, 1);
        gl.uniform2f(u.uRes, W, H);
        if (u.uTexel) gl.uniform2f(u.uTexel, 1 / hoW, 1 / hoH);
        gl.uniform1f(u.uP, clamp(p));
        gl.uniform1f(u.uTime, t % 1000);
        gl.uniform1f(u.uKick, kickE);
        if (u.uPal0) gl.uniform3fv(u.uPal0, pal.p0);
        if (u.uPal1) gl.uniform3fv(u.uPal1, pal.p1);
        if (u.uPal2) gl.uniform3fv(u.uPal2, pal.p2);
        if (u.uPaper) gl.uniform3fv(u.uPaper, pal.paper);
        if (u.uInk) gl.uniform3fv(u.uInk, pal.ink);
        if (u.uWashA) gl.uniform3fv(u.uWashA, pal.washA);
        if (u.uWashB) gl.uniform3fv(u.uWashB, pal.washB);
        G.drawFullscreen();
      }

      return {
        resize(w, h, dpr) {
          W = w; H = h;
          for (const a of acts) a.resize(w, h, dpr);
          if (hoA) ensureHoTargets();
        },

        // Backward-compatible pose hook:
        //  - Act I poses `{ a: 'stairs', ... }` (no `act`, no `handoff`) -> Act I directly
        //  - Explicit act poses `{ act: 1 | 2 | 3, ... }` -> that act directly
        //  - Handover poses `{ handoff: '1to2' | '2to3' | '3to1', p: 0..1, outPose?, inPose? }`
        //  - `null` -> release pose lock
        pose(spec) {
          if (!spec) {
            posed = false;
            ho = null;
            for (const a of acts) if (a.pose) a.pose(null);
            return;
          }
          if (spec.handoff) {
            const idx = HO_KINDS.indexOf(spec.handoff);
            const fromIdx = idx >= 0 ? idx : 0;
            const toIdx = (fromIdx + 1) % 3;
            const kind = HO_KINDS[fromIdx];
            posed = true;
            curAct = fromIdx;
            if (spec.outPose && acts[fromIdx].pose) acts[fromIdx].pose(spec.outPose);
            else if (fromIdx === 0) acts[0].pose({ a: 'cathedral', at: 10 });
            else if (fromIdx === 1) acts[1].pose({ a: 'knot', k: 0, f: 0.45 });
            else if (fromIdx === 2) acts[2].pose({ a: 'stairs', at: 16, lift: 1.0 });

            if (spec.inPose && acts[toIdx].pose) acts[toIdx].pose(spec.inPose);
            else if (toIdx === 0) acts[0].pose({ a: 'stairs', at: 14 });
            else if (toIdx === 1) acts[1].pose({ a: 'knot', k: 0, f: 0.35 });
            else if (toIdx === 2) acts[2].pose({ a: 'stairs', at: 0, lift: 0.10 });

            ho = { from: fromIdx, to: toIdx, kind, beats: 0, dur: 12, p: spec.p == null ? 0.5 : clamp(spec.p), startT: 0, posed: true };
            return;
          }
          const actNum = spec.act != null ? clamp(Math.round(spec.act), 1, 3) : 1;
          posed = true;
          ho = null;
          curAct = actNum - 1;
          if (acts[curAct].pose) acts[curAct].pose(spec);
        },

        // Combined morph & handover trace for recording & continuity metrics.
        trace() {
          const all = handoffLog.slice();
          for (let i = 0; i < 3; i++) {
            const tr = acts[i].trace ? acts[i].trace() : [];
            for (const item of tr) all.push(item);
          }
          all.sort((a, b) => a.t - b.t);
          return all;
        },

        get stats() {
          return {
            act: curAct + 1,
            handoff: ho ? ho.kind : null,
            hoP: ho ? +ho.p.toFixed(3) : 0,
            hoW, hoH, W, H,
            handoffs: handoffLog.slice(),
          };
        },

        frame(audio, t, dt) {
          syncPalette();
          if (hoA && ctx.quality !== lastQ) ensureHoTargets();

          const home = ctx.mode === 'home';
          const pace = clamp((ctx.settings && ctx.settings.pace) || 1, 0.5, 2);
          const bpm = audio.bpm > 0 ? clamp(audio.bpm, 60, 190) : 100;
          const db = dt * (bpm / 60);
          totalBeats += db;
          const barEdge = audio.bpm > 0
            ? audio.barPhase < lastBarPhase - 0.5
            : Math.floor(totalBeats / 4) !== Math.floor((totalBeats - db) / 4);
          lastBarPhase = audio.barPhase;

          if (audio.kick && audio.kick.hit) kickE = Math.max(kickE, 0.6 + 0.4 * audio.kick.strength);
          kickE *= Math.exp(-dt * 7.5);

          // ---- inter-act journey scheduler (skipped when frozen by pose())
          let suppressMorph = false;
          if (!posed) {
            if (ho) {
              ho.beats += db;
              ho.p = clamp(ho.beats / ho.dur);
              if (ho.p >= 1) {
                if (handoffLog.length) handoffLog[handoffLog.length - 1].end = +t.toFixed(2);
                curAct = ho.to;
                actBeats = 0;
                ho = null;
              }
            } else {
              actBeats += db;
              // ~46–50 s per act at 120 BPM (92–100 beats), longer & calmer in home mode (~72 s).
              const targetBeats = (home ? 144 : 92) / pace;
              if (actBeats >= targetBeats - 14) suppressMorph = true;
              const activeMorph = acts[curAct].isMorphing ? acts[curAct].isMorphing() : false;
              if (actBeats >= targetBeats && !activeMorph && (barEdge || actBeats >= targetBeats + 8)) {
                startHandoff(curAct, t, home);
              }
            }
          }

          // ---- outside a handover: only the active act runs, straight to screen (zero overhead!)
          if (!ho) {
            acts[curAct].frame(audio, t, dt, { outFbo: null, outW: W, outH: H, suppressMorph });
            return;
          }

          // ---- during a handover: render outgoing -> hoA, reset GL, incoming -> hoB, reset GL, composite -> screen
          ensureHoTargets();
          const p = clamp(ho.p);

          resetGL(gl);
          acts[ho.from].frame(audio, t, dt, {
            outFbo: hoA.fbo, outW: hoW, outH: hoH, suppressMorph: true,
            handoff: { kind: ho.kind, role: 'out', p },
          });

          resetGL(gl);
          acts[ho.to].frame(audio, t, dt, {
            outFbo: hoB.fbo, outW: hoW, outH: hoH, suppressMorph: true,
            handoff: { kind: ho.kind, role: 'in', p },
          });

          resetGL(gl);
          renderHandoffPass(ho.kind, p, t);
        },

        dispose() {
          for (const a of acts) if (a && a.dispose) a.dispose();
          if (hoA) { hoA.dispose(); hoA = null; }
          if (hoB) { hoB.dispose(); hoB = null; }
        },
      };
    },
  });
})();
