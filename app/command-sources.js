// Where the bar's commands come from, and whether each source's commands show in the bar, per profile. Dot's own
// commands (source 'dot') always show; any other source (the start page now, plugins in pass 5) shows only while its
// "Show in bar" is on for that profile. Each source keeps its own setting; this module only gathers and flips them.
// Main process, no Electron. OWNER: BAR builder (pass 4.5; written complete by the architect). Contract: ARCHITECTURE.md 17.8.1.
'use strict';

const ID = /^[a-z0-9][a-z0-9:._-]{0,63}$/;
const BAD = { ok: false, error: 'bad-input', message: 'unknown command source' };
const sources = new Map(); // id -> { id, label, hint, showInBar(P), setShowInBar(P, on) }

/** A source registers itself once (start-page.js; pass 5's plugin host per plugin). Re-adding an id replaces it. */
function add({ id, label, hint = '', showInBar, setShowInBar } = {}) {
  if (typeof id !== 'string' || !ID.test(id) || id === 'dot') throw new Error('bad command source id');
  if (typeof showInBar !== 'function' || typeof setShowInBar !== 'function') throw new Error('a source needs showInBar and setShowInBar');
  sources.set(id, { id, label: String(label || id).slice(0, 60), hint: String(hint).slice(0, 200), showInBar, setShowInBar });
}
function remove(id) { return sources.delete(id); }

const shown = (s, P) => { try { return s.showInBar(P) === true; } catch { return false; } };
/** @returns {{id:string, label:string, hint:string, showInBar:boolean}[]} for one profile */
function list(P) { return [...sources.values()].map(s => ({ id: s.id, label: s.label, hint: s.hint, showInBar: shown(s, P) })); }
/** @returns {boolean} whether this source's commands show in P's bar ('dot' always does) */
function showInBar(P, id) { if (id === 'dot') return true; const s = sources.get(id); return !!s && shown(s, P); }
/** @returns {{ok:true, sources}|{ok:false, error:'bad-input', message}} */
function set(P, id, on) {
  const s = typeof id === 'string' ? sources.get(id) : null;
  if (!s || typeof on !== 'boolean' || !P) return BAD;
  s.setShowInBar(P, on);
  return { ok: true, sources: list(P) };
}

/** IPC: sources:list {} and sources:set {id, showInBar} (shell + settings); sources:update to that profile's bar and settings. */
function register(ctx) {
  ctx.handle('sources:list', (_p, { profile } = {}) => ({ ok: true, sources: list(profile) }), ['shell', 'settings']);
  ctx.handle('sources:set', ({ id, showInBar: on }, { profile, ctx: pc } = {}) => {
    const r = set(profile, id, on);
    if (r.ok && pc) { pc.send('sources:update', { sources: r.sources }); pc.sendTo('settings', 'sources:update', { sources: r.sources }); }
    return r;
  }, ['shell', 'settings']);
}

module.exports = { add, remove, list, showInBar, set, register };

// node command-sources.js : add/list/set per profile, bad input, the IPC shapes.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const A = { id: 'a' }, B = { id: 'b' }, flags = new Map();
  add({ id: 'start-page', label: 'Start page', hint: 'turn it on', showInBar: P => flags.get(P.id) === true, setShowInBar: (P, on) => flags.set(P.id, on) });
  assert.throws(() => add({ id: 'dot', showInBar() {}, setShowInBar() {} }), /bad command source id/);
  assert.throws(() => add({ id: 'x' }), /needs showInBar/);
  assert.deepEqual(list(A), [{ id: 'start-page', label: 'Start page', hint: 'turn it on', showInBar: false }]);
  assert.ok(showInBar(A, 'dot') && !showInBar(A, 'start-page') && !showInBar(A, 'nope'));
  assert.equal(set(A, 'start-page', true).ok, true);
  assert.ok(showInBar(A, 'start-page') && !showInBar(B, 'start-page'), 'per profile');
  for (const [id, on] of [['nope', true], ['start-page', 'yes'], [42, true]]) assert.deepEqual(set(A, id, on), BAD);
  const h = {}, sent = [];
  register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
  const pc = { send: (ch, d) => sent.push(['shell', ch, d]), sendTo: (k, ch, d) => sent.push([k, ch, d]) };
  assert.deepEqual(h['sources:set'].fn({ id: 'start-page', showInBar: false }, { profile: A, ctx: pc }).sources[0].showInBar, false);
  assert.deepEqual(sent.map(s => s[0] + ' ' + s[1]), ['shell sources:update', 'settings sources:update']);
  assert.deepEqual(h['sources:list'].fn({}, { profile: B }).sources[0].showInBar, false);
  console.log('command-sources self-check ok');
}
