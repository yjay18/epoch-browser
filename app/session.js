// Session restore: which tabs were open (URL only), which one was active, per space. Main process, no Electron.
// OWNER: SPACES builder (pass 3); PROFILES-CORE in pass 4.5; SPLIT in pass D1 (the splits key); MODEL in the tab pass (pins,
// groups, order kept, windows). Contract: ARCHITECTURE.md 13.4, 14.6, 17.3.7, 25.5 and 27.4.
// Phase F adds bounded URL/title navigation lists and local icons; never form data, serialized page state or cookies. Pass 4.5: one file per profile folder, keyed by that
// profile's space ids (the ids argument; pass 3's four names when omitted).
const fs = require('node:fs');
const path = require('node:path');
const { normalizeInput, isAllowedUrl, isSettingsUrl, isHomeUrl, HOME_URL, HOME_LABEL } = require('./tabs');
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
const SESSION_BYTES = 16 * 1024 * 1024; // new snapshots must fit the normal store reader
const RECOVERY_BYTES = 2 * SESSION_BYTES; // bounded headroom for older writers that did not budget history

const { writePrivate, readJson } = require('./store'); // re-exported below for keys.js (pass 2 import path)

// epoch://home or a web/project URL; never the settings page (it is never restored, 14.4).
const restorable = url => typeof url === 'string' && url.length <= MAX_URL &&
  (url === HOME_LABEL || url === 'dot://home' || (isAllowedUrl(url, { owner: true }) && !isSettingsUrl(url)));

/**
 * One saved tab list -> normalized regular tabs; Home is implicit, with no regular active when Home was saved active; [] if not an array or over MAX_TABS entries (13.4).
 * index (pass D1): an optional Map filled with saved index -> index in the result, for the split pairs.
 * kept (the tab pass, 27.4): the saved regular order stays, and each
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
  const act = out.find(t => t.active);
  const regular = out.filter(t => !isHomeUrl(t.url));
  if (index) regular.forEach((t, j) => { if (t.k !== undefined) index.set(t.k, j); });
  return regular.map(t => ({ url: t.url, ...metadata(t), active: t === act, ...(kept ? { pinned: !!t.pinned, group: t.group } : {}) }));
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
// At the space limit, reserve the selected destination and its partner
// before filling remaining places with pins and then regular tabs, in order.
function savedTabs({ tabs = [], activeId }, overflow) {
  const rows = tabs.filter(t => !t.homeItem && !t.temporary && t.url !== HOME_LABEL && !isHomeUrl(t.url) && restorable(t.url));
  if (rows.length <= MAX_TABS) return rows;
  if (typeof overflow === 'function') overflow();
  const byId = new Map(rows.map(t => [t.id, t])), keep = new Set();
  function add(t) {
    if (!t || keep.has(t) || keep.size === MAX_TABS) return;
    const other = t.split && byId.get(t.split.with);
    const partner = other?.split?.with === t.id ? other : null;
    if (partner && !keep.has(partner) && keep.size === MAX_TABS - 1) return;
    keep.add(t);
    if (partner) keep.add(partner);
  }
  add(byId.get(activeId));
  for (const t of rows) if (t.pinned) add(t);
  for (const t of rows) add(t);
  return rows.filter(t => keep.has(t));
}

/**
 * A space's tabs.listAll() entry -> what goes in the file: its tabs in strip order, plus its pairs (from TabState.split)
 * and its groups (27.4: TabState.group -> an index into the space's groups, those with a kept member) when any.
 */
