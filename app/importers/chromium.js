// Direct import from Chromium browsers (Comet, Chrome, Brave, Edge, Arc, Vivaldi, …): read a COPY of the profile's
// Login Data / Bookmarks / History, preview counts, import only what the owner ticks, never modify the source browser.
// Passwords need the browser's "<Name> Safe Storage" Keychain secret (macOS asks the owner to approve).
// Main process; node:sqlite + node:crypto are required inside functions. OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
//
// HARD RULE: never open the owner's REAL profiles or call the real `security` Keychain CLI in any test. Tests pass an
// override `profilePath` to a FIXTURE profile and an injected `secretProvider`. Self-check: node importers/chromium.js
'use strict';

const path = require('node:path');

// Default profile locations, macOS. Used ONLY when the owner explicitly starts an import and picks a browser; every
// test MUST pass an override path to a fixture instead. (These paths are never auto-scanned.)
const MAC_PROFILES = Object.freeze({
  chrome: 'Google/Chrome/Default',
  brave: 'BraveSoftware/Brave-Browser/Default',
  edge: 'Microsoft Edge/Default',
  vivaldi: 'Vivaldi/Default',
  arc: 'Arc/User Data/Default',
  comet: 'Comet/Default',
  perplexity: 'Perplexity/Default'
});
const SAFE_STORAGE_ACCOUNT = name => `${name} Safe Storage`; // Keychain account holding the AES secret

/**
 * Resolve the profile directory to read from. `override` (a fixture) always wins; otherwise the macOS default for the
 * browser id under Application Support. The caller copies Login Data / Bookmarks / History out of here into a temp dir
 * BEFORE reading (the DBs may be locked, and we never touch the originals).
 */
function profileDir(browserId, { appSupport, override } = {}) {
  if (override) return override;
  const rel = MAC_PROFILES[browserId];
  if (!rel || !appSupport) return null;
  return path.join(appSupport, rel);
}

/** TODO(IMPORT): copy the three DB files to a temp dir, then preview counts without importing. secretProvider(account)
 *  -> base64 secret (injected in tests; macOS Keychain in real use, which prompts the owner). Returns { logins, bookmarks, history } counts + samples. */
async function preview(/* { browserId, profilePath, secretProvider } */) { throw Object.assign(new Error('chromium import not built'), { code: 'internal' }); }
/** TODO(IMPORT): decrypt + return the ticked logins/bookmarks/history as plain records (vault.save, bookmarks.add, history.add). Never cookies/sessions. */
async function read(/* { browserId, profilePath, secretProvider, want } */) { throw Object.assign(new Error('chromium import not built'), { code: 'internal' }); }

module.exports = { MAC_PROFILES, SAFE_STORAGE_ACCOUNT, profileDir, preview, read };

// node importers/chromium.js : the pure path + account helpers (no profile is ever opened here).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(profileDir('brave', { appSupport: '/AS' }), '/AS/BraveSoftware/Brave-Browser/Default');
  assert.equal(profileDir('x', { appSupport: '/AS' }), null);
  assert.equal(profileDir('chrome', { override: '/tmp/fixture' }), '/tmp/fixture'); // fixture always wins
  assert.equal(SAFE_STORAGE_ACCOUNT('Brave'), 'Brave Safe Storage');
  console.log('chromium-import stub self-check ok');
}
