// Session restore: which tabs were open (URL only), which one was active, per space. Main process, no Electron.
// OWNER: SPACES builder (pass 3); PROFILES-CORE in pass 4.5; SPLIT in pass D1 (the splits key); MODEL in the tab pass (pins,
// groups, order kept, windows). Contract: ARCHITECTURE.md 13.4, 14.6, 17.3.7, 25.5 and 27.4.
// Phase F adds bounded URL/title navigation lists and local icons; never form data, serialized page state or cookies. Pass 4.5: one file per profile folder, keyed by that
// profile's space ids (the ids argument; pass 3's four names when omitted).
const fs = require('node:fs');
const path = require('node:path');
const { normalizeInput, isAllowedUrl, isSettingsUrl, HOME_URL, HOME_LABEL } = require('./tabs');
const { NAMES } = require('./spaces');
const tabGroups = require('./tab-groups');
const crypto = require('node:crypto');

const fileRoots = t => Array.isArray(t.fileRoots) && t.fileRoots.length <= 500 ?
  { fileRoots: [...new Set(t.fileRoots.filter(r => typeof r === 'string' && r.length <= 2048 && path.isAbsolute(r) && !r.includes('\0')))] } : {};

const metadata = t => ({ ...fileRoots(t), ...require('./navigation-state').metadata(t), ...require('./tab-activity').metadata(t),
  ...(Number.isSafeInteger(t.lastUsedAt) && t.lastUsedAt >= 0 && t.lastUsedAt <= Date.now() ? { lastUsedAt: t.lastUsedAt } : {}) });
const FILE = 'session.json';
const MAX_TABS = 500; // per space (the tab pass: 50 was too few once tabs pile up in pins and groups)
const MAX_URL = 2048;
const MAX_WINDOWS = 7; // a profile's other windows (27.4); the first one is the file's own current and spaces

const { writePrivate } = require('./store'); // re-exported below for keys.js (pass 2 import path)

// dot://home or a web/project URL; never the settings page (it is never restored, 14.4).
const restorable = url => typeof url === 'string' && url.length <= MAX_URL &&
  (url === HOME_LABEL || (isAllowedUrl(url, { owner: true }) && !isSettingsUrl(url)));

/**
 * One saved tab list -> normalized, home first, exactly one active; [] if not an array or over MAX_TABS entries (13.4).
 * index (pass D1): an optional Map filled with saved index -> index in the result, for the split pairs.
 * kept (the tab pass, 27.4): the saved order stays (a home tab is inserted first only when there is none), and each
 * entry keeps its saved `pinned` and `group` for cleanSpace.
 */
function clean(list, index, kept = false) {
  if (!Array.isArray(list) || list.length > MAX_TABS) return [];
  const out = [];
  for (const [k, t] of list.entries()) {
    if (!restorable(t && t.url)) continue;
    const n = normalizeInput(t.url);
    if (n.ok && !n.internal) out.push({ url: n.home ? HOME_URL : n.url, active: t.active === true, ...metadata(t), k, pinned: kept && t.pinned === true, group: kept ? t.group : undefined });
  }
  const act = out.find(t => t.active); // the first saved active entry, picked before home moves
  const i = out.findIndex(t => t.url === HOME_URL); // a home tab is always present (pass 3: and first)
  if (!kept) out.unshift(i < 0 ? { url: HOME_URL, active: false } : out.splice(i, 1)[0]);
  else if (i < 0) out.unshift({ url: HOME_URL, active: false });
  if (index) out.forEach((t, j) => { if (t.k !== undefined) index.set(t.k, j); });
  return out.map((t, j) => ({ url: t.url, ...metadata(t), active: act ? t === act : j === 0, ...(kept ? { pinned: !!t.pinned, group: t.group } : {}) }));
}

/** A space's saved groups -> [{name, color, collapsed} | null] by saved index (null = dropped: not an object or a bad colour). */
function cleanGroups(list) {
  if (!Array.isArray(list) || list.length > tabGroups.MAX_GROUPS) return [];
  return list.map(g => (g && typeof g === 'object' && tabGroups.isColor(g.color) ? {
    name: (typeof g.name === 'string' && tabGroups.cleanName(g.name.trim().slice(0, tabGroups.MAX_NAME))) || '', // cleaned or emptied
    color: g.color, collapsed: g.collapsed === true } : null));
}

/**
 * One saved v2 space -> its tabs in the order 27.4 gives (the saved order; pins first; groups together; pairs adjacent),
 * its pairs and its groups as indices into that list; null when nothing is restorable. A member index pointing at no
 * group is ignored; a group left with no member is dropped and the others renumbered in strip order.
 */
