// Only marked, private Epoch import directories are recovered; source paths never enter this registry.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage(), active = new Set();
const uid = process.getuid?.() ?? 0, prefix = `epoch-import-owned-v1-${uid}-`, marker = 'Epoch import copies v1\n';
let tempRoot = os.tmpdir(), stopping = false;
const cancelled = () => Object.assign(new Error('Import cancelled'), { code: 'cancelled' });
function check() { if (stopping || context.getStore()?.controller.signal.aborted) throw cancelled(); }
function startup(options = {}) {
  if (active.size) throw new Error('Imports are active');
  tempRoot = options.tempRoot || os.tmpdir(); stopping = false;
  fs.mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(tempRoot)) {
    const match = new RegExp(`^(?:epoch|dot)-import-owned-v1-${uid}-([1-9][0-9]*)-[a-f0-9]{32}$`).exec(name);
    if (!match) continue;
    const dir = path.join(tempRoot, name);
    try {
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== uid || process.platform !== 'win32' && (st.mode & 0o777) !== 0o700) continue; // §283: Windows has no POSIX modes
      const file = path.join(dir, '.owner'), owner = fs.lstatSync(file);
      if (!owner.isFile() || owner.isSymbolicLink() || owner.uid !== uid || owner.size !== Buffer.byteLength(marker) || fs.readFileSync(file, 'utf8') !== marker) continue;
      try { process.kill(Number(match[1]), 0); continue; } catch (e) { if (e.code !== 'ESRCH') continue; }
      fs.rmSync(dir, { recursive: true, force: true }); // rm never follows nested symlinks
    } catch (e) { if (e.code !== 'ENOENT') throw new Error('Import copy cleanup failed'); }
  }
}
function run(fn) {
  if (context.getStore()) return Promise.resolve().then(async () => { check(); const result = await fn(context.getStore()); check(); return result; });
  if (stopping) return Promise.reject(cancelled());
  const job = { controller: new AbortController(), dirs: new Set() };
  active.add(job);
  job.done = context.run(job, async () => {
    try { check(); const result = await fn(job); check(); return result; }
    finally { cleanup(job); }
  });
  return job.done;
}
function create() {
  check();
  const job = context.getStore();
  if (!job) throw new Error('Import copy requires an active import');
  const dir = path.join(tempRoot, prefix + process.pid + '-' + crypto.randomBytes(16).toString('hex'));
  fs.mkdirSync(dir, { mode: 0o700 }); job.dirs.add(dir);
  fs.writeFileSync(path.join(dir, '.owner'), marker, { mode: 0o600, flag: 'wx' });
  return dir;
}
async function wait(promise) {
  check();
  const signal = context.getStore()?.controller.signal;
  if (!signal) return promise;
  let abort;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { abort = () => reject(cancelled()); signal.addEventListener('abort', abort, { once: true }); })]);
  } finally { signal.removeEventListener('abort', abort); }
}
function cleanup(job) {
  try { for (const dir of job.dirs) fs.rmSync(dir, { recursive: true, force: true }); }
  catch { throw new Error('Import copy cleanup failed'); }
  active.delete(job);
}
async function shutdown() {
  stopping = true;
  const jobs = [...active];
  for (const job of jobs) job.controller.abort();
  await Promise.allSettled(jobs.map(job => job.done));
  for (const job of jobs) cleanup(job);
}
module.exports = { startup, shutdown, run, create, wait, check, signal: () => context.getStore()?.controller.signal };
