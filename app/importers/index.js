// Import orchestrator: the IPC the import page and drag-drop use, routing to importers/chromium.js (direct) and
// importers/files.js (CSV/HTML), then writing into the vault (logins), bookmarks and history (never cookies/sessions).
// Main process; Electron is required inside functions. OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node importers/index.js
'use strict';

// Injectable for tests: a fixture profile base + a fake Keychain secret provider, so no real profile or `security` CLI
// is ever touched. In real use these come from the owner picking a browser and macOS prompting for the Safe Storage secret.
let overrides = { appSupport: null, profilePaths: {}, secretProvider: null };
function _setOverrides(o) { overrides = { appSupport: null, profilePaths: {}, secretProvider: null, ...o }; }

/**
 * TODO(IMPORT): register (from the import page 'import', and 'shell' for a drop):
 *   import:detect {} -> which Chromium browsers are present (names only, from default locations; never their contents)
 *   import:preview {browserId} / {csvText} / {htmlText} -> counts + samples (chromium.preview / files parsers)
 *   import:apply {browserId|files, want:{logins,bookmarks,history}, items?} -> writes ticked items, returns a summary
 *   import:files {paths} (drop) -> classify .csv (passwords) / .html (bookmarks), preview, then apply on confirm
 * Uses overrides.secretProvider in tests. Never reads a real profile or runs `security` in a test.
 */
function register(ctx) {
  register.ctx = ctx;
  ctx.handle('import:detect', () => ({ ok: true, browsers: [] }), ['shell', 'import']);
  ctx.handle('import:preview', () => ({ ok: false, error: 'internal', message: 'import not built yet' }), ['shell', 'import']);
  ctx.handle('import:apply', () => ({ ok: false, error: 'internal', message: 'import not built yet' }), ['shell', 'import']);
  ctx.handle('import:files', () => ({ ok: false, error: 'internal', message: 'import not built yet' }), ['shell', 'import']);
}

module.exports = { register, _setOverrides };

// node importers/index.js : wiring only (the parsers have their own checks).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const h = {};
  register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; }, userData: '/tmp' });
  for (const ch of ['import:detect', 'import:preview', 'import:apply', 'import:files']) assert.ok(h[ch], ch);
  assert.deepEqual(h['import:detect'].from, ['shell', 'import']);
  _setOverrides({ secretProvider: () => 'fake' }); // never the real `security` CLI
  console.log('importers-index stub self-check ok');
}
