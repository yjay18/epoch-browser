// Browser profiles (Chromium-style, one window per profile): the registry, folders, window binding, sender -> profile,
// create/rename/recolour/lock/delete and the Touch ID lock. Main process; Electron is required inside functions.
// OWNER: PROFILES-CORE builder (pass 4.5). Contract: ARCHITECTURE.md 17.2-17.5.
// STUB (architect): one profile, 'default', whose dir is the userData root (the pass-4 layout) until migrate.js lands.
// The exports below are final: names, shapes and the scoped(create) pattern. Self-check: node profiles.js
'use strict';

const DEFAULT_ID = 'default';
const PALETTE = Object.freeze(['#ff6a2b', '#5aa9e6', '#7bc47f', '#c792ea', '#e6c35a', '#e06c75', '#ecebe6']);
const NOT_YET = { ok: false, error: 'internal', message: 'more profiles are coming in pass 4.5' };

let root = null;
let ctx = null;
const records = new Map();  // id -> Profile: the same object for the app's life (name/color/locked change in place)
const tags = new Map();     // webContents id -> profile id
const windows = new Map();  // profile id -> the window record main.js binds (17.3.1)
let last = DEFAULT_ID;      // the most recently focused profile
let touchId = null;         // test hook: async reason -> boolean

/** Sync, before any store: the profile list. Stub: the one default profile living at the root. */
function init(r) {
  root = r;
  records.clear();
  records.set(DEFAULT_ID, { id: DEFAULT_ID, name: 'main', color: PALETTE[0], locked: false, createdAt: 0, dir: r });
  last = DEFAULT_ID;
}

/** @returns {object[]} every profile, in order */
function list() { return [...records.values()]; }
/** @returns {object|null} */
function get(id) { return (typeof id === 'string' && records.get(id)) || null; }
/** The most recently focused profile (else the first): the deprecated unscoped ctx calls use its window. */
function fallback() { return records.get(last) || records.values().next().value || null; }
function lastUsed() { return fallback(); }
function setLast(P) { if (P && records.get(P.id) === P) last = P.id; }

/** Tag a WebContents Dot created with its profile (17.3.2); untagged again when it is destroyed. */
function tag(wc, P) {
  if (!wc || !P || typeof wc.id !== 'number') return;
  const id = wc.id;
  tags.set(id, P.id);
  if (typeof wc.once === 'function') wc.once('destroyed', () => { if (tags.get(id) === P.id) tags.delete(id); });
}
/** @returns {object|null} the profile a WebContents belongs to */
function ofWebContents(wc) {
  if (!wc || typeof wc.id !== 'number') return null;
  const id = tags.get(wc.id);
  return id ? get(id) : null;
}
/**
 * The sender's profile for an IPC event. Stub: an untagged sender falls back to the only profile (main's from-check
 * still decides); PROFILES-CORE makes an untagged sender null, which main answers with 'forbidden'.
 */
function ofSender(e) { return (e && ofWebContents(e.sender)) || (e && e.sender ? fallback() : null); }

function bindWindow(P, w) { if (P) windows.set(P.id, w); }
function unbindWindow(P) { if (P) windows.delete(P.id); }
/** @returns {object|null} the window record main bound for this profile */
function windowOf(P) { return (P && windows.get(P.id)) || null; }

/**
 * Per-profile instances (17.2): of(P) -> create(ctx.forProfile(P)), made once per profile and kept until it is
 * deleted (of.drop(id) calls the instance's dispose()). Without a registered ctx (plain-Node self-checks) create gets
 * a minimal { profile, userData: P.dir, dir: P.dir, isTest: true }.
 */
function scoped(create) {
  const made = new Map();
  const of = P => {
    if (!P || typeof P.id !== 'string') throw new Error('a profile is required');
    let inst = made.get(P.id);
    if (!inst) {
      inst = create(ctx && ctx.forProfile ? ctx.forProfile(P) : { profile: P, userData: P.dir, dir: P.dir, isTest: true });
      made.set(P.id, inst);
    }
    return inst;
  };
  of.drop = id => { const inst = made.get(id); made.delete(id); if (inst && typeof inst.dispose === 'function') { try { inst.dispose(); } catch {} } };
  of.has = id => made.has(id);
  scopes.add(of);
  return of;
}
const scopes = new Set();

