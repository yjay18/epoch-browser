// Shared lyric reading for Vinyl and Liquid metal (§285): the current synced line, which words were just sung
// (on the common lyric timer clock), the chorus hook word once per chorus block, and paced untimed words.
(function (root) {
  'use strict';
  const bare = text => String(text || '').replace(/'/g, '');

  function createTrack(ctx) {
    const timer = root.EpochVizLyricTimer?.createTimer({ onsets: false });
    const state = { on: false, line: null, changed: false, seeked: false, lead: 0, fired: [], litAt: [], hook: -1, hookFired: false, word: null };
    const none = [];
    let lineId, chorusDone = false, wordAt = -9, lastWord = '', seed = 0;

    // Call once per frame; returns the same object every time (no per-frame allocations while lyrics are off).
    function step(audio, t) {
      const lyr = ctx.lyrics;
      const on = !!(lyr && lyr.enabled && timer && (ctx.mode === 'full' || ctx.mode === 'alone'));
      state.changed = state.seeked = false; state.lead = 0; state.hookFired = false; state.word = null;
      if (ctx.lyricsChanged) {
        lineId = undefined;
        state.line = null; state.hook = -1;
        wordAt = -9; lastWord = ''; chorusDone = false;
        timer?.reset();
      }
      if (!on) {
        if (state.on || state.line) { state.on = false; state.line = null; state.changed = true; chorusDone = false; lineId = undefined; timer?.step(null, audio); }
        state.fired = none;
        return state;
      }
      state.on = true;
      const line = lyr.mode === 'synced' && lyr.line?.words?.length ? lyr.line : null;
      if (line?.id !== lineId) {
        lineId = line?.id;
        state.line = line;
        state.changed = true;
        if (line) state.lead = root.EpochVizLyricTimer.entranceOffset(line);
        state.hook = -1;
        if (line && !line.chorus) chorusDone = false;
        if (line && line.chorus && !chorusDone) {
          // The song's strongest hook word (the list is ranked) that this line sings.
          const texts = line.words.map(word => bare(word.text));
          for (const hook of lyr.hook || []) if ((state.hook = texts.indexOf(bare(hook))) >= 0) break;
          if (state.hook >= 0) chorusDone = true;
        }
      } else if (line) state.line = line;
      const result = timer.step(line, audio);
      state.seeked = !!line && result.changed && !state.changed;
      state.fired = result.fired;
      state.litAt = result.litAt;
      if (line && state.hook >= 0 && result.fired.includes(state.hook)) state.hookFired = true;
      // Untimed lyrics: a ranked word now and then on a strong beat.
      if (!line && lyr.mode !== 'synced' && lyr.words?.length && t - wordAt > 2.4 &&
          ((audio.kick?.hit && audio.kick.strength > 0.45) || audio.drop || (audio.beat && t - wordAt > 4))) {
        const pool = Math.min(lyr.words.length, 8);
        seed = (seed * 9301 + 49297) % 233280;
        let pick = bare(lyr.words[Math.floor(Math.pow(seed / 233280, 1.4) * pool)]).slice(0, 14);
        if (pick === lastWord && pool > 1) pick = bare(lyr.words[(lyr.words.indexOf(pick) + 1) % pool]).slice(0, 14);
        if (pick) { state.word = pick; lastWord = pick; wordAt = t; }
      }
      return state;
    }
    // The groove and metal use different base brightness. Restore their actual drawing
    // buffers on a seek, including the still-unsung suffix, without uploading new textures.
    function restoreWords(brightness, flashes, base) {
      flashes.fill(0);
      for (let i = 0; i < brightness.length; i++) {
        brightness[i] = Number.isFinite(state.litAt[i]) ? 1 : base;
      }
    }
    return { step, bare, restoreWords };
  }

  root.EpochVizLyricC = { createTrack };
})(typeof globalThis !== 'undefined' ? globalThis : this);
