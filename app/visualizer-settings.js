// The profile's visualizer choices (settings key `visualizer`): look, automatic placements and per-design options.
// bar/home/mini: null follows the system (on, off under Reduce motion); true/false is the owner's own choice.
'use strict';
const DESIGNS = Object.freeze(['constellation', 'glyph-rain', 'ink', 'kaleidoscope', 'liquid-metal', 'orbit', 'paradox', 'topography', 'tunnel', 'vinyl']);
const PALETTES = Object.freeze(['epoch', 'mono', 'ember', 'ice', 'neon']);
const DEFAULTS = Object.freeze({ design: 'orbit', palette: 'epoch', intensity: 1, bar: null, home: null, mini: null, options: Object.freeze({}), lyrics: false, lyricOffsets: Object.freeze({}), lyricAligns: Object.freeze({}), lyricRecordings: Object.freeze({}), songLookup: 'cheapest' });
const MAX_OPTIONS = 16, MAX_TEXT = 40, MAX_OFFSETS = 200, MAX_OFFSET = 2, MAX_ALIGN = 3600;
const roundOffset = value => Math.round(Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, value)) * 20) / 20;

function fail(message) { throw Object.assign(new Error(message), { code: 'bad-input' }); }
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** -> the normalised value; throws on a malformed one. Missing fields take their defaults. */
function normalizeAlign(value) {
  const validOffset = x => Number.isFinite(x) && Math.abs(x) <= MAX_ALIGN;
  const round = x => Math.round(x * 1000) / 1000;
  if (validOffset(value)) return round(value);
  if (!Array.isArray(value) || !value.length || value.length > 8) return null;
  let previous = -1;
  const pairs = [];
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2 || !validOffset(pair[1])) return null;
    const [from, offset] = pair;
    if (!pairs.length) {
      if (from !== null) return null;
    } else {
      if (!Number.isFinite(from) || from < 0 || from > 14400 || round(from) <= previous) return null;
      previous = round(from);
    }
    pairs.push([pairs.length ? previous : null, round(offset)]);
  }
  return pairs;
}

