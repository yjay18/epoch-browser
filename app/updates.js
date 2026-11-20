// Private GitHub updates, no service or runtime dependency. A release must pass hash, identity, Gatekeeper and VMP gates.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { promisify } = require('node:util'), execFile = promisify(require('node:child_process').execFile);
const API = 'https://api.github.com/repos/yjay18/dot-browser', MAX = 768 * 1024 * 1024, SLOT = 'github-updates';
const { writePrivate, readJson } = require('./store');
function newer(next, current) {
  const parse = v => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  const a = parse(next), b = parse(current); if (!a || !b) return false;
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; } return false;
}
function zipEntries(buf) {
  let end = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('Invalid update zip');
  const count = buf.readUInt16LE(end + 10), offset = buf.readUInt32LE(end + 16), entries = []; let at = offset, unpacked = 0;
  if (!count || count === 65535) throw new Error('Unsupported update zip');
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('Invalid update zip');
    const len = buf.readUInt16LE(at + 28), name = buf.subarray(at + 46, at + 46 + len).toString('utf8'), mode = buf.readUInt32LE(at + 38) >>> 16;
    if (!(name.startsWith('Dot.app/') || name.startsWith('__MACOSX/Dot.app/') || name === '__MACOSX/' || name === '__MACOSX/._Dot.app') || name.includes('\\') || name.includes('\0') || name.split('/').some(s => s === '..' || s === '.')) throw new Error('Unsafe update zip');
    unpacked += buf.readUInt32LE(at + 24); if (unpacked > 2 * 1024 * 1024 * 1024) throw new Error('Update expands too large');
    const local = buf.readUInt32LE(at + 42);
    if (buf.readUInt32LE(local) !== 0x04034b50 || buf.subarray(local + 30, local + 30 + buf.readUInt16LE(local + 26)).toString('utf8') !== name) throw new Error('Mismatched zip entry');
    entries.push({ name: name.replace(/\/$/, ''), link: (mode & 0xf000) === 0xa000 }); at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  for (const e of entries.filter(e => e.link)) if (entries.some(x => x.name.startsWith(e.name + '/'))) throw new Error('Unsafe linked zip entry');
  return entries;
}
async function request(url, token, max, json = false) {
  const u = new URL(url);
  if (u.origin !== 'https://api.github.com' || !u.pathname.startsWith('/repos/yjay18/dot-browser/')) throw new Error('Invalid release asset');
  let response = await fetch(u, { headers: { Authorization: 'Bearer ' + token, Accept: json ? 'application/vnd.github+json' : 'application/octet-stream', 'X-GitHub-Api-Version': '2022-11-28' }, redirect: 'manual', signal: AbortSignal.timeout(120000) });
  if ([301, 302, 307, 308].includes(response.status)) {
    const dest = new URL(response.headers.get('location'));
    if (dest.protocol !== 'https:' || !['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(dest.hostname) || dest.username || dest.password) throw new Error('Invalid asset redirect');
    response = await fetch(dest, { redirect: 'error', signal: AbortSignal.timeout(120000) }); // GitHub token never follows the signed storage URL
  }
  if (!response.ok) throw new Error('GitHub update request failed (' + response.status + ')');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) { size += chunk.length; if (size > max) throw new Error('Update asset is too large'); chunks.push(chunk); }
  const data = Buffer.concat(chunks); return json ? JSON.parse(data.toString()) : data;
}
async function verify(candidate, installed, version, run = execFile) {
  for (const app of [installed, candidate]) await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const identity = async app => { const r = await run('/usr/bin/codesign', ['-d', '--verbose=4', app]); const s = r.stdout + r.stderr; return { team: /^TeamIdentifier=(.+)$/m.exec(s)?.[1], id: /^Identifier=(.+)$/m.exec(s)?.[1] }; };
  const a = await identity(installed), b = await identity(candidate);
  if (!a.team || a.team === 'not set' || a.team !== b.team || b.id !== 'com.yuuv.dotbrowser' || a.id !== b.id) throw new Error('Update signing identity does not match Dot');
  await run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', candidate]);
  const v = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(candidate, 'Contents/Info.plist')]);
  if (v.stdout.trim() !== version.replace(/^v/, '')) throw new Error('Update version does not match');
  const marker = JSON.parse(fs.readFileSync(path.join(candidate, 'Contents/Resources/dot-vmp.json'), 'utf8'));
  if (marker.vmp !== true) throw new Error('Update is not VMP signed');
}
/**
 * §208: the swap after Dot quits. Positional arguments only; no paths or release strings are evaluated as shell code, and
 * the swap stays on one volume. $1 old pid, $2 installed app, $3 new app, $4 where the previous app is kept, $5 the mark
 * the new app writes once it has started (launch-guard), $6 seconds to wait for it, $7 the opener. Without the mark in
 * time the new app is closed and set aside ($4.failed) and the previous one comes back and opens. Dot reopens even when
 * the folder is not writable (nothing was swapped then, and nothing is rolled back).
 */