/** What a renderer may learn about a profile: never its folder. */
function view(P, current) {
  return { id: P.id, name: P.name, color: P.color, locked: !!P.locked, open: windows.has(P.id), current: !!current && current.id === P.id };
}

/** Touch ID before opening a locked profile (17.3.5). Stub: nothing is ever locked. @returns {Promise<boolean>} */
async function unlock(P) { if (!P || !P.locked) return true; return touchId ? !!(await touchId(`open the "${P.name}" profile`)) : false; }
function _setTouchId(fn) { touchId = typeof fn === 'function' ? fn : null; }

// Management (17.3.6). Stub: not built yet; each resolves a Result and never throws.
async function create(_o) { return NOT_YET; }        // {name?, color?, open?} -> {ok, id}
async function rename(_id, _name) { return NOT_YET; }
async function recolour(_id, _color) { return NOT_YET; }
async function setLocked(_id, _on) { return NOT_YET; } // asks Touch ID first
async function remove(_id) { return NOT_YET; }       // window closed, instances dropped, folder to the Trash, partitions queued

/** IPC (17.11). Stub: list/open answer for the one profile; create/update/delete are not built yet. */
function register(c) {
  ctx = c;
  c.handle('profiles:list', (_p, { profile } = {}) => ({ ok: true, current: profile ? profile.id : null, profiles: list().map(P => view(P, profile)) }), ['shell', 'settings', 'import']);
  c.handle('profiles:open', ({ id }, { profile } = {}) => (get(id) ? (profile && profile.id === id ? { ok: true } : NOT_YET) : { ok: false, error: 'not-found', message: 'that profile is gone' }), ['shell', 'settings']);
  c.handle('profiles:create', () => NOT_YET, ['shell', 'settings']);
  c.handle('profiles:update', () => NOT_YET, 'settings');
  c.handle('profiles:delete', () => NOT_YET, 'settings');
}

module.exports = { DEFAULT_ID, PALETTE, init, list, get, fallback, lastUsed, setLast, tag, ofWebContents, ofSender,
  bindWindow, unbindWindow, windowOf, scoped, view, unlock, create, rename, recolour, setLocked, remove, register, _setTouchId };

// node profiles.js : the stub's one profile, tags, scoped instances and the IPC shapes (no Electron).
if (require.main === module) {
  const assert = require('node:assert/strict');
  init('/tmp/dot-root');
  const P = fallback();
  assert.equal(P.id, DEFAULT_ID); assert.equal(P.dir, '/tmp/dot-root'); assert.ok(PALETTE.includes(P.color));
  assert.equal(get('nope'), null); assert.equal(get(DEFAULT_ID), P);
  // tags: a tagged WebContents resolves; destroyed untags it
  const ev = {}; const wc = { id: 7, once: (n, fn) => { ev[n] = fn; } };
  tag(wc, P); assert.equal(ofWebContents(wc), P); assert.equal(ofSender({ sender: wc }), P);
  ev.destroyed(); assert.equal(ofWebContents(wc), null);
  assert.equal(ofSender(null), null);
  // scoped: one instance per profile, dropped with dispose()
  let made = 0, disposed = 0;
  const of = scoped(c => { made++; return { dir: c.userData, dispose: () => disposed++ }; });
  assert.equal(of(P), of(P)); assert.equal(made, 1); assert.equal(of(P).dir, P.dir);
  of.drop(P.id); assert.equal(disposed, 1); assert.ok(!of.has(P.id));
  assert.throws(() => of(null), /profile is required/);
  // views never carry the folder
  assert.deepEqual(Object.keys(view(P, P)).sort(), ['color', 'current', 'id', 'locked', 'name', 'open']);
  const h = {};
  register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
  assert.deepEqual(h['profiles:list'].fn({}, { profile: P }).profiles.map(x => x.id), [DEFAULT_ID]);
  assert.equal(h['profiles:open'].fn({ id: 'nope' }, { profile: P }).error, 'not-found');
  assert.equal(h['profiles:update'].from, 'settings');
  (async () => { assert.equal(await unlock(P), true); console.log('profiles self-check ok (stub)'); })();
}
