// Spaces: named sets of tabs inside a profile, sharing its Home browsing session and sign-ins. Each has a home tab.
// Each profile keeps its own list in Profiles/<id>/spaces.json; ids are fixed, names (labels) change.
// Area: profiles-spaces. Contract: ARCHITECTURE.md 14.6 and 17.3.4, 17.3.7. Tab bookkeeping per
// space lives in tabs.js (a TabManager per window). Electron is required inside functions.
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const profiles = require('./profiles');
const { readJson, writePrivate } = require('./store');

/** The pass-3/4 spaces: the migrated (default) profile keeps them as ids, with their partitions persist:space-<id>. */
const LEGACY = Object.freeze(['home', 'work', 'personal', 'studio']);
const NAMES = LEGACY; // deprecated (pass 4.5): pass 3's fixed spaces; use spaces.of(P).ids()
const FILE = 'spaces.json';
const ID_RE = /^[a-z0-9]{1,16}$/;
const MAX_NAME = 24;
const MAX_SPACES = 32;
const CTRL = /[\u0000-\u001f\u007f-\u009f]/;
const hooks = [];
const prepared = new Map(); // profile id -> { ses, id: 'home', P }

const codeErr = (code, message) => Object.assign(new Error(message), { code });
const cleanName = v => { const s = typeof v === 'string' ? v.trim() : ''; return s && s.length <= MAX_NAME && !CTRL.test(s) ? s : null; };

/** Every space uses the profile's existing Home partition (85). */
function partitionFor(P, id) {
  if (P.incognito) return P.partition; // pass D1 (25.4): an incognito window's one space lives in memory (no persist:)
  return require('./space-merge').legacyPartition(P, 'home');
}

/** A session for (P, id); every onSession hook runs on it once, before its first request. No membership check. */
function sessionOf(P, id) {
  const key = P.id;
  let s = prepared.get(key);
  if (!s) {
    s = { ses: require('electron').session.fromPartition(partitionFor(P, id)), id: 'home', P };
    prepared.set(key, s);
    for (const fn of hooks) fn(s.ses, s.id, P);
  }
  return s.ses;
}

