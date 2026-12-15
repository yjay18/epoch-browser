(function () {
  'use strict';
  const { TAU, clamp } = EpochViz.util;

  // Shards live in log-polar space inside one mirrored wedge, so they shrink toward the
  // centre forever (crisp at every depth). A feedback buffer, zoomed and twisted each
  // frame, adds glowing echo trails behind them.
  const FEEDBACK_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_prev;
uniform vec2 u_res;
uniform float u_t, u_N, u_rot, u_zoom, u_twist, u_decay, u_C, u_flow, u_density, u_style;
uniform float u_lead, u_glint, u_gseed, u_dropR, u_dropA, u_bass, u_bright, u_fb, u_kick;
uniform vec2 u_off, u_shift; // previous mirror count and section transition (0..1)
uniform vec3 u_pal[5];
uniform float u_bands[12], u_voice;
uniform vec3 u_L;
uniform sampler2D u_lyr;
uniform vec4 u_wBox, u_wGeo, u_wGeo2;   // word box in the line texture; (r0, length, half height, spin) per ring
uniform vec2 u_wA;                      // mandala word brightness: spoke ring, hook outer ring
uniform vec3 u_wCol;
#define TAU 6.28318530718

float h1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 h2(vec2 p) { float n = h1(p); return vec2(n, h1(p + n + 17.1)); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

vec3 jewel(float h) {
  return h < 0.4 ? u_pal[0] : h < 0.6 ? u_pal[1] : h < 0.76 ? u_pal[3] : h < 0.9 ? u_pal[4] : u_pal[2];
}

// Mirror-fold into the fundamental wedge; the folded angle is in [0, seg/2]
float fold(float angle, float mirrors) {
  float seg = TAU / mirrors;
  return abs(mod(angle, seg) - seg * 0.5);
}

// Coverage changes continuously when a note crosses a cell's threshold.
float visibleCell(vec2 id, float density) {
  float f = h1(id + 7.31);
  return smoothstep(f - 0.044, f + 0.044, density);
}

// Shard / crystal facet: returns colour (rgb) + coverage (a)
vec4 facet(vec2 cid, vec2 toC, float edge, float fw, float sides) {
  float vis = visibleCell(cid, u_density);
  vec3 base = jewel(h1(cid + 1.73));
  // cut-gem: split the cell into pyramid facets around its centre
  float fa = atan(toC.y, toC.x);
  float k = TAU / sides;
  float fi = floor(fa / k);
  float fc = (fi + 0.5) * k + h1(cid + 9.1) * 0.6;
  vec3 n = normalize(vec3(-cos(fc), -sin(fc), 1.25 + h1(cid) * 0.8));
  float diff = 0.1 + 0.9 * max(dot(n, u_L), 0.0);
  vec3 ray = reflect(-u_L, n);
  float spec = pow(max(ray.z, 0.0), 36.0);
  float mf = mod(fa, k);
  float seam = min(mf, k - mf) * length(toC);
  float seamL = 1.0 - smoothstep(0.0, fw * 1.2, seam);
  vec3 deep = base * base * 1.25;
  float fres = smoothstep(0.0, 0.55, length(toC));
  vec3 col = mix(deep * 0.55, base, diff) * (0.75 + 0.45 * fres) * diff * 1.25 + spec * mix(base, vec3(1.0), 0.6) * 1.1;
  col *= 1.0 - seamL * 0.35;
  // A cut crown above a darker pavilion. Two narrow softboxes slide across
  // the inclined faces. Split the reflection using the active palette so
  // even Mono can have bright rim light without taking on a colour cast.
  float polish = (1.0 - smoothstep(.055, .27, fw)) * (1.0 - u_lead);
  float slope = dot(toC, vec2(n.y, -n.x));
  float bevel = edge - .19 * length(toC);
  float crown = smoothstep(-fw, fw, bevel);
  float rail = dot(ray.xy, vec2(.93, -.37)) + .66 * slope + .31 * edge;
  float line = abs(rail) - (.37 + .15 * ray.z);
  float spread = .021 + .012 * u_voice;
  float aa = .018 + min(fw, .2) * .75;
  float white = 1.0 - smoothstep(.0, aa, abs(line));
  vec3 fire = mix(u_pal[3], u_pal[4], smoothstep(-aa, aa, line));
  fire *= 1.0 - smoothstep(.0, aa, abs(abs(line) - spread));
  float band = 1.0 - smoothstep(.0, .14 + fw, abs(line));
  float inset = 1.0 - smoothstep(.0, .01 + fw, abs(bevel));
  float shine = (.29 + .71 * diff) * (1.0 + .22 * u_kick);
  col *= 1.0 - (.11 * band + .34 * (1.0 - crown)) * polish;
  float catchLight = smoothstep(.02, .38, -dot(toC, ray.xy));
  col *= 1.0 + (.53 * catchLight - .14) * polish;
  col += polish * shine * (
    (.14 * band + .84 * white) * mix(base, vec3(1.0), .78) + .53 * fire
    + inset * (.06 + .74 * diff) * mix(base, vec3(1.0), .54) + .20 * catchLight * u_pal[2]);
  // light catching the bevelled rim, or dark lead in stained-glass mode
  float rim = 1.0 - smoothstep(0.0, 0.05 + fw, edge);
  vec2 ed = normalize(-toC + 1e-5);
  float rl = 0.25 + 1.6 * pow(max(dot(ed, normalize(u_L.xy + 1e-4)), 0.0), 3.0);
  col += rim * rl * mix(base, vec3(1.0), 0.55) * 0.6 * (1.0 - u_lead);
  float leadW = 0.07 * u_lead;
  float lead = 1.0 - smoothstep(leadW, leadW + fw * 1.5, edge);
  vec3 glass = base * (0.55 + 0.45 * diff) * (0.85 + 0.3 * h1(cid + 4.0));
  col = mix(col, glass, u_lead * 0.7);
  col *= 1.0 - lead * 0.92;
  // hat glints: a few cells flash a tiny star on their apex
  float gh = h1(cid + u_gseed);
  float gd = length(toC);
  float star = exp(-gd * gd * 90.0) + 0.5 * exp(-abs(toC.x) * 60.0 - abs(toC.y) * 6.0) + 0.5 * exp(-abs(toC.y) * 60.0 - abs(toC.x) * 6.0);
  col += step(0.86, gh) * u_glint * star * mix(base, vec3(1.0), 0.7) * 1.1;
  float gap = 0.025 * (1.0 - u_lead);
  float cov = max(vis, u_lead) * smoothstep(gap, gap + fw, edge);
  return vec4(col, cov);
}

vec4 shards(vec2 x, float fw) {
  vec2 n = floor(x), f = fract(x);
  vec2 mg, mr; float md = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j);
    vec2 oo = h2(n + g);
    oo = 0.5 + 0.38 * sin(u_t * 0.35 + TAU * oo);
    vec2 r = g + oo - f;
    float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  md = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = mg + vec2(i, j);
    vec2 oo = h2(n + g);
    oo = 0.5 + 0.38 * sin(u_t * 0.35 + TAU * oo);
    vec2 r = g + oo - f;
    if (dot(mr - r, mr - r) > 1e-5) md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
  }
  vec2 cid = n + mg;
  return facet(cid, mr, md, fw, 4.0 + floor(h1(cid + 2.2) * 3.0));
}

vec4 crystal(vec2 x, float fw) {
  // equilateral triangle lattice
  vec2 s = vec2(x.x - x.y * 0.57735, x.y * 1.1547);
  vec2 c = floor(s), f = fract(s);
  float up = step(1.0, f.x + f.y);
  vec2 cid = c * 2.0 + up;
  float e = up > 0.5 ? min(min(1.0 - f.x, 1.0 - f.y), f.x + f.y - 1.0) : min(min(f.x, f.y), 1.0 - f.x - f.y);
  vec2 ctr = up > 0.5 ? vec2(2.0 / 3.0) : vec2(1.0 / 3.0);
  vec2 d = ctr - f;
  vec2 toC = vec2(d.x + d.y * 0.5, d.y * 0.866);
  return facet(cid, toC, e * 0.866, fw, 3.0);
}

vec4 petals(vec2 x, float fw) {
  // rings of petals: x.x is log-radius, x.y is the wedge angle
  float ring = floor(x.x);
  float fu = fract(x.x);
  float cnt = 1.0 + floor(h1(vec2(ring, 3.0)) * 2.0);
  float ay = x.y * cnt;
  float pi = floor(ay);
  float fy = fract(ay) - 0.5;
  vec2 cid = vec2(ring, pi);
  float wdt = pow(sin(3.14159 * fu), 0.65) * 0.46;
  float edge = (wdt - abs(fy)) / cnt;
  vec3 base = jewel(h1(cid + 1.73));
  float vis = visibleCell(cid, u_density + 0.15);
  float vein = 1.0 - smoothstep(0.0, fw * 1.5, abs(fy) / cnt - 0.004);
  float shade = 0.45 + 0.55 * (1.0 - abs(fy) / max(wdt, 0.01)) * smoothstep(0.0, 0.6, fu);
  vec3 col = base * shade * 1.2 + vein * mix(base, vec3(1.0), 0.6) * 0.35;
  col += (1.0 - smoothstep(0.0, 0.03 + fw, edge)) * mix(base, vec3(1.0), 0.5) * 0.5 * (1.0 - u_lead);
  // Raised flutes follow the taper of each petal. Fade the detail before
  // it becomes smaller than a pixel near the centre of the instrument.
  float side = fy / max(.04, wdt);
  float curve = abs(side) + .18 * (fu - .35) + .22 * u_L.y * sign(side);
  float rib = 1.0 - smoothstep(.0, .05 + fw * 1.8, abs(curve - .66));
  float reflection = 1.0 - smoothstep(.0, .045 + fw, abs(curve - .38));
  float enamel = (1.0 - smoothstep(.04, .20, fw)) * (1.0 - u_lead);
  col *= 1.0 - enamel * .28 * smoothstep(.46, .71, curve);
  col += enamel * (.18 * rib * u_pal[4] + .45 * reflection * mix(base, vec3(1.0), .72));
  float leadW = 0.05 * u_lead;
  col *= 1.0 - (1.0 - smoothstep(leadW, leadW + fw * 1.5, edge)) * 0.9;
  float gh = h1(cid + u_gseed);
  vec2 tip = vec2((fu - 0.85) * 3.0, fy);
  col += step(0.82, gh) * u_glint * exp(-dot(tip, tip) * 40.0) * mix(base, vec3(1.0), 0.7);
  return vec4(col, vis * smoothstep(0.0, fw, edge));
}

// Draw each symmetry independently. Interpolating a fractional mirror count
// would leave a visible radial seam where the angle wraps.
vec3 pattern(float r, float theta, float mirrors, float cellScale, vec3 trails) {
  float angle = fold(theta, mirrors);
  // log-polar shard space
  vec2 x = vec2(log(max(r, 1e-4)) - u_flow, angle) * cellScale + u_off;
  float fw = max(0.0001, max(fwidth(x.x), fwidth(x.y)));
  vec4 s = u_style < 0.5 ? shards(x, fw) : u_style < 1.5 ? petals(x, fw) : crystal(x, fw);
  // Preserve the mirror axes. Light refracts through successive annuli of
  // glass instead of raising the exposure of the entire mandala on a beat.
  float layer = clamp(r * 16.0, 0.0, 10.999);
  int i = int(layer);
  float note = mix(u_bands[i], u_bands[i + 1], smoothstep(.0, 1.0, fract(layer)));
  float prism = sin(angle * mirrors * 3.0 + r * 42.0 - u_flow * 2.3);
  float fire = pow(max(0.0, prism), 12.0) * (.22 + note) * (1.0 - smoothstep(.18, .8, fw));
  s.rgb = mix(s.rgb, s.rgb.bgr * u_pal[4], .25 * u_voice) * (.68 + .60 * note);
  s.rgb += (u_pal[4] + .23 * u_pal[2]) * fire * (.32 + .85 * u_voice);
  float depth = smoothstep(0.015, 0.2, r);
  s.a *= depth;
  s.rgb *= u_bright * (0.55 + 0.45 * smoothstep(0.0, 0.5, r));
  return mix(trails, s.rgb, s.a);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float r = length(p);
  float theta = atan(p.y, p.x) - u_rot;
  vec2 q = rot(u_twist) * p * u_zoom;
  vec3 prev = texture(u_prev, q * vec2(u_res.y / u_res.x, 1.0) + 0.5).rgb;
  vec3 trails = prev * u_decay * u_fb;
  vec3 col = pattern(r, theta, u_N, u_C, trails);
  if (u_shift.y < 1.0) {
    // Roll the new reflection out from the centre. Both patterns see the
    // same light and trail, including when feedback has been turned off.
    vec3 old = pattern(r, theta, u_shift.x, u_C + 0.18 * (u_shift.x - u_N), trails);
    float arrive = smoothstep(0.0, 0.64, u_shift.y - 0.36 * min(r * 1.5, 1.0));
    col = mix(old, col, arrive);
  }

  // the sung word, mirrored into every wedge as a spoke of letters (and a second ring for the hook word)
  if (u_wA.x > 0.0) {
    float seg = TAU / u_N;
    for (int k = 0; k < 2; k++) {
      vec4 geo = k == 0 ? u_wGeo : u_wGeo2;
      float A = k == 0 ? u_wA.x : u_wA.y;
      if (A <= 0.0) continue;
      float ang = atan(p.y, p.x) - u_rot - geo.w;
      float wi = floor(ang / seg);
      float a = ang - wi * seg;
      if (mod(wi, 2.0) > 0.5) a = seg - a;
      a -= seg * 0.5;
      vec2 lp = r * vec2(cos(a), sin(a));
      vec2 tu = vec2((lp.x - geo.x) / geo.y, lp.y / (2.0 * geo.z) + 0.5);
      if (tu.x > 0.0 && tu.x < 1.0 && tu.y > 0.0 && tu.y < 1.0) {
        vec4 L = texture(u_lyr, u_wBox.xy + tu * u_wBox.zw);
        float g = L.r + 0.35 * L.b * (1.0 - L.r);
        col = mix(col, u_wCol * (0.6 + 0.6 * L.r) * A, clamp(g * A, 0.0, 1.0));
      }
    }
  }

  // Replace the trail under the hub. Additive light here would feed back
  // indefinitely, blowing out the cut faces into a white disk.
  float coreR = .033 + .021 * u_bass + .008 * u_kick;
  float radius = r / coreR;
  if (radius < 1.5) {
    float pitch = TAU / 12.0;
    float cut = theta + .38 * u_t;
    float axis = (floor(cut / pitch) + .5) * pitch;
    float angle = cut - axis;
    float d = radius * cos(angle);
    float side = abs(angle) / pitch * 2.0;
    float px = min(.21, 1.0 / max(1.0, coreR * u_res.y));
    float face = smoothstep(.47 - px, .47 + px, d - .18 * side);
    float lamp = .5 + .5 * cos(axis * 3.0 - 1.4 * u_t + 1.9 * sign(angle));
    float luster = mix(.23, 2.45, abs(lamp - face));
    vec3 glass = mix(u_pal[3], u_pal[1], lamp) * luster;
    float rim = 1.0 - smoothstep(0.0, .026 + px, abs(d - .96));
    float seam = 1.0 - smoothstep(0.0, .02 + px, abs(d - .18 * side - .47));
    float glint = pow(abs(cos(cut * 3.0)), 12.0) * max(0.0, .9 - radius);
    glass += (.61 * seam + (1.5 * lamp + .28) * rim + glint) * mix(u_pal[1], vec3(1.0), .61);
    glass += exp(-radius * radius * 9.0) * (2.3 + u_kick) * mix(u_pal[1], vec3(1.0), .75);
    col = mix(col, glass * u_bright, 1.0 - smoothstep(1.0, 1.0 + px * 1.8, d));
  }
  // An outward pulse of light follows the bass drum.
  float ringD = abs(r - u_dropR);
  col += u_dropA * u_dropA * exp(-ringD * ringD * 2500.0) * mix(u_pal[1], u_pal[2], 0.35) * 0.55;
  o = vec4(min(col, vec3(4.0)), 1.0);
}`;

  const DOWN_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_src;
uniform vec2 u_px;
void main() {
  vec3 c = texture(u_src, v_uv + u_px * vec2(-1.0, -1.0)).rgb + texture(u_src, v_uv + u_px * vec2(1.0, -1.0)).rgb
         + texture(u_src, v_uv + u_px * vec2(-1.0, 1.0)).rgb + texture(u_src, v_uv + u_px * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  o = vec4(max(c - 0.55, 0.0), 1.0);
}`;

  const DISPLAY_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_src;
uniform sampler2D u_glow;
uniform vec2 u_gpx;
uniform vec2 u_res;
uniform vec3 u_bg;
uniform float u_glowAmt, u_expo;
uniform sampler2D u_l0, u_l1;
uniform vec4 u_lr;            // line rect: centre (p units), half size
uniform vec4 u_la;            // cur alpha, prev alpha, cur assemble 0..1, prev shatter 0..1
uniform float u_lit[16];
uniform float u_lk;           // kick flourish
uniform float u_chorus;
uniform vec3 u_jA, u_jB, u_cream;
float hh1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// One copy of a line as leaded glass: dark came around clean letters, smoky until sung, jewel-bright once sung.
vec3 glassLine(vec3 c, sampler2D tex, vec2 tu, float A, float form, bool cur) {
  // triangular glass shards
  vec2 tq = tu * vec2(64.0, 16.0);
  vec2 sk = vec2(tq.x + tq.y * 0.577, tq.y * 1.155);
  vec2 cell = floor(sk) * 2.0 + step(1.0, fract(sk.x) + fract(sk.y));
  float h = hh1(cell);
  // shards assemble on arrival and slide apart as the line leaves
  // Light the facets in sequence while keeping a continuous letter underneath.
  float sweep = smoothstep(h - 0.16, h + 0.06, form * 1.14);
  float shown = cur ? smoothstep(0.0, .38, form) : 1.0 - smoothstep(h * .72, h * .72 + .28, form);
  vec2 shift = cur ? vec2(0.0) : (vec2(hh1(cell + 3.1), hh1(cell + 7.7)) - 0.5) * form * vec2(0.03, 0.12);
  vec4 L = texture(tex, tu + shift);
  int id = int(L.g * 17.0 + 0.5) - 1;
  float lit = (cur && id >= 0 && id < 16) ? u_lit[id] : -1.0;
  float a = A * shown;
  float came = smoothstep(0.03, 0.3, L.b) * a;
  c = mix(c, c * 0.12, came * 0.9);
  vec3 glass;
  if (lit >= 0.0) {
    float fl = exp(-lit * 5.0);
    float cut = 0.93 + 0.14 * hh1(cell + float(id));
    glass = mix(mix(u_jA, u_jB, hh1(vec2(float(id), 2.0))), vec3(1.0), 0.42 + 0.4 * fl) * cut * (1.05 + 0.5 * fl + 0.25 * u_lk);
    c += mix(u_jA, u_jB, 0.5) * L.b * (0.35 * fl + 0.12) * a;
  } else {
    glass = u_cream * (0.81 + 0.05 * u_chorus);
    if (cur) glass = mix(mix(u_jA, vec3(1.0), .52), glass, sweep) + .36 * sweep * (1.0 - sweep);
  }
  return mix(c, glass, L.r * a);
}
void main() {
  vec3 c = texture(u_src, v_uv).rgb;
  vec3 g = vec3(0.0);
  if (u_glowAmt > 0.0) {
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      float w = (i == 0 && j == 0) ? 0.25 : (i == 0 || j == 0) ? 0.125 : 0.0625;
      g += texture(u_glow, v_uv + vec2(i, j) * u_gpx * 2.5).rgb * w;
    }
  }
  c += g * u_glowAmt;
  c = 1.0 - exp(-c * u_expo);
  vec2 p = (v_uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float vig = 1.0 - smoothstep(0.45, 1.05, length(p));
  c *= 0.35 + 0.65 * vig;
  c = u_bg + c * (1.0 - u_bg);
  if (u_la.x + u_la.y > 0.0) {
    vec2 tu = (p - u_lr.xy) / u_lr.zw * 0.5 + 0.5;
    float backing = 1.0 - smoothstep(.32, .78, abs(tu.y - .5));
    c *= 1.0 - .70 * backing * clamp(u_la.x * smoothstep(0., .36, u_la.z) + u_la.y, 0.0, 1.0);
    if (tu.x > 0.0 && tu.x < 1.0 && tu.y > 0.0 && tu.y < 1.0) {
      if (u_la.y > 0.0) c = glassLine(c, u_l1, tu, u_la.y, u_la.w, false);
      if (u_la.x > 0.0) c = glassLine(c, u_l0, tu, u_la.x, u_la.z, true);
    }
  }
  o = vec4(c, 1.0);
}`;

  function locs(gl, prog, names) {
    const L = {};
    for (const n of names) L[n] = gl.getUniformLocation(prog, n);
    return L;
  }

  EpochViz.register({
    id: 'kaleidoscope',
    name: 'Kaleidoscope',
    description: 'Infinite mirrored shards that spin on the kick, re-tile on the snare and burst on the drop.',
    kind: 'gl',
    accent: '255,106,26',
    settings: [
      { key: 'style', label: 'Style', type: 'select', options: ['shards', 'petals', 'crystal'], default: 'shards' },
      { key: 'segments', label: 'Segments', type: 'select', options: ['auto', '6', '8', '12'], default: 'auto' },
      { key: 'feedback', label: 'Feedback', type: 'range', min: 0, max: 1, step: 0.05, default: 0.7 },
    ],
    create(ctx) {
      const G = ctx.gl;
      const gl = G.gl;
      const fbProg = G.createFullscreenProgram(FEEDBACK_FS);
      const downProg = G.createFullscreenProgram(DOWN_FS);
      const dispProg = G.createFullscreenProgram(DISPLAY_FS);
      const UF = locs(gl, fbProg, ['u_prev', 'u_res', 'u_t', 'u_N', 'u_rot', 'u_zoom', 'u_twist', 'u_decay', 'u_C', 'u_flow',
        'u_density', 'u_style', 'u_lead', 'u_glint', 'u_gseed', 'u_shift', 'u_dropR', 'u_dropA', 'u_bass', 'u_bright', 'u_fb', 'u_kick',
        'u_off', 'u_pal', 'u_L', 'u_lyr', 'u_wBox', 'u_wGeo', 'u_wGeo2', 'u_wA', 'u_wCol', 'u_bands', 'u_voice']);
      const UD = locs(gl, downProg, ['u_src', 'u_px']);
      const UP = locs(gl, dispProg, ['u_src', 'u_glow', 'u_gpx', 'u_res', 'u_bg', 'u_glowAmt', 'u_expo',
        'u_l0', 'u_l1', 'u_lr', 'u_la', 'u_lit', 'u_lk', 'u_chorus', 'u_jA', 'u_jB', 'u_cream']);

      // Lyrics (§285): the sung word becomes a mandala of mirrored letters that the feedback spirals inward;
      // a clean leaded-glass copy of the line sits across the centre.
      const LB = globalThis.EpochVizLyricB?.create(ctx, { family: '"Avenir Next", Futura, "Century Gothic", system-ui, "Segoe UI", sans-serif',
        weight: 700, upper: true, tracking: 0.04, blur: 0.1, maxSize: 0.34 });
      const lyrTex = LB ? LB.canvases.map(cv => G.createTextureFromCanvas(cv)) : [];
      const wBox = new Float32Array(4), wGeo = new Float32Array(4), wGeo2 = new Float32Array(4), wCol = new Float32Array(3);
      let wordAt = -9, wordIdx = -1, wordSlot = 0, wordHook = false, wordSpin = 0;
      // Fit a word spoke inside one wedge: [r0, length, half height]; the hook ring reaches further out.
      function fitSpoke(out, box, hook) {
        const asp = (box[2] / Math.max(1e-4, box[3])) * LB.aspect;
        const tanHalf = Math.tan(Math.PI / N);
        let hh = hook ? 0.07 : 0.05, r0 = 0.12, len = 0;
        const reach = hook ? 0.62 : 0.5;
        for (let i = 0; i < 4; i++) {
          r0 = Math.max(hook ? 0.16 : 0.11, (hh * 1.05) / tanHalf);
          len = 2 * hh * asp;
          if (r0 + len > reach) hh *= Math.max(0.3, (reach - r0) / len);
        }
        out[0] = r0; out[1] = 2 * hh * asp; out[2] = hh;
      }

      let pp = null, small = null;
      let W = 0, H = 0, bw = 0, bh = 0, fresh = true;
      const palArr = new Float32Array(15);
      const bgArr = new Float32Array(3);
      let palId = '';

      // motion state
      // Exact critically damped step. Keep the flash on the transient, then
      // let the glass accelerate into the turn without snapping or overshoot.
      function spring(rate) {
        let value = 0, velocity = 0;
        return (target, dt) => {
          const x = value - target, d = (velocity + rate * x) * dt, decay = Math.exp(-rate * dt);
          velocity = (velocity - rate * d) * decay;
          value = target + (x + d) * decay;
          return value;
        };
      }
      const turn = spring(21), slideX = spring(19), slideY = spring(19), surge = spring(16);
      let N = 6, previousN = 6, shift = 1, rotT = 0, flow = 0, twist = 0;
      let offTX = 0, offTY = 0, lastRetile = -1;
      let glint = 0, gseed = 0, dropA = 0, dropR = 0, burst = 0, lead = 0, bright = 0.8, density = 0.5;
      let tension = 0, secAge = 0, sec = '', kickE = 0;
      let lx = 0.4, ly = 0.5;

      function syncPalette() {
        const pal = ctx.palette;
        if (pal.id === palId) return;
        palId = pal.id;
        for (let i = 0; i < 5; i++) {
          let c = pal.rgb[i];
          // Epoch: swap the cream slot for a deep teal so the jewel set has a cool counterpoint
          if (pal.id === 'epoch' && i === 2) c = [40, 190, 176];
          palArr[i * 3] = c[0] / 255;
          palArr[i * 3 + 1] = c[1] / 255;
          palArr[i * 3 + 2] = c[2] / 255;
        }
        bgArr[0] = pal.bgRgb[0] / 255;
        bgArr[1] = pal.bgRgb[1] / 255;
        bgArr[2] = pal.bgRgb[2] / 255;
      }

      function bufScale() {
        const q = ctx.quality;
        const px = W * H;
        if (q === 'full') return Math.min(1, Math.sqrt(3.2e6 / px));
        if (q === 'home') return Math.min(0.8, Math.sqrt(2e6 / px));
        return 1;
      }

      let first = true;
      return {
        resize(w, h) {
          W = w; H = h;
          const s = bufScale();
          bw = Math.max(2, Math.round(W * s));
          bh = Math.max(2, Math.round(H * s));
          if (!pp) {
            pp = G.createPingPong(bw, bh, { type: 'half' });
            small = G.createTarget(Math.max(2, bw >> 2), Math.max(2, bh >> 2), { type: 'half' });
          } else {
            pp.resize(bw, bh);
            small.resize(Math.max(2, bw >> 2), Math.max(2, bh >> 2));
          }
          fresh = true;
        },

        frame(audio, t, dt) {
          if (!pp) return;
          syncPalette();
          const K = ctx.intensity;
          const mode = ctx.mode;
          const sdt = first ? 100 : dt; // first frame snaps smoothed values to their targets
          const q = ctx.quality;
          const home = mode === 'home';
          const small_ = q === 'mini' || q === 'tile';
          const calmK = home ? 0.5 : 1;
          const S = ctx.settings;

          // section tracking
          const s = audio.section;
          if (s !== sec) { sec = s; secAge = 0; }
          secAge += dt;
          const tgtTension = s === 'build' ? clamp(0.35 + secAge / 10 + (audio.air - 0.3) * 1.2) : s === 'drop' ? 1 : 0;
          tension += (tgtTension - tension) * Math.min(1, sdt * (s === 'build' ? 1.5 : 0.8));

          // segments
          const seg = S.segments || 'auto';
          let nT = seg === 'auto' ? (s === 'drop' ? 12 : s === 'build' ? 8 : 6) : +seg;
          if (small_ && nT > 8 && q === 'tile') nT = 8;
          shift = Math.min(1, shift + dt / 0.32);
          if (nT !== N && shift === 1) {
            previousN = N;
            N = nT;
            shift = first ? 1 : 0;
          }

          // Kick: immediate radial light and a measured turn.
          const seg2 = TAU / N;
          if (audio.kick.hit) {
            rotT += seg2 * (0.135 + 0.180 * audio.kick.strength) * K * calmK * (s === 'break' ? 0.35 : 1);
            kickE = Math.max(kickE, 0.55 + 0.45 * audio.kick.strength);
          }
          // Integrate the envelope over this frame for movement. Sampling just
          // its end would make the tunnel travel further on faster displays.
          const peak = kickE;
          kickE *= Math.exp(-dt * 8.5);
          const kickTravel = (peak - kickE) / 8.5;
          rotT += dt * (0.02 + 0.08 * audio.level) * calmK;
          const rot = turn(rotT, sdt);

          // snare: crisp lattice re-tile + flash
          if (audio.snare.hit && t - lastRetile > 0.14) {
            lastRetile = t;
            const r1 = ctx.rand(), r2 = ctx.rand();
            offTX += (0.45 + r1 * 0.55) * (r1 > 0.5 ? 1 : -1) * calmK;
            offTY += (0.28 + r2 * 0.45) * calmK;
            glint = Math.max(glint, 0.75 * audio.snare.strength);
            gseed = Math.floor(ctx.rand() * 997);
          }
          const offX = slideX(offTX, sdt), offY = slideY(offTY, sdt);

          // hat: glint a fresh random set of shards
          if (audio.hat.hit) {
            glint = Math.max(glint, Math.min(1.2, 0.65 + 0.7 * audio.hat.strength));
            gseed = Math.floor(ctx.rand() * 997);
          }
          glint *= Math.exp(-dt * 10);

          // drop: zoom burst + shock ring
          if (audio.drop) {
            burst = 1;
            dropA = 1;
            dropR = 0.02;
          }
          burst = Math.max(0, burst - dt * 0.7);
          dropA = Math.max(0, dropA - dt * 0.55);
          dropR += dt * (0.5 + burst * 0.9);

          // flow (fly-in speed) and twist driven dynamically by bass, kicks, and mids
          const base = s === 'break' ? 0.03 : s === 'calm' || s === 'intro' ? 0.08 : s === 'build' ? 0.14 + tension * 0.38 : 0.34;
          // Light the drop ring on the hit, then accelerate into it. Otherwise
          // a single frame steps a large fraction of a cell in log radius.
          const rush = surge(burst * burst, sdt);
          const travel = (dt * (base + audio.bass * 0.42 * K + rush * 1.18) + kickTravel * 0.40 * K) * calmK;
          flow += travel;
          twist = (dt * (0.02 + audio.mid * 0.24 * K + tension * 0.12) + kickTravel * 0.16 * K) * calmK * (s === 'break' ? 0.3 : 1);

          const leadT = s === 'break' ? 1 : 0;
          lead += (leadT - lead) * Math.min(1, sdt * 1.2);
          const brightT = (s === 'drop' ? 0.96 : s === 'build' ? 0.72 + tension * 0.24 : s === 'break' ? 0.60 : 0.64) * (home ? 0.75 : 1);
          bright += (brightT - bright) * Math.min(1, sdt * 3);
          const densT = s === 'drop' ? 0.56 : s === 'build' ? 0.42 + tension * 0.25 : 0.34;
          density += (densT + 0.22 * audio.level - density) * Math.min(1, sdt * 5);

          const fbAmt = S.feedback !== undefined ? +S.feedback : 0.7;
          const decayBase = 0.86 + 0.12 * fbAmt; // per 60 Hz frame
          const decay = Math.pow(decayBase * (s === 'break' ? 0.97 : 1), dt * 60);
          const zoom = Math.exp(-travel * (1.05 + fbAmt * 0.30) - 0.75 * kickTravel * calmK);
          const style = S.style === 'petals' ? 1 : S.style === 'crystal' ? 2 : 0;
          const C = (small_ ? 3.2 : 4.2) + N * 0.18;

          lx = Math.cos(t * 0.21) * 0.55;
          ly = Math.sin(t * 0.17) * 0.55;
          const lz = 0.75, ll = Math.hypot(lx, ly, lz);

          // lyrics: the newest sung word takes over the mandala; the hook word blooms into a double rosette
          const lyrOn = LB ? LB.step(audio, t) : false;
          if (ctx.lyricsChanged || LB?.seeked) wordAt = -9;
          const cur = lyrOn ? LB.cur : null;
          if (cur && LB.changed) lyrTex[cur.slot].update(LB.canvases[cur.slot]);
          if (cur && LB.fired.length) {
            wordIdx = LB.fired[LB.fired.length - 1];
            wordAt = t; wordSlot = cur.slot;
            wordHook = wordIdx === cur.hookIdx;
            wBox.set(cur.boxes.subarray(wordIdx * 4, wordIdx * 4 + 4));
            fitSpoke(wGeo, wBox, wordHook);
            fitSpoke(wGeo2, wBox, false);
            wGeo2[0] = Math.min(0.5, wGeo[0] + wGeo[1] + 0.03);
            wordSpin += TAU / N / 2;
            glint = Math.max(glint, 0.9);
            if (wordHook) { dropA = Math.max(dropA, 1); dropR = 0.04; burst = Math.max(burst, 0.55); gseed = Math.floor(ctx.rand() * 997); }
          }
          const wAge = t - wordAt;
          const wLife = wordHook ? 3.2 : 1.1;
          const wEnv = lyrOn && wAge < wLife ? Math.min(1, wAge * 14) * (1 - Math.pow(wAge / wLife, 2)) : 0;
          wGeo[3] = wordSpin + wAge * 0.08 * calmK;
          wGeo2[3] = wordSpin + TAU / N / 2 - wAge * 0.05 * calmK;
          const wPulse = 0.85 + 0.45 * kickE * K;
          const ji = cur?.chorus ? 1 : 0;
          wCol[0] = palArr[ji * 3] * 0.6 + 0.5; wCol[1] = palArr[ji * 3 + 1] * 0.6 + 0.5; wCol[2] = palArr[ji * 3 + 2] * 0.6 + 0.5;

          // pass 1: feedback
          if (fresh) {
            pp.clear(0, 0, 0, 1);
            fresh = false;
          }
          pp.write.bind();
          gl.useProgram(fbProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, pp.read.texture);
          gl.uniform1i(UF.u_prev, 0);
          gl.uniform2f(UF.u_res, bw, bh);
          gl.uniform1f(UF.u_t, t * calmK);
          gl.uniform1f(UF.u_N, N);
          gl.uniform2f(UF.u_shift, previousN, shift);
          gl.uniform1f(UF.u_rot, rot);
          gl.uniform1f(UF.u_zoom, zoom);
          gl.uniform1f(UF.u_twist, twist);
          gl.uniform1f(UF.u_decay, decay);
          gl.uniform1f(UF.u_C, C);
          gl.uniform1f(UF.u_flow, flow);
          gl.uniform1fv(UF.u_bands, ctx.response.bands);
          gl.uniform1f(UF.u_voice, ctx.response.voice);
          gl.uniform1f(UF.u_density, density);
          gl.uniform1f(UF.u_style, style);
          gl.uniform1f(UF.u_lead, lead);
          gl.uniform1f(UF.u_glint, glint * (home ? 0.4 : 1) * Math.min(1.3, K));
          gl.uniform1f(UF.u_gseed, gseed);
          gl.uniform1f(UF.u_dropR, dropR);
          gl.uniform1f(UF.u_dropA, dropA * (home ? 0.4 : 1));
          gl.uniform1f(UF.u_bass, clamp(audio.bass * K));
          gl.uniform1f(UF.u_bright, bright * (0.88 + 0.19 * kickE * K + 0.24 * audio.level));
          gl.uniform1f(UF.u_fb, fbAmt > 0.01 ? 1 : 0);
          gl.uniform1f(UF.u_kick, kickE * calmK);
          gl.uniform2f(UF.u_off, offX, offY);
          gl.uniform3fv(UF.u_pal, palArr);
          gl.uniform3f(UF.u_L, lx / ll, ly / ll, lz / ll);
          gl.uniform2f(UF.u_wA, wEnv * wPulse * (wordHook ? 1.35 : 1), wordHook ? wEnv * wPulse : 0);
          if (wEnv > 0) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, lyrTex[wordSlot].texture);
            gl.uniform1i(UF.u_lyr, 1);
            gl.uniform4fv(UF.u_wBox, wBox);
            gl.uniform4fv(UF.u_wGeo, wGeo);
            gl.uniform4fv(UF.u_wGeo2, wGeo2);
            gl.uniform3fv(UF.u_wCol, wCol);
            gl.activeTexture(gl.TEXTURE0);
          }
          G.drawFullscreen();
          pp.swap();

          // pass 2: glow source
          const glow = !small_;
          if (glow) {
            small.bind();
            gl.useProgram(downProg);
            gl.bindTexture(gl.TEXTURE_2D, pp.read.texture);
            gl.uniform1i(UD.u_src, 0);
            gl.uniform2f(UD.u_px, 1.5 / bw, 1.5 / bh);
            G.drawFullscreen();
          }

          // pass 3: display
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, W, H);
          gl.useProgram(dispProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, pp.read.texture);
          gl.uniform1i(UP.u_src, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, small.texture);
          gl.uniform1i(UP.u_glow, 1);
          gl.uniform2f(UP.u_gpx, 1 / small.width, 1 / small.height);
          gl.uniform2f(UP.u_res, W, H);
          gl.uniform3fv(UP.u_bg, bgArr);
          gl.uniform1f(UP.u_glowAmt, glow ? (home ? 0.35 : 0.6 + 0.3 * burst) : 0);
          gl.uniform1f(UP.u_expo, 1.22 + 0.19 * rush + 0.14 * kickE * calmK);
          const prev = lyrOn ? LB.prev : null;
          // Let the departing shards clear before the next glint crosses the type.
          const form = cur ? clamp((t - cur.born - (prev ? Math.max(0, 0.108 - (cur.born - prev.died)) : 0)) / 0.19) : 0;
          const prevF = prev ? clamp((t - prev.died) / 0.108) : 1;
          gl.uniform4f(UP.u_la, form > 0 ? 1 : 0, 1 - prevF * prevF, form, prevF);
          if (cur || prevF < 1) {
            // centred, wide enough for three rows; chorus lines sit larger
            const halfW = (W / H) * 0.44 * (cur?.chorus ? 1.08 : 1);
            gl.uniform4f(UP.u_lr, 0, 0, Math.min(halfW, 0.86), Math.min(halfW, 0.86) / LB.aspect);
            gl.uniform1fv(UP.u_lit, LB.lit);
            gl.uniform1f(UP.u_lk, kickE * Math.min(1.3, K));
            gl.uniform1f(UP.u_chorus, cur?.chorus ? 1 : 0);
            gl.uniform3f(UP.u_jA, palArr[0], palArr[1], palArr[2]);
            gl.uniform3f(UP.u_jB, palArr[3], palArr[4], palArr[5]);
            gl.uniform3f(UP.u_cream, 0.92, 0.9, 0.86);
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, lyrTex[cur ? cur.slot : 1 - prev.slot].texture);
            gl.uniform1i(UP.u_l0, 2);
            gl.activeTexture(gl.TEXTURE3);
            gl.bindTexture(gl.TEXTURE_2D, lyrTex[prev ? prev.slot : cur.slot].texture);
            gl.uniform1i(UP.u_l1, 3);
            gl.activeTexture(gl.TEXTURE0);
          }
          G.drawFullscreen();
          first = false;
        },

        dispose() {
          if (pp) pp.dispose();
          if (small) small.dispose();
          for (const tex of lyrTex) tex.dispose();
          pp = null;
          small = null;
        },
      };
    },
  });
})();