function cleanSpace(s) {
  const index = new Map(), base = clean(s.tabs, index, true);
  if (!base.length) return null;
  const gl = cleanGroups(s.groups), pairs = cleanSplits(s.splits, index), side = new Map();
  for (const p of pairs) { side.set(p.a, { with: p.b, side: 'left' }); side.set(p.b, { with: p.a, side: 'right' }); }
  const ordered = tabGroups.order(base.map((t, j) => ({ id: j, pinned: t.pinned, group: Number.isInteger(t.group) && gl[t.group] ? t.group : null, ...(side.get(j) || {}) })));
  const gi = new Map(); // saved group index -> index in the result, in strip order
  for (const e of ordered) if (e.group != null && !gi.has(e.group)) gi.set(e.group, gi.size);
  const at = new Map(ordered.map((e, j) => [e.id, j]));
  return {
    list: ordered.map(e => ({ url: base[e.id].url, ...metadata(base[e.id]), active: base[e.id].active, ...(e.pinned ? { pinned: true } : {}), ...(e.group != null ? { group: gi.get(e.group) } : {}) })),
    splits: pairs.map(p => ({ a: at.get(p.a), b: at.get(p.b), ratio: p.ratio })),
    groups: [...gi.keys()].map(g => gl[g])
  };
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
/**
 * A space's tabs.listAll() entry -> what goes in the file: its tabs in strip order, plus its pairs (from TabState.split)
 * and its groups (27.4: TabState.group -> an index into the space's groups, those with a kept member) when any.
 */
function keepSpace(list = {}) {
  const kept = (list.tabs || []).filter(t => restorable(t.url)).slice(0, MAX_TABS);
  const at = new Map(kept.map((t, i) => [t.id, i]));
  const known = new Map((Array.isArray(list.groups) ? list.groups : []).map(g => [g.id, g])), gi = new Map();
  for (const t of kept) if (!t.pinned && known.has(t.group) && !gi.has(t.group) && gi.size < tabGroups.MAX_GROUPS) gi.set(t.group, gi.size);
  const tabs = kept.map(t => ({ url: t.url, ...metadata(t), active: t.id === list.activeId, ...(t.pinned ? { pinned: true } : {}), ...(!t.pinned && gi.has(t.group) ? { group: gi.get(t.group) } : {}) }));
  const splits = kept.filter(t => t.split && t.split.side === 'left' && at.has(t.split.with))
    .map(t => ({ a: at.get(t.id), b: at.get(t.split.with), ratio: ratioOf(t.split.ratio) }));
  const groups = [...gi.keys()].map(id => { const g = known.get(id); return { name: g.name, color: g.color, collapsed: g.collapsed === true }; });
  return { tabs, ...(splits.length ? { splits } : {}), ...(groups.length ? { groups } : {}) };
}

/** tabs.list()-shaped {tabs, activeId} -> what goes in the file. */
const keep = ({ tabs = [], activeId = null } = {}) =>
  tabs.filter(t => restorable(t.url)).slice(0, MAX_TABS).map(t => ({ url: t.url, ...fileRoots(t), active: t.id === activeId }));

// The session JSON is editable; only a MAC from the profile's separate private key authenticates grants.
const KEY_FILE = 'local-file-session.key';
function provenanceKey(dir, create = false) {
  const file = path.join(dir, KEY_FILE);
  try { const key = fs.readFileSync(file); return key.length === 32 ? key : null; }
  catch (e) {
    if (!create || e.code !== 'ENOENT') return null;
    const key = crypto.randomBytes(32);
    try { fs.writeFileSync(file, key, { mode: 0o600, flag: 'wx' }); return key; } catch { return null; }
  }
}
function localTabs(data) {
  return [data, ...(Array.isArray(data?.windows) ? data.windows : [])].flatMap(w =>
    [w?.tabs, ...Object.values(w?.spaces || {}).map(s => s?.tabs)].filter(Array.isArray).flat()).filter(t => t && typeof t === 'object');
}
function writeSession(dir, data) {
  if (localTabs(data).some(t => Array.isArray(t.fileRoots))) {
    const key = provenanceKey(dir, true);
    if (key) data.fileProof = crypto.createHmac('sha256', key).update(JSON.stringify(data)).digest('hex');
  }
  writePrivate(path.join(dir, FILE), JSON.stringify(data));
}
const readFile = dir => {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
    const proof = data?.fileProof;
    if (data && typeof data === 'object') delete data.fileProof;
    const key = provenanceKey(dir);
    const valid = key && typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof) &&
      crypto.timingSafeEqual(Buffer.from(proof, 'hex'), crypto.createHmac('sha256', key).update(JSON.stringify(data)).digest());
    if (!valid) for (const t of localTabs(data)) delete t.fileRoots;
    return data;
  } catch { return null; }
};

