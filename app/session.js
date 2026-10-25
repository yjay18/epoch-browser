// Session restore: which tabs were open (URL only), which one was active, per space. Main process, no Electron.
// OWNER: SPACES builder (pass 3); PROFILES-CORE in pass 4.5; SPLIT in pass D1 (the splits key). Contract: ARCHITECTURE.md
// 13.4, 14.6, 17.3.7 and 25.5.
// Never stores titles, favicons, history, form data or cookies. Pass 4.5: one file per profile folder, keyed by that
// profile's space ids (the ids argument; pass 3's four names when omitted).
const fs = require('node:fs');
const path = require('node:path');
const { normalizeInput, isAllowedUrl, isSettingsUrl, HOME_URL, HOME_LABEL } = require('./tabs');
const { NAMES } = require('./spaces');

const FILE = 'session.json';
const MAX_TABS = 50;
const MAX_URL = 2048;

const { writePrivate } = require('./store'); // re-exported below for keys.js (pass 2 import path)

// dot://home or a web/project URL; never the settings page (it is never restored, 14.4).
const restorable = url => typeof url === 'string' && url.length <= MAX_URL &&
  (url === HOME_LABEL || (isAllowedUrl(url) && !isSettingsUrl(url)));

/**
 * One saved tab list -> normalized, home first, exactly one active; [] if not an array or over 50 entries (13.4).
 * index (pass D1): an optional Map filled with saved index -> index in the result, for the split pairs.
 */
function clean(list, index) {
  if (!Array.isArray(list) || list.length > MAX_TABS) return [];
  const out = [];
  for (const [k, t] of list.entries()) {
    if (!restorable(t && t.url)) continue;
    const n = normalizeInput(t.url);
    if (n.ok && !n.internal) out.push({ url: n.home ? HOME_URL : n.url, active: t.active === true, k });
  }
  const act = out.find(t => t.active); // the first saved active entry, picked before home moves
  const i = out.findIndex(t => t.url === HOME_URL); // a home tab is always present, and first
  out.unshift(i < 0 ? { url: HOME_URL, active: false } : out.splice(i, 1)[0]);
  if (index) out.forEach((t, j) => { if (t.k !== undefined) index.set(t.k, j); });
  return out.map((t, j) => ({ url: t.url, active: act ? t === act : j === 0 }));
}

// pass D1 (25.5): a space's split pairs, {a, b, ratio} with a = left and b = right as indices into its saved tabs.
const MAX_SPLITS = MAX_TABS / 2;
const ratioOf = r => (typeof r === 'number' && Number.isFinite(r) ? Math.min(0.8, Math.max(0.2, r)) : 0.5);
/** Saved pairs -> indices into the cleaned list (index: saved -> cleaned); junk, stale and overlapping pairs go. */
function cleanSplits(list, index) {
  if (!Array.isArray(list) || list.length > MAX_SPLITS) return [];
  const out = [], used = new Set();
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    const a = index.get(p.a), b = index.get(p.b);
    if (a === undefined || b === undefined || a === b || used.has(a) || used.has(b)) continue;
    used.add(a); used.add(b);
    out.push({ a, b, ratio: ratioOf(p.ratio) });
  }
  return out;
}
/** A space's tabs.listAll() entry -> what goes in the file: its tabs, plus its pairs (from TabState.split) when any. */
function keepSpace(list = {}) {
  const tabs = keep(list), kept = (list.tabs || []).filter(t => restorable(t.url)).slice(0, MAX_TABS);
  const at = new Map(kept.map((t, i) => [t.id, i]));
  const splits = kept.filter(t => t.split && t.split.side === 'left' && at.has(t.split.with))
    .map(t => ({ a: at.get(t.id), b: at.get(t.split.with), ratio: ratioOf(t.split.ratio) }));
  return splits.length ? { tabs, splits } : { tabs };
}