function keepSpace(list = {}, overflow) {
  const kept = savedTabs(list, overflow);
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
  savedTabs({ tabs, activeId }).map(t => ({ url: t.url, ...fileRoots(t), active: t.id === activeId }));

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
function tooLarge() {
  throw Object.assign(new Error('Session too large to save'), { code: 'SESSION_TOO_LARGE' });
}

// Only touch fresh rows from keepSpace. A large profile can have hundreds
// of independent histories. Spend the byte budget once across all windows.
function encodeSession(data, tabs, budget) {
  let required = 0, optional = 0;
  for (const t of tabs) {
    required += t.url.length;
    for (const root of t.fileRoots || []) required += root.length;
    if (required > budget) tooLarge();
    optional += (t.favicon?.length || 0) + (t.title?.length || 0);
    for (const entry of t.history?.entries || []) optional += entry.url.length + entry.title.length;
  }
  // String lengths are only a lower bound. Check actual UTF-8 bytes, including
  // JSON escaping. Avoid constructing an enormous string when it cannot fit.
  if (required + optional <= budget) {
    const json = JSON.stringify(data);
    if (Buffer.byteLength(json) <= budget) return json;
  }
  const extras = tabs.map(t => {
    const { history, favicon } = t;
    delete t.history; delete t.favicon;
    return { t, history, favicon };
  });
  let room = budget - Buffer.byteLength(JSON.stringify(data));
  if (room < 0) {
    for (const t of tabs) delete t.title;
    room = budget - Buffer.byteLength(JSON.stringify(data));
    if (room < 0) tooLarge(); // keep the last good snapshot, including its grants, intact
  }
  // Preserve the current entry first, then extend the continuous range
  // one neighbour at a time in each direction. Prefer active tabs in ties.
  extras.sort((a,b) => Number(b.t.active) - Number(a.t.active) || Number(!!b.t.pinned) - Number(!!a.t.pinned));
  let pending = extras.filter(x => x.history);
  for (let distance = 0; pending.length; distance++) {
    const more = [];
    for (const x of pending) {
      const { t, history: { entries, index } } = x;
      const before = t.history?.entries.length || 0;
      if (!distance) {
        const history = { entries: [entries[index]], index: 0 };
        const cost = Buffer.byteLength(',"history":' + JSON.stringify(history));
        if (cost > room) continue;
        room -= cost; t.history = history;
      } else {
        const h = t.history;
        for (const left of [true, false]) {
          const entry = entries[index + (left ? -distance : distance)];
          if (!entry || (left ? h.index : h.entries.length - 1 - h.index) !== distance - 1) continue;
          const cost = 1 + Buffer.byteLength(JSON.stringify(entry)) + (left ? String(h.index + 1).length - String(h.index).length : 0);
          if (cost > room) continue;
          room -= cost;
          if (left) { h.entries.unshift(entry); h.index++; } else h.entries.push(entry);
        }
      }
      if (t.history.entries.length > before && t.history.entries.length < entries.length && room > 0) more.push(x);
    }
    pending = more;
  }
  for (const { t, favicon } of extras) if (favicon) {
    const cost = Buffer.byteLength(',"favicon":' + JSON.stringify(favicon));
    if (cost <= room) { t.favicon = favicon; room -= cost; }
  }
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > budget) tooLarge();
  return json;
}

