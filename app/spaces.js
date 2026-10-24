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
    for (const fn of hooks) fn(ses, name);
  }
  return ses;
}
/** fn(session, name) for every space session, including ones created before the call. */
function onSession(fn) { hooks.push(fn); for (const [name, ses] of prepared) fn(ses, name); }

const BAD = { ok: false, error: 'bad-input', message: 'unknown space' };

/** IPC (shell): spaces:list {} -> {ok, current, spaces:[{name, tabs}]}; spaces:switch {name} -> {ok, space} | bad-input. */
function register(ctx) {
  const tabs = require('./tabs');
  ctx.handle('spaces:list', () => { const l = tabs.list(); return { ok: true, current: l.space, spaces: l.spaces }; });
  ctx.handle('spaces:switch', ({ name }) => {
    const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
    if (!isSpace(n) || !tabs.setSpace(n)) return BAD;
    return { ok: true, space: tabs.currentSpace() };
  });
}

module.exports = { NAMES, isSpace, partitionOf, sessionFor, onSession, register };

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
