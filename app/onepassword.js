// Optional 1Password bridge: when the `op` CLI is installed and the owner enables it in settings, Dot asks 1Password to
// supply a credential (the owner approves in 1Password). Same never-visible rule as the vault: the password reaches
// MAIN only, for autofill.fill, and never a renderer, model or log. Main process; child_process is required inside
// functions. OWNER: VAULT builder (pass 4). Contract: ARCHITECTURE.md 16. In tests a fake `op` shim is injected; the
// real `op` is never run here. Self-check: node onepassword.js
'use strict';

let opPath = 'op'; // overridable for tests (a fake shim); never the real CLI in a test

/** TODO(VAULT): is the `op` CLI available (and enabled in settings)? */
async function available() { return false; }
/** TODO(VAULT): ask 1Password for a credential by site; the owner approves in 1Password. Returns the item to MAIN only. */
async function fetchItem(/* site */) { return null; }

/** Build the argv for a read, so tests can assert it without running `op`. Pure. */
function readArgs(ref) { return ['read', String(ref)]; }

/** For tests only: point at a fake `op` shim. Never used with the real CLI in a test. */
function _setOpPath(p) { opPath = String(p); }

function register() { /* no IPC; autofill.login consults onepassword when enabled */ }

module.exports = { available, fetchItem, readArgs, register, _setOpPath };

// node onepassword.js : the pure argv builder only (never spawns `op`).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(readArgs('op://vault/item/password'), ['read', 'op://vault/item/password']);
  console.log('onepassword stub self-check ok');
}