/** tabs.list()-shaped {tabs, activeId} -> what goes in the file. */
const keep = ({ tabs = [], activeId = null } = {}) =>
  tabs.filter(t => restorable(t.url)).slice(0, MAX_TABS).map(t => ({ url: t.url, active: t.id === activeId }));

const readFile = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); } catch { return null; } };

/** v1 only (pass 2; kept for e2e). @returns {{url:string, active:boolean}[]} [] if missing or bad */
function load(dir) {
  const data = readFile(dir);
  return data && data.v === 1 ? clean(data.tabs) : [];
}

/** v1 only (pass 2; kept for e2e). @param {{tabs:{id:number,url:string}[], activeId:number|null}} list  tabs.list(). Synchronous. */
function save(dir, list) {
  writePrivate(path.join(dir, FILE), JSON.stringify({ v: 1, tabs: keep(list) }));
}

// ---- pass 3 (14.6): per-space restore. main.js calls only loadAll / saveAll. ----
// File v2: {"v":2,"current":"work","spaces":{"home":{"tabs":[{"url":"dot://home","active":false}]},"work":{…}}}
// Pass D1: a space may add "splits":[{"a":0,"b":1,"ratio":0.5}] (indices into its tabs as written); older builds ignore it.

/** The profile's space ids (spaces.of(P).ids()); pass 3's four when omitted. Home first when it is one of them. */
const known = ids => (Array.isArray(ids) && ids.length && ids.every(x => typeof x === 'string') ? ids : NAMES);
const first = ids => (ids.includes('home') ? 'home' : ids[0]);

/**
 * A v1 file loads as the home space (else the first). Unknown space ids are dropped, spaces with no saved tabs left
 * out, a bad `current` becomes the first space. Any read error -> a fresh start; the file is left alone (14.11).
 * @param {string} dir the profile's folder  @param {string[]} [ids] its space ids
 * Pass D1 (25.5): `splits` (only when a space has any) holds each space's pairs as indices into its returned list.
 * @returns {{ current: string, spaces: Object<string, {url:string, active:boolean}[]>, splits?: Object<string, {a:number, b:number, ratio:number}[]> }}
 */
function loadAll(dir, ids) {
  const names = known(ids), data = readFile(dir), spaces = {};
  if (data && data.v === 1) {
    const home = clean(data.tabs);
    return { current: first(names), spaces: home.length ? { [first(names)]: home } : {} };
  }
  if (!data || data.v !== 2 || !data.spaces || typeof data.spaces !== 'object') return { current: first(names), spaces };
  const splits = {};
  for (const name of names) { // only known ids, in the profile's order; never walks the parsed object's own keys
    const s = Object.hasOwn(data.spaces, name) ? data.spaces[name] : null;
    if (!s || !Array.isArray(s.tabs) || !s.tabs.length) continue;
    const index = new Map(), list = clean(s.tabs, index);
    if (!list.length) continue;
    spaces[name] = list;
    const pairs = cleanSplits(s.splits, index);
    if (pairs.length) splits[name] = pairs;
  }
  return { current: names.includes(data.current) ? data.current : first(names), spaces, ...(Object.keys(splits).length ? { splits } : {}) };
}

/**
 * @param {{current:string, spaces:Object<string,{tabs:{id:number,url:string}[], activeId:number|null}>}} all  a TabManager's listAll().
 * @param {string[]} [ids] the profile's space ids. Synchronous (runs in win 'close').
 */
function saveAll(dir, { current, spaces = {} }, ids) {
  const names = known(ids), out = {};
  for (const name of names) {
    const kept = Object.hasOwn(spaces, name) ? keepSpace(spaces[name]) : { tabs: [] };
    if (kept.tabs.length) out[name] = kept;
  }
  writePrivate(path.join(dir, FILE), JSON.stringify({ v: 2, current: names.includes(current) ? current : first(names), spaces: out }));
}

module.exports = { load, save, loadAll, saveAll, writePrivate };

