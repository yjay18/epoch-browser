#!/usr/bin/env node
// Adaptive parallel e2e runner (ARCHITECTURE.md 113). Splits the suites of e2e.js into chunks (whole dependency groups,
// balanced by test/e2e-timings.json, longest first), runs each chunk as its own `electron e2e.js` (own throwaway profile,
// own fixture ports), and adds chunks only while the machine has room. Output matches one serial run: PASS/FAIL lines on
// stderr, one {"ok","passed","failed"} JSON line on stdout.
//   node test/run-parallel.js [--serial] [--max N] [--no-shots] [--only <suite>[,<suite>]]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const suites = require('./e2e-suites');

const APP = path.join(__dirname, '..');
const { lock, spawnLocked, killGroup } = require('./electron-lock');
const CORES = os.cpus().length;
const START_BELOW = 0.6 * CORES, HOLD_ABOVE = 1.2 * CORES, HIGH = 1.5 * CORES; // load average (1 min)
const MIN_FREE = 2.5 * 2 ** 30, TICK = 10000, MAX_RERUN_WAIT = 180000;
const IDLE_MIN = Number(process.env.EPOCH_E2E_IDLE_MIN || 8);
if (!Number.isFinite(IDLE_MIN) || IDLE_MIN <= 0) throw new Error('EPOCH_E2E_IDLE_MIN must be positive minutes');

const argv = process.argv.slice(2), flag = f => argv.includes(f), opt = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const serial = flag('--serial'), max = serial ? 1 : Math.max(1, Number(opt('--max')) || 4);
const only = opt('--only'), shots = !flag('--no-shots') && (!only || suites.expand(only).includes('shot'));
const log = s => process.stderr.write(`[e2e] ${s}\n`);
const mins = ms => `${Math.floor(ms / 60000)}m${String(Math.round(ms / 1000) % 60).padStart(2, '0')}s`;

/** Memory the system can hand out now. macOS's os.freemem() counts only never-used pages, so add inactive and speculative ones. */
function available() {
  if (process.platform !== 'darwin') return os.freemem();
  try {
    const v = execFileSync('/usr/bin/vm_stat', { encoding: 'utf8' }), page = Number((v.match(/page size of (\d+)/) || [])[1]) || 16384;
    const n = k => Number((v.match(new RegExp(`Pages ${k}:\\s+(\\d+)`)) || [])[1]) || 0;
    return (n('free') + n('inactive') + n('speculative')) * page;
  } catch { return os.freemem(); }
}

/** The chunks to run: groups balanced into about total/longest-group chunks, and the shot pass as one more. --max only says how many
 * run at once, so `--max 1` runs the same short chunks one after another instead of one long app that leaks state between suites. */
function plan() {
  const ms = suites.timings(), all = suites.SUITES.map(s => s.name);
  let names = only ? suites.expand(only) : all; // --only takes whole groups: a suite never runs without what it reads
  const wanted = new Set(suites.groups(names).map(g => g.group));
  names = all.filter(n => wanted.has(suites.SUITES.find(s => s.name === n).group) && n !== 'shot');
  const gs = suites.groups(names, ms), total = gs.reduce((a, g) => a + g.ms, 0), longest = Math.max(0, ...gs.map(g => g.ms));
  const n = Math.max(1, Math.min(gs.length, 8, Math.ceil(total / Math.max(longest, 1)))); // no chunk shorter than needed: each costs a boot
  const out = names.length ? suites.chunks(n, ms, names) : [];
  if (shots) out.push({ names: ['shot'], ms: ms.shot ?? 600000 });
  return out.sort((a, b) => b.ms - a.ms).map((c, i) => ({ ...c, id: i + 1 }));
}

