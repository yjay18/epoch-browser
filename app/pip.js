// Picture in picture: the bar's PiP button, /pip, the video context-menu entry and auto picture in picture on a tab switch.
// OWNER: PIP builder (pass D1). Contract: ARCHITECTURE.md 25.3. Main process; Electron is required inside functions only.
// STUB (architect, pass D1): final names and shapes; the PIP builder replaces the bodies and the self-check.
'use strict';

const WORLD = 1007; // isolated world for the PiP snippets (1001 agent, 1002 favicons, 1003 autofill, 1004 See, 1005 plugins, 1006 blocker)
const NOT_BUILT = { ok: false, error: 'not-found', message: 'picture in picture is coming in pass D1' };
let fake = false; // tests: never a real PiP window (ctx.isTest turns it on)

/** tabs onWebContents: watch one tab's media (media-started-playing, media-paused, navigations, destroyed). */
function watch(_P, _tabId, _wc) {}
/** tabs onDeactivate: the tab stops being visible; pops a playing video out when the profile's pip.auto is on. */
function leave(_P, _tabId) {}
/** tabs onActive: the tab is shown again; ends an automatic PiP it started. */
function arrive(_P, _tabId) {}
/** The bar's #pip, /pip and the context menu. @returns {Promise<{ok:true, pip:boolean}|{ok:false, error:string, message?:string}>} */
async function toggle(_P, _tabId) { return NOT_BUILT; }
/** nav-extras: 'Picture in picture' for a video under the click. @returns {object[]} Electron menu item templates */
function menuItems(_tabId, _params, _P) { return []; }
function _setFake(on) { fake = on === true; }

/** IPC (shell): pip:toggle on the sender's window's active (focused) tab. */
function register(ctx) {
  if (ctx.isTest) fake = true;
  ctx.handle('pip:toggle', (_p, { profile }) => toggle(profile, require('./tabs').of(profile)?.activeId()));
}

module.exports = { WORLD, watch, leave, arrive, toggle, menuItems, register, _setFake, _fake: () => fake };

// node pip.js : the stub's exports (the PIP builder replaces this with the state-machine self-check).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const h = {};
  register({ isTest: true, handle: (ch, fn) => { h[ch] = fn; } });
  assert.ok(typeof h['pip:toggle'] === 'function' && module.exports._fake(), 'tests never open a real PiP window');
  assert.deepEqual(menuItems(1, {}, null), []);
  console.log('pip self-check ok (stub)');
}
