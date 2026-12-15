// Pure word-timing alignment for line-only synced lyrics (classic script + Node module).
(function (root) {
  'use strict';

  const WINDOW_S = 0.15;
  const MIN_SPACING_S = 0.09;

  function syllableCount(word) {
    const clean = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
    if (!clean) return 1;
    if (clean.length <= 3) return 1;
    const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const groups = trimmed.match(/[aeiouy]+/g);
    return Math.max(1, groups ? groups.length : 1);
  }

  // Compute syllable-weighted expected onset offsets (seconds from line start) for a line's words.
  function expectedTimes(words, lineDuration) {
    const n = Array.isArray(words) ? words.length : 0;
    if (!n) return [];
    const weights = new Array(n);
    let totalWeight = 0;
    let totalSyllables = 0;
    for (let i = 0; i < n; i++) {
      const text = typeof words[i] === 'string' ? words[i] : words[i]?.text || '';
      const syl = syllableCount(text);
      totalSyllables += syl;
      weights[i] = syl + 0.25;
      totalWeight += weights[i];
    }
    const rawDur = Number.isFinite(lineDuration) && lineDuration > 0 ? lineDuration : 4;
    const naturalCap = Math.max(1.0, totalSyllables * 0.65);
    const span = Math.max(0.15, Math.min(rawDur * 0.85, naturalCap, 6.5));
    const times = new Array(n);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      times[i] = totalWeight > 0 ? (acc / totalWeight) * span : 0;
      acc += weights[i];
    }
    return times;
  }

  function isVocalSignal(signal) {
    if (signal === true) return { hit: true, strength: 1 };
    if (!signal || typeof signal !== 'object') return { hit: false, strength: 0 };
    const hit = !!(signal.vocal?.hit ?? signal.vocal === true);
    if (!hit) return { hit: false, strength: 0 };
    const strength = Number.isFinite(signal.vocal?.strength) ? signal.vocal.strength : 1;
    // Defensive guard if a drum-only signal is passed directly alongside a weak vocal flag.
    const drum = !!(signal.kick?.hit || signal.snare?.hit || signal.hat?.hit);
    if (drum && strength < 0.5) return { hit: false, strength: 0 };
    return { hit: true, strength };
  }

  function createTimer(opts) {
    const windowS = opts?.windowS ?? WINDOW_S;
    const minSpacingS = opts?.minSpacingS ?? MIN_SPACING_S;
    // Measured on a real pop mix, onset snapping moved words further from the sung times than the estimate
    // (median 122 ms vs 83 ms), so callers can time line-only words by their expected times alone.
    const useOnsets = opts?.onsets !== false;
    let lineId = null;
    let prevAt = -Infinity;
    let nextIdx = 0;
    let lastFireAt = -Infinity;
    let litAt = [];
    let vocalHitsInLine = 0;
    let missedInLine = 0;
    let buriedLines = 0;
    let hadLine = false;

    function resetLine(line) {
      if (hadLine) {
        if (vocalHitsInLine === 0 && missedInLine > 0) buriedLines++;
        else if (vocalHitsInLine > 0) buriedLines = 0;
      }
      lineId = line?.id ?? null;
      prevAt = line ? line.at : -Infinity;
      nextIdx = 0;
      lastFireAt = -Infinity;
      vocalHitsInLine = 0;
      missedInLine = 0;
      hadLine = !!line;
      const words = line?.words || [];
      litAt = new Array(words.length).fill(NaN);
      if (!line || !words.length) return;
      // Mid-line seek: pre-light words whose window has already passed so they don't burst-fire.
      const cut = line.wordSync || !useOnsets ? line.at - 0.01 : line.at - windowS;
      while (nextIdx < words.length && words[nextIdx].at < cut) {
        litAt[nextIdx] = words[nextIdx].at;
        lastFireAt = words[nextIdx].at;
        nextIdx++;
      }
    }

    function step(line, signal) {
      const fired = [];
      if (!line || !Array.isArray(line.words) || !line.words.length) {
        const changed = lineId !== null;
        if (changed) resetLine(null);
        return { lineId: null, changed, fired, litAt };
      }
      // A seek can stay inside the same line. Rebuild the sung prefix in either direction
      // without emitting the skipped words as a chord of simultaneous accents.
      const changed = line.id !== lineId || line.at < prevAt - 0.15 || line.at > prevAt + 0.65;
      if (changed) resetLine(line);

      const t = line.at;
      const words = line.words;

      if (line.wordSync) {
        // Exact LRCLIB/Lyricsfile word timings ignore vocal onsets.
        while (nextIdx < words.length && words[nextIdx].at <= t + 0.008) {
          litAt[nextIdx] = t;
          lastFireAt = t;
          fired.push(nextIdx);
          nextIdx++;
        }
        prevAt = t;
        return { lineId, changed, fired, litAt };
      }

      const onset = useOnsets ? isVocalSignal(signal) : { hit: false, strength: 0 };

      // 1. Force-fire any word whose acceptance deadline has passed (or buried-vocal fallback).
      while (nextIdx < words.length) {
        const expected = words[nextIdx].at;
        const buried = vocalHitsInLine === 0 && (missedInLine >= 1 || buriedLines >= 1);
        const deadline = !useOnsets ? expected : buried
          ? (missedInLine >= 1 ? expected : expected + 0.06)
          : expected + windowS;
        if (t >= deadline && (lastFireAt === -Infinity || t >= lastFireAt + minSpacingS * 0.5)) {
          litAt[nextIdx] = t;
          lastFireAt = t;
          missedInLine++;
          fired.push(nextIdx);
          nextIdx++;
        } else {
          break;
        }
      }

      // 2. Fire the next pending word if a usable vocal onset lands inside its acceptance window.
      if (onset.hit && nextIdx < words.length) {
        const expected = words[nextIdx].at;
        const earlyMargin = onset.strength >= 0.35 ? windowS : windowS * 0.8;
        const inWindow = t >= expected - earlyMargin && t <= expected + windowS;
        const spaced = lastFireAt === -Infinity || t >= lastFireAt + minSpacingS;
        // Prefer the word whose expected time is closest so an onset for word k+1 doesn't pull word k early.
        const nextWord = words[nextIdx + 1];
        const closerToNext = nextWord && t < expected && Math.abs(t - nextWord.at) < Math.abs(t - expected);
        if (inWindow && spaced && !closerToNext) {
          litAt[nextIdx] = t;
          lastFireAt = t;
          vocalHitsInLine++;
          missedInLine = 0;
          buriedLines = 0;
          fired.push(nextIdx);
          nextIdx++;
        }
      }

      prevAt = t;
      return { lineId, changed, fired, litAt };
    }

    return {
      step,
      reset() {
        lineId = null;
        prevAt = -Infinity;
        nextIdx = 0;
        lastFireAt = -Infinity;
        litAt = [];
        vocalHitsInLine = 0;
        missedInLine = 0;
        buriedLines = 0;
        hadLine = false;
      },
      get litAt() { return litAt; },
    };
  }

  // Match visualizer-lyrics' 350 ms preview. If a tight preceding line, a seek or a newly
  // opened view missed part of that preview, start its entrance partway through.
  function entranceOffset(line) {
    const lead = 0.35;
    return Math.max(0, Math.min(lead, lead + (line?.at ?? -lead) - (line?.words?.[0]?.at ?? 0)));
  }

  const api = { syllableCount, expectedTimes, createTimer, entranceOffset, WINDOW_S, MIN_SPACING_S };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EpochVizLyricTimer = api;

  if (typeof require === 'function' && typeof module === 'object' && require.main === module) {
    const assert = require('node:assert/strict');

    // 1. Syllable counts and syllable-weighted spacing (longer words take longer).
    assert.equal(syllableCount('i'), 1);
    assert.equal(syllableCount("can't"), 1);
    assert.equal(syllableCount('shining'), 2);
    assert.equal(syllableCount('forever'), 3);
    assert.equal(syllableCount('celebration'), 4);
    const spaced = expectedTimes(['i', 'believe', 'celebration', 'now'], 4.0);
    assert.equal(spaced[0], 0);
    const d0 = spaced[1] - spaced[0];
    const d1 = spaced[2] - spaced[1];
    const d2 = spaced[3] - spaced[2];
    assert.ok(d2 > d1 && d1 > d0, `longer words must take longer: ${d0.toFixed(3)}, ${d1.toFixed(3)}, ${d2.toFixed(3)}`);

    // 2. Synthetic vocal onset stream with jittered word onsets + drum-only false onsets.
    const wordsText = ['silver', 'skyline', 'burning', 'brightly', 'tonight'];
    const exp = expectedTimes(wordsText, 3.6);
    const jitter = [0.07, -0.09, 0.11, -0.06, 0.08];
    const trueOnsets = exp.map((e, i) => Math.max(i === 0 ? -0.05 : 0, e + jitter[i]));
    const drumOnlyTimes = [0.18, 0.52, 0.95, 1.35, 1.80, 2.25, 2.70];
    const strayOutOfWindow = [-0.25, 3.30];
    const lineWords = wordsText.map((text, i) => ({ text, at: exp[i], content: true }));

    const timer = createTimer();
    const firedTimes = new Array(wordsText.length).fill(NaN);
    const dt = 1 / 60;
    let maxErr = 0;
    for (let frame = 0; frame <= 260; frame++) {
      const at = -0.35 + frame * dt;
      const vocalHit = trueOnsets.some(o => Math.abs(at - o) < dt * 0.51);
      const strayHit = strayOutOfWindow.some(o => Math.abs(at - o) < dt * 0.51);
      const drumHit = drumOnlyTimes.some(o => Math.abs(at - o) < dt * 0.51);
      const signal = {
        vocal: { hit: vocalHit || strayHit, strength: vocalHit ? 0.85 : 0.7 },
        kick: { hit: drumHit && !vocalHit, strength: drumHit ? 0.9 : 0 },
        snare: { hit: false, strength: 0 },
        hat: { hit: false, strength: 0 },
      };
      // Also feed weak drum-bleed false onset when drum hits alone
      if (drumHit && !vocalHit) {
        signal.vocal = { hit: true, strength: 0.25 };
      }
      const res = timer.step({ id: 'song:1', at, wordSync: false, words: lineWords }, signal);
      for (const idx of res.fired) firedTimes[idx] = at;
    }
    for (let i = 0; i < wordsText.length; i++) {
      assert.ok(Number.isFinite(firedTimes[i]), `word ${i} fired`);
      if (i > 0) assert.ok(firedTimes[i] >= firedTimes[i - 1] + MIN_SPACING_S - 1e-6, `word ${i} monotonic & spaced`);
      const err = Math.abs(firedTimes[i] - trueOnsets[i]);
      maxErr = Math.max(maxErr, err);
      assert.ok(err < 0.1, `word ${i} error ${err.toFixed(4)}s < 0.1s`);
    }

    // 3. Buried / missing vocals: falls back cleanly to syllable-weighted expected times.
    const buriedTimer = createTimer();
    let maxBuriedErr = 0;
    for (let l = 1; l <= 2; l++) {
      const bFired = new Array(wordsText.length).fill(NaN);
      for (let frame = 0; frame <= 260; frame++) {
        const at = -0.35 + frame * dt;
        const res = buriedTimer.step({ id: 'buried:' + l, at, wordSync: false, words: lineWords }, { vocal: { hit: false, strength: 0 } });
        for (const idx of res.fired) bFired[idx] = at;
      }
      for (let i = 0; i < wordsText.length; i++) {
        assert.ok(Number.isFinite(bFired[i]), `buried line ${l} word ${i} fired`);
        if (i > 0) assert.ok(bFired[i] > bFired[i - 1], `buried line ${l} word ${i} ordered`);
        // After word 0 detects missing vocals, remaining words land right on syllable-weighted times.
        const err = Math.abs(bFired[i] - exp[i]);
        if (i > 0) {
          maxBuriedErr = Math.max(maxBuriedErr, err);
          assert.ok(err < 0.05, `buried fallback word ${i} error ${err.toFixed(4)}s < 0.05s`);
        }
      }
    }

    // 4. Exact word-synced line ignores adversarial vocal onsets.
    const exactTimer = createTimer();
    const exactWords = [{ text: 'silver', at: 0.25, content: true }, { text: 'skyline', at: 0.90, content: true }];
    const exactFired = [NaN, NaN];
    for (let frame = 0; frame <= 120; frame++) {
      const at = -0.35 + frame * dt;
      // Fire vocal onset every single frame — must be ignored!
      const res = exactTimer.step({ id: 'exact:1', at, wordSync: true, words: exactWords }, { vocal: { hit: true, strength: 1 } });
      for (const idx of res.fired) exactFired[idx] = at;
    }
    assert.ok(Math.abs(exactFired[0] - 0.25) < 0.02, `exact word 0 landed at ${exactFired[0]}`);
    assert.ok(Math.abs(exactFired[1] - 0.90) < 0.02, `exact word 1 landed at ${exactFired[1]}`);

    for (const wordSync of [true, false]) {
      const cursor = createTimer({ onsets: false });
      const words = [0, 0.25, 0.5, 0.75].map(at => ({ text: 'glow', at }));
      const read = at => cursor.step({ id: 'seek', at, wordSync, words }, {});
      assert.deepEqual(read(0).fired, [0]);
      const forward = read(0.82);
      assert.ok(forward.changed);
      assert.deepEqual(forward.fired, []);
      assert.deepEqual(forward.litAt, words.map(w => w.at));
      const back = read(0.09);
      assert.ok(back.changed);
      assert.deepEqual(back.litAt.map(Number.isFinite), [true, false, false, false]);
      assert.deepEqual(read(0.26).fired, [1]);
      assert.deepEqual(read(0.26).fired, []);
    }
    assert.equal(entranceOffset({ at: -0.35 }), 0);
    assert.equal(entranceOffset({ at: 2 }), 0.35);
    assert.ok(Math.abs(entranceOffset({ at: 0.05, words: [{ at: 0.25 }] }) - 0.15) < 1e-6);

    // 5. Fast burst of onsets respects MIN_SPACING_S and never fires out of order.
    const burstTimer = createTimer();
    const tightWords = [
      { text: 'one', at: 0.0, content: false },
      { text: 'two', at: 0.05, content: false },
      { text: 'three', at: 0.10, content: true },
    ];
    const burstFired = [];
    for (let frame = 0; frame <= 60; frame++) {
      const at = frame * 0.01;
      const res = burstTimer.step({ id: 'burst:1', at, wordSync: false, words: tightWords }, { vocal: { hit: true, strength: 0.9 } });
      for (const idx of res.fired) burstFired.push({ idx, at });
    }
    assert.deepEqual(burstFired.map(x => x.idx), [0, 1, 2]);
    assert.ok(burstFired[1].at - burstFired[0].at >= MIN_SPACING_S * 0.5 - 1e-6);

    // 6. Expected-only mode ignores onsets and fires each word on its expected time.
    const plainTimer = createTimer({ onsets: false });
    const plainFired = [];
    for (let frame = 0; frame <= 260; frame++) {
      const at = -0.35 + frame * dt;
      const res = plainTimer.step({ id: 'plain:1', at, wordSync: false, words: lineWords }, { vocal: { hit: true, strength: 1 } });
      for (const idx of res.fired) plainFired[idx] = at;
    }
    exp.forEach((e, i) => assert.ok(Math.abs(plainFired[i] - e) < dt + 1e-6, `expected-only word ${i} at ${plainFired[i]} vs ${e}`));

    console.log(`lyric-timer self-check ok (max onset err ${(maxErr * 1000).toFixed(1)} ms, buried fallback err ${(maxBuriedErr * 1000).toFixed(1)} ms)`);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
