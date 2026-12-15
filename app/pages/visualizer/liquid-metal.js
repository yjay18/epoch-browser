/*
 * Liquid metal — raymarched chrome metaballs in a procedural studio.
 * Smooth-min SDF spheres, studio-environment reflections (softbox, strips,
 * horizon band, warm accent floor), fresnel + thin-film edge, AO, contact
 * shadow and glossy floor reflection. Kicks merge, snares split off droplets,
 * the drop bursts the body into droplets that spring back while a ripple
 * wave runs across the surface.
 */
(function () {
  'use strict';
  const { clamp } = EpochViz.util;

  const EPOCH_LITE = [255, 240, 225];
  const MAXB = 14; // 8 body blobs + 6 droplets
  const NBODY = 8;

  const SCENE = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform vec4 uB[${MAXB}];
uniform int uN;
uniform float uK;
uniform vec4 uRip;      // amp, radius, width, wobble
uniform vec4 uBound;    // xyz centre, w radius
uniform vec3 uCam;
uniform vec3 uTgt;
uniform float uFov;
uniform vec3 uAcc;
uniform vec3 uSec;
uniform vec3 uLite;
uniform vec3 uCon;
uniform vec3 uBg;
uniform float uFloorY;
uniform float uFloorOn;
uniform int uSteps;
uniform int uRefl;      // 0 none, 1 inter-reflection, 2 + floor reflection
uniform int uFinish;    // 0 chrome, 1 tinted, 2 black chrome
uniform vec4 uLights;   // kick strip, snare strip, hat shimmer, floor glow
uniform float uEnvRot;
uniform float uFilm;
uniform vec3 uRim;
uniform float uBands[12], uVoice;
// lyrics (§285): two chrome text slots raymarched from distance-field textures (0 the line, 1 the hook sculpture)
uniform float uTOn;
uniform vec3 uTB[8];      // per slot: origin (bottom centre), right, up, normal
uniform vec4 uTP[2];      // per slot: width, height, half thickness, presence (0 sunk .. 1 risen)
uniform float uWR[16];    // line slot: how formed each word is (soft while waiting, crisp once sung)
uniform float uWG[16];    // line slot: sung flare
uniform float uTK, uTKick, uHF, uHForm;
uniform sampler2D uTx0, uTx1;
bool gText = true;        // bounces off the body skip the letters (thin chrome aliases in a 28-step march)

// Rounded extrusion of the letters' 2D distance field (texels, negative inside) into puffy chrome.
float slotD(vec3 p, int i, sampler2D tx, out float wid) {
  vec3 q = p - uTB[i * 4];
  vec4 P = uTP[i];
  vec3 l = vec3(dot(q, uTB[i * 4 + 1]), dot(q, uTB[i * 4 + 2]), dot(q, uTB[i * 4 + 3]));
  l.y += (1.0 - P.w) * P.y * 0.9;    // rises out of / melts down into the floor
  vec3 bq = abs(l - vec3(0.0, P.y * 0.5, 0.0)) - vec3(P.x * 0.5, P.y * 0.5, P.z);
  float box = length(max(bq, 0.0)) + min(max(bq.x, max(bq.y, bq.z)), 0.0);
  wid = -1.0;
  if (box > 0.04) return box;
  vec2 sd = texture(tx, vec2(l.x / P.x + 0.5, 1.0 - l.y / P.y)).rg;
  float s2 = sd.r * P.x / float(textureSize(tx, 0).x);
  float form = P.w;
  if (i == 0) {
    int k = int(clamp(sd.g + 0.5, 0.0, 15.0));
    form *= uWR[k];
    wid = float(k);
    s2 -= (uWG[k] * 0.45 + uTKick * 0.15 * uWR[k]) * P.z;   // a sung word swells on its flare and the kick
  } else form *= uHForm;
  float h = P.z * (0.5 + 0.5 * form);
  float rad = h * 0.8;
  s2 += (1.0 - form) * P.z * 0.35;   // molten letters are thinner and rounder
  vec2 w = vec2(s2 + rad, abs(l.z) - h + rad);
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - rad;
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

float map(vec3 p) {
  float d = 1e5;
  for (int i = 0; i < ${MAXB}; i++) {
    if (i >= uN) break;
    vec4 b = uB[i];
    if (b.w < 0.004) continue;
    d = smin(d, length(p - b.xyz) - b.w, uK);
  }
  if (uTOn > 0.5 && gText) {
    float wid;
    if (uTP[0].w > 0.0) d = smin(d, slotD(p, 0, uTx0, wid), uTK);
    if (uTP[1].w > 0.0) d = smin(d, slotD(p, 1, uTx1, wid), uTK * 2.0);
  }
  vec3 q = p - uBound.xyz;
  float r = length(q);
  // drop ripple: a travelling ring of displacement
  float w = r - uRip.y;
  d += uRip.x * sin(w * 22.0) * exp(-w * w * uRip.z);
  // fine surface shimmer (hats / build tension)
  d += uRip.w * sin(p.x * 11.0 + uTime * 5.0) * sin(p.y * 13.0 - uTime * 4.0) * sin(p.z * 12.0 + uTime * 3.0);
  return d;
}

vec3 calcNormal(vec3 p, float t) {
  float e = 0.0012 * (1.0 + t * 0.4);
  vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) +
                   k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
}

vec2 sphereHit(vec3 ro, vec3 rd, vec4 s) {
  vec3 oc = ro - s.xyz;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - s.w * s.w;
  float h = b * b - c;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

float gBest, gBestT;
float march(vec3 ro, vec3 rd, int steps, out float tHit) {
  vec2 bt = sphereHit(ro, rd, uBound);
  tHit = -1.0;
  gBest = 1e5; gBestT = 0.0;
  if (bt.y < 0.0) return 0.0;
  float t = max(bt.x, 0.0);
  for (int i = 0; i < 128; i++) {
    if (i >= steps || t > bt.y) break;
    float d = map(ro + rd * t);
    if (d < 0.0006 * (1.0 + t)) { tHit = t; return 1.0; }
    float rr = d / max(t, 0.01);
    if (rr < gBest) { gBest = rr; gBestT = t; }
    t += d * 0.8;
  }
  return 0.0;
}

vec3 rotY(vec3 d, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * d.x + s * d.z, d.y, -s * d.x + c * d.z);
}

// Procedural studio environment
vec3 env(vec3 d) {
  d = rotY(d, uEnvRot);
  vec3 c = uBg * 0.6 + vec3(0.012, 0.012, 0.016);
  c += vec3(0.045, 0.045, 0.05) * smoothstep(-0.1, 0.9, d.y);
  // overhead softbox
  if (d.y > 0.05) {
    vec2 q = d.xz / d.y;
    float bx = max(abs(q.x + 0.15) / 1.05, abs(q.y - 0.1) / 0.55);
    float box = smoothstep(1.0, 0.82, bx);
    float inner = smoothstep(0.9, 0.3, bx);
    c += vec3(1.0, 0.98, 0.95) * (box * 1.38 + inner * .85);
  }
  // vertical strip lights (key = cream, rim = secondary)
  float az = atan(d.x, -d.z);
  float vy = smoothstep(0.75, 0.55, abs(d.y - 0.12));
  float s1 = exp(-pow((az - 1.25) / 0.07, 2.0)) * vy;
  float s2 = exp(-pow((az + 1.95) / 0.09, 2.0)) * vy;
  float s3 = exp(-pow((az - 2.75) / 0.05, 2.0)) * vy;
  c += uLite * s1 * (1.6 + 2.8 * uLights.x);
  c += uSec * s2 * (1.3 + 2.6 * uLights.y);
  c += uCon * s3 * 0.9;
  // horizon band
  float hb = exp(-abs(d.y + 0.02) * 34.0);
  float shimmer = 0.75 + 0.25 * sin(az * 40.0 + uTime * 9.0) * uLights.z;
  c += mix(uLite, uAcc, 0.35) * hb * 0.9 * shimmer;
  // warm floor glow in the accent
  if (d.y < 0.0) {
    float f = smoothstep(0.0, -0.45, d.y);
    c += uAcc * (0.012 + 0.13 * f * f) * uLights.w;
  }
  return c;
}

vec3 shadeMetal(vec3 p, vec3 n, vec3 rd, float ao, bool cheap) {
  float ndv = clamp(dot(n, -rd), 0.0, 1.0);
  vec3 r = reflect(rd, n);
  float edge = 1.0 - ndv;
  vec3 col;
  if (cheap) {
    col = env(r);
  } else {
    // chromatic edge: split the reflection per channel near grazing angles
    float sp = 0.07 * edge * edge;
    col = vec3(env(normalize(r + n * sp)).r, env(r).g, env(normalize(r - n * sp)).b);
  }
  vec3 F0 = uFinish == 0 ? vec3(0.9, 0.9, 0.92)
          : uFinish == 1 ? mix(vec3(0.85), uAcc, 0.6)
          : vec3(0.22, 0.22, 0.24);
  vec3 F = F0 + (1.0 - F0) * pow(edge, 5.0);
  vec3 film = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + edge * 1.7 + uFilm));
  col *= F * mix(vec3(1.0), film * 1.3, 0.38 * edge * edge);
  // Reflected strip lights, evaluated on the reflected ray so they curve
  // around each satellite and continue across the neck of a merging blob.
  float arc = atan(r.x, r.z) * .15915494 + .5;
  float facet = fract(arc * 12.0);
  float note = uBands[int(clamp(arc * 12.0, 0.0, 11.0))];
  float strip = 1.0 - smoothstep(.32, .47, abs(facet - .5));
  float horizon = r.y + .32 + .13 * sin(arc * 12.566 + 1.3 * uFilm);
  float bevel = exp(-abs(horizon) * 32.0) + .28 * exp(-abs(horizon + .092) * 112.0);
  col += mix(uRim, uCon, .42 * uVoice) * (bevel * strip * (.32 + 2.4 * note)
    + edge * edge * (.32 + .94 * uVoice));
  return col * ao;
}

