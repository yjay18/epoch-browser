// Build Epoch Browser.app and the DMG. Notarises when a Keychain profile exists (APPLE_KEYCHAIN_PROFILE
// or "dot-notary"); otherwise leaves a signed un-notarised build and says so (ARCHITECTURE.md §210).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

function profileName(env = process.env) {
  return env.APPLE_KEYCHAIN_PROFILE || env.EPOCH_NOTARY_PROFILE || env.DOT_NOTARY_PROFILE || 'dot-notary';
}

function buildArgs(extra = process.argv.slice(2)) {
  const win = extra.includes('--win');
  return [win ? '--win' : '--mac', '--publish', 'never', ...extra.filter(a => a !== '--win')];
}

const ARCHS = ['arm64', 'x64'];
/** One electron-builder run per CPU asked for (default: this Mac's), so each gets its own castLabs Electron (§282). */
function archRuns(argv, host = process.arch) {
  if (argv.includes('--win')) {
    if (argv.includes('--arm64') || argv.includes('--mac') || argv.includes('--linux') || argv.includes('--ia32') || argv.includes('--universal')) throw new Error('Windows builds require Windows x64 only');
    host = 'x64';
  }
  const wanted = ARCHS.filter(arch => argv.includes('--' + arch));
  const rest = argv.filter(a => !ARCHS.some(arch => a === '--' + arch));
  return (wanted.length ? wanted : [host]).map(arch => ({ arch, argv: [...rest, '--' + arch] }));
}

function defaultElectronDist(arch, { platform }) {
  return execFileSync(process.execPath, [path.join(__dirname, 'electron-dist.js'), arch, platform],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function snapshotDmgs(distDir, version) {
  const map = new Map();
  if (!fs.existsSync(distDir)) return map;
  const prefix = `Epoch Browser-${version}-`;
  for (const name of fs.readdirSync(distDir)) {
    if (!name.startsWith(prefix) || !name.endsWith('.dmg')) continue;
    try {
      const st = fs.statSync(path.join(distDir, name));
      map.set(name, { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size });
    } catch {}
  }
  return map;
}

function findDmgs(distDir, version, before = null) {
  if (!fs.existsSync(distDir)) return [];
  const prefix = `Epoch Browser-${version}-`;
  const out = [];
  for (const name of fs.readdirSync(distDir).sort()) {
    if (!name.startsWith(prefix) || !name.endsWith('.dmg')) continue;
    const full = path.join(distDir, name);
    if (before instanceof Map && before.has(name)) {
      const prev = before.get(name), st = fs.statSync(full);
      if (st.mtimeMs === prev.mtimeMs && st.ctimeMs === prev.ctimeMs && st.size === prev.size) continue;
    }
    out.push(full);
  }
  return out;
}

function defaultExec(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`exit ${r.status ?? 1}`);
}

function runStep(run, cmd, args, label) {
  let res;
  try { res = run(cmd, args); }
  catch (e) { throw new Error(`dist: ${label} failed: ${e.message || e}`); }
  if (typeof res === 'number' && res !== 0) throw new Error(`dist: ${label} failed (exit ${res})`);
  if (res && typeof res === 'object' && 'status' in res && res.status !== 0) {
    const detail = res.stderr ? ': ' + String(res.stderr).trim() : '';
    throw new Error(`dist: ${label} failed (exit ${res.status})${detail}`);
  }
}

function notariseDmgs(dmgs, profile = profileName(), run = defaultExec) {
  for (const dmg of dmgs) {
    const name = path.basename(dmg);
    runStep(run, '/usr/bin/xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', profile, '--wait'], `notarytool submit ${name}`);
    runStep(run, '/usr/bin/xcrun', ['stapler', 'staple', dmg], `stapler staple ${name}`);
    runStep(run, '/usr/bin/xcrun', ['stapler', 'validate', dmg], `stapler validate ${name}`);
  }
}

function hasNotaryProfile(profile) {
  try {
    execFileSync('/usr/bin/xcrun', ['notarytool', 'history', '--keychain-profile', profile], { stdio: 'ignore', timeout: 60000 });
    return true;
  } catch { return false; }
}

function sourceRevision(root, git) {
  if (!git && !fs.existsSync(path.resolve(root, '..', '.git'))) return '';
  const read = git || (args => execFileSync('git', args, {
    cwd:root, encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:15000
  }));
  try {
    const id = require('../release-config').revision(read(['rev-parse', '--verify', 'HEAD']).trim());
    if (!id || read(['status', '--porcelain', '--untracked-files=normal']).trim()) return '';
    return id;
  } catch { return ''; } // a local build can still run, but cannot be released
}

function runDist(opts = {}) {
  const argv = opts.argv ?? process.argv.slice(2);
  const env = opts.env ?? process.env;
  const root = opts.root ?? path.join(__dirname, '..');
  const distDir = opts.distDir ?? path.join(root, 'dist');
  const version = opts.version ?? JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const profile = profileName(env);
  const win = argv.includes('--win');
  const ready = !win && (opts.checkProfile ? opts.checkProfile(profile) : hasNotaryProfile(profile));
  if (!win) (opts.log || (s => process.stdout.write(s + '\n')))(ready ? `dist: notarising with the "${profile}" Keychain profile` : `dist: not notarised (no "${profile}" Keychain profile; see build/RELEASING.md)`);
  const bin = path.join(root, 'node_modules/.bin/electron-builder');
  const spawnBuilder = opts.spawnBuilder || ((b, args, spawnOpts) => spawnSync(b, args, spawnOpts));
  const resolveDist = opts.electronDist || defaultElectronDist;
  const installed = path.resolve(root, 'node_modules/electron/dist');
  const revision = sourceRevision(root, opts.git);
  for (const run of archRuns(argv, opts.hostArch)) {
    // package.json's electronDist is the installed Apple-chip copy; any other CPU's copy is passed in for this run.
    const dir = path.resolve(resolveDist(run.arch, { platform: win ? 'win32' : 'darwin' }));
    const before = ready && snapshotDmgs(distDir, version);
    const args = buildArgs(dir === installed ? run.argv : [...run.argv, '-c.electronDist=' + dir]);
    if (revision) args.push('-c.extraMetadata.epochRevision=' + revision);
    const r = spawnBuilder(bin, args,
      { stdio: 'inherit', env: ready ? { ...env, APPLE_KEYCHAIN_PROFILE: profile } : env });
    if (r.error) throw r.error;
    if (r.status !== 0) return r.status ?? 1;
    if (ready) notariseDmgs(findDmgs(distDir, version, before), profile, opts.execStep || defaultExec);
  }
  return 0;
}

module.exports = { profileName, buildArgs, archRuns, snapshotDmgs, findDmgs, notariseDmgs, sourceRevision, runDist };

if (require.main === module) {
  try {
    if (!process.argv.includes('--win')) {
      const root = path.join(__dirname, '..');
      defaultExec(path.join(root, 'test', 'electron-lock.sh'), ['env', '-u', 'ELECTRON_RUN_AS_NODE',
        path.join(root, 'node_modules', '.bin', 'electron'), path.join(__dirname, 'make-icon.js')]);
    }
    process.exit(runDist());
  }
  catch (e) { process.stderr.write((e.message || String(e)) + '\n'); process.exit(1); }
}
