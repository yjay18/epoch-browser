/* Paradox IV — Impossible clockwork. Macro horology photography; all five chapters share one movement. */
(() => {
  'use strict';
  const TAU = 2 * Math.PI;
  const { sin, cos, PI, abs, max, min, sqrt, hypot, atan2, exp, pow, floor } = Math;
  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const mix = (a, b, x) => a + (b - a) * x;
  const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const ease5 = (x) => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10); };

  const chapters = ['orrery', 'escapement', 'tourbillon', 'odd-train', 'dial'];

  // Watch editions (linear F0 / albedo tints):
  // [gold/primary metal, steel/secondary metal, blued steel, ruby/jewel, copper/pallet, dial guilloche, slate bg, lume]
  const editions = {
    dot: {
      gold: [0.92, 0.57, 0.20],
      steel: [0.76, 0.79, 0.84],
      blue: [0.035, 0.115, 0.52],
      ruby: [0.68, 0.001, 0.032],
      copper: [0.94, 0.33, 0.10],
      dial: [0.85, 0.79, 0.68],
      ivory: [0.91, 0.86, 0.75],
      bg: [0.0045, 0.0060, 0.0105],
      lume: 0.0,
    },
    mono: {
      gold: [0.74, 0.77, 0.82],
      steel: [0.88, 0.90, 0.94],
      blue: [0.12, 0.14, 0.18],
      ruby: [0.018, 0.020, 0.028],
      copper: [0.34, 0.36, 0.40],
      dial: [0.78, 0.79, 0.82],
      ivory: [0.88, 0.88, 0.90],
      bg: [0.0045, 0.0052, 0.0072],
      lume: 0.0,
    },
    ember: {
      gold: [0.94, 0.46, 0.31],
      steel: [0.80, 0.70, 0.65],
      blue: [0.18, 0.055, 0.12],
      ruby: [0.68, 0.004, 0.007],
      copper: [0.94, 0.28, 0.09],
      dial: [0.82, 0.70, 0.60],
      ivory: [0.90, 0.83, 0.73],
      bg: [0.009, 0.005, 0.004],
      lume: 0.0,
    },
    ice: {
      gold: [0.78, 0.85, 0.95],
      steel: [0.90, 0.94, 1.00],
      blue: [0.03, 0.17, 0.64],
      ruby: [0.006, 0.065, 0.78],
      copper: [0.34, 0.58, 0.88],
      dial: [0.82, 0.87, 0.94],
      ivory: [0.89, 0.93, 0.98],
      bg: [0.004, 0.007, 0.014],
      lume: 0.0,
    },
    neon: {
      gold: [0.20, 0.22, 0.28],
      steel: [0.50, 0.56, 0.66],
      blue: [0.025, 0.36, 0.52],
      ruby: [0.02, 0.80, 0.48],
      copper: [0.90, 0.10, 0.48],
      dial: [0.10, 0.12, 0.17],
      ivory: [0.18, 0.21, 0.27],
      bg: [0.004, 0.003, 0.010],
      lume: 1.0,
    },
  };

  // Material IDs
  const MAT_GOLD = 0;
  const MAT_STEEL = 1;
  const MAT_BLUED = 2;
  const MAT_RUBY = 3;
  const MAT_GLASS = 4;
  const MAT_IVORY = 5;
  const MAT_GUILLOCHE = 6;
  const MAT_AVENTURINE = 7;
  const MAT_COPPER = 8;
  const MAT_AXIS = 9;

  // ---------------------------------------------------------------- Shaders
  const SHADOW_VS = `#version 300 es
    layout(location=0) in vec3 aPos;
    uniform mat4 uLightVP;
    uniform mat3 uRot;
    uniform vec3 uCenter, uScale;
    uniform float uRise;
    void main() {
      vec3 p = aPos;
      if (uRise != 0.0) {
        // Quantized per-tooth climbing crown step; vanishes in gullet (r <= 0.755) so zero wrap-seam tear!
        float stepU = floor(fract(atan(aPos.y, aPos.x) / 6.2831853 + 0.002) * 18.0) / 18.0 - 0.5;
        p.z += uRise * smoothstep(0.755, 0.815, length(aPos.xy)) * stepU;
      }
      vec3 w = uCenter + uRot * (p * uScale);
      gl_Position = uLightVP * vec4(w, 1.0);
    }`;

  const SHADOW_FS = `#version 300 es
    precision highp float;
    void main() {}`;

  const SCENE_VS = `#version 300 es
    layout(location=0) in vec3 aPos;
    layout(location=1) in vec3 aNorm;
    layout(location=2) in vec2 aAttr;
    uniform mat4 uVP, uLightVP;
    uniform mat3 uRot;
    uniform vec3 uCenter, uScale, uCamPos, uCamFwd;
    uniform float uRise;
    out vec3 vLocal, vWorld, vNorm;
    out vec4 vShadow;
    out float vBevel, vAO, vViewZ;
    void main() {
      vLocal = aPos;
      vec3 p = aPos;
      if (uRise != 0.0) {
        // Quantized per-tooth climbing crown step; vanishes in gullet (r <= 0.755) so zero wrap-seam tear!
        float stepU = floor(fract(atan(aPos.y, aPos.x) / 6.2831853 + 0.002) * 18.0) / 18.0 - 0.5;
        p.z += uRise * smoothstep(0.755, 0.815, length(aPos.xy)) * stepU;
      }
      vec3 w = uCenter + uRot * (p * uScale);
      vWorld = w;
      vec3 invS = 1.0 / max(abs(uScale), vec3(1e-4));
      vNorm = uRot * (aNorm * invS);
      vBevel = aAttr.x;
      vAO = aAttr.y;
      vViewZ = dot(w - uCamPos, uCamFwd);
      vShadow = uLightVP * vec4(w, 1.0);
      gl_Position = uVP * vec4(w, 1.0);
    }`;

  const SCENE_FS = `#version 300 es
    precision highp float;
    precision highp sampler2DShadow;
    in vec3 vLocal, vWorld, vNorm;
    in vec4 vShadow;
    in float vBevel, vAO, vViewZ;
    out vec4 pixel;

    uniform sampler2DShadow uShadowMap;
    uniform vec2 uShadowTexel;
    uniform int uShadowPcf;
    uniform mat3 uRot;
    uniform vec3 uCamPos, uColor, uAccent, uKeyDir;
    uniform float uCamDist, uMat, uBrush, uKick, uSnare, uBreakAmt, uDim, uLume, uTime;
    uniform vec3 uSpotCenter;
    uniform float uSpotRadius;
    uniform vec2 uRes;
    uniform float uDraft, uDraftP, uStoneMix;
    uniform vec3 uPaper, uInk, uStoneLight, uStoneMid, uStoneSky;

    float h21d(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }
    float vnoiseD(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(h21d(i), h21d(i + vec2(1.0, 0.0)), u.x),
        mix(h21d(i + vec2(0.0, 1.0)), h21d(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }
    // Shared organic paper-to-slate alchemy front (3 -> 4): radiates from central core with crisp paper-fibre eddies
    float draftSlateFront(vec2 uv, float p) {
      float asp = uRes.x / max(uRes.y, 1.0);
      vec2 q = (uv - 0.5) * vec2(asp * 2.0, 2.0);
      float n1 = vnoiseD(q * 2.4 + vec2(2.7, -1.3));
      float n2 = vnoiseD(q * 6.4 + vec2(-n1 * 1.5, n1 * 1.3));
      float rad = clamp(length(q) * 0.52, 0.0, 1.0);
      float front = rad * 0.56 + n1 * 0.28 + n2 * 0.16;
      float sweep = p * 1.46 - 0.20;
      return smoothstep(front - 0.14, front + 0.14, sweep);
    }

    // Analytic soft-edged rectangular studio softbox in reflection space
    float rectLight(vec3 R, vec3 center, vec3 upHint, vec2 halfSize, float rough) {
      vec3 L = normalize(center);
      float d = dot(R, L);
      if (d < -0.25) return 0.0;
      vec3 right = normalize(cross(upHint, L));
      vec3 up = cross(L, right);
      vec2 p = vec2(dot(R, right), dot(R, up)) / max(d + 0.35, 0.25);
      vec2 s = halfSize + vec2(rough * 0.55);
      vec2 q = abs(p) - s;
      float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
      float edge = 0.045 + rough * 0.52;
      float mask = 1.0 - smoothstep(-edge * 0.45, edge, dist);
      // Energy-preserving falloff when blurred
      float norm = (halfSize.x * halfSize.y) / max((halfSize.x + rough * 0.42) * (halfSize.y + rough * 0.42), 0.008);
      return mask * mix(1.0, norm, 0.62) * smoothstep(-0.15, 0.35, d);
    }

    // Real dark-field luxury horology studio light tent:
    // Dark black flag directly behind camera (so flat front metal stays rich dark antique gold!),
    // flanked by off-axis softboxes & narrow strip lights that carve long anisotropic sheens
    // and razor-bright 45-degree chamfer lines!
    vec3 studioEnv(vec3 R, float rough) {
      // Deep obsidian studio surround with subtle warm dark-bronze floor bounce
      vec3 env = mix(vec3(0.011, 0.009, 0.007), vec3(0.007, 0.009, 0.014), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
      // Main overhead-left warm rectangular softbox (angled off-axis for high dark/gold contrast!)
      float keyBox = rectLight(R, vec3(-0.56, 0.74, 0.36), vec3(0.0, 1.0, 0.0), vec2(0.32, 0.14), rough);
      env += vec3(2.85, 2.45, 1.92) * keyBox;
      // Right vertical razor-crisp strip light (long bright golden-white rim streak on rings & bevels)
      float rightStrip = rectLight(R, vec3(0.84, 0.14, 0.42), vec3(0.0, 1.0, 0.0), vec2(0.068, 0.48), rough);
      env += vec3(2.40, 2.32, 2.38) * rightStrip;
      // Lower-left warm champagne kicker (illuminates lower armillary arcs & inner central gears)
      float lowKick = rectLight(R, vec3(-0.74, -0.58, 0.34), vec3(0.0, 1.0, 0.0), vec2(0.24, 0.10), rough);
      env += vec3(1.85, 1.38, 0.82) * lowKick;
      // Lower-right subtle warm counter-strip (sculpts bottom-right ring bevels)
      float lowRight = rectLight(R, vec3(0.58, -0.70, 0.42), vec3(0.0, 1.0, 0.0), vec2(0.18, 0.08), rough);
      env += vec3(1.45, 1.15, 0.76) * lowRight;
      // Overhead-back hair/edge strip light (blazing thin top chamfers)
      float topStrip = rectLight(R, vec3(0.06, 0.93, -0.28), vec3(0.0, 0.0, 1.0), vec2(0.42, 0.065), rough);
      env += vec3(2.65, 2.25, 1.80) * topStrip;
      // Tight off-axis pinpoint studio highlight (diamond glint on cabochon domes & chamfers)
      float pin = rectLight(R, vec3(-0.42, 0.56, 0.71), vec3(0.0, 1.0, 0.0), vec2(0.032, 0.032), rough * 0.55);
      env += vec3(3.8, 3.55, 3.15) * pin;
      return env;
    }

    // GGX specular microfacet distribution
    float ggxD(float NoH, float a) {
      float a2 = a * a;
      float d = NoH * NoH * (a2 - 1.0) + 1.0;
      return a2 / (3.14159265 * d * d + 1e-5);
    }

    float evalShadow(vec3 N) {
      if (uShadowPcf <= 0) return 1.0;
      vec3 sc = vShadow.xyz / vShadow.w * 0.5 + 0.5;
      if (sc.x <= 0.01 || sc.x >= 0.99 || sc.y <= 0.01 || sc.y >= 0.99 || sc.z >= 0.995) return 1.0;
      float ndl = max(dot(N, uKeyDir), 0.0);
      sc.z -= 0.0014 + 0.0028 * (1.0 - ndl);
      if (uShadowPcf == 1) return texture(uShadowMap, sc);
      // 9-tap Poisson soft shadow
      float s = 0.0;
      vec2 t = uShadowTexel * 1.65;
      s += texture(uShadowMap, vec3(sc.xy + vec2(-0.75, -0.75) * t, sc.z));
      s += texture(uShadowMap, vec3(sc.xy + vec2( 0.00, -1.00) * t, sc.z));
      s += texture(uShadowMap, vec3(sc.xy + vec2( 0.75, -0.75) * t, sc.z));
      s += texture(uShadowMap, vec3(sc.xy + vec2(-1.00,  0.00) * t, sc.z));
      s += texture(uShadowMap, vec3(sc.xy,                           sc.z));
      s += texture(uShadowMap, vec3(sc.xy + vec2( 1.00,  0.00) * t, sc.z));
      s += texture(uShadowMap, vec3(sc.xy + vec2(-0.75,  0.75) * t, sc.z));
      s += texture(uShadowMap, vec3(sc.xy + vec2( 0.00,  1.00) * t, sc.z));
      s += texture(uShadowMap, vec3(sc.xy + vec2( 0.75,  0.75) * t, sc.z));
      return s / 9.0;
    }

    float hash21(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    // Unified in-world handover material transformation:
    //  - 3 -> 4 (uDraft > 0): archival India ink on cotton paper -> molten brass rim -> brushed watchmaker metal
    //  - 4 -> 1 (uStoneMix > 0): brushed metal cools to sunlit matte pastel architectural stone matching Act I
    vec3 applyHandover(vec3 col, vec3 N, float NoV, float NoL, float shadow, float isGlass) {
      if (uDraft > 0.001) {
        vec2 suv = gl_FragCoord.xy / max(uRes, vec2(1.0));
        float metalMask = draftSlateFront(suv, uDraftP);
        float draftLocal = uDraft * (1.0 - metalMask);
        if (draftLocal > 0.001 || (metalMask > 0.02 && metalMask < 0.98)) {
          // Clean technical ink edges from bevels + smooth grazing silhouette (NO fwidth(N) triangle diagonals!)
          float sil = smoothstep(0.42, 0.90, pow(1.0 - NoV, 2.4));
          float edgeInk = clamp(max(vBevel * 0.90, sil * 0.84), 0.0, 1.0);
          // Subtle warm watercolour wash inside faces on archival cotton paper
          vec3 paperLin = pow(max(uPaper, vec3(0.01)), vec3(2.2));
          vec3 inkLin = pow(max(uInk, vec3(0.005)), vec3(2.2));
          vec3 faceTint = mix(paperLin * 0.95, paperLin * vec3(0.95, 0.90, 0.84), isGlass > 0.5 ? 0.14 : 0.42);
          // Rubies & hubs carry vermilion draughtsman callout ink
          vec3 strokeCol = (uMat > 2.5 && uMat < 3.5) ? mix(inkLin, uColor * 0.65, 0.62) : inkLin;
          // Along the crossing alchemy front, ink lines transition cleanly into antique burnished brass (never white blowout!)
          float frontBand = 4.0 * metalMask * (1.0 - metalMask) * uDraft;
          vec3 edgeBrass = mix(strokeCol, uAccent * 1.15, smoothstep(0.18, 0.68, metalMask));
          vec3 draftCol = mix(faceTint, edgeBrass, edgeInk * (isGlass > 0.5 ? 0.40 : 0.90));
          col = mix(col, draftCol, draftLocal);
          // Crisp golden rim highlight strictly on the darkening metal side of the crossing front
          col += uAccent * edgeInk * frontBand * smoothstep(0.28, 0.65, metalMask) * 0.65;
        }
      }
      if (uStoneMix > 0.001) {
        // Cool metallic reflections into matte sunlit pastel architectural stone matching Act I's lighting
        vec3 sunDir = normalize(vec3(-0.36, 0.58, 0.72));
        float sNdl = max(dot(N, sunDir), 0.0);
        float topFace = smoothstep(0.32, 0.80, N.y);
        float leftFace = smoothstep(-0.2, 0.75, -N.x);
        vec3 stoneAlbedo = mix(uStoneMid, uStoneLight, topFace * 0.76 + (1.0 - leftFace) * 0.24);
        if (uMat > 2.5 && uMat < 3.5) stoneAlbedo = mix(stoneAlbedo, uAccent * 1.1 + vec3(0.25), 0.55);
        vec3 amb = mix(uStoneMid * 0.56, uStoneSky * 0.95, 0.5 + 0.5 * N.y);
        vec3 stoneCol = stoneAlbedo * (amb * 0.64 + vec3(1.04, 0.99, 0.92) * sNdl * (0.45 + 0.55 * shadow) * 0.80) * vAO;
        stoneCol += uStoneLight * vBevel * 0.08 * (0.5 + 0.5 * sNdl);
        col = mix(col, stoneCol, uStoneMix);
      }
      return col;
    }

    void main() {
      vec3 N = normalize(vNorm);
      vec3 V = normalize(uCamPos - vWorld);
      if (dot(N, V) < -0.15) N = -N;
      float NoV = max(dot(N, V), 0.005);
      float NoL = max(dot(N, uKeyDir), 0.0);
      float shadow = evalShadow(N);
      float depthNorm = clamp((vViewZ - (uCamDist - 3.6)) / 7.2, 0.02, 0.98);
      // Parts further back fall darker (studio macro light inverse-square falloff)
      float depthFalloff = clamp(1.16 - (vViewZ - (uCamDist - 1.3)) * 0.145, 0.34, 1.18);

      // Break spotlight mask: intimate warm pool around ONE balance wheel, everything else deep dark
      float spotMask = 1.0;
      if (uBreakAmt > 0.001) {
        float dSpot = length(vWorld.xy - uSpotCenter.xy) / max(uSpotRadius, 0.2);
        float zSpot = smoothstep(1.6, 0.30, abs(vWorld.z - uSpotCenter.z));
        float pool = exp(-dSpot * dSpot * 2.25) * (0.30 + 0.70 * zSpot);
        spotMask = mix(1.0, 0.015 + 1.18 * pool, uBreakAmt);
      }

      // -------------------------------- Material 9: Exploded-view dashed golden arbor line
      if (uMat > 8.5) {
        float dash = smoothstep(0.32, 0.52, sin(vLocal.z * 26.0));
        if (dash < 0.05) discard;
        vec3 col = uColor * (1.25 + 0.3 * uKick) * uDim * spotMask;
        pixel = vec4(col * dash, depthNorm);
        return;
      }

      // -------------------------------- Material 4: Smoked Sapphire Glass Bridge
      if (uMat > 3.5 && uMat < 4.5) {
        vec3 R = reflect(-V, N);
        float fres = pow(1.0 - NoV, 4.2);
        vec3 envSharp = studioEnv(R, 0.042);
        vec3 envSoft = studioEnv(R, 0.22);
        // Deep smoky charcoal-bronze crystal (gears & hairspring clearly visible through!)
        vec3 body = uColor * 0.022 + vec3(0.010, 0.012, 0.016);
        vec3 refl = mix(envSoft * 0.09, envSharp * 0.28, fres) + vBevel * envSharp * 0.22;
        // Smooth razor-thin champagne-silver bevel rim (no shadow-map aliasing on thin crystal bevel!)
        vec3 edgeRim = mix(vec3(0.36, 0.40, 0.48), uAccent, 0.40) * (fres * 0.16 + vBevel * 0.13);
        vec3 col = (body + refl + edgeRim) * depthFalloff * uDim * spotMask;
        col = applyHandover(col, N, NoV, NoL, shadow, 1.0);
        float alpha = clamp(0.45 + fres * 0.34 + vBevel * 0.12, 0.40, 0.78);
        if (uDraft > 0.001) alpha = mix(alpha, clamp(0.18 + vBevel * 0.55, 0.15, 0.72), uDraft * (1.0 - draftSlateFront(gl_FragCoord.xy / max(uRes, vec2(1.0)), uDraftP)));
        pixel = vec4(col, alpha);
        return;
      }

      // -------------------------------- Material 3: Glossy Pigeon-Blood Ruby / Gemstone Cabochon
      if (uMat > 2.5 && uMat < 3.5) {
        vec3 R = reflect(-V, N);
        float fres = 0.065 + 0.935 * pow(1.0 - NoV, 5.0);
        // Tiny razor-sharp white diamond specular glint on smooth polished dome
        vec3 surfRefl = studioEnv(R, 0.018) * fres * 0.40;
        vec3 H = normalize(V + uKeyDir);
        float specDot = min(ggxD(max(dot(N, H), 0.0), 0.022) * 0.12, 3.2) * shadow;
        // Deep pigeon-blood translucent ruby: dark wine-burgundy perimeter + glowing crimson internal caustic!
        vec3 refractDir = refract(-V, N, 0.56);
        float caustic = pow(max(dot(refractDir, -uKeyDir), 0.0), 5.6);
        float domeDepth = pow(clamp(NoV, 0.0, 1.0), 1.75);
        vec3 deepCore = uColor * (0.032 + 0.095 * domeDepth);
        vec3 innerFire = uColor * (0.055 + 0.85 * caustic) * (0.52 + 0.48 * shadow) * (0.28 + 0.72 * domeDepth);
        innerFire += uColor * (uKick * 0.34 + uLume * 0.95) * (0.40 + 0.60 * domeDepth);
        vec3 col = (deepCore + innerFire + surfRefl + vec3(1.0, 0.96, 0.95) * specDot) * depthFalloff * uDim * spotMask;
        col = applyHandover(col, N, NoV, NoL, shadow, 0.0);
        pixel = vec4(col, depthNorm);
        return;
      }

      // -------------------------------- Material 5: Ivory Graduated Arc / Sub-Dial / Enamel Cover
      if (uMat > 4.5 && uMat < 5.5) {
        float r = length(vLocal.xy);
        float ang = atan(vLocal.y, vLocal.x);
        // Analytic radial graduations on the front face (z > 0, not bevel)
        float ink = 0.0;
        if (vLocal.z > 0.0 && vBevel < 0.5) {
          if (uBrush < 0.5) {
            float span = 1.01;
            float u = (ang + span) / (2.0 * span);
            if (u > 0.015 && u < 0.985) {
              float Nticks = 100.0;
              float idx = u * Nticks;
              float nearest = floor(idx + 0.5);
              float distA = abs(idx - nearest);
              float fw = max(fwidth(idx), 0.012);
              bool isMajor = mod(nearest + 0.1, 10.0) < 0.5;
              bool isMed = mod(nearest + 0.1, 5.0) < 0.5;
              float tickW = isMajor ? 0.145 : isMed ? 0.105 : 0.075;
              float lineMask = 1.0 - smoothstep(tickW - fw * 0.55, tickW + fw * 0.75, distA);
              // Crisp dark graduations radiating outward from inner arc radius (r=0.736)
              float tickLen = isMajor ? 0.168 : isMed ? 0.114 : 0.068;
              float rInner = 0.736;
              float radMask = smoothstep(rInner - 0.0035, rInner + 0.0035, r) *
                              (1.0 - smoothstep(rInner + tickLen - 0.0035, rInner + tickLen + 0.0035, r));
              float track = 1.0 - smoothstep(0.0022, 0.0052, abs(r - rInner));
              ink = max(lineMask * radMask, track * 0.72);
            }
          } else if (uBrush < 1.5) {
            // Full 360-degree crisp sub-dial track (24 radial ticks)
            float idx = (ang / 6.2831853 + 0.5) * 24.0;
            float nearest = floor(idx + 0.5);
            float distA = abs(idx - nearest);
            float fw = max(fwidth(idx), 0.02);
            bool isMajor = mod(nearest + 0.1, 6.0) < 0.5;
            float tickW = isMajor ? 0.11 : 0.065;
            float lineMask = 1.0 - smoothstep(tickW - fw * 0.5, tickW + fw * 0.7, distA);
            float rIn = isMajor ? 0.68 : 0.77;
            float radMask = smoothstep(rIn - 0.01, rIn + 0.01, r) * (1.0 - smoothstep(0.91, 0.93, r));
            float ringTrack = 1.0 - smoothstep(0.008, 0.020, abs(r - 0.92));
            ink = max(lineMask * radMask, ringTrack * 0.65);
          }
        }
        vec3 baseCol = mix(uColor, uLume > 0.5 ? uAccent * 1.4 : vec3(0.028, 0.024, 0.022), ink);
        vec3 R = reflect(-V, N);
        float fres = 0.04 + 0.96 * pow(1.0 - NoV, 5.0);
        float diff = 0.16 + 0.84 * NoL * (0.28 + 0.72 * shadow);
        vec3 spec = studioEnv(R, mix(0.28, 0.08, vBevel)) * fres * (0.35 + 0.65 * shadow);
        vec3 col = (baseCol * diff * 0.70 * vAO + spec * 0.34) * depthFalloff * uDim * spotMask;
        if (uLume > 0.5 && ink > 0.3) col += uAccent * ink * 0.55 * uDim;
        col = applyHandover(col, N, NoV, NoL, shadow, 0.0);
        pixel = vec4(col, depthNorm);
        return;
      }

      // -------------------------------- Material 6: Engine-Turned Guilloché Enamel Dial
      if (uMat > 5.5 && uMat < 6.5) {
        float r = length(vLocal.xy);
        float ang = atan(vLocal.y, vLocal.x);
        // Museum-grade silky Breguet flinqué / rose-engine guilloché (fine radial flutes + subtle concentric waves)
        float inCenter = 1.0 - smoothstep(0.71, 0.735, r);
        float radialWave = sin(ang * 96.0 + sin(r * 26.0) * 0.65);
        float fineRing = sin(r * 280.0);
        float fwA = clamp(fwidth(ang) * 90.0, 0.0, 4.0);
        float fwR = clamp(fwidth(r) * 240.0, 0.0, 4.0);
        float aaA = exp(-0.5 * fwA * fwA);
        float aaR = exp(-0.5 * fwR * fwR);
        vec3 T = normalize(uRot * vec3(-vLocal.y, vLocal.x, 1e-4));
        vec3 B = normalize(cross(N, T));
        // Delicate rose-engine normal relief (silky satin luster without coarse polka dots!)
        N = normalize(N + (T * cos(ang * 96.0 + sin(r * 26.0) * 0.65) * 0.052 * aaA + B * cos(r * 280.0) * 0.026 * aaR) * inCenter);
        N = normalize(N + T * sin(ang * 120.0) * 0.024 * (1.0 - inCenter) * aaA);

        // Analytic chapter ring (r in [0.74, 0.94]): railway minute track + 12 bold applied gold batons
        float ink = 0.0;
        float goldInlay = 0.0;
        if (vLocal.z > 0.0 && vBevel < 0.5) {
          float rail1 = 1.0 - smoothstep(0.0028, 0.0065, abs(r - 0.925));
          float rail2 = 1.0 - smoothstep(0.0028, 0.0065, abs(r - 0.875));
          float railInner = 1.0 - smoothstep(0.0028, 0.0065, abs(r - 0.735));
          float mIdx = (ang / 6.2831853 + 0.5) * 60.0;
          float mDist = abs(mIdx - floor(mIdx + 0.5));
          float fwM = max(fwidth(mIdx), 0.015);
          float mTick = (1.0 - smoothstep(0.08 - fwM, 0.08 + fwM, mDist)) *
                        smoothstep(0.872, 0.878, r) * (1.0 - smoothstep(0.922, 0.928, r));
          float hIdx = (ang / 6.2831853 + 0.5) * 12.0;
          float hDist = abs(hIdx - floor(hIdx + 0.5));
          float fwH = max(fwidth(hIdx), 0.008);
          bool isCardinal = mod(floor(hIdx + 0.5) + 0.1, 3.0) < 0.5;
          float hW = isCardinal ? 0.044 : 0.026;
          float hBaton = (1.0 - smoothstep(hW - fwH, hW + fwH, hDist)) *
                         smoothstep(0.755, 0.762, r) * (1.0 - smoothstep(0.858, 0.865, r));
          ink = max(max(rail1, rail2), max(mTick, railInner * 0.75));
          goldInlay = hBaton;
        }

        vec3 R = reflect(-V, N);
        float NoL2 = max(dot(N, uKeyDir), 0.0);
        float fres = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.01), 5.0);
        vec3 baseCol = uColor * (0.96 + 0.028 * radialWave * inCenter * aaA + 0.016 * fineRing * inCenter * aaR);
        baseCol = mix(baseCol, uLume > 0.5 ? vec3(0.45, 0.55, 0.65) : vec3(0.045, 0.055, 0.085), ink * 0.88);
        vec3 envG = studioEnv(R, 0.24);
        vec3 enamel = baseCol * (0.18 + 0.74 * NoL2 * (0.24 + 0.76 * shadow)) * 0.68 +
                      mix(vec3(0.20), baseCol, 0.65) * envG * (0.18 + 0.34 * fres) * (0.35 + 0.65 * shadow);
        vec3 indexCol = uAccent * studioEnv(R, 0.08) * (0.45 + 0.55 * shadow) + uAccent * 0.16;
        if (uLume > 0.5) indexCol += uAccent * 0.85;
        vec3 col = mix(enamel, indexCol, goldInlay) * vAO * depthFalloff * uDim * spotMask;
        pixel = vec4(col, depthNorm);
        return;
      }

      // -------------------------------- Material 7: Aventurine Moon-Phase Disc
      if (uMat > 6.5 && uMat < 7.5) {
        vec2 p = vLocal.xy;
        vec3 R = reflect(-V, N);
        float fres = 0.06 + 0.94 * pow(1.0 - NoV, 5.0);
        vec3 sky = vec3(0.014, 0.036, 0.145) * (0.65 + 0.40 * NoL);
        vec2 gUv = p * 9.5;
        vec2 cid = floor(gUv);
        vec2 fl = fract(gUv) - 0.5;
        float rnd = hash21(cid);
        vec2 sp = vec2(hash21(cid + 7.1), hash21(cid + 19.3)) - 0.5;
        float sd = length(fl - sp * 0.62);
        float star = step(0.36, rnd) * smoothstep(0.11, 0.018, sd) * (0.75 + 0.55 * sin(uTime * 2.5 + rnd * 30.0));
        float m1 = 1.0 - smoothstep(0.24, 0.26, length(p - vec2(0.0, 0.44)));
        float m2 = 1.0 - smoothstep(0.24, 0.26, length(p - vec2(0.0, -0.44)));
        float moonMask = max(m1, m2);
        vec3 moonCol = uAccent * (0.42 + 1.05 * studioEnv(R, 0.12)) * (0.45 + 0.55 * shadow);
        vec3 col = mix(sky + uAccent * star * 2.4, moonCol, moonMask);
        col += studioEnv(R, 0.045) * fres * 0.52;
        col *= depthFalloff * uDim * spotMask;
        col = applyHandover(col, N, NoV, NoL, shadow, 0.0);
        pixel = vec4(col, depthNorm);
        return;
      }

      // -------------------------------- Materials 0, 1, 2, 8: Brushed & Chamfered Conductors
      vec3 Tlocal;
      float grainCoord;
      float grainFreq;
      float stripeMod = 0.0;
      if (uBrush > 0.5 && uBrush < 1.5) {
        // Straight Côtes de Genève (Geneva stripes) on bridges & cocks
        Tlocal = vec3(0.0, 1.0, 0.0);
        grainCoord = vLocal.x;
        grainFreq = 460.0;
        float stripe = fract(vLocal.x * 6.0 + 0.5);
        stripeMod = (stripe - 0.5) * 0.28;
      } else {
        // Ultra-fine silky circular satin brushing around Z axis (matches luxury watch rings & wheels!)
        float rad = length(vLocal.xy);
        Tlocal = rad > 1e-4 ? vec3(-vLocal.y / rad, vLocal.x / rad, 0.0) : vec3(1.0, 0.0, 0.0);
        grainCoord = rad;
        grainFreq = 760.0;
      }

      vec3 Tw = uRot * Tlocal;
      vec3 T = Tw - N * dot(Tw, N);
      float tLen = length(T);
      T = tLen > 1e-4 ? T / tLen : normalize(cross(N, abs(N.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0)));
      vec3 B = normalize(cross(N, T));

      // Shimmer-free silky micro-lathed satin hairlines (analytic fwidth AA!)
      float fw = fwidth(grainCoord);
      float aa1 = exp(-pow(fw * grainFreq * 0.62, 2.0));
      float aa2 = exp(-pow(fw * grainFreq * 1.48, 2.0));
      float groove = sin(grainCoord * grainFreq) * aa1 * 0.58 +
                     sin(grainCoord * grainFreq * 1.93 + 1.7) * aa2 * 0.42;
      float brushMask = 1.0 - vBevel;

      vec3 Nsurf = normalize(N + B * (groove * 0.068 + stripeMod) * brushMask);
      float NoVs = max(dot(Nsurf, V), 0.005);

      vec3 F0 = uColor;
      vec3 F = F0 + (vec3(1.0) - F0) * pow(1.0 - NoVs, 5.0);

      // Strong anisotropic tangential stretch so rings & gears display long sweeping golden sheens!
      float anisoAmt = (uMat > 1.5 && uMat < 2.5) ? 0.24 : 0.62;
      vec3 bentN = normalize(Nsurf - T * dot(T, V) * (anisoAmt * 0.48 * brushMask));
      vec3 R = reflect(-V, bentN);
      vec3 Rsharp = reflect(-V, N);

      float baseRough = (uMat > 1.5 && uMat < 2.5) ? 0.12 : (uMat > 0.5 && uMat < 1.5) ? 0.17 : 0.20;
      float rough = mix(baseRough, 0.030, vBevel);

      vec3 envRefl;
      if (vBevel > 0.5) {
        envRefl = studioEnv(Rsharp, 0.030);
      } else {
        float spread = anisoAmt * 0.42;
        vec3 R1 = normalize(R + B * spread);
        vec3 R2 = normalize(R - B * spread);
        envRefl = (studioEnv(R, rough) * 0.44 +
                   studioEnv(R1, rough + 0.08) * 0.28 +
                   studioEnv(R2, rough + 0.08) * 0.28);
      }

      vec3 H = normalize(V + uKeyDir);
      float NoH = max(dot(vBevel > 0.5 ? N : Nsurf, H), 0.0);
      float specAlpha = mix(baseRough * 0.85, 0.038, vBevel);
      float D = ggxD(NoH, specAlpha);
      float directSpec = min(D * 0.16, 4.6) * max(dot(Nsurf, uKeyDir), 0.0) * shadow;

      // Conductors have near-ZERO diffuse (~1.6%): rich deep dark bronze in shadow, luminous brushed streaks!
      vec3 diffuse = uColor * 0.016 * (0.18 + 0.82 * NoL * shadow);
      float occ = vAO * (0.20 + 0.80 * shadow);
      vec3 spec = F * envRefl * occ + F * vec3(1.12, 1.02, 0.88) * directSpec;

      // Silky micro-brushed striations across circular & Geneva surfaces
      spec *= 1.0 + groove * 0.16 * brushMask;

      // Mirror-polished chamfer: crisp razor-thin bright line along every wheel, ring & bridge edge!
      if (vBevel > 0.5) {
        float edgeFres = pow(1.0 - NoV, 1.9);
        vec3 edgeGlint = mix(F0, vec3(1.0, 0.96, 0.86), 0.62 + 0.38 * edgeFres);
        spec += edgeGlint * (envRefl * 0.58 + directSpec * 0.95) * (0.45 + 0.55 * shadow);
        spec += edgeGlint * (0.18 + 0.28 * uKick) * edgeFres * (0.42 + 0.58 * shadow);
      }

      // Snare traveling ripple along cathedral gong wire (uBrush > 1.5 signals gong wire)
      if (uBrush > 1.5 && uSnare > 0.01) {
        float gongAng = atan(vLocal.y, vLocal.x);
        float ripple = pow(0.5 + 0.5 * cos(gongAng * 4.0 - uTime * 28.0), 4.0) * uSnare;
        spec += mix(uAccent, vec3(1.0, 0.94, 0.80), 0.5) * ripple * 1.45;
      }

      if (uMat > 1.5 && uMat < 2.5) {
        spec += uColor * (0.06 + 0.16 * pow(1.0 - NoVs, 2.5)) * (0.4 + 0.6 * shadow);
      }

      if (uLume > 0.5 && vBevel > 0.5) {
        spec += uAccent * (0.14 + 0.22 * uKick) * pow(1.0 - NoV, 2.0);
      }

      vec3 col = (diffuse + spec) * depthFalloff * uDim * spotMask;
      col = applyHandover(col, N, NoV, NoL, shadow, 0.0);
      pixel = vec4(col, depthNorm);
    }`;

  const BACKDROP_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform vec3 uBg, uPaper, uSkyTop, uSkyBot;
    uniform vec2 uRes;
    uniform float uBreakAmt, uDraft, uDraftP, uStoneMix;
    out vec4 pixel;
    float h21b(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }
    float vnoiseB(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(h21b(i), h21b(i + vec2(1.0, 0.0)), u.x),
        mix(h21b(i + vec2(0.0, 1.0)), h21b(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }
    void main() {
      vec2 uv = (v_uv - 0.5) * vec2(1.77, 1.0);
      float r2 = dot(uv, uv);
      // Deep studio slate with subtle soft center falloff
      vec3 col = uBg * (0.42 + 0.88 * exp(-r2 * 2.2)) * mix(1.0, 0.55, uBreakAmt);
      if (uDraft > 0.001) {
        float asp = uRes.x / max(uRes.y, 1.0);
        vec2 q = (v_uv - 0.5) * vec2(asp * 2.0, 2.0);
        float n1 = vnoiseB(q * 2.4 + vec2(2.7, -1.3));
        float n2 = vnoiseB(q * 6.4 + vec2(-n1 * 1.5, n1 * 1.3));
        float tooth = vnoiseB(gl_FragCoord.xy * 0.45);
        float rad = clamp(length(q) * 0.52, 0.0, 1.0);
        float front = rad * 0.56 + n1 * 0.28 + n2 * 0.16;
        float metalMask = smoothstep(front - 0.14, front + 0.14, uDraftP * 1.46 - 0.20);
        // Perceptually smooth ink-wash darkening into slate (pow corrects linear mid-gray blowout!)
        float paperW = pow(clamp(1.0 - metalMask, 0.0, 1.0), 1.85) * uDraft;
        vec3 paperLin = pow(max(uPaper * (0.97 + 0.03 * tooth), vec3(0.01)), vec3(2.2));
        col = mix(col, paperLin, paperW);
      }
      if (uStoneMix > 0.001) {
        vec3 sky = mix(uSkyBot, uSkyTop, smoothstep(0.05, 0.95, v_uv.y));
        col = mix(col, sky, uStoneMix);
      }
      // Very far background depth = 0.96 so DoF keeps slate smoothly soft
      pixel = vec4(col, 0.96);
    }`;

  const BLOOM_EXTRACT_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform sampler2D uScene;
    uniform vec2 uTexel;
    uniform float uThresh;
    out vec4 pixel;
    void main() {
      vec3 s = (
        texture(uScene, v_uv + vec2(-0.5, -0.5) * uTexel).rgb +
        texture(uScene, v_uv + vec2( 0.5, -0.5) * uTexel).rgb +
        texture(uScene, v_uv + vec2(-0.5,  0.5) * uTexel).rgb +
        texture(uScene, v_uv + vec2( 0.5,  0.5) * uTexel).rgb
      ) * 0.25;
      float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
      float knee = smoothstep(uThresh, uThresh + 0.75, luma);
      pixel = vec4(s * knee * min(1.0, 2.2 / max(luma, 1.0)), 1.0);
    }`;

  const BLOOM_BLUR_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform sampler2D uSrc;
    uniform vec2 uStep;
    out vec4 pixel;
    void main() {
      vec3 c = texture(uSrc, v_uv).rgb * 0.227027;
      c += (texture(uSrc, v_uv + uStep * 1.384615).rgb + texture(uSrc, v_uv - uStep * 1.384615).rgb) * 0.316216;
      c += (texture(uSrc, v_uv + uStep * 3.230769).rgb + texture(uSrc, v_uv - uStep * 3.230769).rgb) * 0.070270;
      pixel = vec4(c, 1.0);
    }`;

  const POST_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform sampler2D uScene, uBloom;
    uniform vec2 uTexel, uRes;
    uniform float uFocus, uDofStrength, uExposure, uBloomAmt, uTime, uDraft, uDraftP, uStoneMix;
    out vec4 pixel;

    vec3 aces(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }
    float h21p(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }
    float vnoiseP(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(h21p(i), h21p(i + vec2(1.0, 0.0)), u.x),
        mix(h21p(i + vec2(0.0, 1.0)), h21p(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    void main() {
      vec4 center = texture(uScene, v_uv);
      float coc = clamp((abs(center.a - uFocus) - 0.055) * uDofStrength, 0.0, 1.0);
      vec3 col = center.rgb;
      if (coc > 0.03) {
        float maxRad = coc * 3.6;
        // Fast skip on open studio slate where no nearby geometry can bokeh-bleed in
        bool skipBg = false;
        if (center.a > 0.94) {
          vec2 probe = uTexel * maxRad;
          float minA = min(
            min(texture(uScene, v_uv + vec2(probe.x, 0.0)).a, texture(uScene, v_uv - vec2(probe.x, 0.0)).a),
            min(texture(uScene, v_uv + vec2(0.0, probe.y)).a, texture(uScene, v_uv - vec2(0.0, probe.y)).a)
          );
          if (minA > 0.94) skipBg = true;
        }
        if (!skipBg) {
          // 8-tap Vogel golden-angle bokeh disc for creamy macro DoF at 4K <10ms
          vec3 acc = center.rgb;
          float wSum = 1.0;
          for (int i = 1; i <= 8; i++) {
            float fi = float(i);
            float r = sqrt(fi / 8.0) * maxRad;
            float a = fi * 2.39996323;
            vec2 off = vec2(cos(a), sin(a)) * uTexel * r;
            vec4 s = texture(uScene, v_uv + off);
            float sCoc = clamp((abs(s.a - uFocus) - 0.04) * uDofStrength, 0.0, 1.0);
            float w = (s.a < center.a - 0.04) ? sCoc : max(sCoc, coc * 0.65);
            w = max(w, 0.12);
            acc += s.rgb * w;
            wSum += w;
          }
          col = mix(center.rgb, acc / wSum, smoothstep(0.03, 0.25, coc));
        }
      }
      // Subtle optical bloom on specular glints only
      vec3 bloom = texture(uBloom, v_uv).rgb;
      col += bloom * uBloomAmt;

      // Subtle photographic vignette (disabled on un-converted archival cotton paper & cooled Act I sky!)
      float paperLocal = 0.0;
      if (uDraft > 0.001) {
        float asp = uRes.x / max(uRes.y, 1.0);
        vec2 q = (v_uv - 0.5) * vec2(asp * 2.0, 2.0);
        float n1 = vnoiseP(q * 2.4 + vec2(2.7, -1.3));
        float n2 = vnoiseP(q * 6.4 + vec2(-n1 * 1.5, n1 * 1.3));
        float rad = clamp(length(q) * 0.52, 0.0, 1.0);
        float front = rad * 0.56 + n1 * 0.28 + n2 * 0.16;
        float metalMask = smoothstep(front - 0.14, front + 0.14, uDraftP * 1.46 - 0.20);
        paperLocal = uDraft * (1.0 - metalMask);
      }
      vec2 vp = (v_uv - 0.5) * vec2(1.45, 1.0);
      float vig = mix(clamp(1.0 - dot(vp, vp) * 0.34, 0.58, 1.02), 1.0, max(paperLocal, uStoneMix * 0.85));
      col *= vig;

      // Exposure + ACES filmic tone map + sRGB gamma (archival paper bypasses ACES so RGB matches Act III 1:1!)
      vec3 filmic = pow(aces(col * uExposure), vec3(1.0 / 2.2));
      vec3 linearSrgb = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
      col = mix(filmic, linearSrgb, paperLocal);

      // Ultra-fine film grain (deterministic per pixel, subtle motion)
      float g = fract(sin(dot(gl_FragCoord.xy + floor(uTime * 24.0) * 0.17, vec2(12.9898, 78.233))) * 43758.5453);
      col += (g - 0.5) * 0.012 * (1.0 - paperLocal * 0.65);
      pixel = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`;

  // ---------------------------------------------------------------- Math helpers
  function rot3(x, y, z) {
    const cx = cos(x), sx = sin(x), cy = cos(y), sy = sin(y), cz = cos(z), sz = sin(z);
    // Column-major mat3 = Rz * Ry * Rx
    return [
      cy * cz, cy * sz, -sy,
      sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy,
      cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy,
    ];
  }

  function mul3(a, b) {
    const o = new Array(9);
    for (let c = 0; c < 3; c++) {
      for (let r = 0; r < 3; r++) {
        o[c * 3 + r] = a[r] * b[c * 3] + a[r + 3] * b[c * 3 + 1] + a[r + 6] * b[c * 3 + 2];
      }
    }
    return o;
  }

  function mul3v(m, v) {
    return [
      m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
      m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
      m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
    ];
  }

  function mul4(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] =
          a[r] * b[c * 4] +
          a[r + 4] * b[c * 4 + 1] +
          a[r + 8] * b[c * 4 + 2] +
          a[r + 12] * b[c * 4 + 3];
      }
    }
    return o;
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1 / Math.tan(fovRad * 0.5);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ]);
  }

  function mat4Ortho(l, r, b, t, n, f) {
    return new Float32Array([
      2 / (r - l), 0, 0, 0,
      0, 2 / (t - b), 0, 0,
      0, 0, -2 / (f - n), 0,
      -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1,
    ]);
  }

  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    len = hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1,
    ]);
  }

  function norm3(v) {
    const l = hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  // ---------------------------------------------------------------- Procedural Horology Meshes
  function buildMeshes(G) {
    const gl = G.gl;
    let data = [];

    function pushV(p, n, bevel, ao) {
      data.push(p[0], p[1], p[2], n[0], n[1], n[2], bevel, ao);
    }

    function triSmooth(a, na, b, nb, c, nc, bevel, ao = 1.0) {
      pushV(a, na, bevel, ao);
      pushV(b, nb, bevel, ao);
      pushV(c, nc, bevel, ao);
    }

    function quadSmooth(a, na, b, nb, c, nc, d, nd, bevel, ao = 1.0) {
      triSmooth(a, na, b, nb, c, nc, bevel, ao);
      triSmooth(a, na, c, nc, d, nd, bevel, ao);
    }

    function triFlat(a, b, c, bevel, ao = 1.0) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const n = norm3([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]);
      triSmooth(a, n, b, n, c, n, bevel, ao);
    }

    function quadFlat(a, b, c, d, bevel, ao = 1.0) {
      triFlat(a, b, c, bevel, ao);
      triFlat(a, c, d, bevel, ao);
    }

    const polar = (r, a, z = 0) => [r * cos(a), r * sin(a), z];

    // Smooth-normal chamfered swept band (closed or open arc) with mirror-polished 45° bevels
    function band(outer, inner, depth, bevelFrac = 0.14, closed = true, sharpOuter = false) {
      const n = outer.length;
      const outDir = new Array(n);
      for (let i = 0; i < n; i++) {
        const dx = outer[i][0] - inner[i][0];
        const dy = outer[i][1] - inner[i][1];
        const l = hypot(dx, dy) || 1;
        outDir[i] = [dx / l, dy / l];
      }
      const cross = (i) => {
        const a = outer[i], b = inner[i];
        const z0 = a[2] || 0;
        const pt = (r, z) => [mix(a[0], b[0], r), mix(a[1], b[1], r), z0 + z];
        const bz = depth * 0.66;
        return [
          pt(bevelFrac, depth),        // 0: outer front face edge
          pt(1 - bevelFrac, depth),    // 1: inner front face edge
          pt(1, bz),                   // 2: inner front bevel edge
          pt(1, -bz),                  // 3: inner back bevel edge
          pt(1 - bevelFrac, -depth),   // 4: inner back face edge
          pt(bevelFrac, -depth),       // 5: outer back face edge
          pt(0, -bz),                  // 6: outer back bevel edge
          pt(0, bz),                   // 7: outer front bevel edge
        ];
      };
      const pts = Array.from({ length: n }, (_, i) => cross(i));
      const count = closed ? n : n - 1;
      const S = 0.70710678;

      for (let i = 0; i < count; i++) {
        const j = (i + 1) % n;
        const A = pts[i], B = pts[j];
        const oi = outDir[i], oj = outDir[j];
        // For toothed gear outer contours, compute sharp edge normal per segment
        let eox = oi[0], eoy = oi[1];
        if (sharpOuter) {
          const tx = outer[j][0] - outer[i][0], ty = outer[j][1] - outer[i][1];
          const tl = hypot(tx, ty) || 1;
          // Outward perpendicular for CCW contour is (ty, -tx)
          eox = ty / tl; eoy = -tx / tl;
        }
        const nFront = [0, 0, 1], nBack = [0, 0, -1];
        const nInI = [-oi[0], -oi[1], 0], nInJ = [-oj[0], -oj[1], 0];
        const nInBFI = [-oi[0] * S, -oi[1] * S, S], nInBFJ = [-oj[0] * S, -oj[1] * S, S];
        const nInBBI = [-oi[0] * S, -oi[1] * S, -S], nInBBJ = [-oj[0] * S, -oj[1] * S, -S];

        const nOutI = sharpOuter ? [eox, eoy, 0] : [oi[0], oi[1], 0];
        const nOutJ = sharpOuter ? [eox, eoy, 0] : [oj[0], oj[1], 0];
        const nOutBFI = sharpOuter ? [eox * S, eoy * S, S] : [oi[0] * S, oi[1] * S, S];
        const nOutBFJ = sharpOuter ? [eox * S, eoy * S, S] : [oj[0] * S, oj[1] * S, S];
        const nOutBBI = sharpOuter ? [eox * S, eoy * S, -S] : [oi[0] * S, oi[1] * S, -S];
        const nOutBBJ = sharpOuter ? [eox * S, eoy * S, -S] : [oj[0] * S, oj[1] * S, -S];

        // 0: Front face
        quadSmooth(A[0], nFront, B[0], nFront, B[1], nFront, A[1], nFront, 0, 1.0);
        // 1: Inner front bevel
        quadSmooth(A[1], nInBFI, B[1], nInBFJ, B[2], nInBFJ, A[2], nInBFI, 1, 0.94);
        // 2: Inner wall
        quadSmooth(A[2], nInI, B[2], nInJ, B[3], nInJ, A[3], nInI, 0, 0.68);
        // 3: Inner back bevel
        quadSmooth(A[3], nInBBI, B[3], nInBBJ, B[4], nInBBJ, A[4], nInBBI, 1, 0.80);
        // 4: Back face
        quadSmooth(A[4], nBack, B[4], nBack, B[5], nBack, A[5], nBack, 0, 0.86);
        // 5: Outer back bevel
        quadSmooth(A[5], nOutBBI, B[5], nOutBBJ, B[6], nOutBBJ, A[6], nOutBBI, 1, 0.88);
        // 6: Outer wall
        quadSmooth(A[6], nOutI, B[6], nOutJ, B[7], nOutJ, A[7], nOutI, 0, 0.84);
        // 7: Outer front bevel
        quadSmooth(A[7], nOutBFI, B[7], nOutBFJ, B[0], nOutBFJ, A[0], nOutBFI, 1, 1.0);

        if (!closed && i === 0) {
          const capN = norm3([-(B[0][0] - A[0][0]), -(B[0][1] - A[0][1]), 0]);
          for (let k = 1; k < 7; k++) triSmooth(A[0], capN, A[k + 1], capN, A[k], capN, 1, 0.92);
        }
        if (!closed && j === n - 1) {
          const capN = norm3([B[0][0] - A[0][0], B[0][1] - A[0][1], 0]);
          for (let k = 1; k < 7; k++) triSmooth(B[0], capN, B[k], capN, B[k + 1], capN, 1, 0.92);
        }
      }
    }

    function ring(ro, ri, depth, start = 0, arc = TAU, segs = 160, bev = 0.14) {
      const closed = arc >= TAU - 1e-4;
      const steps = Array.from({ length: segs + (closed ? 0 : 1) }, (_, i) => start + (arc * i) / segs);
      band(steps.map((a) => polar(ro, a)), steps.map((a) => polar(ri, a)), depth, bev, closed, false);
    }

    // Solid chamfered disc / plate with smooth perimeter bevel
    function disc(r, depth, segs = 96, bevFrac = 0.045) {
      const rIn = r * (1 - bevFrac);
      const bz = depth * 0.62;
      const S = 0.70710678;
      for (let i = 0; i < segs; i++) {
        const a0 = (i * TAU) / segs, a1 = ((i + 1) * TAU) / segs;
        const c0 = cos(a0), s0 = sin(a0), c1 = cos(a1), s1 = sin(a1);
        const pf0 = [rIn * c0, rIn * s0, depth], pf1 = [rIn * c1, rIn * s1, depth];
        const pb0 = [rIn * c0, rIn * s0, -depth], pb1 = [rIn * c1, rIn * s1, -depth];
        const wf0 = [r * c0, r * s0, bz], wf1 = [r * c1, r * s1, bz];
        const wb0 = [r * c0, r * s0, -bz], wb1 = [r * c1, r * s1, -bz];
        const nF = [0, 0, 1], nB = [0, 0, -1];
        const nW0 = [c0, s0, 0], nW1 = [c1, s1, 0];
        const nBF0 = [c0 * S, s0 * S, S], nBF1 = [c1 * S, s1 * S, S];
        const nBB0 = [c0 * S, s0 * S, -S], nBB1 = [c1 * S, s1 * S, -S];
        // Front & back cap
        triSmooth([0, 0, depth], nF, pf0, nF, pf1, nF, 0, 1.0);
        triSmooth([0, 0, -depth], nB, pb1, nB, pb0, nB, 0, 0.85);
        // Chamfers + rim wall
        quadSmooth(wf0, nBF0, wf1, nBF1, pf1, nBF1, pf0, nBF0, 1, 1.0);
        quadSmooth(wb0, nW0, wb1, nW1, wf1, nW1, wf0, nW0, 0, 0.84);
        quadSmooth(pb0, nBB0, pb1, nBB1, wb1, nBB1, wb0, nBB0, 1, 0.88);
      }
    }

    // Bevelled rectangular strut/bar centered at (x, y, z), rotated by angle
    function bevelBar(x, y, w, len, angle, depth, z = 0, bev = 0.16, ao = 1.0) {
      const ca = cos(angle), sa = sin(angle);
      const hw = w * 0.5, hl = len * 0.5;
      const bw = min(hw * bev * 2.2, depth * 0.65), bz = depth * 0.66;
      const toW = (lx, ly, lz) => [x + lx * ca - ly * sa, y + lx * sa + ly * ca, z + lz];
      const outer = [
        toW(-hl, -hw, 0), toW(hl, -hw, 0), toW(hl, hw, 0), toW(-hl, hw, 0),
      ];
      const inner = [
        toW(-hl + bw, -hw + bw, 0), toW(hl - bw, -hw + bw, 0),
        toW(hl - bw, hw - bw, 0), toW(-hl + bw, hw - bw, 0),
      ];
      const S = 0.70710678;
      // Front & back flat faces
      quadSmooth(
        [inner[0][0], inner[0][1], z + depth], [0, 0, 1],
        [inner[1][0], inner[1][1], z + depth], [0, 0, 1],
        [inner[2][0], inner[2][1], z + depth], [0, 0, 1],
        [inner[3][0], inner[3][1], z + depth], [0, 0, 1],
        0, ao
      );
      quadSmooth(
        [inner[3][0], inner[3][1], z - depth], [0, 0, -1],
        [inner[2][0], inner[2][1], z - depth], [0, 0, -1],
        [inner[1][0], inner[1][1], z - depth], [0, 0, -1],
        [inner[0][0], inner[0][1], z - depth], [0, 0, -1],
        0, ao * 0.85
      );
      // 4 sides with crisp 45° chamfers
      const sideNormals = [
        [sa, -ca, 0], [ca, sa, 0], [-sa, ca, 0], [-ca, -sa, 0],
      ];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        const sn = sideNormals[i];
        const nbF = [sn[0] * S, sn[1] * S, S];
        const nbB = [sn[0] * S, sn[1] * S, -S];
        const oi = outer[i], oj = outer[j], ii = inner[i], ij = inner[j];
        quadSmooth(
          [oi[0], oi[1], z + bz], nbF, [oj[0], oj[1], z + bz], nbF,
          [ij[0], ij[1], z + depth], nbF, [ii[0], ii[1], z + depth], nbF, 1, ao
        );
        quadSmooth(
          [oi[0], oi[1], z - bz], sn, [oj[0], oj[1], z - bz], sn,
          [oj[0], oj[1], z + bz], sn, [oi[0], oi[1], z + bz], sn, 0, ao * 0.82
        );
        quadSmooth(
          [ii[0], ii[1], z - depth], nbB, [ij[0], ij[1], z - depth], nbB,
          [oj[0], oj[1], z - bz], nbB, [oi[0], oi[1], z - bz], nbB, 1, ao * 0.86
        );
      }
    }

    // Tapered bevelled spoke from r0 to r1 along angle
    function spoke(r0, r1, w0, w1, angle, depth, z = 0) {
      const ca = cos(angle), sa = sin(angle);
      const toW = (lx, ly, lz) => [lx * ca - ly * sa, lx * sa + ly * ca, z + lz];
      const hw0 = w0 * 0.5, hw1 = w1 * 0.5;
      const bw = min(w1 * 0.24, depth * 0.62), bz = depth * 0.65;
      const O = [toW(r0, -hw0, 0), toW(r1, -hw1, 0), toW(r1, hw1, 0), toW(r0, hw0, 0)];
      const I = [toW(r0 + bw, -hw0 + bw, 0), toW(r1 - bw, -hw1 + bw, 0), toW(r1 - bw, hw1 - bw, 0), toW(r0 + bw, hw0 - bw, 0)];
      quadFlat([I[0][0], I[0][1], z + depth], [I[1][0], I[1][1], z + depth], [I[2][0], I[2][1], z + depth], [I[3][0], I[3][1], z + depth], 0, 0.94);
      quadFlat([I[3][0], I[3][1], z - depth], [I[2][0], I[2][1], z - depth], [I[1][0], I[1][1], z - depth], [I[0][0], I[0][1], z - depth], 0, 0.82);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        quadFlat([O[i][0], O[i][1], z + bz], [O[j][0], O[j][1], z + bz], [I[j][0], I[j][1], z + depth], [I[i][0], I[i][1], z + depth], 1, 0.96);
        quadFlat([O[i][0], O[i][1], z - bz], [O[j][0], O[j][1], z - bz], [O[j][0], O[j][1], z + bz], [O[i][0], O[i][1], z + bz], 0, 0.78);
        quadFlat([I[i][0], I[i][1], z - depth], [I[j][0], I[j][1], z - depth], [O[j][0], O[j][1], z - bz], [O[i][0], O[i][1], z - bz], 1, 0.84);
      }
    }

    function upload() {
      const vao = G.createVertexArray();
      const buffer = G.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      gl.bindVertexArray(null);
      const mesh = { vao, count: data.length / 8 };
      data = [];
      return mesh;
    }

    // 1. Precision Swiss watch gears with fine involute-style teeth & tapered bevelled skeleton spokes
    function gear(teeth, spokeCount = 5, innerRim = 0.78, hubR = 0.25) {
      const outer = [], inner = [];
      const profile = [
        [0.00, 0.910], [0.14, 0.910], [0.24, 0.955], [0.34, 1.015],
        [0.44, 1.028], [0.56, 1.028], [0.66, 1.015], [0.76, 0.955], [0.86, 0.910],
      ];
      for (let i = 0; i < teeth; i++) {
        for (const [off, r] of profile) {
          const a = (TAU * (i + off)) / teeth;
          outer.push(polar(r, a));
          inner.push(polar(innerRim, a));
        }
      }
      band(outer, inner, 0.048, 0.10, true, true);
      ring(hubR, hubR * 0.44, 0.068, 0, TAU, 64, 0.16);
      for (let i = 0; i < spokeCount; i++) {
        const a = (i * TAU) / spokeCount;
        spoke(hubR * 0.88, innerRim * 1.03, 0.095, 0.056, a, 0.036, 0);
      }
      return upload();
    }

    // 2. Authentic Swiss club-tooth lever escape wheel (18 slender forward-raked hooked club teeth + 5-spoke skeleton)
    function buildEscapeWheel(teeth = 18) {
      const outer = [], inner = [];
      // Slender forward-raked Swiss lever club tooth: wide deep gullet, lean curved stem, distinct flat angled club impulse tip!
      const profile = [
        [0.00, 0.745], [0.22, 0.745], [0.34, 0.815], [0.49, 0.915],
        [0.64, 1.015], [0.76, 1.040], [0.81, 0.985], [0.64, 0.925],
        [0.50, 0.840], [0.40, 0.745],
      ];
      for (let i = 0; i < teeth; i++) {
        for (const [off, r] of profile) {
          const a = (TAU * (i + off)) / teeth;
          outer.push(polar(r, a));
          inner.push(polar(0.665, a));
        }
      }
      band(outer, inner, 0.044, 0.14, true, true);
      ring(0.24, 0.10, 0.068, 0, TAU, 56, 0.16);
      for (let i = 0; i < 5; i++) {
        const a = (i * TAU) / 5;
        spoke(0.21, 0.680, 0.072, 0.044, a, 0.032, 0);
      }
      return upload();
    }

    // 3. Swiss lever pallet fork (anchor arms + tapered stem + fork horns)
    function buildPalletFork() {
      // Main stem from pivot (0,0) down to (-0.95, 0)
      spoke(0.05, 0.92, 0.11, 0.065, PI, 0.038, 0);
      // Fork notch horns at end of stem
      bevelBar(-0.96, 0.065, 0.045, 0.18, 0.22, 0.036, 0);
      bevelBar(-0.96, -0.065, 0.045, 0.18, -0.22, 0.036, 0);
      // Two anchor pallet arms arching toward escape wheel
      bevelBar(0.26, 0.30, 0.095, 0.62, 0.84, 0.040, 0);
      bevelBar(0.26, -0.30, 0.095, 0.62, -0.84, 0.040, 0);
      ring(0.16, 0.06, 0.056, 0, TAU, 40, 0.18);
      return upload();
    }

    // 4. Rectangular faceted ruby pallet stone
    function buildPalletStone() {
      bevelBar(0, 0, 0.10, 0.24, 0, 0.048, 0, 0.22, 1.0);
      return upload();
    }

    // 5. Sculpted smoked-glass crescent/teardrop balance bridge (inspired by mockup!)
    function buildGlassBridge() {
      const segs = 128;
      const pts = [];
      for (let i = 0; i < segs; i++) {
        const a = (i * TAU) / segs;
        // Kidney / teardrop silhouette: full circular lobe around balance + sculpted swept tail toward lower-inner jewel
        const tail = exp(-pow(atan2(sin(a + 1.05), cos(a + 1.05)) * 1.45, 2));
        const r = 1.0 + 0.44 * tail;
        pts.push([r * cos(a), r * sin(a)]);
      }
      const depth = 0.058, bz = depth * 0.56, bev = 0.055, S = 0.70710678;
      const center = [0.08, -0.10];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        const p0 = pts[i], p1 = pts[j];
        const i0 = [mix(p0[0], center[0], bev), mix(p0[1], center[1], bev)];
        const i1 = [mix(p1[0], center[0], bev), mix(p1[1], center[1], bev)];
        const n0 = norm3([p0[0] - center[0], p0[1] - center[1], 0]);
        const n1 = norm3([p1[0] - center[0], p1[1] - center[1], 0]);
        const nF = [0, 0, 1], nB = [0, 0, -1];
        const nBF0 = [n0[0] * S, n0[1] * S, S], nBF1 = [n1[0] * S, n1[1] * S, S];
        const nBB0 = [n0[0] * S, n0[1] * S, -S], nBB1 = [n1[0] * S, n1[1] * S, -S];
        triSmooth([center[0], center[1], depth], nF, [i0[0], i0[1], depth], nF, [i1[0], i1[1], depth], nF, 0, 1.0);
        triSmooth([center[0], center[1], -depth], nB, [i1[0], i1[1], -depth], nB, [i0[0], i0[1], -depth], nB, 0, 0.9);
        quadSmooth([p0[0], p0[1], bz], nBF0, [p1[0], p1[1], bz], nBF1, [i1[0], i1[1], depth], nBF1, [i0[0], i0[1], depth], nBF0, 1, 1.0);
        quadSmooth([p0[0], p0[1], -bz], n0, [p1[0], p1[1], -bz], n1, [p1[0], p1[1], bz], n1, [p0[0], p0[1], bz], n0, 0, 0.88);
        quadSmooth([i0[0], i0[1], -depth], nBB0, [i1[0], i1[1], -depth], nBB1, [p1[0], p1[1], -bz], nBB1, [p0[0], p0[1], -bz], nBB0, 1, 0.9);
      }
      return upload();
    }

    // 6. Poised balance wheel (thin chamfered rim + 3 slim spokes + 12 radial timing poise weights)
    function buildBalanceWheel() {
      ring(1.0, 0.90, 0.048, 0, TAU, 128, 0.16);
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3 + 0.35;
        spoke(0.14, 0.92, 0.068, 0.044, a, 0.032, 0);
      }
      // 12 tiny gold timing screws projecting around the rim (signature macro horology detail!)
      for (let i = 0; i < 12; i++) {
        const a = (i * TAU) / 12 + 0.12;
        bevelBar(1.035 * cos(a), 1.035 * sin(a), 0.040, 0.085, a, 0.028, 0, 0.22);
      }
      return upload();
    }

    // 7. Sleek tapered watchmaker's balance cock (pointer bridge arching to central ruby chaton)
    function buildBalanceCock() {
      spoke(0.18, 1.08, 0.115, 0.048, PI * 0.5, 0.034, 0);
      ring(0.21, 0.11, 0.048, 0, TAU, 44, 0.18);
      return upload();
    }

    // 8. Fine 14-turn blued-steel Archimedean spiral hairspring
    function buildHairspring(turns = 14) {
      const a = [], b = [];
      const stepsPerTurn = 36;
      const total = turns * stepsPerTurn;
      for (let i = 0; i <= total; i++) {
        const u = i / total;
        const ang = i * (TAU / stepsPerTurn);
        const r = mix(0.19, 0.87, u);
        a.push(polar(r + 0.0085, ang));
        b.push(polar(r - 0.0085, ang));
      }
      band(a, b, 0.020, 0.22, false, false);
      return upload();
    }

    // 9. Smooth domed gemstone cabochon (oblate hemisphere with exact analytic spherical normals!)
    function buildCabochon() {
      const segs = 36, rings = 10;
      for (let r = 0; r < rings; r++) {
        const t0 = (r * PI * 0.5) / rings;
        const t1 = ((r + 1) * PI * 0.5) / rings;
        const sr0 = cos(t0), z0 = sin(t0) * 0.56;
        const sr1 = cos(t1), z1 = sin(t1) * 0.56;
        for (let i = 0; i < segs; i++) {
          const a0 = (i * TAU) / segs, a1 = ((i + 1) * TAU) / segs;
          const p00 = [sr0 * cos(a0), sr0 * sin(a0), z0];
          const p10 = [sr0 * cos(a1), sr0 * sin(a1), z0];
          const p11 = [sr1 * cos(a1), sr1 * sin(a1), z1];
          const p01 = [sr1 * cos(a0), sr1 * sin(a0), z1];
          const n00 = norm3([sr0 * cos(a0), sr0 * sin(a0), sin(t0) / 0.56]);
          const n10 = norm3([sr0 * cos(a1), sr0 * sin(a1), sin(t0) / 0.56]);
          const n11 = norm3([sr1 * cos(a1), sr1 * sin(a1), sin(t1) / 0.56]);
          const n01 = norm3([sr1 * cos(a0), sr1 * sin(a0), sin(t1) / 0.56]);
          if (r < rings - 1) {
            quadSmooth(p00, n00, p10, n10, p11, n11, p01, n01, 0, 1.0);
          } else {
            triSmooth(p00, n00, p10, n10, [0, 0, 0.56], [0, 0, 1], 0, 1.0);
          }
        }
      }
      return upload();
    }

    // 10. Turned gold chaton bezel setting cradling a cabochon
    function buildChaton() {
      ring(1.0, 0.68, 0.14, 0, TAU, 56, 0.22);
      return upload();
    }

    // 11. Slotted watch screw with recessed dark central slot
    function buildScrew() {
      ring(1.0, 0.10, 0.12, 0.12, PI - 0.24, 28, 0.20);
      ring(1.0, 0.10, 0.12, PI + 0.12, PI - 0.24, 28, 0.20);
      disc(0.82, 0.05, 32, 0.06);
      return upload();
    }

    // 12. Tourbillon cage (chamfered ring + 3 graceful lyre/cross bridge arms + central jewel mount)
    function buildTourbillonCage() {
      ring(1.0, 0.90, 0.050, 0, TAU, 128, 0.16);
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3;
        spoke(0.18, 0.92, 0.084, 0.054, a, 0.036, 0.055);
        spoke(0.18, 0.92, 0.084, 0.054, a + PI / 3, 0.032, -0.055);
      }
      ring(0.22, 0.11, 0.072, 0, TAU, 44, 0.18);
      return upload();
    }

    // 13. Precision toothed rack bar (for the impossible Penrose triangle of racks!)
    function buildRackBar(teeth = 13) {
      // Main bevelled beam spanning [-1.05, +1.05] so equilateral corners overlap tightly!
      bevelBar(0, -0.02, 0.21, 2.18, 0, 0.075, 0, 0.14, 1.0);
      // 13 crisp trapezoidal bevelled rack teeth along the outward (+Y) edge
      for (let i = 0; i < teeth; i++) {
        const tx = mix(-0.84, 0.84, i / (teeth - 1));
        bevelBar(tx, 0.125, 0.095, 0.075, 0, 0.062, 0, 0.18, 0.96);
      }
      return upload();
    }

    // 14. Faceted Dauphine watch hand (two crisp angled planes meeting at a bright center spine!)
    function buildDauphineHand() {
      const tip = [1.0, 0, 0.008];
      const tail = [-0.22, 0, 0.008];
      const crest = [0.04, 0, 0.056];
      const left = [0.02, 0.078, 0.004];
      const right = [0.02, -0.078, 0.004];
      const back = [0.04, 0, -0.018];
      // Upper faceted diamond planes (bevel=1 along spine edges for razor catchlights!)
      triFlat(crest, left, tip, 1, 1.0);
      triFlat(crest, tip, right, 0, 0.92);
      triFlat(crest, tail, left, 0, 0.92);
      triFlat(crest, right, tail, 1, 1.0);
      // Underside
      triFlat(back, tip, left, 0, 0.78);
      triFlat(back, right, tip, 0, 0.78);
      triFlat(back, left, tail, 0, 0.78);
      triFlat(back, tail, right, 0, 0.78);
      return upload();
    }

    // 15. Astrolabe Filigree Rete (off-center ecliptic ring + outer ring + 8 flame star pointers!)
    function buildRete() {
      // Outer structural filigree ring
      ring(0.95, 0.89, 0.024, 0, TAU, 128, 0.18);
      // Off-center ecliptic ring (classic astrolabe!)
      const eclO = [], eclI = [];
      const segs = 96;
      for (let i = 0; i < segs; i++) {
        const a = (i * TAU) / segs;
        eclO.push([0.56 * cos(a), 0.22 + 0.56 * sin(a), 0.012]);
        eclI.push([0.48 * cos(a), 0.22 + 0.48 * sin(a), 0.012]);
      }
      band(eclO, eclI, 0.024, 0.18, true, false);
      // Cross equatorial filigree bars
      spoke(0.14, 0.90, 0.042, 0.028, 0, 0.020, 0.008);
      spoke(0.14, 0.90, 0.042, 0.028, PI, 0.020, 0.008);
      spoke(0.14, 0.90, 0.042, 0.028, PI * 0.5, 0.020, 0.008);
      spoke(0.14, 0.90, 0.042, 0.028, -PI * 0.5, 0.020, 0.008);
      // 8 curved flame-tip star pointers reaching inward from rings
      const ptrAngles = [0.45, 1.15, 2.02, 2.75, 3.62, 4.35, 5.18, 5.88];
      for (let i = 0; i < ptrAngles.length; i++) {
        const a = ptrAngles[i];
        const rStart = i % 2 === 0 ? 0.89 : 0.58;
        const rEnd = i % 2 === 0 ? 0.62 : 0.34;
        spoke(rEnd, rStart, 0.012, 0.048, a, 0.022, 0.016);
      }
      ring(0.15, 0.07, 0.036, 0, TAU, 40, 0.20);
      return upload();
    }

    // 16. Ivory Graduated Arc + surrounding stepped polished gold bezel frame
    function buildIvoryArc() {
      ring(0.985, 0.725, 0.040, -1.04, 2.08, 96, 0.08);
      return upload();
    }

    function buildIvoryBezel() {
      // Outer golden rim, inner golden rim, backing plate, and end-cap walls
      ring(1.022, 0.975, 0.062, -1.07, 2.14, 112, 0.18);
      ring(0.735, 0.692, 0.060, -1.07, 2.14, 112, 0.18);
      ring(1.015, 0.700, 0.030, -1.065, 2.13, 96, 0.14);
      // Two end-cap gold bars sealing the arc ends
      for (const a of [-1.055, 1.055]) {
        bevelBar(0.858 * cos(a), 0.858 * sin(a), 0.044, 0.33, a, 0.062, 0, 0.20);
      }
      return upload();
    }

    // 17. Exploded-view slender dashed arbor rod (along Z from -1 to +1)
    function buildAxisLine() {
      const segs = 12, r = 0.012;
      for (let i = 0; i < segs; i++) {
        const a0 = (i * TAU) / segs, a1 = ((i + 1) * TAU) / segs;
        const n0 = [cos(a0), sin(a0), 0], n1 = [cos(a1), sin(a1), 0];
        quadSmooth(
          [r * n0[0], r * n0[1], -1], n0, [r * n1[0], r * n1[1], -1], n1,
          [r * n1[0], r * n1[1], 1], n1, [r * n0[0], r * n0[1], 1], n0, 0, 1.0
        );
      }
      return upload();
    }

    // 18. Climbing-Crown Stepped Ratchet-Stair Block (16 of these form the impossible climbing escape crown!)
    // Split into clean architectural step column + separate ratchet tooth nose so 4->1 can retract the noses cleanly!
    function buildCrownStep() {
      // Main stepped stair-block column
      bevelBar(0.0, 0.0, 0.30, 0.34, 0, 0.22, -0.15, 0.15, 0.96);
      // Crisp bright stepped top tread cap overhanging slightly like a watchmaker's stair tread
      bevelBar(0.0, 0.0, 0.33, 0.37, 0, 0.036, 0.068, 0.20, 1.0);
      // Secondary lower architectural collar moulding on the column flank
      bevelBar(0.0, 0.0, 0.32, 0.35, 0, 0.026, -0.09, 0.20, 0.90);
      return upload();
    }
    function buildCrownNose() {
      // Forward-raked Swiss club-tooth ratchet nose projecting outward along +X from the step
      bevelBar(0.24, 0.045, 0.105, 0.23, 0.34, 0.052, 0.025, 0.20, 1.0);
      return upload();
    }

    // 19. Climbing-Crown Inner Wheel Core (spoked base ring sitting cleanly under the 16 climbing steps)
    function buildCrownCore() {
      ring(0.76, 0.62, 0.052, 0, TAU, 96, 0.16);
      ring(0.28, 0.12, 0.078, 0, TAU, 56, 0.18);
      for (let i = 0; i < 5; i++) {
        const a = (i * TAU) / 5;
        spoke(0.24, 0.65, 0.088, 0.054, a, 0.038, 0);
      }
      return upload();
    }

    // 20. Mainspring Barrel Drum (36-tooth outer brass barrel rim + deep recessed chamber)
    function buildBarrelDrum() {
      const outer = [], inner = [], teeth = 36;
      const profile = [
        [0.00, 0.93], [0.18, 0.93], [0.30, 1.01], [0.50, 1.02], [0.70, 1.01], [0.82, 0.93],
      ];
      for (let i = 0; i < teeth; i++) {
        for (const [off, r] of profile) {
          const a = (TAU * (i + off)) / teeth;
          outer.push(polar(r, a));
          inner.push(polar(0.81, a));
        }
      }
      band(outer, inner, 0.11, 0.12, true, true);
      // Recessed dark metallic barrel floor sitting at z = -0.08
      const segs = 64, rF = 0.83, zF = -0.075;
      for (let i = 0; i < segs; i++) {
        const a0 = (i * TAU) / segs, a1 = ((i + 1) * TAU) / segs;
        triSmooth([0, 0, zF], [0, 0, 1], [rF * cos(a0), rF * sin(a0), zF], [0, 0, 1], [rF * cos(a1), rF * sin(a1), zF], [0, 0, 1], 0, 0.48);
        triSmooth([0, 0, zF - 0.03], [0, 0, -1], [rF * cos(a1), rF * sin(a1), zF - 0.03], [0, 0, -1], [rF * cos(a0), rF * sin(a0), zF - 0.03], [0, 0, -1], 0, 0.65);
      }
      return upload();
    }

    // 21. Bold 5.5-turn Blued-Steel Mainspring Coil (visibly tightens inside the barrel during build!)
    function buildMainspringCoil(turns = 5.5) {
      const a = [], b = [];
      const stepsPerTurn = 36, total = Math.round(turns * stepsPerTurn);
      for (let i = 0; i <= total; i++) {
        const u = i / total;
        const ang = i * (TAU / stepsPerTurn);
        const r = mix(0.24, 0.78, u);
        a.push(polar(r + 0.022, ang));
        b.push(polar(r - 0.022, ang));
      }
      band(a, b, 0.046, 0.18, false, false);
      return upload();
    }

    // 22. Skeletonized 24-tooth Sawtooth Steel Ratchet Wheel (open spoked center shows coiled blued mainspring beneath!)
    function buildRatchetWheel(teeth = 24) {
      const outer = [], inner = [];
      const profile = [
        [0.00, 0.84], [0.06, 1.03], [0.16, 1.03], [0.58, 0.91], [0.92, 0.84],
      ];
      for (let i = 0; i < teeth; i++) {
        for (const [off, r] of profile) {
          const a = (TAU * (i + off)) / teeth;
          outer.push(polar(r, a));
          inner.push(polar(0.70, a));
        }
      }
      band(outer, inner, 0.048, 0.14, true, true);
      ring(0.28, 0.12, 0.068, 0, TAU, 48, 0.18);
      for (let i = 0; i < 5; i++) {
        const a = (i * TAU) / 5;
        spoke(0.25, 0.72, 0.088, 0.056, a, 0.036, 0);
      }
      return upload();
    }

    // 23. Watchmaker's Winding Click Pawl (pivoted beak engaging the ratchet + curved click spring tail)
    function buildWindingClick() {
      ring(0.18, 0.07, 0.056, 0, TAU, 40, 0.20);
      // Forward curved pawl arm + sharp ratchet-locking beak reaching to (+0.78, -0.06)
      bevelBar(0.36, 0.04, 0.14, 0.68, 0.08, 0.044, 0, 0.18, 1.0);
      bevelBar(0.68, -0.06, 0.11, 0.28, -0.68, 0.044, 0, 0.20, 1.0);
      // Slender trailing click-spring finger reaching back-left
      bevelBar(-0.42, -0.08, 0.055, 0.76, -0.22, 0.032, 0, 0.20, 0.95);
      return upload();
    }

    // Build all meshes once
    const wheels = [
      gear(48, 5, 0.79, 0.24),
      gear(36, 5, 0.77, 0.25),
      gear(30, 4, 0.76, 0.26),
      gear(32, 5, 0.78, 0.24), // odd-train equal-size gear!
      gear(24, 4, 0.74, 0.27),
    ];
    const pinion = gear(16, 4, 0.64, 0.28);
    const escapeWheel = buildEscapeWheel(18);
    const crownStep = buildCrownStep();
    const crownNose = buildCrownNose();
    const crownCore = buildCrownCore();
    const barrelDrum = buildBarrelDrum();
    const mainspringCoil = buildMainspringCoil(5.5);
    const ratchetWheel = buildRatchetWheel(24);
    const windingClick = buildWindingClick();
    disc(0.84, 0.030, 72, 0.06); const barrelGlass = upload();
    const palletFork = buildPalletFork();
    const palletStone = buildPalletStone();
    const glassBridge = buildGlassBridge();
    const balanceWheel = buildBalanceWheel();
    const balanceCock = buildBalanceCock();
    const hairspring = buildHairspring(14);
    const cabochon = buildCabochon();
    const chaton = buildChaton();
    const screw = buildScrew();
    const tourbCage = buildTourbillonCage();
    const rackBar = buildRackBar(13);
    const dauphineHand = buildDauphineHand();
    const rete = buildRete();
    const ivoryArc = buildIvoryArc();
    const ivoryBezel = buildIvoryBezel();
    const axisLine = buildAxisLine();

    ring(1.0, 0.885, 0.048, 0, TAU, 144, 0.16); const armRing = upload();
    ring(1.0, 0.942, 0.032, 0, TAU, 128, 0.18); const thinRing = upload();
    ring(1.0, 0.974, 0.020, 0, TAU, 112, 0.20); const gongWire = upload();
    disc(1.0, 0.042, 112, 0.04); const dialPlate = upload();
    ring(1.055, 0.955, 0.095, 0, TAU, 128, 0.20); const dialBezel = upload();
    ring(1.0, 0.88, 0.036, 0, TAU, 80, 0.20); const subDialRing = upload();
    // Scalloped classic double-cloud moon-phase cover mask (lower half + twin cloud lobes)
    ring(1.01, 0.02, 0.028, PI + 0.05, PI - 0.10, 48, 0.12);
    for (const cx of [-0.42, 0.42]) {
      const segs = 28, rC = 0.38;
      for (let i = 0; i < segs; i++) {
        const a0 = (i * TAU) / segs, a1 = ((i + 1) * TAU) / segs;
        triSmooth([cx, -0.10, 0.028], [0, 0, 1], [cx + rC * cos(a0), -0.10 + rC * sin(a0), 0.028], [0, 0, 1], [cx + rC * cos(a1), -0.10 + rC * sin(a1), 0.028], [0, 0, 1], 0, 0.98);
      }
    }
    const moonCover = upload();
    bevelBar(0.48, 0, 0.038, 1.0, 0, 0.024, 0, 0.22); const planetArm = upload();
    bevelBar(0.45, 0, 0.075, 0.95, 0, 0.038, 0, 0.18); const hammerBar = upload();

    return {
      wheels, pinion, escapeWheel, crownStep, crownNose, crownCore, barrelDrum, mainspringCoil, ratchetWheel,
      windingClick, barrelGlass, palletFork, palletStone, glassBridge, balanceWheel,
      balanceCock, hairspring, cabochon, chaton, screw, tourbCage, rackBar, dauphineHand,
      rete, ivoryArc, ivoryBezel, axisLine, armRing, thinRing, gongWire, dialPlate,
      dialBezel, subDialRing, moonCover, planetArm, hammerBar,
    };
  }

  // ---------------------------------------------------------------- Chapter Arrangements
  // Every slot: [x, y, z, rx, ry, rz, scale, visible]
  // Uniform slot structure guarantees smooth continuous morphing with zero cuts or pops.
  const orbit = (r, a, z = 0) => [r * cos(a), r * sin(a), z];

  function arrangement(chapter, bar, beat) {
    const sway = 0.055 * sin(bar * 0.85);

    // Default hero arrangement: ORRERY (framed like 02-clockwork-orrery.jpg: monumental centered sculpture, dark surround!)
    const rings = [
      [0, 0, -0.48,  0.14,  0.18,  0.06, 2.38, 1],
      [0, 0, -0.24, -0.34,  0.38, -0.10, 2.04, 1],
      [0, 0, -0.02,  0.46, -0.34,  0.16, 1.72, 1],
      [0, 0, -0.16, -0.18, -0.52,  0.28, 1.44, 0.95],
    ];
    // 5 interlocking central skeleton gears brought slightly forward so they sparkle cleanly inside the rings!
    const gears = [
      [ 0.00,  0.36,  0.04, 0, 0, 0, 0.74, 1],
      [-0.72,  0.54, -0.12, 0, 0, 0, 0.58, 1],
      [ 0.72,  0.54, -0.14, 0, 0, 0, 0.56, 1],
      [-0.50, -0.48, -0.14, 0, 0, 0, 0.64, 1],
      [ 0.52, -0.46, -0.16, 0, 0, 0, 0.60, 1],
    ];
    // Left & right balance wheel assemblies on dark smoked-glass kidney bridges sitting cleanly IN FRONT!
    const balances = [
      [-1.46, -0.12, 0.76, 0.05,  0.22, -0.14, 0.66, 1],
      [ 1.46, -0.08, 0.76, 0.04, -0.22,  0.14, 0.66, 1],
    ];
    // Flanking ivory graduated arcs neatly embracing the outside of the left & right balances!
    const arcs = [
      [-0.98, -0.10, 0.44, 0.04,  0.14, PI + 0.12, 1.70, 1],
      [ 0.98,  0.08, 0.44, 0.04, -0.14,      0.12, 1.70, 1],
    ];
    // Escape wheel + pallet fork (subtly tucked in orrery, HERO in escapement)
    const escape = [0.00, -0.02, -0.42, 0, 0, 0, 0.44, 0.0];
    const pallet = [0.00, -0.95, -0.40, 0, 0, 0, 0.42, 0.0];
    // Dial face assembly (hidden behind in movement chapters, HERO in dial)
    const dial = [0, 0, -0.90, 0, PI, 0, 0.42, 0.0];
    // Penrose triangle of racks (hidden unless odd-train)
    const penrose = [0, 0, 0.40, 0, 0, 0, 0.001, 0.0];
    // Refined central ruby sun
    const sun = [0, 0.04, 0.34, 0, 0, 0, 0.145, 1.0];
    // Planets on golden arms
    const planets = [0, 1, 2].map((i) => {
      const a = i * (TAU / 3) + bar * 0.34 + 0.08 * sin(beat * PI * 0.5 + i);
      const rad = 0.88 + i * 0.30;
      return [...orbit(rad, a, 0.22 + i * 0.08), 0, 0, a, 0.095 + i * 0.015, 1.0];
    });
    // Camera framing defaults: [camDist, camPitch, camYaw, camRoll, focusZ]
    let cam = [8.7, -0.10, -0.08, -0.018, 0.45];

    if (chapter === 'escapement') {
      // EXTREME MACRO BEAT SHOWPIECE: oblique Penrose climbing-crown escape wheel + ruby pallet fork + huge balance!
      // Crown tilted rx = -0.81 (-(PI/2 - 0.76)) so straight-on view sees the exact 0.76 rad isometric climbing illusion!
      escape.splice(0, 8, -0.34, 0.16, 0.44, -0.81, 0.0, 0.0, 1.42, 1.0);
      pallet.splice(0, 8,  0.56, -0.44, 0.52, 0.18, -0.18, 0.78, 0.94, 1.0);
      balances[0] = [1.20, -0.46, 0.58, 0.12, -0.22, -0.38, 0.78, 1.0];
      balances[1] = [-1.55, -0.78, -0.95, 0.10, 0.20, 0.15, 0.44, 0.38];
      gears[0] = [-1.34,  0.76, -1.00, 0.12, 0.08, 0, 0.70, 0.82];
      gears[1] = [ 1.28,  0.84, -1.18, 0.10, -0.12, 0, 0.60, 0.78];
      gears[2] = [-0.94, -0.96, -1.08, 0.15, 0.06, 0, 0.64, 0.78];
      gears[3] = [ 0.18,  0.04, -1.28, 0.08, 0.04, 0, 0.84, 0.68];
      gears[4] = [ 1.55,  0.10, -1.32, 0.10, -0.10, 0, 0.52, 0.58];
      rings[0] = [0, 0, -1.38, 0.24, 0.18, 0, 2.24, 0.62];
      rings[1] = [0, 0, -1.58, -0.32, 0.42, 0, 1.88, 0.42];
      rings[2] = [0, 0, -1.70, 0.45, -0.35, 0, 1.50, 0.0];
      rings[3] = [0, 0, -1.75, 0, 0, 0, 1.10, 0.0];
      arcs[0] = [-1.8, 0, -1.4, 0, 0.4, PI, 0.01, 0.0];
      arcs[1] = [ 1.8, 0, -1.4, 0, -0.4, 0, 0.01, 0.0];
      sun.splice(0, 8, -0.34, 0.16, 0.56, -0.81, 0.0, 0, 0.15, 1.0);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      cam = [7.8, -0.02, 0.02, 0.008, 0.52];
    }

    if (chapter === 'tourbillon') {
      // CENTERED 3-AXIS FLYING TOURBILLON: nested architectural cages spinning on crossed axes!
      const tSpin = bar * 0.62;
      rings[0] = [0, 0, 0.15,  0.38 + tSpin * 0.55,  0.22 + tSpin * 0.40,  0.18, 2.08, 1.0];
      rings[1] = [0, 0, 0.15, -0.78 - tSpin * 0.72,  0.66 + tSpin * 0.52, -0.30, 1.66, 1.0];
      rings[2] = [0, 0, 0.15,  0.54 + tSpin * 0.48, -0.88 - tSpin * 0.80,  0.65, 1.28, 1.0];
      rings[3] = [0, 0, -0.90, 0.18, -0.24, 0, 0.01, 0.0];
      balances[0] = [0.0, 0.0, 0.16, 0.24 * sin(tSpin), 0.26 * cos(tSpin), 0, 0.88, 1.0];
      balances[1] = [0.0, 0.0, -0.95, 0, 0, 0, 0.01, 0.0];
      escape.splice(0, 8, 0.0, 0.0, -0.10, -0.18 * cos(tSpin), 0.22 * sin(tSpin), 0, 0.78, 1.0);
      pallet.splice(0, 8, 0.0, -0.58, -0.05, 0, 0, PI * 0.5, 0.55, 0.85);
      gears[0] = [-1.10,  0.88, -1.15, 0, 0, 0, 0.64, 0.68];
      gears[1] = [ 1.12,  0.86, -1.18, 0, 0, 0, 0.58, 0.68];
      gears[2] = [-1.08, -0.90, -1.20, 0, 0, 0, 0.60, 0.68];
      gears[3] = [ 1.08, -0.88, -1.22, 0, 0, 0, 0.62, 0.68];
      gears[4] = [ 0.00,  0.00, -1.28, 0, 0, 0, 0.78, 0.62];
      arcs[0] = [-1.8, 0, -1.4, 0, 0, PI, 0.01, 0.0];
      arcs[1] = [ 1.8, 0, -1.4, 0, 0,  0, 0.01, 0.0];
      sun.splice(0, 8, 0, 0, 0.30, 0, 0, 0, 0.15, 1.0);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      cam = [8.1, -0.10, 0.06, -0.02, 0.22];
    }

    if (chapter === 'odd-train') {
      // IMPOSSIBLE ODD LOOP OF 5 MESHING GEARS + PENROSE TRIANGLE OF TOOTHED RACKS & ROLLING PINION!
      const sOdd = 0.83;
      const rPent = (sOdd * 0.962) / sin(PI / 5);
      for (let i = 0; i < 5; i++) {
        const a = PI * 0.5 + (i * TAU) / 5;
        gears[i] = [rPent * cos(a), rPent * sin(a), -0.22, 0, 0, 0, sOdd, 1.0];
      }
      // Penrose triangle of 3 brushed-gold toothed racks centered cleanly in front of the odd 5-gear loop!
      penrose.splice(0, 8, 0.0, -0.06, 0.50, 0.0, 0.0, 0.0, 0.98, 1.0);
      rings[0] = [0, 0, -0.95, 0.06, -0.06, 0, 2.26, 0.45];
      rings[1] = [0, 0, -1.10, 0, 0, 0, 0.01, 0.0];
      rings[2] = [0, 0, -1.10, 0, 0, 0, 0.01, 0.0];
      rings[3] = [0, 0, -1.10, 0, 0, 0, 0.01, 0.0];
      balances[0] = [-1.4, -0.9, -1.2, 0, 0, 0, 0.01, 0.0];
      balances[1] = [ 1.4, -0.9, -1.2, 0, 0, 0, 0.01, 0.0];
      arcs[0] = [-1.8, 0, -1.4, 0, 0, PI, 0.01, 0.0];
      arcs[1] = [ 1.8, 0, -1.4, 0, 0,  0, 0.01, 0.0];
      sun.splice(0, 8, 0, -0.06, -0.24, 0, 0, 0, 0.14, 0.72);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      const phrase = (bar % 4) / 4;
      const swayOff = pow(sin(PI * phrase), 2) * 0.22;
      cam = [8.4, -0.04 + swayOff * 0.4, 0.03 + swayOff * 0.6, 0.0, 0.34];
    }

    if (chapter === 'dial') {
      // FACE SIDE: Full engine-turned guilloché dial, blued hands, sub-dials, aventurine moon-phase, filigree rete!
      dial.splice(0, 8, 0, 0, 0.30, 0, 0, 0, 2.08, 1.0);
      // Flanking ivory graduated arcs neatly embracing the outer watch case with zero bezel overlap!
      arcs[0] = [-0.76, 0.0, 0.14, 0, 0.04, PI, 1.98, 0.96];
      arcs[1] = [ 0.76, 0.0, 0.14, 0, -0.04, 0, 1.98, 0.96];
      rings[0] = [0, 0, -0.18, sway * 0.6, -sway * 0.6, 0, 2.36, 0.88];
      rings[1] = [0, 0, -0.36, -sway, sway, 0, 2.16, 0.55];
      rings[2] = [0, 0, -0.52, 0, 0, 0, 0.01, 0.0];
      rings[3] = [0, 0, -0.52, 0, 0, 0, 0.01, 0.0];
      gears.forEach((g) => { g[2] = -0.78; g[6] *= 0.75; g[7] = 0.0; });
      balances[0] = [-0.8, 0, -0.82, 0, 0, 0, 0.01, 0.0];
      balances[1] = [ 0.8, 0, -0.82, 0, 0, 0, 0.01, 0.0];
      sun.splice(0, 8, 0, 0, 0.48, 0, 0, 0, 0.10, 1.0);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      cam = [8.7, -0.05, 0.05, 0.0, 0.36];
    }

    rings[2][3] += sway;
    return { rings, gears, balances, arcs, escape, pallet, dial, penrose, sun, planets, cam };
  }

  function interpSlot(a, b, p, tr, idx) {
    const pc = clamp(p);
    // Spring release: immediate steep velocity impulse on frame 0 (not a delayed ease5!)
    const q = tr === 'spring' ? 1 - pow(1 - pc, 2.35) : ease5(pc);
    const lift = sin(PI * pc);
    const g = a.map((v, i) => mix(v, b[i], q));
    if (tr === 'explode') {
      // Lift cleanly apart along Z arbor into watchmaker's exploded view!
      const layer = ((idx % 5) - 2.0) * 0.62;
      g[2] += lift * layer;
      g[0] *= 1 + 0.10 * lift;
      g[1] *= 1 + 0.10 * lift;
    } else if (tr === 'roll') {
      // Gears roll along curved pitch arcs while spinning!
      const dx = b[0] - a[0], dy = b[1] - a[1];
      g[0] += lift * (-dy * 0.34);
      g[1] += lift * (dx * 0.34);
      g[5] += lift * (idx % 2 ? 1 : -1) * 2.1;
    } else if (tr === 'spring') {
      // Explosive spring release: immediate fling outward & dramatic ring opening from the very first drop frame!
      const burst = pow(sin(PI * pc), 0.46);
      g[0] *= 1 + 0.34 * burst;
      g[1] *= 1 + 0.34 * burst;
      g[2] += burst * ((idx % 3) - 1) * 0.44;
      g[3] += burst * 0.85 * (idx % 2 ? 1 : -1);
      g[4] += burst * 0.68 * (idx % 2 ? -1 : 1);
      g[5] += burst * 1.15 * (idx % 2 ? 1 : -1);
    }
    return g;
  }

  // ---------------------------------------------------------------- Act IV Registration
  (DotViz._paradoxActs = DotViz._paradoxActs || {}).act4 = {
    create(ctx) {
      const G = ctx.gl;
      const gl = G.gl;
      const meshes = buildMeshes(G);

      function makeProg(vs, fs, names) {
        const p = G.createProgram(vs, fs);
        const u = {};
        for (const name of names) u[name] = gl.getUniformLocation(p, name);
        return { p, u };
      }
      function makeFsProg(fs, names) {
        const p = G.createFullscreenProgram(fs);
        const u = {};
        for (const name of names) u[name] = gl.getUniformLocation(p, name);
        return { p, u };
      }

      const shadowProg = makeProg(SHADOW_VS, SHADOW_FS, ['uLightVP', 'uRot', 'uCenter', 'uScale', 'uRise']);
      const sceneProg = makeProg(SCENE_VS, SCENE_FS, [
        'uVP', 'uLightVP', 'uRot', 'uCenter', 'uScale', 'uCamPos', 'uCamFwd', 'uRise',
        'uShadowMap', 'uShadowTexel', 'uShadowPcf', 'uColor', 'uAccent', 'uKeyDir',
        'uCamDist', 'uMat', 'uBrush', 'uKick', 'uSnare', 'uBreakAmt', 'uDim', 'uLume', 'uTime',
        'uSpotCenter', 'uSpotRadius', 'uRes', 'uDraft', 'uDraftP', 'uStoneMix',
        'uPaper', 'uInk', 'uStoneLight', 'uStoneMid', 'uStoneSky',
      ]);
      const backdropProg = makeFsProg(BACKDROP_FS, [
        'uBg', 'uPaper', 'uSkyTop', 'uSkyBot', 'uRes', 'uBreakAmt', 'uDraft', 'uDraftP', 'uStoneMix',
      ]);
      const bloomExProg = makeFsProg(BLOOM_EXTRACT_FS, ['uScene', 'uTexel', 'uThresh']);
      const bloomBlurProg = makeFsProg(BLOOM_BLUR_FS, ['uSrc', 'uStep']);
      const postProg = makeFsProg(POST_FS, [
        'uScene', 'uBloom', 'uTexel', 'uRes', 'uFocus', 'uDofStrength', 'uExposure', 'uBloomAmt', 'uTime',
        'uDraft', 'uDraftP', 'uStoneMix',
      ]);

      // Render targets (HDR RGBA16F with automatic fallback to RGBA8 if MSAA RGBA16F is unsupported)
      const sceneTarget = G.createTarget(2, 2, { type: 'half' });
      const bloomA = G.createTarget(2, 2, { type: 'half' });
      const bloomB = G.createTarget(2, 2, { type: 'half' });
      const msaaFbo = G.createFramebuffer();
      const msaaColor = G.createRenderbuffer();
      const msaaDepth = G.createRenderbuffer();
      const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;

      // Shadow map FBO + depth texture
      const shadowTex = G.createTexture();
      const shadowFbo = G.createFramebuffer();
      let shadowSize = 0;

      function ensureShadow(n) {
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

      const stats = { rw: 2, rh: 2 };
      let useMsaaHalf = true;
      let currentSamples = 0;

      function ensureTargets(w, h, wantSamples, wantShadow) {
        ensureShadow(wantShadow);
        if (w === stats.rw && h === stats.rh && wantSamples === currentSamples) return;
        sceneTarget.resize(w, h);
        bloomA.resize(max(2, w >> 2), max(2, h >> 2));
        bloomB.resize(max(2, w >> 2), max(2, h >> 2));

        const s = min(wantSamples, maxSamples);
        currentSamples = wantSamples;
        const canHalf = sceneTarget.format === 'rgba16f' && G.extensions.halfFloatRT && useMsaaHalf;
        const tryFormat = (fmt) => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
          gl.bindRenderbuffer(gl.RENDERBUFFER, msaaColor);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, fmt, w, h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaColor);
          gl.bindRenderbuffer(gl.RENDERBUFFER, msaaDepth);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, gl.DEPTH_COMPONENT24, w, h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msaaDepth);
          return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        };
        if (canHalf) {
          if (!tryFormat(gl.RGBA16F)) {
            useMsaaHalf = false;
            tryFormat(gl.RGBA8);
          }
        } else {
          tryFormat(gl.RGBA8);
        }
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        stats.rw = w;
        stats.rh = h;
      }

      const morphs = [];
      let width = 2, height = 2;
      let pose = null;
      let current = 'orrery';
      let transition = null;
      let lastBar = -1;
      let releaseBeat = -1e9;
      let buildStart = null;
      let phaseOffset = 0;
      let lastRate = 1;
      let trainPhase = 0;
      let barEpoch = 0;
      let priorBarPhase = null;
      let kick = 0, snare = 0, hat = 0;
      let kickImpulse = 0;
      let breakSmooth = 0;
      let dropSmooth = 0;
      let buildSmooth = 0;
      let ringPhase = 0;
      let camClock = 0;
      let movingBarAccum = 0;
      let ratchetAngle = 0;
      let lastWindTick = -1;
      let clickLift = 0;
      const gearPhases = [0, 0, 0, 0, 0];
      let prevTrainPhase = null;

      // Palette-synced archival paper/ink (3->4) & sunlit pastel stone/sky (4->1) matching Act III & Act I
      const hoPal = {
        id: '',
        paper: [0.91, 0.88, 0.82],
        ink: [0.09, 0.08, 0.07],
        stoneLight: [0.84, 0.80, 0.74],
        stoneMid: [0.68, 0.44, 0.40],
        stoneSky: [0.46, 0.34, 0.62],
        skyTop: [0.16, 0.14, 0.38],
        skyBot: [0.44, 0.24, 0.36],
      };
      function syncHoPalette() {
        const p = ctx.palette;
        if (!p || p.id === hoPal.id) return;
        hoPal.id = p.id;
        const c0 = p.rgb[0].map((v) => v / 255);
        const c1 = p.rgb[1].map((v) => v / 255);
        const c2 = p.rgb[2].map((v) => v / 255);
        const bg = p.bgRgb.map((v) => v / 255);
        const warmPaper = p.id === 'ice' ? [0.89, 0.91, 0.93] : p.id === 'mono' ? [0.89, 0.88, 0.86] : [0.92, 0.89, 0.83];
        const lin = (x) => pow(clamp(x, 0.002, 1), 2.2);
        for (let i = 0; i < 3; i++) {
          hoPal.paper[i] = clamp(mix(warmPaper[i], c2[i], 0.22), 0.78, 0.93);
          hoPal.ink[i] = clamp(bg[i] * 0.45 + 0.045, 0.04, 0.14);
          // Match Act I stairs sunlit stone & twilight/pastel sky (linear space for SCENE_FS / BACKDROP_FS)
          const L = lin(c2[i]) * 0.85 + 0.12;
          const s0 = lin(c0[i]), s1 = lin(c1[i]), bgl = lin(bg[i]);
          hoPal.stoneLight[i] = mix(L, s0, 0.08) * 0.92;
          hoPal.stoneMid[i] = mix(s0, L, 0.38);
          hoPal.stoneSky[i] = mix(mix(bgl, s1, 0.40), L, 0.22);
          hoPal.skyTop[i] = mix(bgl, lin(c2[i]) * 0.25 + bgl * 0.75, 0.35) + (p.id === 'dot' ? [0.06, 0.03, 0.16][i] : 0.02);
          hoPal.skyBot[i] = mix(bgl, s1, 0.38) + (p.id === 'dot' ? [0.08, 0.02, 0.09][i] : 0.015);
        }
      }

      function startMorph(b, tr, beat, t) {
        transition = { a: current, b, tr, beat };
        morphs.push({ a: current, b, kind: tr, t, beats: 8, held: tr === 'spring', end: -1 });
        if (morphs.length > 64) morphs.shift();
      }

      const keyDir = norm3([-0.44, 0.62, 0.78]);

      return {
        stats,
        resize(w, h) { width = w; height = h; },
        pose(spec) { pose = spec; },
        trace() { return morphs.slice(); },
        getMorphs() { return morphs.slice(); },
        isMorphing() { return Boolean(pose?.b || transition); },
        isReadyForExit(kind) {
          if (kind === '4to1') return current === 'escapement' && !transition;
          return !transition;
        },
        prepareHandoff(kind, role) {
          if (kind === '3to4' && role === 'in') {
            current = 'orrery';
            transition = null;
          } else if (kind === '4to1' && role === 'out') {
            current = 'escapement';
            transition = null;
          }
        },

        frame(audio, t, dt, opts = {}) {
          syncHoPalette();
          const home = ctx.mode === 'home';
          const mini = ctx.mode === 'mini' || ctx.quality === 'tile';
          const outW = opts.outW || width;
          const outH = opts.outH || height;
          const ho = opts && opts.handoff ? opts.handoff : null;
          const prepareExit = opts && opts.prepareExit ? opts.prepareExit : null;
          const hoIn34 = ho && ho.kind === '3to4' && ho.role === 'in' ? clamp(ho.p) : -1;
          const hoOut41 = ho && ho.kind === '4to1' && ho.role === 'out' ? clamp(ho.p) : -1;

          // Internal resolution budgeting: 4K renders internally at 1920x1080 (<12ms!), home 1080x608, mini 320x180
          const targetMaxW = mini ? 320 : home ? 1080 : 1920;
          const scale = min(1, targetMaxW / max(1, outW));
          const w = max(2, Math.round(outW * scale));
          const h = max(2, Math.round(outH * scale));
          ensureTargets(w, h, mini ? 2 : 4, mini ? 512 : 1024);

          const section = audio.section || 'calm';
          const bpm = audio.bpm || 120;
          const phase = audio.barPhase ?? ((t * bpm / 240) % 1);
          if (priorBarPhase !== null && phase < priorBarPhase - 0.5) barEpoch++;
          priorBarPhase = phase;
          const rawBeat = (barEpoch + phase) * 4;
          const beat = pose?.at == null ? rawBeat : (pose.at * bpm) / 60;
          const bar = floor(beat / 4);

          // Build tension & winding rate (quarter -> 8ths -> 16ths in build; 8ths in drop)
          if (section === 'build') {
            if (buildStart === null) buildStart = beat;
          } else if (!pose) {
            buildStart = null;
          }
          const tension = pose?.tension ?? (buildStart === null ? 0 : clamp((beat - buildStart) / 28));
          const rate = section === 'drop' ? 2 : section === 'build' ? (tension < 0.38 ? 1 : tension < 0.72 ? 2 : 4) : 1;
          if (rate !== lastRate) {
            phaseOffset += (lastRate - rate) * beat;
            lastRate = rate;
          }

          // Mechanical escapement tick phase: crisp lock -> unlock -> impulse on FRAME 0 of beat with overshoot & settle
          const tick = beat * rate + phaseOffset;
          const step = clamp((tick - floor(tick)) + 0.036, 0, 1);
          const strike = (1 - exp(-step * 36)) * (1 + 0.30 * exp(-step * 18) * sin(step * 42));
          const impulseAge = audio.drop ? 0 : max(0, beat - releaseBeat);
          const overrun = section === 'drop' ? 0.58 * exp(-impulseAge * 0.52) : 0;

          // Onsets (kick hits immediately on frame 0!)
          if (audio.kick?.hit) {
            kick = max(kick, audio.kick.strength || 0.9);
            kickImpulse = 1.0;
          } else {
            kick *= exp(-dt * 15);
            kickImpulse *= exp(-dt * 24);
          }
          snare = audio.snare?.hit ? (audio.snare.strength || 0.8) : snare * exp(-dt * 9);
          hat = audio.hat?.hit ? (audio.hat.strength || 0.6) : hat * exp(-dt * 24);

          // Smooth section envelopes (instant in pose mode & on drop frame 0, graceful dim into break!)
          const breakTarget = section === 'break' && hoIn34 < 0 && hoOut41 < 0 ? 1.0 : 0.0;
          breakSmooth = pose ? breakTarget : breakSmooth + (breakTarget - breakSmooth) * (1 - exp(-dt * 1.15));
          const dropTarget = section === 'drop' ? 1.0 : 0.0;
          dropSmooth = (pose || audio.drop) ? dropTarget : dropSmooth + (dropTarget - dropSmooth) * (1 - exp(-dt * 2.2));
          const wantBarrel = (section === 'build' || (pose && (pose.tension > 0.02 || pose.showBarrel))) && hoIn34 < 0 && hoOut41 < 0;
          const releaseTail = section === 'drop' ? exp(-impulseAge * 1.6) : 0;
          const buildTarget = wantBarrel ? 1.0 : releaseTail;
          buildSmooth = pose ? (wantBarrel ? 1.0 : 0.0) : buildSmooth + (buildTarget - buildSmooth) * (1 - exp(-dt * (wantBarrel ? 3.5 : 2.6)));

          // Ratchet winding tick (advances 1 tooth per beat -> 8ths -> 16ths in build, click lifts & snaps!)
          const windTickIdx = floor(tick);
          if (wantBarrel && windTickIdx !== lastWindTick) {
            lastWindTick = windTickIdx;
            clickLift = 1.0;
          } else {
            clickLift *= exp(-dt * 18);
          }
          if (!pose) {
            if (wantBarrel) {
              ratchetAngle = ((floor(tick) + strike) / 24) * TAU;
            } else if (releaseTail > 0.01) {
              ratchetAngle -= dt * 7.5 * releaseTail;
            }
          } else {
            ratchetAngle = ((floor(tick) + strike) / 24) * TAU;
          }

          // Advance master train phase (freeze train in break so only 1 balance wheel swings!)
          if (section !== 'break') {
            const kickBoost = 0.018 * kickImpulse;
            trainPhase = ((floor(tick) - 1 + strike + overrun) / 18) * TAU + kickBoost;
          }

          // Morph scheduler (strictly musical on bar lines; held spring releases on exact drop frame!)
          if (!pose && !ho) {
            if (transition && beat - transition.beat >= 8) {
              current = transition.b;
              morphs[morphs.length - 1].end = t;
              transition = null;
            }
            if (prepareExit === '4to1' && !transition && current !== 'escapement' && bar !== lastBar) {
              startMorph('escapement', 'explode', beat, t);
            } else if (!opts.suppressMorph && !(prepareExit === '4to1' && current === 'escapement')) {
              if (audio.drop) {
                releaseBeat = beat;
                startMorph('tourbillon', 'spring', beat, t);
                buildStart = null;
              } else if (!transition && bar !== lastBar && bar > 0 && bar % 4 === 0 && section !== 'build' && section !== 'break') {
                const nextIdx = (chapters.indexOf(current) + 1) % chapters.length;
                const trKind = ['flip', 'explode', 'roll', 'explode', 'flip'][nextIdx];
                startMorph(chapters[nextIdx], trKind, beat, t);
              }
            }
          }
          lastBar = bar;

          const motion = pose || (!ho && transition);
          const chapterA = hoIn34 >= 0 ? 'orrery' : hoOut41 >= 0 ? 'escapement' : (motion?.a || current);
          const chapterB = (hoIn34 >= 0 || hoOut41 >= 0) ? null : (motion?.b || null);
          const tr = (hoIn34 >= 0 || hoOut41 >= 0) ? null : (motion?.tr || null);
          let progress = motion?.p ?? (motion && motion.beat != null ? clamp((beat - motion.beat) / 8) : 0);
          // Immediate velocity impulse on first drop frame!
          if (tr === 'spring' && !pose) {
            progress = clamp(progress + 0.065 * exp(-progress * 4.5));
          }

          const time = pose?.at ?? t;
          // Integrate motion clocks continuously so section transitions (drop -> break) NEVER teleport angles!
          const dtSafe = pose ? 0 : clamp(dt, 0, 0.1);
          const buildLift = section === 'build' ? 0.55 + tension * 0.95 : 0;
          const barSpeed = home ? 0.36 : mix(mix(0.62 + buildLift, 2.20, dropSmooth), 0.05, breakSmooth);
          const ringRate = home ? 0.06 : mix(mix(0.10 + buildLift * 0.30, 0.92, dropSmooth), 0.012, breakSmooth);
          const camRate = home ? 0.38 : mix(mix(0.55 + buildLift * 0.85, 2.35, dropSmooth), 0.12, breakSmooth);
          if (!pose) {
            movingBarAccum += (dtSafe * bpm / 240) * barSpeed;
            ringPhase += dtSafe * ringRate;
            camClock += dtSafe * camRate;
          }
          const movingBar = pose ? (beat / 4) * (home ? 0.45 : 1.0) : movingBarAccum;
          const camT = pose ? time : camClock;

          const flat34 = hoIn34 >= 0 ? (1 - ease5(clamp((hoIn34 - 0.14) / 0.72))) : 0;
          const tilt34 = hoIn34 >= 0 ? ease5(clamp((hoIn34 - 0.18) / 0.76)) : 1;
          const draftAmt = hoIn34 >= 0 ? (1 - ease(clamp((hoIn34 - 0.84) / 0.15))) : 0;
          const align41 = hoOut41 >= 0 ? ease5(clamp(hoOut41 / 0.56)) : 0;
          const retract41 = hoOut41 >= 0 ? ease5(clamp(hoOut41 / 0.44)) : 0;
          const stoneMix = hoOut41 >= 0 ? ease5(clamp((hoOut41 - 0.10) / 0.68)) : 0;

          const arrA = arrangement(chapterA, movingBar, beat);
          const arrB = chapterB ? arrangement(chapterB, movingBar, beat) : null;
          const slot = (key, idx = 0) => {
            const first = Array.isArray(arrA[key][0]) ? arrA[key][idx] : arrA[key];
            const g = arrB
              ? interpSlot(first, Array.isArray(arrB[key][0]) ? arrB[key][idx] : arrB[key], progress, tr, idx)
              : first.slice();
            if (flat34 > 0.001) {
              // 3 -> 4: Collapse depth & gimbal tilts flat onto the drafting plane at p=0, then lift into 3D!
              g[2] *= (1 - flat34);
              g[3] *= (1 - flat34);
              g[4] *= (1 - flat34);
            }
            if (retract41 > 0.001 && key !== 'escape' && key !== 'sun') {
              // 4 -> 1: Gently tuck supporting movement parts back so the climbing crown stands alone!
              g[2] -= retract41 * 1.4;
              g[7] = (g[7] ?? 1) * (1 - retract41);
            }
            return g;
          };

          const ed = editions[ctx.palette?.id] || editions.dot;
          const pEase = tr === 'spring' ? 1 - pow(1 - clamp(progress), 2.35) : ease5(progress);
          const orreryAmt = mix(chapterA === 'orrery' ? 1 : 0, (chapterB || chapterA) === 'orrery' ? 1 : 0, pEase);
          const escapeAmt = mix(chapterA === 'escapement' ? 1 : 0, (chapterB || chapterA) === 'escapement' ? 1 : 0, pEase);
          const oddAmt = mix(chapterA === 'odd-train' ? 1 : 0, (chapterB || chapterA) === 'odd-train' ? 1 : 0, pEase);
          const tourbAmt = mix(chapterA === 'tourbillon' ? 1 : 0, (chapterB || chapterA) === 'tourbillon' ? 1 : 0, pEase);
          const dialAmt = mix(chapterA === 'dial' ? 1 : 0, (chapterB || chapterA) === 'dial' ? 1 : 0, pEase);
          const explodeAmt = tr === 'explode' ? sin(PI * clamp(progress)) : 0;

          const held = (section === 'build' || (pose && pose.tension > 0)) && hoIn34 < 0 && hoOut41 < 0 ? tension : 0;
          const freedom = section === 'drop' ? exp(-max(0, beat - releaseBeat) * 0.55) : 0;
          const tremble = held * held * 0.018 * sin(time * 95);
          const flipAngle = tr === 'flip' ? sin(PI * clamp(progress)) * PI * 0.82 : 0;

          // Camera glide + section energy scaling (continuous clock, zero jump on section transitions!)
          const camA = arrA.cam, camB = arrB ? arrB.cam : camA;
          const springPunch = tr === 'spring' ? pow(sin(PI * clamp(progress)), 0.48) : 0;
          let fovDeg = 34;
          let baseDist = mix(camA[0], camB[0], pEase) * (home ? 1.15 : 1.0) * (1 - 0.14 * held - 0.06 * freedom + 0.07 * springPunch);
          const camAmp = home ? 0.42 : mix(mix(0.68 + held * 0.52, 1.65, dropSmooth), 0.20, breakSmooth);
          const explodeYaw = explodeAmt * 0.44;
          const explodePitch = explodeAmt * 0.16;
          // Keep escapement camera calm near the illusion angle so the climbing crown never breaks!
          const escCamDamp = mix(1.0, 0.22, escapeAmt);
          let pitch = mix(camA[1], camB[1], pEase) + 0.14 * camAmp * escCamDamp * sin(camT * 0.17) + 0.08 * held + 0.10 * freedom + explodePitch + tremble;
          let yaw = mix(camA[2], camB[2], pEase) + 0.18 * camAmp * escCamDamp * sin(camT * 0.13) + flipAngle + explodeYaw + springPunch * 0.28 + tremble;
          let roll = mix(camA[3], camB[3], pEase) + 0.04 * camAmp * escCamDamp * cos(camT * 0.11) - 0.05 * held + 0.08 * springPunch;
          const focusZ = mix(camA[4], camB[4], pEase) + 0.20 * sin(camT * 0.32);

          if (hoIn34 >= 0) {
            // 3 -> 4: Start perfectly face-on at baseDist = 9.08 (exact 1:1 with Act III gears cam.size = 5.55!),
            // then tilt smoothly into Act IV's macro studio camera!
            baseDist = mix(9.08, baseDist, tilt34);
            pitch = mix(0.0, pitch, tilt34);
            yaw = mix(0.0, yaw, tilt34);
            roll = mix(0.0, roll, tilt34);
          } else if (hoOut41 >= 0) {
            // 4 -> 1: Turn cleanly to exact isometric lock & narrow FOV toward orthographic to match Act I stairs!
            fovDeg = mix(34, 19, align41);
            const fovComp = Math.tan((17 * PI) / 180) / Math.tan((fovDeg * 0.5 * PI) / 180);
            baseDist = mix(baseDist, 7.6, align41) * fovComp;
            pitch = mix(pitch, 0.0, align41);
            yaw = mix(yaw, 0.0, align41);
            roll = mix(roll, 0.0, align41);
          }

          // Camera position orbiting around origin (gently pans slightly toward the single lit balance in break!)
          const camRot = rot3(pitch, yaw, roll);
          const lookTarget = [
            -0.55 * breakSmooth,
            -0.08 * breakSmooth,
            0.25 * breakSmooth,
          ];
          const camOff = mul3v(camRot, [0, 0, baseDist]);
          const camPos = [lookTarget[0] + camOff[0], lookTarget[1] + camOff[1], lookTarget[2] + camOff[2]];
          const camUp = mul3v(camRot, [0, 1, 0]);
          const camFwd = norm3([lookTarget[0] - camPos[0], lookTarget[1] - camPos[1], lookTarget[2] - camPos[2]]);
          const viewMat = mat4LookAt(camPos, lookTarget, camUp);
          const projMat = mat4Perspective((fovDeg * PI) / 180, outW / max(1, outH), 2.0, 48.0);
          const vpMat = mul4(projMat, viewMat);

          // Key light shadow camera (tight ortho frustum around movement)
          const lightPos = [keyDir[0] * 10, keyDir[1] * 10, keyDir[2] * 10];
          const lightVP = mul4(
            mat4Ortho(-3.3, 3.3, -3.3, 3.3, 2.0, 18.0),
            mat4LookAt(lightPos, [0, 0, 0], [0, 1, 0])
          );

          // Collect all opaque and glass draw commands so we can run shadow pass + main pass cleanly!
          const opaqueDraws = [];
          const glassDraws = [];

          function queue(mesh, g, rgb, mat = MAT_GOLD, brush = 0, offset = [0, 0, 0], sizing = [1, 1, 1], turn = 0, rise = 0, castShadow = true) {
            const vis = g[7] ?? 1;
            const r = g[6] * vis;
            if (r < 0.008) return;
            const orient = rot3(g[3], g[4], g[5]);
            const objRot = turn ? mul3(orient, rot3(0, 0, turn)) : orient;
            const offW = mul3v(orient, [offset[0] * r, offset[1] * r, offset[2] * r]);
            const center = [g[0] + offW[0], g[1] + offW[1], g[2] + offW[2]];
            const sc = [sizing[0] * r, sizing[1] * r, sizing[2] * r];
            const item = { mesh, rot: objRot, center, scale: sc, rgb, mat, brush, rise, castShadow };
            if (mat === MAT_GLASS) glassDraws.push(item);
            else opaqueDraws.push(item);
          }

          // -------------------------------- Populate Scene Graph
          // 1. Armillary / Tourbillon Rings (with architectural cage bars in tourbillon!)
          for (let i = 0; i < 4; i++) {
            const rg = slot('rings', i);
            const ringSpin = (pose ? time * 0.18 * (home ? 0.4 : 1) : ringPhase) * (i % 2 ? 1 : -1);
            const useCage = tourbAmt > 0.18 && i < 3;
            const mesh = useCage ? meshes.tourbCage : (i === 3 ? meshes.thinRing : meshes.armRing);
            queue(mesh, rg, i === 3 ? ed.steel : ed.gold, i === 3 ? MAT_STEEL : MAT_GOLD, useCage ? 1 : 0, [0, 0, 0], [1, 1, 1.05], ringSpin);
            // Subtle inner rhodium-steel chamfer ring on outer armillary rings
            if (!useCage && i < 2) {
              queue(meshes.thinRing, rg, ed.steel, MAT_STEEL, 0, [0, 0, 0.022], [0.915, 0.915, 0.72], -ringSpin * 0.5, 0, false);
            }
          }

          // 2. Gear Train (5 precision skeleton wheels; continuous integrated phase across tooth-count changes!)
          const toothCounts = [48, 36, 30, 32, 24];
          const useOdd = oddAmt > 0.18;
          const gearMeshes = useOdd
            ? [meshes.wheels[3], meshes.wheels[3], meshes.wheels[3], meshes.wheels[3], meshes.wheels[3]]
            : meshes.wheels;
          const dTrain = prevTrainPhase === null ? 0 : trainPhase - prevTrainPhase;
          prevTrainPhase = trainPhase;
          for (let i = 0; i < 5; i++) {
            const gg = slot('gears', i);
            const nTeeth = useOdd ? 32 : toothCounts[i];
            const dir = i % 2 === 0 ? 1 : -1;
            if (!pose) gearPhases[i] += dir * dTrain * (18 / nTeeth) * (home ? 0.55 : 1.0);
            const turn = (pose ? dir * trainPhase * (18 / nTeeth) * (home ? 0.55 : 1.0) : gearPhases[i]) + (PI / nTeeth) * (i % 2);
            const mat = i === 4 && !useOdd ? MAT_STEEL : MAT_GOLD;
            const col = mat === MAT_STEEL ? ed.steel : ed.gold;
            queue(gearMeshes[i], gg, col, mat, 0, [0, 0, 0], [1, 1, 1], turn);
            queue(meshes.chaton, gg, ed.gold, MAT_GOLD, 0, [0, 0, 0.055], [0.22, 0.22, 0.75]);
            queue(meshes.screw, gg, ed.blue, MAT_BLUED, 0, [0, 0, 0.14], [0.14, 0.14, 0.55], turn);
            if (explodeAmt > 0.04) {
              queue(meshes.axisLine, gg, ed.gold, MAT_AXIS, 0, [0, 0, 0], [1, 1, explodeAmt * 1.15], 0, 0, false);
            }
          }

          // 3. Swiss Club-Tooth Climbing Escape Crown (16 Penrose-spiral stepped ratchet teeth!) + Pallet Fork
          const escG = slot('escape');
          const square41 = hoOut41 >= 0 ? ease5(clamp((hoOut41 - 0.04) / 0.56)) : 0;
          const noseRetract41 = hoOut41 >= 0 ? ease5(clamp((hoOut41 - 0.05) / 0.42)) : 0;
          const hubFade41 = hoOut41 >= 0 ? ease5(clamp((hoOut41 - 0.12) / 0.36)) : 0;
          if (align41 > 0.001) {
            // 4 -> 1: Glide the climbing crown cleanly to screen center & exact isometric footprint of Act I stairs!
            escG[0] = mix(escG[0], 0.0, align41);
            escG[1] = mix(escG[1], 0.02, align41);
            escG[2] = mix(escG[2], 0.25, align41);
            escG[3] = mix(escG[3], -0.8108, align41);
            escG[4] = mix(escG[4], 0.0, align41);
            escG[5] = mix(escG[5], 0.0, align41);
            escG[6] = mix(escG[6], 1.02, align41);
          }
          const escTurn = trainPhase * (home ? 0.55 : 1.0) + springPunch * 1.45 - held * 0.12;
          if (escapeAmt > 0.16 && escG[6] * (escG[7] ?? 1) > 0.05) {
            // Unmistakable impossible climbing crown: 16 chamfered stepped ratchet-stair teeth on a Penrose spiral!
            const crownN = 16;
            const crownR = 0.86;
            const elIso = 0.76;
            const cEl = cos(elIso), sEl = sin(elIso);
            const climbS = mix(0.84, 0.72, square41) * clamp(escapeAmt * 1.25);
            const crownOrient = rot3(escG[3], escG[4], escG[5]);
            const visScale = escG[6] * (escG[7] ?? 1);
            // Spoked inner wheel core ticking cleanly beneath the climbing crown (recedes into courtyard in 4->1)
            if (hubFade41 < 0.98) {
              const coreSlot = [escG[0], escG[1], escG[2], escG[3], escG[4], escG[5], visScale * (1 - hubFade41 * 0.85), 1 - hubFade41];
              queue(meshes.crownCore, coreSlot, ed.gold, MAT_GOLD, 0, [0, 0, -0.22 - hubFade41 * 0.45], [1.0, 1.0, 1.0], escTurn);
              queue(meshes.thinRing, coreSlot, ed.steel, MAT_STEEL, 0, [0, 0, -0.18 - hubFade41 * 0.45], [0.76, 0.76, 1.1], -escTurn * 0.5, 0, false);
              queue(meshes.chaton, coreSlot, ed.steel, MAT_STEEL, 0, [0, 0, -0.14 - hubFade41 * 0.45], [0.22, 0.22, 0.90]);
              queue(meshes.cabochon, coreSlot, ed.ruby, MAT_RUBY, 0, [0, 0, -0.07 - hubFade41 * 0.45], [0.145, 0.145, 0.18]);
            }

            // Beat-locked climbing step march (ticks forward 1 tooth per beat with overshoot & settle!)
            const stepPos = (((floor(tick) + strike + overrun) * (home ? 0.5 : 1.0)) % crownN + crownN) % crownN;
            const stepFrac = stepPos - floor(stepPos);
            for (let i = 0; i < crownN; i++) {
              const u = ((i + stepFrac) % crownN) / crownN;
              const ang = PI * 0.5 + u * TAU;
              const cA = cos(ang), sA = sin(ang);
              // During 4 -> 1, the 16 steps smoothly square off onto Act I's exact 45-deg isometric diamond loop!
              const rDiamond = 0.86 / max(abs(cA) + abs(sA), 0.72);
              const rCur = mix(crownR, rDiamond, square41);
              const lx = rCur * cA;
              const ly = rCur * sA + (0.5 - u) * climbS * cEl;
              const lz = (u - 0.5) * climbS * sEl;
              const offW = mul3v(crownOrient, [lx * visScale, ly * visScale, lz * visScale]);
              const wx = escG[0] + offW[0];
              const wy = escG[1] + offW[1];
              const wz = escG[2] + offW[2];
              // Perspective compensation along view ray so u=1 closes pixel-perfectly onto u=0!
              const pComp = clamp((baseDist - wz) / max(1.0, baseDist - escG[2]), 0.80, 1.24);
              const stepSlot = [wx, wy, wz, escG[3], escG[4], escG[5], visScale * pComp, 1.0];
              // Align step orientation smoothly from radial to 45-deg isometric stone block faces during 4->1
              let dAng = ((PI * 0.25 - ang) % (PI * 0.5) + PI * 0.75) % (PI * 0.5) - PI * 0.25;
              const stepYaw = ang + dAng * square41;
              // Extrude columns downward into architectural tower walls as the ratchet becomes Penrose stairs!
              const colZ = mix(1.0, 2.25, square41);
              const colDrop = -0.14 * (colZ - 1.0);
              const isAccent = ((i + floor(stepPos)) & 3) === 0;
              const colStep = isAccent ? ed.steel : ed.gold;
              const matStep = isAccent ? MAT_STEEL : MAT_GOLD;
              queue(meshes.crownStep, stepSlot, colStep, matStep, 0, [0, 0, colDrop], [1.0, 1.0, colZ], stepYaw);
              if (noseRetract41 < 0.96) {
                const nSc = 1 - noseRetract41;
                queue(meshes.crownNose, stepSlot, colStep, matStep, 0, [-0.12 * noseRetract41, 0, 0], [nSc, nSc, nSc], ang);
              }
            }
            // Escapement impulse ruby pearl hopping step-by-step around the top treads (echoes Act I's hopping ball!)
            const hopIdx = floor(stepPos) % crownN;
            const hopU = ((hopIdx + ease(stepFrac)) % crownN) / crownN;
            const hopA = PI * 0.5 + hopU * TAU;
            const hopArc = sin(PI * stepFrac) * 0.16;
            const hcA = cos(hopA), hsA = sin(hopA);
            const hR = mix(crownR, 0.86 / max(abs(hcA) + abs(hsA), 0.72), square41);
            const hx = hR * hcA;
            const hy = hR * hsA + (0.5 - hopU) * climbS * cEl;
            const hz = (hopU - 0.5) * climbS * sEl + 0.14 + hopArc;
            const hOff = mul3v(crownOrient, [hx * visScale, hy * visScale, hz * visScale]);
            const hSlot = [escG[0] + hOff[0], escG[1] + hOff[1], escG[2] + hOff[2], escG[3], escG[4], escG[5], visScale * 0.13, 1.0];
            queue(meshes.chaton, hSlot, ed.gold, MAT_GOLD, 0, [0, 0, -0.18], [1.1, 1.1, 0.8]);
            queue(meshes.cabochon, hSlot, ed.ruby, MAT_RUBY, 0, [0, 0, 0.0], [1.0, 1.0, 1.25]);
          } else {
            queue(meshes.escapeWheel, escG, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1, 1, 1], escTurn, 0);
            queue(meshes.chaton, escG, ed.steel, MAT_STEEL, 0, [0, 0, 0.06], [0.20, 0.20, 0.80]);
            queue(meshes.cabochon, escG, ed.ruby, MAT_RUBY, 0, [0, 0, 0.12], [0.13, 0.13, 0.16]);
          }

          const palG = slot('pallet');
          // Pallet fork rocks cleanly on every tick: unlocks just before beat, impulses on beat!
          const palletRock = ((floor(tick) % 2 === 0 ? 1 : -1) * (2 * strike - 1)) * 0.21 + (held > 0.01 ? 0.16 * held : 0) - springPunch * 0.48;
          queue(meshes.palletFork, palG, ed.copper, MAT_COPPER, 1, [0, 0, 0], [1, 1, 1], palletRock);
          queue(meshes.palletStone, palG, ed.ruby, MAT_RUBY, 0, [0.46, 0.50, 0.015], [0.78, 0.78, 1.0], palletRock + 0.65);
          queue(meshes.palletStone, palG, ed.ruby, MAT_RUBY, 0, [0.46, -0.50, 0.015], [0.78, 0.78, 1.0], palletRock - 0.65);
          queue(meshes.chaton, palG, ed.gold, MAT_GOLD, 0, [0, 0, 0.04], [0.16, 0.16, 0.70]);
          queue(meshes.cabochon, palG, ed.ruby, MAT_RUBY, 0, [0, 0, 0.09], [0.10, 0.10, 0.14]);

          // 4. Two Balance Assemblies (Smoked-Glass Kidney Bridge + 14-Turn Blued Hairspring + Poised Balance + Cock + Copper Lever + Rubies!)
          let spotWorld = [-1.46, -0.12, 0.76];
          for (let i = 0; i < 2; i++) {
            const bg = slot('balances', i);
            if (i === 0) spotWorld = [bg[0], bg[1], bg[2]];
            const energy = audio.level ?? 0.35;
            const activeSwing = (section === 'break' && i === 1) ? 0.0 :
              sin(beat * PI + i * 0.65) * (0.42 + 0.68 * energy) * (section === 'drop' ? 1.38 : 1.0);
            const coilBreath = 1.0 + activeSwing * 0.055 - held * 0.22 + springPunch * 0.12;
            const sideSign = i === 0 ? 1 : -1;

            // Smoked-glass sculpted kidney bridge underneath
            queue(meshes.glassBridge, bg, ed.blue, MAT_GLASS, 0, [0, 0, -0.24], [1.24 * sideSign, 1.24, 1.15], 0, 0, false);
            // Thin gold frame screws pinning the smoked-glass bridge
            for (let j = 0; j < 3; j++) {
              const sa = (j * TAU) / 3 + 0.55;
              queue(meshes.screw, bg, ed.gold, MAT_GOLD, 0, [1.08 * sideSign * cos(sa), 1.08 * sin(sa), -0.18], [0.10, 0.10, 0.50], sa);
            }
            // Fine 14-turn blued-steel spiral hairspring (castShadow=false saves 25k shadow tris!)
            if (!mini) {
              queue(meshes.hairspring, bg, ed.blue, MAT_BLUED, 0, [0, 0, -0.04], [coilBreath, coilBreath, 1.0], activeSwing * 0.48, 0, false);
            }
            // Poised gold balance wheel with 12 rim timing screws
            queue(meshes.balanceWheel, bg, ed.gold, MAT_GOLD, 0, [0, 0, 0.05], [1, 1, 1], activeSwing);
            // Sleek brushed-steel balance cock spanning across to central ruby chaton
            queue(meshes.balanceCock, bg, ed.steel, MAT_STEEL, 1, [0, 0, 0.14], [1, 1, 1], sideSign * 0.12);
            queue(meshes.chaton, bg, ed.steel, MAT_STEEL, 0, [0, 0, 0.17], [0.21, 0.21, 0.72]);
            queue(meshes.cabochon, bg, ed.ruby, MAT_RUBY, 0, [0, 0, 0.22], [0.135, 0.135, 0.18]);
            // Burnished copper-orange impulse lever + secondary ruby jewel on the kidney tail (signature mockup touch!)
            const tailX = 0.56 * sideSign, tailY = -1.06;
            queue(meshes.hammerBar, bg, ed.copper, MAT_COPPER, 1, [tailX * 0.28, tailY * 0.55, -0.02], [0.68, 0.68, 0.75], atan2(tailY, tailX) + activeSwing * 0.14);
            queue(meshes.chaton, bg, ed.gold, MAT_GOLD, 0, [tailX, tailY, -0.02], [0.21, 0.21, 0.75]);
            queue(meshes.cabochon, bg, ed.ruby, MAT_RUBY, 0, [tailX, tailY, 0.04], [0.135, 0.135, 0.18]);
          }

          // 5. Flanking Ivory Graduated Arcs (ONLY visible in Orrery & Dial!)
          for (let i = 0; i < 2; i++) {
            const ag = slot('arcs', i);
            queue(meshes.ivoryBezel, ag, ed.gold, MAT_GOLD, 0, [0, 0, -0.012], [1, 1, 1]);
            queue(meshes.ivoryArc, ag, ed.ivory, MAT_IVORY, 0, [0, 0, 0.028], [1, 1, 1]);
          }

          // 6. Penrose Triangle of Toothed Racks + Smooth Corner-Rolling Pinion (Hero in odd-train!)
          const penG = slot('penrose');
          if (penG[6] * (penG[7] ?? 1) > 0.02) {
            const barScale = penG[6] * 0.60;
            const apothem = 0.56 * barScale;
            for (let s = 0; s < 3; s++) {
              // Outward normal angle for each of the 3 equilateral sides:
              // s=0: bottom (-90°), s=1: upper-right (+30°), s=2: upper-left (+150°)
              const nAng = -PI * 0.5 + (s * TAU) / 3;
              const rz = nAng - PI * 0.5;
              const mx = apothem * cos(nAng);
              const my = apothem * sin(nAng);
              // Cyclic Penrose tilt along each bar's length so Bar 0 > Bar 1 > Bar 2 > Bar 0 in impossible depth!
              const barSlot = [
                penG[0] + mx,
                penG[1] + my,
                penG[2] + (s === 0 ? 0.018 : s === 1 ? 0.0 : -0.018) * penG[6],
                penG[3] + 0.068 * sin(rz),
                penG[4] - 0.068 * cos(rz),
                penG[5] + rz,
                barScale,
                penG[7],
              ];
              // All 3 racks in luxury brushed gold (s=1 subtle warm champagne-copper variation for crisp Escher legibility!)
              const rCol = s === 1 ? ed.copper : ed.gold;
              const rMat = s === 1 ? MAT_COPPER : MAT_GOLD;
              queue(meshes.rackBar, barSlot, rCol, rMat, 1, [0, 0, 0], [1, 1, 1]);
              // Precision blued-steel slotted screw at each Penrose corner (clean miter visibility, no giant pink blobs!)
              const vAng = nAng + PI / 3;
              const vRad = apothem * 2.0;
              const cornerSlot = [penG[0] + vRad * cos(vAng), penG[1] + vRad * sin(vAng), penG[2] + 0.078 * penG[6], 0, 0, 0, penG[6] * 0.095, penG[7]];
              queue(meshes.chaton, cornerSlot, ed.gold, MAT_GOLD);
              queue(meshes.screw, cornerSlot, ed.blue, MAT_BLUED, 0, [0, 0, 0.22], [0.72, 0.72, 0.65], vAng);
            }
            // Rolling pinion orbiting CONTINUOUSLY around all 3 racks + rounded corners (zero jump!)
            const pCycle = ((trainPhase * 0.22) % 3 + 3) % 3;
            const seg = floor(pCycle);
            const frac = pCycle - seg;
            const nAng = -PI * 0.5 + (seg * TAU) / 3;
            const edgeDir = nAng + PI * 0.5;
            const outDist = apothem + 0.34 * barScale;
            const halfRun = 0.86 * barScale;
            let px, py;
            if (frac < 0.78) {
              // Straight rolling run along toothed rack side
              const along = mix(-halfRun, halfRun, frac / 0.78);
              px = outDist * cos(nAng) + along * cos(edgeDir);
              py = outDist * sin(nAng) + along * sin(edgeDir);
            } else {
              // Smooth circular corner-wrap around the equilateral vertex to the next rack side
              const cf = (frac - 0.78) / 0.22;
              const vAng = nAng + PI / 3;
              const vRad = apothem * 2.0;
              const vx = vRad * cos(vAng), vy = vRad * sin(vAng);
              const startX = outDist * cos(nAng) + halfRun * cos(edgeDir);
              const startY = outDist * sin(nAng) + halfRun * sin(edgeDir);
              const cRad = hypot(startX - vx, startY - vy);
              const a0 = atan2(startY - vy, startX - vx);
              const aCur = a0 + cf * (TAU / 3);
              px = vx + cRad * cos(aCur);
              py = vy + cRad * sin(aCur);
            }
            const pinSlot = [
              penG[0] + px,
              penG[1] + py,
              penG[2] + 0.08 * penG[6],
              0, 0, 0,
              penG[6] * 0.25,
              penG[7],
            ];
            queue(meshes.pinion, pinSlot, ed.copper, MAT_COPPER, 0, [0, 0, 0], [1, 1, 1], -pCycle * TAU * 1.45);
            queue(meshes.screw, pinSlot, ed.blue, MAT_BLUED, 0, [0, 0, 0.14], [0.28, 0.28, 0.60], -pCycle * TAU * 1.45);
          }

          // 7. Full Watch Dial Face (Engine-turned guilloché + sub-dials + aventurine moon-phase + astrolabe rete + Dauphine hands!)
          const dialG = slot('dial');
          if (dialG[6] * (dialG[7] ?? 1) > 0.05) {
            // Stepped golden case bezel + engine-turned guilloché enamel dial plate
            queue(meshes.dialBezel, dialG, ed.gold, MAT_GOLD, 0, [0, 0, 0.01], [1, 1, 1]);
            queue(meshes.dialPlate, dialG, ed.dial, MAT_GUILLOCHE, 0, [0, 0, 0], [1, 1, 1]);

            // Two recessed sub-dials (9 o'clock & 3 o'clock) with golden rings & miniature blued hands
            for (const sx of [-0.42, 0.42]) {
              queue(meshes.subDialRing, dialG, ed.gold, MAT_GOLD, 0, [sx, 0.06, 0.045], [0.22, 0.22, 1.0]);
              queue(meshes.dialPlate, dialG, ed.ivory, MAT_IVORY, 1, [sx, 0.06, 0.030], [0.195, 0.195, 0.35]);
              const subAng = sx < 0 ? -trainPhase * 1.5 : -beat * 0.08 + 1.1;
              queue(meshes.dauphineHand, dialG, ed.blue, MAT_BLUED, 0, [sx, 0.06, 0.065], [0.16, 0.16, 0.55], subAng);
              queue(meshes.chaton, dialG, ed.gold, MAT_GOLD, 0, [sx, 0.06, 0.070], [0.032, 0.032, 0.5]);
            }

            // Aventurine Moon-Phase Disc at 6 o'clock (rotating midnight sky with gold stars & golden moons!)
            const moonRot = beat * 0.035 + 0.55;
            queue(meshes.dialPlate, dialG, ed.blue, MAT_AVENTURINE, 0, [0, -0.44, 0.042], [0.24, 0.24, 0.35], moonRot);
            queue(meshes.moonCover, dialG, ed.dial, MAT_IVORY, 2, [0, -0.44, 0.058], [0.25, 0.25, 0.55], 0);
            queue(meshes.subDialRing, dialG, ed.gold, MAT_GOLD, 0, [0, -0.44, 0.062], [0.255, 0.255, 1.1]);

            // Astrolabe Filigree Rete turning majestically over the guilloché dial (casts soft shadows!)
            const reteTurn = beat * 0.022 + 0.40;
            queue(meshes.rete, dialG, ed.gold, MAT_GOLD, 0, [0, 0, 0.088], [0.76, 0.76, 1.0], reteTurn);

            // Faceted Blued-Steel Dauphine Hour & Minute Hands + Slender Gold Seconds Hand
            const minAngle = -beat * 0.045 + 0.68;
            const hrAngle = -beat * 0.004 + 2.35;
            const secAngle = -trainPhase * 0.35;
            queue(meshes.dauphineHand, dialG, ed.blue, MAT_BLUED, 0, [0, 0, 0.135], [0.54, 0.85, 0.95], hrAngle);
            queue(meshes.dauphineHand, dialG, ed.blue, MAT_BLUED, 0, [0, 0, 0.155], [0.78, 0.72, 0.90], minAngle);
            queue(meshes.planetArm, dialG, ed.gold, MAT_GOLD, 0, [0, 0, 0.172], [0.84, 0.42, 0.65], secAngle);
          }

          // 8. Central Glowing Ruby Sun in Gold Chaton
          const sunG = slot('sun');
          if (align41 < 0.5 && escapeAmt < 0.5) {
            queue(meshes.chaton, sunG, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1.18, 1.18, 1.0]);
            queue(meshes.cabochon, sunG, ed.ruby, MAT_RUBY, 0, [0, 0, 0.18], [0.82, 0.82, 0.92]);
          }

          // 9. Enamel / Stone Planets orbiting on Slender Golden Arms (Orrery)
          for (let i = 0; i < 3; i++) {
            const pg = slot('planets', i);
            if (pg[6] * (pg[7] ?? 1) < 0.015) continue;
            const pRad = hypot(pg[0], pg[1]) * (1 + freedom * 0.18 + springPunch * 0.25);
            const pAng = pg[5] + freedom * 0.30 * (i + 1) + springPunch * 0.45 * (i + 1);
            const armSlot = [0, 0, pg[2], 0, 0, pAng, pRad, pg[7]];
            queue(meshes.planetArm, armSlot, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1, 1, 0.85]);
            const px = pRad * cos(pAng), py = pRad * sin(pAng);
            const stSlot = [px, py, pg[2] + 0.02, 0.15, -0.20, pAng, pg[6], pg[7]];
            queue(meshes.chaton, stSlot, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1.22, 1.22, 0.88]);
            const stoneMat = i === 0 ? MAT_IVORY : i === 1 ? MAT_AVENTURINE : MAT_RUBY;
            const stoneCol = i === 0 ? ed.ivory : i === 1 ? ed.blue : ed.ruby;
            queue(meshes.cabochon, stSlot, stoneCol, stoneMat, 0, [0, 0, 0.15], [0.86, 0.86, 0.95]);
          }

          // 10. Tucked Cathedral Minute-Repeater Gong Wire & Twin Hammers (subtle in orrery, ripples on snare!)
          if (orreryAmt > 0.25 && !mini && flat34 < 0.35) {
            const gongG = [0, 0, -0.78, 0, 0, 0, 1.90, orreryAmt * (1 - flat34 * 2.5)];
            queue(meshes.gongWire, gongG, ed.blue, MAT_BLUED, 2, [0, 0, 0], [1, 1, 0.55], 0, 0, false);
            queue(meshes.hammerBar, [-0.52, -1.05, -0.58, 0, 0, -1.35 + snare * 0.44, 0.44, orreryAmt * (1 - flat34 * 2.5)], ed.steel, MAT_STEEL, 1, [0, 0, 0], [1, 1, 1], 0, 0, false);
            queue(meshes.hammerBar, [ 0.52, -1.05, -0.58, 0, 0, -1.79 - snare * 0.44, 0.44, orreryAmt * (1 - flat34 * 2.5)], ed.gold, MAT_GOLD, 1, [0, 0, 0], [1, 1, 1], 0, 0, false);
          }

          // 11. Build-Section Hero: Mainspring Barrel with Visible Coiling Spring, Sawtooth Ratchet & Winding Click!
          if (buildSmooth > 0.02 && hoIn34 < 0 && hoOut41 < 0) {
            const bVis = ease5(clamp(buildSmooth));
            const heroCenter = pose && pose.showBarrel;
            const bx = mix(heroCenter ? 0.0 : 1.05, heroCenter ? 0.0 : 0.72, bVis);
            const by = mix(heroCenter ? -0.35 : -0.68, heroCenter ? 0.02 : -0.18, bVis);
            const bz = mix(0.35, heroCenter ? 1.08 : 0.94, bVis);
            const bScale = (heroCenter ? 1.12 : 0.90) * bVis;
            const bJitter = held * held * 0.025 * sin(time * 88);
            const bSlot = [bx, by, bz, 0.14 + bJitter, -0.18 - bJitter, 0.0, bScale, 1.0];

            // Outer chamfered 36-tooth brass barrel drum
            queue(meshes.barrelDrum, bSlot, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1, 1, 1], -ratchetAngle * 0.18);
            // Bold blued-steel mainspring coil visibly tightening inward as build tension rises!
            const coilTight = mix(1.02, 0.68, held) + springPunch * 0.22;
            queue(meshes.mainspringCoil, bSlot, ed.blue, MAT_BLUED, 0, [0, 0, 0.015], [coilTight, coilTight, 1.0], ratchetAngle * 1.15, 0, false);
            // Smoked sapphire glass window over the mainspring chamber
            queue(meshes.barrelGlass, bSlot, ed.blue, MAT_GLASS, 0, [0, 0, 0.095], [1.0, 1.0, 1.0], 0, 0, false);
            // Asymmetric 24-tooth polished steel sawtooth ratchet wheel advancing on every beat/8th/16th!
            queue(meshes.ratchetWheel, bSlot, ed.steel, MAT_STEEL, 0, [0, 0, 0.155], [0.64, 0.64, 1.05], ratchetAngle);
            queue(meshes.chaton, bSlot, ed.gold, MAT_GOLD, 0, [0, 0, 0.205], [0.18, 0.18, 0.80]);
            queue(meshes.screw, bSlot, ed.blue, MAT_BLUED, 0, [0, 0, 0.245], [0.12, 0.12, 0.60], ratchetAngle);

            // Pivoted copper/steel winding click pawl lifting over each ratchet tooth & snapping back (flings open on drop!)
            const clickOpen = springPunch * 0.72 + releaseTail * 0.55;
            const clickAng = -0.34 + clickLift * 0.24 + clickOpen;
            const clickSlot = [
              bSlot[0], bSlot[1], bSlot[2], bSlot[3], bSlot[4], bSlot[5], bSlot[6], 1.0,
            ];
            queue(meshes.windingClick, clickSlot, ed.copper, MAT_COPPER, 1, [-0.74, 0.54, 0.165], [0.68, 0.68, 1.0], clickAng);
            queue(meshes.chaton, clickSlot, ed.gold, MAT_GOLD, 0, [-0.74, 0.54, 0.215], [0.14, 0.14, 0.75]);
            queue(meshes.cabochon, clickSlot, ed.ruby, MAT_RUBY, 0, [-0.74, 0.54, 0.255], [0.095, 0.095, 0.14]);
          }

          // -------------------------------- Pass 1: Soft Key-Light Shadow Map
          gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
          gl.viewport(0, 0, shadowSize, shadowSize);
          gl.colorMask(false, false, false, false);
          gl.depthMask(true);
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LESS);
          gl.disable(gl.BLEND);
          gl.disable(gl.CULL_FACE);
          gl.clearDepth(1);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.useProgram(shadowProg.p);
          gl.uniformMatrix4fv(shadowProg.u.uLightVP, false, lightVP);
          for (let i = 0; i < opaqueDraws.length; i++) {
            const d = opaqueDraws[i];
            if (!d.castShadow) continue;
            gl.bindVertexArray(d.mesh.vao);
            gl.uniformMatrix3fv(shadowProg.u.uRot, false, d.rot);
            gl.uniform3fv(shadowProg.u.uCenter, d.center);
            gl.uniform3fv(shadowProg.u.uScale, d.scale);
            gl.uniform1f(shadowProg.u.uRise, d.rise);
            gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);
          }

          // -------------------------------- Pass 2: Main 4x MSAA HDR Scene Pass
          gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
          gl.viewport(0, 0, w, h);
          gl.colorMask(true, true, true, true);
          gl.depthMask(true);
          gl.clearDepth(1);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.disable(gl.DEPTH_TEST);
          gl.disable(gl.BLEND);

          // Studio Slate Backdrop (or archival paper in 3->4, sunlit sky in 4->1)
          gl.useProgram(backdropProg.p);
          gl.uniform3fv(backdropProg.u.uBg, ed.bg);
          gl.uniform3fv(backdropProg.u.uPaper, hoPal.paper);
          gl.uniform3fv(backdropProg.u.uSkyTop, hoPal.skyTop);
          gl.uniform3fv(backdropProg.u.uSkyBot, hoPal.skyBot);
          gl.uniform2f(backdropProg.u.uRes, w, h);
          gl.uniform1f(backdropProg.u.uBreakAmt, breakSmooth);
          gl.uniform1f(backdropProg.u.uDraft, draftAmt);
          gl.uniform1f(backdropProg.u.uDraftP, hoIn34 >= 0 ? hoIn34 : 0);
          gl.uniform1f(backdropProg.u.uStoneMix, stoneMix);
          G.drawFullscreen();

          // Opaque Clockwork Parts
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
          gl.useProgram(sceneProg.p);
          const su = sceneProg.u;
          gl.uniformMatrix4fv(su.uVP, false, vpMat);
          gl.uniformMatrix4fv(su.uLightVP, false, lightVP);
          gl.uniform3fv(su.uCamPos, camPos);
          gl.uniform3fv(su.uCamFwd, camFwd);
          gl.uniform3fv(su.uKeyDir, keyDir);
          gl.uniform3fv(su.uAccent, ed.gold);
          gl.uniform1f(su.uCamDist, baseDist);
          gl.uniform1f(su.uKick, clamp(kick + freedom * 0.45 + hat * 0.18));
          gl.uniform1f(su.uSnare, snare);
          gl.uniform1f(su.uBreakAmt, breakSmooth);
          gl.uniform1f(su.uLume, ed.lume);
          gl.uniform1f(su.uTime, time);
          gl.uniform3fv(su.uSpotCenter, spotWorld);
          gl.uniform1f(su.uSpotRadius, 0.92);
          gl.uniform2f(su.uRes, w, h);
          gl.uniform1f(su.uDraft, draftAmt);
          gl.uniform1f(su.uDraftP, hoIn34 >= 0 ? hoIn34 : 0);
          gl.uniform1f(su.uStoneMix, stoneMix);
          gl.uniform3fv(su.uPaper, hoPal.paper);
          gl.uniform3fv(su.uInk, hoPal.ink);
          gl.uniform3fv(su.uStoneLight, hoPal.stoneLight);
          gl.uniform3fv(su.uStoneMid, hoPal.stoneMid);
          gl.uniform3fv(su.uStoneSky, hoPal.stoneSky);
          // Mode & section intensity: drop brighter, home visibly dimmer & calmer! (smooth envelope avoids drop->break spike)
          const sectionDim = (home ? 0.60 : 1.0) * mix(1.0, 1.24, dropSmooth);
          gl.uniform1f(su.uDim, sectionDim);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, shadowTex);
          gl.uniform1i(su.uShadowMap, 0);
          gl.uniform2f(su.uShadowTexel, 1 / shadowSize, 1 / shadowSize);
          gl.uniform1i(su.uShadowPcf, mini ? 1 : 2);

          function drawItem(d) {
            gl.bindVertexArray(d.mesh.vao);
            gl.uniformMatrix3fv(su.uRot, false, d.rot);
            gl.uniform3fv(su.uCenter, d.center);
            gl.uniform3fv(su.uScale, d.scale);
            gl.uniform3fv(su.uColor, d.rgb);
            gl.uniform1f(su.uMat, d.mat);
            gl.uniform1f(su.uBrush, d.brush);
            gl.uniform1f(su.uRise, d.rise);
            gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);
          }

          for (let i = 0; i < opaqueDraws.length; i++) drawItem(opaqueDraws[i]);

          // Sorted Translucent Smoked-Glass Bridges (preserve opaque depth in alpha channel!)
          if (glassDraws.length > 0) {
            gl.enable(gl.BLEND);
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
            gl.depthMask(false);
            glassDraws.sort((a, b) => a.center[2] - b.center[2]);
            for (let i = 0; i < glassDraws.length; i++) drawItem(glassDraws[i]);
            gl.disable(gl.BLEND);
            gl.depthMask(true);
          }

          // Resolve MSAA -> HDR sceneTarget
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msaaFbo);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, sceneTarget.fbo);
          gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

          // -------------------------------- Pass 3: Selective Glint Bloom (Quarter-Res)
          gl.disable(gl.DEPTH_TEST);
          if (!mini) {
            bloomA.bind();
            gl.useProgram(bloomExProg.p);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, sceneTarget.texture);
            gl.uniform1i(bloomExProg.u.uScene, 0);
            gl.uniform2f(bloomExProg.u.uTexel, 1 / w, 1 / h);
            gl.uniform1f(bloomExProg.u.uThresh, 1.65);
            G.drawFullscreen();

            // Horizontal Gaussian blur -> bloomB
            bloomB.bind();
            gl.useProgram(bloomBlurProg.p);
            gl.bindTexture(gl.TEXTURE_2D, bloomA.texture);
            gl.uniform1i(bloomBlurProg.u.uSrc, 0);
            gl.uniform2f(bloomBlurProg.u.uStep, 1 / bloomA.width, 0);
            G.drawFullscreen();

            // Vertical Gaussian blur -> bloomA
            bloomA.bind();
            gl.bindTexture(gl.TEXTURE_2D, bloomB.texture);
            gl.uniform2f(bloomBlurProg.u.uStep, 0, 1 / bloomA.height);
            G.drawFullscreen();
          }

          // -------------------------------- Pass 4: Macro Bokeh DoF + Glint Bloom + ACES Filmic Composite
          gl.bindFramebuffer(gl.FRAMEBUFFER, opts.outFbo || null);
          gl.viewport(0, 0, outW, outH);
          gl.useProgram(postProg.p);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sceneTarget.texture);
          gl.uniform1i(postProg.u.uScene, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, bloomA.texture);
          gl.uniform1i(postProg.u.uBloom, 1);
          gl.uniform2f(postProg.u.uTexel, 1 / w, 1 / h);
          gl.uniform2f(postProg.u.uRes, outW, outH);
          // Focus plane in normalized [0,1] depth (0.5 corresponds to z=0)
          const focusDepth = clamp((baseDist - focusZ - (baseDist - 3.6)) / 7.2, 0.15, 0.85);
          gl.uniform1f(postProg.u.uFocus, focusDepth);
          const hoDofScale = (hoIn34 >= 0 ? ease(clamp((hoIn34 - 0.32) / 0.58)) : 1.0) * (1.0 - stoneMix * 0.85);
          gl.uniform1f(postProg.u.uDofStrength, mini ? 0.0 : (escapeAmt > 0.5 ? 3.4 : 3.2) * hoDofScale);
          gl.uniform1f(postProg.u.uExposure, (home ? 0.64 : mix(1.04, 1.24, dropSmooth)) + 0.065 * kickImpulse);
          gl.uniform1f(postProg.u.uBloomAmt, mini ? 0.0 : (0.15 + 0.09 * kick) * (1.0 - draftAmt * 0.7) * (1.0 - stoneMix * 0.6));
          gl.uniform1f(postProg.u.uTime, time);
          gl.uniform1f(postProg.u.uDraft, draftAmt);
          gl.uniform1f(postProg.u.uDraftP, hoIn34 >= 0 ? hoIn34 : 0);
          gl.uniform1f(postProg.u.uStoneMix, stoneMix);
          G.drawFullscreen();

          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, null);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, null);
        },

        dispose() {
          sceneTarget.dispose();
          bloomA.dispose();
          bloomB.dispose();
        },
      };
    },
  };
})();