function validate(value) {
  const v = obj(value) || {};
  const out = { ...DEFAULTS, options: {}, lyricOffsets: {}, lyricAligns: {} };
  if (v.design !== undefined) { if (!DESIGNS.includes(v.design)) fail('Choose a visualizer design'); out.design = v.design; }
  if (v.palette !== undefined) { const pal = v.palette === 'dot' ? 'epoch' : v.palette; if (!PALETTES.includes(pal)) fail('Choose a visualizer palette'); out.palette = pal; }
  if (v.intensity !== undefined) {
    if (typeof v.intensity !== 'number' || !Number.isFinite(v.intensity)) fail('Choose a visualizer intensity');
    out.intensity = Math.min(1.7, Math.max(0.3, v.intensity));
  }
  for (const k of ['bar', 'home', 'mini']) {
    if (v[k] === undefined) continue;
    if (v[k] !== null && typeof v[k] !== 'boolean') fail('Choose on or off');
    out[k] = v[k];
  }
  if (v.lyrics !== undefined) { if (typeof v.lyrics !== 'boolean') fail('Choose on or off'); out.lyrics = v.lyrics; }
  if (v.lyricOffsets !== undefined) {
    const offsets = obj(v.lyricOffsets);
    if (!offsets) fail('Choose valid lyric timing offsets');
    const entries = Object.entries(offsets);
    const keep = entries.length > MAX_OFFSETS ? entries.slice(entries.length - MAX_OFFSETS) : entries;
    for (const [k, x] of keep) {
      if (!/^[0-9a-f]{64}$/.test(k) || typeof x !== 'number' || !Number.isFinite(x)) fail('Choose valid lyric timing offsets');
      const clamped = roundOffset(x);
      if (clamped !== 0) out.lyricOffsets[k] = clamped;
    }
  }
  // Where each music video's lyrics sit (§279): SHA-256 hex keys, seconds of shift, at most MAX_OFFSETS kept.
  if (v.lyricAligns !== undefined) {
    const aligns = obj(v.lyricAligns);
    if (!aligns) fail('Choose valid lyric alignments');
    for (const [k, x] of Object.entries(aligns).slice(-MAX_OFFSETS)) {
      const alignment = normalizeAlign(x);
      if (!/^[0-9a-f]{64}$/.test(k) || alignment === null) fail('Choose valid lyric alignments');
      out.lyricAligns[k] = alignment;
    }
  }
  // Only an explicit Remember action stores a numeric catalogue id. No lyrics,
  // artist, track, file path or submitted search string belongs in this map.
  if (v.lyricRecordings !== undefined) {
    const records = obj(v.lyricRecordings);
    if (!records) fail('Choose valid lyric recordings');
    out.lyricRecordings = {};
    for (const [k, id] of Object.entries(records).slice(-MAX_OFFSETS)) {
      if (!/^[0-9a-f]{64}$/.test(k) || !Number.isSafeInteger(id) || id < 1) fail('Choose valid lyric recordings');
      out.lyricRecordings[k] = id;
    }
  }
  if (v.songLookup !== undefined) {
    if (typeof v.songLookup !== 'string' || !/^(?:off|cheapest|[a-z0-9-]+:[\w.:/@-]{1,200})$/u.test(v.songLookup)) fail('Choose a song lookup model');
    out.songLookup = v.songLookup;
  }
  if (v.options !== undefined) {
    const all = obj(v.options);
    if (!all) fail('Choose valid design options');
    for (const [design, opts] of Object.entries(all)) {
      if (!DESIGNS.includes(design)) continue; // a removed design's options are dropped
      const o = obj(opts), entries = o ? Object.entries(o) : [];
      if (!o || entries.length > MAX_OPTIONS) fail('Choose valid design options');
      const clean = {};
      for (const [k, x] of entries) {
        if (!/^[a-z][a-zA-Z0-9]{0,23}$/.test(k)) fail('Choose valid design options');
        if (typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x))) clean[k] = x;
        else if (typeof x === 'string' && x.length <= MAX_TEXT) clean[k] = x;
        else fail('Choose valid design options');
      }
      out.options[design] = clean;
    }
  }
  return out;
}

function patch(store, value) {
  if (!obj(value)) return { ok: false, error: 'bad-input' };
  // Settings may forget all versions. Individual choices originate only in the reader.
  if ('lyricRecordings' in value && (!obj(value.lyricRecordings) || Object.keys(value.lyricRecordings).length)) {
    return { ok: false, error: 'forbidden' };
  }
  const saved = store.get('visualizer');
  if (value.options === undefined || !obj(value.options)) {
    return store.set('visualizer', { ...saved, ...value });
  }
  const options = { ...saved.options };
  for (const [design, fields] of Object.entries(value.options)) {
    if (!obj(fields)) return { ok: false, error: 'bad-input' };
    options[design] = { ...options[design], ...fields };
  }
  return store.set('visualizer', { ...saved, ...value, options });
}

function setRecording(store, hash, id) {
  if (!/^[0-9a-f]{64}$/.test(hash) || (id !== null && (!Number.isSafeInteger(id) || id < 1))) {
    return { ok: false, error: 'bad-input' };
  }
  const saved = store.get('visualizer'), next = { ...saved.lyricRecordings };
  delete next[hash];
  if (id !== null) next[hash] = id;
  const keys = Object.keys(next);
  while (keys.length > MAX_OFFSETS) delete next[keys.shift()];
  return store.set('visualizer', { ...saved, lyricRecordings: next });
}