// `node session.js` (part of `npm run check`): assert-based self-check in a temp dir.
if (require.main === module) {
  const assert = require('node:assert');
  const os = require('node:os');
  const { SETTINGS_URL, SETTINGS_LABEL } = require('./tabs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-session-'));
  const file = path.join(dir, FILE);
  const put = obj => fs.writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj));
  const EMPTY = { current: 'home', spaces: {} };
  try {
    // ---- v1 (pass 2) load/save, unchanged
    assert.deepStrictEqual(load(dir), [], 'missing file');
    // round trip: home stays first, the active tab survives, the file is owner-only
    save(dir, { activeId: 2, tabs: [{ id: 1, url: HOME_LABEL }, { id: 2, url: 'https://example.com/' }] });
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')),
      { v: 1, tabs: [{ url: HOME_LABEL, active: false }, { url: 'https://example.com/', active: true }] });
    assert.deepStrictEqual(load(dir), [{ url: HOME_URL, active: false }, { url: 'https://example.com/', active: true }]);
    // save drops what the tab guard would not load
    save(dir, { activeId: 1, tabs: [{ id: 1, url: 'chrome://gpu' }, { id: 2, url: 'http://localhost:4173/x' }] });
    assert.deepStrictEqual(load(dir), [{ url: HOME_URL, active: true }, { url: 'http://localhost:4173/x', active: false }]);
    // corrupt, wrong version, too many tabs
    put('{"v":1,"tabs":['); assert.deepStrictEqual(load(dir), []);
    put({ v: 2, tabs: [] }); assert.deepStrictEqual(load(dir), []);
    put({ v: 1, tabs: Array(51).fill({ url: HOME_LABEL }) }); assert.deepStrictEqual(load(dir), []);
    // bad entries are dropped; home is inserted first; the first entry is active when none is saved
    put({ v: 1, tabs: [{ url: 'javascript:alert(1)', active: true }, { url: 'file:///etc/passwd' }, { url: 42 },
      { url: 'https://a.com/' + 'x'.repeat(MAX_URL) }, null, { url: 'https://a.com/' }] });
    assert.deepStrictEqual(load(dir), [{ url: HOME_URL, active: true }, { url: 'https://a.com/', active: false }]);
    // home saved later in the list moves to the front; only the first saved active tab stays active
    put({ v: 1, tabs: [{ url: 'https://a.com/', active: true }, { url: HOME_LABEL, active: true }] });
    assert.deepStrictEqual(load(dir), [{ url: HOME_URL, active: false }, { url: 'https://a.com/', active: true }]);

    // ---- v2 (14.6)
    assert.deepStrictEqual(loadAll(dir + '-missing'), EMPTY, 'missing file');
    // v1 migration: a pass-2 file loads as the home space
    put({ v: 1, tabs: [{ url: HOME_LABEL }, { url: 'https://a.com/', active: true }] });
    assert.deepStrictEqual(loadAll(dir), { current: 'home', spaces: { home: [{ url: HOME_URL, active: false }, { url: 'https://a.com/', active: true }] } });
    // v2 round trip from a tabs.listAll() shape; settings and unloadable URLs are dropped, empty spaces left out
    saveAll(dir, { current: 'work', spaces: {
      home: { activeId: 1, tabs: [{ id: 1, url: HOME_LABEL }, { id: 2, url: SETTINGS_LABEL }] },
      work: { activeId: 4, tabs: [{ id: 3, url: HOME_LABEL }, { id: 4, url: 'https://w.example/' }, { id: 5, url: 'chrome://gpu' }] },
      personal: { activeId: 6, tabs: [{ id: 6, url: SETTINGS_LABEL }] },
      studio: { activeId: null, tabs: [] }
    } });
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 2, current: 'work', spaces: {
      home: { tabs: [{ url: HOME_LABEL, active: true }] },
      work: { tabs: [{ url: HOME_LABEL, active: false }, { url: 'https://w.example/', active: true }] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'work', spaces: {
      home: [{ url: HOME_URL, active: true }],
      work: [{ url: HOME_URL, active: false }, { url: 'https://w.example/', active: true }] } });
    // corrupt file: fresh start and the file is left alone
    put('{"v":2,"spaces":{'); assert.deepStrictEqual(loadAll(dir), EMPTY);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"v":2,"spaces":{'); assert.ok(!fs.existsSync(file + '.bad'));
    for (const bad of [null, [], 42, { v: 3, spaces: {} }, { v: 2 }, { v: 2, spaces: 'x' }]) { put(bad); assert.deepStrictEqual(loadAll(dir), EMPTY, JSON.stringify(bad)); }
    // unknown spaces and prototype keys are dropped; bad current -> home; a space over 50 tabs is dropped, not cut
    put(`{"v":2,"current":"evil","spaces":{"evil":{"tabs":[{"url":"https://e.com/"}]},"__proto__":{"tabs":[{"url":"https://p.com/"}]},
      "work":{"tabs":${JSON.stringify(Array(51).fill({ url: 'https://w.com/' }))}},"studio":{"tabs":[{"url":"https://s.com/","active":true}]}}}`);
    assert.deepStrictEqual(loadAll(dir), { current: 'home', spaces: { studio: [{ url: HOME_URL, active: false }, { url: 'https://s.com/', active: true }] } });
    // current must be a string name; empty or shapeless spaces are left out; bad entries go, home inserted first
    put({ v: 2, current: ['work'], spaces: { home: { tabs: [] }, work: null, personal: { tabs: 'x' },
      studio: { tabs: [{ url: 'javascript:alert(1)', active: true }, { url: SETTINGS_URL }, { url: SETTINGS_LABEL }, { url: 'https://s.com/' }] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'home', spaces: { studio: [{ url: HOME_URL, active: true }, { url: 'https://s.com/', active: false }] } });
    // a known current with no saved tabs is kept (main shows a fresh home tab there)
    put({ v: 2, current: 'personal', spaces: { home: { tabs: [{ url: HOME_LABEL }] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'personal', spaces: { home: [{ url: HOME_URL, active: true }] } });
    // saveAll copes with a bad current and unknown spaces
    saveAll(dir, { current: 'nope', spaces: { nope: { activeId: 1, tabs: [{ id: 1, url: 'https://n.com/' }] } } });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 2, current: 'home', spaces: {} });

    // ---- pass 4.5 (17.3.7): a profile's own space ids, one file per profile folder
    const ids = ['home', 'sa1b2c3d'], pa = path.join(dir, 'pa'), pb = path.join(dir, 'pb');
    fs.mkdirSync(pa); fs.mkdirSync(pb);
    saveAll(pa, { current: 'sa1b2c3d', spaces: {
      home: { activeId: 1, tabs: [{ id: 1, url: HOME_LABEL }] },
      sa1b2c3d: { activeId: 3, tabs: [{ id: 2, url: HOME_LABEL }, { id: 3, url: 'https://garden.example/' }] },
      work: { activeId: 4, tabs: [{ id: 4, url: 'https://w.example/' }] } } }, ids);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(pa, FILE), 'utf8')), { v: 2, current: 'sa1b2c3d', spaces: {
      home: { tabs: [{ url: HOME_LABEL, active: true }] },
      sa1b2c3d: { tabs: [{ url: HOME_LABEL, active: false }, { url: 'https://garden.example/', active: true }] } } }, 'a space the profile lacks is not saved');
    assert.deepStrictEqual(loadAll(pa, ids), { current: 'sa1b2c3d', spaces: {
      home: [{ url: HOME_URL, active: true }], sa1b2c3d: [{ url: HOME_URL, active: false }, { url: 'https://garden.example/', active: true }] } });
    assert.deepStrictEqual(loadAll(pb, ids), { current: 'home', spaces: {} }, 'profiles never read each other\'s file');
    assert.deepStrictEqual(loadAll(pa, ['home']), { current: 'home', spaces: { home: [{ url: HOME_URL, active: true }] } }, 'unknown ids dropped');
    // a profile without a home space: v1 and a bad current land in its first space
    fs.writeFileSync(path.join(pb, FILE), JSON.stringify({ v: 1, tabs: [{ url: 'https://one.example/' }] }));
    assert.deepStrictEqual(loadAll(pb, ['sx']), { current: 'sx', spaces: { sx: [{ url: HOME_URL, active: true }, { url: 'https://one.example/', active: false }] } });
    saveAll(pb, { current: 'nope', spaces: {} }, ['sx']);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(pb, FILE), 'utf8')).current, 'sx');
    // a bad ids argument means pass 3's four
    assert.deepStrictEqual(loadAll(pa, 'home').spaces, { home: [{ url: HOME_URL, active: true }] });

    // ---- pass D1 (25.5): split pairs as indices into the saved tabs, from TabState.split
    saveAll(dir, { current: 'home', spaces: { home: { activeId: 3, tabs: [
      { id: 1, url: HOME_LABEL },
      { id: 2, url: SETTINGS_LABEL, split: { with: 5, side: 'left', ratio: 0.5 } }, // settings is never restored: its pair goes
      { id: 3, url: 'https://l.example/', split: { with: 4, side: 'left', ratio: 0.35 } },
      { id: 4, url: 'https://r.example/', split: { with: 3, side: 'right', ratio: 0.35 } },
      { id: 5, url: 'https://s.example/', split: { with: 2, side: 'right', ratio: 0.5 } }] } } });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).spaces.home, { tabs: [{ url: HOME_LABEL, active: false },
      { url: 'https://l.example/', active: true }, { url: 'https://r.example/', active: false }, { url: 'https://s.example/', active: false }],
      splits: [{ a: 1, b: 2, ratio: 0.35 }] });
    assert.deepStrictEqual(loadAll(dir).splits, { home: [{ a: 1, b: 2, ratio: 0.35 }] }, 'round trip');
    // indices follow clean(): a dropped URL and home moving first remap them; stale, overlapping and junk pairs go
    put({ v: 2, current: 'work', spaces: { work: { tabs: [{ url: 'javascript:x' }, { url: 'https://a.com/' }, { url: HOME_LABEL }, { url: 'https://b.com/', active: true }],
      splits: [null, 'x', 7, { a: '1', b: 3 }, { a: 1.5, b: 3 }, { a: 2, b: 2 }, { a: 1, b: 3, ratio: 0.9 }, { a: 0, b: 1 }, { a: 2, b: 3 }, { a: 2, b: 9 }] },
      home: { tabs: [{ url: 'https://h.com/' }, { url: 'https://i.com/' }], splits: [{ a: 0, b: 1, ratio: 'wide' }] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'work',
      spaces: { home: [{ url: HOME_URL, active: true }, { url: 'https://h.com/', active: false }, { url: 'https://i.com/', active: false }],
        work: [{ url: HOME_URL, active: false }, { url: 'https://a.com/', active: false }, { url: 'https://b.com/', active: true }] },
      splits: { home: [{ a: 1, b: 2, ratio: 0.5 }], work: [{ a: 1, b: 2, ratio: 0.8 }] } });
    // no pairs at all: no splits key (a pass-3 file reads exactly as before); a bad or oversized list is ignored
    for (const bad of [{}, 'x', Array(26).fill({ a: 0, b: 1 })]) {
      put({ v: 2, current: 'home', spaces: { home: { tabs: [{ url: HOME_LABEL }, { url: 'https://a.com/' }], splits: bad } } });
      assert.ok(!('splits' in loadAll(dir)), JSON.stringify(bad).slice(0, 40));
    }
    console.log('session self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
