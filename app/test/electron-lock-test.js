// Disposable Node/shell lock fixtures; called by run-parallel.js --selftest. No Electron or real profiles.
const a = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

module.exports = async function () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-lock-test-')), running = new Set(), groups = new Set();
  const runner = path.join(__dirname, 'run-parallel.js');
  const helper = require('./electron-lock');
  // ps may be blocked in sandboxed environments; exercise the real probe wherever it is available.
  let realPs;
  try { realPs = require('node:child_process').execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8' }).trim(); a.ok(realPs); }
  catch (e) { if (e.code !== 'EPERM') throw e; }
  const preload = path.join(root, 'preload.js'), bashEnv = path.join(root, 'bash-env');
  fs.writeFileSync(bashEnv, 'kill() { if [ "$1" = "-0" ] && [ "$2" = "$DENIED_OWNER" ]; then return 1; fi; builtin kill "$@"; }\n');
  fs.writeFileSync(preload, `const fs = require('node:fs'), cp = require('node:child_process');
    if (${!realPs}) {
      const exec = cp.execFileSync;
      cp.execFileSync = (file, args, opts) => file === '/bin/ps' ? 'fixture-start-' + args[3] : exec(file, args, opts);
    }
    if (process.env.DENIED_OWNER) {
      const kill = process.kill;
      process.kill = (pid, sig) => {
        if (pid === Number(process.env.DENIED_OWNER) && sig === 0) throw Object.assign(new Error('denied'), {code:'EPERM'});
        return kill(pid, sig);
      };
    }
    if (process.env.SWAP_OWNER) {
      const read = fs.readFileSync; let swapped = false;
      fs.readFileSync = (file, ...args) => {
        const value = read(file, ...args);
        if (!swapped && file === process.env.EPOCH_LOCK + '/owner') {
          swapped = true; fs.writeFileSync(file, process.env.SWAP_OWNER + ' 0');
        }
        return value;
      };
    }
    if (process.env.PAUSE_RECLAIM) {
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (from === process.env.EPOCH_LOCK && to.includes('.stale-')) {
          fs.writeFileSync(process.env.PAUSE_RECLAIM, 'ready');
          while (!fs.existsSync(process.env.PAUSE_RECLAIM + '.go')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        }
        return rename(from, to);
      };
    }
    if (process.env.CRASH_RECLAIM) {
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        const result = rename(from, to);
        if (from === process.env.EPOCH_LOCK && to.includes('.stale-')) process.kill(process.pid, 'SIGKILL');
        return result;
      };
    }
    if (process.env.OLDER_TICKET) { const now = Date.now; Date.now = () => now() - 60000; }
  `);
  const identity = pid => realPs ? helper.start(pid) : 'fixture-start-' + pid;
  const vm = require('node:vm'), source = fs.readFileSync(path.join(__dirname, 'electron-lock.js'), 'utf8');
  const fakeProcess = Object.create(process);
  fakeProcess.env = { ...process.env, EPOCH_LOCK: path.join(root, 'race-lock') };
  const cp = require('node:child_process');
  const fakeFs = Object.create(fs);
  const unitRequire = name => name === 'node:fs' ? fakeFs : name === 'node:child_process'
    ? { ...cp, execFileSync: () => 'current incarnation' } : require(name);
  const sandbox = { require: unitRequire, module: { exports: {} }, __filename: path.join(__dirname, 'electron-lock.js'), process: fakeProcess, setTimeout };
  vm.runInNewContext(source, sandbox);
  const unit = sandbox.module.exports;
  fakeProcess.kill = () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); };
  a.equal(unit.alive({ pid: process.pid, start: 'wrong' }), true, 'EPERM preserves owners and tickets');
  fakeProcess.kill = () => { throw Object.assign(new Error('missing'), { code: 'ESRCH' }); };
  a.equal(unit.alive({ pid: process.pid }), false, 'only ESRCH proves PID death');
  fakeProcess.kill = process.kill.bind(process);
  a.equal(unit.alive({ pid: process.pid, start: 'old incarnation' }), false, 'PID reuse is not a live owner');
  if (!realPs) console.log('lock fixtures: ps sandboxed; subprocess identities stubbed');

  const pause = ms => new Promise(r => setTimeout(r, ms));
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  async function until(test, label) {
    const end = Date.now() + 10000;
    while (!test()) { a.ok(Date.now() < end, label); await pause(20); }
  }
  function launch(command, env) {
    const p = spawn(command[0], command.slice(1), { env: { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--require=' + preload].filter(Boolean).join(' '), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(p);
    p.out = ''; p.err = '';
    p.stdout.on('data', d => { p.out += d; }); p.stderr.on('data', d => { p.err += d; });
    p.exited = new Promise(resolve => p.on('exit', resolve));
    p.done = new Promise((resolve, reject) => {
      const guard = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`fixture hung: ${p.err}`)); }, 30000);
      p.on('error', reject);
      p.on('close', (code, signal) => { clearTimeout(guard); running.delete(p); resolve({ code, signal }); });
    });
    return p;
  }
  const dead = launch([process.execPath, '-e', ''], {});
  await dead.done;
  a.ok(!alive(dead.pid), 'dead owner fixture exited');
  const fixtures = `const fs = require('node:fs');
    fs.appendFileSync(process.env.RESULT, process.env.LABEL + '\\n');
    if (process.env.HOLD) setInterval(() => {}, 1000);`;
  const nodeLock = `const {lock} = require(${JSON.stringify(runner)});
    lock().then(() => { ${fixtures} }).catch(e => { console.error(e); process.exit(1); });`;
  try {
    const shell = ['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e'];
    const outputEnv = { EPOCH_LOCK: path.join(root, 'output-lock'), EPOCH_LOCK_QUEUE: path.join(root, 'output-queue'), EPOCH_LOCK_MAX_MIN: '' };
    const output = launch([...shell, `process.stdout.write('o'.repeat(4 * 1024 * 1024));
      process.stderr.write('e'.repeat(4 * 1024 * 1024)); process.exitCode = 7;`], outputEnv);
    await until(() => !running.has(output), 'shell: large output finishes without a cap');
    a.equal((await output.done).code, 7, 'shell: command exit status preserved');
    a.equal(output.out, 'o'.repeat(4 * 1024 * 1024), 'shell: stdout forwarded completely');
    a.equal(output.err, 'e'.repeat(4 * 1024 * 1024), 'shell: stderr forwarded completely');

    const descendantEnv = { ...outputEnv, RESULT: path.join(root, 'inherited-pipes') };
    const descendant = launch([...shell, `const {spawn} = require('node:child_process');
      const c = spawn(process.execPath, ['-e', ${JSON.stringify(`require('node:fs').writeFileSync(process.env.RESULT, String(process.pid));
        process.send('ready'); setInterval(() => {}, 1000);`)}], {stdio: ['ignore', 'inherit', 'inherit', 'ipc']});
      c.on('message', () => process.exit(0));`], descendantEnv);
    await until(() => fs.existsSync(descendantEnv.RESULT), 'shell: descendant inherited output pipes');
    const descendantPid = Number(fs.readFileSync(descendantEnv.RESULT, 'utf8'));
    await until(() => !running.has(descendant), 'shell: gate exit cleans descendants before pipe close');
    a.equal((await descendant.done).code, 0, 'shell: successful parent keeps its exit status');
    await until(() => !alive(descendantPid), 'shell: inherited-pipe descendant stopped');
    a.ok(!fs.existsSync(outputEnv.EPOCH_LOCK), 'shell: descendant cleanup releases lock');

    // Even if ownership changes just before rename, re-verification must restore the live directory.
    fs.mkdirSync(fakeProcess.env.EPOCH_LOCK);
    fs.writeFileSync(path.join(fakeProcess.env.EPOCH_LOCK, 'owner'), JSON.stringify({ pid: dead.pid }));
    fakeFs.renameSync = (from, to) => {
      if (from === fakeProcess.env.EPOCH_LOCK) fs.writeFileSync(path.join(from, 'owner'), JSON.stringify({ pid: process.pid, start: 'current incarnation' }));
      return fs.renameSync(from, to);
    };
    await unit.reclaim();
    a.equal(JSON.parse(fs.readFileSync(path.join(fakeProcess.env.EPOCH_LOCK, 'owner'))).pid, process.pid, 'renamed live owner put back');
    fakeFs.renameSync = fs.renameSync;
    await require('./electron-watchdog-test')();
    for (const kind of ['node', 'shell']) {
      const dir = path.join(root, kind); fs.mkdirSync(dir);
      const env = { EPOCH_LOCK: path.join(dir, 'lock'), EPOCH_LOCK_QUEUE: path.join(dir, 'queue'),
        EPOCH_LOCK_MAX_MIN: '', RESULT: path.join(dir, 'result'), LABEL: kind, HOLD: '' };
      fs.writeFileSync(env.EPOCH_LOCK + '.guard', '', { mode: 0o444 }); // Another user's readable guard must be usable.
      const command = kind === 'node' ? [process.execPath, '-e', nodeLock]
        : ['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e', fixtures];
      const run = extra => launch(command, { ...env, ...extra });
      const seed = owner => {
        fs.mkdirSync(env.EPOCH_LOCK);
        if (owner) fs.writeFileSync(path.join(env.EPOCH_LOCK, 'owner'), JSON.stringify({ pid: owner, start: identity(owner), groups: [] }));
      };
      const queued = count => fs.existsSync(env.EPOCH_LOCK_QUEUE) && fs.readdirSync(env.EPOCH_LOCK_QUEUE).length === count;
      const released = () => a.ok(!fs.existsSync(env.EPOCH_LOCK), `${kind}: released lock`);

      seed(dead.pid);
      a.equal((await run().done).code, 0, `${kind}: dead owner reclaimed`); released();

      seed(process.pid);
      const live = run();
      await until(() => queued(1), `${kind}: live-owner waiter queued`);
      await pause(2200);
      a.ok(running.has(live), `${kind}: live owner blocks acquisition`);
      a.equal(JSON.parse(fs.readFileSync(path.join(env.EPOCH_LOCK, 'owner'), 'utf8')).pid, process.pid);
      live.kill('SIGTERM'); await live.done;
      a.ok(fs.existsSync(env.EPOCH_LOCK), `${kind}: waiting process does not release another owner`);
      fs.rmSync(env.EPOCH_LOCK, { recursive: true });

      for (const mode of ['SWAP_OWNER', 'DENIED_OWNER']) {
        seed(mode === 'SWAP_OWNER' ? dead.pid : process.pid);
        // Legacy text owner keeps these regressions applicable to the original implementations.
        fs.writeFileSync(path.join(env.EPOCH_LOCK, 'owner'), `${mode === 'SWAP_OWNER' ? dead.pid : process.pid} 0\n`);
        fs.writeFileSync(env.RESULT, '');
        const waiter = run({ [mode]: String(process.pid), BASH_ENV: bashEnv });
        await until(() => queued(1), `${kind}: ${mode} waiter queued`);
        await pause(2200);
        a.equal(fs.readFileSync(env.RESULT, 'utf8'), '', `${kind}: ${mode} cannot steal a live owner`);
        waiter.kill('SIGTERM'); await waiter.done;
        a.ok(fs.existsSync(env.EPOCH_LOCK), `${kind}: ${mode} preserves owner`);
        fs.rmSync(env.EPOCH_LOCK, { recursive: true });
      }

      seed();
      const fresh = run();
      await until(() => queued(1), `${kind}: ownerless waiter queued`);
      fs.utimesSync(env.EPOCH_LOCK, new Date(Date.now() - 20000), new Date(Date.now() - 20000));
      await pause(2200);
      a.ok(running.has(fresh), `${kind}: fresh ownerless lock gets grace`);
      fs.utimesSync(env.EPOCH_LOCK, new Date(0), new Date(0));
      a.equal((await fresh.done).code, 0, `${kind}: old ownerless lock reclaimed`); released();

      // Two contenders behind a stale lock: only the first may reclaim/take it.
      seed(process.pid); fs.writeFileSync(env.RESULT, '');
      const first = run({ LABEL: 'first', HOLD: '1' });
      await until(() => queued(1), `${kind}: first queued`);
      await pause(30);
      const second = run({ LABEL: 'second' });
      await until(() => queued(2), `${kind}: second queued`);
      fs.writeFileSync(path.join(env.EPOCH_LOCK, 'owner'), `${dead.pid} 0\n`);
      await until(() => fs.readFileSync(env.RESULT, 'utf8') === 'first\n', `${kind}: first acquired stale lock`);
      const o = JSON.parse(fs.readFileSync(path.join(env.EPOCH_LOCK, 'owner'), 'utf8'));
      a.equal(o.pid, first.pid); a.equal(o.start, identity(first.pid), `${kind}: OS owner start time recorded`);
      await pause(2200);
      a.equal(fs.readFileSync(env.RESULT, 'utf8'), 'first\n', `${kind}: second respects live owner`);
      first.kill('SIGTERM'); await first.done;
      a.equal((await second.done).code, 0);
      a.equal(fs.readFileSync(env.RESULT, 'utf8'), 'first\nsecond\n', `${kind}: FIFO`); released();

      seed(process.pid);
      fs.writeFileSync(path.join(env.EPOCH_LOCK, 'owner'), JSON.stringify({ pid: process.pid, start: 'previous incarnation', groups: [] }));
      a.equal((await run().done).code, 0, `${kind}: reused PID reclaimed`); released();

      // A stops after checking the dead owner. B publishes an older ticket while A is paused.
      seed(dead.pid); fs.writeFileSync(env.RESULT, '');
      const barrier = path.join(dir, 'barrier');
      const slow = run({ LABEL: 'slow', HOLD: '1', PAUSE_RECLAIM: barrier });
      await until(() => fs.existsSync(barrier), `${kind}: reclaimer paused`);
      const older = run({ LABEL: 'older', OLDER_TICKET: '1' });
      await until(() => queued(2), `${kind}: delayed older ticket published`);
      await pause(2200);
      a.equal(fs.readFileSync(env.RESULT, 'utf8'), '', `${kind}: competing reclaimer cannot pass guard`);
      fs.writeFileSync(barrier + '.go', '');
      await until(() => fs.readFileSync(env.RESULT, 'utf8') === 'slow\n', `${kind}: paused holder acquired`);
      await pause(2200);
      a.equal(fs.readFileSync(env.RESULT, 'utf8'), 'slow\n', `${kind}: older ticket cannot steal live holder`);
      slow.kill('SIGTERM'); await slow.done;
      a.equal((await older.done).code, 0); released();

    }

    const env = { EPOCH_LOCK: path.join(root, 'timeout-lock'), EPOCH_LOCK_QUEUE: path.join(root, 'timeout-queue'),
      EPOCH_E2E_IDLE_MIN: '0.05', EPOCH_LOCK_MAX_MIN: '0.05', RESULT: path.join(root, 'descendant') };
    // A silent, SIGTERM-resistant process and descendant ensure the whole group is killed.
    const hang = `const {spawn} = require('node:child_process');
      const c = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)']);
      require('node:fs').writeFileSync(process.env.RESULT, JSON.stringify([process.pid, c.pid]));
      process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);`;
    const worker = `const a = require('node:assert/strict');
      const {lock,runChunk} = require(${JSON.stringify(runner)});
      (async () => { await lock();
        for (const stream of ['stdout', 'stderr']) {
          const heartbeat = 'const fs = require("node:fs");' +
            'const beat = setInterval(() => process.' + stream + '.write("alive"), 100);' +
            'setTimeout(() => { clearInterval(beat); fs.writeFileSync(process.env.EPOCH_E2E_TIMINGS, JSON.stringify({checks:[]})); }, 6000);';
          const r = await runChunk({id:2,names:['heartbeat']}, () => 0, [process.execPath, '-e', heartbeat]);
          a.equal(r.code, 0); a.equal(r.timedOut, false, stream + ' resets idle timer');
        }
        const r = await runChunk({id:1,names:['fixture']}, () => 0, [process.execPath, '-e', ${JSON.stringify(hang)}]);
        a.equal(r.code, 1); a.ok(r.checks.some(c => !c.ok && c.name.includes('idle timeout')));
        a.match(r.stderr, /no output for 0.05 minutes/);
      })().catch(e => { console.error(e); process.exitCode = 1; });`;
    for (const [kind, command] of [
      ['node', [process.execPath, '-e', worker]],
      ['shell', ['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e', hang]]
    ]) {
      const p = launch(command, env), result = await p.done;
      a.equal(result.code, kind === 'node' ? 0 : 124, `${kind}: timeout status (${p.err})`);
      a.match(p.err, /timeout|no output/, `${kind}: clear timeout message`);
      a.ok(!fs.existsSync(env.EPOCH_LOCK), `${kind}: timeout releases lock`);
      const pids = JSON.parse(fs.readFileSync(env.RESULT, 'utf8'));
      await until(() => pids.every(pid => !alive(pid)), `${kind}: timeout kills descendants`);

      // SIGKILL bypasses exit cleanup; the next holder must stop the recorded group before doing work.
      fs.rmSync(env.RESULT, { force: true });
      const crashCode = `const {lock,runChunk} = require(${JSON.stringify(runner)});
        lock().then(() => runChunk({id:3,names:['orphan']}, () => 0, [process.execPath, '-e', ${JSON.stringify(hang)}]));`;
      const crash = launch(kind === 'node' ? [process.execPath, '-e', crashCode]
        : ['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e', hang], { ...env, EPOCH_LOCK_MAX_MIN: '', EPOCH_E2E_IDLE_MIN: '8' });
      await until(() => fs.existsSync(env.RESULT), `${kind}: child started`);
      const orphans = JSON.parse(fs.readFileSync(env.RESULT, 'utf8'));
      const lease = JSON.parse(fs.readFileSync(path.join(env.EPOCH_LOCK, 'owner'), 'utf8'));
      for (const g of lease.groups) groups.add(g.pgid);
      a.ok(lease.groups.length > 0, `${kind}: group recorded before command starts`);
      crash.kill('SIGKILL'); await crash.exited;
      a.ok(orphans.every(alive), `${kind}: SIGKILL leaves the fixture group alive`);
      const reclaimer = launch(['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e', ''],
        { ...env, EPOCH_LOCK_MAX_MIN: '', CRASH_RECLAIM: '1' });
      a.equal((await reclaimer.done).signal, 'SIGKILL', `${kind}: reclaimer crashed after rename`);
      const next = launch(['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e',
        `const a = require('node:assert/strict');
         for (const pid of ${JSON.stringify(orphans)}) {
           try { process.kill(pid, 0); a.fail('orphan survived acquisition'); } catch(e) { a.equal(e.code, 'ESRCH'); }
         }`], { ...env, EPOCH_LOCK_MAX_MIN: '' });
      a.equal((await next.done).code, 0, `${kind}: reclaim kills orphan group before entering (${next.err})`);
      await crash.done;
      await until(() => orphans.every(pid => !alive(pid)), `${kind}: orphans stopped`);

    }
  } finally {
    for (const pgid of groups) try { process.kill(-pgid, 'SIGKILL'); } catch {}
    for (const p of running) p.kill('SIGTERM');
    await Promise.allSettled([...running].map(p => p.done));
    fs.rmSync(root, { recursive: true, force: true });
  }
};