/** Update one per-song lyric offset (keyed by SHA-256 hex hash) with a 200-entry LRU bound. */
function setLyricOffset(store, hash, offset) {
  if (!/^[0-9a-f]{64}$/.test(hash) || typeof offset !== 'number' || !Number.isFinite(offset)) return { ok: false, error: 'bad-input' };
  const saved = store.get('visualizer');
  const next = { ...(saved.lyricOffsets || {}) };
  delete next[hash];
  const clamped = roundOffset(offset);
  if (clamped !== 0) next[hash] = clamped;
  const keys = Object.keys(next);
  while (keys.length > MAX_OFFSETS) delete next[keys.shift()];
  return store.set('visualizer', { ...saved, lyricOffsets: next });
}

/** Remember or forget (null) where one video's lyrics sit, with the same 200-entry LRU bound. */
function setLyricAlign(store, hash, offset) {
  const alignment = normalizeAlign(offset);
  if (!/^[0-9a-f]{64}$/.test(hash) || (offset !== null && alignment === null)) return { ok: false, error: 'bad-input' };
  const saved = store.get('visualizer');
  const next = { ...(saved.lyricAligns || {}) };
  delete next[hash];
  if (alignment !== null) next[hash] = alignment;
  const keys = Object.keys(next);
  while (keys.length > MAX_OFFSETS) delete next[keys.shift()];
  return store.set('visualizer', { ...saved, lyricAligns: next });
}

/** Effective on/off for an automatic placement: the owner's choice, else on unless Reduce motion is on. */
function placementOn(settings, which, reduceMotion) {
  const v = settings && settings[which];
  return typeof v === 'boolean' ? v : !reduceMotion;
}

module.exports = { DESIGNS, PALETTES, DEFAULTS, MAX_OFFSETS, MAX_OFFSET, roundOffset, validate, patch, setRecording, setLyricOffset, setLyricAlign, placementOn };

