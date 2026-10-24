// Spaces: named, isolated browsing contexts (own cookies/storage via a persist: partition, own tab set and home tab).
// OWNER: SPACES builder. Contract: ARCHITECTURE.md 14.6. Tab bookkeeping per space lives in tabs.js (setSpace, listAll).

const NAMES = Object.freeze(['home', 'work', 'personal', 'studio']); // home first: the default space
const hooks = [];
const prepared = new Map(); // name -> Session

/** @returns {boolean} */
function isSpace(name) { return typeof name === 'string' && NAMES.includes(name); }
/** @returns {string} 'persist:space-<name>' */
function partitionOf(name) { return 'persist:space-' + name; }

/** The space's session; every onSession hook runs on it once, before its first request. */
function sessionFor(name) {
  if (!isSpace(name)) throw new Error('unknown space');
  let ses = prepared.get(name);
  if (!ses) {
    ses = require('electron').session.fromPartition(partitionOf(name));
    prepared.set(name, ses);
    for (const fn of hooks) fn(ses, name, profileOf());
  }
  return ses;
}
/**
 * fn(session, spaceId, profile) for every space session, including ones created before the call. pass 4.5 (17.2): the
 * third argument is the session's profile, so a hook binds the session to that profile's stores.
 */
function onSession(fn) { hooks.push(fn); for (const [name, ses] of prepared) fn(ses, name, profileOf()); }
// pass 4.5 shim (architect): every session belongs to the one profile until PROFILES-CORE keys sessions by profile + space
const profileOf = () => { try { return require('./profiles').fallback(); } catch { return null; } };

/**
 * pass 4.5 shim (architect, 17.3.7): the profile's spaces. Today every profile has the four fixed pass-3 spaces;
 * PROFILES-CORE makes them per profile (spaces.json), nameable, with create/rename and per-profile partitions.
 */
function of(_P) {
  return { list: () => NAMES.map(id => ({ id, name: id })), ids: () => [...NAMES], has: isSpace,
    resolve: n => { const t = typeof n === 'string' ? n.trim().toLowerCase() : ''; return isSpace(t) ? t : null; },
    defaultId: () => NAMES[0], partitionOf, sessionFor, create: () => null, rename: () => false };
}

const BAD = { ok: false, error: 'bad-input', message: 'unknown space' };
const NOT_YET = { ok: false, error: 'internal', message: 'your own spaces are coming in pass 4.5' };

/** IPC (shell): spaces:list {} -> {ok, current, spaces:[{name, tabs}]}; spaces:switch {name} -> {ok, space} | bad-input. */
function register(ctx) {
  const tabs = require('./tabs');
  // pass 4.5: each space also has a label (its name; the id stays in `name` for pass-4 callers, 17.3.7)
  ctx.handle('spaces:list', () => { const l = tabs.list(); return { ok: true, current: l.space, spaces: l.spaces.map(x => ({ ...x, label: x.label || x.name })) }; }, ['shell', 'settings']);
  ctx.handle('spaces:switch', ({ name }) => {
    const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
    if (!isSpace(n) || !tabs.setSpace(n)) return BAD;
    return { ok: true, space: tabs.currentSpace() };
  });
  ctx.handle('spaces:create', () => NOT_YET, ['shell', 'settings']); // pass 4.5 stubs (PROFILES-CORE, 17.11)
  ctx.handle('spaces:rename', () => NOT_YET, ['shell', 'settings']);
}

module.exports = { NAMES, isSpace, partitionOf, sessionFor, onSession, of, register };

// `node spaces.js`: assert-based self-check of the names and the IPC payload rules (fake ctx, tabs calls stubbed).
if (require.main === module) {
  const assert = require('node:assert');
  assert.ok(NAMES[0] === 'home' && NAMES.every(isSpace) && Object.isFrozen(NAMES));
  for (const bad of ['', 'Work', 'nope', '__proto__', 'constructor', null, 1, ['work']]) assert.ok(!isSpace(bad), String(bad));
  assert.strictEqual(partitionOf('work'), 'persist:space-work');
  assert.throws(() => sessionFor('nope'), /unknown space/);
  const tabs = require('./tabs'), h = {}, calls = [];
  let cur = 'home';
  Object.assign(tabs, { setSpace: n => (calls.push(n), (cur = n), true), currentSpace: () => cur,
    list: () => ({ space: cur, tabs: [], spaces: NAMES.map(name => ({ name, tabs: 0 })) }) });
  register({ handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepStrictEqual(h['spaces:switch']({ name: ' Work ' }), { ok: true, space: 'work' });
  for (const name of [undefined, '', 'nope', 'toString', 42, ['studio'], 'x'.repeat(5000)]) assert.deepStrictEqual(h['spaces:switch']({ name }), BAD, String(name));
  assert.deepStrictEqual(calls, ['work']);
  const l = h['spaces:list']({});
  assert.strictEqual(l.ok && l.current, 'work'); assert.deepStrictEqual(l.spaces.map(s => s.name), NAMES);
  console.log('spaces self-check ok');
}