/** v1 only (pass 2; kept for e2e). @returns {{url:string, active:boolean}[]} [] if missing or bad */
function load(dir) {
  const data = readFile(dir);
  return data && data.v === 1 ? clean(data.tabs) : [];
}

/** v1 only (pass 2; kept for e2e). @param {{tabs:{id:number,url:string}[], activeId:number|null}} list  tabs.list(). Synchronous. */
function save(dir, list) {
  writeSession(dir, { v: 1, tabs: keep(list) });
}

// ---- pass 3 (14.6): per-space restore. main.js calls only loadAll / saveAll. ----
// File v2: {"v":2,"current":"work","spaces":{"home":{"tabs":[{"url":"dot://home","active":false}]},"work":{…}}}
// Pass D1: a space may add "splits":[{"a":0,"b":1,"ratio":0.5}] (indices into its tabs as written); older builds ignore it.

/** The profile's space ids (spaces.of(P).ids()); pass 3's four when omitted. Home first when it is one of them. */
const known = ids => (Array.isArray(ids) && ids.length && ids.every(x => typeof x === 'string') ? ids : NAMES);
const first = ids => (ids.includes('home') ? 'home' : ids[0]);

/** One window's saved {current, spaces} -> what loadAll returns for it (only known ids, in the profile's order). */
function readWindow(w, names) {
  const spaces = {}, splits = {}, groups = {};
  for (const name of names) { // never walks the parsed object's own keys
    const s = Object.hasOwn(w.spaces, name) ? w.spaces[name] : null;
    if (!s || !Array.isArray(s.tabs) || !s.tabs.length) continue;
    const c = cleanSpace(s);
    if (!c) continue;
    spaces[name] = c.list;
    if (c.splits.length) splits[name] = c.splits;
    if (c.groups.length) groups[name] = c.groups;
  }
  return { current: names.includes(w.current) ? w.current : first(names), spaces,
    ...(Object.keys(splits).length ? { splits } : {}), ...(Object.keys(groups).length ? { groups } : {}) };
}
const isWindow = w => !!w && typeof w === 'object' && !!w.spaces && typeof w.spaces === 'object';

/**
 * A v1 file loads as the home space (else the first). Unknown space ids are dropped, spaces with no saved tabs left
 * out, a bad `current` becomes the first space. Any read error -> a fresh start; the file is left alone (14.11).
 * @param {string} dir the profile's folder  @param {string[]} [ids] its space ids
 * Pass D1 (25.5): `splits` (only when a space has any) holds each space's pairs as indices into its returned list.
 * The tab pass (27.4): a space keeps its saved order (pins first, groups together); entries add `pinned` and `group` (an
 * index into `groups[space]`, only when a space has any); `windows` (only when any) holds P's other windows, at most 7.
 * @returns {{ current: string, spaces: Object<string, {url:string, active:boolean, pinned?:true, group?:number}[]>,
 *   splits?: Object<string, {a:number, b:number, ratio:number}[]>, groups?: Object<string, {name:string, color:string, collapsed:boolean}[]>,
 *   windows?: {current:string, spaces:object, splits?:object, groups?:object}[] }}
 */
function loadAll(dir, ids) {
  const names = known(ids), data = readFile(dir);
  if (data && data.v === 1) {
    const home = clean(data.tabs);
    return { current: first(names), spaces: home.length ? { [first(names)]: home } : {} };
  }
  if (!data || data.v !== 2 || !isWindow(data)) return { current: first(names), spaces: {} };
  const windows = (Array.isArray(data.windows) ? data.windows.slice(0, MAX_WINDOWS) : []).filter(isWindow)
    .map(w => readWindow(w, names)).filter(w => Object.keys(w.spaces).length);
  return { ...readWindow(data, names), ...(windows.length ? { windows } : {}) };
}

/**
 * @param {{current:string, spaces:Object<string,{tabs:{id:number,url:string}[], activeId:number|null, groups?:object[]}>,
 *   windows?: object[]}} all  the first window's listAll(), with windows: the others' listAll() (27.4).
 * @param {string[]} [ids] the profile's space ids. Synchronous (runs in win 'close').
 */
