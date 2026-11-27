// Parse and rank lyrics and query LRCLIB from the main process.
'use strict';
const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'youre', 'yours',
  'are', 'was', 'were', 'have', 'has', 'had', 'not', 'but', 'all', 'can', 'cant',
  'out', 'one', 'two', 'our', 'ours', 'who', 'whom', 'get', 'got', 'let', 'lets',
  'say', 'said', 'she', 'her', 'hers', 'him', 'his', 'its', 'they', 'them',
  'their', 'theirs', 'there', 'then', 'than', 'what', 'when', 'where', 'why',
  'how', 'will', 'would', 'could', 'should', 'just', 'like', 'from', 'into',
  'onto', 'over', 'under', 'been', 'being', 'very', 'some', 'more', 'most',
  'only', 'also', 'back', 'down', 'here', 'come', 'came', 'know', 'knew',
  'make', 'made', 'take', 'took', 'want', 'yeah', 'yea', 'yep', 'nah', 'ooh',
  'ooo', 'ahh', 'aah', 'hey', 'whoa', 'woah', 'uhh', 'hmm', 'mmm', 'lalala',
  'gonna', 'wanna', 'gotta', 'dont', 'doesnt', 'didnt', 'wont', 'isnt', 'arent',
  'wasnt', 'werent', 'ive', 'thats', 'theres', 'theyre', 'couldnt', 'wouldnt',
  'shouldnt', 'aint', 'cause', 'cuz', 'bout', 'right', 'well', 'now', 'too',
  'off', 'way', 'see', 'saw', 'look', 'keep', 'kept', 'tell', 'told', 'give',
  'gave', 'still', 'even', 'much', 'many', 'such', 'each', 'both', 'few',
  'own', 'same', 'other', 'through', 'about', 'after', 'before', 'between',
  'while', 'because', 'until', 'since', 'every', 'never', 'really', 'think',
  'thought', 'doing', 'done', 'does', 'did', 'going', 'goes', 'went', 'put',
  'she', 'hes', 'shes', 'weve', 'youve', 'youd', 'hed', 'shed', 'theyd',
  'ill', 'youll', 'hell', 'shell', 'theyll',
  'yes', 'nope', 'okay', 'alright', 'ohhh', 'yeahh', 'uhuh',
]);

function clean({ title = '', artist = '', album = '' }) {
  let track = title.trim();
  const split = /^(.+?)\s+[-–—]\s+(.+)$/.exec(track);
  const compact = value => value.toLowerCase().replace(/\s/g, '');
  if (split && (!artist.trim() || /(?:VEVO| - Topic)\s*$/i.test(artist) || compact(artist) === compact(split[1]))) {
    [, artist, track] = split;
  }
  artist = artist.trim().replace(/(?:\s*VEVO| - Topic| Official)$/i, '').trim();
  track = track.replace(/\([^()]*\)|\[[^\[\]]*\]/g, tag =>
    /\b(?:official|video|audio|lyrics?|visuali[sz]er|mv|hd|4k|remaster(?:ed)?|explicit|clean|feat\.|ft\.|featuring)\b/i.test(tag) ||
    /\b(?:feat|ft)\./i.test(tag) ? '' : tag);
  track = track.replace(/\s+(?:feat\.|ft\.|featuring\b).*$/i, '').replace(/\s{2,}/g, ' ').trim();
  return { track, artist, album: album.trim() };
}

function parseLrc(text) {
  const offset = Number(/\[offset:([+-]?\d+)\]/i.exec(text)?.[1] || 0) / 1000;
  const lines = [];
  for (const row of text.split(/\r?\n/)) {
    const stamps = /^(?:\[\d{2,}:\d{2}(?:\.\d{1,3})?\])+/.exec(row.trimStart());
    if (!stamps) continue;
    const lyric = row.trimStart().slice(stamps[0].length).trim();
    for (const [, min, sec, fraction = '0'] of stamps[0].matchAll(/\[(\d+):(\d{2})(?:\.(\d+))?\]/g)) {
      const t = Number(min) * 60 + Number(sec) + Number('0.' + fraction) - offset;
      if (Number(sec) < 60 && Number.isFinite(t)) lines.push({ t, text: lyric });
      if (lines.length === 2000) return lines.sort((a, b) => a.t - b.t);
    }
  }
  return lines.sort((a, b) => a.t - b.t);
}