if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(validate(undefined), { ...DEFAULTS, options: {}, lyricOffsets: {}, lyricAligns: {} });
  assert.deepEqual(validate({ design: 'ink', palette: 'ice', intensity: 9, bar: false, lyrics: true }).intensity, 1.7);
  assert.equal(validate({ intensity: 0 }).intensity, 0.3);
  assert.throws(() => validate({ design: 'aurora' }), /design/);
  assert.throws(() => validate({ palette: 'pink' }), /palette/);
  assert.throws(() => validate({ home: 'yes' }), /on or off/);
  assert.throws(() => validate({ lyrics: 1 }), /on or off/);
  assert.deepEqual(validate({ options: { orbit: { rings: 7, trails: true, word: 'dot' }, gone: { x: 1 } } }).options, { orbit: { rings: 7, trails: true, word: 'dot' } });
  assert.throws(() => validate({ options: { orbit: { rings: Infinity } } }), /options/);
  assert.throws(() => validate({ options: { orbit: { word: 'x'.repeat(41) } } }), /options/);
  assert.throws(() => validate({ options: { orbit: { __proto__x: 1 } } }), /options/);
  assert.throws(() => validate({ options: { orbit: Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['k' + i, i])) } }), /options/);
  const h = i => i.toString(16).padStart(64, '0');
  assert.deepEqual(validate({ lyricOffsets: { [h(1)]: 0.14, [h(2)]: 9, [h(3)]: 0 } }).lyricOffsets, { [h(1)]: 0.15, [h(2)]: 2 });
  assert.throws(() => validate({ lyricOffsets: { 'Artist - Song': 0.1 } }), /timing offsets/);
  assert.throws(() => validate({ lyricOffsets: { [h(1)]: Infinity } }), /timing offsets/);
  const overflow = Object.fromEntries(Array.from({ length: 205 }, (_, i) => [h(i + 1), 0.1]));
  const bounded = validate({ lyricOffsets: overflow }).lyricOffsets;
  assert.equal(Object.keys(bounded).length, 200);
  assert.ok(!(h(1) in bounded) && !(h(5) in bounded) && (h(6) in bounded) && (h(205) in bounded));
  let mem = validate({});
  const fakeStore = { get: () => mem, set: (_k, v) => { mem = validate(v); return { ok: true }; } };
  assert.throws(() => validate({ lyricRecordings: { 'song title': 1 } }), /recordings/);
  for (const id of [-1, 0, '41', 4.5, 1e20, [34]]) {
    assert.throws(() => validate({ lyricRecordings: { [h(1)]: id } }), /recordings/);
    assert.equal(setRecording(fakeStore, h(1), id).ok, false);
  }
  assert.equal(patch(fakeStore, { lyricRecordings: { [h(1)]: 42 } }).ok, false);
  assert.equal(setRecording(fakeStore, h(1), 42).ok, true);
  assert.equal(validate(JSON.parse(JSON.stringify(mem))).lyricRecordings[h(1)], 42);
  assert.equal(setRecording(fakeStore, h(1), null).ok, true);
  assert.deepEqual(mem.lyricRecordings, {});
  const many = Object.fromEntries(Array.from({ length: 205 }, (_, i) => [h(i + 1), i + 1]));
  mem = validate({ lyricRecordings: many });
  assert.deepEqual(Object.keys(mem.lyricRecordings), Object.keys(many).slice(5));
  assert.equal(setRecording(fakeStore, h(206), 206).ok, true);
  assert.ok(!(h(6) in mem.lyricRecordings));
  assert.equal(patch(fakeStore, { lyricRecordings: {} }).ok, true);
  assert.deepEqual(mem.lyricRecordings, {});
  for (let i = 1; i <= 200; i++) setLyricOffset(fakeStore, h(i), 0.1);
  setLyricOffset(fakeStore, h(1), -0.15); // touch h(1) as MRU
  setLyricOffset(fakeStore, h(201), 0.05); // evicts h(2), not h(1)
  assert.equal(mem.lyricOffsets[h(1)], -0.15);
  assert.ok(!(h(2) in mem.lyricOffsets) && mem.lyricOffsets[h(201)] === 0.05);
  assert.deepEqual(validate({ lyricAligns: { [h(1)]: 41.23456, [h(2)]: -12 } }).lyricAligns, { [h(1)]: 41.235, [h(2)]: -12 });
  assert.throws(() => validate({ lyricAligns: { [h(1)]: 3601 } }), /alignments/);
  assert.throws(() => validate({ lyricAligns: { 'Artist - Song': 1 } }), /alignments/);
  const pairs = [[null, 2.34567], [0, -10], [85.34567, 12.34567]];
  const rounded = [[null, 2.346], [0, -10], [85.346, 12.346]];
  assert.deepEqual(validate({ lyricAligns: { [h(1)]: pairs } }).lyricAligns[h(1)], rounded);
  setLyricAlign(fakeStore, h(7), pairs);
  assert.deepEqual(mem.lyricAligns[h(7)], rounded);
  for (const invalid of [[], [[0, 2]], [[null, 1], [null, 2]], [[null, 1], [14401, 2]],
    [[null, 1], [1, 2], [1.0001, 3]], [[null, 1], [1, Infinity]], Array(9).fill([null, 1])]) {
    assert.throws(() => validate({ lyricAligns: { [h(1)]: invalid } }), /alignments/);
    assert.equal(setLyricAlign(fakeStore, h(7), invalid).ok, false);
  }
  setLyricAlign(fakeStore, h(7), 41.5);
  assert.equal(mem.lyricAligns[h(7)], 41.5);
  setLyricAlign(fakeStore, h(7), null);
  assert.ok(!(h(7) in mem.lyricAligns));
  assert.equal(setLyricAlign(fakeStore, h(7), NaN).ok, false);
  assert.equal(placementOn(validate({}), 'home', false), true);
  assert.equal(placementOn(validate({}), 'home', true), false);
  assert.equal(placementOn(validate({ home: true }), 'home', true), true);
  assert.equal(placementOn(validate({ mini: false }), 'mini', false), false);
  assert.equal(validate({ palette: 'dot' }).palette, 'epoch');
  assert.equal(validate({ palette: 'epoch' }).palette, 'epoch');
  console.log('visualizer-settings self-check ok');
}
