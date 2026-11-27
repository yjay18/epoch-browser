// The profile's visualizer choices (settings key `visualizer`): look, automatic placements and per-design options.
// bar/home/mini: null follows the system (on, off under Reduce motion); true/false is the owner's own choice.
'use strict';
const DESIGNS = Object.freeze(['constellation', 'glyph-rain', 'ink', 'kaleidoscope', 'liquid-metal', 'orbit', 'topography', 'tunnel', 'vinyl']);
const PALETTES = Object.freeze(['dot', 'mono', 'ember', 'ice', 'neon']);
const DEFAULTS = Object.freeze({ design: 'orbit', palette: 'dot', intensity: 1, bar: null, home: null, mini: null, options: Object.freeze({}), lyrics: false, songLookup: 'cheapest' });
const MAX_OPTIONS = 16, MAX_TEXT = 40;

function fail(message) { throw Object.assign(new Error(message), { code: 'bad-input' }); }
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** -> the normalised value; throws on a malformed one. Missing fields take their defaults. */
function validate(value) {
  const v = obj(value) || {};
  const out = { ...DEFAULTS, options: {} };
  if (v.design !== undefined) { if (!DESIGNS.includes(v.design)) fail('Choose a visualizer design'); out.design = v.design; }
  if (v.palette !== undefined) { if (!PALETTES.includes(v.palette)) fail('Choose a visualizer palette'); out.palette = v.palette; }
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

/** Effective on/off for an automatic placement: the owner's choice, else on unless Reduce motion is on. */
function placementOn(settings, which, reduceMotion) {
  const v = settings && settings[which];
  return typeof v === 'boolean' ? v : !reduceMotion;
}

module.exports = { DESIGNS, PALETTES, DEFAULTS, validate, patch, placementOn };

if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(validate(undefined), { ...DEFAULTS, options: {} });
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
  assert.equal(placementOn(validate({}), 'home', false), true);
  assert.equal(placementOn(validate({}), 'home', true), false);
  assert.equal(placementOn(validate({ home: true }), 'home', true), true);
  assert.equal(placementOn(validate({ mini: false }), 'mini', false), false);
  console.log('visualizer-settings self-check ok');
}
