// Disposable Node/shell lock fixtures; called by run-parallel.js --selftest. No Electron or real profiles.
const a = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

module.exports = async function () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-lock-test-')), running = new Set();
  const runner = path.join(__dirname, 'run-parallel.js');
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  async function until(test, label) {
    const end = Date.now() + 10000;
    while (!test()) { a.ok(Date.now() < end, label); await pause(20); }
  }
  function launch(command, env) {
    const p = spawn(command[0], command.slice(1), { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(p);
    p.out = ''; p.err = '';
    p.stdout.on('data', d => { p.out += d; }); p.stderr.on('data', d => { p.err += d; });
    p.done = new Promise((resolve, reject) => {
      const guard = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`fixture hung: ${p.err}`)); }, 15000);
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
    for (const kind of ['node', 'shell']) {
      const dir = path.join(root, kind); fs.mkdirSync(dir);
      const env = { DOT_LOCK: path.join(dir, 'lock'), DOT_LOCK_QUEUE: path.join(dir, 'queue'),
        DOT_LOCK_MAX_MIN: '', RESULT: path.join(dir, 'result'), LABEL: kind, HOLD: '' };
      const command = kind === 'node' ? [process.execPath, '-e', nodeLock]
        : ['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e', fixtures];
      const run = extra => launch(command, { ...env, ...extra });
      const seed = owner => {
        fs.mkdirSync(env.DOT_LOCK);
        if (owner) fs.writeFileSync(path.join(env.DOT_LOCK, 'owner'), `${owner} ${Date.now()}\n`);
      };
      const queued = count => fs.existsSync(env.DOT_LOCK_QUEUE) && fs.readdirSync(env.DOT_LOCK_QUEUE).length === count;
      const released = () => a.ok(!fs.existsSync(env.DOT_LOCK), `${kind}: released lock`);

      seed(dead.pid);
      a.equal((await run().done).code, 0, `${kind}: dead owner reclaimed`); released();

      seed(process.pid);
      const live = run();
      await until(() => queued(1), `${kind}: live-owner waiter queued`);
      await pause(2200);
      a.ok(running.has(live), `${kind}: live owner blocks acquisition`);
      a.equal(fs.readFileSync(path.join(env.DOT_LOCK, 'owner'), 'utf8').split(' ')[0], String(process.pid));
      live.kill('SIGTERM'); await live.done;
      a.ok(fs.existsSync(env.DOT_LOCK), `${kind}: waiting process does not release another owner`);
      fs.rmSync(env.DOT_LOCK, { recursive: true });

      seed();
      const fresh = run();
      await until(() => queued(1), `${kind}: ownerless waiter queued`);
      await pause(2200);
      a.ok(running.has(fresh), `${kind}: fresh ownerless lock gets grace`);
      fs.utimesSync(env.DOT_LOCK, new Date(0), new Date(0));
      a.equal((await fresh.done).code, 0, `${kind}: old ownerless lock reclaimed`); released();

      // Two contenders behind a stale lock: only the first may reclaim/take it.
      seed(process.pid); fs.writeFileSync(env.RESULT, '');
      const first = run({ LABEL: 'first', HOLD: '1' });
      await until(() => queued(1), `${kind}: first queued`);
      await pause(30);
      const second = run({ LABEL: 'second' });
      await until(() => queued(2), `${kind}: second queued`);
      fs.writeFileSync(path.join(env.DOT_LOCK, 'owner'), `${dead.pid} 0\n`);
      await until(() => fs.readFileSync(env.RESULT, 'utf8') === 'first\n', `${kind}: first acquired stale lock`);
      const [pid, started] = fs.readFileSync(path.join(env.DOT_LOCK, 'owner'), 'utf8').trim().split(' ').map(Number);
      a.equal(pid, first.pid); a.ok(started > 0, `${kind}: owner start time recorded`);
      await pause(2200);
      a.equal(fs.readFileSync(env.RESULT, 'utf8'), 'first\n', `${kind}: second respects live owner`);
      first.kill('SIGTERM'); await first.done;
      a.equal((await second.done).code, 0);
      a.equal(fs.readFileSync(env.RESULT, 'utf8'), 'first\nsecond\n', `${kind}: FIFO`); released();
    }

    const env = { DOT_LOCK: path.join(root, 'timeout-lock'), DOT_LOCK_QUEUE: path.join(root, 'timeout-queue'),
      DOT_E2E_IDLE_MIN: '0.01', DOT_LOCK_MAX_MIN: '0.01', RESULT: path.join(root, 'descendant') };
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
            'setTimeout(() => { clearInterval(beat); fs.writeFileSync(process.env.DOT_E2E_TIMINGS, JSON.stringify({checks:[]})); }, 1200);';
          const r = await runChunk({id:2,names:['heartbeat']}, () => 0, [process.execPath, '-e', heartbeat]);
          a.equal(r.code, 0); a.equal(r.timedOut, false, stream + ' resets idle timer');
        }
        const r = await runChunk({id:1,names:['fixture']}, () => 0, [process.execPath, '-e', ${JSON.stringify(hang)}]);
        a.equal(r.code, 1); a.ok(r.checks.some(c => !c.ok && c.name.includes('idle timeout')));
        a.match(r.stderr, /no output for 0.01 minutes/);
      })().catch(e => { console.error(e); process.exitCode = 1; });`;
    for (const [kind, command] of [
      ['node', [process.execPath, '-e', worker]],
      ['shell', ['bash', path.join(__dirname, 'electron-lock.sh'), process.execPath, '-e', hang]]
    ]) {
      const p = launch(command, env), result = await p.done;
      a.equal(result.code, kind === 'node' ? 0 : 124, `${kind}: timeout status (${p.err})`);
      a.match(p.err, /timeout|no output/, `${kind}: clear timeout message`);
      a.ok(!fs.existsSync(env.DOT_LOCK), `${kind}: timeout releases lock`);
      const pids = JSON.parse(fs.readFileSync(env.RESULT, 'utf8'));
      await until(() => pids.every(pid => !alive(pid)), `${kind}: timeout kills descendants`);
    }
  } finally {
    for (const p of running) p.kill('SIGTERM');
    await Promise.allSettled([...running].map(p => p.done));
    fs.rmSync(root, { recursive: true, force: true });
  }
};
