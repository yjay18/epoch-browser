// Incognito windows: one per saved profile, an in-memory session, nothing written to disk, AI and agents off until the
// owner turns them on for that window, the session wiped when it closes.
// OWNER: INCOGNITO builder (pass D1). Contract: ARCHITECTURE.md 25.4. Main process; Electron is required inside functions.
// STUB (architect, pass D1): final names and shapes. The gate (refuse) and the AI flag work now; open/closed/… are the
// builder's. profiles.ephemeral/base/dropEphemeral, store.js's memory-only folder and spaces' partition are pre-wired.
'use strict';

/** Refused in an incognito window unless the owner turned AI on for it. An entry ending in ':' is a prefix. */
const AI_CHANNELS = Object.freeze(['agent:', 'chat:', 'ghosts:', 'takeover:', 'looks:change', 'widget:generate',
  'widget:refresh', 'widget:estimate', 'dashboard:generate', 'watch:', 'dashboards:offer', 'ai:refresh-models', 'commands:result']);
/** Always refused in an incognito window: each would write outside the window's memory (bookmarks excepted, 25.4). */
const OFF_CHANNELS = Object.freeze(['lab:', 'keys:set', 'keys:clear', 'keys:import', 'import:', 'profiles:create',
  'profiles:update', 'profiles:delete', 'spaces:create', 'spaces:rename', 'vault:', 'mcp:', 'skills:approve',
  'privacy:clear', 'history:delete', 'startpage:set', 'sources:set', 'plugins:load', 'plugins:reload', 'plugins:remove',
  'plugins:set', 'plugins:configure', 'plugins:patch', 'plugins:resolve', 'plugins:restore', 'plugins:undo',
  'plugins:restore-look', 'plugins:preview', 'plugins:preview-resolve', 'plugins:close-preview', 'plugins:review-skill',
  'plugins:command', 'ai:set-price', 'ai:key-expiry', 'settings:pick-downloads-dir', 'usage:caps', 'usage:plans']);
const listed = (list, ch) => list.some(e => (e.endsWith(':') ? ch.startsWith(e) : ch === e));

const ai = new Set();  // incognito pseudo-profile ids whose owner turned AI on for that window (memory only)
let opener = null;     // main: P => openWindow(P)

/** main.handle, after the sender check: a Result to refuse with, or null. P is the sender's profile. */
function refuse(channel, P) {
  if (!P || !P.incognito) return null;
  if (listed(OFF_CHANNELS, channel)) return { ok: false, error: 'incognito', message: 'not in an incognito window' };
  if (listed(AI_CHANNELS, channel) && !ai.has(P.id)) return { ok: false, error: 'incognito', message: 'AI is off in this window' };
  return null;
}
function aiOn(P) { return !!P && ai.has(P.id); }
function setAi(P, on) { if (!P || !P.incognito) return false; if (on) ai.add(P.id); else ai.delete(P.id); return true; }

/** Opens B's incognito window, or focuses it when it is open. @returns {Promise<object>} Result */
async function open(_B) { return { ok: false, error: 'internal', message: 'incognito windows are coming in pass D1' }; }
/** main closeWindow: the incognito window Pi closed; wipe its session and memory stores (25.4). */
function closed(Pi) { if (Pi) ai.delete(Pi.id); }
/** main closeWindow: a saved profile's window closed (its incognito window closes too when B is locked). */
function parentClosed(_B) {}
/** profiles.remove: close B's incognito window before B goes. */
async function closeFor(_B) {}
function setOpener(fn) { opener = typeof fn === 'function' ? fn : null; }

/** IPC: incognito:open (shell, settings), incognito:state and incognito:set-ai (shell). */
function register(ctx) {
  ctx.handle('incognito:open', (_p, { profile }) => open(require('./profiles').base(profile)), ['shell', 'settings']);
  ctx.handle('incognito:state', (_p, { profile }) => ({ ok: true, incognito: !!profile.incognito, ai: aiOn(profile),
    parent: profile.incognito ? { id: profile.parent.id, name: profile.parent.name, color: profile.parent.color } : null }));
  ctx.handle('incognito:set-ai', ({ on }, { profile }) => (typeof on !== 'boolean' || !profile.incognito
    ? { ok: false, error: 'bad-input', message: 'not an incognito window' } : (setAi(profile, on), { ok: true, ai: aiOn(profile) })));
}

module.exports = { AI_CHANNELS, OFF_CHANNELS, register, refuse, aiOn, setAi, open, closed, parentClosed, closeFor, setOpener,
  _opener: () => opener };

// node incognito.js : the gate and the AI flag (the INCOGNITO builder adds the window, sentinel, seed and wipe checks).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const B = { id: 'default', name: 'main', color: '#ff6a2b' }, Pi = { id: 'incognito-abcd1234', incognito: true, parent: B };
  assert.equal(refuse('agent:do', B), null, 'a saved profile is never gated');
  assert.equal(refuse('agent:do', Pi).message, 'AI is off in this window');
  assert.equal(refuse('lab:run', Pi).error, 'incognito');
  assert.equal(refuse('keys:set', Pi).message, 'not in an incognito window');
  for (const ch of ['nav:go', 'tabs:new', 'bookmarks:add', 'settings:set', 'blocker:toggle-site', 'pip:toggle', 'split:new']) assert.equal(refuse(ch, Pi), null, ch);
  assert.ok(setAi(Pi, true) && refuse('chat:send', Pi) === null && refuse('lab:run', Pi) !== null, 'AI on still keeps lab off');
  assert.ok(!setAi(B, true));
  closed(Pi);
  assert.ok(!aiOn(Pi), 'the AI flag goes with the window');
  const h = {};
  register({ handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepEqual(h['incognito:state']({}, { profile: B }), { ok: true, incognito: false, ai: false, parent: null });
  assert.equal(h['incognito:set-ai']({ on: true }, { profile: B }).error, 'bad-input');
  console.log('incognito self-check ok (stub gate)');
}