function parseLyricsfile(yaml) {
  const lines = [];
  let active = false, line, word, indent;
  const done = item => !item || (Number.isFinite(item.t) && Number.isFinite(item.end) && item.end >= item.t);
  for (const row of yaml.split(/\r?\n/)) {
    if (!row.trim() || row.trimStart().startsWith('#')) continue;
    if (!active) {
      if (row.trim() === 'lines:') active = true;
      else if (!/^(?:version:|metadata:| +[\w-]+:)/.test(row)) return null;
      continue;
    }
    const item = /^( *)- text: *(.*)$/.exec(row);
    if (item) {
      if (!done(word || line)) return null;
      indent ??= item[1].length;
      let value = item[2];
      if (value.startsWith('"')) {
        try { value = JSON.parse(value); } catch { value = value.replace(/^"|"$/g, ''); }
      } else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/''/g, "'");
      if (typeof value !== 'string') return null;
      if (item[1].length === indent) {
        word = null;
        line = { text: value, words: [] };
        lines.push(line);
        if (lines.length > 2000) return null;
      } else if (line && done(line) && line.t !== undefined && line.nested === item[1].length) {
        word = { text: value };
        line.words.push(word);
      } else return null;
      continue;
    }
    const field = /^( +)(start_ms|end_ms|words): *(\d*) *$/.exec(row);
    if (!line || !field) return null;
    const [, spaces, name, value] = field;
    if (name === 'words' && !word && !value && done(line) && line.t !== undefined) {
      line.nested = spaces.length;
    } else {
      if (name === 'words' || !value || spaces.length !== (word ? line.nested : indent) + 2) return null;
      const target = word || line, key = name === 'start_ms' ? 't' : 'end';
      if (key in target) return null;
      target[key] = Number(value) / 1000;
    }
  }
  if (!lines.length || !done(word || line)) return null;
  return lines.map(({ nested, ...entry }) => entry).sort((a, b) => a.t - b.t);
}

const fold = value => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
// Apostrophes join contractions ("can't" → "cant"), matching the stopword list.
const tokens = value => fold(value).replace(/['\u2019]/g, '').match(/[a-z]+/g) || [];
const content = word => word.length >= 3 && !STOPWORDS.has(word);
function rank(words, count) {
  const scores = new Map();
  for (const word of words) if (content(word)) scores.set(word, (scores.get(word) || 0) + 1);
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, count).map(([word]) => word.slice(0, 12));
}

function analyse(lines) {
  const keys = lines.map(line => fold(line.text).replace(/[^a-z0-9]+/g, ' ').trim());
  const counts = new Map();
  for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  const all = [], repeated = [];
  let priorChorus = false;
  const analysed = lines.map((line, i) => {
    const key = keys[i], chorus = key.includes(' ') && counts.get(key) >= 2;
    const start = chorus && !priorChorus;
    if (line.text.trim()) priorChorus = chorus;
    const raw = tokens(line.text);
    for (const word of raw) {
      all.push(word);
      if (chorus) repeated.push(word);
    }
    // Lyricsfile splits some words into syllables ("clear", "ly "): join pieces that touch in the line text.
    const joined = [];
    let cursor = 0;
    for (const word of line.words || []) {
      const piece = word.text.trim(), at = piece ? line.text.indexOf(piece, cursor) : -1;
      const last = joined.at(-1);
      if (last && at > 0 && at === cursor && !/\s/.test(line.text[at - 1])) last.text += piece;
      else joined.push({ text: piece, t: word.t });
      if (at >= 0) cursor = at + piece.length;
    }
    const entries = joined.length ? joined.flatMap(word => tokens(word.text).map(text => ({ text, at: Math.max(0, word.t - line.t) })))
      : raw.map(text => ({ text }));
    let words = entries.filter(word => content(word.text));
    if (!words.length) words = entries.filter(word => word.text.length >= 2).sort((a, b) => b.text.length - a.text.length).slice(0, 1);
    const span = 0.85 * Math.min((lines[i + 1]?.t ?? line.t + 6) - line.t, 6);
    return { ...line, key, chorus, start, words: words.map((word, j) => ({
      text: word.text.slice(0, 12), at: word.at ?? j * span / words.length
    })) };
  });
  const words = rank(all, 24), hook = rank(repeated, 3);
  return { lines: analysed, hook: hook.length ? hook : words.slice(0, 3), words };
}

const FIELD_LIMIT = 256 * 1024, BODY_LIMIT = 1024 * 1024;
const cache = new Map();
let retryAt = 0, queue = Promise.resolve();
const sized = value => typeof value === 'string' && Buffer.byteLength(value) <= FIELD_LIMIT;

async function request(path, params, { base, fetch, userAgent, signal }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  const url = new URL('/api/' + path, base);
  url.search = new URLSearchParams(params);
  try {
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, controller.signal]), redirect: 'error',
      headers: { 'User-Agent': userAgent, Accept: 'application/json' }
    });
    if (response.status === 429 || response.status === 503) {
      // Edge rejections may omit Retry-After; never retry straight away.
      const seconds = Number(response.headers.get('retry-after'));
      const delay = (seconds > 0 ? seconds : response.status === 429 ? 60 : 5) * 1000;
      retryAt = Date.now() + delay * (1 + Math.random() * 0.3);
    }
    // null is a definite miss; undefined is a failure that must not be cached.
    if (response.status === 404) { await response.body?.cancel(); return null; }
    if (!response.ok || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '') ||
        Number(response.headers.get('content-length')) > BODY_LIMIT) {
      await response.body?.cancel();
      return undefined;
    }
    const reader = response.body?.getReader();
    if (!reader) return undefined;
    let bytes = 0;
    const chunks = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > BODY_LIMIT) { await reader.cancel(); return undefined; }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch { return undefined; }
  finally { clearTimeout(timeout); }
}