function writeSession(dir, data) {
  const tabs = localTabs(data), prove = tabs.some(t => Array.isArray(t.fileRoots));
  const reserved = prove ? Buffer.byteLength(',"fileProof":"' + '0'.repeat(64) + '"') : 0;
  let json = encodeSession(data, tabs, SESSION_BYTES - reserved);
  if (prove) {
    const key = provenanceKey(dir, true);
    if (key) {
      data.fileProof = crypto.createHmac('sha256', key).update(json).digest('hex');
      json = JSON.stringify(data);
    }
  }
  if (Buffer.byteLength(json) > SESSION_BYTES) tooLarge();
  writePrivate(path.join(dir, FILE), json);
}
const readFile = dir => {
  try {
    // §175: the shared reader: a damaged file is set aside, one that could not be read is left alone and never saved over
    const data = readJson(path.join(dir, FILE), RECOVERY_BYTES);
    if (!require('./data-format').readable(path.join(dir,FILE),data)) return null;
    if (!data || typeof data !== 'object') return null;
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
// File v2: {"v":2,"current":"work","spaces":{"home":{"tabs":[{"url":"epoch://home","active":false}]},"work":{…}}}
// Pass D1: a space may add "splits":[{"a":0,"b":1,"ratio":0.5}] (indices into its tabs as written); older builds ignore it.

/** The profile's space ids (spaces.of(P).ids()); pass 3's four when omitted. Home first when it is one of them. */
const known = ids => (Array.isArray(ids) && ids.length && ids.every(x => typeof x === 'string') ? ids : NAMES);
const first = ids => (ids.includes('home') ? 'home' : ids[0]);

/** One window's saved {current, spaces} -> what loadAll returns for it (only known ids, in the profile's order). */
function readWindow(w, names) {
  const spaces = {}, splits = {}, groups = {};
  for (const name of names) { // never walks the parsed object's own keys
    const s = Object.hasOwn(w.spaces, name) ? w.spaces[name] : null;
    if (!s || !Array.isArray(s.tabs) || s.tabs.length > MAX_TABS) continue;
    if (!s.tabs.length || s.tabs.every(t => t?.url === HOME_LABEL || t?.url === 'dot://home' || isHomeUrl(t?.url))) { spaces[name] = []; continue; }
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
  let limited = false;
  const one = (cur, sp) => {
    const out = {};
    for (const name of names) {
      const kept = sp && typeof sp === 'object' && Object.hasOwn(sp, name) ? keepSpace(sp[name], () => { limited = true; }) : { tabs: [] };
      if (kept.tabs.length || sp?.[name]?.homePresent || sp?.[name]?.tabs?.some(t => t.homeItem || t.url === HOME_LABEL || isHomeUrl(t.url))) out[name] = kept;
    }
    return { current: names.includes(cur) ? cur : first(names), spaces: out };
  };
  const rest = (Array.isArray(windows) ? windows : []).map(w => one(w && w.current, w && w.spaces)).filter(w => Object.keys(w.spaces).length).slice(0, MAX_WINDOWS);
  writeSession(dir, { v: 2, ...one(current, spaces), ...(rest.length ? { windows: rest } : {}) });
  return { limited };
}

// If the space directory is missing, recover ids from every saved window.
// Read-only here. Leave any damage handling to loadAll.
function savedSpaceIds(dir) {
  const file = path.join(dir, FILE);
  try {
    if (require('./store').isEphemeral(file) || fs.statSync(file).size > RECOVERY_BYTES) return [];
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data?.v !== 2) return [];
    const other = Array.isArray(data.windows) ? data.windows.slice(0, MAX_WINDOWS) : [];
    return [data, ...other].filter(w => isWindow(w) && !Array.isArray(w.spaces)).flatMap(w => Object.keys(w.spaces));
  } catch { return []; }
}

module.exports = { load, save, loadAll, saveAll, writePrivate, keepSpace, cleanSpace, savedSpaceIds, encodeSession };

// `node session.js`: disposable files only; Home is implicit in both session versions.
if (require.main === module) {
  const assert = require('node:assert/strict'), os = require('node:os');
  const { SETTINGS_URL, SETTINGS_LABEL } = require('./tabs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-session-')), file = path.join(dir, FILE);
  const put = data => fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  const rd = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const row = (url, active = false, extra = {}) => ({ url, active, ...extra });
  const web = 'https://example.test/', EMPTY = { current: 'home', spaces: {} };
  try {
    assert.deepEqual(load(dir), []); assert.deepEqual(loadAll(dir), EMPTY);
    save(dir, { activeId: 2, tabs: [{ id: 1, url: HOME_LABEL }, { id: 2, url: web }] });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(rd(), { v: 1, tabs: [row(web, true)] });
    assert.deepEqual(load(dir), [row(web, true)]);
    put({ v: 1, tabs: [row(HOME_LABEL, true), row(web, true), row(HOME_URL)] });
    assert.deepEqual(load(dir), [row(web)], 'the first active Home leaves no regular tab selected');
    assert.deepEqual(loadAll(dir), { current: 'home', spaces: { home: [row(web)] } }, 'v1 migration');
    put({ v: 1, tabs: [row(web, true), row(HOME_LABEL, true)] });
    assert.deepEqual(load(dir), [row(web, true)], 'first saved active wins before filtering');
    put({ v: 1, tabs: [row(HOME_URL), row(HOME_LABEL)] });
    assert.deepEqual(load(dir), [], 'every legacy Home is dropped');
    const badTabs = [null, row('javascript:alert(1)', true), row('chrome://gpu'), row('file://remote-host/etc/passwd'), row(42), row(web + 'x'.repeat(MAX_URL)), row(SETTINGS_URL), row(SETTINGS_LABEL)];
    put({ v: 1, tabs: [...badTabs, row(web)] }); assert.deepEqual(load(dir), [row(web)]);
    for (const bad of ['{"v":1,"tabs":[', null, [], 42, { v: 3 }, { v: 2 }, { v: 2, spaces: 'x' }]) {
      put(bad); assert.deepEqual(loadAll(dir), EMPTY); assert.deepEqual(load(dir), []);
    }
    assert(fs.existsSync(file + '.bad'), 'unparseable data is set aside, not saved over (§175)'); for (const f of fs.readdirSync(dir)) if (f.startsWith(FILE + '.bad')) fs.rmSync(path.join(dir, f));
    if (process.getuid?.() !== 0) { // §175: a session that could not be read is never saved over
      put({ v: 1, tabs: [row(web)] }); fs.chmodSync(file, 0);
      assert.deepEqual(load(dir), []); saveAll(dir, { current: 'home', spaces: {} });
      fs.chmodSync(file, 0o600); assert.deepEqual(load(dir), [row(web)], 'the unreadable session was left as it was');
    }
    put({ v: 1, tabs: Array(MAX_TABS + 1).fill(row(HOME_LABEL)) }); assert.deepEqual(load(dir), []);

    saveAll(dir, { current: 'work', spaces: {
      home: { activeId: 1, tabs: [{ id: 1, url: HOME_LABEL, homeItem: true }] },
      work: { activeId: 4, tabs: [{ id: 3, url: HOME_LABEL }, { id: 4, url: web }, { id: 5, url: 'chrome://gpu' }] },
      personal: { tabs: [{ id: 6, url: SETTINGS_LABEL }] }, studio: { tabs: [] }
    } });
    assert.deepEqual(rd(), { v: 2, current: 'work', spaces: { home: { tabs: [] }, work: { tabs: [row(web, true)] } } });
    assert.deepEqual(loadAll(dir), { current: 'work', spaces: { home: [], work: [row(web, true)] } });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    put({ v: 2, current: 'work', spaces: { work: { tabs: [row(HOME_LABEL, true), row(web), row(HOME_URL)] } } });
    assert.deepEqual(loadAll(dir).spaces.work, [row(web)], 'duplicate legacy Homes are not regular tabs');
    // A dashboard hosted by Home is implicit even though its current URL is not Home.
    assert.deepEqual(keepSpace({ activeId: 1, tabs: [{ id: 1, homeItem: true, url: 'epoch://dashboard' }, { id: 2, url: web }] }).tabs, [row(web)]);
    put(`{"v":2,"current":"evil","spaces":{"evil":{"tabs":[{"url":"${web}"}]},"__proto__":{"tabs":[{"url":"${web}"}]},"work":{"tabs":${JSON.stringify(Array(MAX_TABS + 1).fill(row(web)))}},"studio":{"tabs":[{"url":"${web}","active":true}]}}}`);
    assert.deepEqual(loadAll(dir), { current: 'home', spaces: { studio: [row(web, true)] } });
    put({ v: 2, current: ['work'], spaces: { home: { tabs: [] }, work: null, personal: { tabs: 'x' }, studio: { tabs: [...badTabs, row(web)] } } });
    assert.deepEqual(loadAll(dir), { current: 'home', spaces: { home: [], studio: [row(web)] } });
    saveAll(dir, { current: 'nope', spaces: { nope: { tabs: [{ id: 1, url: web }] } } }); assert.deepEqual(rd(), { v: 2, current: 'home', spaces: {} });

    const pa = path.join(dir, 'pa'), pb = path.join(dir, 'pb'), ids = ['home', 'sa1b2c3d']; fs.mkdirSync(pa); fs.mkdirSync(pb);
    saveAll(pa, { current: ids[1], spaces: { home: { tabs: [{ id: 1, url: HOME_LABEL }] }, [ids[1]]: { activeId: 3, tabs: [{ id: 2, url: HOME_LABEL }, { id: 3, url: web }] }, work: { tabs: [{ id: 4, url: web }] } } }, ids);
    assert.deepEqual(loadAll(pa, ids), { current: ids[1], spaces: { home: [], [ids[1]]: [row(web, true)] } });
    assert.deepEqual(loadAll(pb, ids), EMPTY, 'profiles never share a file');
    assert.deepEqual(loadAll(pa, ['home']), { current: 'home', spaces: { home: [] } });
    fs.writeFileSync(path.join(pb, FILE), JSON.stringify({ v: 1, tabs: [row(web)] }));
    assert.deepEqual(loadAll(pb, ['sx']), { current: 'sx', spaces: { sx: [row(web)] } });
    saveAll(pb, { current: 'nope', spaces: {} }, ['sx']); assert.equal(JSON.parse(fs.readFileSync(path.join(pb, FILE))).current, 'sx');
    assert.deepEqual(loadAll(pa, 'home').spaces, { home: [] }, 'invalid ids use legacy names');

    const C = tabGroups.COLORS.map(c => c.hex), g = (name, color, collapsed = false) => ({ name, color, collapsed });
    // Saved indices refer only to regular tabs; dropped Home and Settings remap split and group indices.
    saveAll(dir, { current: 'home', spaces: { home: { activeId: 3, tabs: [
      { id: 1, url: HOME_LABEL }, { id: 2, url: SETTINGS_LABEL, group: 91 },
      { id: 3, url: 'https://left.test/', group: 90, split: { with: 4, side: 'left', ratio: .35 } },
      { id: 4, url: 'https://right.test/', group: 90, split: { with: 3, side: 'right', ratio: .35 } }
    ], groups: [{ id: 91, ...g('Settings', C[2]) }, { id: 90, ...g('Read', C[1], true) }] } } });
    assert.deepEqual(rd().spaces.home, { tabs: [row('https://left.test/', true, { group: 0 }), row('https://right.test/', false, { group: 0 })], splits: [{ a: 0, b: 1, ratio: .35 }], groups: [g('Read', C[1], true)] });
    assert.deepEqual(loadAll(dir).splits.home, [{ a: 0, b: 1, ratio: .35 }]);
    put({ v: 2, spaces: { home: { tabs: [row('javascript:x'), row('https://a.test/'), row(HOME_LABEL), row('https://b.test/', true)],
      splits: [null, 'x', 7, { a: '1', b: 3 }, { a: 1.5, b: 3 }, { a: 2, b: 2 }, { a: 1, b: 3, ratio: .9 }, { a: 0, b: 1 }, { a: 2, b: 3 }, { a: 2, b: 9 }] } } });
    assert.deepEqual(loadAll(dir).splits.home, [{ a: 0, b: 1, ratio: .8 }]);
    for (const bad of [{}, 'x', Array(MAX_SPLITS + 1).fill({ a: 0, b: 1 })]) {
      put({ v: 2, spaces: { home: { tabs: [row(web)], splits: bad } } }); assert(!loadAll(dir).splits);
    }
    const cleaned = cleanSpace({ tabs: [row('https://u.test/', true, { group: 1 }), row('https://v.test/', false, { group: 3 }), row('https://w.test/', false, { group: 0 }), row('https://y.test/', false, { group: 1 }), row('https://pin.test/', false, { pinned: true, group: 1 }), row(web, false, { group: 9 })],
      groups: [g('Bad', '#000000'), g('  Spaced  ', C[3]), null, g('x'.repeat(60), C[5], true)] });
    assert.deepEqual(cleaned.list.map(t => [t.url, !!t.pinned, t.group]), [['https://pin.test/', true, undefined], ['https://u.test/', false, 0], ['https://y.test/', false, 0], ['https://v.test/', false, 1], ['https://w.test/', false, undefined], [web, false, undefined]]);
    assert.deepEqual(cleaned.groups, [g('Spaced', C[3]), g('x'.repeat(40), C[5], true)]);
    assert.equal(cleanSpace({ tabs: [row(web, false, { group: 0 })], groups: [g('a\u0007b', C[0])] }).groups[0].name, '');
    const split = cleanSpace({ tabs: [row(HOME_LABEL, true), row('https://l.test/', false, { pinned: true }), row(web), row('https://r.test/', false, { group: 0 })], splits: [{ a: 1, b: 3, ratio: .3 }], groups: [g('g', C[1])] });
    assert.deepEqual(split.list, [row('https://l.test/', false, { pinned: true }), row('https://r.test/', false, { pinned: true }), row(web)]);
    assert.deepEqual(split.splits, [{ a: 0, b: 1, ratio: .3 }]); assert.deepEqual(split.groups, []);
    saveAll(dir, { spaces: { home: { activeId: 1, tabs: Array.from({ length: 61 }, (_, i) => ({ id: i + 1, url: `https://m${i}.test/`, ...(i > 54 ? { group: 9 } : {}) })), groups: [{ id: 9, ...g('Late', C[2]) }] } } });
    const many = loadAll(dir); assert.equal(many.spaces.home.length, 61); assert.equal(many.spaces.home.at(-1).url, 'https://m60.test/'); assert.equal(many.spaces.home.filter(t => t.group === 0).length, 6);
    for (const n of [51, 50]) {
      const x = cleanSpace({ tabs: Array.from({ length: n - 1 }, (_, i) => row(`https://t${i}.test/`, false, { group: i })), groups: Array.from({ length: n }, () => g('g', C[0])) });
      assert.equal(x.groups.length, n === 51 ? 0 : 49);
    }
    const win = url => ({ current: 'work', spaces: { work: { activeId: 1, tabs: [{ id: 1, url, pinned: true }] } } });
    saveAll(dir, { current: 'home', spaces: { home: { activeId: 1, tabs: [{ id: 1, url: HOME_LABEL }] } }, windows: [win(HOME_LABEL), null, ...Array.from({ length: 9 }, (_, i) => win(`https://win${i}.test/`))] });
    assert.equal(rd().windows.length, 7); assert(!JSON.stringify(rd()).includes(HOME_LABEL));
    assert.deepEqual(loadAll(dir).windows[0], { current: 'work', spaces: { work: [] } }, 'Home-only extra windows round trip');
    const f = rd(); put({ ...f, windows: [null, 3, 'x', [], { spaces: 'x' }, { spaces: {} }, { current: 'nope', spaces: { home: { tabs: [row(web)] }, evil: { tabs: [row(web)] } } }, ...Array(9).fill(f.windows[0])] });
    assert.deepEqual(loadAll(dir).windows.map(w => [w.current, Object.keys(w.spaces)]), [['home', ['home']]]);
    put({ ...f, windows: 'x' }); assert(!loadAll(dir).windows);
    // Both session formats keep the selected tab at the cap. A pinned
    // destination and both halves of a late split must keep their identities.
    const crowded = Array.from({ length: 502 }, (_,i) => ({ id:i+1, url:web+(i+1) }));
    crowded[499].pinned = true;
    crowded[500].split = { side:'left', with:502, ratio:.34 };
    crowded[501].split = { side:'right', with:501, ratio:.34 };
    const busy = { tabs:crowded, activeId:502 };
    save(dir,busy); assert.equal(load(dir).find(t=>t.active).url, web+'502');
    assert.equal(saveAll(dir,{spaces:{home:busy}}).limited,true);
    const packed = loadAll(dir), top = packed.spaces.home;
    assert.equal(top.length,500);
    assert.equal(top[0].url,web+'500'); assert.equal(top.at(-1).active,true);
    assert.deepEqual(packed.splits.home,[{a:498,b:499,ratio:.34}]);
    assert.equal(top[498].url,web+'501'); assert.equal(top[499].url,web+'502');

    // 100 long histories across two windows used to exceed the 16 MiB
    // default and get quarantined at startup. UTF-8 bytes and JSON escapes
    // both matter. The local-file proof must cover the compacted result.
    const entries = Array.from({length:100}, (_,i) => ({
      url:web+i+'?q='+'x'.repeat(1510), title:'夜"'.repeat(75), pageState:'excluded'
    }));
    const icon = 'data:image/png;base64,'+'a'.repeat(15000);
    const heavy = Array.from({length:100}, (_,i) => {
      const index = i === 0 ? 0 : i === 99 ? 99 : 49;
      return {id:i+1,url:entries[index].url,history:{entries,index},favicon:icon};
    });
    const wide = {current:'home',spaces:{home:{tabs:heavy.slice(0,50),activeId:13}},
      windows:[{current:'work',spaces:{work:{tabs:[...heavy.slice(50),{id:101,url:web,fileRoots:[dir]}],activeId:100}}}]};
    assert.equal(saveAll(dir,wide).limited,false);
    const bytes = fs.statSync(file).size;
    assert(bytes <= SESSION_BYTES && bytes > SESSION_BYTES - 8192);
    const restored = loadAll(dir), both = [...restored.spaces.home, ...restored.windows[0].spaces.work];
    assert.equal(both.length,101);
    assert(both[12].active && both[99].active);
    assert.deepEqual(both[100].fileRoots,[dir]);
    for (const [i,t] of both.slice(0,100).entries()) {
      const h=t.history, start=heavy[i].history.index-h.index;
      // The first and last pages have neighbours in only one direction.
      assert(h.entries.length >= (i === 0 || i === 99 ? 40 : 80) && h.entries.length < 100);
      assert.equal(h.entries[h.index].url,t.url);
      assert(h.entries.every((e,j)=>e.url===entries[j+start].url && e.title===entries[j+start].title && !e.pageState));
      assert(!t.favicon);
    }
    assert.equal(heavy[0].favicon,icon); assert.equal(entries.length,100);
    const edited = rd(); edited.spaces.home.tabs[0].url = web+'changed'; put(edited);
    assert.equal(loadAll(dir).windows[0].spaces.work.at(-1).fileRoots,undefined);

    // A previous build could already have written the oversized snapshot.
    const oldData = {v:2,current:'home',spaces:{home:keepSpace({activeId:99,tabs:heavy})}};
    put(oldData);
    assert(fs.statSync(file).size > SESSION_BYTES && fs.statSync(file).size < RECOVERY_BYTES);
    const oldRows = loadAll(dir).spaces.home;
    assert.equal(oldRows.length,100); assert(oldRows[98].active);
    assert(!fs.existsSync(file+'.bad'));
    // Oversized essentials must never replace a good session or detach a grant.
    saveAll(dir,{spaces:{home:{tabs:[{id:1,url:web,fileRoots:[dir]}],activeId:1}}});
    const good = fs.readFileSync(file);
    const roots = Array.from({length:500},(_,i)=>path.join(dir,String(i)+'a'.repeat(1800)));
    const tooBig = Array.from({length:20},(_,i)=>({id:i,url:web+i,fileRoots:roots}));
    assert.throws(()=>saveAll(dir,{spaces:{home:{tabs:tooBig}}}),{code:'SESSION_TOO_LARGE'});
    assert.deepEqual(fs.readFileSync(file),good);
    assert.deepEqual(loadAll(dir).spaces.home[0].fileRoots,[dir]);
    console.log('session self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
