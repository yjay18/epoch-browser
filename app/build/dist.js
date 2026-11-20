// Build Dot.app and the DMG. Notarises when a Keychain profile exists (APPLE_KEYCHAIN_PROFILE
// or "dot-notary"); otherwise leaves a signed un-notarised build and says so (ARCHITECTURE.md §210).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

function profileName(env = process.env) {
  return env.APPLE_KEYCHAIN_PROFILE || env.DOT_NOTARY_PROFILE || 'dot-notary';
}

function buildArgs(extra = process.argv.slice(2)) {
  return ['--mac', '--publish', 'never', ...extra];
}

function snapshotDmgs(distDir, version) {
  const map = new Map();
  if (!fs.existsSync(distDir)) return map;
  const prefix = `Dot-${version}-`;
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
  const prefix = `Dot-${version}-`;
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

function runDist(opts = {}) {
  const argv = opts.argv ?? process.argv.slice(2);
  const env = opts.env ?? process.env;
  const root = opts.root ?? path.join(__dirname, '..');
  const distDir = opts.distDir ?? path.join(root, 'dist');
  const version = opts.version ?? JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const profile = profileName(env);
  const ready = opts.checkProfile ? opts.checkProfile(profile) : hasNotaryProfile(profile);
  (opts.log || (s => process.stdout.write(s + '\n')))(ready ? `dist: notarising with the "${profile}" Keychain profile` : `dist: not notarised (no "${profile}" Keychain profile; see build/RELEASING.md)`);
  const before = snapshotDmgs(distDir, version);
  const bin = path.join(root, 'node_modules/.bin/electron-builder');
  const spawnBuilder = opts.spawnBuilder || ((b, args, spawnOpts) => spawnSync(b, args, spawnOpts));
  const r = spawnBuilder(bin, buildArgs(argv), { stdio: 'inherit', env: ready ? { ...env, APPLE_KEYCHAIN_PROFILE: profile } : env });
  if (r.error) throw r.error;
  if (r.status !== 0) return r.status ?? 1;
  if (!ready) {
    return 0;
  }
  const dmgs = findDmgs(distDir, version, before);
  notariseDmgs(dmgs, profile, opts.execStep || defaultExec);
  return 0;
}

module.exports = { profileName, buildArgs, snapshotDmgs, findDmgs, notariseDmgs, runDist };

if (require.main === module) {
  try { process.exit(runDist()); }
  catch (e) { process.stderr.write((e.message || String(e)) + '\n'); process.exit(1); }
}
