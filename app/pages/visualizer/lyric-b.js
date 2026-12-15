// Lyric line state shared by Ink, Topography and Kaleidoscope (§285): which line shows, which words were just
// sung (lyric timer), the chorus hook moment and beat words for untimed lyrics. Each line is rasterised once
// into an opaque canvas a design uploads as a texture: R crisp glyphs, G word boxes ((index + 1) * 15), B soft blur.
(function (root) {
  'use strict';
  const MAXW = 16;
  const NONE = [];
  const bare = text => String(text || '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

  // opts: { width, height, family, style, weight, upper, tracking, blur, maxSize }
  function create(ctx, opts) {
    const CW = opts.width || 2048, CH = opts.height || 512;
    const canvases = [ctx.createCanvas(CW, CH), ctx.createCanvas(CW, CH)];
    const g2 = canvases.map(c => c.getContext('2d'));
    const timer = root.EpochVizLyricTimer?.createTimer({ onsets: false });
    const firedAt = new Float64Array(MAXW);
    let chorusDone = false, beatLine = null, beatN = 0, lastBeat = -9;
    const S = {
      on: false, changed: false, seeked: false, cur: null, prev: null, fired: NONE, hookAt: -9,
      lit: new Float32Array(MAXW).fill(-1), canvases, aspect: CW / CH, step, MAXW,
    };

    function font(size) { return `${opts.style || ''} ${opts.weight || 700} ${size}px ${opts.family}`; }

    // Wrap into at most three centred rows at the largest size that fits; returns word boxes in GL uv (y up).
    function render(slot, words) {
      const g = g2[slot];
      const texts = words.map(w => (opts.upper ? String(w.text).toUpperCase() : String(w.text)));
      g.filter = 'none';
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#000';
      g.fillRect(0, 0, CW, CH);
      g.font = font(100);
      g.letterSpacing = `${(opts.tracking || 0) * 100}px`;
      const w100 = texts.map(text => g.measureText(text).width);
      let s = CH * (opts.maxSize || 0.36), rows;
      for (; s > 8; s *= 0.94) {
        const space = s * 0.34, lineH = s * 1.2;
        rows = [[]];
        let x = 0;
        texts.forEach((text, i) => {
          const w = (w100[i] * s) / 100;
          if (x && x + space + w > CW * 0.96) { rows.push([]); x = 0; }
          if (x) x += space;
          rows.at(-1).push({ i, x, w });
          x += w;
        });
        const widest = Math.max(...rows.map(r => r.at(-1).x + r.at(-1).w));
        if (rows.length <= 3 && rows.length * lineH <= CH * 0.96 && widest <= CW * 0.96) break;
      }
      const lineH = s * 1.2, pad = s * 0.17, top = (CH - rows.length * lineH) / 2;
      const boxes = new Float32Array(MAXW * 4);
      g.globalCompositeOperation = 'lighter';
      g.textBaseline = 'middle';
      g.font = font(s);
      g.letterSpacing = `${(opts.tracking || 0) * s}px`;
      const place = (fn) => rows.forEach((row, r) => {
        const span = row.at(-1).x + row.at(-1).w, x0 = (CW - span) / 2, y = top + r * lineH;
        for (const item of row) if (item.i < MAXW) fn(item, x0 + item.x, y);
      });
      place(({ i, w }, x, y) => {
        g.fillStyle = `rgb(0,${(i + 1) * 15},0)`;
        g.fillRect(x - pad, y + 2, w + pad * 2, lineH - 4);
        boxes.set([(x - pad) / CW, 1 - (y + lineH) / CH, (w + pad * 2) / CW, lineH / CH], i * 4);
      });
      g.filter = `blur(${Math.max(2, s * (opts.blur || 0.12))}px)`;
      g.fillStyle = 'rgb(0,0,255)';
      place(({ i }, x, y) => g.fillText(texts[i], x, y + lineH / 2));
      g.filter = 'none';
      g.fillStyle = 'rgb(255,0,0)';
      place(({ i }, x, y) => g.fillText(texts[i], x, y + lineH / 2));
      return { boxes, size: s / CH, rows: rows.length };
    }

    function retire(t) {
      if (S.cur) { S.prev = S.cur; S.prev.died = t; }
      S.cur = null;
    }

    function step(audio, t, suspended = false) {
      const lyr = ctx.lyrics;
      const on = !!(!suspended && timer && lyr && lyr.enabled && (ctx.mode === 'full' || ctx.mode === 'alone'));
      S.changed = S.seeked = false;
      S.fired = NONE;
      if (!on || ctx.lyricsChanged) {
        if (S.on) { S.cur = S.prev = null; beatLine = null; chorusDone = false; S.hookAt = -9; timer.reset(); }
        S.on = false;
        lastBeat = -9;
        if (!on) return false;
      }
      S.on = true;
      let line = null;
      if (lyr.mode === 'synced') {
        beatLine = null;
        line = lyr.line?.words?.length ? lyr.line : null;
      } else {
        // Untimed lyrics: now and then a strong kick lifts one ranked word (favouring the top of the list).
        if (beatLine && t > beatLine.until) beatLine = null;
        const ranked = lyr.words || NONE;
        if (!beatLine && ranked.length && audio.kick?.hit && audio.kick.strength > 0.45 && t - lastBeat > 3.2) {
          const text = ranked[Math.floor(Math.pow(ctx.rand(), 1.4) * Math.min(8, ranked.length))];
          beatLine = { id: 'beat:' + ++beatN, at: 0, from: t, until: t + 2.6, wordSync: true, chorus: false,
            words: [{ text: String(text).slice(0, 14), at: 0, content: true }] };
          lastBeat = t;
        }
        if (beatLine) beatLine.at = t - beatLine.from;
        line = beatLine;
      }
      const id = line ? line.id : null;
      if (id !== (S.cur ? S.cur.id : null)) {
        retire(t);
        if (line) {
          const slot = S.prev ? 1 - S.prev.slot : 0;
          const words = line.words.slice(0, MAXW);
          let hookIdx = -1;
          if (!line.chorus) chorusDone = false;
          else if (!chorusDone) {
            // The song's top-ranked hook word that this chorus line contains lands big once per chorus block.
            for (const hook of lyr.hook || NONE) {
              hookIdx = words.findIndex(w => bare(w.text) === bare(hook));
              if (hookIdx >= 0) { chorusDone = true; break; }
            }
          }
          // hookDue: when the hook word will be sung, so a design can start building it early.
          const hookDue = hookIdx >= 0 ? t + words[hookIdx].at - (line.at || 0) : -9;
          const offset = lyr.mode === 'synced' ? root.EpochVizLyricTimer.entranceOffset(line) : 0;
          if (S.prev) S.prev.died = Math.min(S.prev.died, t - offset);
          S.cur = { id, slot, born: t - offset, died: 0, chorus: !!line.chorus, n: words.length, hookIdx, hookDue, ...render(slot, words) };
          S.changed = true;
        }
        firedAt.fill(-1e9);
      }
      const res = timer.step(line, audio);
      if (S.cur) {
        S.seeked = res.changed && !S.changed;
        if (S.seeked) {
          firedAt.fill(-1e9);
          S.hookAt = -9;
          if (S.cur.hookIdx >= 0) S.cur.hookDue = t + line.words[S.cur.hookIdx].at - line.at;
        }
        for (const i of res.fired) if (i < MAXW) { firedAt[i] = t; if (i === S.cur.hookIdx) S.hookAt = t; }
        if (res.changed) res.litAt.forEach((at, i) => { if (i < MAXW && Number.isFinite(at) && firedAt[i] < 0) firedAt[i] = t - 1; });
        S.fired = res.fired;
      }
      for (let i = 0; i < MAXW; i++) S.lit[i] = firedAt[i] > -1e8 ? t - firedAt[i] : -1;
      return true;
    }
    return S;
  }

  root.EpochVizLyricB = { create, MAXW };
})(typeof globalThis !== 'undefined' ? globalThis : this);
