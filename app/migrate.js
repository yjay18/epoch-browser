// The one-time, zero-loss move of the pass-3/pass-4 data at the userData root into the first profile (Profiles/default):
// stage copies, verify them (hash, parse, decrypt), commit with one atomic rename (the committed profile.json is the
// marker), then move the originals into a dated backup folder. Idempotent and crash-safe. Main process, no Electron.
// OWNER: PROFILES-CORE builder (pass 4.5). Contract: ARCHITECTURE.md 17.5.
// STUB (architect): run() changes nothing yet. The constants are final. Self-check: node migrate.js
'use strict';

/** Profile-scoped stores pass 3/4 wrote at the root: copied into Profiles/default, originals moved to the backup. */
const LEGACY_FILES = Object.freeze(['session.json', 'settings.json', 'history.json', 'zoom.json', 'permissions.json',
  'bookmarks.json', 'chats.bin', 'vault.bin', 'mcp-agents.json']);
/** Shared stores: stay at the root, never touched. */
const SHARED_FILES = Object.freeze(['keys.bin', 'key-meta.json', 'models.json', 'usage.json', 'usage-caps.json']);
/** The pass-3/4 spaces: the migrated profile keeps them as space ids, with their partitions (persist:space-<id>). */
const LEGACY_SPACES = Object.freeze(['home', 'work', 'personal', 'studio']);
const BACKUP_PREFIX = 'Backup-4.5-';
const CRASH_POINTS = Object.freeze(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']); // stage, verify, describe, commit, registry, cleanup

/**
 * @param {string} root userData
 * @param {{ safe?: object, now?: number, crashAt?: string, isTest?: boolean }} [opts]
 * @returns {Promise<{ok:true, state:'skipped'|'done'|'fresh'|'migrated', backup?:string, files?:string[], notes?:object}
 *   | {ok:false, error:string, message:string}>}  never rejects
 */
async function run(root, opts = {}) { // eslint-disable-line no-unused-vars
  return { ok: true, state: 'skipped' }; // stub: PROFILES-CORE implements 17.5.2
}

module.exports = { LEGACY_FILES, SHARED_FILES, LEGACY_SPACES, BACKUP_PREFIX, CRASH_POINTS, run };

// node migrate.js : the stub's constants (PROFILES-CORE replaces this with 17.5.5).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(!LEGACY_FILES.some(f => SHARED_FILES.includes(f)), 'a file is either per profile or shared');
  assert.deepEqual([...LEGACY_SPACES], ['home', 'work', 'personal', 'studio']);
  run('/nonexistent').then(r => { assert.deepEqual(r, { ok: true, state: 'skipped' }); console.log('migrate self-check ok (stub)'); });
}
