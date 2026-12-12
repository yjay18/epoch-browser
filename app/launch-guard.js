// §207: crash-loop safe mode, and the "it started" mark an update waits for (§208). Each launch is marked as starting
// before any window opens and as started once the first window's bar has loaded and stayed up for 10 seconds. Two
// launches in a row that never got there make the next one start safely: no tabs reopened (the Restore tabs card offers
// them) and no extensions loaded. A quit during startup is not a failure. App-wide, in <userData>/launch.json.
'use strict';
const path = require('node:path'), { readJson, writePrivate } = require('./store');
const FILE = 'launch.json', STARTED = 'update-launched', SAFE_AFTER = 2;
let root = null, state = { safe: false, failed: 0 }, done = false;

/** At app ready, before any window. -> {safe, failed} */
function start(r, version) {
  root = r; done = false;
  const prev = readJson(path.join(r, FILE), 4096) || {};
  const failed = prev.starting === true ? Math.min(99, (Number(prev.failed) || 0) + 1) : 0;
  state = { safe: failed >= SAFE_AFTER, failed };
  writePrivate(path.join(r, FILE), JSON.stringify({ v: 1, starting: true, failed, version: String(version || ''), at: Date.now() }));
  return { ...state };
}
/** The first window has been up for 10 seconds: this launch worked, and an update waiting on it may stop waiting. */
function started(version) {
  if (!root || done) return; done = true;
  writePrivate(path.join(root, FILE), JSON.stringify({ v: 1, starting: false, failed: 0, version: String(version || ''), at: Date.now() }));
  try { writePrivate(path.join(root, STARTED), String(version || '')); } catch {}
}
/** A quit before the mark: the owner quit, Dot did not fail. The count stays. */
function quitting() {
  if (!root || done) return; done = true;
  writePrivate(path.join(root, FILE), JSON.stringify({ v: 1, starting: false, failed: state.failed, at: Date.now() }));
}
const safe = () => state.safe;
module.exports = { start, started, quitting, safe, FILE, STARTED, SAFE_AFTER };

if (require.main === module) {
  const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-launch-'));
  try {
    assert.deepEqual(start(dir, '1.0.0'), { safe: false, failed: 0 }, 'a first launch');
    assert.deepEqual(start(dir, '1.0.0'), { safe: false, failed: 1 }, 'the last one never started: one failure');
    assert.deepEqual(start(dir, '1.0.0'), { safe: true, failed: 2 }, 'two in a row: safe mode');
    started('1.0.0'); assert.ok(fs.existsSync(path.join(dir, STARTED)), 'the update mark');
    assert.deepEqual(start(dir, '1.0.0'), { safe: false, failed: 0 }, 'a launch that worked clears it');
    quitting(); assert.deepEqual(start(dir, '1.0.0'), { safe: false, failed: 0 }, 'a quit during startup is not a failure');
    const R = require('./recovery'), open = fs.openSync, previous = fs.readFileSync(path.join(dir,FILE),'utf8');
    try {
      fs.openSync = (f,...args) => {
        if (f===path.join(dir,FILE)+'.tmp') throw Object.assign(Error('simulated full volume'),{code:'ENOSPC'});
        return open(f,...args);
      };
      assert.throws(()=>R.prepare(dir,'1.1.0'),e=>R.startupMessage(e).error==='disk-full');
      assert.equal(fs.readFileSync(path.join(dir,FILE),'utf8'),previous);
      assert.equal(R.startupMessage({code:'EROFS'}).error,'data-unwritable');
    } finally { fs.openSync = open; }
    console.log('launch-guard self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
