// Invented synced lyrics for fixed-clock screenshots (`?shots=1&lyrics=fixture`): the state a design reads from
// ctx.lyrics at a given second, shaped like visualizer-lyrics.js snapshot(). No real song text.
(function (root) {
  'use strict';
  const SMALL = new Set(['we', 'the', 'of', 'a', 'in', 'on', 'are', 'to', 'and', 'my']);
  const LINES = [
    [1.0, 4.4, 'Neon rivers running through the night'],
    [4.6, 8.0, 'We chase the echo of a distant light'],
    [8.4, 11.6, 'Hold on, we are glowing', true, true],
    [11.8, 15.0, 'Hold on, we are glowing, glowing', true],
    [15.4, 19.0, 'Every heartbeat paints the sky in gold']
  ].map(([t, end, text, chorus = false, start = false]) => {
    const raw = text.split(' ');
    const span = (end - t) * 0.8;
    const words = raw.map((word, i) => {
      const clean = word.replace(/[^a-z']/gi, '').toLowerCase();
      return { text: clean, at: Math.round((i / raw.length) * span * 1000) / 1000, content: clean.length > 3 && !SMALL.has(clean) };
    });
    return { t, end, text, chorus, start, words };
  });
  const HOOK = ['glowing', 'hold'];
  const WORDS = ['glowing', 'hold', 'light', 'neon', 'rivers', 'night', 'heartbeat', 'gold', 'echo', 'distant'];
  // The line a design would see at `time`: the next line shows 0.35 s early, like the live snapshot.
  function state(time) {
    let index = -1;
    for (let i = 0; i < LINES.length; i++) if (LINES[i].t - 0.35 <= time) index = i;
    const entry = index >= 0 && time < LINES[index].end ? LINES[index] : null;
    return {
      enabled: true, status: '', words: WORDS, latest: [], mode: 'synced', hook: HOOK, sync: 'synced', progress: 0,
      resync: false, offset: 0, align: 0, rate: 1, paused: false,
      line: entry && { id: 'fixture:' + (index + 1), at: time - entry.t, chorus: entry.chorus, start: entry.start,
        wordSync: true, words: entry.words }
    };
  }
  root.EpochVizLyricFixture = { state, LINES, HOOK };
})(typeof globalThis !== 'undefined' ? globalThis : this);
