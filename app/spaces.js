// Spaces: named, isolated browsing contexts inside a profile (own cookies/storage via a persist: partition, own tab set
// and home tab). Each profile keeps its own list in Profiles/<id>/spaces.json; ids are fixed, names (labels) change.
// OWNER: PROFILES-CORE builder (pass 4.5). Contract: ARCHITECTURE.md 14.6 and 17.3.4, 17.3.7. Tab bookkeeping per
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
const prepared = new Map(); // '<profileId>/<spaceId>' -> { ses, id, P }

const codeErr = (code, message) => Object.assign(new Error(message), { code });
const cleanName = v => { const s = typeof v === 'string' ? v.trim() : ''; return s && s.length <= MAX_NAME && !CTRL.test(s) ? s : null; };

/** The partition of a profile's space (17.3.4): the legacy names for the default profile, per-profile names otherwise. */
function partitionFor(P, id) {
  if (P.incognito) return P.partition; // pass D1 (25.4): an incognito window's one space lives in memory (no persist:)
  return P.id === profiles.DEFAULT_ID ? 'persist:space-' + id : `persist:p-${P.id}-${id}`;
}

/** A session for (P, id); every onSession hook runs on it once, before its first request. No membership check. */
function sessionOf(P, id) {
  const key = P.id + '/' + id;
  let s = prepared.get(key);
  if (!s) {
    s = { ses: require('electron').session.fromPartition(partitionFor(P, id)), id, P };
    prepared.set(key, s);
    for (const fn of hooks) fn(s.ses, id, P);
  }
  return s.ses;
}

/** spaces.json -> [{id, name}]: valid, unique ids and names; missing or unreadable -> the default list for P. */
function load(P) {
  const data = readJson(path.join(P.dir, FILE), 256 * 1024), out = [];
  if (data && data.v === 1 && Array.isArray(data.spaces)) {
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
  let sess = null;
  try { sess = JSON.parse(require('node:fs').readFileSync(path.join(P.dir, 'session.json'), 'utf8')); } catch {} // read only: session.js owns it
  if (sess && sess.v === 2 && sess.spaces && typeof sess.spaces === 'object' && !Array.isArray(sess.spaces))
    for (const id of Object.keys(sess.spaces)) if (ID_RE.test(id) && !ids.includes(id) && ids.length < MAX_SPACES) ids.push(id);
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
  const ids = of(P).ids(), sessions = [];
  for (const [key, s] of prepared) if (s.P.id === P.id) { sessions.push(s.ses); prepared.delete(key); }
  const panels = require('./sidebar').forget(P);
  return { partitions: [...ids.map(id => 'Partitions/' + partitionFor(P, id).slice('persist:'.length)), ...panels.partitions], sessions: [...sessions, ...panels.sessions] };
}

/** 31: a ghost's twin session gets the hooks its space's session got (blocker, downloads, permissions, spellcheck). */
function prepare(ses, id, P) { for (const fn of hooks) fn(ses, id, P); }

/**
 * fn(session, spaceId, profile) for every space session of every profile, including ones created before the call, so a
 * hook binds the session to that profile's stores (17.2).
 */
function onSession(fn) { hooks.push(fn); for (const s of prepared.values()) fn(s.ses, s.id, s.P); }

// ---- deprecated (pass 4.5): pass 3's module-level names, for callers not yet given a profile ----
/** @returns {boolean} one of pass 3's four names */
function isSpace(name) { return typeof name === 'string' && NAMES.includes(name); }
/** 'persist:space-<name>' (the default profile's partitions) */
function partitionOf(name) { return 'persist:space-' + name; }
/** The fallback profile's session for a space: one of its own, or one of pass 3's four names. */
function sessionFor(name) {
  const P = profiles.fallback();
  if (!P || !(isSpace(name) || of(P).has(name))) throw new Error('unknown space');
  return sessionOf(P, name);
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
    return { ok: true };
  }, ['shell', 'settings']);
}

module.exports = { LEGACY, NAMES, ID_RE, of, forget, onSession, prepare, partitionFor, isSpace, partitionOf, sessionFor, register };

// `node spaces.js`: per-profile lists, ids, names, partitions and the IPC payload rules (temp dirs, fake tab managers).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-spaces-'));
  try {
    assert.ok(NAMES[0] === 'home' && NAMES.every(isSpace) && Object.isFrozen(NAMES));
    for (const bad of ['', 'Work', 'nope', '__proto__', 'constructor', null, 1, ['work']]) assert.ok(!isSpace(bad), String(bad));
    assert.equal(partitionOf('work'), 'persist:space-work');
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
    fs.writeFileSync(path.join(A.dir, 'session.json'), JSON.stringify({ v: 2, current: 'sres1234', spaces: { home: { tabs: [] }, sres1234: { tabs: [{ url: 'https://r.example/' }] }, 'Bad Id': {}, __proto__x: {} } }));
    fs.writeFileSync(path.join(A.dir, FILE), '{damaged'); of.drop(A.id);
    assert.deepEqual(of(A).ids(), ['home', 'sres1234']);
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