function saveAll(dir, { current, spaces = {}, windows = [] }, ids) {
  const names = known(ids);
  const one = (cur, sp) => {
    const out = {};
    for (const name of names) {
      const kept = sp && typeof sp === 'object' && Object.hasOwn(sp, name) ? keepSpace(sp[name]) : { tabs: [] };
      if (kept.tabs.length) out[name] = kept;
    }
    return { current: names.includes(cur) ? cur : first(names), spaces: out };
  };
  const rest = (Array.isArray(windows) ? windows : []).map(w => one(w && w.current, w && w.spaces)).filter(w => Object.keys(w.spaces).length).slice(0, MAX_WINDOWS);
  writeSession(dir, { v: 2, ...one(current, spaces), ...(rest.length ? { windows: rest } : {}) });
}

module.exports = { load, save, loadAll, saveAll, writePrivate, keepSpace, cleanSpace };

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
    put({ v: 1, tabs: Array(MAX_TABS + 1).fill({ url: HOME_LABEL }) }); assert.deepStrictEqual(load(dir), []);
    // bad entries are dropped; home is inserted first; the first entry is active when none is saved
    put({ v: 1, tabs: [{ url: 'javascript:alert(1)', active: true }, { url: 'file://remote-host/etc/passwd' }, { url: 42 },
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
    // unknown spaces and prototype keys are dropped; bad current -> home; a space over MAX_TABS tabs is dropped, not cut
    put(`{"v":2,"current":"evil","spaces":{"evil":{"tabs":[{"url":"https://e.com/"}]},"__proto__":{"tabs":[{"url":"https://p.com/"}]},
      "work":{"tabs":${JSON.stringify(Array(MAX_TABS + 1).fill({ url: 'https://w.com/' }))}},"studio":{"tabs":[{"url":"https://s.com/","active":true}]}}}`);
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
    // indices follow clean(): a dropped URL remaps them; stale, overlapping and junk pairs go. The tab pass (27.4): home keeps
    // its saved place (work's home sat between the pair's two sides, so the pair comes together and home follows it)
    put({ v: 2, current: 'work', spaces: { work: { tabs: [{ url: 'javascript:x' }, { url: 'https://a.com/' }, { url: HOME_LABEL }, { url: 'https://b.com/', active: true }],
      splits: [null, 'x', 7, { a: '1', b: 3 }, { a: 1.5, b: 3 }, { a: 2, b: 2 }, { a: 1, b: 3, ratio: 0.9 }, { a: 0, b: 1 }, { a: 2, b: 3 }, { a: 2, b: 9 }] },
      home: { tabs: [{ url: 'https://h.com/' }, { url: 'https://i.com/' }], splits: [{ a: 0, b: 1, ratio: 'wide' }] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'work',
      spaces: { home: [{ url: HOME_URL, active: true }, { url: 'https://h.com/', active: false }, { url: 'https://i.com/', active: false }],
        work: [{ url: 'https://a.com/', active: false }, { url: 'https://b.com/', active: true }, { url: HOME_URL, active: false }] },
      splits: { home: [{ a: 1, b: 2, ratio: 0.5 }], work: [{ a: 0, b: 1, ratio: 0.8 }] } });
    // no pairs at all: no splits key (a pass-3 file reads exactly as before); a bad or oversized list is ignored
    for (const bad of [{}, 'x', Array(MAX_SPLITS + 1).fill({ a: 0, b: 1 })]) {
      put({ v: 2, current: 'home', spaces: { home: { tabs: [{ url: HOME_LABEL }, { url: 'https://a.com/' }], splits: bad } } });
      assert.ok(!('splits' in loadAll(dir)), JSON.stringify(bad).slice(0, 40));
    }

    // ---- the tab pass (27.4): order kept, pins, groups, windows
    const C = tabGroups.COLORS.map(x => x.hex), rd = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    // a pass-D1 file: home keeps its place; a space with no home gets one first; nothing new appears
    put({ v: 2, current: 'home', spaces: { home: { tabs: [{ url: 'https://a.com/' }, { url: HOME_LABEL, active: true }, { url: 'https://b.com/' }] },
      work: { tabs: [{ url: 'https://w.com/', active: true }] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'home', spaces: {
      home: [{ url: 'https://a.com/', active: false }, { url: HOME_URL, active: true }, { url: 'https://b.com/', active: false }],
      work: [{ url: HOME_URL, active: false }, { url: 'https://w.com/', active: true }] } });
    // round trip from listAll(): pins, a group and its members as indices, strip order; settings dropped, its group goes
    const g = (id, name, color, collapsed = false) => ({ id, name, color, collapsed });
    saveAll(dir, { current: 'home', spaces: { home: { activeId: 13, groups: [g(91, 'Only settings', C[2]), g(90, 'Read', C[1], true), g(92, '', C[0])], tabs: [
      { id: 10, url: 'https://p.com/', pinned: true },
      { id: 11, url: SETTINGS_LABEL, group: 91 },
      { id: 12, url: 'https://r1.com/', group: 90 }, { id: 13, url: 'https://r2.com/', group: 90 },
      { id: 14, url: HOME_LABEL },
      { id: 15, url: 'https://x.com/', group: 92 }] } } });
    assert.deepStrictEqual(rd().spaces.home, { tabs: [{ url: 'https://p.com/', active: false, pinned: true },
      { url: 'https://r1.com/', active: false, group: 0 }, { url: 'https://r2.com/', active: true, group: 0 }, { url: HOME_LABEL, active: false },
      { url: 'https://x.com/', active: false, group: 1 }], groups: [{ name: 'Read', color: C[1], collapsed: true }, { name: '', color: C[0], collapsed: false }] });
    assert.deepStrictEqual(loadAll(dir), { current: 'home', spaces: { home: [{ url: 'https://p.com/', active: false, pinned: true },
      { url: 'https://r1.com/', active: false, group: 0 }, { url: 'https://r2.com/', active: true, group: 0 }, { url: HOME_URL, active: false },
      { url: 'https://x.com/', active: false, group: 1 }] }, groups: { home: [{ name: 'Read', color: C[1], collapsed: true }, { name: '', color: C[0], collapsed: false }] } });
    // groups remapped through dropped entries and groups; bad names cleaned or emptied, bad colours and indexes dropped;
    // a pin after unpinned tabs moves first; a group's members come together; a pinned tab loses its group
    put({ v: 2, current: 'home', spaces: { home: { tabs: [
      { url: 'https://u.com/', group: 1 }, { url: 'javascript:x', group: 2 }, { url: 'https://v.com/', group: 3 }, { url: 'https://w.com/', group: 0 },
      { url: 'https://y.com/', group: 1 }, { url: 'https://pin.com/', pinned: true, group: 1 }, { url: 'https://z.com/', group: 9 }, { url: 'https://q.com/', group: '1' }, { url: HOME_LABEL, group: -1 }],
      groups: [{ name: 'bad colour', color: '#000000' }, { name: '  Spaced  ', color: C[3], collapsed: 'yes' }, { name: 'only junk', color: C[4] },
        { name: 'x'.repeat(60), color: C[5], collapsed: true }, null] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'home', spaces: { home: [{ url: 'https://pin.com/', active: false, pinned: true },
      { url: 'https://u.com/', active: true, group: 0 }, { url: 'https://y.com/', active: false, group: 0 }, { url: 'https://v.com/', active: false, group: 1 },
      { url: 'https://w.com/', active: false }, { url: 'https://z.com/', active: false }, { url: 'https://q.com/', active: false }, { url: HOME_URL, active: false }] },
      groups: { home: [{ name: 'Spaced', color: C[3], collapsed: false }, { name: 'x'.repeat(40), color: C[5], collapsed: true }] } });
    put({ v: 2, current: 'home', spaces: { home: { tabs: [{ url: 'https://a.com/', group: 0 }], groups: [{ name: 'a\u0007b', color: C[0] }] } } });
    assert.deepStrictEqual(loadAll(dir).groups, { home: [{ name: '', color: C[0], collapsed: false }] }, 'a control character empties the name');
    // 61 tabs, the last ones in a group: every one is saved and comes back, the group too (the cap was 50)
    saveAll(dir, { current: 'home', spaces: { home: { activeId: 1, tabs: Array.from({ length: 61 }, (_, i) => ({ id: i + 1, url: `https://m${i}.com/`, ...(i > 54 ? { group: 9 } : {}) })),
      groups: [{ id: 9, name: 'Late', color: C[2], collapsed: false }] } } });
    const many = loadAll(dir);
    assert.deepStrictEqual([many.spaces.home.length, many.spaces.home.at(-1).url, many.spaces.home.filter(t => t.group === 0).length, many.groups.home[0].name], [62, 'https://m60.com/', 6, 'Late'], 'nothing past 50 is lost');
    // 51 groups: the list is ignored (the tabs stay, ungrouped); 50 is fine
    for (const n of [51, 50]) {
      put({ v: 2, current: 'home', spaces: { home: { tabs: Array.from({ length: n - 1 }, (_, i) => ({ url: `https://t${i}.com/`, group: i })),
        groups: Array.from({ length: n }, () => ({ name: 'g', color: C[0] })) } } });
      const l = loadAll(dir);
      assert.deepStrictEqual([l.groups ? l.groups.home.length : 0, l.spaces.home.filter(t => 'group' in t).length], n === 51 ? [0, 0] : [49, 49], String(n));
    }
    // a split pair shares its left side's pin and group, and stays adjacent with the indices remapped
    put({ v: 2, current: 'home', spaces: { home: { tabs: [{ url: HOME_LABEL }, { url: 'https://l.com/', pinned: true }, { url: 'https://m.com/' }, { url: 'https://r.com/', group: 0 }],
      splits: [{ a: 1, b: 3, ratio: 0.3 }], groups: [{ name: 'g', color: C[1] }] } } });
    assert.deepStrictEqual(loadAll(dir), { current: 'home', spaces: { home: [{ url: 'https://l.com/', active: false, pinned: true }, { url: 'https://r.com/', active: false, pinned: true },
      { url: HOME_URL, active: true }, { url: 'https://m.com/', active: false }] }, splits: { home: [{ a: 0, b: 1, ratio: 0.3 }] } }, 'its group lost its only member');
    // windows: P's other windows round trip; empty ones are left out; at most 7; junk is ignored; older keys unchanged
    const win = (cur, url) => ({ current: cur, spaces: { [cur]: { activeId: 1, tabs: [{ id: 1, url, pinned: true }], groups: [] } } });
    saveAll(dir, { current: 'home', spaces: { home: { activeId: 1, tabs: [{ id: 1, url: HOME_LABEL }] } },
      windows: [win('work', 'https://w1.com/'), { current: 'home', spaces: { home: { activeId: 2, tabs: [{ id: 2, url: SETTINGS_LABEL }] } } }, null,
        ...Array.from({ length: 9 }, (_, i) => win('home', `https://x${i}.com/`))] });
    const f = rd();
    assert.deepStrictEqual([f.current, Object.keys(f.spaces), f.windows.length, f.windows[0], f.windows[1].spaces.home.tabs[0].url],
      ['home', ['home'], 7, { current: 'work', spaces: { work: { tabs: [{ url: 'https://w1.com/', active: true, pinned: true }] } } }, 'https://x0.com/']);
    const back = loadAll(dir);
    assert.deepStrictEqual([back.current, back.spaces, back.windows.length, back.windows[0]], ['home', { home: [{ url: HOME_URL, active: true }] }, 7,
      { current: 'work', spaces: { work: [{ url: 'https://w1.com/', active: true, pinned: true }, { url: HOME_URL, active: false }] } }],
      'a space with no home gets one, unpinned, so after the pins');
    put({ ...f, windows: [null, 3, 'x', [], { spaces: 'x' }, { spaces: {} }, { current: 'nope', spaces: { home: { tabs: [{ url: 'https://ok.com/' }] }, evil: { tabs: [{ url: 'https://e.com/' }] } } },
      ...Array(9).fill(f.windows[0])] });
    assert.deepStrictEqual(loadAll(dir).windows.map(w => [w.current, Object.keys(w.spaces)]), [['home', ['home']]],
      'junk ignored, a bad current is the first space, unknown spaces dropped, and only the first 7 entries are read');
    put({ ...f, windows: Array(9).fill(f.windows[0]) }); assert.strictEqual(loadAll(dir).windows.length, 7, 'the cap');
    put({ ...f, windows: 'x' }); assert.ok(!('windows' in loadAll(dir)));
    saveAll(dir, { current: 'home', spaces: { home: { activeId: 1, tabs: [{ id: 1, url: HOME_LABEL }] } }, windows: 'x' });
    assert.deepStrictEqual(rd(), { v: 2, current: 'home', spaces: { home: { tabs: [{ url: HOME_LABEL, active: true }] } } }, 'one window: no windows key');
    // a v1 file (pass 2) keeps its home-first rule in loadAll too
    put({ v: 1, tabs: [{ url: 'https://a.com/', pinned: true, group: 0 }, { url: HOME_LABEL }] });
    assert.deepStrictEqual(loadAll(dir).spaces.home, [{ url: HOME_URL, active: true }, { url: 'https://a.com/', active: false }]);
    console.log('session self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
