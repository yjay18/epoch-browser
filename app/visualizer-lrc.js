// Parse and rank lyrics, track playback clock and query LRCLIB from the main process.
'use strict';
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { expectedTimes } = require('./pages/visualizer/lyric-timer');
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

// Preserve the boundary between two credited performers. "Jo & Lin" may
// appear as "Jo, Lin" on another service, but is not the solo artist "Jolin".
const GUEST = /(?:^|\s)[(（\[【]?(?:featuring\s+|(?:feat|ft)(?:\.\s*|\s+))(.+)$/i;
function credits(artist) {
  return artist.replace(GUEST, '')
    .split(/\s*,\s+|\s+(?:&|x|×|·|•)\s+/).map(part => name(part).replace(/\s/g, '')).filter(Boolean);
}
const artistKey = artist => credits(artist).sort().join('|');
// A title tag and a co-credit in the artist field can refer to the same
// recording. Keep these local hints out of track_name and artist_name.
function performers({ artist, featured }) {
  const members = credits(artist);
  const guests = featured || artistKey(artist.match(GUEST)?.[1] || '');
  if (!members.length) return '';
  return [...new Set(members.concat(guests ? guests.split('|') : []))].sort().join('|');
}
const recordKey = record => performers(clean({ title: record.track, artist: record.artist }));

// Compare the entire label after normalising punctuation and accents. For
// example, "Vídeo oficial" is packaging, while "Video Games" and a live
// performance in "Video oficial en vivo" can identify a different track.
const VIDEO_TAGS = new Set([
  'video oficial', 'videoclip oficial', 'clip oficial', 'clipe oficial', 'video musical oficial',
  'clip officiel', 'video officielle', 'video ufficiale', 'videoclip ufficiale',
  'offizielles musikvideo', 'offizielles video', 'официальное видео', 'официальный клип',
  'الفيديو الرسمي', '公式mv', 'ミュージックビデオ', '公式ミュージックビデオ',
  '官方mv', '官方完整版mv', '官方音乐视频', '官方音樂錄影帶'
]);
const VERSION = /^(?:live(?: (?:at|from|in|on) .+)?|acoustic|(?:.+ )?remix|radio edit|instrumental|remaster(?:ed)?|sped up|slowed|cover|karaoke|demo|extended)(?: version| mix)?$/i;
const MEDIA_WORDS = new Set('official video audio lyric lyrics visualiser visualizer mv hd uhd hq 4k 8k 1080p explicit clean'.split(' '));
const QUALIFIERS = new Set(['music', 'full', 'only', 'version']);
function presentation(label) {
  if (/^(?:feat|ft|featuring) /.test(label)) return !/\b(?:live|remix|acoustic|cover|karaoke|sped up|slowed|demo|instrumental)\b/.test(label);
  if (/^(?:\d{4} )?remaster(?:ed)?(?: \d{4})?$/.test(label)) return true;
  const words = label.split(' ');
  return words.some(word => MEDIA_WORDS.has(word)) && words.every(word => MEDIA_WORDS.has(word) || QUALIFIERS.has(word));
}

function clean({ title = '', artist = '', album = '' }) {
  let promo = /\b(?:official (?:music |lyrics? )?(?:video|audio|visuali[sz]er)|lyrics? video|official mv)\b/i.test(title);
  artist = artist.trim().replace(/(?:\s*VEVO| [-–—] Topic| Official)$/i, '').trim();
  const original = artist, guests = new Set();
  const collect = value => {
    const guest = value.trim().match(GUEST)?.[1];
    if (guest) for (const id of credits(guest)) guests.add(id);
  };
  // Strip presentation tags before testing the credit at either end. A title
  // with a real version label must keep that label for the recording search.
  let track = title.replace(/\([^()]*\)|\[[^\[\]]*\]|【[^【】]*】|（[^（）]*）/g, tag => {
    const label = name(tag);
    if (VIDEO_TAGS.has(label)) { promo = true; return ''; }
    if (!presentation(label)) return tag;
    collect(tag);
    return '';
  });
  if (track.trimEnd() !== title.trimEnd()) track = track.replace(/\s[-–—]\s*$/, '');
  track = track.replace(/\s{2,}/g, ' ').trim().replace(/ [-–—] (?:official (?:music |lyrics? )?(?:video|audio|visuali[sz]er|mv)|lyrics? video)$/i, '');
  const credit = artistKey(artist);
  const by = value => !!credit && artistKey(value) === credit;
  const [first, next] = track.split(/ \| |\s*｜\s*/, 2);
  const creditFirst = next && by(first) && !/^(?:official\b|lyrics?$)/i.test(next);
  if (creditFirst) {
    artist = first;
    track = next;
  } else {
    track = first;
    if (next && by(next)) artist = next;
  }
  const split = /^(.+?) [-–—] (.+)$/.exec(track);
  // Dots and colons also appear inside track names. Only remove a credit
  // when the complete performer field agrees, keeping any internal subtitle.
  const separated = /^(.+?)(?:\s+[·•]\s+|[:：]\s+)(.+)$/.exec(track);
  const quoted = /^([^「『《]+?)(?:「([^「」]+)」|『([^『』]+)』|《([^《》]+)》)\s*(?:(?:official )?(?:music video|mv|audio))?$/i.exec(track);
  if (!creditFirst && quoted && by(quoted[1])) {
    artist = quoted[1].trim();
    track = quoted[2] || quoted[3] || quoted[4];
  } else if (!creditFirst && separated && by(separated[1])) {
    collect(separated[1]);
    track = separated[2];
  } else if (!creditFirst && separated && by(separated[2])) {
    collect(separated[2]);
    track = separated[1];
  } else if (split && !creditFirst) {
    const [, left, right] = split;
    const tail = /^(.*) [-–—] (.+)$/.exec(track);
    if (by(left)) {
      artist = left;
      track = right;
    } else if (by(tail[2])) {
      [, track, artist] = tail;
    } else if (!VERSION.test(right) && (promo || !artist)) {
      artist = left;
      track = right;
    }
  }
  track = track.replace(/\s+(?:feat\.|ft\.|featuring\s+).+$/i, suffix => {
    const split = /^(.*)( [-–—] (.+))$/.exec(suffix);
    const version = split && VERSION.test(split[3]) ? split[2] : '';
    const feature = version ? split[1] : suffix;
    if (!presentation(name(feature))) return suffix;
    collect(feature);
    return version;
  }).trim();
  collect(artist);
  if (artist !== original && by(artist)) collect(original);
  const featured = [...guests].sort().join('|');
  return { track, artist, album: album.trim(), ...(featured && { featured }) };
}

// Enhanced LRC puts absolute word starts inside a line. Keep the original text
// (including spaces between words), and use a final empty marker as the end.
function enhanced(lyric, origin, offset) {
  const tags = [...lyric.matchAll(/<(\d{1,4}):([0-5]\d)(?:\.(\d{1,3}))?>/g)];
  if (!tags.length) return { text: lyric };
  const words = [];
  let cursor = 0, t = origin, valid = true;
  for (const [i, tag] of tags.entries()) {
    const piece = lyric.slice(cursor, tag.index);
    if (piece) words.push({ text: piece, t });
    const at = Number(tag[1]) * 60 + Number(tag[2]) + Number('0.' + (tag[3] || 0)) - offset;
    if (i && at < t) valid = false;
    t = at;
    cursor = tag.index + tag[0].length;
  }
  const tail = lyric.slice(cursor);
  if (tail) words.push({ text: tail, t });
  const text = words.map(word => word.text).join('').trim();
  if (!valid) return { text };
  return { text, words, ...(!tail && t > origin ? { end: t } : {}) };
}

function parseLrc(text) {
  const offset = Number(/\[offset:([+-]?\d+)\]/i.exec(text)?.[1] || 0) / 1000;
  const lines = [];
  let expanded = 0;
  for (const row of text.split(/\r?\n/)) {
    const stamps = /^(?:\[\d{1,4}:\d{2}(?:\.\d{1,3})?\])+/.exec(row.trimStart());
    if (!stamps) continue;
    const lyric = row.trimStart().slice(stamps[0].length).trim();
    let first;
    for (const [, min, sec, fraction = '0'] of stamps[0].matchAll(/\[(\d+):(\d{2})(?:\.(\d+))?\]/g)) {
      const t = Number(min) * 60 + Number(sec) + Number('0.' + fraction) - offset;
      if (Number(sec) >= 60 || !Number.isFinite(t)) continue;
      if ((expanded += lyric.length) > FIELD_LIMIT) return [];
      first ??= t;
      lines.push({ t, ...enhanced(lyric, t, offset - (t - first)) });
      if (lines.length === 2000) return lines.sort((a, b) => a.t - b.t);
    }
  }
  return lines.sort((a, b) => a.t - b.t);
}

function parseLyricsfile(yaml) {
  const lines = [];
  let active = false, line, word, indent;
  // Some Lyricsfiles give words a start but no end; a start is enough to time a word.
  const done = item => !item || (Number.isFinite(item.t) && (item.end === undefined || (Number.isFinite(item.end) && item.end >= item.t)));
  for (const row of yaml.split(/\r?\n/)) {
    if (!row.trim() || row.trimStart().startsWith('#')) continue;
    if (!active) {
      if (row.trim() === 'lines:') active = true;
      else if (!/^(?:version:|metadata:| +[\w-]+:)/.test(row)) return null;
      continue;
    }
    // Another top-level key (e.g. a `plain:` block after the timed lines) ends the lines section.
    if (/^[A-Za-z_][\w-]*:/.test(row)) break;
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

// Latin accents are useful to fold for matching. In other scripts a mark can
// be an entire vowel, so a blanket removal changes the words.
const fold = value => value.toLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
const name = value => fold(value.normalize('NFKC')).replace(/['’]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
// Apostrophes join contractions ("can't" → "cant"), matching the stopword list.
const displayTokens = value => fold(value).replace(/\u2019/g, "'")
  .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}\u200c\u200d]*(?:'[\p{L}\p{N}][\p{L}\p{M}\p{N}\u200c\u200d]*)*/gu) || [];
const tokens = value => displayTokens(value).map(bare);
const bare = word => word.replace(/'/g, '');
const ms = seconds => Math.round(seconds * 1000) / 1000;
const content = word => { const w = bare(word); return w.length >= 3 && !STOPWORDS.has(w); };
function songHash(track, artist = '', featured) {
  return createHash('sha256').update(JSON.stringify([String(track || '').toLowerCase(), String(artist || '').toLowerCase(), ...(featured ? [featured] : [])])).digest('hex');
}

// Smoothed media playback clock: slews small errors without jumps, snaps on seeks (>0.25 s), freezes on pause.
function createClock() {
  const SNAP_S = 0.25;
  let initialized = false, duration = 0, time = 0, at = 0, rate = 0, paused = true, err = 0, tau = 0.35;
  const clampPos = v => duration > 0 ? Math.max(0, Math.min(duration, v)) : Math.max(0, v);

  function position(now) {
    if (!initialized) return 0;
    const dt = Math.max(0, (now - at) / 1000);
    if (paused || rate <= 0) return clampPos(time);
    const slew = err ? err * (1 - Math.exp(-dt / tau)) : 0;
    return clampPos(time + dt * rate + slew);
  }

  function update({ duration: dur, currentTime, paused: isPaused, rate: sampleRate, sampleAt, now }) {
    const cleanDur = Number.isFinite(dur) && dur > 0 ? dur : 0;
    const cleanRate = isPaused ? 0 : (Number.isFinite(sampleRate) ? Math.max(0, Math.min(16, sampleRate)) : 1);
    const cleanTime = Number.isFinite(currentTime) ? Math.max(0, cleanDur > 0 ? Math.min(cleanDur, currentTime) : currentTime) : 0;
    const cleanNow = Number.isFinite(now) ? now : Date.now();
    const validSampleAt = Number.isFinite(sampleAt) && Math.abs(cleanNow - sampleAt) < 5000 ? sampleAt : cleanNow;
    const age = Math.max(0, (cleanNow - validSampleAt) / 1000);
    const measured = cleanDur > 0 ? Math.max(0, Math.min(cleanDur, cleanTime + age * cleanRate)) : Math.max(0, cleanTime + age * cleanRate);

    let snapped = false;
    if (!initialized || Math.abs(cleanDur - duration) > 1) {
      duration = cleanDur;
      time = measured;
      at = cleanNow;
      rate = cleanRate;
      paused = cleanRate === 0;
      err = 0;
      initialized = true;
      snapped = true;
    } else if (cleanRate === 0) {
      // Freeze immediately on pause (and reflect any seek made while paused).
      duration = cleanDur;
      time = measured;
      at = cleanNow;
      rate = 0;
      paused = true;
      err = 0;
    } else {
      const pred = position(cleanNow);
      const delta = measured - pred;
      duration = cleanDur;
      if (paused || Math.abs(delta) > SNAP_S) {
        time = measured;
        at = cleanNow;
        rate = cleanRate;
        paused = false;
        err = 0;
        snapped = true;
      } else {
        time = pred;
        at = cleanNow;
        rate = cleanRate;
        paused = false;
        err = delta;
        // Keep effective speed >= 0.25 * rate so negative slews never step backwards.
        tau = Math.max(0.35, Math.abs(delta) / (0.75 * Math.max(0.2, cleanRate)));
      }
    }
    return { snapped, position: position(cleanNow) };
  }

  return {
    update,
    position,
    get duration() { return duration; },
    get rate() { return rate; },
    get paused() { return paused; },
    get initialized() { return initialized; }
  };
}

function rank(words, count) {
  const scores = new Map();
  for (const word of words) if (content(word)) scores.set(word, (scores.get(word) || 0) + 1);
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, count).map(([word]) => word.slice(0, 12));
}

function analyse(lines) {
  const keys = lines.map(line => name(line.text));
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
      if (!piece) continue;
      if (last && at > 0 && at === cursor && !/\s/.test(line.text[at - 1]) &&
          !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(piece)) last.text += piece;
      else joined.push({ text: piece, t: word.t });
      if (at >= 0) cursor = at + piece.length;
    }
    const wordSync = joined.length > 0;
    const nextGap = (lines[i + 1]?.t ?? line.t + 6) - line.t;
    const lineDur = line.end !== undefined ? Math.max(0.2, line.end - line.t) : Math.max(0.3, Math.min(nextGap, 8));
    let words;
    if (wordSync) {
      words = joined.flatMap(word => displayTokens(word.text).map(text => ({
        text, at: ms(Math.max(0, word.t - line.t)), content: content(text)
      })));
    } else {
      const texts = displayTokens(line.text);
      const times = expectedTimes(texts, lineDur);
      words = texts.map((text, j) => ({
        text, at: ms(times[j]), content: content(text)
      }));
    }
    return { ...line, key, chorus, start, wordSync, duration: lineDur, words };
  });
  const words = rank(all, 24), hook = rank(repeated, 3);
  return { lines: analysed, hook: hook.length ? hook : words.slice(0, 3), words };
}

const FIELD_LIMIT = 256 * 1024, BODY_LIMIT = 1024 * 1024;
const caches = new WeakMap(), defaultOwner = {};
let retryAt = 0, nextRequest = 0, queue = Promise.resolve();
const empty = status => ({ status, duration: 0, lines: [], hook: [], words: [] });
const failure = () => empty(Date.now() < retryAt ? 'busy' : 'unavailable');
const field = value => typeof value === 'string' ? value.trim().slice(0, 300) : '';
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

// Never expand an unbounded line into a per-frame IPC message. Reject a
// malformed record before analysis, even if it came from a local file.
function usable(lines) {
  return lines?.length && lines.every(line => line.text.length <= 1024 && (!line.words ||
    (line.words.length <= 256 && line.words.reduce((n, w) => n + w.text.length, 0) <= 2048))) &&
    lines.some(line => line.text.trim());
}
function recordOf(raw) {
  if (!raw || typeof raw !== 'object' || raw.instrumental === true) return null;
  const recordId = Number.isSafeInteger(raw.id) && raw.id > 0 ? raw.id : null;
  const track = field(raw.trackName) || field(raw.name), artist = field(raw.artistName);
  const album = field(raw.albumName);
  const duration = Number.isFinite(raw.duration) && raw.duration > 0 ? raw.duration : 0;
  let lines = raw.hasWordSync === true && sized(raw.lyricsfile) && parseLyricsfile(raw.lyricsfile);
  if (!usable(lines) && sized(raw.syncedLyrics)) lines = parseLrc(raw.syncedLyrics);
  if (usable(lines)) return { track, artist, album, duration, recordId, lines, status: 'synced',
    timedWords: lines.some(line => line.words?.length) };
  if (!sized(raw.plainLyrics)) return null;
  lines = raw.plainLyrics.split(/\r?\n/).slice(0, 2000).map((text, t) => ({ text, t }));
  return usable(lines) ? { track, artist, album, duration, recordId, lines, status: 'plain', timedWords: false } : null;
}

function fromFile(text, duration) {
  if (!sized(text)) return null;
  const record = recordOf({ duration, syncedLyrics: text, plainLyrics: text });
  return record && prepare({ ...record, local: true });
}

function prepare(record) {
  return { ...record, ...analyse(record.lines) };
}

// The same song can have more than one recording. Look at identity before
// timing, including for the FIRST record of a search. A prefix is not a title.
// Strong matches can finish a lookup. A single shared credit is only a
// fallback after the other searches, even when its duration is exact.
const ALTERNATE = 1, SHARED = 2, FULL = 3;
function identity(record, meta) {
  const cleanRecord = clean({ title: record.track, artist: record.artist });
  const title = name(meta.track), performer = performers(meta);
  if (!title || title !== name(cleanRecord.track)) return 0;
  const found = performers(cleanRecord);
  if (!found || (meta.artist && !performer)) return 0;
  const actual = found.split('|');
  if (!performer) {
    const includesGuests = !meta.featured || meta.featured.split('|').every(id => actual.includes(id));
    return includesGuests ? FULL : ALTERNATE;
  }
  const expected = performer.split('|');
  const leads = credits(meta.artist), artists = credits(cleanRecord.artist);
  // A lead alone can stand in for a fuller credit. An artist who only appears
  // as a guest or a different named collaborator needs a human choice.
  if (performer === found) return leads.some(id => artists.includes(id)) ? FULL : ALTERNATE;
  if (artists.includes(performer) || leads.includes(found)) return SHARED;
  return actual.some(id => expected.includes(id)) ? ALTERNATE : 0;
}

const close = (record, duration) => duration > 0 && record.duration > 0 && Math.abs(record.duration - duration) <= 2;
function compare(a, b, { duration, album }) {
  const distance = item => duration && item.duration ? Math.abs(item.duration - duration) : Infinity;
  const correctAlbum = item => !!album && name(item.album) === name(album);
  // §279: an hour-long cut for a three-minute song cannot be aligned.
  const timed = item => item.status === 'synced' &&
    (!duration || (item.duration >= duration / 3 && item.duration <= 3 * duration));
  return Number(timed(b)) - Number(timed(a)) ||
    Number(close(b, duration)) - Number(close(a, duration)) ||
    Number(b.status === 'synced') - Number(a.status === 'synced') ||
    Number(correctAlbum(b)) - Number(correctAlbum(a)) ||
    ((close(a, duration) || !duration) && Number(b.timedWords) - Number(a.timedWords)) ||
    distance(a) - distance(b) || Number(b.timedWords) - Number(a.timedWords);
}

const MAX_MATCHES = 20;
// An instrumental with only part of the credit is uncertain, not a miss
// that may trigger paid identification. Never offer an empty picker.
const choice = choices => choices.length ? { ...empty('choose'), choices } : empty('uncertain');
function records(data) {
  const choices = [], seen = new Set();
  for (const raw of data.slice(0, MAX_MATCHES)) {
    const item = recordOf(raw);
    if (!item || !item.track) continue;
    const key = JSON.stringify([item.track, item.artist, item.album, item.duration, item.status, item.timedWords]);
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push(item);
  }
  return choices;
}

// One request in flight for both automatic and explicit searches. Manual
// requests can take the next slot between the automatic plan's fallbacks.
function query(path, params, options) {
  const pending = queue.then(async () => {
    if (options.signal.aborted || Date.now() < retryAt) return;
    // Pace fallbacks too, without holding the queue after cancellation.
    if (options.base === 'https://lrclib.net') {
      const gap = nextRequest - Date.now();
      if (gap > 0) {
        try { await delay(Math.min(gap, 250), null, { signal: options.signal }); } catch { return; }
      }
      nextRequest = Date.now() + 250;
    }
    return request(path, params, options);
  });
  queue = pending.catch(() => {});
  return pending;
}

async function search(text, options) {
  if (!field(text) || !options.base) return { status: 'none', choices: [] };
  const data = await query('search', { q: field(text) }, { ...options, signal: options.signal || new AbortController().signal });
  if (data !== null && !Array.isArray(data)) return { status: failure().status, choices: [] };
  const choices = records(data || []);
  return { status: choices.length ? 'found' : 'none', choices };
}

// A remembered recording is a specific choice. Even a confirmed removal is
// not consent to try identifying the song or to transcribe a clip.
async function recording(id, options) {
  if (!Number.isSafeInteger(id) || id < 1 || !options.base) return empty('missing');
  const signal = options.signal || new AbortController().signal;
  const raw = await query('get/' + id, {}, { ...options, signal });
  if (signal.aborted || raw === undefined) return failure();
  const item = recordOf(raw);
  return item?.recordId === id && item.track ? prepare(item) : empty('missing');
}

async function lookup(meta, options) {
  options = { ...options, signal: options.signal || new AbortController().signal };
  const result = await lookupRaw(meta, options);
  // Only a definitive miss can authorize the configured song-identification
  // fallback. A provider outage or rate limit never changes paid usage.
  if (result.status !== 'none' || !meta.track || !options.base || !options.identify || options.signal.aborted ||
      Date.now() < retryAt) return result;
  let match;
  try { match = await options.identify(meta, options.signal); } catch { return result; }
  if (!match || options.signal.aborted) return result;
  return lookupRaw({ ...match, duration: meta.duration }, options);
}

async function lookupRaw(meta, options) {
  const { track, artist, album, duration } = meta;
  const { signal, owner = defaultOwner } = options;
  if (!track || !options.base || signal.aborted) return empty('none');
  let cache = caches.get(owner);
  if (!cache) caches.set(owner, cache = new Map());
  const key = JSON.stringify([options.base, track.toLowerCase(), artist.toLowerCase(), meta.featured, album, Math.round(duration) || 0]);
  const hit = cache.get(key);
  cache.delete(key);
  if (!options.refresh && hit?.expires > Date.now()) {
    cache.set(key, hit);
    return hit.result;
  }
  const params = { track_name: track, ...(artist ? { artist_name: artist } : {}) };
  const plans = [];
  if (artist && duration >= 1 && duration <= 3600) plans.push(['get', {
    ...params, ...(album ? { album_name: album } : {}), duration: Math.round(duration)
  }]);
  plans.push(['search', params]);
  if (artist) plans.push(['search', { q: artist + ' ' + track }]);
  // A solo name can be shorthand for a whole collaboration. Save the best
  // cut for each such credit, but still try to find the complete performance.
  const shared = new Map();
  let best, instrumental = 0, failed = false, alternate = false;
  for (const [path, params] of plans) {
    if (signal.aborted) return empty('none');
    const data = await query(path, params, options);
    if (signal.aborted) return empty('none');
    if (data === null) continue;
    if (data === undefined || (path === 'get' ? typeof data !== 'object' || Array.isArray(data) : !Array.isArray(data))) {
      failed = true;
      if (Date.now() < retryAt || path === 'search') break;
      continue;
    }
    const batch = path === 'get' ? [data] : data;
    for (const raw of batch.slice(0, MAX_MATCHES)) {
      if (raw?.instrumental !== true || !Number.isFinite(raw.duration) || !close(raw, duration)) continue;
      const rank = identity({ track: field(raw.trackName) || field(raw.name), artist: field(raw.artistName) }, meta);
      instrumental = Math.max(instrumental, rank);
    }
    if (path === 'get' && instrumental === FULL) return empty('instrumental');
    const matches = [];
    for (const item of records(batch)) {
      const rank = identity(item, meta);
      if (rank === FULL) {
        matches.push(item);
        if (!best || compare(item, best, meta) < 0) best = item;
      } else if (rank === SHARED || rank === ALTERNATE) {
        if (rank === ALTERNATE) alternate = true;
        const key = recordKey(item), previous = shared.get(key);
        if (!previous || compare(item, previous, meta) < 0) shared.set(key, item);
      }
    }
    if (!artist && (instrumental || new Set(matches.map(recordKey)).size > 1)) {
      return choice(matches);
    }
    if (best?.status === 'synced' && close(best, duration)) break;
  }
  // An ambiguous result must not trigger paid identification or a clip.
  if (!best && instrumental === FULL) return empty('instrumental');
  if (!best && (alternate || shared.size > 1 || instrumental || (failed && shared.size))) {
    return choice([...shared.values()].slice(0, MAX_MATCHES));
  }
  if (failed && !best) return failure();
  if (!best && shared.size === 1) best = shared.values().next().value;
  const result = best ? prepare(best) : empty('none');
  cache.set(key, { result, expires: Date.now() + (best ? 3600000 : 60000) });
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  return result;
}

/**
 * Where transcribed words sit in the lyrics. Each transcribed content word votes for every shift (media time minus
 * lyric time) that puts it on the same lyric word. A lyric word the song holds k times votes 1/k for each place, so a
 * repeated chorus cannot outvote the verse that tells its places apart (§279). The window of shifts (0.8 s with
 * word-timed lyrics, 1.2 s where word times are estimates) with the most weight wins when it holds three or more
 * words, weighs 2 or more and weighs RIVAL times any window more than 1.6 s away. The exact shift then comes from
 * word-timed words near it, or from line openings, whose timestamps are exact even in line-only lyrics.
 * transcript: [{text, start}] seconds after clipStart; several clips pool with clipStart 0 and media-time starts.
 * clipStart: the clip's first sample in media seconds.
 * -> {offset, words} | null
 */
// Scribe marks sung words earlier than lyric records do (measured on a real song, §278: 0.20 s against Lyricsfile
// word times, 0.12 s against LRC line starts); adding it back keeps an aligned video on the record's own timing.
const SCRIBE_LEAD = { word: 0.2, line: 0.12 };
// On a real song, every lead from 1.5 to 2 placed no clip wrongly over shifts of up to 200 s; 1.75 is the middle.
const RIVAL = 1.75;

// votes: [{shift, unit, weight}]; a unit (one heard word, or one lyric line) counts once per window.
function weigh(votes, width, apart) {
  const sorted = [...votes].sort((a, b) => a.shift - b.shift), found = [];
  for (let i = 0, j = 0; i < sorted.length; i++) {
    while (sorted[i].shift - sorted[j].shift > width) j++;
    const window = sorted.slice(j, i + 1), units = new Map();
    for (const vote of window) units.set(vote.unit, Math.max(units.get(vote.unit) || 0, vote.weight));
    let score = 0;
    for (const weight of units.values()) score += weight;
    found.push({ score, count: units.size, window, middle: window[window.length >> 1].shift });
  }
  if (!found.length) return null;
  const best = found.reduce((a, b) => b.score > a.score ? b : a);
  const rival = found.filter(c => Math.abs(c.middle - best.middle) > apart).reduce((m, c) => Math.max(m, c.score), 0);
  return { ...best, rival };
}
const median = window => {
  const shifts = window.map(vote => vote.shift).sort((a, b) => a - b);
  return Math.round(shifts[shifts.length >> 1] * 1000) / 1000;
};

function segmentOffset(align, position) {
  return align.segments?.findLast(segment => segment.from <= position)?.offset ?? align.offset;
}

// Invert a segmented music video timeline. A cut can omit a line entirely,
// while a repeated section can give it more than one possible position.
function mediaTime(time, align, position, duration) {
  const segments = [{ from: 0, offset: align?.offset || 0 }, ...(align?.segments || [])];
  let best = null;
  for (const [i, segment] of segments.entries()) {
    const at = time + segment.offset;
    if (at < segment.from || at >= (segments[i + 1]?.from ?? duration) || at >= duration) continue;
    if (best === null || Math.abs(position - at) < Math.abs(position - best)) best = at;
  }
  return best;
}

function breakBoundary(lines, t1, t2, oldOffset, newOffset) {
  const r1 = t1 - oldOffset, r2 = t2 - newOffset;
  let from = (t1 + t2) / 2, largest = -Infinity;
  for (let i = 1; i < lines.length; i++) {
    const previous = lines[i - 1], next = lines[i];
    const end = previous.end ?? previous.t + (previous.words?.at(-1)?.at ?? 0);
    const boundary = end + oldOffset + 0.5;
    const gap = next.t - end;
    if (end >= r1 && next.t <= r2 && boundary <= t2 && gap > largest) {
      largest = gap;
      from = boundary;
    }
  }
  return from;
}

function placement(window, count) {
  return { offset: median(window), words: count,
    first: Math.min(...window.map(vote => vote.at)), last: Math.max(...window.map(vote => vote.at)) };
}

function alignTranscript(transcript, lines, clipStart, { lo = -32, hi = 32 } = {}) {
  const lyric = new Map();
  for (const line of lines) {
    // A line's first content word sits near its timestamp when little comes before it ("you're stuck…").
    let first = true;
    for (const word of line.words || []) {
      const token = bare(word.text);
      if (!content(token)) continue;
      if (!lyric.has(token)) lyric.set(token, []);
      lyric.get(token).push({ at: line.t + word.at, exact: !!line.wordSync || (first && word.at <= 0.5) });
      first = false;
    }
  }
  const votes = [];
  transcript.forEach((word, unit) => {
    if (!Number.isFinite(word?.start)) return;
    for (const token of tokens(String(word.text || ''))) {
      if (!content(token)) continue;
      const places = lyric.get(token) || [];
      for (const { at, exact } of places) {
        const shift = clipStart + word.start + SCRIBE_LEAD.word - at;
        if (shift >= lo && shift <= hi) votes.push({ shift, unit, exact, at: clipStart + word.start + SCRIBE_LEAD.word, weight: 1 / places.length });
      }
    }
  });
  const wordSync = lines.some(line => line.wordSync);
  const all = weigh(votes, wordSync ? 0.8 : 1.2, 1.6);
  const dominant = !!all && all.count >= 3 && all.score >= 2 && all.score >= all.rival * RIVAL;
  if (dominant && wordSync) {
    // Word-timed words locate the shift precisely when two or more agree near the winning window.
    const exact = weigh(votes.filter(vote => vote.exact && Math.abs(vote.shift - all.middle) <= 1.2), 0.5, 1);
    if (exact && exact.count >= 2 && exact.score > exact.rival) return placement(exact.window, all.count);
    if (all.window.every(vote => vote.exact)) return placement(all.window, all.count);
  }
  // Estimated word times only say where to look; line openings give the shift.
  return alignLines(transcript, lines, clipStart, dominant
    ? { lo: Math.max(lo, all.middle - 1.5), hi: Math.min(hi, all.middle + 1.5), settled: true } : { lo, hi });
}

// A line's timestamp is exact for its first word, so match the opening words of each line (three or more in a row,
// near-spellings allowed) and take the shift that two or more different lines agree on.
function alignLines(transcript, lines, clipStart, { lo, hi, settled = false }) {
  const heard = transcript.flatMap(word => Number.isFinite(word?.start) ? tokens(String(word.text || '')).map(token => ({ token, start: word.start })) : []);
  // Near-spellings count: a shared prefix ("drivin"/"driving") or one letter off ("runing"/"running").
  const oneOff = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  };
  const same = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a) || oneOff(a, b)));
  const openings = lines.map(line => tokens(line.text).slice(0, 6));
  // An opening the song repeats k times (a chorus line) votes 1/k for each of its places.
  const repeats = new Map();
  for (const opening of openings) if (opening.length >= 3) {
    const key = opening.slice(0, 3).join(' ');
    repeats.set(key, (repeats.get(key) || 0) + 1);
  }
  const votes = [];
  lines.forEach((line, unit) => {
    const opening = openings[unit];
    if (opening.length < 3) return;
    const weight = 1 / repeats.get(opening.slice(0, 3).join(' '));
    for (let p = 0; p < heard.length; p++) {
      let run = 0;
      while (run < opening.length && p + run < heard.length && same(heard[p + run].token, opening[run])) run++;
      const shift = clipStart + heard[p].start + SCRIBE_LEAD.line - line.t;
      if (run >= 3 && shift >= lo && shift <= hi) votes.push({ shift, unit, weight, at: clipStart + heard[p].start + SCRIBE_LEAD.line });
    }
  });
  const best = weigh(votes, 0.4, 1);
  // A wrong shift costs more than none: two lines must agree and clearly outweigh any other place. Once the words
  // settled where the clip sits, repeated (chorus) lines may give the exact shift.
  if (!best || best.count < 2 || (!settled && best.score < 1) || best.score < best.rival * RIVAL) return null;
  return placement(best.window, best.count);
}

