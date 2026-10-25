// Print, Save as PDF, the built-in PDF viewer flag and the macOS spellchecker in web forms (with its context-menu entries).
// OWNER: PRINT+SPELL builder (pass D1). Contract: ARCHITECTURE.md 25.6 and 25.7. Electron is required inside functions only.
// STUB (architect, pass D1): final names and shapes; the PRINT+SPELL builder replaces the bodies and the self-check.
'use strict';

/** Extra webPreferences for every web tab and pop-up (tabs.js spreads it first; the security ones always win). The
    builder sets { plugins: true } (Chromium's PDF viewer) once it is verified on Electron 45 (25.6). */
const TAB_PREFS = Object.freeze({});
const NOT_BUILT = { ok: false, error: 'internal', message: 'printing is coming in pass D1' };
let printer = null, saveDialog = null, dictionary = null; // test hooks; under ctx.isTest fakes are the defaults

/** ⌘P, /print, the context menu: the system print dialog for one of P's printable tabs. @returns {Promise<object>} Result */
async function print(_P, _tabId) { return NOT_BUILT; }
/** /pdf, the context menu, Page › Save as PDF…: printToPDF into a file the owner picks. @returns {Promise<object>} {ok, file} */
async function savePdf(_P, _tabId) { return NOT_BUILT; }
/** nav-extras: spelling suggestions and Add to dictionary on top, Print… / Save as PDF… at the bottom. */
function menuItems(_tabId, _params, _P) { return { top: [], bottom: [] }; }
function _setPrinter(fn) { printer = typeof fn === 'function' ? fn : null; }
function _setSaveDialog(fn) { saveDialog = typeof fn === 'function' ? fn : null; }
function _setDictionary(fn) { dictionary = typeof fn === 'function' ? fn : null; }

/** IPC (shell): print:print, print:pdf on the sender's window's active (focused) tab; spellcheck on every space session. */
function register(ctx) {
  const active = profile => require('./tabs').of(profile)?.activeId();
  ctx.handle('print:print', (_p, { profile }) => print(profile, active(profile)));
  ctx.handle('print:pdf', (_p, { profile }) => savePdf(profile, active(profile)));
}

module.exports = { TAB_PREFS, print, savePdf, menuItems, register, _setPrinter, _setSaveDialog, _setDictionary,
  _hooks: () => ({ printer, saveDialog, dictionary }) };

// node print.js : the stub's exports (the builder replaces this with the 25.6/25.7 self-check).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const h = {};
  register({ handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepEqual(Object.keys(h).sort(), ['print:pdf', 'print:print']);
  assert.deepEqual(menuItems(1, {}, null), { top: [], bottom: [] });
  assert.ok(Object.isFrozen(TAB_PREFS) && !('preload' in TAB_PREFS));
  console.log('print self-check ok (stub)');
}