float calcAO(vec3 p, vec3 n) {
  float occ = 0.0, sca = 1.0;
  for (int i = 1; i <= 4; i++) {
    float h = 0.03 + 0.09 * float(i);
    occ += (h - map(p + n * h)) * sca;
    sca *= 0.7;
  }
  return clamp(1.0 - 1.6 * occ, 0.0, 1.0);
}

// analytic sphere occlusion of the floor (soft contact shadow)
float floorShadow(vec3 p) {
  float occ = 0.0;
  for (int i = 0; i < ${MAXB}; i++) {
    if (i >= uN) break;
    vec4 b = uB[i];
    vec3 dv = b.xyz - p;
    float dd = dot(dv, dv);
    float l = sqrt(dd);
    occ += max(dv.y / l, 0.0) * b.w * b.w / dd;
  }
  return clamp(1.0 - occ * 1.15, 0.0, 1.0);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 ww = normalize(uTgt - uCam);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + uv.y * vv + uFov * ww);
  vec3 ro = uCam;

  // background: dark backdrop with a faint accent halo behind the body
  vec3 back = uBg * 0.8 + vec3(0.004) + vec3(0.012) * smoothstep(-0.2, 0.5, rd.y);
  float halo = exp(-dot(uv - vec2(0.0, 0.08), uv - vec2(0.0, 0.08)) * 2.5);
  back += uAcc * halo * 0.05 * uLights.w;
  vec3 col = back;

  float tFloor = uFloorOn > 0.5 && rd.y < 0.0 ? (uFloorY - ro.y) / rd.y : 1e9;

  float tHit;
  float hit = march(ro, rd, uSteps, tHit);
  float pix = 1.5 / (uRes.y * uFov);
  float cov = 1.0;
  if (hit < 0.5 && gBest < pix && gBestT < tFloor) {
    // analytic edge coverage from the closest approach: smooth silhouettes at any size
    hit = 1.0; tHit = gBestT; cov = 1.0 - smoothstep(0.0, pix, gBest);
  }

  if (tFloor < 1e8) {
    vec3 p = ro + rd * tFloor;
    float sh = floorShadow(p);
    float fall = exp(-length(p.xz - uBound.xz) * 0.45);
    vec3 fc = uBg * 0.7 + vec3(0.006);
    // warm accent pool under the body
    fc += uAcc * 0.09 * uLights.w * fall * fall;
    // glossy reflection of the studio and of the body
    vec3 r = reflect(rd, vec3(0.0, 1.0, 0.0));
    float fres = 0.03 + 0.4 * pow(1.0 - clamp(-rd.y, 0.0, 1.0), 5.0);
    vec3 rc = env(r) * 0.2;
    if (uRefl > 1) {
      float t2;
      if (march(p + vec3(0.0, 0.002, 0.0), r, 28, t2) > 0.5) {
        vec3 p2 = p + r * t2;
        vec3 n2 = calcNormal(p2, t2);
        rc = shadeMetal(p2, n2, r, 1.0, true) * 0.5;
        fres = max(fres, 0.3);
      }
    }
    fc += rc * fres;
    fc *= mix(0.08, 1.0, sh);
    float fog = exp(-max(tFloor - 2.5, 0.0) * 0.38);
    col = mix(back, fc, fog);
  }

  if (hit > 0.5 && tHit < tFloor) {
    vec3 p = ro + rd * tHit;
    vec3 n = calcNormal(p, tHit);
    float ao = calcAO(p, n);
    vec3 mc = shadeMetal(p, n, rd, ao, false);
    if (uRefl > 0 && cov > 0.99) {
      // one inter-reflection bounce: chrome seeing chrome
      vec3 r = reflect(rd, n);
      float t2;
      gText = false;
      float hit2 = march(p + n * 0.02, r, 28, t2);
      gText = true;
      if (hit2 > 0.5) {
        vec3 p2 = p + n * 0.02 + r * t2;
        vec3 n2 = calcNormal(p2, t2);
        vec3 c2 = shadeMetal(p2, n2, r, 1.0, true);
        float ndv = clamp(dot(n, -rd), 0.0, 1.0);
        mc = mix(mc, c2 * 0.85, 0.82 - 0.2 * ndv);
      }
    }
    if (uTOn > 0.5) {
      // waiting words are darker molten chrome; a sung word is lit from within, the struck hook flares
      float wid, edge = 1.0 - clamp(dot(n, -rd), 0.0, 1.0);
      float t0 = uTP[0].w > 0.0 ? slotD(p, 0, uTx0, wid) : 1e5;
      if (t0 < 0.01 && wid >= 0.0) {
        int k = int(wid);
        mc = max(mc * (.78 + .22 * smoothstep(.7,1.,uWR[k])), uLite * (.33 + .15 * edge));
        mc += mix(uAcc, uLite, 0.45) * uWG[k] * (0.7 + 2.4 * edge);
      }
      float wid1;
      if (uTP[1].w > 0.0 && slotD(p, 1, uTx1, wid1) < 0.01) mc += mix(uAcc, uLite, 0.45) * uHF * (0.6 + 2.6 * edge);
    }
    if (uFloorOn > 0.5) {
      vec3 r = reflect(rd, n);
      if (r.y < 0.0) {
        // the reflected floor carries the contact shadow
        vec3 pf = p + r * ((uFloorY - p.y) / r.y);
        mc *= mix(0.3, 1.0, floorShadow(pf));
      }
    }
    col = mix(col, mc, cov);
  }
  o = vec4(col, 1.0);
}`;

  const BRIGHT = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform sampler2D uTex;
uniform vec2 uTexel;
void main() {
  vec3 c = vec3(0.0);
  c += texture(uTex, v_uv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture(uTex, v_uv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture(uTex, v_uv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture(uTex, v_uv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  o = vec4(c * smoothstep(1.1, 3.0, l), 1.0);
}`;

  const BLUR = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform sampler2D uTex;