module.exports = { STOPWORDS, SCRIBE_LEAD, clean, parseLrc, parseLyricsfile, analyse, lookup, search, recording, prepare, fromFile, songHash, createClock, alignTranscript, segmentOffset, mediaTime, breakBoundary };

if (require.main === module) {
  const assert = require('node:assert/strict');
  async function test() {
    const align = { offset: 3, segments: [{ from: 40, offset: 15 }, { from: 80, offset: -2 }] };
    assert.deepEqual([0, 39.9, 40, 79, 80].map(t => segmentOffset(align, t)), [3, 3, 15, 15, -2]);
    const gaps = [{ t: 4, end: 5 }, { t: 10, end: 12 }, { t: 25, end: 27 }, { t: 30 }];
    assert.equal(breakBoundary(gaps, 6, 40, 1, 10), 13.5, 'insert uses the largest gap');
    assert.equal(breakBoundary(gaps, 9, 22, 4, -8), 16.5, 'cut uses both record-time bounds');
    assert.equal(breakBoundary(gaps, 31, 35, 0, 10), 33, 'no boundary uses midpoint');
    assert.equal(mediaTime(4, null, 0, 25), 4);
    assert.equal(mediaTime(10, { offset: 0, segments: [{ from: 12, offset: -5 }] }, 13, 30), 10);
    assert.equal(mediaTime(14, { offset: 0, segments: [{ from: 12, offset: -5 }] }, 13, 30), null, 'cannot seek to a cut line');
    assert.equal(mediaTime(10, { offset: 0, segments: [{ from: 12, offset: 5 }] }, 20, 30), 15, 'seek to the nearer repeat');
    const cleaned = clean({ title: 'The Weeknd - Blinding Lights (Official Video)', artist: 'TheWeekndVEVO' });
    assert.deepEqual(cleaned, { track: 'Blinding Lights', artist: 'The Weeknd', album: '' });
    assert.equal(clean({ title: 'Blinding Lights', artist: 'The Weeknd - Topic' }).artist, 'The Weeknd');
    assert.equal(clean({ title: 'Levitating (feat. DaBaby)', artist: 'Dua Lipa' }).track, 'Levitating');
    assert.equal(clean({ title: 'Levitating', artist: 'Dua Lipa' }).track, 'Levitating');
    assert.equal(clean({ title: 'Song (Live Remix)', artist: 'Artist' }).track, 'Song (Live Remix)');
    assert.deepEqual(clean({ title: 'The Weeknd - Blinding Lights | Official Video', artist: 'The Weeknd' }),
      { track: 'Blinding Lights', artist: 'The Weeknd', album: '' });
    assert.deepEqual(clean({ title: 'Aria — Night rain (Official Music Video)', artist: 'Fixture Records' }),
      { track: 'Night rain', artist: 'Aria', album: '' });
    assert.equal(clean({ title: 'Night rain - Live in Porto', artist: 'Aria - Topic' }).track, 'Night rain - Live in Porto');
    assert.equal(clean({ title: 'Rain (Live video)', artist: 'Aria' }).track, 'Rain (Live video)');
    for (const [title, artist, track, performer] of [
      ['Moon - Aria (Official Video)', 'Aria - Topic', 'Moon', 'Aria'],
      ['Aria｜Moon｜Official Audio', 'Aria', 'Moon', 'Aria'],
      ['Moon - Live in Porto - Aria [Lyrics]', 'AriaVEVO', 'Moon - Live in Porto', 'Aria'],
      ['Aria - Moon - Official Music Video', 'Label', 'Moon', 'Aria'],
      ['Moon - Lighthouse Remix', 'Aria - Topic', 'Moon - Lighthouse Remix', 'Aria'],
      ['Nightfall - Flügel', 'Flugel', 'Nightfall', 'Flügel'],
      ['रात - सवेरा', 'सवेरा - Topic', 'रात', 'सवेरा'],
      ['الليل — ضوء القمر (Official Video)', 'ضوء القمر', 'الليل', 'ضوء القمر']
    ]) assert.deepEqual(clean({ title, artist }), { track, artist: performer, album: '' }, title);
    assert.match(songHash('Blinding Lights', 'The Weeknd'), /^[0-9a-f]{64}$/);
    assert.equal(songHash('Blinding Lights', 'The Weeknd'), songHash('blinding lights', 'the weeknd'));
    const lines = parseLrc('[ar:Artist]\n[offset:+500]\n[01:20.00][00:12.34]Shíning lights\n[00:22]\n[00:99]bad');
    assert.deepEqual(lines, [{ t: 11.84, text: 'Shíning lights' }, { t: 21.5, text: '' }, { t: 79.5, text: 'Shíning lights' }]);
    assert.deepEqual(analyse(lines).hook, ['shining', 'lights']);
    assert.deepEqual(analyse(lines).lines.map(line => line.start), [true, false, false]);
    const enhanced = analyse(parseLrc('[offset:+200]\n[0:01.20][0:05.20]<0:01.20>Rise <0:02.30>again<0:03.40>'));
    assert.deepEqual(enhanced.lines.map(line => [line.t, line.text, line.wordSync, line.words.map(word => word.at), ms(line.end)]),
      [[1, 'Rise again', true, [0, 1.1], 3.2], [5, 'Rise again', true, [0, 1.1], 7.2]]);
    const scripts = analyse(parseLrc('[0:01]बारिश का संगीत\n[0:04]<0:04>夜空<0:05>の音楽\n[0:06]الليل قمر\n[0:09]123 étoiles'));
    assert.deepEqual(scripts.lines.map(line => line.words.map(word => word.text)),
      [['बारिश', 'का', 'संगीत'], ['夜空', 'の音楽'], ['الليل', 'قمر'], ['123', 'etoiles']]);
    assert.equal(scripts.lines[1].words[1].at, 1);
    assert.equal(fromFile('[0:01]<0:01.1>Local <0:01.5>line', 70).lines[0].words[1].at, 0.5);
    assert.equal(fromFile('Just text\nA second line', 70).status, 'plain');
    assert.equal(fromFile(' ', 70), null);
    assert.equal(fromFile('x'.repeat(FIELD_LIMIT + 1), 70), null);
    assert.equal(fromFile('[0:00]' + 'a'.repeat(1100), 70), null);
    assert.deepEqual(parseLrc('[00:01]'.repeat(1500) + 'x'.repeat(300)), []);
    const yaml = 'version: "1.0"\nmetadata:\n  title: Track\nlines:\n- text: "Shining lights "\n  start_ms: 1000\n  end_ms: 2000\n  words:\n  - text: "Shining "\n    start_ms: 1250\n    end_ms: 1900';
    assert.deepEqual(analyse(parseLyricsfile(yaml)).lines[0].words, [{ text: 'shining', at: 0.25, content: true }]);
    assert.equal(analyse(parseLyricsfile(yaml)).lines[0].wordSync, true);
    assert.equal(parseLyricsfile(yaml + '\n    other: 3'), null);
    const startsOnly = parseLyricsfile("version: '1.0'\nmetadata:\n  language: en\nlines:\n- text: Stuck in my head\n  start_ms: 16820\n  end_ms: 18000\n  words:\n  - text: 'Stuck '\n    start_ms: 16820\n  - text: 'in '\n    start_ms: 17120\n  - text: 'my '\n    start_ms: 17235\n  - text: 'head'\n    start_ms: 17451");
    assert.deepEqual(analyse(startsOnly).lines[0].words.map(word => [word.text, word.at]), [['stuck', 0], ['in', 0.3], ['my', 0.415], ['head', 0.631]]);
    assert.equal(parseLyricsfile(yaml + '\nplain: |-\n  Shining lights').length, 1, 'a plain block after the lines ends them');
    const split = { t: 1, text: "I can't see clearly", words: [['I ', 1], ["can't ", 1.2], ['see ', 1.5], ['clear', 2], ['ly', 2.3]]
      .map(([text, t]) => ({ text, t })) };
    assert.deepEqual(analyse([split]).lines[0].words, [
      { text: 'i', at: 0, content: false },
      { text: "can't", at: 0.2, content: false },
      { text: 'see', at: 0.5, content: false },
      { text: 'clearly', at: 1, content: true }
    ]);
    assert.deepEqual(analyse([split]).words, ['clearly']);
    // Smoothed clock model unit checks: slew without jump, snap on seek, freeze on pause, honour playbackRate.
    const clk = createClock();
    assert.equal(clk.update({ duration: 120, currentTime: 10, paused: false, rate: 1, sampleAt: 1000, now: 1020 }).snapped, true);
    assert.ok(Math.abs(clk.position(1020) - 10.02) < 1e-6);
    assert.ok(Math.abs(clk.position(1270) - 10.27) < 1e-6);
    // Small +80 ms error slews smoothly with zero discontinuity at update instant
    const beforeSlew = clk.position(1270);
    const slewRes = clk.update({ duration: 120, currentTime: 10.34, paused: false, rate: 1, sampleAt: 1260, now: 1270 });
    assert.equal(slewRes.snapped, false);
    assert.ok(Math.abs(slewRes.position - beforeSlew) < 1e-6, 'no jump on small error');
    assert.ok(clk.position(1620) > beforeSlew + 0.35 + 0.04, 'slews toward measured time');
    // Negative small error never moves backwards
    const beforeNeg = clk.position(1620);
    clk.update({ duration: 120, currentTime: beforeNeg - 0.12, paused: false, rate: 0.5, sampleAt: 1620, now: 1620 });
    assert.ok(clk.position(1650) >= beforeNeg, 'negative slew stays monotonic');
    // Seek (>0.25 s) snaps immediately
    const seekRes = clk.update({ duration: 120, currentTime: 45, paused: false, rate: 1.5, sampleAt: 2000, now: 2010 });
    assert.equal(seekRes.snapped, true);
    assert.ok(Math.abs(seekRes.position - 45.015) < 1e-6);
    assert.ok(Math.abs(clk.position(3010) - 46.515) < 1e-6, 'honours 1.5x playbackRate');
    // Pause freezes immediately
    clk.update({ duration: 120, currentTime: 46.5, paused: true, rate: 1.5, sampleAt: 3010, now: 3010 });
    assert.equal(clk.paused, true);
    assert.equal(clk.position(3010), 46.5);
    assert.equal(clk.position(5010), 46.5);
    // Clip alignment: a 10 s clip that starts 30 s into a music video whose song starts 6.2 s late.
    const song = analyse(parseLrc('[00:20.00]Burning bright tonight\n[00:24.00]Golden river running\n[00:28.50]Burning bright tonight\n[00:33.00]Silver morning'));
    // Scribe marks each line's first word SCRIBE_LEAD.line early; inner words land wherever the singer puts them;
    // one word is misheard.
    const heard = [['burning', 19.88], ['bright', 20.3], ['tonight', 20.7], ['golden', 23.88], ['river', 24.4], ['runing', 24.9]]
      .map(([text, at]) => ({ text, start: at + 6.2 - 30 }));
    const aligned = alignTranscript(heard, song.lines, 30, { lo: -2, hi: 9 });
    assert.ok(aligned && Math.abs(aligned.offset - 6.2) < 0.02 && aligned.words >= 2, JSON.stringify(aligned));
    assert.equal(alignTranscript([{ text: 'nothing', start: 1 }, { text: 'matches', start: 2 }], song.lines, 30), null);
    assert.equal(alignTranscript(heard.slice(0, 2), song.lines, 30), null, 'two words are not enough');
    // Over a whole video's range a repeated line fits both its places, so one such clip stays unplaced (§279)...
    const chorus = heard.slice(0, 3), wide = { lo: -40, hi: 60 };
    assert.equal(alignTranscript(chorus, song.lines, 30, wide), null, 'a repeated line alone is ambiguous');
    // ...until a later clip, pooled in media time, hears a line that occurs once.
    const pooled = [...chorus, ...heard.slice(3)].map(word => ({ text: word.text, start: word.start + 30 }));
    const placed = alignTranscript(pooled, song.lines, 0, wide);
    assert.ok(placed && Math.abs(placed.offset - 6.2) < 0.02, JSON.stringify(placed));
    // Words that occur once settle where a clip sits; repeated chorus openings then give the exact shift.
    const stamp = t => `[${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}]`;
    const hook = analyse(parseLrc([stamp(10) + 'Velvet morning', ...[20, 50, 80].flatMap(t =>
      [stamp(t) + 'Burning bright tonight', stamp(t + 4) + 'Shining stars above'])].join('\n')));
    const sung = [['velvet', 9.88], ['morning', 10.4], ['burning', 19.88], ['bright', 20.3], ['tonight', 20.7],
      ['shining', 23.88], ['stars', 24.3], ['above', 24.7]].map(([text, at]) => ({ text, start: at + 6.2 }));
    const settled = alignTranscript(sung, hook.lines, 0, wide);
    assert.ok(settled && Math.abs(settled.offset - 6.2) < 0.02, JSON.stringify(settled));
    const record = trackName => ({ trackName, artistName: cleaned.artist, duration: 180, syncedLyrics: '[00:02]Shining lights' });
    const json = value => Response.json(value);
    const missing = () => new Response('missing', { status: 404 });
    const run = async (track, replies, expected, status) => {
      const paths = [];
      const result = await lookup({ ...cleaned, track, duration: 180 }, {
        base: 'http://127.0.0.1', userAgent: 'Epoch/test', fetch: async (url, options) => {
          assert.equal(options.headers['User-Agent'], 'Epoch/test');
          paths.push(url.pathname + (url.searchParams.has('q') ? '?q' : ''));
          const reply = replies.shift();
          return typeof reply === 'function' ? reply() : reply;
        }
      });
      assert.deepEqual(paths, expected);
      assert.equal(result.status, status);
    };
    await run('Direct', [json(record('Direct'))], ['/api/get'], 'synced');
    await run('Search', [missing(), json([record('Search')])], ['/api/get', '/api/search'], 'synced');
    await run('Query', [missing(), json([]), json([record('Query')])], ['/api/get', '/api/search', '/api/search?q'], 'synced');
    await run('Bad body', [new Response('html'), new Response('x'.repeat(BODY_LIMIT + 1), {
      headers: { 'Content-Type': 'application/json' }
    })], ['/api/get', '/api/search'], 'unavailable');
    const down = () => { throw new TypeError('fetch failed'); };
    await run('Offline', [down, down], ['/api/get', '/api/search'], 'unavailable');
    await run('Offline', [json(record('Offline'))], ['/api/get'], 'synced');
    await run('Not found', [missing(), json([]), json([])], ['/api/get', '/api/search', '/api/search?q'], 'none');
    await run('Not found', [], [], 'none');
    // Among records within 2 s of the media length, the word-timed one wins over a closer line-only one.
    const lineOnly = { trackName: 'Prefer', artistName: 'Fixture', duration: 180, syncedLyrics: '[00:02]Line only' };
    const wordTimed = { ...lineOnly, duration: 181, hasWordSync: true, syncedLyrics: '[00:02]Word timed', lyricsfile: yaml };
    const preferred = await lookup({ track: 'Prefer', artist: 'Fixture', album: '', duration: 180 }, {
      base: 'http://127.0.0.1', userAgent: 'Epoch/test', fetch: async url => url.pathname === '/api/get' ? missing() : json([lineOnly, wordTimed])
    });
    assert.equal(preferred.lines[0].wordSync, true, 'word-timed record preferred');
    // A far record does not end the search: a later search may hold the cut that matches the video (§279).
    // Free-text results may be other songs of the artist; only this song's own cuts can replace a found record.
    const cutOf = (trackName, duration, text) => ({ trackName, artistName: 'Fixture', duration, syncedLyrics: '[00:02]' + text });
    const album = cutOf('Cut', 150, 'Album cut'), video = cutOf('Cut (Music Video)', 181, 'Video cut');
    const paths = [];
    const cut = await lookup({ track: 'Cut', artist: 'Fixture', album: '', duration: 180 }, {
      base: 'http://127.0.0.1', userAgent: 'Epoch/test', fetch: async url => {
        paths.push(url.pathname + (url.searchParams.has('q') ? '?q' : ''));
        return url.pathname === '/api/get' ? missing()
          : json(url.searchParams.has('q') ? [album, cutOf('Another song', 180, 'Other'), video] : [album]);
      }
    });
    assert.deepEqual([cut.duration, paths], [181, ['/api/get', '/api/search', '/api/search?q']]);
    const moon = { track: 'Moon', artist: 'Aria', album: 'Skies', duration: 180 };
    assert.equal(clean({ title: 'Aria - Live Forever (Official Video)', artist: 'Label' }).track, 'Live Forever');
    assert.equal(clean({ title: 'Moon - Live in Porto', artist: 'AriaVEVO' }).track, 'Moon - Live in Porto');
    assert(identity({ track: 'Moon', artist: 'Night Signals' }, clean({ title: 'Moon', artist: 'NightSignalsVEVO' })));
    assert.equal(clean({ title: 'Aria — Moon — [Official Lyrics Video]', artist: 'Aria' }).track, 'Moon');
    assert.equal(clean({ title: 'Moon (Official Lyrics Video) · Aria', artist: 'Aria' }).track, 'Moon');
    assert.equal(clean({ title: 'Moon · Aria · Rain', artist: 'Aria, Rain' }).track, 'Moon');
    assert.equal(clean({ title: 'Aria: Moon · Part II', artist: 'Aria' }).track, 'Moon · Part II');
    assert.equal(clean({ title: '月夜【Official Music Video】', artist: 'Aria' }).track, '月夜');
    assert.equal(clean({ title: 'Moon: Part II', artist: 'Aria' }).track, 'Moon: Part II');
    assert.equal(clean({ title: 'Moon · Part II', artist: 'Aria' }).track, 'Moon · Part II');
    for (const [title, artist, track] of [
      ['Moon • Aria • Rain', 'Aria, Rain', 'Moon'], ['Moon • Part II', 'Aria', 'Moon • Part II'],
      ['風の家「海の底」Official Music Video', '風の家', '海の底'], ['光《月光》【官方完整版MV】', '光', '月光'],
      ['風の家『光』', '夜', '風の家『光』'], ['光「月光」 Part II', '光', '光「月光」 Part II'],
      ['Rui — Mar (Clipe Oficial)', 'Rui', 'Mar'], ['Mar (Vídeo Oficial)', 'Rui', 'Mar'],
      ['Lumière — Écho (Clip officiel)', 'Lumière', 'Écho'], ['Ночь (официальное видео)', 'Маяк', 'Ночь']
    ]) assert.equal(clean({ title, artist }).track, track, title);
    for (const suffix of ['(Video Games)', '(Clean Slate)', '(Lyrics for a Friend)', '(Video Oficial en Vivo)', '（ライブMV）']) {
      const track = 'Moon ' + suffix;
      assert.equal(clean({ title: track, artist: 'Aria' }).track, track);
      assert.equal(identity({ track, artist: 'Aria' }, moon), 0);
    }
    assert.equal(identity({ track: 'Moon', artist: 'Jo & Lin' }, { ...moon, artist: 'Jolin' }), 0);
    assert.equal(identity({ track: 'Moon', artist: 'Aria x Rain' }, { ...moon, artist: 'Aria, Rain' }), FULL);
    assert.equal(identity({ track: 'Moon', artist: 'Rain & Aria' }, { ...moon, artist: 'Aria, Rain' }), FULL);
    const right = { ...record('Moon'), artistName: 'Aria', albumName: 'Skies', duration: 181 };
    const wrong = [{ ...right, trackName: 'Moonlight', duration: 180 }, { ...right, artistName: 'Maria', duration: 180 },
      { ...right, artistName: '', duration: 180 }, { ...right, trackName: 'Moon (Live)', duration: 180 }];
    const local = { base: 'https://fixture.invalid', userAgent: 'Epoch/test' };
    let identified = false;
    assert.equal((await lookup(moon, { ...local, fetch: async () => json({ ...right, instrumental: true }),
      identify: () => { identified = true; } })).status, 'instrumental');
    assert(!identified);
    const duet = { ...right, artistName: 'Aria & Rain', duration: 180 };
    const other = { ...duet, artistName: 'Aria × Sky' };
    async function catalogue(get, search, query, expected, meta = moon) {
      let n = 0;
      const result = await lookup(meta, { ...local, owner: {}, identify: () => { identified = true; },
        fetch: async url => {
          n++;
          return url.pathname === '/api/get' ? (get ? json(get) : missing())
            : json(url.searchParams.has('q') ? query : search);
        } });
      assert.equal(n, expected);
      assert(!identified, 'neither uncertainty nor a confirmed instrumental is a paid fallback');
      return result;
    }
    const feature = (singer, id) => ({ ...right, id, duration: 180, trackName: 'Moon (feat. ' + singer + ')' });
    const mina = feature('Mina', 90), sky = feature('Sky', 91);
    const featuring = { ...clean({ title: 'Aria - Moon (feat. Mina)', artist: 'Aria Official' }), duration: 180 };
    assert.deepEqual(featuring, { track: 'Moon', artist: 'Aria', album: '', featured: 'mina', duration: 180 });
    for (const [title, artist] of [['Moon [ft. Mína]', 'Aria'], ['Moon (ft.Mina)', 'Aria'], ['Moon featuring Mina', 'Aria'],
      ['Moon • Aria feat. Mina', 'Aria'], ['Moon', 'Aria ft. Mina'], ['Moon', 'Aria, Mina']]) {
      const current = clean({ title, artist });
      assert.equal(identity({ track: mina.trackName, artist: mina.artistName }, current), FULL);
    }
    assert.equal(clean({ title: 'Moon ft. Mina - Demo', artist: 'Aria' }).track, 'Moon - Demo');
    assert.equal(clean({ title: 'Moon (feat. Mina Remix)', artist: 'Aria' }).track, 'Moon (feat. Mina Remix)');
    assert.equal((await catalogue(sky, [mina], [], 2, featuring)).recordId, 90);
    assert.equal((await catalogue({ ...sky, instrumental: true }, [mina], [], 2, featuring)).recordId, 90);
    assert.equal((await catalogue({ ...sky, instrumental: true }, [], [], 3, featuring)).status, 'uncertain');
    assert.equal((await catalogue(sky, [sky], [], 3, featuring)).status, 'choose');
    assert.equal((await catalogue({ ...sky, artistName: 'Mina', trackName: 'Moon' }, [], [], 3, featuring)).status, 'choose');
    assert.equal((await catalogue(right, [right], [], 3, featuring)).artist, 'Aria');
    assert.equal((await catalogue(mina, [mina, right], [], 2)).track, 'Moon');
    const choices = await catalogue(sky, [mina], [{ ...mina, artistName: 'Aria, Mina', trackName: 'Moon' }], 3);
    assert.deepEqual(choices.choices.map(item => item.recordId), [91, 90]);
    const tagged = { ...clean({ title: 'Moon (feat. Sky)', artist: 'Aria' }), duration: 180 };
    const reused = { ...local, owner: {}, fetch: async url => {
      assert.equal(url.searchParams.get('track_name'), 'Moon');
      assert.equal(url.searchParams.get('artist_name'), 'Aria');
      return json(mina);
    } };
    assert.equal((await lookup(featuring, reused)).recordId, 90);
    assert.equal((await lookup(tagged, { ...reused, fetch: async () => json(sky) })).recordId, 91);
    assert.equal((await lookup(featuring, { ...reused, fetch: async () => json(sky) })).recordId, 90);
    assert.notEqual(songHash('Moon', 'Aria', featuring.featured), songHash('Moon', 'Aria', tagged.featured));
    assert.equal((await catalogue(right, [], [], 1)).artist, 'Aria');
    assert.equal((await catalogue(duet, [duet, right], [], 2)).artist, 'Aria');
    assert.equal((await catalogue({ ...duet, instrumental: true }, [duet], [right], 3)).artist, 'Aria');
    assert.equal((await catalogue(right, [duet], [], 2, { ...moon, artist: 'Aria, Rain' })).artist, 'Aria & Rain');
    assert.equal((await catalogue(duet, [duet], [], 3)).artist, duet.artistName);
    const optionsByArtist = await catalogue(duet, [duet], [other, { ...duet, artistName: 'Aria, Rain' }], 3);
    assert.equal(optionsByArtist.status, 'choose');
    assert.deepEqual(optionsByArtist.choices.map(item => item.artist), [duet.artistName, other.artistName]);
    assert.equal((await catalogue(null, [{ ...right, instrumental: true }], [], 3)).status, 'instrumental');
    const uncertain = await catalogue({ ...duet, instrumental: true }, [], [], 3);
    assert.equal(uncertain.status, 'uncertain');
    assert.equal(uncertain.choices, undefined);
    assert.equal((await catalogue(null, [{ ...right, instrumental: true }], [], 1, { ...moon, artist: '' })).status, 'uncertain');
    const plain = { ...right, syncedLyrics: '', plainLyrics: 'The shorter recording' };
    assert.equal((await catalogue(null, [{ ...right, duration: 3600 }, plain], [], 3)).status, 'plain');
    const options = { ...local, fetch: async url => url.pathname === '/api/get' ? json(wrong[0]) : json([...wrong, right]) };
    assert.equal((await lookup(moon, options)).duration, 181, 'the closer title prefix or artist substring cannot win');
    assert.equal((await lookup({ ...moon, album: 'Different' }, { ...local, fetch: async () => missing() })).status, 'none');
    assert.equal((await lookup({ ...moon, artist: '' }, options)).status, 'choose', 'ask for a performer on ambiguous titles');
    assert.equal((await lookup({ ...moon, track: '夜空' }, { ...local, fetch: async url =>
      url.pathname === '/api/get' ? missing() : json([{ ...right, trackName: '夜', duration: 180 },
        { ...right, trackName: '夜空' }]) })).track, '夜空');
    assert.equal((await lookup(moon, { ...local, owner: {}, fetch: async () => missing() })).status, 'none', 'per-profile cache');
    let identifiers = 0;
    const offline = { ...local, owner: {}, identify: () => { identifiers++; }, fetch: down };
    assert.equal((await lookup(moon, offline)).status, 'unavailable');
    assert.equal(identifiers, 0, 'transport errors do not spend a song identification request');
    let queryCount = 0;
    const manual = await search('Aria Moon 日本語', { ...local, fetch: async url => {
      queryCount++;
      assert.deepEqual([...url.searchParams], [['q', 'Aria Moon 日本語']]);
      return json([right, right, ...wrong, { ...right, instrumental: true }, null]);
    } });
    assert.equal(queryCount, 1);
    assert.equal(manual.choices.length, 5);
    assert.equal(prepare(manual.choices[0]).lines[0].text, 'Shining lights');
    let path;
    const saved = await recording(42, { ...local, fetch: async url => {
      path = url.pathname + url.search;
      return json({ ...right, id: 42 });
    } });
    assert.equal(path, '/api/get/42');
    assert.equal(saved.recordId, 42);
    assert.equal(saved.lines[0].text, 'Shining lights');
    assert.equal((await recording(42, { ...local, fetch: async () => missing() })).status, 'missing');
    assert.equal((await recording(42, { ...local, fetch: async () => json({ ...right, id: 41 }) })).status, 'missing');
    assert.equal((await recording(42, offline)).status, 'unavailable');
    assert.equal(identifiers, 0);
    let invalidCalls = 0;
    for (const id of [-1, 0, 1.5, '42', '../search', Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal((await recording(id, { ...local, fetch: () => { invalidCalls++; } })).status, 'missing');
    }
    assert.equal(invalidCalls, 0);
    await run('Throttled', [new Response(null, { status: 429, headers: { 'Retry-After': '10' } })], ['/api/get'], 'busy');
    await run('Blocked', [], [], 'busy');
    assert.equal((await search('Moon', offline)).status, 'busy');
    assert.equal((await recording(42, offline)).status, 'busy');
    assert.ok(retryAt > Date.now() + 9000);
    console.log('Visualizer LRC checks ok');
  }
  test().catch(error => { console.error(error); process.exitCode = 1; });
}
