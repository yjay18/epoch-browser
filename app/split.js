// Split view: two tabs side by side in one window; the bar acts on the focused side. IPC and the tab context menu.
// OWNER: SPLIT builder (pass D1). Contract: ARCHITECTURE.md 25.5. The pane geometry, focus and the splitter view live in
// tabs.js (its split parts); session.js keeps splits across relaunches. Electron is required inside functions only.
// STUB (architect, pass D1): final names and shapes; the SPLIT builder replaces the bodies and the self-check.
'use strict';

const NOT_BUILT = { ok: false, error: 'internal', message: 'split view is coming in pass D1' };

/** IPC (shell; split:ratio and split:drag come from the splitter view, which main counts as a shell sender). */
function register(ctx) {
  for (const ch of ['split:new', 'split:close', 'split:swap', 'split:ratio', 'split:drag', 'tabs:menu']) ctx.handle(ch, () => NOT_BUILT);
}

module.exports = { register };

// node split.js : the stub's channels (the SPLIT builder replaces this with handler checks against a fake manager).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const h = {};
  register({ handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepEqual(Object.keys(h).sort(), ['split:close', 'split:drag', 'split:new', 'split:ratio', 'split:swap', 'tabs:menu']);
  console.log('split self-check ok (stub)');
}