async function lookup(meta, options) {
  const result = await lookupRaw(meta, options);
  if (result.status !== 'none' || !meta.track || !options.base || !options.identify || options.signal?.aborted ||
      Date.now() < retryAt) return result;
  let match;
  try { match = await options.identify(meta, options.signal); } catch { return result; }
  if (!match || options.signal?.aborted) return result;
  return lookupRaw({ ...match, duration: meta.duration }, options);
}

function lookupRaw(meta, options) {
  const { track, artist, album, duration } = meta;
  const signal = options.signal || new AbortController().signal;
  // Music videos and album cuts of one song differ in length, and so do their timings.
  const key = JSON.stringify([options.base, track.toLowerCase(), artist.toLowerCase(), Math.round(duration) || 0]);
  const none = { status: 'none', duration: 0, lines: [], hook: [], words: [] };
  async function run() {
    if (!track || !options.base || signal.aborted) return none;
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const params = { track_name: track, artist_name: artist };
    const plans = [];
    if (artist && duration >= 1 && duration <= 3600) plans.push(['get', {
      ...params, ...(album ? { album_name: album } : {}), duration: Math.round(duration)
    }]);
    plans.push(['search', params]);
    if (artist) plans.push(['search', { q: artist + ' ' + track }]);
    let result = none, failed = false;
    for (const [path, query] of plans) {
      if (signal.aborted || Date.now() < retryAt) return none;
      const data = await request(path, query, { ...options, signal });
      if (signal.aborted || Date.now() < retryAt) return none;
      if (data === undefined) failed = true;
      const matches = (path === 'get' ? [data] : Array.isArray(data) ? data.slice(0, 20) : []).flatMap(record => {
        if (!record || typeof record !== 'object' || record.instrumental === true) return [];
        const synced = (record.hasWordSync === true && sized(record.lyricsfile) && parseLyricsfile(record.lyricsfile)) ||
          (sized(record.syncedLyrics) ? parseLrc(record.syncedLyrics) : []);
        const duration = Number.isFinite(record.duration) ? record.duration : 0;
        if (synced.some(line => line.text.trim())) return [{ status: 'synced', duration, lines: synced }];
        if (sized(record.plainLyrics) && record.plainLyrics.trim()) return [{ status: 'plain', duration,
          lines: record.plainLyrics.split(/\r?\n/).slice(0, 2000).map((text, t) => ({ text, t })) }];
        return [];
      });
      matches.sort((a, b) => Number(b.status === 'synced') - Number(a.status === 'synced') ||
        Math.abs(a.duration - duration) - Math.abs(b.duration - duration));
      if (matches.length) {
        result = { ...matches[0], ...analyse(matches[0].lines) };
        break;
      }
    }
    if (failed && result.status === 'none') return result;
    cache.set(key, result);
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    return result;
  }
  const pending = queue.then(run);
  queue = pending.catch(() => {});
  return pending;
}