const diedAfterPassing = (checks, code, signal) => !!(code || signal) && checks.every(c => c.ok);
const idleMinutes = chunk => process.env.EPOCH_E2E_IDLE_MIN ? IDLE_MIN : chunk.names.includes('shot') ? 20 : IDLE_MIN;
const countListenerWarnings = stderr => (String(stderr || '').match(/\bMaxListenersExceededWarning\b/g) || []).length;
/** Runs one chunk; resolves { checks, code, ms, maxLoad, stderr, listenerWarnings, listenerWarningTop }. Never rejects. */
function runChunk(chunk, sampleLoad, command = [require('electron'), 'e2e.js']) {
  const file = path.join(os.tmpdir(), `epoch-e2e-chunk-${process.pid}-${chunk.id}-${Date.now()}.json`);
  const t0 = Date.now(), idleMin = idleMinutes(chunk);
  return new Promise(resolve => {
    const p = spawnLocked(command, { cwd: APP,
      env: { ...process.env, EPOCH_E2E_SUITES: chunk.names.join(','), EPOCH_E2E_ONLY: '', EPOCH_E2E_TIMINGS: file } });
    let err = '', out = '', maxLoad = sampleLoad(), lastOutput = Date.now(), timedOut = false;
    const watch = setInterval(() => { maxLoad = Math.max(maxLoad, sampleLoad()); }, TICK);
    const idle = setInterval(() => {
      if (!timedOut && Date.now() - lastOutput >= idleMin * 60000) {
        timedOut = true;
        log(`chunk ${chunk.id}: no output for ${idleMin} minutes; killing process group`);
        killGroup(p);
      }
    }, Math.min(1000, idleMin * 60000));
    p.stdout.on('data', d => { out += d; lastOutput = Date.now(); });
    p.stderr.on('data', d => { err += d; lastOutput = Date.now(); });
    p.on('error', e => { err += `\nharness spawn: ${e.message}`; });
    p.on('close', (code, signal) => {
      clearInterval(watch); clearInterval(idle);
      let checks = null, listenerWarnings = null, listenerWarningTop = [];
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        checks = parsed.checks;
        if (Number.isInteger(parsed.listenerWarnings)) listenerWarnings = parsed.listenerWarnings;
        if (Array.isArray(parsed.listenerWarningTop)) listenerWarningTop = parsed.listenerWarningTop;
      } catch {}
      fs.rmSync(file, { force: true });
      if (listenerWarnings === null) listenerWarnings = countListenerWarnings(err);
      if (!checks) { // crashed or timed out: keep what it printed, and say so
        checks = err.split('\n').filter(l => /^(PASS|FAIL) /.test(l)).map(l => ({ name: l.slice(5).split(' :: ')[0], ok: l.startsWith('PASS'), suite: '?' }));
        checks.push({ name: `chunk ${chunk.id} (${chunk.names.join(',')}) ran to the end`, ok: false, suite: '(runner)' });
        err += `\nexit ${code}; stdout: ${out.slice(-400)}`;
      } else if (diedAfterPassing(checks, code, signal)) { // every check passed, then the app crashed on its way out
        const name = `chunk ${chunk.id} (${chunk.names.join(',')}) quit cleanly after its checks`;
        checks.push({ name, ok: false, suite: '(runner)' });
        err += `\nFAIL ${name} :: ${signal ? 'signal ' + signal : 'exit ' + code}\n`;
      }
      if (timedOut) {
        const name = `chunk ${chunk.id} idle timeout: no output for ${idleMin} minutes`;
        checks.push({ name, ok: false, suite: '(runner)' });
        err += `\nFAIL ${name}\n`;
        code = 1;
      }
      resolve({ checks, code, timedOut, ms: Date.now() - t0, maxLoad: Math.max(maxLoad, sampleLoad()), stderr: err, listenerWarnings, listenerWarningTop });
    });
  });
}

