// §207: crash-loop safe mode, and the "it started" mark an update waits for (§208). Each launch is marked as starting
// before any window opens and as started once a window's bar has loaded and stayed up for 10 seconds. Two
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
/** Watch each bar until any one of them stays loaded for ten consecutive seconds. */
function watch(bar, alive, version, clock = { setTimeout, clearTimeout }) {
  if (!root || done) return;
  const launch = state;
  let timer;
  const cancel = () => { if (timer) clock.clearTimeout(timer); timer = null; };
  bar.on('did-finish-load', () => {
    cancel();
    if (done || launch !== state) return;
    timer = clock.setTimeout(() => {
      timer = null;
      if (launch === state && alive() && !bar.isDestroyed() && !bar.isCrashed()) started(version);
    }, 10000);
    timer.unref?.();
  });
  bar.on('did-start-loading', cancel);
  bar.on('render-process-gone', cancel);
  bar.once('destroyed', cancel);
}
// Failure to write a marker later in the run must not crash the browser.
// The initial start() write still reports faults before startup continues.
function mark(name, data) {
  try { return writePrivate(path.join(root, name), data) !== false; }
  catch { return false; }
}
/** A healthy bar can release an update waiting for this launch. */
function started(version) {
  if (!root || done) return;
  const ok = mark(FILE, JSON.stringify({ v: 1, starting: false, failed: 0, version: String(version || ''), at: Date.now() }));
  const launched = mark(STARTED, String(version || ''));
  done = ok && launched;
}
/** A quit before the mark: the owner quit, Epoch did not fail. The count stays. */
function quitting() {
  if (!root || done) return; done = true;
  mark(FILE, JSON.stringify({ v: 1, starting: false, failed: state.failed, at: Date.now() }));
}
const safe = () => state.safe;
module.exports = { start, watch, started, quitting, safe, FILE, STARTED, SAFE_AFTER };

if (require.main === module) {
  const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-launch-'));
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
    const first = new (require('node:events').EventEmitter)(), second = new (require('node:events').EventEmitter)();
    const timers = new Set(), clock = {
      setTimeout(run, wait) { assert.equal(wait, 10000); timers.add(run); return run; },
      clearTimeout(run) { timers.delete(run); }
    };
    const healthy = path.join(dir,STARTED);
    fs.unlinkSync(healthy); start(dir,'1.2.0');
    let firstAlive = true;
    for (const bar of [first,second]) {
      bar.isCrashed = bar.isDestroyed = () => false;
      watch(bar, () => bar!==first || firstAlive, '1.2.0', clock);
      bar.emit('did-finish-load');
    }
    firstAlive = false;
    second.emit('render-process-gone');
    assert.equal(timers.size,1,'the crashed bar cancels its own clock');
    for (const run of timers) run(); timers.clear();
    assert(!fs.existsSync(healthy),'a closed window cannot mark a launch healthy');
    second.emit('did-finish-load'); second.emit('did-start-loading');
    assert.equal(timers.size,0,'a reload restarts the full wait');
    second.emit('did-finish-load');
    for (const run of timers) run(); timers.clear();
    assert.equal(fs.readFileSync(healthy,'utf8'),'1.2.0','another healthy window survives the first one closing');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,FILE))).starting,false);
    second.emit('did-finish-load'); assert.equal(timers.size,0,'only mark a launch once');
    console.log('launch-guard self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
