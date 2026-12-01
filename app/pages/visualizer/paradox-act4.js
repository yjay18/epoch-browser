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
      gold: [0.96, 0.60, 0.22],
      steel: [0.80, 0.82, 0.86],
      blue: [0.05, 0.14, 0.56],
      ruby: [0.86, 0.006, 0.095],
      copper: [0.95, 0.34, 0.11],
      dial: [0.84, 0.78, 0.66],
      ivory: [0.92, 0.87, 0.76],
      bg: [0.008, 0.010, 0.016],
      lume: 0.0,
    },
    mono: {
      gold: [0.76, 0.78, 0.82],
      steel: [0.90, 0.91, 0.94],
      blue: [0.14, 0.16, 0.20],
      ruby: [0.025, 0.028, 0.036],
      copper: [0.36, 0.38, 0.42],
      dial: [0.78, 0.79, 0.81],
      ivory: [0.88, 0.88, 0.89],
      bg: [0.007, 0.008, 0.010],
      lume: 0.0,
    },
    ember: {
      gold: [0.96, 0.48, 0.34],
      steel: [0.82, 0.72, 0.67],
      blue: [0.20, 0.07, 0.14],
      ruby: [0.80, 0.005, 0.035],
      copper: [0.96, 0.30, 0.10],
      dial: [0.82, 0.70, 0.60],
      ivory: [0.91, 0.84, 0.74],
      bg: [0.012, 0.007, 0.006],
      lume: 0.0,
    },
    ice: {
      gold: [0.80, 0.86, 0.95],
      steel: [0.92, 0.95, 1.00],
      blue: [0.04, 0.20, 0.66],
      ruby: [0.015, 0.12, 0.92],
      copper: [0.38, 0.62, 0.90],
      dial: [0.82, 0.87, 0.94],
      ivory: [0.90, 0.93, 0.98],
      bg: [0.006, 0.010, 0.019],
      lume: 0.0,
    },
    neon: {
      gold: [0.22, 0.24, 0.30],
      steel: [0.52, 0.58, 0.68],
      blue: [0.03, 0.38, 0.52],
      ruby: [0.02, 0.88, 0.56],
      copper: [0.92, 0.12, 0.52],
      dial: [0.10, 0.12, 0.17],
      ivory: [0.18, 0.21, 0.27],
      bg: [0.006, 0.005, 0.014],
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
        p.z += uRise * smoothstep(0.70, 0.86, length(aPos.xy)) *
               (fract(atan(aPos.y, aPos.x) / 6.2831853 + 0.02) - 0.5);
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
        p.z += uRise * smoothstep(0.70, 0.86, length(aPos.xy)) *
               (fract(atan(aPos.y, aPos.x) / 6.2831853 + 0.02) - 0.5);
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

    // Real luxury watchmaking studio light tent: dark surround + crisp bright softboxes & strip lights
    vec3 studioEnv(vec3 R, float rough) {
      // Deep near-black studio surround with subtle warm bronze floor bounce
      vec3 env = mix(vec3(0.016, 0.013, 0.010), vec3(0.010, 0.013, 0.020), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
      // Main overhead-left warm rectangular softbox (primary broad golden sheen, crisp dark falloff)
      float keyBox = rectLight(R, vec3(-0.48, 0.66, 0.58), vec3(0.0, 1.0, 0.0), vec2(0.36, 0.18), rough);
      env += vec3(2.55, 2.25, 1.85) * keyBox;
      // Right vertical crisp strip light (long bright golden-white rim streak)
      float rightStrip = rectLight(R, vec3(0.78, 0.16, 0.58), vec3(0.0, 1.0, 0.0), vec2(0.085, 0.50), rough);
      env += vec3(2.25, 2.25, 2.40) * rightStrip;
      // Lower-left warm champagne kicker (lights undersides of armillary rings)
      float lowKick = rectLight(R, vec3(-0.72, -0.54, 0.44), vec3(0.0, 1.0, 0.0), vec2(0.26, 0.11), rough);
      env += vec3(1.65, 1.25, 0.78) * lowKick;
      // Overhead-back hair/edge strip light (bright top chamfers)
      float topStrip = rectLight(R, vec3(0.08, 0.90, -0.34), vec3(0.0, 0.0, 1.0), vec2(0.46, 0.075), rough);
      env += vec3(2.35, 2.05, 1.70) * topStrip;
      // Front-upper pinpoint studio highlight (sharp diamond sparkle on chamfers & rubies)
      float pin = rectLight(R, vec3(-0.26, 0.46, 0.85), vec3(0.0, 1.0, 0.0), vec2(0.048, 0.048), rough * 0.60);
      env += vec3(3.6, 3.35, 3.0) * pin;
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
        float zSpot = smoothstep(1.8, 0.35, abs(vWorld.z - uSpotCenter.z));
        float pool = exp(-dSpot * dSpot * 1.95) * (0.35 + 0.65 * zSpot);
        spotMask = mix(1.0, 0.022 + 1.12 * pool, uBreakAmt);
      }

      // -------------------------------- Material 9: Exploded-view dashed golden arbor line
      if (uMat > 8.5) {
        float dash = smoothstep(0.35, 0.55, sin(vLocal.z * 28.0));
        if (dash < 0.05) discard;
        vec3 col = uColor * (1.1 + 0.3 * uKick) * uDim * spotMask;
        pixel = vec4(col * dash, depthNorm);
        return;
      }

      // -------------------------------- Material 4: Smoked Sapphire Glass Bridge
      if (uMat > 3.5 && uMat < 4.5) {
        vec3 R = reflect(-V, N);
        float fres = pow(1.0 - NoV, 3.8);
        vec3 envSharp = studioEnv(R, 0.045);
        vec3 envSoft = studioEnv(R, 0.20);
        // Dark translucent smoky charcoal-bronze crystal (gears dimly visible through!)
        vec3 body = uColor * 0.06 + vec3(0.018, 0.020, 0.026);
        vec3 refl = mix(envSoft * 0.12, envSharp * 0.36, fres) + vBevel * envSharp * 0.30;
        // Delicate razor-thin crisp Fresnel edge rim (no thick milky halo!)
        vec3 edgeRim = mix(vec3(0.45, 0.52, 0.68), uAccent, 0.30) * (fres * 0.26 + vBevel * 0.16);
        vec3 col = (body + refl * (0.35 + 0.65 * shadow) + edgeRim) * depthFalloff * uDim * spotMask;
        float alpha = clamp(0.42 + fres * 0.42 + vBevel * 0.14, 0.38, 0.84);
        pixel = vec4(col, alpha);
        return;
      }

      // -------------------------------- Material 3: Glossy Domed Ruby / Gemstone Cabochon
      if (uMat > 2.5 && uMat < 3.5) {
        vec3 R = reflect(-V, N);
        float fres = 0.075 + 0.925 * pow(1.0 - NoV, 5.0);
        // Razor-tiny white diamond surface reflection on smooth dome
        vec3 surfRefl = studioEnv(R, 0.024) * fres * 0.52;
        vec3 H = normalize(V + uKeyDir);
        float specDot = min(ggxD(max(dot(N, H), 0.0), 0.036) * 0.16, 3.2) * shadow;
        // Deep pigeon-blood translucent ruby: dark rich core + concentrated internal caustic crescent!
        vec3 refractDir = refract(-V, N, 0.56);
        float caustic = pow(max(dot(refractDir, -uKeyDir), 0.0), 3.6);
        float rimGlow = pow(clamp(1.0 - NoV, 0.0, 1.0), 2.2);
        vec3 deepCore = uColor * 0.09;
        vec3 innerFire = uColor * (0.34 + 1.55 * caustic + 0.38 * rimGlow) * (0.55 + 0.45 * shadow);
        innerFire += uColor * (uKick * 0.95 + uLume * 1.15);
        vec3 col = (deepCore + innerFire + surfRefl + vec3(1.0, 0.98, 0.96) * specDot) * depthFalloff * uDim * spotMask;
        pixel = vec4(col, depthNorm);
        return;
      }

      // -------------------------------- Material 5: Ivory Graduated Arc (analytic AA ticks!)
      if (uMat > 4.5 && uMat < 5.5) {
        float r = length(vLocal.xy);
        float ang = atan(vLocal.y, vLocal.x);
        // Analytic radial graduations on the front face (z > 0, not bevel)
        float ink = 0.0;
        if (vLocal.z > 0.0 && vBevel < 0.5) {
          float span = 1.01;
          float u = (ang + span) / (2.0 * span);
          if (u > 0.015 && u < 0.985) {
            float Nticks = 80.0;
            float idx = u * Nticks;
            float nearest = floor(idx + 0.5);
            float distA = abs(idx - nearest);
            float fw = max(fwidth(idx), 0.012);
            bool isMajor = mod(nearest + 0.1, 10.0) < 0.5;
            bool isMed = mod(nearest + 0.1, 5.0) < 0.5;
            float tickW = isMajor ? 0.155 : isMed ? 0.115 : 0.082;
            float lineMask = 1.0 - smoothstep(tickW - fw * 0.55, tickW + fw * 0.75, distA);
            // Crisp dark graduations radiating outward from inner arc radius (r=0.738)
            float tickLen = isMajor ? 0.165 : isMed ? 0.112 : 0.068;
            float rInner = 0.738;
            float radMask = smoothstep(rInner - 0.004, rInner + 0.004, r) *
                            (1.0 - smoothstep(rInner + tickLen - 0.004, rInner + tickLen + 0.004, r));
            float track = 1.0 - smoothstep(0.0025, 0.0055, abs(r - rInner));
            ink = max(lineMask * radMask, track * 0.75);
          }
        }
        vec3 baseCol = mix(uColor, uLume > 0.5 ? uAccent * 1.4 : vec3(0.032, 0.028, 0.025), ink);
        vec3 R = reflect(-V, N);
        float fres = 0.04 + 0.96 * pow(1.0 - NoV, 5.0);
        float diff = 0.14 + 0.86 * NoL * (0.26 + 0.74 * shadow);
        vec3 spec = studioEnv(R, mix(0.28, 0.08, vBevel)) * fres * (0.35 + 0.65 * shadow);
        vec3 col = (baseCol * diff * 0.74 * vAO + spec * 0.36) * depthFalloff * uDim * spotMask;
        if (uLume > 0.5 && ink > 0.3) col += uAccent * ink * 0.55 * uDim;
        pixel = vec4(col, depthNorm);
        return;
      }

      // -------------------------------- Material 6: Engine-Turned Guilloché Enamel Dial
      if (uMat > 5.5 && uMat < 6.5) {
        float r = length(vLocal.xy);
        float ang = atan(vLocal.y, vLocal.x);
        // Fine Breguet sunburst + silky rose-engine guilloché relief in center (r < 0.735)
        float inCenter = 1.0 - smoothstep(0.71, 0.735, r);
        float waveArg = ang * 60.0 + sin(r * 48.0) * 0.95;
        float fineWave = sin(waveArg);
        float ringGroove = sin(r * 190.0);
        float fwA = clamp(fwidth(ang) * 58.0, 0.0, 4.0);
        float fwR = clamp(fwidth(r) * 160.0, 0.0, 4.0);
        float aaA = exp(-0.5 * fwA * fwA);
        float aaR = exp(-0.5 * fwR * fwR);
        vec3 T = normalize(uRot * vec3(-vLocal.y, vLocal.x, 1e-4));
        vec3 B = normalize(cross(N, T));
        // Subtle silky rose-engine normal relief (catches studio softboxes like real guilloché!)
        N = normalize(N + (T * cos(waveArg) * 0.068 * aaA + B * cos(r * 190.0) * 0.042 * aaR) * inCenter);
        N = normalize(N + T * sin(ang * 90.0) * 0.032 * (1.0 - inCenter) * aaA);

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
        vec3 baseCol = uColor * (0.95 + 0.045 * fineWave * inCenter * aaA + 0.025 * ringGroove * inCenter * aaR);
        baseCol = mix(baseCol, uLume > 0.5 ? vec3(0.45, 0.55, 0.65) : vec3(0.05, 0.06, 0.09), ink * 0.88);
        vec3 envG = studioEnv(R, 0.24);
        vec3 enamel = baseCol * (0.18 + 0.74 * NoL2 * (0.24 + 0.76 * shadow)) * 0.72 +
                      mix(vec3(0.22), baseCol, 0.65) * envG * (0.20 + 0.34 * fres) * (0.35 + 0.65 * shadow);
        vec3 indexCol = uAccent * studioEnv(R, 0.09) * (0.45 + 0.55 * shadow) + uAccent * 0.20;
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
        grainFreq = 220.0;
        float stripe = fract(vLocal.x * 5.0 + 0.5);
        stripeMod = (stripe - 0.5) * 0.30;
      } else {
        // Circular satin brushing around Z axis (armillary rings, gears, balance rims, bezels)
        float rad = length(vLocal.xy);
        Tlocal = rad > 1e-4 ? vec3(-vLocal.y / rad, vLocal.x / rad, 0.0) : vec3(1.0, 0.0, 0.0);
        grainCoord = rad;
        grainFreq = 270.0;
      }

      vec3 Tw = uRot * Tlocal;
      vec3 T = Tw - N * dot(Tw, N);
      float tLen = length(T);
      T = tLen > 1e-4 ? T / tLen : normalize(cross(N, abs(N.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0)));
      vec3 B = normalize(cross(N, T));

      // Visible yet shimmer-free brushed metal micro-grooves (clean fwidth AA!)
      float fw = fwidth(grainCoord);
      float aa1 = exp(-pow(fw * grainFreq * 0.65, 2.0));
      float aa2 = exp(-pow(fw * grainFreq * 1.55, 2.0));
      float groove = sin(grainCoord * grainFreq) * aa1 * 0.62 +
                     sin(grainCoord * grainFreq * 2.31 + 1.4) * aa2 * 0.38;
      float brushMask = 1.0 - vBevel;

      vec3 Nsurf = normalize(N + B * (groove * 0.085 + stripeMod) * brushMask);
      float NoVs = max(dot(Nsurf, V), 0.005);

      vec3 F0 = uColor;
      vec3 F = F0 + (vec3(1.0) - F0) * pow(1.0 - NoVs, 5.0);

      float anisoAmt = (uMat > 1.5 && uMat < 2.5) ? 0.22 : 0.48;
      vec3 bentN = normalize(Nsurf - T * dot(T, V) * (anisoAmt * 0.44 * brushMask));
      vec3 R = reflect(-V, bentN);
      vec3 Rsharp = reflect(-V, N);

      float baseRough = (uMat > 1.5 && uMat < 2.5) ? 0.13 : (uMat > 0.5 && uMat < 1.5) ? 0.19 : 0.22;
      float rough = mix(baseRough, 0.038, vBevel);

      vec3 envRefl;
      if (vBevel > 0.5) {
        envRefl = studioEnv(Rsharp, 0.038);
      } else {
        float spread = anisoAmt * 0.36;
        vec3 R1 = normalize(R + B * spread);
        vec3 R2 = normalize(R - B * spread);
        envRefl = (studioEnv(R, rough) * 0.46 +
                   studioEnv(R1, rough + 0.08) * 0.27 +
                   studioEnv(R2, rough + 0.08) * 0.27);
      }

      vec3 H = normalize(V + uKeyDir);
      float NoH = max(dot(vBevel > 0.5 ? N : Nsurf, H), 0.0);
      float specAlpha = mix(baseRough * 0.90, 0.044, vBevel);
      float D = ggxD(NoH, specAlpha);
      float directSpec = min(D * 0.20, 5.2) * max(dot(Nsurf, uKeyDir), 0.0) * shadow;

      // Conductors have near-ZERO diffuse (~2%): rich dark bronze in shadow, blazing studio softboxes!
      vec3 diffuse = uColor * 0.020 * (0.20 + 0.80 * NoL * shadow);
      float occ = vAO * (0.24 + 0.76 * shadow);
      vec3 spec = F * envRefl * occ + F * vec3(1.15, 1.05, 0.90) * directSpec;

      // Pronounced silky brushed striations across circular & Geneva surfaces
      spec *= 1.0 + groove * 0.19 * brushMask;

      // Mirror-polished chamfer: crisp razor-thin bright line along every wheel, ring & bridge edge!
      if (vBevel > 0.5) {
        float edgeFres = pow(1.0 - NoV, 2.0);
        vec3 edgeGlint = mix(F0, vec3(1.0, 0.95, 0.85), 0.58 + 0.42 * edgeFres);
        spec += edgeGlint * (envRefl * 0.52 + directSpec * 0.85) * (0.45 + 0.55 * shadow);
        spec += edgeGlint * (0.16 + 0.26 * uKick) * edgeFres * (0.4 + 0.6 * shadow);
      }

      if (uMat > 1.5 && uMat < 2.5) {
        spec += uColor * (0.07 + 0.18 * pow(1.0 - NoVs, 2.5)) * (0.4 + 0.6 * shadow);
      }

      if (uLume > 0.5 && vBevel > 0.5) {
        spec += uAccent * (0.14 + 0.22 * uKick) * pow(1.0 - NoV, 2.0);
      }

      vec3 col = (diffuse + spec) * depthFalloff * uDim * spotMask;
      pixel = vec4(col, depthNorm);
    }`;

  const BACKDROP_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform vec3 uBg;
    uniform float uBreakAmt;
    out vec4 pixel;
    void main() {
      vec2 uv = (v_uv - 0.5) * vec2(1.77, 1.0);
      float r2 = dot(uv, uv);
      // Deep studio slate with subtle soft center falloff
      vec3 col = uBg * (0.42 + 0.88 * exp(-r2 * 2.2)) * mix(1.0, 0.55, uBreakAmt);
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
    uniform vec2 uTexel;
    uniform float uFocus, uDofStrength, uExposure, uBloomAmt, uTime;
    out vec4 pixel;

    vec3 aces(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    void main() {
      vec4 center = texture(uScene, v_uv);
      float coc = clamp((abs(center.a - uFocus) - 0.055) * uDofStrength, 0.0, 1.0);
      vec3 col = center.rgb;
      if (coc > 0.02) {
        // 12-tap Vogel golden-angle bokeh disc for creamy macro DoF
        vec3 acc = center.rgb;
        float wSum = 1.0;
        float maxRad = coc * 5.2;
        for (int i = 1; i <= 12; i++) {
          float fi = float(i);
          float r = sqrt(fi / 12.0) * maxRad;
          float a = fi * 2.39996323;
          vec2 off = vec2(cos(a), sin(a)) * uTexel * r;
          vec4 s = texture(uScene, v_uv + off);
          float sCoc = clamp((abs(s.a - uFocus) - 0.04) * uDofStrength, 0.0, 1.0);
          // Prevent sharp foreground from unnaturally bleeding into blurred background
          float w = (s.a < center.a - 0.04) ? sCoc : max(sCoc, coc * 0.65);
          w = max(w, 0.12);
          acc += s.rgb * w;
          wSum += w;
        }
        col = mix(center.rgb, acc / wSum, smoothstep(0.02, 0.25, coc));
      }
      // Subtle optical bloom on specular glints only
      vec3 bloom = texture(uBloom, v_uv).rgb;
      col += bloom * uBloomAmt;

      // Subtle photographic vignette
      vec2 vp = (v_uv - 0.5) * vec2(1.45, 1.0);
      float vig = 1.0 - dot(vp, vp) * 0.34;
      col *= clamp(vig, 0.58, 1.02);

      // Exposure + ACES filmic tone map + sRGB gamma
      col = aces(col * uExposure);
      col = pow(col, vec3(1.0 / 2.2));

      // Ultra-fine film grain (deterministic per pixel, subtle motion)
      float g = fract(sin(dot(gl_FragCoord.xy + floor(uTime * 24.0) * 0.17, vec2(12.9898, 78.233))) * 43758.5453);
      col += (g - 0.5) * 0.012;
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

    // 2. Swiss club-tooth lever escape wheel (18 hooked impulse teeth + delicate 3-spoke skeleton)
    function buildEscapeWheel(teeth = 18) {
      const outer = [], inner = [];
      const profile = [
        [0.00, 0.72], [0.18, 0.73], [0.36, 0.88], [0.46, 1.03],
        [0.62, 1.05], [0.65, 0.96], [0.48, 0.81], [0.46, 0.72],
      ];
      for (let i = 0; i < teeth; i++) {
        for (const [off, r] of profile) {
          const a = (TAU * (i + off)) / teeth;
          outer.push(polar(r, a));
          inner.push(polar(0.62, a));
        }
      }
      band(outer, inner, 0.046, 0.12, true, true);
      ring(0.24, 0.10, 0.072, 0, TAU, 56, 0.16);
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3;
        spoke(0.21, 0.64, 0.082, 0.052, a, 0.034, 0);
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
      spoke(0.18, 1.12, 0.16, 0.075, PI * 0.5, 0.042, 0);
      ring(0.22, 0.11, 0.056, 0, TAU, 48, 0.18);
      return upload();
    }

    // 8. Fine 14-turn blued-steel Archimedean spiral hairspring
    function buildHairspring(turns = 14) {
      const a = [], b = [];
      const stepsPerTurn = 56;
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
      ring(1.0, 0.90, 0.050, 0, TAU, 160, 0.16);
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3;
        spoke(0.18, 0.92, 0.088, 0.058, a, 0.036, 0.055);
        spoke(0.18, 0.92, 0.088, 0.058, a + PI / 3, 0.032, -0.055);
      }
      ring(0.22, 0.11, 0.072, 0, TAU, 48, 0.18);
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

    ring(1.0, 0.885, 0.048, 0, TAU, 192, 0.16); const armRing = upload();
    ring(1.0, 0.942, 0.032, 0, TAU, 160, 0.18); const thinRing = upload();
    ring(1.0, 0.968, 0.022, 0, TAU, 128, 0.20); const gongWire = upload();
    disc(1.0, 0.042, 128, 0.04); const dialPlate = upload();
    ring(1.055, 0.955, 0.095, 0, TAU, 160, 0.20); const dialBezel = upload();
    ring(1.0, 0.88, 0.036, 0, TAU, 96, 0.20); const subDialRing = upload();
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
      wheels, pinion, escapeWheel, palletFork, palletStone, glassBridge, balanceWheel,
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

    // Default hero arrangement: ORRERY (framed like 02-clockwork-orrery.jpg: bold centered sculpture, generous dark space!)
    const rings = [
      [0, 0, -0.52,  0.14,  0.18,  0.06, 2.34, 1],
      [0, 0, -0.26, -0.34,  0.38, -0.10, 2.02, 1],
      [0, 0, -0.02,  0.48, -0.36,  0.16, 1.70, 1],
      [0, 0, -0.16, -0.18, -0.52,  0.28, 1.42, 0.95],
    ];
    // 5 interlocking central skeleton gears framed cleanly inside the nested armillary rings
    const gears = [
      [ 0.00,  0.34, -0.06, 0, 0, 0, 0.72, 1],
      [-0.70,  0.54, -0.24, 0, 0, 0, 0.56, 1],
      [ 0.70,  0.54, -0.26, 0, 0, 0, 0.54, 1],
      [-0.50, -0.48, -0.28, 0, 0, 0, 0.62, 1],
      [ 0.52, -0.46, -0.30, 0, 0, 0, 0.58, 1],
    ];
    // Left & right balance wheel assemblies on smoked-glass kidney bridges sitting cleanly IN FRONT!
    const balances = [
      [-1.44, -0.14, 0.76, 0.05,  0.22, -0.14, 0.64, 1],
      [ 1.44, -0.08, 0.76, 0.04, -0.22,  0.14, 0.64, 1],
    ];
    // Flanking ivory graduated arcs neatly embracing the outside of the left & right balances!
    const arcs = [
      [-0.96, -0.12, 0.44, 0.04,  0.14, PI + 0.12, 1.66, 1],
      [ 0.96,  0.08, 0.44, 0.04, -0.14,      0.12, 1.66, 1],
    ];
    // Escape wheel + pallet fork (subtly tucked in orrery, HERO in escapement)
    const escape = [0.00, -0.02, -0.42, 0, 0, 0, 0.44, 0.0];
    const pallet = [0.00, -0.95, -0.40, 0, 0, 0, 0.42, 0.0];
    // Dial face assembly (hidden behind in movement chapters, HERO in dial)
    const dial = [0, 0, -0.90, 0, PI, 0, 0.42, 0.0];
    // Penrose triangle of racks (hidden unless odd-train)
    const penrose = [0, 0, 0.40, 0, 0, 0, 0.001, 0.0];
    // Refined central ruby sun
    const sun = [0, 0.04, 0.34, 0, 0, 0, 0.175, 1.0];
    // Planets on golden arms
    const planets = [0, 1, 2].map((i) => {
      const a = i * (TAU / 3) + bar * 0.34 + 0.08 * sin(beat * PI * 0.5 + i);
      const rad = 0.88 + i * 0.30;
      return [...orbit(rad, a, 0.22 + i * 0.08), 0, 0, a, 0.105 + i * 0.018, 1.0];
    });
    // Camera framing defaults: [camDist, camPitch, camYaw, camRoll, focusZ]
    let cam = [9.5, -0.10, -0.08, -0.020, 0.48];

    if (chapter === 'escapement') {
      // EXTREME MACRO BEAT SHOWPIECE: climbing club-tooth escape wheel + ruby pallet fork + huge balance!
      escape.splice(0, 8, -0.36, 0.44, 0.48, 0.30, -0.24, 0.0, 1.36, 1.0);
      pallet.splice(0, 8,  0.40, -0.34, 0.56, 0.22, -0.18, 0.86, 1.06, 1.0);
      balances[0] = [1.08, -0.64, 0.64, 0.14, -0.20, -0.42, 0.86, 1.0];
      balances[1] = [-1.55, -0.82, -0.88, 0.10, 0.20, 0.15, 0.52, 0.50];
      gears[0] = [-1.35,  0.75, -0.95, 0.12, 0.08, 0, 0.74, 0.90];
      gears[1] = [ 1.32,  0.88, -1.15, 0.10, -0.12, 0, 0.64, 0.85];
      gears[2] = [-0.92, -0.96, -1.05, 0.15, 0.06, 0, 0.68, 0.85];
      gears[3] = [ 0.22,  0.08, -1.25, 0.08, 0.04, 0, 0.88, 0.75];
      gears[4] = [ 1.65,  0.12, -1.30, 0.10, -0.10, 0, 0.55, 0.65];
      rings[0] = [0, 0, -1.35, 0.24, 0.18, 0, 2.38, 0.72];
      rings[1] = [0, 0, -1.55, -0.32, 0.42, 0, 1.98, 0.50];
      rings[2] = [0, 0, -1.70, 0.45, -0.35, 0, 1.50, 0.0];
      rings[3] = [0, 0, -1.75, 0, 0, 0, 1.10, 0.0];
      arcs[0] = [-1.8, 0, -1.4, 0, 0.4, PI, 0.01, 0.0];
      arcs[1] = [ 1.8, 0, -1.4, 0, -0.4, 0, 0.01, 0.0];
      sun.splice(0, 8, -0.36, 0.44, 0.56, 0.30, -0.24, 0, 0.18, 1.0);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      cam = [8.4, -0.05, 0.06, 0.02, 0.58];
    }

    if (chapter === 'tourbillon') {
      // CENTERED 3-AXIS FLYING TOURBILLON: nested architectural cages spinning on crossed axes!
      const tSpin = bar * 0.62;
      rings[0] = [0, 0, 0.15,  0.38 + tSpin * 0.55,  0.22 + tSpin * 0.40,  0.18, 2.04, 1.0];
      rings[1] = [0, 0, 0.15, -0.78 - tSpin * 0.72,  0.66 + tSpin * 0.52, -0.30, 1.64, 1.0];
      rings[2] = [0, 0, 0.15,  0.54 + tSpin * 0.48, -0.88 - tSpin * 0.80,  0.65, 1.26, 1.0];
      rings[3] = [0, 0, -0.90, 0.18, -0.24, 0, 2.34, 0.52];
      balances[0] = [0.0, 0.0, 0.16, 0.24 * sin(tSpin), 0.26 * cos(tSpin), 0, 0.86, 1.0];
      balances[1] = [0.0, 0.0, -0.95, 0, 0, 0, 0.01, 0.0];
      escape.splice(0, 8, 0.0, 0.0, -0.10, -0.18 * cos(tSpin), 0.22 * sin(tSpin), 0, 0.76, 1.0);
      pallet.splice(0, 8, 0.0, -0.58, -0.05, 0, 0, PI * 0.5, 0.55, 0.85);
      gears[0] = [-1.10,  0.88, -1.15, 0, 0, 0, 0.64, 0.70];
      gears[1] = [ 1.12,  0.86, -1.18, 0, 0, 0, 0.58, 0.70];
      gears[2] = [-1.08, -0.90, -1.20, 0, 0, 0, 0.60, 0.70];
      gears[3] = [ 1.08, -0.88, -1.22, 0, 0, 0, 0.62, 0.70];
      gears[4] = [ 0.00,  0.00, -1.28, 0, 0, 0, 0.78, 0.65];
      arcs[0] = [-1.8, 0, -1.4, 0, 0, PI, 0.01, 0.0];
      arcs[1] = [ 1.8, 0, -1.4, 0, 0,  0, 0.01, 0.0];
      sun.splice(0, 8, 0, 0, 0.30, 0, 0, 0, 0.18, 1.0);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      cam = [9.4, -0.10, 0.06, -0.02, 0.22];
    }

    if (chapter === 'odd-train') {
      // IMPOSSIBLE ODD LOOP OF 5 MESHING GEARS + PENROSE TRIANGLE OF TOOTHED RACKS & ROLLING PINION!
      const sOdd = 0.76;
      const rPent = (sOdd * 0.962) / sin(PI / 5);
      for (let i = 0; i < 5; i++) {
        const a = PI * 0.5 + (i * TAU) / 5;
        gears[i] = [rPent * cos(a), rPent * sin(a), -0.22, 0, 0, 0, sOdd, 1.0];
      }
      // Penrose triangle of 3 toothed racks centered cleanly in front of the odd 5-gear loop!
      penrose.splice(0, 8, 0.0, -0.08, 0.48, 0.0, 0.0, 0.0, 0.92, 1.0);
      rings[0] = [0, 0, -0.88, 0.06, -0.06, 0, 2.34, 0.65];
      rings[1] = [0, 0, -1.02, -0.14, 0.16, 0, 1.94, 0.42];
      rings[2] = [0, 0, -1.10, 0, 0, 0, 0.01, 0.0];
      rings[3] = [0, 0, -1.10, 0, 0, 0, 0.01, 0.0];
      balances[0] = [-1.4, -0.9, -1.2, 0, 0, 0, 0.01, 0.0];
      balances[1] = [ 1.4, -0.9, -1.2, 0, 0, 0, 0.01, 0.0];
      arcs[0] = [-1.8, 0, -1.4, 0, 0, PI, 0.01, 0.0];
      arcs[1] = [ 1.8, 0, -1.4, 0, 0,  0, 0.01, 0.0];
      sun.splice(0, 8, 0, -0.08, -0.22, 0, 0, 0, 0.16, 0.75);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      const phrase = (bar % 4) / 4;
      const swayOff = pow(sin(PI * phrase), 2) * 0.22;
      cam = [9.6, -0.04 + swayOff * 0.4, 0.03 + swayOff * 0.6, 0.0, 0.32];
    }

    if (chapter === 'dial') {
      // FACE SIDE: Full engine-turned guilloché dial, blued hands, sub-dials, aventurine moon-phase, filigree rete!
      dial.splice(0, 8, 0, 0, 0.30, 0, 0, 0, 2.04, 1.0);
      // Flanking ivory graduated arcs neatly embracing the outer watch case with zero bezel overlap!
      arcs[0] = [-0.72, 0.0, 0.14, 0, 0.04, PI, 1.96, 0.95];
      arcs[1] = [ 0.72, 0.0, 0.14, 0, -0.04, 0, 1.96, 0.95];
      rings[0] = [0, 0, -0.18, sway * 0.6, -sway * 0.6, 0, 2.36, 0.88];
      rings[1] = [0, 0, -0.36, -sway, sway, 0, 2.16, 0.55];
      rings[2] = [0, 0, -0.52, 0, 0, 0, 0.01, 0.0];
      rings[3] = [0, 0, -0.52, 0, 0, 0, 0.01, 0.0];
      gears.forEach((g) => { g[2] = -0.78; g[6] *= 0.75; g[7] = 0.0; });
      balances[0] = [-0.8, 0, -0.82, 0, 0, 0, 0.01, 0.0];
      balances[1] = [ 0.8, 0, -0.82, 0, 0, 0, 0.01, 0.0];
      sun.splice(0, 8, 0, 0, 0.48, 0, 0, 0, 0.11, 1.0);
      planets.forEach((p) => { p[6] = 0.01; p[7] = 0.0; });
      cam = [9.5, -0.05, 0.05, 0.0, 0.36];
    }

    rings[2][3] += sway;
    return { rings, gears, balances, arcs, escape, pallet, dial, penrose, sun, planets, cam };
  }

  function interpSlot(a, b, p, tr, idx) {
    const q = ease5(p);
    const lift = sin(PI * clamp(p));
    const g = a.map((v, i) => mix(v, b[i], q));
    if (tr === 'explode') {
      // Lift cleanly apart along Z arbor into watchmaker's exploded view!
      const layer = ((idx % 5) - 2.0) * 0.56;
      g[2] += lift * layer;
      g[0] *= 1 + 0.08 * lift;
      g[1] *= 1 + 0.08 * lift;
    } else if (tr === 'roll') {
      // Gears roll along curved pitch arcs while spinning!
      const dx = b[0] - a[0], dy = b[1] - a[1];
      g[0] += lift * (-dy * 0.34);
      g[1] += lift * (dx * 0.34);
      g[5] += lift * (idx % 2 ? 1 : -1) * 2.1;
    } else if (tr === 'spring') {
      // Explosive spring release: parts fling radially outward and rings tilt wide!
      const burst = sin(PI * clamp(p));
      g[0] *= 1 + 0.24 * burst;
      g[1] *= 1 + 0.24 * burst;
      g[2] += burst * ((idx % 3) - 1) * 0.32;
      g[3] += burst * 0.62 * (idx % 2 ? 1 : -1);
      g[4] += burst * 0.48 * (idx % 2 ? -1 : 1);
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
        'uSpotCenter', 'uSpotRadius',
      ]);
      const backdropProg = makeFsProg(BACKDROP_FS, ['uBg', 'uBreakAmt']);
      const bloomExProg = makeFsProg(BLOOM_EXTRACT_FS, ['uScene', 'uTexel', 'uThresh']);
      const bloomBlurProg = makeFsProg(BLOOM_BLUR_FS, ['uSrc', 'uStep']);
      const postProg = makeFsProg(POST_FS, [
        'uScene', 'uBloom', 'uTexel', 'uFocus', 'uDofStrength', 'uExposure', 'uBloomAmt', 'uTime',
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
        prepareHandoff() {},

        frame(audio, t, dt, opts = {}) {
          const home = ctx.mode === 'home';
          const mini = ctx.mode === 'mini' || ctx.quality === 'tile';
          const outW = opts.outW || width;
          const outH = opts.outH || height;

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

          // Mechanical escapement tick phase: crisp lock -> unlock -> impulse on beat with overshoot & settle
          const tick = beat * rate + phaseOffset;
          const step = tick - floor(tick);
          const strike = (1 - exp(-step * 30)) * (1 + 0.34 * exp(-step * 17) * sin(step * 42));
          const impulseAge = audio.drop ? 0 : max(0, beat - releaseBeat);
          const overrun = section === 'drop' ? 0.58 * exp(-impulseAge * 0.52) : 0;

          // Onsets (kick hits immediately on frame 0!)
          if (audio.kick?.hit) {
            kick = max(kick, audio.kick.strength || 0.9);
            kickImpulse = 1.0;
          } else {
            kick *= exp(-dt * 14);
            kickImpulse *= exp(-dt * 20);
          }
          snare = audio.snare?.hit ? (audio.snare.strength || 0.8) : snare * exp(-dt * 9);
          hat = audio.hat?.hit ? (audio.hat.strength || 0.6) : hat * exp(-dt * 24);

          // Smooth break spotlight transition (instant in pose mode for deterministic stills)
          const breakTarget = section === 'break' ? 1.0 : 0.0;
          breakSmooth = pose ? breakTarget : breakSmooth + (breakTarget - breakSmooth) * (1 - exp(-dt * 4.5));

          // Advance master train phase (freeze train in break so only 1 balance wheel swings!)
          if (section !== 'break') {
            const kickBoost = 0.012 * kickImpulse;
            trainPhase = ((floor(tick) - 1 + strike + overrun) / 18) * TAU + kickBoost;
          }

          // Morph scheduler (strictly musical on bar lines; held spring releases on exact drop frame!)
          if (!pose && !opts.suppressMorph) {
            if (audio.drop) {
              releaseBeat = beat;
              startMorph('tourbillon', 'spring', beat, t);
              buildStart = null;
            }
            if (transition && beat - transition.beat >= 8) {
              current = transition.b;
              morphs[morphs.length - 1].end = t;
              transition = null;
            }
            if (!transition && bar !== lastBar && bar > 0 && bar % 4 === 0 && section !== 'build' && section !== 'break') {
              const nextIdx = (chapters.indexOf(current) + 1) % chapters.length;
              const trKind = ['flip', 'explode', 'explode', 'roll', 'flip'][nextIdx];
              startMorph(chapters[nextIdx], trKind, beat, t);
            }
          }
          lastBar = bar;

          const motion = pose || (!opts.suppressMorph && transition);
          const chapterA = motion?.a || current;
          const chapterB = motion?.b || null;
          const tr = motion?.tr || null;
          let progress = motion?.p ?? (motion && motion.beat != null ? clamp((beat - motion.beat) / 8) : 0);
          // Immediate velocity impulse on first drop frame!
          if (tr === 'spring' && !pose) {
            progress = clamp(progress + 0.065 * exp(-progress * 4.5));
          }

          const time = pose?.at ?? t;
          const speedMul = home ? 0.45 : section === 'drop' ? 1.45 : section === 'break' ? 0.20 : 1.0;
          const movingBar = (beat / 4) * speedMul;

          const arrA = arrangement(chapterA, movingBar, beat);
          const arrB = chapterB ? arrangement(chapterB, movingBar, beat) : null;
          const slot = (key, idx = 0) => {
            const first = Array.isArray(arrA[key][0]) ? arrA[key][idx] : arrA[key];
            if (!arrB) return first;
            const second = Array.isArray(arrB[key][0]) ? arrB[key][idx] : arrB[key];
            return interpSlot(first, second, progress, tr, idx);
          };

          const ed = editions[ctx.palette?.id] || editions.dot;
          const pEase = ease5(progress);
          const escapeAmt = mix(chapterA === 'escapement' ? 1 : 0, (chapterB || chapterA) === 'escapement' ? 1 : 0, pEase);
          const oddAmt = mix(chapterA === 'odd-train' ? 1 : 0, (chapterB || chapterA) === 'odd-train' ? 1 : 0, pEase);
          const tourbAmt = mix(chapterA === 'tourbillon' ? 1 : 0, (chapterB || chapterA) === 'tourbillon' ? 1 : 0, pEase);
          const dialAmt = mix(chapterA === 'dial' ? 1 : 0, (chapterB || chapterA) === 'dial' ? 1 : 0, pEase);
          const explodeAmt = tr === 'explode' ? sin(PI * clamp(progress)) : 0;

          const held = section === 'build' ? tension : 0;
          const freedom = section === 'drop' ? exp(-max(0, beat - releaseBeat) * 0.55) : 0;
          const tremble = held * held * 0.012 * sin(time * 95);
          const flipAngle = tr === 'flip' ? sin(PI * clamp(progress)) * PI * 0.82 : 0;

          // Camera glide + section energy scaling (drop visibly livelier, break focused on 1 balance, home calmer)
          const camA = arrA.cam, camB = arrB ? arrB.cam : camA;
          const baseDist = mix(camA[0], camB[0], pEase) * (home ? 1.16 : 1.0) * (1 - 0.095 * held - 0.065 * freedom);
          const camGlide = home ? 0.50 : section === 'drop' ? 1.60 : section === 'break' ? 0.22 : 1.0;
          const explodeYaw = explodeAmt * 0.44;
          const explodePitch = explodeAmt * 0.16;
          const pitch = mix(camA[1], camB[1], pEase) + 0.14 * camGlide * sin(time * 0.17) + 0.08 * freedom + explodePitch + tremble;
          const yaw = mix(camA[2], camB[2], pEase) + 0.18 * camGlide * sin(time * 0.13) + flipAngle + explodeYaw + tremble;
          const roll = mix(camA[3], camB[3], pEase) + 0.04 * camGlide * cos(time * 0.11);
          const focusZ = mix(camA[4], camB[4], pEase) + 0.24 * sin(time * 0.32);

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
          const projMat = mat4Perspective((34 * PI) / 180, outW / max(1, outH), 2.0, 32.0);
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
            const ringSpin = (section === 'drop' ? 0.55 : 0.18) * (i % 2 ? 1 : -1) * time * (home ? 0.4 : 1);
            const useCage = tourbAmt > 0.35 && i < 3;
            const mesh = useCage ? meshes.tourbCage : (i === 3 ? meshes.thinRing : meshes.armRing);
            queue(mesh, rg, i === 3 ? ed.steel : ed.gold, i === 3 ? MAT_STEEL : MAT_GOLD, useCage ? 1 : 0, [0, 0, 0], [1, 1, 1.05], ringSpin);
            // Subtle inner rhodium-steel chamfer ring on outer armillary rings
            if (!useCage && i < 2) {
              queue(meshes.thinRing, rg, ed.steel, MAT_STEEL, 0, [0, 0, 0.022], [0.915, 0.915, 0.72], -ringSpin * 0.5, 0, false);
            }
          }

          // 2. Gear Train (5 precision skeleton wheels; exact meshing in odd-train & central cluster!)
          const toothCounts = [48, 36, 30, 32, 24];
          const gearMeshes = oddAmt > 0.5
            ? [meshes.wheels[3], meshes.wheels[3], meshes.wheels[3], meshes.wheels[3], meshes.wheels[3]]
            : meshes.wheels;
          for (let i = 0; i < 5; i++) {
            const gg = slot('gears', i);
            const nTeeth = oddAmt > 0.5 ? 32 : toothCounts[i];
            // In odd-train, all 5 gears turn at matched pitch speed (impossible closed loop that should jam!)
            const dir = oddAmt > 0.5 ? (i % 2 === 0 ? 1 : -1) : (i % 2 === 0 ? 1 : -1);
            const turn = dir * trainPhase * (18 / nTeeth) * (home ? 0.55 : 1.0) + (PI / nTeeth) * (i % 2);
            const mat = i === 4 && oddAmt < 0.5 ? MAT_STEEL : MAT_GOLD;
            const col = mat === MAT_STEEL ? ed.steel : ed.gold;
            queue(gearMeshes[i], gg, col, mat, 0, [0, 0, 0], [1, 1, 1], turn);
            queue(meshes.chaton, gg, ed.gold, MAT_GOLD, 0, [0, 0, 0.055], [0.22, 0.22, 0.75]);
            queue(meshes.screw, gg, ed.blue, MAT_BLUED, 0, [0, 0, 0.14], [0.14, 0.14, 0.55], turn);
            if (explodeAmt > 0.04) {
              queue(meshes.axisLine, gg, ed.gold, MAT_AXIS, 0, [0, 0, 0], [1, 1, explodeAmt * 1.15], 0, 0, false);
            }
          }

          // 3. Swiss Club-Tooth Climbing Escape Wheel + Pallet Fork with Ruby Pallet Stones
          const escG = slot('escape');
          const escTurn = trainPhase * (home ? 0.55 : 1.0);
          queue(meshes.escapeWheel, escG, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1, 1, 1], escTurn, escapeAmt * 0.26);
          queue(meshes.chaton, escG, ed.steel, MAT_STEEL, 0, [0, 0, 0.06], [0.20, 0.20, 0.80]);
          queue(meshes.cabochon, escG, ed.ruby, MAT_RUBY, 0, [0, 0, 0.12], [0.135, 0.135, 0.16]);

          const palG = slot('pallet');
          // Pallet fork rocks cleanly on every tick: unlocks just before beat, impulses on beat!
          const palletRock = ((floor(tick) % 2 === 0 ? 1 : -1) * (2 * strike - 1)) * 0.21;
          queue(meshes.palletFork, palG, ed.copper, MAT_COPPER, 1, [0, 0, 0], [1, 1, 1], palletRock);
          queue(meshes.palletStone, palG, ed.ruby, MAT_RUBY, 0, [0.46, 0.50, 0.015], [0.78, 0.78, 1.0], palletRock + 0.65);
          queue(meshes.palletStone, palG, ed.ruby, MAT_RUBY, 0, [0.46, -0.50, 0.015], [0.78, 0.78, 1.0], palletRock - 0.65);
          queue(meshes.chaton, palG, ed.gold, MAT_GOLD, 0, [0, 0, 0.04], [0.16, 0.16, 0.70]);
          queue(meshes.cabochon, palG, ed.ruby, MAT_RUBY, 0, [0, 0, 0.09], [0.105, 0.105, 0.14]);

          // 4. Two Balance Assemblies (Smoked-Glass Kidney Bridge + 14-Turn Blued Hairspring + Poised Balance + Cock + Copper Lever + Rubies!)
          let spotWorld = [-1.32, -0.14, 0.58];
          for (let i = 0; i < 2; i++) {
            const bg = slot('balances', i);
            if (i === 0) spotWorld = [bg[0], bg[1], bg[2]];
            const energy = audio.level ?? 0.35;
            const activeSwing = (section === 'break' && i === 1) ? 0.0 :
              sin(beat * PI + i * 0.65) * (0.42 + 0.68 * energy) * (section === 'drop' ? 1.35 : 1.0);
            const coilBreath = 1.0 + activeSwing * 0.055 - held * 0.14;
            const sideSign = i === 0 ? 1 : -1;

            // Smoked-glass sculpted kidney bridge underneath
            queue(meshes.glassBridge, bg, ed.blue, MAT_GLASS, 0, [0, 0, -0.24], [1.24 * sideSign, 1.24, 1.15], 0, 0, false);
            // Thin gold frame screws pinning the smoked-glass bridge
            for (let j = 0; j < 3; j++) {
              const sa = (j * TAU) / 3 + 0.55;
              queue(meshes.screw, bg, ed.gold, MAT_GOLD, 0, [1.08 * sideSign * cos(sa), 1.08 * sin(sa), -0.18], [0.10, 0.10, 0.50], sa);
            }
            // Fine 14-turn blued-steel spiral hairspring
            if (!mini) {
              queue(meshes.hairspring, bg, ed.blue, MAT_BLUED, 0, [0, 0, -0.04], [coilBreath, coilBreath, 1.0], activeSwing * 0.48);
            }
            // Poised gold balance wheel with 12 rim timing screws
            queue(meshes.balanceWheel, bg, ed.gold, MAT_GOLD, 0, [0, 0, 0.05], [1, 1, 1], activeSwing);
            // Sleek brushed-steel balance cock spanning across to central ruby chaton
            queue(meshes.balanceCock, bg, ed.steel, MAT_STEEL, 1, [0, 0, 0.14], [1, 1, 1], sideSign * 0.12);
            queue(meshes.chaton, bg, ed.steel, MAT_STEEL, 0, [0, 0, 0.17], [0.22, 0.22, 0.72]);
            queue(meshes.cabochon, bg, ed.ruby, MAT_RUBY, 0, [0, 0, 0.22], [0.145, 0.145, 0.18]);
            // Burnished copper-orange impulse lever + secondary ruby jewel on the kidney tail (signature mockup touch!)
            const tailX = 0.56 * sideSign, tailY = -1.06;
            queue(meshes.hammerBar, bg, ed.copper, MAT_COPPER, 1, [tailX * 0.28, tailY * 0.55, -0.02], [0.68, 0.68, 0.75], atan2(tailY, tailX) + activeSwing * 0.14);
            queue(meshes.chaton, bg, ed.gold, MAT_GOLD, 0, [tailX, tailY, -0.02], [0.22, 0.22, 0.75]);
            queue(meshes.cabochon, bg, ed.ruby, MAT_RUBY, 0, [tailX, tailY, 0.04], [0.145, 0.145, 0.18]);
          }

          // 5. Flanking Ivory Graduated Arcs (ONLY visible in Orrery & Dial!)
          for (let i = 0; i < 2; i++) {
            const ag = slot('arcs', i);
            queue(meshes.ivoryBezel, ag, ed.gold, MAT_GOLD, 0, [0, 0, -0.012], [1, 1, 1]);
            queue(meshes.ivoryArc, ag, ed.ivory, MAT_IVORY, 0, [0, 0, 0.028], [1, 1, 1]);
          }

          // 6. Penrose Triangle of Toothed Racks + Rolling Pinion (Hero in odd-train!)
          const penG = slot('penrose');
          if (penG[6] * (penG[7] ?? 1) > 0.02) {
            const barScale = penG[6] * 0.58;
            // Exact equilateral geometry: bar half-length = 1.05 * barScale, so vertex radius = 2/sqrt(3) * apothem
            // With apothem = 0.56 * barScale -> half-side = apothem * sqrt(3) = 0.97 * barScale (tight overlap at all 3 vertices!)
            const apothem = 0.56 * barScale;
            for (let s = 0; s < 3; s++) {
              // Outward normal angle for each of the 3 equilateral sides:
              // s=0: bottom (-90°), s=1: upper-right (+30°), s=2: upper-left (+150°)
              const nAng = -PI * 0.5 + (s * TAU) / 3;
              // Rotate rackBar so its local +Y (teeth side!) points strictly OUTWARD along nAng!
              // In local coords, +Y rotates to (-sin(rz), cos(rz)) = (cos(nAng), sin(nAng)) => rz = nAng - PI/2
              const rz = nAng - PI * 0.5;
              const mx = apothem * cos(nAng);
              const my = apothem * sin(nAng);
              // Cyclic Penrose tilt along each bar's axis so Corner 0 > 1 > 2 > 0 in impossible depth!
              const barSlot = [
                penG[0] + mx,
                penG[1] + my,
                penG[2] + (s === 0 ? 0.02 : s === 1 ? 0.0 : -0.02) * penG[6],
                penG[3] + 0.045 * cos(rz),
                penG[4] + 0.045 * sin(rz),
                penG[5] + rz,
                barScale,
                penG[7],
              ];
              queue(meshes.rackBar, barSlot, s === 1 ? ed.steel : ed.gold, s === 1 ? MAT_STEEL : MAT_GOLD, 1, [0, 0, 0], [1, 1, 1]);
              // Ruby rivet chaton pinning each vertex cleanly
              const vAng = nAng + PI / 3;
              const vRad = apothem * 2.0;
              const cornerSlot = [penG[0] + vRad * cos(vAng), penG[1] + vRad * sin(vAng), penG[2] + 0.075 * penG[6], 0, 0, 0, penG[6] * 0.145, penG[7]];
              queue(meshes.chaton, cornerSlot, ed.gold, MAT_GOLD);
              queue(meshes.cabochon, cornerSlot, ed.ruby, MAT_RUBY, 0, [0, 0, 0.24], [0.68, 0.68, 0.72]);
            }
            // Rolling pinion orbiting continuously round all 3 OUTWARD toothed rack edges forever!
            const pCycle = ((trainPhase * 0.22) % 3 + 3) % 3;
            const seg = floor(pCycle);
            const frac = pCycle - seg;
            const nAng = -PI * 0.5 + (seg * TAU) / 3;
            const edgeDir = nAng + PI * 0.5;
            const along = mix(-0.82 * barScale, 0.82 * barScale, frac);
            const outDist = apothem + 0.34 * barScale;
            const px = outDist * cos(nAng) + along * cos(edgeDir);
            const py = outDist * sin(nAng) + along * sin(edgeDir);
            const pinSlot = [
              penG[0] + px,
              penG[1] + py,
              penG[2] + 0.08 * penG[6],
              0, 0, 0,
              penG[6] * 0.24,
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
              queue(meshes.dialPlate, dialG, ed.ivory, MAT_IVORY, 0, [sx, 0.06, 0.030], [0.195, 0.195, 0.35]);
              const subAng = sx < 0 ? -trainPhase * 1.5 : -beat * 0.08 + 1.1;
              queue(meshes.dauphineHand, dialG, ed.blue, MAT_BLUED, 0, [sx, 0.06, 0.065], [0.16, 0.16, 0.55], subAng);
              queue(meshes.chaton, dialG, ed.gold, MAT_GOLD, 0, [sx, 0.06, 0.070], [0.032, 0.032, 0.5]);
            }

            // Aventurine Moon-Phase Disc at 6 o'clock (rotating midnight sky with gold stars & golden moons!)
            const moonRot = beat * 0.035 + 0.55;
            queue(meshes.dialPlate, dialG, ed.blue, MAT_AVENTURINE, 0, [0, -0.44, 0.042], [0.24, 0.24, 0.35], moonRot);
            queue(meshes.moonCover, dialG, ed.dial, MAT_GOLD, 0, [0, -0.44, 0.058], [0.25, 0.25, 0.55], 0);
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
          queue(meshes.chaton, sunG, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1.18, 1.18, 1.0]);
          queue(meshes.cabochon, sunG, ed.ruby, MAT_RUBY, 0, [0, 0, 0.18], [0.84, 0.84, 0.92]);

          // 9. Enamel / Stone Planets orbiting on Slender Golden Arms (Orrery)
          for (let i = 0; i < 3; i++) {
            const pg = slot('planets', i);
            if (pg[6] * (pg[7] ?? 1) < 0.015) continue;
            const pRad = hypot(pg[0], pg[1]) * (1 + freedom * 0.18);
            const pAng = pg[5] + freedom * 0.30 * (i + 1);
            const armSlot = [0, 0, pg[2], 0, 0, pAng, pRad, pg[7]];
            queue(meshes.planetArm, armSlot, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1, 1, 0.85]);
            const px = pRad * cos(pAng), py = pRad * sin(pAng);
            const stSlot = [px, py, pg[2] + 0.02, 0.15, -0.20, pAng, pg[6], pg[7]];
            queue(meshes.chaton, stSlot, ed.gold, MAT_GOLD, 0, [0, 0, 0], [1.22, 1.22, 0.88]);
            const stoneMat = i === 0 ? MAT_IVORY : i === 1 ? MAT_AVENTURINE : MAT_RUBY;
            const stoneCol = i === 0 ? ed.ivory : i === 1 ? ed.blue : ed.ruby;
            queue(meshes.cabochon, stSlot, stoneCol, stoneMat, 0, [0, 0, 0.15], [0.88, 0.88, 0.95]);
          }

          // 10. Subtle Minute-Repeater Wire Gong & Twin Hammers (snare response!)
          if (dialAmt < 0.7 && !mini) {
            const gongG = [0, -0.10, -0.74, 0, 0, 0, 2.08, 1 - dialAmt];
            queue(meshes.gongWire, gongG, ed.steel, MAT_STEEL, 0, [0, 0, 0], [1, 1, 0.55], 0, 0, false);
            const hamVis = 1 - dialAmt;
            queue(meshes.hammerBar, [-0.55, -1.25, -0.52, 0, 0, -1.55 + snare * 0.44, 0.52, hamVis], ed.steel, MAT_STEEL, 1);
            queue(meshes.hammerBar, [ 0.55, -1.25, -0.52, 0, 0, -1.59 - snare * 0.44, 0.52, hamVis], ed.gold, MAT_GOLD, 1);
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

          // Studio Slate Backdrop
          gl.useProgram(backdropProg.p);
          gl.uniform3fv(backdropProg.u.uBg, ed.bg);
          gl.uniform1f(backdropProg.u.uBreakAmt, breakSmooth);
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
          // Mode & section intensity: drop brighter, home visibly dimmer & calmer!
          const sectionDim = (home ? 0.62 : 1.0) * (section === 'drop' ? 1.20 : 1.0);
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
            gl.uniform1f(bloomExProg.u.uThresh, 1.42);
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
          // Focus plane in normalized [0,1] depth (0.5 corresponds to z=0)
          const focusDepth = clamp((baseDist - focusZ - (baseDist - 3.6)) / 7.2, 0.15, 0.85);
          gl.uniform1f(postProg.u.uFocus, focusDepth);
          gl.uniform1f(postProg.u.uDofStrength, mini ? 0.0 : (escapeAmt > 0.5 ? 4.4 : 3.2));
          gl.uniform1f(postProg.u.uExposure, home ? 0.68 : section === 'drop' ? 1.18 : 1.04);
          gl.uniform1f(postProg.u.uBloomAmt, mini ? 0.0 : (0.19 + 0.09 * kick));
          gl.uniform1f(postProg.u.uTime, time);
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