async function main() {
  const chunks = plan(), started = Date.now();
  await lock();
  const t0 = Date.now(), loads = [];
  const sampleLoad = () => os.loadavg()[0];
  log(`${chunks.length} chunks, up to ${max} at once; start more below load ${START_BELOW.toFixed(1)} with ${(MIN_FREE / 2 ** 30).toFixed(1)} GB free, hold above ${HOLD_ABOVE.toFixed(1)}`
    + (started !== t0 ? ` (waited ${mins(t0 - started)} for the lock)` : ''));
  const queue = [...chunks], running = new Map(), done = new Map(), reruns = [];
  let peak = 0, lastStart = 0;
  const start = (chunk, why) => {
    const load = sampleLoad(); lastStart = Date.now();
    log(`chunk ${chunk.id} ${why} (load ${load.toFixed(1)}, ${running.size + 1} running): ${chunk.names.join(',')}`);
    running.set(chunk.id, runChunk(chunk, sampleLoad).then(r => {
      running.delete(chunk.id);
      const failed = r.checks.filter(c => !c.ok).map(c => c.name);
      log(`chunk ${chunk.id} ${why === 'rerun' ? 'rerun ' : ''}done in ${mins(r.ms)}: ${failed.length ? failed.length + ' failed' : 'ok'} (peak load ${r.maxLoad.toFixed(1)})`);
      if (failed.length || r.code) for (const l of r.stderr.split('\n').filter(l => /^FAIL |harness|exit \d/.test(l)).slice(-30)) log('  ' + l.slice(0, 300));
      if (why !== 'rerun' && failed.length && !r.timedOut && r.maxLoad > HIGH) reruns.push({ chunk, first: r, failed });
      else done.set(chunk.id, { ...r, rerun: why === 'rerun' ? reruns.find(x => x.chunk === chunk) : null });
      wake();
    }));
    peak = Math.max(peak, running.size);
  };
  let wake = () => {};
  let rerunWaitFrom = 0;
  while (queue.length || running.size || reruns.some(x => !x.started)) {
    const load = sampleLoad(), free = available(); loads.push(load);
    if (queue.length) {
      const room = running.size === 0 // nothing running: always go on, one chunk at a time
        || (running.size < max && load < START_BELOW && free > MIN_FREE && Date.now() - lastStart >= TICK);
      if (room && !(running.size && load > HOLD_ABOVE)) start(queue.shift(), 'started');
    } else if (!running.size) { // reruns: one at a time, alone, once the load is down (or after three minutes of waiting)
      const next = reruns.find(x => !x.started);
      if (next) {
        rerunWaitFrom ||= Date.now();
        if (load < HOLD_ABOVE || Date.now() - rerunWaitFrom > MAX_RERUN_WAIT) { next.started = true; rerunWaitFrom = 0; start(next.chunk, 'rerun'); }
      }
    }
    await new Promise(r => { const t = setTimeout(r, TICK); wake = () => { clearTimeout(t); r(); }; });
  }

  // Merge: shared setup and whole-run checks count once (ok only if ok in every chunk); the rest add up.
  const checks = [], shared = new Map();
  for (const c of chunks) for (const x of done.get(c.id).checks) {
    if (suites.SHARED.has(x.suite)) { const s = shared.get(x.name); shared.set(x.name, { name: x.name, ok: (s ? s.ok : true) && x.ok }); }
    else checks.push(x);
  }
  const lines = new Map(); // the counted run's PASS/FAIL lines, with their details
  for (const c of chunks) for (const l of done.get(c.id).stderr.split('\n')) if (/^(PASS|FAIL) /.test(l)) lines.set(l.slice(5).split(' :: ')[0] + '\0' + l[0], l);
  const all = [...shared.values(), ...checks];
  for (const c of chunks) for (const l of done.get(c.id).stderr.split('\n')) if (/^(PASS|FAIL) /.test(l) && !shared.has(l.slice(5).split(' :: ')[0])) process.stderr.write(l + '\n');
  for (const s of shared.values()) process.stderr.write((lines.get(s.name + '\0' + (s.ok ? 'P' : 'F')) || `${s.ok ? 'PASS' : 'FAIL'} ${s.name}`) + '\n');

  const total = Date.now() - t0;
  const totalWarnings = chunks.reduce((s, c) => s + (done.get(c.id).listenerWarnings || 0), 0);
  const warningSources = new Map();
  for (const c of chunks) for (const item of done.get(c.id).listenerWarningTop || []) {
    if (item && typeof item.source === 'string' && Number.isInteger(item.count) && item.count > 0)
      warningSources.set(item.source, (warningSources.get(item.source) || 0) + item.count);
  }
  const topWarnings = [...warningSources.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([source, count]) => ({ source, count }));
  const maxWarnRaw = process.env.EPOCH_E2E_MAX_LISTENER_WARNINGS;
  if (maxWarnRaw !== undefined && maxWarnRaw !== '') {
    const maxWarnings = Number(maxWarnRaw);
    if (!Number.isInteger(maxWarnings) || maxWarnings < 0) throw new Error('EPOCH_E2E_MAX_LISTENER_WARNINGS must be a non-negative integer');
    const name = `listener warnings <= ${maxWarnings} (saw ${totalWarnings})`;
    const ok = totalWarnings <= maxWarnings;
    all.push({ name, ok });
    process.stderr.write(`${ok ? 'PASS' : 'FAIL'} ${name}\n`);
  }
  log(`${chunks.length} chunks, peak ${peak} at once, ${mins(total)} total; load ${loads[0]?.toFixed(1)} at start, ${Math.max(...loads).toFixed(1)} peak, ${sampleLoad().toFixed(1)} at end (${CORES} cores); listener warnings: ${totalWarnings}${topWarnings.length ? ' :: ' + JSON.stringify(topWarnings) : ''}`);
  for (const c of chunks) {
    const r = done.get(c.id);
    log(`  chunk ${c.id}: ${mins(r.ms)} ${r.listenerWarnings ? `[${r.listenerWarnings} listener warnings] ` : ''}${r.rerun ? `(rerun: ${r.rerun.failed.length} failed at load ${r.rerun.first.maxLoad.toFixed(1)}, ${r.checks.some(x => !x.ok) ? r.checks.filter(x => !x.ok).length + ' failed on the rerun' : 'passed alone'}) ` : ''}${c.names.join(',')}`);
  }
  const failed = all.filter(x => !x.ok).map(x => x.name);
  process.stdout.write(JSON.stringify({ ok: !failed.length, passed: all.length - failed.length, failed, listenerWarnings: totalWarnings }) + '\n', () => process.exit(failed.length ? 1 : 0));
}

