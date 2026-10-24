// The start page (road.html) as the first command source: its dashboard commands (/work /personal /studio /home)
// always show in the bar; the rest (/time /weather /car /pull /tweak) only while "Show in bar" is on for the profile.
// Its panel (bar on the home tab, and settings) sets time, weather, car, cursor effect and the tweak values, saved per
// profile in start-page.json and applied to every home tab through window.dotRun (plus the tweak inputs, 17.8.3).
// Main process; Electron is required inside functions. OWNER: BAR builder (pass 4.5). Contract: ARCHITECTURE.md 17.8.
// STUB (architect): Show in bar lives in memory (off); get/set/apply are not built yet. Self-check: node start-page.js
'use strict';

const SOURCE_ID = 'start-page';
const HINT = 'start-page command · turn on Show in bar in Settings › Start page';
const CORE_COMMANDS = Object.freeze(['/work', '/personal', '/studio', '/home']); // dashboards: always in the bar (source 'dot')
const PREF_KEYS = Object.freeze(['time', 'weather', 'car', 'pull', 'speed', 'depth', 'dot', 'force', 'accent']);
const NOT_YET = { ok: false, error: 'internal', message: 'the start-page panel is coming in pass 4.5' };

const norm = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
/** Is this start-page command one of the dashboards that always show? */
function isCore(cmd) { return CORE_COMMANDS.includes(norm(cmd)); }

const shown = new Map(); // stub: profile id -> Show in bar (BAR builder: start-page.json per profile)

/** tabs' onHomeReady (pre-wired in main): apply the profile's saved start-page prefs to that home tab. Stub: nothing. */
function apply(_P, _tabId) {}

function register(ctx) {
  require('./command-sources').add({ id: SOURCE_ID, label: 'Start page', hint: HINT,
    showInBar: P => !!P && shown.get(P.id) === true, setShowInBar: (P, on) => shown.set(P.id, on === true) });
  ctx.handle('startpage:get', () => NOT_YET, ['shell', 'settings']);
  ctx.handle('startpage:set', () => NOT_YET, ['shell', 'settings']);
}

module.exports = { SOURCE_ID, HINT, CORE_COMMANDS, PREF_KEYS, isCore, apply, register };

// node start-page.js : the stub's source registration and core-command rule.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(isCore(' /Work ') && isCore('/home') && !isCore('/time dusk') && !isCore('/tweak'));
  const h = {};
  register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
  const sources = require('./command-sources'), P = { id: 'default' };
  assert.deepEqual(sources.list(P).find(s => s.id === SOURCE_ID), { id: SOURCE_ID, label: 'Start page', hint: HINT, showInBar: false });
  assert.ok(sources.set(P, SOURCE_ID, true).ok && sources.showInBar(P, SOURCE_ID));
  assert.equal(h['startpage:get'].fn({}).ok, false);
  console.log('start-page self-check ok (stub)');
}