const SWAP = [
  'while kill -0 "$1" 2>/dev/null; do sleep 1; done',
  'rm -f "$5"',
  'if mv "$2" "$4"; then mv "$3" "$2" || mv "$4" "$2"; fi',
  '"$7" "$2"',
  'i=0; while [ ! -f "$5" ] && [ "$i" -lt "$6" ] && [ -d "$4" ]; do sleep 1; i=$((i+1)); done',
  'if [ ! -f "$5" ] && [ -d "$4" ]; then pkill -f "$2/Contents/MacOS/Dot"; sleep 2; if mv "$2" "$4.failed"; then mv "$4" "$2"; fi; "$7" "$2"; fi'
].join('\n');
/** 155: the previous app each update leaves beside Dot is removed once it is a week old; §208 keeps it until then for rollback. */
function sweepOld(parent, now = Date.now()) {
  let names = []; try { names = fs.readdirSync(parent); } catch {}
  // ctime: the swap's rename stamps it; mtime is still the old build's date
  return Promise.all(names.filter(n => /^\.Dot-update-(?:[a-f0-9]{16}|manual-\d{10,13})\.app(?:\.old(?:\.failed)?)?$/.test(n) /* §211: a copy a failed swap left too */) /* §177: hand installs leave manual-<time> copies */.map(n => path.join(parent, n)).filter(f => { try { const s = fs.lstatSync(f); return s.isDirectory() && now - s.ctimeMs > 7 * 86400000; } catch { return false; } })
    .map(f => fs.promises.rm(f, { recursive: true, force: true }).catch(() => {})));
}
// Feed transport never sends credentials and never follows redirects.
function validateFeedManifest(meta, current, arch = process.arch) {
  if (!meta || typeof meta.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.version)
    || typeof meta.file !== 'string' || !/^Dot-\d+\.\d+\.\d+-(arm64|x64)\.zip$/.test(meta.file)
    || meta.arch !== arch || meta.file !== `Dot-${meta.version}-${arch}.zip`
    || meta.vmp !== true || typeof meta.sha512 !== 'string' || !/^[a-f0-9]{128}$/i.test(meta.sha512)) throw new Error('Invalid update manifest');
  return { current: !newer(meta.version, current), meta };
}
async function requestFeed(url, feed, max, json = false) {
  if (!require('./release-config').validate({ updateFeed: feed }, { allowLoopback: require('./release-config').testLoopback() }).updateFeed) throw new Error('Invalid update feed');
  const base = new URL(feed), u = new URL(url, base);
  if (u.origin !== base.origin || u.username || u.password) throw new Error('Cross-origin update refused');
  const response = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (response.redirected || response.status >= 300 && response.status < 400 || response.url && new URL(response.url).origin !== base.origin) throw new Error('Update redirect refused');
  if (!response.ok) throw new Error('Feed update request failed (' + response.status + ')');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) { size += chunk.length; if (size > max) throw new Error('Update asset is too large'); chunks.push(chunk); }
  const data = Buffer.concat(chunks); return json ? JSON.parse(data.toString()) : data;
}
function register(ctx) {
  if (!ctx.isTest && ctx.app.isPackaged) sweepOld(path.dirname(path.resolve(process.execPath, '../../..')));
  if (!ctx.isTest) for (const name of fs.readdirSync(ctx.root)) if (/^update-[a-f0-9]{16}$/.test(name)) fs.rmSync(path.join(ctx.root, name), { recursive: true, force: true });
  const keys = require('./keys'), profiles = require('./profiles'), states = new Map();
  const state = P => { if (!states.has(P.id)) states.set(P.id, { status: 'idle', version: '', checked: readJson(path.join(P.dir, 'update-state.json'), 8192)?.checked || 0 }); return states.get(P.id); };
  const active = () => profiles.list().some(P => require('./takeover').list(P).length || require('./agent').isBusy(P) || require('./chat-store').of.has(P.id) && require('./chat-store').of(P).busy());
  const sourceOf = P => keys.get(SLOT, P) ? 'github' : require('./release-config').load().updateFeed ? 'feed' : null;
  ctx.handle('updates:status', (_, { profile }) => ({ ok: true, status: state(profile).status, version: state(profile).version, checked: state(profile).checked, token: !!keys.get(SLOT, profile), source: sourceOf(profile) }), 'settings');
  ctx.handle('updates:token', async ({ token }, { profile }) => { if (typeof token !== 'string' || token.length > 512) throw new Error('Invalid token'); if (token.trim()) await keys.set(token.trim(), SLOT, { profile }); else await keys.clear(SLOT, { profile }); return { ok: true }; }, 'settings');
  async function check(P) {
    const s = state(P); if (s.status === 'checking' || s.status === 'ready') return { ok: true, ...s };
    const testFeed = ctx.isTest && !ctx.app.isPackaged && require('./release-config').testLoopback() && !!require('./release-config').load().updateFeed && !keys.get(SLOT, P);
    if (!testFeed && (ctx.isTest || !ctx.app.isPackaged || process.platform !== 'darwin')) throw new Error('Updates need a packaged Mac build');
    await keys.readyFor(P); const token = keys.get(SLOT, P), feed = token ? null : require('./release-config').load().updateFeed; if (!token && !feed) throw new Error('Save a read-only GitHub token first');
    if (testFeed && token) throw new Error('Updates need a packaged Mac build');
    s.status = 'checking'; s.checked = Date.now(); writePrivate(path.join(P.dir, 'update-state.json'), JSON.stringify({ checked: s.checked }));
    const dir = path.join(ctx.root, 'update-' + crypto.randomBytes(8).toString('hex'));
    try {
      let meta, bytes;
      if (token) {
        const release = await request(API + '/releases/latest', token, 1024 * 1024, true);
        if (release.draft || release.prerelease || !newer(release.tag_name, require('./package.json').version)) { s.status = 'current'; return { ok: true, ...s }; }
        const assets = release.assets || [], manifest = assets.find(a => a.name === 'dot-update-' + process.arch + '.json');
        if (!manifest) throw new Error('Release has no update for this Mac');
        meta = JSON.parse((await request(manifest.url, token, 16384)).toString());
        if (meta.version !== release.tag_name.replace(/^v/, '') || meta.arch !== process.arch || meta.vmp !== true || !/^[a-f0-9]{128}$/.test(meta.sha512)) throw new Error('Invalid update manifest');
        const asset = assets.find(a => a.name === meta.file && a.name.endsWith('.zip')); if (!asset) throw new Error('Release zip is missing');
        bytes = await request(asset.url, token, MAX);
      } else {
        meta = await requestFeed(new URL(`dot-update-${process.arch}.json`, feed), feed, 16384, true);
        if (validateFeedManifest(meta, require('./package.json').version).current) { s.status = 'current'; return { ok: true, ...s }; }
        if (testFeed) throw new Error('Update staging needs a packaged Mac build');
        bytes = await requestFeed(new URL(meta.file, feed), feed, MAX);
        // Hex is case insensitive; keep the shared checksum gate unchanged.
        meta = { ...meta, sha512: meta.sha512.toLowerCase() };
      }
      if (crypto.createHash('sha512').update(bytes).digest('hex') !== meta.sha512) throw new Error('Update checksum does not match');
      zipEntries(bytes); fs.mkdirSync(dir, { mode: 0o700 }); writePrivate(path.join(dir, 'update.zip'), bytes);
      await execFile('/usr/bin/ditto', ['-x', '-k', path.join(dir, 'update.zip'), dir]);
      const candidate = path.join(dir, 'Dot.app'), installed = path.resolve(process.execPath, '../../..');
      await verify(candidate, installed, meta.version);
      Object.assign(s, { status: 'ready', version: meta.version, candidate, installed });
      ctx.forProfile(P).sendInternal('updates:ready', { version: s.version });
      offerRestart(P);
      return { ok: true, status: s.status, version: s.version };
    } catch (e) { s.status = 'error'; fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  }
  ctx.handle('updates:check', (_, { profile }) => check(profile), 'settings');
  async function install(profile) {
    const s = state(profile); if (s.status !== 'ready') throw new Error('Check for updates first');
    if (active()) throw new Error('Finish agent work before restarting');
    s.status = 'installing';
    let next;
    try {
      await verify(s.candidate, s.installed, s.version);
      if (active()) throw new Error('Finish agent work before restarting');
      const parent = path.dirname(s.installed); next = path.join(parent, '.Dot-update-' + crypto.randomBytes(8).toString('hex') + '.app'); const old = next + '.old';
      await execFile('/usr/bin/ditto', [s.candidate, next]); await verify(next, s.installed, s.version);
      if (active()) throw new Error('Finish agent work before restarting');
      const marker = path.join(ctx.root, require('./launch-guard').STARTED), copy = next;
      const swap = () => require('node:child_process').spawn('/bin/sh', ['-c', SWAP, 'dot-update', String(process.pid), s.installed, copy, old, marker, '120', '/usr/bin/open'], { detached: true, stdio: 'ignore' }).unref();
      ctx.app.once('will-quit', swap);
      ctx.app.quit();
      // §211: still running a minute later means the quit was cancelled: disarm the swap and offer the update again
      setTimeout(() => { ctx.app.removeListener('will-quit', swap); s.status = 'ready'; s.prompted = false; fs.rmSync(copy, { recursive: true, force: true }); }, 60000).unref?.();
      return { ok: true };
    } catch (e) { s.status = 'ready'; if (next) fs.rmSync(next, { recursive: true, force: true }); throw e; }
  }
  ctx.handle('updates:install', (_, { profile }) => install(profile), 'settings');
  function offerRestart(P) {
    const s = state(P); if (s.status !== 'ready' || s.prompted || active() || !profiles.windowOf(P)) return;
    s.prompted = true;
    ctx.forProfile(P).prompt({ kind: 'update', origin: 'Dot', text: 'Version ' + s.version + ' is ready', choices: [{ id: 'later', label: 'Later' }, { id: 'install', label: 'Install and restart' }], safe: 'later' }).then(choice => {
      if (choice === 'install') return install(P);
    }).catch(() => ctx.forProfile(P).prompt({ kind: 'update', origin: 'Dot', text: 'Open Settings › About to finish updating', choices: [{ id: 'later', label: 'Later' }], safe: 'later' }));
  }
  if (!ctx.isTest) {
    const tick = () => { for (const P of profiles.list()) if (profiles.isUnlocked(P)) { offerRestart(P); if (require('./first-web-page').seen && require('./settings-store').of(P).get('updates').automatic && Date.now() - state(P).checked > 86400000 && sourceOf(P)) check(P).catch(() => {}); } };
    const timer = setInterval(tick, 60000); timer.unref(); setTimeout(tick, 15000).unref();
  }
}
module.exports = { register, newer, zipEntries, verify, request, sweepOld, SLOT, SWAP, validateFeedManifest, requestFeed };
if (require.main === module) require('./test/phase-f').updates().catch(e => { console.error(e); process.exitCode = 1; });