uniform vec2 uDir;
void main() {
  vec3 c = texture(uTex, v_uv).rgb * 0.2270;
  c += texture(uTex, v_uv + uDir * 1.3846).rgb * 0.3162;
  c += texture(uTex, v_uv - uDir * 1.3846).rgb * 0.3162;
  c += texture(uTex, v_uv + uDir * 3.2308).rgb * 0.0703;
  c += texture(uTex, v_uv - uDir * 3.2308).rgb * 0.0703;
  o = vec4(c, 1.0);
}`;

  const COMPOSITE = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomAmt;
uniform float uExpo;
uniform float uVig;
uniform vec2 uRes;
uniform float uTime;
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec3 c = texture(uScene, v_uv).rgb;
  c += texture(uBloom, v_uv).rgb * uBloomAmt;
  c = aces(c * uExpo);
  vec2 q = v_uv - 0.5;
  c *= 1.0 - uVig * dot(q, q) * 1.6;
  float g = fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453);
  c += (g - 0.5) / 255.0;
  o = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
}`;

  function linRgb(rgb, out) {
    out[0] = Math.pow(rgb[0] / 255, 2.2);
    out[1] = Math.pow(rgb[1] / 255, 2.2);
    out[2] = Math.pow(rgb[2] / 255, 2.2);
    return out;
  }

  function makeProgram(G, src) {
    const gl = G.gl;
    const p = G.createFullscreenProgram(src);
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      const name = info.name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  const BUDGET = { full: 1.6e6, home: 0.8e6, mini: 0.45e6, tile: 0.2e6 };
  const STEPS = { full: 72, home: 60, mini: 52, tile: 40 };

  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  }

  // Exact analytical critically damped spring with capped peak velocity (zero allocations)
  function springScalar(pos, vel, idx, tgt, omega, dt, maxV) {
    const x0 = pos[idx];
    const v0 = vel[idx];
    const dx = x0 - tgt;
    const e = Math.exp(-omega * dt);
    const c = v0 + omega * dx;
    let nv = (v0 - omega * c * dt) * e;
    if (nv > maxV) nv = maxV;
    else if (nv < -maxV) nv = -maxV;
    let nx = tgt + (dx + c * dt) * e;
    const step = nx - x0;
    const maxStep = maxV * dt;
    if (step > maxStep) nx = x0 + maxStep;
    else if (step < -maxStep) nx = x0 - maxStep;
    pos[idx] = nx;
    vel[idx] = nv;
  }

  // 3D critically damped spring with Euclidean speed & per-frame step cap
  function springVec3(pos, vel, base, tx, ty, tz, omega, dt, maxV) {
    const e = Math.exp(-omega * dt);
    const x0 = pos[base], y0 = pos[base + 1], z0 = pos[base + 2];
    const vx0 = vel[base], vy0 = vel[base + 1], vz0 = vel[base + 2];
    const dx = x0 - tx, dy = y0 - ty, dz = z0 - tz;
    const cx = vx0 + omega * dx, cy = vy0 + omega * dy, cz = vz0 + omega * dz;
    let nvx = (vx0 - omega * cx * dt) * e;
    let nvy = (vy0 - omega * cy * dt) * e;
    let nvz = (vz0 - omega * cz * dt) * e;
    const vMag = Math.hypot(nvx, nvy, nvz);
    if (vMag > maxV) {
      const s = maxV / vMag;
      nvx *= s; nvy *= s; nvz *= s;
    }
    let sx = (tx + (dx + cx * dt) * e) - x0;
    let sy = (ty + (dy + cy * dt) * e) - y0;
    let sz = (tz + (dz + cz * dt) * e) - z0;
    const sMag = Math.hypot(sx, sy, sz);
    const maxStep = maxV * dt;
    if (sMag > maxStep) {
      const s = maxStep / sMag;
      sx *= s; sy *= s; sz *= s;
    }
    pos[base] = x0 + sx; pos[base + 1] = y0 + sy; pos[base + 2] = z0 + sz;
    vel[base] = nvx; vel[base + 1] = nvy; vel[base + 2] = nvz;
  }

  const LYFONT = '-apple-system, "SF Pro Display", system-ui, "Segoe UI", Roboto, sans-serif';
  const BIG = 1e20;

  // Felzenszwalb squared distance transform of one row/column (in place through f -> d)
  function edt1d(f, n, d, v, z) {
    let k = 0;
    v[0] = 0; z[0] = -BIG; z[1] = BIG;
    for (let q = 1; q < n; q++) {
      let r = v[k];
      let s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * q - 2 * r);
      while (s <= z[k]) {
        k--; r = v[k];
        s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * q - 2 * r);
      }
      k++; v[k] = q; z[k] = s; z[k + 1] = BIG;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const dq = q - v[k];
      d[q] = dq * dq + f[v[k]];
    }
  }
  function edt2d(grid, w, h, B) {
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) B.f[y] = grid[y * w + x];
      edt1d(B.f, h, B.d, B.v, B.z);
      for (let y = 0; y < h; y++) grid[y * w + x] = B.d[y];
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) B.f[x] = grid[y * w + x];
      edt1d(B.f, w, B.d, B.v, B.z);
      for (let x = 0; x < w; x++) grid[y * w + x] = B.d[x];
    }
  }

  EpochViz.register({
    id: 'liquid-metal',
    name: 'Liquid metal',
    description: 'Raymarched chrome that merges on kicks, splits on snares and bursts into droplets on the drop.',
    kind: 'gl',
    accent: '230,226,220',
    settings: [
      { key: 'finish', label: 'Finish', type: 'select', options: ['chrome', 'tinted', 'black chrome'], default: 'chrome' },
      { key: 'blobs', label: 'Blobs', type: 'range', min: 3, max: 8, step: 1, default: 6 },
      { key: 'floor', label: 'Floor', type: 'toggle', default: true },
      { key: 'bloom', label: 'Bloom', type: 'toggle', default: true },
    ],
    create(ctx) {
      const G = ctx.gl;
      const gl = G.gl;
      const scene = makeProgram(G, SCENE);
      const bright = makeProgram(G, BRIGHT);
      const blur = makeProgram(G, BLUR);
      const comp = makeProgram(G, COMPOSITE);

      let W = 0, H = 0, rw = 0, rh = 0, lastQ = '', lyricBudget = false;
      // adaptive resolution: watch the real frame interval and trade pixels for 60 fps
      let resMul = 1, perfT = 0, perfN = 0, perfSum = 0;
      const rt = G.createTarget(4, 4, { type: 'half' });
      const bA = G.createTarget(4, 4, { type: 'half' });
      const bB = G.createTarget(4, 4, { type: 'half' });

      function sizeTargets() {
        const q = ctx.quality;
        const budget = (BUDGET[q] || BUDGET.full) * resMul * resMul * (lyricBudget ? .77 : 1);
        const sc = Math.min(1, Math.sqrt(budget / Math.max(1, W * H)));
        rw = Math.max(2, Math.round(W * sc));
        rh = Math.max(2, Math.round(H * sc));
        rt.resize(rw, rh);
        bA.resize(Math.max(2, rw >> 2), Math.max(2, rh >> 2));
        bB.resize(Math.max(2, rw >> 2), Math.max(2, rh >> 2));
        lastQ = q;
      }

      // ---- blob & spring state (all pre-allocated, zero per-frame allocations) ----
      const B = new Float32Array(MAXB * 4);
      const BL = new Float32Array(MAXB * 4);
      const bp = new Float32Array(NBODY * 3);
      const bv = new Float32Array(NBODY * 3);
      const br = new Float32Array(NBODY);
      const brv = new Float32Array(NBODY);

      // droplets: 0=inactive, 1=eased fling-and-return arc, 2=build orbit
      const NDROP = 6;
      const dp = new Float32Array(NDROP * 3);
      const dv = new Float32Array(NDROP * 3);
      const dr = new Float32Array(NDROP);
      const drv = new Float32Array(NDROP);
      const dState = new Uint8Array(NDROP);
      const dFromOrb = new Uint8Array(NDROP);
      const dAge = new Float32Array(NDROP);
      const dDur = new Float32Array(NDROP);
      const dAng = new Float32Array(NDROP);
      const dSwirl = new Float32Array(NDROP);
      const dStartR = new Float32Array(NDROP);
      const dReach = new Float32Array(NDROP);
      const dLift = new Float32Array(NDROP);
      const dMaxR = new Float32Array(NDROP);

      // scalar impulse springs: 0=squeeze, 1=split, 2=burst, 3=breathe, 4=rotImp, 5=kSm
      const spX = new Float32Array(6);
      const spV = new Float32Array(6);
      // low-passed audio bands: sub, bass, lowMid, mid, highMid, high, air
      const lpBand = new Float32Array(7);
      const BODY_BAND_IDX = [0, 1, 2, 3, 4, 5, 6, 1];
      let lpLevel = 0, lpAvg = 0;

      // eased camera state
      const camPos = new Float32Array(3);
      const camVel = new Float32Array(3);
      const camTgt = new Float32Array(3);
      const camTgtVel = new Float32Array(3);
      let camYaw = 0;

      let orbA = 0, snareSeq = 0;
      const ORB = [];
      for (let i = 0; i < NBODY; i++) {
        ORB.push({
          r: 0.45 + 0.55 * ctx.rand(),
          sx: 0.5 + 0.6 * ctx.rand(),
          sy: 0.35 + 0.5 * ctx.rand(),
          sz: 0.45 + 0.6 * ctx.rand(),
          ph: ctx.rand() * 6.283,
          base: 0.34 + 0.16 * ctx.rand(),
        });
      }
      const bound = new Float32Array(4);
      const acc = new Float32Array(3), sec = new Float32Array(3), lite = new Float32Array(3);
      const con = new Float32Array(3), bgc = new Float32Array(3), rim = new Float32Array(3);

      // section & lighting envelopes
      let secName = '', secAge = 0;
      let wBuild = 0, wDrop = 0, wBreak = 0, tension = 0;
      let ripR = 0, ripA = 0, ripTgt = 0;
      let hatE = 0, kickL = 0, kickTgt = 0, snareL = 0, snareTgt = 0;
      let spin = 0, envRot = 0, tm = 0;
      let first = true;

      // ---- lyrics: chrome letters from distance fields, rasterised only when a line or hook word changes ----
      const track = globalThis.EpochVizLyricC?.createTrack(ctx);
      const EDT = { f: new Float64Array(641), d: new Float64Array(641), v: new Int32Array(641), z: new Float64Array(642) };
      const gOut = new Float64Array(640 * 200), gIn = new Float64Array(640 * 200);
      const col = new Int8Array(640);
      function makeSlot(w, h) {
        const tex = G.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, w, h, 0, gl.RG, gl.FLOAT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        const cv = ctx.createCanvas(w, h);
        // tw/th: inked extent in texels, fpx: font size, font: share of screen height a font pixel may take
        return { w, h, cv, x: cv.getContext('2d', { willReadFrequently: true }), tex, data: new Float32Array(w * h * 2),
          tw: 1, th: 1, fpx: 1, font: 0.1, pres: 0, target: 0, pending: null, hold: -1 };
      }
      const LS = makeSlot(640, 200), HS = makeSlot(512, 160);
      const TB = new Float32Array(24), TP = new Float32Array(8);
      const wr = new Float32Array(16), wg = new Float32Array(16);
      let lyP = 0, hookT = -1, hookWord = '', hookStruck = false, hookForm = 0, burstNow = false, hookFlare = 0;

      // Draws rows of words (bottom-aligned), then turns the coverage into a signed distance field in texels (sub-texel
      // edges from the anti-aliased coverage) with each texel's nearest word index alongside.
      function raster(S, rows, font) {
        const { w, h, x, data } = S;
        x.clearRect(0, 0, w, h);
        x.fillStyle = '#fff';
        x.textBaseline = 'alphabetic';
        x.textAlign = 'left';
        x.font = font;
        for (const row of rows) for (const word of row.words) x.fillText(word.text, word.x0, row.y);
        const img = x.getImageData(0, 0, w, h).data;
        const n = w * h;
        for (let i = 0; i < n; i++) {
          const a = img[i * 4 + 3] / 255;
          if (a > 0.996) { gOut[i] = 0; gIn[i] = BIG; }
          else if (a < 0.004) { gOut[i] = BIG; gIn[i] = 0; }
          else { const e = 0.5 - a; gOut[i] = e > 0 ? e * e : 0; gIn[i] = e < 0 ? e * e : 0; }
        }
        edt2d(gOut, w, h, EDT);
        edt2d(gIn, w, h, EDT);
        let r = 0, colRow = -1;
        const lift = S.fpx * 0.35;
        for (let y = 0; y < h; y++) {
          // nearest row by its letters' middle, then the nearest word along the row
          while (r < rows.length - 1 && Math.abs(rows[r + 1].y - lift - y) < Math.abs(rows[r].y - lift - y)) r++;
          if (colRow !== r) {
            colRow = r;
            const ws = rows[r].words;
            let j = 0;
            for (let xx = 0; xx < w; xx++) {
              while (j < ws.length - 1 && xx > (ws[j].x1 + ws[j + 1].x0) / 2) j++;
              col[xx] = ws[j].k;
            }
          }
          for (let xx = 0; xx < w; xx++) {
            const i = y * w + xx;
            data[i * 2] = clamp(Math.sqrt(gOut[i]) - Math.sqrt(gIn[i]), -24, 24);
            data[i * 2 + 1] = col[xx];
          }
        }
        gl.bindTexture(gl.TEXTURE_2D, S.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, w, h, 0, gl.RG, gl.FLOAT, data);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }

      // Fits the line into up to three centred rows of heavy letters.
      function rasterLine(words, chorus, single) {
        const S = LS, x = S.x;
        const texts = words.map(word => word.text);
        for (let fpx = single ? 112 : 88; fpx >= 20; fpx -= 2) {
          const font = `800 ${fpx}px ${LYFONT}`;
          x.font = font;
          const gap = fpx * 0.3, maxW = S.w - 40, maxRows = Math.min(3, Math.floor((S.h - 24) / (fpx * 1.02)));
          const ws = texts.map(text => x.measureText(text).width);
          if (Math.max(...ws) > maxW) continue;
          const total = ws.reduce((a, b) => a + b, 0) + gap * (ws.length - 1);
          const nRows = Math.ceil(total / maxW);
          if (nRows > maxRows) continue;
          const target = total / nRows;
          const rows = [{ words: [], w: 0 }];
          ws.forEach((wd, k) => {
            let row = rows.at(-1);
            const add = (row.words.length ? gap : 0) + wd;
            if (row.words.length && (row.w + add > maxW || (rows.length < nRows && row.w + add / 2 > target))) rows.push(row = { words: [], w: 0 });
            row.words.push({ text: texts[k], k: Math.min(k, 15), wd });
            row.w += (row.words.length > 1 ? gap : 0) + wd;
          });
          if (rows.length > maxRows || rows.some(row => row.w > maxW)) continue;
          rows.forEach((row, i) => {
            row.y = S.h - 12 - fpx * 0.22 - (rows.length - 1 - i) * fpx * 1.0;
            let cx = (S.w - row.w) / 2;
            for (const word of row.words) { word.x0 = cx; word.x1 = cx + word.wd; cx += word.wd + gap; }
          });
          S.fpx = fpx;
          S.tw = Math.max(...rows.map(row => row.w)) + fpx * 0.3;
          S.th = rows.length * fpx + 12;
          S.font = single ? 0.15 : chorus ? 0.12 : 0.1;
          raster(S, rows, font);
          return;
        }
      }
      function rasterHook(word) {
        const S = HS, x = S.x;
        let fpx = 120;
        x.font = `900 ${fpx}px ${LYFONT}`;
        fpx = Math.floor(fpx * Math.min(1, (S.w - 48) / Math.max(1, x.measureText(word).width)));
        const font = `900 ${fpx}px ${LYFONT}`;
        x.font = font;
        const wd = x.measureText(word).width;
        S.fpx = fpx; S.tw = wd + fpx * 0.3; S.th = fpx + 12; S.font = 0.24;
        raster(S, [{ y: S.h - 14 - fpx * 0.22, words: [{ text: word, k: 0, wd, x0: (S.w - wd) / 2, x1: (S.w + wd) / 2 }] }], font);
      }
      function showLine(words, chorus, single) {
        LS.pending = null;
        rasterLine(words, chorus, single);
        LS.target = 1;
        LS.hold = -1;
        wr.fill(0.62); wg.fill(0);
      }
      function lyrics(audio, t, dt, K) {
        burstNow = false;
        if (!track) return;
        const st = track.step(audio, t);
        if (!st.on || ctx.lyricsChanged) {
          LS.pending = null;
          LS.target = LS.pres = HS.target = HS.pres = lyP = hookFlare = 0;
          hookStruck = false;
          if (!st.on) return;
        }
        if (st.changed) {
          LS.target = 0;
          LS.pres = Math.max(0, LS.pres - st.lead / 0.115);
          LS.pending = st.line ? { words: st.line.words, chorus: !!st.line.chorus, single: false } : null;
          if (st.hook >= 0 && HS.pres <= 0) {
            // a chorus line that sings the hook: the body starts gathering into the word before it is struck
            hookWord = track.bare(st.line.words[st.hook].text);
            rasterHook(hookWord);
            HS.target = 1; hookStruck = false; hookForm = 0; hookT = -1;
          } else if (!hookStruck) HS.target = 0;
          if (!st.on) HS.target = 0;
        }
        if (st.word) { LS.target = 0; LS.pending = { words: [{ text: st.word, content: true }], chorus: false, single: true }; }
        // the old line melts away first, then the next rises
        if (LS.pending && LS.pres <= 0.02) {
          const pend = LS.pending;
          showLine(pend.words, pend.chorus, pend.single);
          if (!pend.single) LS.pres = Math.min(1, Math.max(0, st.lead - 0.115) / 0.175);
          if (pend.single) { wr.fill(1); wg[0] = 0.9 * K; LS.hold = t + 2.3; }
        }
        if (LS.hold > 0 && t > LS.hold) { LS.target = 0; LS.hold = -1; }
        if (st.seeked || (st.changed && st.lead >= 0.35)) {
          track.restoreWords(wr, wg, 0.62);
          hookFlare = 0;
          if (!Number.isFinite(st.litAt[st.hook])) {
            hookStruck = false; hookForm = 0; hookT = -1;
            HS.target = st.hook >= 0 ? 1 : 0;
          }
        }
        const flare = clamp((0.8 + 0.4 * kickL) * K, 0, 1.2);
        for (const k of st.fired) if (k < 16) wg[k] = flare;
        if (st.line) for (let k = 0; k < 16; k++) if (Number.isFinite(st.litAt[k])) wr[k] += (1 - wr[k]) * Math.min(1, dt * 14);
        for (let k = 0; k < 16; k++) wg[k] *= Math.exp(-dt * 3.2);
        // struck the instant it is sung; bursts back into droplets on a later kick
        if (st.hookFired && HS.target > 0) { hookStruck = true; hookT = t; hookFlare = clamp(K, 0, 1.2); spV[0] = Math.min(8.5, spV[0] + 6 * K); }
        hookForm = hookStruck ? Math.min(1, hookForm + dt / 0.05) : Math.min(0.22, hookForm + dt * 0.3);
        if (hookStruck && HS.target > 0 && ((t - hookT > 1.5 && audio.kick.hit) || t - hookT > 3.2)) {
          HS.target = 0; hookStruck = false; burstNow = ctx.mode !== 'home';
        }
        hookFlare *= Math.exp(-dt * 3);
        LS.pres = LS.target > LS.pres ? Math.min(1, LS.pres + dt / 0.175) : Math.max(0, LS.pres - dt / 0.115);
        HS.pres = HS.target > HS.pres ? Math.min(1, HS.pres + dt / (hookStruck ? 0.06 : 0.7)) : Math.max(0, HS.pres - dt / 0.16);
        const want = LS.pres > 0 || LS.pending || HS.pres > 0 ? 1 : 0;
        lyP += (want - lyP) * Math.min(1, dt * 2.5);
      }

      // Camera basis as the shader builds it, so text can be anchored at fixed screen positions.
      const cw = new Float32Array(3), cu = new Float32Array(3), cvv = new Float32Array(3), aim = new Float32Array(3);
      function cameraBasis() {
        let x = camTgt[0] - camPos[0], y = camTgt[1] - camPos[1], z = camTgt[2] - camPos[2];
        let l = Math.hypot(x, y, z) || 1;
        cw[0] = x / l; cw[1] = y / l; cw[2] = z / l;
        // cross(ww, up)
        x = -cw[2]; z = cw[0]; l = Math.hypot(x, z) || 1;
        cu[0] = x / l; cu[1] = 0; cu[2] = z / l;
        cvv[0] = cu[1] * cw[2] - cu[2] * cw[1];
        cvv[1] = cu[2] * cw[0] - cu[0] * cw[2];
        cvv[2] = cu[0] * cw[1] - cu[1] * cw[0];
      }
      // unit view ray through screen point (0, sy) (screen units of height)
      function ray(sy, fov) {
        const x = sy * cvv[0] + fov * cw[0], y = sy * cvv[1] + fov * cw[1], z = sy * cvv[2] + fov * cw[2];
        const l = Math.hypot(x, y, z);
        aim[0] = x / l; aim[1] = y / l; aim[2] = z / l;
      }
      // Places a slot facing the camera at depth z0, leaning back so its faces mirror the overhead softbox, sized to
      // the screen: at most `fit` of the visible width, a font pixel at most S.font of the visible height.
      function placeSlot(o, ox, oy, oz, fov, asp, fit, S) {
        const dx = camPos[0] - ox, dz = camPos[2] - oz;
        const hl = Math.hypot(dx, dz) || 1, nx = dx / hl, nz = dz / hl;
        const el = Math.atan2(camPos[1] - oy, hl) + 0.38;
        const ce = Math.cos(el), se = Math.sin(el);
        TB[o] = ox; TB[o + 1] = oy; TB[o + 2] = oz;
        TB[o + 3] = nz; TB[o + 4] = 0; TB[o + 5] = -nx;
        TB[o + 6] = -nx * se; TB[o + 7] = ce; TB[o + 8] = -nz * se;
        TB[o + 9] = nx * ce; TB[o + 10] = se; TB[o + 11] = nz * ce;
        const z0 = (ox - camPos[0]) * cw[0] + (oy - camPos[1]) * cw[1] + (oz - camPos[2]) * cw[2];
        const s = Math.min(fit * asp * z0 / fov / S.tw, S.font * z0 / fov / S.fpx);
        const p = (o / 12) * 4;
        TP[p] = S.w * s; TP[p + 1] = S.h * s; TP[p + 2] = S.fpx * s * 0.075; TP[p + 3] = S.pres;
        return s;
      }
      // bounding sphere of a slot's box: centre in sc, returns radius
      const sc = new Float32Array(3);
      function slotSphere(o) {
        const p = (o / 12) * 4, up = TP[p + 1] * (0.5 - 0.9 * (1 - TP[p + 3]));
        sc[0] = TB[o] + TB[o + 6] * up; sc[1] = TB[o + 1] + TB[o + 7] * up; sc[2] = TB[o + 2] + TB[o + 8] * up;
        return Math.hypot(TP[p] * 0.5, TP[p + 1] * 0.5, TP[p + 2]) + 0.05;
      }
      // grows the march's bounding sphere (bound) to enclose another sphere
      function enclose(x, y, z, r) {
        const dx = x - bound[0], dy = y - bound[1], dz = z - bound[2], d = Math.hypot(dx, dy, dz);
        if (d + r <= bound[3]) return;
        if (d + bound[3] <= r) { bound[0] = x; bound[1] = y; bound[2] = z; bound[3] = r; return; }
        const R = (d + bound[3] + r) / 2, k = (R - bound[3]) / d;
        bound[0] += dx * k; bound[1] += dy * k; bound[2] += dz * k; bound[3] = R;
      }

      function launchDroplet(i, cx, cy, cz, ang, swirl, reach, lift, maxR, dur, fromOrbit) {
        dState[i] = 1;
        dFromOrb[i] = fromOrbit ? 1 : 0;
        dAge[i] = 0;
        dDur[i] = dur;
        dAng[i] = ang;
        dSwirl[i] = swirl;
        dReach[i] = reach;
        dLift[i] = lift;
        dMaxR[i] = maxR;
        if (fromOrbit) {
          dStartR[i] = Math.hypot(dp[i * 3] - cx, dp[i * 3 + 2] - cz);
        } else {
          dStartR[i] = 0.28;
          dp[i * 3] = cx + Math.cos(ang) * 0.28;
          dp[i * 3 + 1] = cy + 0.05;
          dp[i * 3 + 2] = cz + Math.sin(ang) * 0.28;
          dv[i * 3] = 0; dv[i * 3 + 1] = 0; dv[i * 3 + 2] = 0;
          dr[i] = 0;
          drv[i] = 0;
        }
      }

      return {
        resize(w, h) {
          W = w; H = h;
          sizeTargets();
        },

        frame(audio, t, dt) {
          const visibleLyrics = !!(ctx.lyrics?.enabled && (ctx.mode === 'full' || ctx.mode === 'alone'));
          if (ctx.quality !== lastQ || lyricBudget !== visibleLyrics) {
            lyricBudget = visibleLyrics;
            sizeTargets();
          }
          perfT += dt; perfSum += dt; perfN++;
          if (perfT > 2) {
            const avg = perfSum / perfN;
            const lowRate = ctx.quality === 'tile' || ctx.quality === 'home';
            const slow = lowRate ? 1 / 24 : 1 / 45, fast = lowRate ? 1 / 29 : 1 / 57;
            const next = avg > slow ? Math.max(0.55, resMul * 0.88) : avg < fast ? Math.min(1, resMul * 1.06) : resMul;
            if (Math.abs(next - resMul) > 0.01) { resMul = next; sizeTargets(); }
            perfT = 0; perfSum = 0; perfN = 0;
          }
          const S = ctx.settings;
          const K = ctx.intensity;
          const mode = ctx.mode;
          const q = ctx.quality;
          const home = mode === 'home';
          const calmK = home ? 0.45 : 1;
          const pal = ctx.palette;

          // --- snappy audio bands (attack ~18ms, release ~130ms so chrome reacts right on the beat) ---
          const aAtk = 1 - Math.exp(-dt / 0.018);
          const aRel = 1 - Math.exp(-dt / 0.13);
          if (first) {
            lpBand[0] = audio.sub; lpBand[1] = audio.bass; lpBand[2] = audio.lowMid;
            lpBand[3] = audio.mid; lpBand[4] = audio.highMid; lpBand[5] = audio.high; lpBand[6] = audio.air;
            lpLevel = audio.level;
            lpAvg = audio.avgLevel;
          } else {
            let v;
            v = audio.sub;     lpBand[0] += (v - lpBand[0]) * (v > lpBand[0] ? aAtk : aRel);
            v = audio.bass;    lpBand[1] += (v - lpBand[1]) * (v > lpBand[1] ? aAtk : aRel);
            v = audio.lowMid;  lpBand[2] += (v - lpBand[2]) * (v > lpBand[2] ? aAtk : aRel);
            v = audio.mid;     lpBand[3] += (v - lpBand[3]) * (v > lpBand[3] ? aAtk : aRel);
            v = audio.highMid; lpBand[4] += (v - lpBand[4]) * (v > lpBand[4] ? aAtk : aRel);
            v = audio.high;    lpBand[5] += (v - lpBand[5]) * (v > lpBand[5] ? aAtk : aRel);
            v = audio.air;     lpBand[6] += (v - lpBand[6]) * (v > lpBand[6] ? aAtk : aRel);
            v = audio.level;   lpLevel += (v - lpLevel) * (v > lpLevel ? aAtk : aRel);
            lpAvg += (audio.avgLevel - lpAvg) * (1 - Math.exp(-dt / 0.4));
          }

          // --- section envelopes ---
          if (audio.section !== secName) { secName = audio.section; secAge = 0; }
          secAge += dt;
          const s = secName;
          const ease = first ? 1 : (1 - Math.exp(-dt * 2.2));
          wBuild += ((s === 'build' ? 1 : 0) - wBuild) * ease;
          wDrop += ((s === 'drop' ? 1 : 0) - wDrop) * ease;
          wBreak += ((s === 'break' ? 1 : 0) - wBreak) * (first ? 1 : (1 - Math.exp(-dt * 1.2)));
          const tgtT = s === 'build' ? clamp(Math.max(secAge / 14, (lpBand[6] + lpBand[4]) * 0.8 - 0.25)) : 0;
          tension += (tgtT - tension) * (first ? 1 : (1 - Math.exp(-dt * (s === 'build' ? 1.5 : 3))));

          lyrics(audio, t, dt, K);

          // --- spring impulses for kick squeeze, snare split, beat rotation nudge, drop burst ---
          if (burstNow) spV[2] = Math.min(4.2, spV[2] + 2.6 * calmK);
          if (audio.drop) {
            spV[2] = Math.min(4.2, spV[2] + 4.0 * calmK);
            ripR = 0;
            ripTgt = 1;
          }
          if (audio.kick.hit) {
            const ks = audio.kick.strength;
            spV[0] = Math.min(8.5, spV[0] + (5.2 + 4.0 * ks) * calmK);
            spV[3] = Math.min(4.2, spV[3] + (2.2 + 2.4 * ks) * calmK);
            kickTgt = Math.max(kickTgt, 0.85 + 0.45 * ks);
          }
          if (audio.beat || audio.kick.hit) {
            const nudg = (1.8 + 1.5 * wBuild + 2.4 * wDrop) * calmK;
            spV[4] = Math.min(4.6, spV[4] + nudg);
          }
          if (audio.snare.hit) {
            const ss = audio.snare.strength;
            spV[1] = Math.min(7.5, spV[1] + (4.6 + 3.4 * ss) * calmK);
            snareTgt = Math.max(snareTgt, 0.85 + 0.45 * ss);
          }
          if (audio.hat.hit) hatE = Math.max(hatE, 0.55 + 0.65 * audio.hat.strength);

          // Step critically damped impulse springs (tight & punchy)
          springScalar(spX, spV, 0, 0, 13.5, dt, 8.5);  // squeeze
          springScalar(spX, spV, 1, 0, 12.0, dt, 7.5);  // split
          springScalar(spX, spV, 2, 0, 3.6, dt, 4.8);   // drop burst
          springScalar(spX, spV, 3, 0, 14.0, dt, 4.2);  // kick breathe
          springScalar(spX, spV, 4, 0, 10.5, dt, 4.6);  // rotation beat nudge

          const merge = clamp(spX[0], 0, 0.68);
          const split = clamp(spX[1], 0, 0.68);
          const burst = clamp(spX[2], 0, 0.8);
          const breathe = 1 + 0.16 * clamp(spX[3], 0, 0.48) * K * (1 - 0.5 * wBreak);

          // Snappy studio lighting & ripple envelopes (direct attack on hit!)
          kickTgt *= Math.exp(-dt * 8.0);
          snareTgt *= Math.exp(-dt * 9.0);
          ripTgt *= Math.exp(-dt * 0.75);
          kickL += (kickTgt - kickL) * (kickTgt > kickL ? 1 : 1 - Math.exp(-dt * 24));
          snareL += (snareTgt - snareL) * (snareTgt > snareL ? 1 : 1 - Math.exp(-dt * 24));
          ripA += (ripTgt - ripA) * (1 - Math.exp(-dt * 14));
          hatE *= Math.exp(-dt * 11.0);
          ripR += dt * 1.6;

          // --- continuous rotation with eased beat impulses ---
          const baseOmega = (0.10 + 0.42 * lpLevel * K + 0.28 * tension + 0.32 * wDrop - 0.06 * wBreak) * calmK;
          spin += dt * (baseOmega + clamp(spX[4], 0, 0.85));
          tm += dt * (0.22 + 0.85 * lpLevel * K + 0.55 * tension) * calmK;

          // --- body blobs (critically damped springs on position and radius) ---
          const n = Math.round(clamp(S.blobs == null ? 6 : S.blobs, 3, 8));
          let spread = 1.0 + 0.24 * lpBand[2] * K;
          spread *= 1 - 0.55 * merge * K * (1 - 0.5 * wBreak);
          spread *= 1 + 0.52 * split * K;
          spread *= 1 - 0.26 * tension;
          spread *= 1 + 1.05 * burst + 0.16 * wDrop + 0.32 * wBreak;

          let cx = 0, cy = 0, cz = 0;
          for (let i = 0; i < NBODY; i++) {
            const o = ORB[i];
            let rTgt = 0;
            if (i < n) {
              const band = lpBand[BODY_BAND_IDX[i]];
              rTgt = o.base * (0.72 + 0.55 * band * K) * breathe * (1 - 0.14 * burst);
              if (mode === 'mini') rTgt *= 1.1;
              rTgt *= 1 - (hookStruck ? 0.8 : 0.45) * HS.pres;
            }
            const a = o.ph + tm * o.sx + spin;
            const tx = Math.cos(a) * o.r * spread;
            const ty = Math.sin(o.ph * 1.7 + tm * o.sy) * 0.38 * spread * (1 + 0.55 * wBreak) + 0.05;
            const tz = Math.sin(a * 0.9 + o.ph) * o.r * spread * 0.8;

            if (first) {
              bp[i * 3] = tx; bp[i * 3 + 1] = ty; bp[i * 3 + 2] = tz;
              bv[i * 3] = 0; bv[i * 3 + 1] = 0; bv[i * 3 + 2] = 0;
              br[i] = rTgt; brv[i] = 0;
            } else {
              springVec3(bp, bv, i * 3, tx, ty, tz, 13.5, dt, 3.4);
              springScalar(br, brv, i, rTgt, 14.5, dt, 0.85);
            }
            const ri = br[i] < 0 ? 0 : br[i];
            B[i * 4] = bp[i * 3]; B[i * 4 + 1] = bp[i * 3 + 1]; B[i * 4 + 2] = bp[i * 3 + 2]; B[i * 4 + 3] = ri;
            if (i < n) { cx += bp[i * 3]; cy += bp[i * 3 + 1] - 0.05; cz += bp[i * 3 + 2]; }
          }
          cx /= n; cy /= n; cz /= n;

          // --- droplets: eased fling-and-return curves, fade-in/fade-out radius, never pop ---
          const orbitOn = s === 'build' && !home;
          if (orbitOn) orbA += dt * (0.62 + 0.68 * tension) * calmK;

          // Snare flicks a droplet off the body (only into a free slot; never overwrites an active orbiter)
          if (audio.snare.hit && !home && !orbitOn && (s === 'drop' || s === 'calm')) {
            for (let i = 0; i < NDROP; i++) {
              if (dState[i] === 0 && dr[i] < 0.002) {
                snareSeq++;
                const a = t * 2.3 + snareSeq * 2.39996;
                launchDroplet(
                  i, cx, cy, cz, a, 0.75,
                  0.82 + 0.35 * K,
                  0.34 + 0.18 * audio.snare.strength,
                  0.13 + 0.05 * audio.snare.strength,
                  1.55, false
                );
                break;
              }
            }
          }

          // Drop launches all 6 droplets smoothly (orbiters continue from current pos/radius; free slots fade in from 0)
          if ((audio.drop || burstNow) && !home) {
            for (let i = 0; i < NDROP; i++) {
              const fromOrb = dState[i] !== 0 && dr[i] > 0.01;
              const ang = fromOrb
                ? Math.atan2(dp[i * 3 + 2] - cz, dp[i * 3] - cx)
                : (i / NDROP) * 6.283 + t;
              launchDroplet(
                i, cx, cy, cz, ang, 0.85 + 0.15 * (i % 3),
                0.95 + 0.25 * (i % 3),
                0.38 + 0.22 * ((i * 37) % 5) / 5,
                0.15 + 0.06 * (i % 3),
                2.05 + 0.12 * i, fromOrb
              );
            }
          }

          for (let i = 0; i < NDROP; i++) {
            const j = NBODY + i;
            if (orbitOn) {
              const a = orbA + (i / NDROP) * 6.283;
              const orr = 1.95 - 0.45 * tension;
              const tx = cx + Math.cos(a) * orr;
              const ty = cy + 0.05 + Math.sin(a * 2 + i) * 0.18 * (1 - tension);
              const tz = cz + Math.sin(a) * orr;
              if (dState[i] === 0) {
                // Freshly entering orbit: start at orbit position with radius 0 so it fades in smoothly
                dState[i] = 2;
                dp[i * 3] = tx; dp[i * 3 + 1] = ty; dp[i * 3 + 2] = tz;
                dv[i * 3] = 0; dv[i * 3 + 1] = 0; dv[i * 3 + 2] = 0;
                dr[i] = 0; drv[i] = 0;
              } else {
                dState[i] = 2;
              }
              const rTgt = 0.10 + 0.06 * tension;
              if (first) {
                dp[i * 3] = tx; dp[i * 3 + 1] = ty; dp[i * 3 + 2] = tz;
                dr[i] = rTgt;
              } else {
                springVec3(dp, dv, i * 3, tx, ty, tz, 6.2, dt, 2.2);
                springScalar(dr, drv, i, rTgt, 4.5, dt, 0.24);
              }
              const ri = dr[i] < 0 ? 0 : dr[i];
              B[j * 4] = dp[i * 3]; B[j * 4 + 1] = dp[i * 3 + 1]; B[j * 4 + 2] = dp[i * 3 + 2]; B[j * 4 + 3] = ri;
              continue;
            }

            if (dState[i] === 2) {
              // Exited build without drop: glide back into body and fade radius out smoothly
              springVec3(dp, dv, i * 3, cx, cy + 0.05, cz, 4.8, dt, 1.8);
              springScalar(dr, drv, i, 0, 5.5, dt, 0.24);
              if (dr[i] <= 0.002) { dState[i] = 0; dr[i] = 0; drv[i] = 0; }
              B[j * 4] = dp[i * 3]; B[j * 4 + 1] = dp[i * 3 + 1]; B[j * 4 + 2] = dp[i * 3 + 2]; B[j * 4 + 3] = dr[i];
              continue;
            }

            if (dState[i] === 1) {
              dAge[i] += dt;
              const u = clamp(dAge[i] / dDur[i]);
              // Eased fling-and-return curve: quick smooth launch, graceful apex, eased pull back
              const arc = Math.sin(Math.PI * Math.pow(u, 0.82));
              const rHoriz = (1 - u) * dStartR[i] + u * 0.25 + dReach[i] * arc;
              const theta = dAng[i] + dSwirl[i] * u;
              const tx = cx + Math.cos(theta) * rHoriz;
              const ty = cy + 0.05 + dLift[i] * arc;
              const tz = cz + Math.sin(theta) * rHoriz;
              const fadeIn = dFromOrb[i] ? 1 : smoothstep(0.0, 0.24, u);
              const fadeOut = smoothstep(1.0, 0.72, u);
              const rTgt = dMaxR[i] * fadeIn * fadeOut;

              springVec3(dp, dv, i * 3, tx, ty, tz, 6.2, dt, 2.0);
              springScalar(dr, drv, i, rTgt, 8.5, dt, 0.34);
              if (u >= 1 && dr[i] <= 0.002) { dState[i] = 0; dr[i] = 0; drv[i] = 0; }
              const ri = dr[i] < 0 ? 0 : dr[i];
              B[j * 4] = dp[i * 3]; B[j * 4 + 1] = dp[i * 3 + 1]; B[j * 4 + 2] = dp[i * 3 + 2]; B[j * 4 + 3] = ri;
              continue;
            }

            B[j * 4 + 3] = 0;
          }

          // compact live blobs (shorter shader loops) and fit the bounding sphere
          let brMax = 0, nLive = 0;
          for (let i = 0; i < MAXB; i++) {
            const rr = B[i * 4 + 3] * (1 - .92 * HS.pres);
            if (rr <= 0.004) continue;
            const o = nLive * 4;
            BL[o] = B[i * 4]; BL[o + 1] = B[i * 4 + 1]; BL[o + 2] = B[i * 4 + 2]; BL[o + 3] = rr;
            nLive++;
            const dx = B[i * 4] - cx, dy = B[i * 4 + 1] - cy, dz = B[i * 4 + 2] - cz;
            brMax = Math.max(brMax, Math.sqrt(dx * dx + dy * dy + dz * dz) + rr);
          }
          const kSmTgt = clamp((0.46 - 0.42 * split - 0.2 * wBreak + 0.25 * merge) * (mode === 'mini' ? 1.1 : 1), 0.14, 0.68);
          if (first) { spX[5] = kSmTgt; spV[5] = 0; }
          else springScalar(spX, spV, 5, kSmTgt, 9.0, dt, 1.2);
          const kSm = spX[5];
          bound[0] = cx; bound[1] = cy; bound[2] = cz; bound[3] = brMax + kSm * 0.3 + 0.14;

          // --- camera (always eases via critically damped springs) ---
          camYaw += dt * 0.06 * calmK;
          const small = mode === 'mini' || q === 'tile';
          const distTgt = (small ? 3.5 : home ? 5.6 : 4.3) - 0.25 * tension + 0.35 * wBreak + 0.45 * burst + 0.78 * lyP;
          const camTx = Math.sin(camYaw) * distTgt;
          const camTy = (small ? 0.9 : 1.35) + 0.2 * Math.sin(t * 0.11) - 0.25 * tension + 0.25 * lyP;
          const camTz = Math.cos(camYaw) * distTgt;
          const tgtTx = cx * 0.5;
          const tgtTy = cy * 0.5 - (small ? 0.08 : 0.22) - 0.42 * lyP;
          const tgtTz = cz * 0.5;
          if (first) {
            camPos[0] = camTx; camPos[1] = camTy; camPos[2] = camTz;
            camVel[0] = 0; camVel[1] = 0; camVel[2] = 0;
            camTgt[0] = tgtTx; camTgt[1] = tgtTy; camTgt[2] = tgtTz;
            camTgtVel[0] = 0; camTgtVel[1] = 0; camTgtVel[2] = 0;
          } else {
            springVec3(camPos, camVel, 0, camTx, camTy, camTz, 4.2, dt, 1.3);
            springVec3(camTgt, camTgtVel, 0, tgtTx, tgtTy, tgtTz, 5.0, dt, 1.1);
          }

          envRot += dt * (0.05 + 0.25 * tension + 0.15 * wDrop) * calmK;
          // Stand the letters in the foreground on the same ray as their floor reflection.
          // A surging lobe or satellite must pass behind the line, even at a low camera angle.
          const fov = small ? 1.7 : 1.85;
          if (lyP > 0.001 && (LS.pres > 0 || HS.pres > 0)) {
            cameraBasis();
            const asp = rw / Math.max(1, rh);
            if (LS.pres > 0) {
              ray(-0.36, fov);
              const floor = aim[1] < -0.05 ? (-0.76 - camPos[1]) / aim[1] : 4;
              const tf = Math.min(floor, Math.hypot(cx - camPos[0], cy - camPos[1], cz - camPos[2]) * 0.45);
              placeSlot(0, camPos[0] + aim[0] * tf, camPos[1] + aim[1] * tf, camPos[2] + aim[2] * tf, fov, asp, 0.86, LS);
              const r0 = slotSphere(0);
              enclose(sc[0], sc[1], sc[2], r0);
            }
            if (HS.pres > 0) {
              ray(0.12, fov);
              const td = Math.max(1.5, Math.hypot(cx - camPos[0], cy - camPos[1], cz - camPos[2]) * .55);
              const ox = camPos[0] + aim[0] * td, oy = camPos[1] + aim[1] * td, oz = camPos[2] + aim[2] * td;
              const s1 = placeSlot(12, ox, oy, oz, fov, asp, 0.8, HS);
              // centre the word on the anchor
              const up = HS.h * s1 * 0.5;
              TB[12] -= TB[18] * up; TB[13] -= TB[19] * up; TB[14] -= TB[20] * up;
              const r1 = slotSphere(12);
              enclose(sc[0], sc[1], sc[2], r1);
            }
          }

          // --- palette ---
          linRgb(pal.rgb[0], acc);
          linRgb(pal.rgb[1], sec);
          linRgb(pal.id === 'epoch' ? EPOCH_LITE : pal.rgb[2], lite);
          linRgb(pal.rgb[3], con);
          linRgb(pal.rgb[4], rim);
          linRgb(pal.bgRgb, bgc);

          const ripAmp = (home ? 0.02 : 0.055) * ripA * K;

          // ---- scene pass ----
          rt.bind();
          gl.useProgram(scene.p);
          const u = scene.u;
          gl.uniform2f(u.uRes, rw, rh);
          gl.uniform1f(u.uTime, t);
          gl.uniform4fv(u.uB, BL);
          gl.uniform1i(u.uN, nLive);
          gl.uniform1f(u.uK, kSm);
          gl.uniform4f(u.uRip, ripAmp, ripR, 6.0, (0.002 + 0.005 * hatE + 0.003 * tension) * K * calmK);
          gl.uniform4fv(u.uBound, bound);
          gl.uniform3f(u.uCam, camPos[0], camPos[1], camPos[2]);
          gl.uniform3f(u.uTgt, camTgt[0], camTgt[1], camTgt[2]);
          gl.uniform1f(u.uFov, fov);
          gl.uniform3fv(u.uAcc, acc);
          gl.uniform3fv(u.uSec, sec);
          gl.uniform3fv(u.uLite, lite);
          gl.uniform3fv(u.uCon, con);
          gl.uniform3fv(u.uRim, rim);
          gl.uniform1fv(u.uBands, ctx.response.bands);
          gl.uniform1f(u.uVoice, ctx.response.voice);
          gl.uniform3fv(u.uBg, bgc);
          gl.uniform1f(u.uFloorY, -0.95);
          gl.uniform1f(u.uFloorOn, S.floor === false || mode === 'mini' ? 0 : 1);
          gl.uniform1i(u.uSteps, (STEPS[q] || 64) + (lyP > 0.001 ? 28 : 0));
          gl.uniform1i(u.uRefl, q === 'full' ? 2 : q === 'home' ? 1 : 0);
          gl.uniform1i(u.uFinish, S.finish === 'tinted' ? 1 : S.finish === 'black chrome' ? 2 : 0);
          gl.uniform4f(u.uLights,
            (kickL * 1.35 + lpBand[1] * 0.45 + wDrop * 0.25) * calmK,
            (snareL * 1.35 + tension * 0.6) * calmK,
            hatE,
            (0.35 + 0.95 * lpBand[1] * K + 0.85 * kickL + 0.9 * tension + 0.5 * wDrop + 0.9 * burst - 0.25 * wBreak) * (home ? 0.7 : 1));
          gl.uniform1f(u.uEnvRot, envRot);
          gl.uniform1f(u.uFilm, t * 0.05 + tension * 0.5);
          // always bind the letter textures (an unbound sampler would alias the render target)
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, LS.tex);
          gl.uniform1i(u.uTx0, 2);
          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, HS.tex);
          gl.uniform1i(u.uTx1, 3);
          gl.activeTexture(gl.TEXTURE0);
          const tOn = lyP > 0.001 && (LS.pres > 0 || HS.pres > 0);
          gl.uniform1f(u.uTOn, tOn ? 1 : 0);
          if (tOn) {
            gl.uniform3fv(u.uTB, TB);
            gl.uniform4fv(u.uTP, TP);
            gl.uniform1fv(u.uWR, wr);
            gl.uniform1fv(u.uWG, wg);
            gl.uniform1f(u.uTK, 0.07);
            gl.uniform1f(u.uTKick, kickL * K * calmK);
            gl.uniform1f(u.uHF, hookFlare);
            gl.uniform1f(u.uHForm, hookForm);
          }
          G.drawFullscreen();

          // ---- bloom ----
          const bloomOn = S.bloom !== false && q !== 'tile';
          if (bloomOn) EpochVizBloom.blurBright(G, { bright, blur, rt, bA, bB, rw, rh, step: 1 });

          // ---- composite to screen ----
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, W, H);
          gl.useProgram(comp.p);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, rt.texture);
          gl.uniform1i(comp.u.uScene, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, bA.texture);
          gl.uniform1i(comp.u.uBloom, 1);
          gl.uniform1f(comp.u.uBloomAmt, bloomOn ? (0.3 + 0.2 * wDrop) * (1 - .62 * lyP) : 0);
          // drop flash: one capped smooth exposure lift (< +25%)
          const expo = (home ? 0.72 : 1.0) * (1 + 0.24 * burst + 0.14 * kickL + 0.08 * snareL);
          gl.uniform1f(comp.u.uExpo, expo * 1.15);
          gl.uniform1f(comp.u.uVig, home ? 0.9 : 0.6);
          gl.uniform2f(comp.u.uRes, W, H);
          gl.uniform1f(comp.u.uTime, t % 100);
          G.drawFullscreen();
          first = false;
        },

        dispose() {
          rt.dispose();
          bA.dispose();
          bB.dispose();
        },
      };
    },
  });
})();
