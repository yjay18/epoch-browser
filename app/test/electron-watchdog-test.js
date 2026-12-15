// Advance the runner clock without waiting twenty minutes or launching Electron.
const a = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
module.exports = async function () {
  const source = fs.readFileSync(require.resolve('./run-parallel'), 'utf8');
  for (const [names, override, minutes, killed] of [
    [['shot'], '', 9, false], [['shot'], '', 21, true], [['fixture'], '', 9, true], [['shot'], '1', 2, true]
  ]) {
    let now = 0, stopped = false;
    const timers = new Set(), p = new EventEmitter();
    p.pid = 123; p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    const stop = () => { stopped = true; p.emit('close', 1); };
    const sandbox = { module: { exports: {} }, __dirname, Date: { now: () => now },
      process: { env: { EPOCH_E2E_IDLE_MIN: override }, argv: [], pid: 1, kill: stop, stderr: { write() {} } },
      setInterval: f => { timers.add(f); return f; }, clearInterval: f => timers.delete(f),
      require: name => name === './electron-lock' ? { spawnLocked: () => p, killGroup: stop }
        : name === 'node:child_process' ? { spawn: () => p }
        : name === 'node:fs' ? { readFileSync: () => '{"checks":[]}', rmSync() {} } : require(name)
    };
    vm.runInNewContext(source, sandbox);
    const result = sandbox.module.exports.runChunk({ id: 1, names }, () => 0, ['fixture']);
    now = minutes * 60000;
    for (const tick of [...timers]) tick();
    a.equal(stopped, killed, `${names}: ${minutes} silent minutes, override=${override}`);
    if (!stopped) p.emit('close', 0);
    a.equal((await result).timedOut, killed);
  }
};