/** spaces.json -> [{id, name}]: valid, unique ids and names; missing or unreadable -> the default list for P. */
function load(P) {
  const data = readJson(path.join(P.dir, FILE), 256 * 1024), out = [];
  if (require('./data-format').readable(path.join(P.dir,FILE),data) && data?.v === 1 && Array.isArray(data.spaces)) {
    for (const s of data.spaces) {
      if (out.length >= MAX_SPACES || !s || typeof s.id !== 'string' || !ID_RE.test(s.id) || out.some(x => x.id === s.id)) continue;
      const name = cleanName(s.name);
      const taken = n => out.some(x => x.name.toLowerCase() === n.toLowerCase() || x.id === n.toLowerCase());
      out.push({ id: s.id, name: name && !taken(name) ? name : s.id });
    }
  }
  if (out.length) return out;
  // lost or damaged: the default list plus every space session.json still keeps tabs for (named by its id), so a
  // damaged spaces.json never drops a space and its tabs at the next save
  const ids = [...(P.id === profiles.DEFAULT_ID ? LEGACY : ['home'])];
  for (const id of require('./session').savedSpaceIds(P.dir)) {
    if (ids.length >= MAX_SPACES) break;
    if (ID_RE.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.map(id => ({ id, name: id }));
}

/** One profile's spaces (17.3.7). c = the profile-bound context (c.profile, c.dir). */
function create(c) {
  const P = c.profile, file = path.join(c.dir || P.dir, FILE);
  const spaces = load(P);
  const save = () => writePrivate(file, JSON.stringify({ v: 1, spaces }));
  const find = id => spaces.find(s => s.id === id);
  // a name is unique within the profile, against names and ids alike (so resolve() is never ambiguous)
  const taken = (n, except) => spaces.some(s => s !== except && (s.name.toLowerCase() === n.toLowerCase() || s.id === n.toLowerCase()));
  const api = {
    list: () => spaces.map(s => ({ id: s.id, name: s.name })),
    ids: () => spaces.map(s => s.id),
    has: id => typeof id === 'string' && !!find(id),
    /** id or name, case-insensitive. @returns {string|null} id */
    resolve(n) {
      const t = typeof n === 'string' ? n.trim().toLowerCase() : '';
      if (!t || t.length > 64) return null;
      const s = find(t) || spaces.find(x => x.name.toLowerCase() === t);
      return s ? s.id : null;
    },
    defaultId: () => spaces[0].id,
    labelOf: id => { const s = find(id); return s ? s.name : null; },
    /** @returns {string} the new space's id ('s' + 7 random base-36 characters). Throws bad-input. */
    create(name) {
      const n = cleanName(name);
      if (!n) throw codeErr('bad-input', 'a space name is 1–24 characters');
      if (taken(n)) throw codeErr('bad-input', 'this profile already has a space with that name');
      if (spaces.length >= MAX_SPACES) throw codeErr('bad-input', `a profile has at most ${MAX_SPACES} spaces`);
      let id;
      do id = 's' + [...crypto.randomBytes(7)].map(b => (b % 36).toString(36)).join(''); while (find(id));
      spaces.push({ id, name: n });
      save();
      return id;
    },
    /** Changes the label only; the id and the partition stay. Throws bad-input / not-found. */
    rename(id, name) {
      const s = typeof id === 'string' ? find(id) : null;
      if (!s) throw codeErr('not-found', 'unknown space');
      const n = cleanName(name);
      if (!n) throw codeErr('bad-input', 'a space name is 1–24 characters');
      if (taken(n, s)) throw codeErr('bad-input', 'this profile already has a space with that name');
      s.name = n;
      save();
      return true;
    },
    remove(id) {
      if (!api.has(id)) throw codeErr('not-found', 'unknown space');
      if (spaces.length < 2) throw codeErr('bad-input', 'Epoch needs at least one space');
      const at = spaces.findIndex(s => s.id === id), removed = spaces.splice(at, 1)[0];
      try { save(); } catch (e) { spaces.splice(at, 0, removed); throw e; }
      try { require('./dashboard-defaults').of(P).clearSpace(id); } catch {} // a missing space never uses its old home choice
      return removed;
    },
    partitionOf: id => partitionFor(P, id),
    sessionFor(id) { if (!api.has(id)) throw new Error('unknown space'); return sessionOf(P, id); }
  };
  return api;
}
const of = profiles.scoped(create);

/**
 * Profile delete (profiles.remove): its partition folders (relative to userData, for the Trash queue) and the sessions
 * made this run (to clear), and forgets those sessions.
 */
function forget(P) {
  const ids = [...new Set(['home', ...of(P).ids()])], sessions = [];
  for (const [key, s] of prepared) if (s.P.id === P.id) { sessions.push(s.ses); prepared.delete(key); }
  if (P.incognito) return { partitions: [], sessions };
  const panels = require('./sidebar').forget(P);
  const apps = require('./site-apps').forget(P);
  const root = path.dirname(path.dirname(P.dir));
  const old = require('./space-merge').partitions(P, root).map(p => 'Partitions/' + p.slice(8));
  return { partitions: [...new Set([...old, ...ids.map(id => 'Partitions/' + require('./space-merge').legacyPartition(P, id).slice(8)), ...panels.partitions, ...apps.partitions])], sessions: [...sessions, ...panels.sessions, ...apps.sessions] };
}

/** 31: a ghost's twin session gets the hooks its space's session got (blocker, downloads, permissions, spellcheck). */
function prepare(ses, id, P) { for (const fn of hooks) fn(ses, id, P); }

/**
 * fn(session, 'home', profile) for every profile session of every profile, including ones created before the call, so a
 * hook binds the session to that profile's stores (17.2).
 */
function onSession(fn) { hooks.push(fn); for (const s of prepared.values()) fn(s.ses, s.id, s.P); }

// ---- deprecated (pass 4.5): pass 3's module-level names, for callers not yet given a profile ----
/** @returns {boolean} one of pass 3's four names */
function isSpace(name) { return typeof name === 'string' && NAMES.includes(name); }
/** The default profile's shared Home partition. */
function partitionOf(name) { return 'persist:space-home'; }
/** The fallback profile's session for a space: one of its own, or one of pass 3's four names. */
function sessionFor(name) {
  const P = profiles.fallback();
  if (!P || !(isSpace(name) || of(P).has(name))) throw new Error('unknown space');
  return sessionOf(P, name);
}

const deleting = new Set();
/** Owner-only deletion. Recheck the exact tabs after the card; a concurrent edit requires a fresh confirmation. */
async function removeSpace(P, name, pc, ctx) {
  if (P.incognito) return { ok: false, error: 'incognito' };
  const sp = of(P), id = sp.resolve(name);
  if (!id) return { ok: false, error: 'bad-input', message: 'Unknown space' };
  if (sp.ids().length < 2) return { ok: false, error: 'bad-input', message: 'Epoch needs at least one space' };
  if (deleting.has(P.id)) return { ok: false, error: 'busy' };
  const tabs = require('./tabs'), nav = require('./nav-extras');
  const managers = () => tabs.allManagers().filter(m => m.profile?.id === P.id);
  const snapshot = () => managers().map(m => {
    const list = m.listAll().spaces[id]?.tabs || [];
    return { m, space: m.currentSpace(), active: m.activeId?.(), home: list.find(t => t.homeItem)?.id, tabs: list.filter(t => !t.homeItem).map(t => nav.snapshotTab(m, t.id)) };
  });
  const busy = rows => {
    if (require('./ghost').list(P).some(g => g.space === id)) return true;
    const tasks = require('./takeover').list(P).flatMap(t => t.tabs || []);
    return rows.some(row => [...row.tabs.map(t => t.id), ...(row.home != null ? [row.home] : [])].some(id => tasks.includes(id) || row.m.isOwnerTyping(id)));
  };
  const before = snapshot(), signature = rows => JSON.stringify(rows.map(r => r.tabs));
  if (busy(before)) return { ok: false, error: 'busy', message: 'A tab in this space is in use' };
  const count = before.reduce((n, row) => n + row.tabs.length, 0), label = sp.labelOf(id);
  const destinations = sp.list().filter(s => s.id !== id);
  deleting.add(P.id);
  try {
    const choice = await pc.prompt({ kind: 'space-delete', origin: 'Spaces',
      text: `Delete “${label}”? It holds ${count} ${count === 1 ? 'tab' : 'tabs'}.`,
      choices: [...destinations.map(s => ({ id: 'move:' + s.id, label: 'Move tabs to ' + s.name })),
        { id: 'close', label: 'Close tabs' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
    if (choice === 'cancel' || !choice) return { ok: true, cancelled: true };
    const target = choice.startsWith('move:') ? choice.slice(5) : destinations[0].id;
    if ((choice !== 'close' && !choice.startsWith('move:')) || target === id || !sp.has(target) || !sp.has(id) || sp.ids().length < 2)
      return { ok: false, error: 'bad-input', message: 'The spaces changed; try again' };
    // §457: moved tabs load again too, so each window's pages may object; one used while another window was asked is asked again
    const idsOf = row => row.tabs.map(t => t.id), asks = row => row.m.mayLeavePages?.(idsOf(row));
    for (let row; (row = before.find(asks));) if (!await row.m.leavePages(idsOf(row))) return { ok: true, cancelled: true };
    const after = snapshot();
    if (signature(before) !== signature(after) || before.some(r => !after.some(a => a.m === r.m)) || busy(after))
      return { ok: false, error: 'busy', message: 'The tabs changed; try again' };
    const history = require('./history').of(P), marks = require('./bookmarks').of(P);
    const data = { v: 1, space: { id, name: label }, windows: after.map(r => r.tabs),
      history: [...history._entries.values()].filter(t => t.space === id), bookmarks: marks.list(id) };
    // Reopen in the destination partition first; keep the source intact if preparation fails.
    const made = []; let undoTrash;
    try {
      if (choice !== 'close') for (const row of after) {
        const restored = new Map(), all = row.m.listAll(), destination = all.spaces[target]?.tabs || [];
        const existing = new Set(Object.values(all.spaces).flatMap(s => s.tabs.map(t => t.id)));
        const batch = row.tabs.filter(t => {
          const internal = row.m.normalizeInput?.(t.url).internal;
          const same = internal && destination.find(d => d.internal === internal);
          if (same) { restored.set(t.id, same.id); return false; }
          return true;
        }).map(t => ({ ...t, space: target, at: destination.length + t.at }));
        try { nav.reopenBatch(row.m, batch, restored); }
        finally { made.push({ m: row.m, ids: [...restored.values()].filter(id => !existing.has(id)) }); }
        if (restored.size !== row.tabs.length) throw new Error('The tabs could not be moved');
      }
      undoTrash = profiles.trashSpace(P, id, data);
      sp.remove(id);
    } catch (e) {
      undoTrash?.();
      for (const row of before) { row.m.setSpace(row.space); if (row.active) row.m.activate?.(row.active); }
      for (const row of made) for (const tid of row.ids) row.m.close(tid, { quiet: true });
      throw e;
    }
    for (const row of after) {
      if (row.m.currentSpace() === id) row.m.setSpace(target);
      for (const t of row.tabs) row.m.close(t.id, { quiet: true });
      row.m.forgetSpace?.(id);
      row.m.refresh();
    }
    // Closed-tab undo must not recreate a deleted space in a different partition.
    const closed = nav.of(P).closed;
    for (const entry of [...closed]) if ((entry.batch || [entry]).some(t => t.space === id)) nav.forgetClosed(P, entry);
    require('./resume').recentChanged(P);
    for (const b of data.bookmarks) marks.remove(b.id);
    ctx.saveSessions?.();
    return { ok: true, deleted: id, tabs: count, movedTo: choice === 'close' ? null : target };
  } finally { deleting.delete(P.id); }
}

const BAD = { ok: false, error: 'bad-input', message: 'unknown space' };
const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);

/** IPC (17.11): spaces:list, spaces:switch, spaces:create, spaces:rename, each on the sender's profile and window. */
function register(ctx) {
  const tabs = require('./tabs');
  const listOf = P => {
    const m = tabs.of(P);
    if (m) { const l = m.list(); return { ok: true, current: l.space, spaces: l.spaces.map(x => ({ name: x.name, label: x.label || x.name, tabs: x.tabs })) }; }
    const sp = of(P); // no window (cannot happen for a sender, which lives in one): the stored list
    return { ok: true, current: sp.defaultId(), spaces: sp.list().map(s => ({ name: s.id, label: s.name, tabs: 0 })) };
  };
  ctx.handle('spaces:delete', ({ name }, { profile, ctx: pc }) => removeSpace(profile, name, pc || ctx, ctx));
  ctx.handle('spaces:list', (_p, { profile }) => listOf(profile), ['shell', 'settings']);
  ctx.handle('spaces:switch', ({ name }, { profile }) => {
    const m = tabs.of(profile), n = str(name, 64);
    const id = m && n ? m.spaces.resolve(n) : null;
    if (!id || !m.setSpace(id)) return BAD;
    return { ok: true, space: m.currentSpace() };
  });
  ctx.handle('spaces:create', ({ name }, { profile, from }) => {
    const id = of(profile).create(name);
    const m = tabs.of(profile);
    if (m) { if (from === 'shell') m.setSpace(id); else m.refresh(); }
    return { ok: true, space: id };
  }, ['shell', 'settings']);
  ctx.handle('spaces:rename', ({ name, label }, { profile }) => {
    of(profile).rename(name, label);
    const m = tabs.of(profile);
    if (m) m.refresh();
    require('./ghost').refresh();
    require('./resume').recentChanged(profile);
    return { ok: true };
  }, ['shell', 'settings']);
}

module.exports = { LEGACY, NAMES, ID_RE, of, forget, removeSpace, onSession, prepare, partitionFor, isSpace, partitionOf, sessionFor, register };

// `node spaces.js`: per-profile lists, ids, names, partitions and the IPC payload rules (temp dirs, fake tab managers).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-spaces-'));
  try {
    assert.ok(NAMES[0] === 'home' && NAMES.every(isSpace) && Object.isFrozen(NAMES));
    for (const bad of ['', 'Work', 'nope', '__proto__', 'constructor', null, 1, ['work']]) assert.ok(!isSpace(bad), String(bad));
    assert.equal(partitionOf('work'), 'persist:space-home');
    const D = { id: 'default', name: 'main', dir: path.join(tmp, 'd') }, A = { id: 'abcd1234', name: 'a', dir: path.join(tmp, 'a') };
    fs.mkdirSync(D.dir); fs.mkdirSync(A.dir);
    // no file: the default profile keeps pass 3's four spaces, any other profile starts with one
    assert.deepEqual(of(D).ids(), ['home', 'work', 'personal', 'studio']);
    assert.deepEqual(of(A).list(), [{ id: 'home', name: 'home' }]);
    // partitions: legacy names for default, per-profile names otherwise (two profiles' "home" never share cookies)
    assert.equal(of(D).partitionOf('home'), 'persist:space-home'); assert.equal(of(A).partitionOf('home'), 'persist:p-abcd1234-home');
    assert.notEqual(of(D).partitionOf('home'), of(A).partitionOf('home'));
    // pass D1 (25.4): an incognito window has one space, on its in-memory partition; its spaces.json is never written
    const I = { id: 'incognito-abcd1234', name: 'Incognito', incognito: true, parent: A, partition: 'incognito-00ff', dir: path.join(require('./paths').EPHEMERAL_ROOT, 'incognito-abcd1234') };
    const SI = create({ profile: I }); // made directly: of() only serves an incognito profile profiles.ephemeral made
    assert.deepEqual(SI.ids(), ['home']); assert.equal(SI.partitionOf('home'), 'incognito-00ff');
    SI.create('Elsewhere'); // memory only: no throw, nothing on disk
    assert.throws(() => of(A).sessionFor('work'), /unknown space/);
    // create / rename: ids fixed, names unique within the profile (against names and ids), persisted 0o600
    const id = of(A).create('  Reading ');
    assert.match(id, /^s[a-z0-9]{7}$/); assert.ok(ID_RE.test(id));
    assert.deepEqual(of(A).list(), [{ id: 'home', name: 'home' }, { id, name: 'Reading' }]);
    assert.equal(fs.statSync(path.join(A.dir, FILE)).mode & 0o777, 0o600);
    for (const bad of ['reading', 'HOME', '', ' ', 'x'.repeat(25), 'a\nb', 42, null]) assert.throws(() => of(A).create(bad), e => e.code === 'bad-input', String(bad));
    assert.equal(of(A).resolve('READING'), id); assert.equal(of(A).resolve(id), id); assert.equal(of(A).resolve('nope'), null); assert.equal(of(A).resolve(7), null);
    assert.ok(of(A).rename('home', 'Main'));
    assert.equal(of(A).resolve('main'), 'home'); assert.equal(of(A).resolve('home'), 'home'); assert.equal(of(A).labelOf('home'), 'Main');
    assert.throws(() => of(A).rename(id, 'main'), e => e.code === 'bad-input');
    assert.throws(() => of(A).rename('nope', 'x'), e => e.code === 'not-found');
    assert.ok(of(A).rename(id, 'reading')); // its own name in another case
    assert.equal(of(A).partitionOf('home'), 'persist:p-abcd1234-home', 'renaming never moves the partition');
    assert.deepEqual(of(D).ids(), ['home', 'work', 'personal', 'studio'], 'another profile never sees it');
    // reload from disk; bad entries in the file are dropped, never walked as code
    of.drop(A.id);
    assert.deepEqual(of(A).list(), [{ id: 'home', name: 'Main' }, { id, name: 'reading' }]);
    fs.writeFileSync(path.join(A.dir, FILE), JSON.stringify({ v: 1, spaces: [{ id: '__proto__', name: 'x' }, { id: 'Work', name: 'x' }, { id: 'home', name: 'a\u0000' },
      { id: 'home', name: 'dup id' }, { id: 'w2', name: 'HOME' }, null, { id: 'x'.repeat(17) }] }));
    of.drop(A.id);
    assert.deepEqual(of(A).list(), [{ id: 'home', name: 'home' }, { id: 'w2', name: 'w2' }]);
    fs.writeFileSync(path.join(A.dir, FILE), '{"v":1,"spaces":[]}'); of.drop(A.id);
    assert.deepEqual(of(A).ids(), ['home'], 'an empty list falls back to one space');
    // a damaged spaces.json never drops a space that session.json still keeps tabs for (its tabs would go at the next save)
    fs.writeFileSync(path.join(A.dir, 'session.json'), JSON.stringify({ v: 2, current: 'sres1234',
      spaces: { home: { tabs: [] }, sres1234: { tabs: [{ url: 'https://r.example/' }] }, 'Bad Id': {}, __proto__x: {} },
      windows: [null, { spaces: { sres1234: {}, second: { tabs: [{ url: 'https://second.example/' }] }, 'No spaces': {} } }] }));
    fs.writeFileSync(path.join(A.dir, FILE), '{damaged'); of.drop(A.id);
    assert.deepEqual(of(A).ids(), ['home', 'sres1234', 'second']);
    fs.rmSync(path.join(A.dir, 'session.json')); fs.writeFileSync(path.join(A.dir, FILE), '{"v":1,"spaces":[]}'); of.drop(A.id);
    // forget: the partition folders a delete queues
    assert.deepEqual(forget(A).partitions, ['Partitions/p-abcd1234-home']);
    assert.deepEqual(forget(D).partitions, ['Partitions/space-home', 'Partitions/space-work', 'Partitions/space-personal', 'Partitions/space-studio']);
    // IPC with fake tab managers: each profile's handlers act on its own window only
    const tabs = require('./tabs'), h = {}, calls = [];
    const fakeMgr = P => { let cur = of(P).defaultId(); return { spaces: of(P), currentSpace: () => cur, refresh: () => calls.push(['refresh', P.id]),
      setSpace: n => (of(P).has(n) ? (calls.push([P.id, n]), (cur = n), true) : false),
      list: () => ({ space: cur, spaces: of(P).list().map(s => ({ name: s.id, label: s.name, tabs: 1 })) }) }; };
    const mD = fakeMgr(D), mA = fakeMgr(A);
    tabs.of = P => (P.id === D.id ? mD : P.id === A.id ? mA : null);
    register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
    assert.equal(h['spaces:switch'].from, undefined, 'switch is shell only');
    assert.deepEqual(h['spaces:switch'].fn({ name: ' Work ' }, { profile: D }), { ok: true, space: 'work' });
    for (const name of [undefined, '', 'nope', 'toString', 42, ['studio'], 'x'.repeat(5000)]) assert.deepEqual(h['spaces:switch'].fn({ name }, { profile: D }), BAD, String(name));
    assert.deepEqual(h['spaces:switch'].fn({ name: 'work' }, { profile: A }), BAD, 'A has no work space');
    assert.deepEqual(calls, [['default', 'work']]);
    let l = h['spaces:list'].fn({}, { profile: D });
    assert.equal(l.current, 'work'); assert.deepEqual(l.spaces.map(s => s.name), NAMES);
    l = h['spaces:list'].fn({}, { profile: A });
    assert.deepEqual(l.spaces, [{ name: 'home', label: 'home', tabs: 1 }]);
    const r = h['spaces:create'].fn({ name: 'Garden' }, { profile: A, from: 'shell' });
    assert.ok(r.ok && of(A).labelOf(r.space) === 'Garden' && mA.currentSpace() === r.space, 'from the shell it also switches');
    assert.ok(h['spaces:create'].fn({ name: 'Shed' }, { profile: A, from: 'settings' }).ok && mA.currentSpace() === r.space);
    assert.deepEqual(h['spaces:rename'].fn({ name: r.space, label: 'Yard' }, { profile: A }), { ok: true });
    assert.equal(h['spaces:list'].fn({}, { profile: A }).spaces.find(s => s.name === r.space).label, 'Yard');
    assert.equal(of(D).resolve('garden'), null, 'never crosses profiles');
    console.log('spaces self-check ok');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