module.exports = { STOPWORDS, clean, parseLrc, parseLyricsfile, analyse, lookup };

if (require.main === module) {
  const assert = require('node:assert/strict');
  async function test() {
    const cleaned = clean({ title: 'The Weeknd - Blinding Lights (Official Video)', artist: 'TheWeekndVEVO' });
    assert.deepEqual(cleaned, { track: 'Blinding Lights', artist: 'The Weeknd', album: '' });
    assert.equal(clean({ title: 'Blinding Lights', artist: 'The Weeknd - Topic' }).artist, 'The Weeknd');
    assert.equal(clean({ title: 'Levitating (feat. DaBaby)', artist: 'Dua Lipa' }).track, 'Levitating');
    assert.equal(clean({ title: 'Levitating', artist: 'Dua Lipa' }).track, 'Levitating');
    assert.equal(clean({ title: 'Song (Live Remix)', artist: 'Artist' }).track, 'Song (Live Remix)');
    const lines = parseLrc('[ar:Artist]\n[offset:+500]\n[01:20.00][00:12.34]Shíning lights\n[00:22]\n[00:99]bad');
    assert.deepEqual(lines, [{ t: 11.84, text: 'Shíning lights' }, { t: 21.5, text: '' }, { t: 79.5, text: 'Shíning lights' }]);
    assert.deepEqual(analyse(lines).hook, ['shining', 'lights']);
    assert.deepEqual(analyse(lines).lines.map(line => line.start), [true, false, false]);
    const yaml = 'version: "1.0"\nmetadata:\n  title: Track\nlines:\n- text: "Shining lights "\n  start_ms: 1000\n  end_ms: 2000\n  words:\n  - text: "Shining "\n    start_ms: 1250\n    end_ms: 1900';
    assert.deepEqual(analyse(parseLyricsfile(yaml)).lines[0].words, [{ text: 'shining', at: 0.25 }]);
    assert.equal(parseLyricsfile(yaml + '\n    other: 3'), null);
    const split = { t: 1, text: "I can't see clearly", words: [['I ', 1], ["can't ", 1.2], ['see ', 1.5], ['clear', 2], ['ly', 2.3]]
      .map(([text, t]) => ({ text, t })) };
    assert.deepEqual(analyse([split]).lines[0].words, [{ text: 'clearly', at: 1 }]);
    const record = { duration: 180, syncedLyrics: '[00:02]Shining lights' };
    const json = value => Response.json(value);
    const missing = () => new Response('missing', { status: 404 });
    const run = async (track, replies, expected, status) => {
      const paths = [];
      const result = await lookup({ ...cleaned, track, duration: 180 }, {
        base: 'http://127.0.0.1', userAgent: 'Dot/test', fetch: async (url, options) => {
          assert.equal(options.headers['User-Agent'], 'Dot/test');
          paths.push(url.pathname + (url.searchParams.has('q') ? '?q' : ''));
          const reply = replies.shift();
          return typeof reply === 'function' ? reply() : reply;
        }
      });
      assert.deepEqual(paths, expected);
      assert.equal(result.status, status);
    };
    await run('Direct', [json(record)], ['/api/get'], 'synced');
    await run('Search', [missing(), json([record])], ['/api/get', '/api/search'], 'synced');
    await run('Query', [missing(), json([]), json([record])], ['/api/get', '/api/search', '/api/search?q'], 'synced');
    await run('Bad body', [new Response('html'), new Response('x'.repeat(BODY_LIMIT + 1), {
      headers: { 'Content-Type': 'application/json' }
    }), json([])], ['/api/get', '/api/search', '/api/search?q'], 'none');
    const down = () => { throw new TypeError('fetch failed'); };
    await run('Offline', [down, down, down], ['/api/get', '/api/search', '/api/search?q'], 'none');
    await run('Offline', [json(record)], ['/api/get'], 'synced');
    await run('Not found', [missing(), json([]), json([])], ['/api/get', '/api/search', '/api/search?q'], 'none');
    await run('Not found', [], [], 'none');
    await run('Throttled', [new Response(null, { status: 429, headers: { 'Retry-After': '10' } })], ['/api/get'], 'none');
    await run('Blocked', [], [], 'none');
    assert.ok(retryAt > Date.now() + 9000);
    console.log('Visualizer LRC checks ok');
  }
  test().catch(error => { console.error(error); process.exitCode = 1; });
}