async function selftest() { // the plan covers every suite once; lock/timeout fixtures never launch Electron
  const a = require('node:assert'), p = plan(), names = p.flatMap(c => c.names);
  a.deepStrictEqual([...names].sort(), suites.SUITES.map(s => s.name).sort(), 'every suite once');
  a.ok(p.some(c => c.names.length === 1 && c.names[0] === 'shot'), 'the shot pass is its own chunk');
  a.ok(p.length > 2, `a full run is split into groups whatever --max says (${max} at once here)`);
  a.ok(available() > 0);
  a.ok(diedAfterPassing([{ ok: true }], 3, null) && diedAfterPassing([{ ok: true }], null, 'SIGSEGV'), 'a crash on the way out is not a pass');
  a.ok(!diedAfterPassing([{ ok: true }], 0, null) && !diedAfterPassing([{ ok: false }], 1, null), 'a clean exit passes; failed checks already count');
  a.strictEqual(countListenerWarnings('clean\n'), 0);
  a.strictEqual(countListenerWarnings('(node:1) MaxListenersExceededWarning: Possible EventEmitter\n(node:2) MaxListenersExceededWarning: x\n'), 2);
  await require('./electron-lock-test')();
  console.log(`run-parallel ok: ${p.length} chunks; lock and timeout checks passed`);
}
module.exports = { lock, runChunk, countListenerWarnings };
if (require.main === module) (flag('--selftest') ? selftest() : main()).catch(e => { console.error(e); process.exitCode = 1; });
