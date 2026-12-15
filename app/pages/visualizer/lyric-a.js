// Lyric material for Orbit, Constellation and Tunnel (§285): each line is rasterised once into a texture
// (R crisp letters, G word id, B soft glow) that the designs sample into their own particles, stars or rings.
(function (root) {
  'use strict';
  const MAXW = 16, TW = 2048, TH = 512, SW = 1024, SH = 256;
  const FONTS = {
    sans: '-apple-system, "SF Pro Display", system-ui, "Segoe UI", sans-serif',
    serif: '"New York", "Iowan Old Style", Georgia, serif'
  };
  const bare = text => String(text || '').replace(/'/g, '');

  // A clean, readable copy of the line on a dark halo; words light by uniform.
  const VS = `#version 300 es
uniform vec4 u_rect; uniform vec2 u_uv;
out vec2 v_uv;
void main(){
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_uv = vec2(mix(0.5 - u_uv.x * 0.5, 0.5 + u_uv.x * 0.5, p.x), mix(1.0 - u_uv.y, 1.0, p.y));
  gl_Position = vec4(u_rect.xy + (p * 2.0 - 1.0) * u_rect.zw, 0.0, 1.0);
}`;
  const FS = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform sampler2D u_tex; uniform float u_show[16], u_lit[16], u_flash[16]; uniform float u_pass, u_alpha;
uniform vec3 u_dim, u_on, u_glow;
void main(){
  vec3 s = texture(u_tex, v_uv).rgb;
  ivec2 sz = textureSize(u_tex, 0);
  int id = int(texelFetch(u_tex, ivec2(v_uv * vec2(sz)), 0).g * 255.0 / 8.0 + 0.5) - 1;
  if (id < 0 || id >= 16) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float show = u_show[id] * u_alpha, lit = u_lit[id], fl = u_flash[id];
  if (u_pass < 0.5) {
    // Let the penumbra cut through even a bright rail or flare, with no rectangular caption card.
    float shade = min(.98, smoothstep(.005, .205, s.b) * .93 + s.r * .08);
    o = vec4(vec3(shade * show * (2.0 - show)), 1.0);
    return;
  }
  vec3 c = mix(u_dim, u_on, lit) * s.r * (1.0 + 0.9 * fl) + u_glow * s.b * (0.12 + 0.5 * lit + 1.1 * fl);
  o = vec4(c * show, 1.0);
}`;

  function create(ctx, G, style) {
    const gl = G.gl;
    const family = FONTS[style.font] || FONTS.sans;
    const timer = root.EpochVizLyricTimer?.createTimer({ onsets: false });
    let prog = null, uni = null, vao = null, sample = null, sg = null;
    const pool = [];
    let cur = null, prev = null, chorusDone = false, lastUntimed = -9, untimedN = 0, wasOn = false;
    const fired = [];
    const show = new Float32Array(MAXW), lit = new Float32Array(MAXW), flash = new Float32Array(MAXW);

    function slotFor(id) {
      let slot = pool.find(s => s !== cur && s !== prev && s !== api.keep);
      if (!slot) {
        const canvas = ctx.createCanvas(TW, TH);
        const tex = G.createTexture();
        slot = { canvas, g: canvas.getContext('2d'), tex, words: [], lit: new Float32Array(MAXW) };
        pool.push(slot);
      }
      // `cache` holds what a design derives from the raster (points, stars); it dies with the line.
      slot.id = id; slot.bits = null; slot.cache = {}; slot.gone = Infinity; slot.captionBorn = undefined; slot.hook = -1; slot.lit.fill(-1);
      return slot;
    }

    // Layout: centred rows that fit the texture; content words are bolder.
    function raster(slot, words, opts) {
      const g = slot.g;
      let size = opts.size || style.size || 100;
      const weight = style.weight || 500, bold = style.bold || 700, italic = style.italic ? 'italic ' : '';
      const maxRows = opts.rows || style.rows || 3, pad = 30;
      let rows;
      for (let tries = 0; tries < 12; tries++) {
        rows = [[]];
        let x = 0;
        const gap = size * 0.34;
        for (let i = 0; i < words.length; i++) {
          g.font = `${italic}${words[i].content ? bold : weight} ${size}px ${family}`;
          const w = g.measureText(words[i].text).width;
          if (x && x + w > TW - pad * 2) { rows.push([]); x = 0; }
          rows.at(-1).push({ i, w, x });
          x += w + gap;
        }
        const rowH = size * 1.28;
        if (rows.length <= maxRows && rows.length * rowH + pad * 2 <= TH && rows.every(r => r.at(-1).x + r.at(-1).w <= TW - pad * 2)) break;
        size *= 0.88;
      }
      const rowH = size * 1.28, usedH = Math.min(TH, Math.ceil(rows.length * rowH + pad * 2));
      g.globalCompositeOperation = 'source-over';
      g.filter = 'none';
      g.fillStyle = '#000';
      g.fillRect(0, 0, TW, TH);
      g.textBaseline = 'middle';
      slot.words = [];
      let usedW = 0;
      rows.forEach((row, r) => {
        const span = row.at(-1).x + row.at(-1).w;
        usedW = Math.max(usedW, span);
        const left = (TW - span) / 2, cy = pad + rowH * (r + 0.5);
        row.forEach((item, k) => {
          const x0 = left + item.x, x1 = x0 + item.w;
          const a = k ? (left + row[k - 1].x + row[k - 1].w + x0) / 2 : 0;
          const b = k < row.length - 1 ? (x1 + left + row[k + 1].x) / 2 : TW;
          const id = Math.min(item.i, MAXW - 1);
          g.fillStyle = `rgb(0,${(id + 1) * 8},0)`;
          g.fillRect(Math.floor(a), Math.floor(cy - rowH / 2), Math.ceil(b - a), Math.ceil(rowH));
          slot.words[item.i] = { text: words[item.i].text, content: words[item.i].content, x0, x1, y0: cy - size * 0.5, y1: cy + size * 0.5, cx: (x0 + x1) / 2, cy, row: r };
        });
      });
      g.globalCompositeOperation = 'lighter';
      for (const [color, blur] of [['#00f', size * 0.16], ['#f00', 0]]) {
        g.filter = blur ? `blur(${blur}px)` : 'none';
        g.fillStyle = color;
        for (const word of slot.words) {
          g.font = `${italic}${word.content ? bold : weight} ${size}px ${family}`;
          g.fillText(word.text, word.x0, word.cy);
        }
      }
      g.filter = 'none';
      g.globalCompositeOperation = 'source-over';
      Object.assign(slot, { n: words.length, size, rowH, usedW: usedW + pad * 2, usedH, rows: rows.length });
      gl.bindTexture(gl.TEXTURE_2D, slot.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, slot.canvas);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return slot;
    }

    // The raster read back at half size (RGBA bytes, SW x SH), once per line.
    function bitmap(slot) {
      if (slot.bits) return slot.bits;
      if (!sample) { sample = ctx.createCanvas(SW, SH); sg = sample.getContext('2d', { willReadFrequently: true }); sg.imageSmoothingEnabled = false; }
      sg.drawImage(slot.canvas, 0, 0, SW, SH);
      slot.bits = sg.getImageData(0, 0, SW, SH).data;
      return slot.bits;
    }
    // Sample units -> row heights, centred, y up.
    const ux = (slot, x) => (x * (TW / SW) - TW / 2) / slot.rowH;
    const uy = (slot, y) => (slot.usedH / 2 - y * (TH / SH)) / slot.rowH;

    // Letter points, jittered off the pixel grid and thinned at random: [x, y, word, coverage] per point.
    function points(slot, step, max) {
      const key = 'pts' + step + ':' + max;
      if (slot.cache[key]) return slot.cache[key];
      const d = bitmap(slot), rand = ctx.rand, out = [];
      const yEnd = Math.min(SH, Math.ceil(slot.usedH * SH / TH));
      for (let y = 0; y < yEnd; y += step) for (let x = 0; x < SW; x += step) {
        const jx = Math.min(SW - 1, x + ((rand() * step) | 0)), jy = Math.min(SH - 1, y + ((rand() * step) | 0));
        const o = (jy * SW + jx) * 4;
        if (d[o] < 120) continue;
        const id = Math.round(d[o + 1] / 8) - 1;
        if (id < 0) continue;
        out.push(ux(slot, jx + rand()), uy(slot, jy + rand()), id, d[o] / 255);
      }
      let n = out.length / 4;
      // a random subset reads as particles; an even stride would leave the grid visible
      for (let i = n - 1; i > 0 && n > max; i--) {
        const j = (rand() * (i + 1)) | 0;
        for (let c = 0; c < 4; c++) { const v = out[i * 4 + c]; out[i * 4 + c] = out[j * 4 + c]; out[j * 4 + c] = v; }
      }
      n = Math.min(n, max);
      return (slot.cache[key] = new Float32Array(out.slice(0, n * 4)));
    }

    function retire(t) {
      if (cur) { cur.gone = t; prev = cur; }
      cur = null;
    }

    const api = {
      keep: null,
      get cur() { return cur; },
      get prev() { return prev; },
      get fired() { return fired; },
      active: false,
      raster, points, bitmap, ux, uy, SW, SH,
      // One word on its own slot (a hook figure); kept until replaced.
      word(text) {
        if (api.keep && api.keep.text === text) return api.keep;
        api.keep = null;
        const slot = slotFor('word:' + text);
        raster(slot, [{ text, content: true }], { rows: 1, size: 200 });
        slot.text = text;
        api.keep = slot;
        return slot;
      },
      frame(t, audio) {
        fired.length = 0;
        const L = ctx.lyrics;
        const on = !!(L?.enabled && (ctx.mode === 'full' || ctx.mode === 'alone'));
        api.active = on;
        if (ctx.lyricsChanged) {
          cur = prev = api.keep = null;
          chorusDone = false;
          lastUntimed = -9;
          timer?.reset();
        }
        if (prev && t - prev.gone > 3) prev = null;
        if (!on) {
          // off costs nothing per frame: the timer only hears about it once
          cur = prev = null; chorusDone = false;
          if (wasOn) timer?.step(null, audio);
          wasOn = false;
          return api;
        }
        wasOn = true;
        const synced = L.mode === 'synced';
        const line = synced && L.line?.words?.length ? L.line : null;
        if (synced) {
          if (line?.id !== cur?.id) {
            retire(t);
            if (line) {
              cur = raster(slotFor(line.id), line.words.map(w => ({ text: w.text, content: w.content })), {});
              cur.captionBorn = t - root.EpochVizLyricTimer.entranceOffset(line);
              cur.born = t; cur.chorus = !!line.chorus; cur.untimed = false;
              cur.at = line.words.map(w => w.at);
              if (!line.chorus) chorusDone = false;
              else if (!chorusDone) {
                // the best-ranked hook word in the line gets the moment
                const texts = line.words.map(w => bare(w.text));
                const best = (L.hook || []).map(bare).find(h => texts.includes(h));
                cur.hook = best ? texts.indexOf(best) : -1;
                if (cur.hook >= 0) chorusDone = true;
              }
            }
          }
          if (cur) cur.atRef = line.at - t;
          if (timer) {
            const res = timer.step(line, audio);
            if (cur) for (let i = 0; i < cur.n && i < MAXW; i++) {
              // a seek back within the line un-sings the words after it
              if (!Number.isFinite(res.litAt[i])) { if (res.changed) cur.lit[i] = -1; continue; }
              if (cur.lit[i] >= 0) continue;
              const now = res.fired.includes(i);
              cur.lit[i] = now ? t : Math.max(0, t - 1);
              if (now) fired.push(i);
            }
          }
        } else {
          // Untimed lyrics: a ranked word now and then on a strong beat.
          if (cur && !cur.untimed) retire(t);
          if (cur && t - cur.born > 2.6) retire(t);
          const strong = audio.kick?.hit && audio.kick.strength > 0.5 || audio.drop;
          if (!cur && strong && t - lastUntimed > 3.4 && L.words?.length) {
            const n = Math.min(L.words.length, 8);
            const text = String(L.words[Math.floor(Math.pow(ctx.rand(), 1.4) * n)]).slice(0, 14);
            lastUntimed = t;
            cur = raster(slotFor('untimed:' + untimedN++), [{ text, content: true }], { rows: 1 });
            cur.born = t; cur.chorus = false; cur.untimed = true; cur.at = [0.35];
          }
          if (cur) {
            cur.atRef = -cur.born;
            if (cur.lit[0] < 0 && t - cur.born >= 0.35) { cur.lit[0] = t; fired.push(0); }
          }
        }
        return api;
      },
      // Seconds into the line for a slot (keeps running after the line leaves).
      lineAt(slot, t) { return t + slot.atRef; },
      litAmount(slot, i, t) { const at = slot.lit[i]; return at < 0 ? 0 : Math.min(1, (t - at) * 8); },
      flashAmount(slot, i, t) { const at = slot.lit[i]; return at < 0 ? 0 : Math.exp(-(t - at) * 3.2); },
      // Draw the readable line: rect in NDC (centre x, y, row height). Colours are display-space rgb 0..1.
      drawText(slot, t, o) {
        if (!prog) {
          prog = G.createProgram(VS, FS);
          uni = {};
          for (const n of ['u_rect', 'u_uv', 'u_tex', 'u_show', 'u_lit', 'u_flash', 'u_pass', 'u_alpha', 'u_dim', 'u_on', 'u_glow']) uni[n] = gl.getUniformLocation(prog, n);
          vao = G.createVertexArray();
        }
        const W = o.W, H = o.H;
        const scale = Math.min(o.rowPx / slot.rowH, (W * (o.maxW || 0.9)) / slot.usedW);
        const hw = slot.usedW * scale / W, hh = slot.usedH * scale / H;
        // Keep the decorative trails on their longer clock. The reading line must fit the
        // preview even with sixteen words, or appear already formed on a seek.
        const born = slot.captionBorn ?? slot.born;
        const gone = slot.gone < Infinity ? Math.min(slot.gone, cur?.captionBorn ?? Infinity) : Infinity;
        const stagger = Math.min(0.016, 0.075 / Math.max(1, slot.n - 1));
        for (let i = 0; i < MAXW; i++) {
          const arrive = i < slot.n ? Math.min(1, Math.max(0, (t - born - i * stagger) / 0.19)) : 0;
          const leave = gone < Infinity ? Math.min(1, Math.max(0, 1 - (t - gone - Math.min(i * 0.006, 0.045)) / 0.26)) : 1;
          show[i] = arrive * arrive * (3 - 2 * arrive) * leave;
          lit[i] = i < slot.n ? api.litAmount(slot, i, t) : 0;
          flash[i] = i < slot.n ? api.flashAmount(slot, i, t) * (o.flash ?? 1) : 0;
        }
        // the leaving line lifts away by a row as the next one rises into place
        const up = gone < Infinity ? Math.min(1, (t - gone) / 0.31) : 0, inn = 1 - Math.min(1, (t - born) / 0.30);
        const rise = (1 - (1 - up) ** 3) * hh * 2.2 - inn * inn * Math.min(hh * 0.52, 0.05);
        gl.useProgram(prog);
        gl.uniform4f(uni.u_rect, o.x, Math.max(o.y, -0.94 + hh) + rise, hw, hh);
        gl.uniform2f(uni.u_uv, slot.usedW / TW, slot.usedH / TH);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, slot.tex);
        gl.uniform1i(uni.u_tex, 0);
        gl.uniform1fv(uni.u_show, show); gl.uniform1fv(uni.u_lit, lit); gl.uniform1fv(uni.u_flash, flash);
        gl.uniform1f(uni.u_alpha, o.alpha ?? 1);
        gl.uniform3fv(uni.u_dim, o.dim); gl.uniform3fv(uni.u_on, o.on); gl.uniform3fv(uni.u_glow, o.glow);
        gl.bindVertexArray(vao);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_COLOR);
        gl.uniform1f(uni.u_pass, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.uniform1f(uni.u_pass, 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
      }
    };
    return api;
  }

  root.EpochVizLyricA = { create, MAXW, TW, TH, bare };
})(typeof globalThis !== 'undefined' ? globalThis : this);
