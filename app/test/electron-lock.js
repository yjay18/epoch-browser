// Shared dev-test lock for the parallel runner and shell entry point (ARCHITECTURE.md 113).
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const LOCK = process.env.EPOCH_LOCK || '/tmp/dot-electron.lock';
const QUEUE = process.env.EPOCH_LOCK_QUEUE || '/tmp/dot-electron.queue';
const pause = ms => new Promise(r => setTimeout(r, ms));
const log = s => process.stderr.write(`[lock] ${s}\n`);
const children = new Set();
let held = false, owner, ticket, guard;

function start(pid) {
  try { return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C' } }).trim() || null; }
  catch { return null; }
}
function alive(o) {
  if (!(o?.pid > 0)) return false;
  try { process.kill(o.pid, 0); } catch (e) { if (e.code === 'ESRCH') return false; return true; }
  const now = start(o.pid);
  return !o.start || !now || o.start === now; // Unknown identity/EPERM cannot prove death (also accepts legacy PID owners).
}
function read(file) {
  try { const raw = fs.readFileSync(file, 'utf8'); try { return JSON.parse(raw); } catch { return { pid: Number(raw.trim().split(/\s+/)[0]) }; } }
  catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
}
function publish(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value) + '\n');
  fs.renameSync(tmp, file);
}
// EPERM keeps the durable lease alive; reclamation still waits for the group to disappear.
function killGroup(p) {
  try { process.kill(-(p.pgid || p.pid), 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH' && e.code !== 'EPERM') throw e; }
}
function groupAlive(g) {
  try { process.kill(-g.pgid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
async function stopGroups(o) {
  const groups = (o?.groups || []).filter(g => { const now = start(g.pgid); return !now || !g.start || now === g.start; });
  for (const g of groups) killGroup(g);
  const end = Date.now() + 10000;
  while (groups.some(groupAlive)) {
    if (Date.now() >= end) throw new Error('Electron process group did not stop; keeping lock');
    await pause(20);
  }
}
// flock is held by this tiny pipe-lifetime helper, including mkdir/publication and exit cleanup. Never unlink the guard file.
function advisory() {
  return new Promise((resolve, reject) => {
    const p = spawn('perl', ['-e', 'use Fcntl qw(O_RDONLY O_CREAT); sysopen my $f, $ARGV[0], O_RDONLY|O_CREAT, 0666 or die $!; flock($f, 2|4) or exit 75; $|=1; print "ready\\n"; <STDIN>;', `${LOCK}.guard`], { stdio: ['pipe', 'pipe', 'inherit'] });
    p.on('error', reject);
    p.stdout.once('data', () => { p.stdout.destroy(); p.unref(); p.stdin.unref(); resolve(p); });
    p.on('exit', code => { if (code === 75) resolve(null); else if (code) reject(new Error(`lock guard exited ${code}`)); });
  });
}
async function reclaim() {
  let observed, stat;
  try {
    observed = read(path.join(LOCK, 'owner')); stat = fs.statSync(LOCK);
    if (observed?.pid > 0 ? alive(observed) : Date.now() - stat.mtimeMs < 30 * 60000) return;
  } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  await stopGroups(observed);
  const stale = `${LOCK}.stale-${process.pid}-${Date.now()}`;
  fs.renameSync(LOCK, stale);
  try {
    const moved = read(path.join(stale, 'owner'));
    if (JSON.stringify(moved) !== JSON.stringify(observed) || (moved?.pid > 0 && alive(moved))) {
      fs.renameSync(stale, LOCK); return;
    }
    fs.rmSync(stale, { recursive: true });
  } catch (e) { fs.renameSync(stale, LOCK); throw e; }
  log(`reclaimed stale lock ${LOCK}`);
}
function release() {
  for (const c of children) try { killGroup(c); } catch {}
  if (ticket) try { fs.rmSync(ticket, { force: true }); } catch {}
  if (held) try {
    // Keep leases for the next waiter if killed groups have not exited yet.
    if (!owner.groups.some(groupAlive)) { fs.unlinkSync(path.join(LOCK, 'owner')); fs.rmdirSync(LOCK); }
  } catch {}
  guard?.stdin.end();
}
async function lock() {
  const identity = start(process.pid);
  if (!identity) throw new Error('Cannot read process start time with ps');
  owner = { pid: process.pid, start: identity, groups: [] };
  fs.mkdirSync(QUEUE, { recursive: true });
  ticket = path.join(QUEUE, `${Date.now()}-${process.pid}`);
  publish(ticket, owner);
  process.on('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { log(`${sig}: stopping`); process.exit(130); });
  let said = false;
  for (;;) {
    for (const t of fs.readdirSync(QUEUE).filter(t => /^\d+-\d+$/.test(t))) {
      const file = path.join(QUEUE, t), o = read(file);
      if (!alive(o?.pid > 0 ? o : { pid: Number(t.split('-')[1]) })) fs.rmSync(file, { force: true });
    }
    if (fs.readdirSync(QUEUE).filter(t => /^\d+-\d+$/.test(t)).sort()[0] === path.basename(ticket)) {
      guard = await advisory();
      if (guard) {
        await reclaim();
        try {
          fs.mkdirSync(LOCK); held = true;
          publish(path.join(LOCK, 'owner'), owner);
          fs.rmSync(ticket, { force: true });
          break;
        } catch (e) { if (e.code !== 'EEXIST') throw e; }
        guard.stdin.end(); guard = null;
      }
    }
    if (!said) { log(`waiting for ${LOCK}`); said = true; }
    await pause(2000);
  }
  process.on('uncaughtException', e => { log(e.stack || e); process.exit(3); });
}
// The gate cannot launch the command until its group lease is durable. A crash before publication leaves only an idle gate.
function spawnLocked(command, options = {}) {
  if (!held) throw new Error('Electron lock required');
  const p = spawn(process.execPath, [__filename, '--gate', ...command], { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  children.add(p);
  if (p.pid) {
    const g = { pgid: p.pid, start: start(p.pid) };
    owner.groups.push(g);
    publish(path.join(LOCK, 'owner'), owner);
    p.send('go');
    p.on('exit', () => { if (groupAlive(g)) killGroup(p); });
    p.on('close', () => {
      children.delete(p);
      if (!groupAlive(g)) { owner.groups = owner.groups.filter(x => x !== g); publish(path.join(LOCK, 'owner'), owner); }
    });
  } else p.on('close', () => children.delete(p));
  return p;
}
module.exports = { lock, spawnLocked, killGroup, start, alive, reclaim };
if (require.main === module) {
  if (process.argv[2] === '--gate') {
    let launched = false;
    process.on('disconnect', () => { if (!launched) process.exit(0); });
    process.once('message', () => {
      launched = true;
      const p = spawn(process.argv[3], process.argv.slice(4), { stdio: 'inherit' });
      p.on('error', e => { console.error(e); process.exit(1); });
      p.on('exit', (code, signal) => process.exit(code ?? (signal ? 128 : 1)));
    });
  } else (async () => {
    const cap = process.env.EPOCH_LOCK_MAX_MIN;
    if (cap && (!Number.isFinite(Number(cap)) || Number(cap) <= 0)) throw new Error('EPOCH_LOCK_MAX_MIN must be positive minutes');
    await lock();
    const p = spawnLocked(process.argv.slice(2));
    p.stdout.pipe(process.stdout);
    p.stderr.pipe(process.stderr);
    const timer = cap && setTimeout(() => { log(`wall-clock timeout after ${cap} minutes; killing process group`); killGroup(p); process.exitCode = 124; }, Number(cap) * 60000);
    p.on('error', e => { console.error(e); process.exitCode = 1; });
    p.on('close', async code => {
      if (timer) clearTimeout(timer);
      await stopGroups(owner);
      process.exitCode ||= code;
    });
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
