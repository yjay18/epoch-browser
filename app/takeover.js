// Agent takeover: the owner pauses an AI task (Dot's /do or an outside MCP agent), drives, and hands back. Snapshots
// (before/after outlines, never field values), the local text diff, the See-mode recorder (isolated world 1004, masked)
// and the hand-back message. Main process; Electron is required inside functions.
// OWNER: TAKEOVER builder (pass 4.5). Contract: ARCHITECTURE.md 17.6.
// STUB (architect): tasks never pause (checkpoint() resolves null at once); the IPC answers "nothing is running".
// Names and shapes are final. Self-check: node takeover.js
'use strict';

const NOT_RUN = 'not run: the owner took over before this step — see hand-back';
const MODES = Object.freeze(['pause', 'see']);
const SEE_WORLD = 1004; // 1001 agent, 1002 favicons, 1003 autofill capture
const LIMITS = Object.freeze({ tabs: 4, snapshotChars: 1500, diffChars: 6000, logChars: 4000, logLines: 200, noteChars: 1000,
  perDocEvents: 500, shotWidth: 768, shotQuality: 60, totalChars: 24000 });
const NOTHING = { ok: false, error: 'not-found', message: 'nothing is running' };

let seq = 0;
const tasks = new Map(); // id -> handle (stub: running until end())

/**
 * One pausable task. tabs() -> the Page handles it used (ghost handles or tabs.pageFor pages), current first;
 * images() -> whether its model takes pictures (providers.acceptsImages). See 17.6.8 for the handle.
 */
function task({ profile, owner = '', ownerKind = 'agent', label = '', tabs = () => [], images = () => false } = {}) {
  const id = 't' + (++seq);
  let state = 'running';
  const h = {
    id, profile, owner: String(owner), ownerKind, label: String(label),
    state: () => state, mode: () => null, why: () => null,
    checkpoint: async () => null,                // stub: never paused
    busy: p => p,
    wantsPause: () => false,
    whenPauseWanted: () => new Promise(() => {}), // stub: never
    request: async () => null,                   // stub: callers answer "request_takeover is not available yet"
    end: () => { state = 'ended'; tasks.delete(id); },
    _tabs: tabs, _images: images
  };
  tasks.set(id, h);
  return h;
}

const viewOf = h => ({ id: h.id, owner: h.owner, ownerKind: h.ownerKind, state: h.state(), mode: h.mode(), why: h.why(), label: h.label.slice(0, 200), tabs: [], ghosts: [] });
/** @returns {object[]} TaskView[] for one profile */
function list(P) { return [...tasks.values()].filter(h => P && h.profile && h.profile.id === P.id).map(viewOf); }
function pause(_P, _o) { return NOTHING; }
function handBack(_P, _o) { return NOTHING; }
function show(_P, _id) { return NOTHING; }
function keepAndEnd(_P, _id) { return NOTHING; }
function stop(_P, _id) { return NOTHING; }
/** tabs' onNavigated fan-out (main): See records navigations and re-injects the recorder. Stub: nothing. */
function onNavigated(_tabId, _url, _P) {}

const notBuilt = () => { throw Object.assign(new Error('takeover is coming in pass 4.5'), { code: 'internal' }); };
async function snapshot(_page) { return notBuilt(); }
function render(_snap, _label) { return notBuilt(); }
function diff(_before, _after) { return notBuilt(); }
function seeSource() { return notBuilt(); }
function buildHandBack(_o) { return notBuilt(); }

/** IPC (17.11). Stub answers: an empty task list; every action "nothing is running". */
function register(ctx) {
  const from = ['shell', 'ghosts'];
  ctx.handle('takeover:list', (_p, { profile } = {}) => ({ ok: true, tasks: list(profile) }), from);
  ctx.handle('takeover:pause', () => NOTHING, from);
  ctx.handle('takeover:hand-back', () => NOTHING, from);
  ctx.handle('takeover:show', () => NOTHING, 'shell');
  ctx.handle('takeover:end', () => NOTHING, from);
  ctx.handle('takeover:stop', () => NOTHING, from);
}

module.exports = { NOT_RUN, MODES, SEE_WORLD, LIMITS, task, list, pause, handBack, show, keepAndEnd, stop, onNavigated,
  snapshot, render, diff, seeSource, buildHandBack, register };

// node takeover.js : the stub's shapes (TAKEOVER replaces this with 17.14's checks).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const P = { id: 'default' };
  const t = task({ profile: P, owner: 'Dot agent', label: 'x' });
  assert.equal(t.state(), 'running'); assert.match(NOT_RUN, /^not run: /);
  assert.deepEqual(list(P).map(v => v.id), [t.id]);
  const h = {};
  register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
  assert.deepEqual(h['takeover:list'].fn({}, { profile: P }), { ok: true, tasks: list(P) });
  assert.equal(h['takeover:pause'].fn({}).error, 'not-found');
  (async () => {
    assert.equal(await t.checkpoint(), null);
    t.end(); assert.equal(t.state(), 'ended'); assert.deepEqual(list(P), []);
    console.log('takeover self-check ok (stub)');
  })();
}
