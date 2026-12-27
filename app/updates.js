// Signed app-wide feed updates (§247, §249–§252). Every release passes signature, hash, zip, identity, and Gatekeeper checks.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { promisify } = require('node:util'), cp = require('node:child_process'), execFile = promisify(cp.execFile), execFileSync = cp.execFileSync;
const MAX = 768 * 1024 * 1024, MAX_HISTORY = 10, MAX_NOTES = 500;
const GITHUB_ASSET_ORIGIN = 'https://release-assets.githubusercontent.com';
const { writePrivate, readJson } = require('./store');

function readBundleVersion(appPath, runSync = execFileSync) {
  const plist = path.join(appPath, 'Contents/Info.plist');
  try {
    const out = String(runSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', plist], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) || '').trim();
    return /^v?\d+\.\d+\.\d+$/.test(out) ? out.replace(/^v/, '') : null;
  } catch { return null; }
}

function newer(next, current) {
  const parse = v => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  const a = parse(next), b = parse(current); if (!a || !b) return false;
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; } return false;
}
function cleanNotes(raw) {
  if (raw == null) return '';
  return String(raw).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
}
function manifestPayload(meta) {
  return Buffer.from(JSON.stringify([
    meta.platform, meta.arch, meta.channel, meta.version, meta.file,
    String(meta.sha512 || '').toLowerCase(), meta.vmp, meta.notes ?? ''
  ]));
}
function signManifest(meta, privateKey) {
  return crypto.sign(null, manifestPayload(meta), privateKey).toString('base64');
}
function verifyManifestSignature(meta, updateKey) {
  if (typeof updateKey !== 'string' || !updateKey.trim()) throw new Error('Update signing key is missing');
  if (!meta || typeof meta.sig !== 'string' || !meta.sig || !/^[A-Za-z0-9+/]+=*$/.test(meta.sig)) throw new Error('Invalid update signature');
  let pub;
  try {
    pub = crypto.createPublicKey({ key: Buffer.from(updateKey.trim(), 'base64'), format: 'der', type: 'spki' });
  } catch { throw new Error('Invalid update signing key'); }
  if (pub.asymmetricKeyType !== 'ed25519') throw new Error('Invalid update signing key');
  const sig = Buffer.from(meta.sig, 'base64');
  if (sig.length !== 64 || !crypto.verify(null, manifestPayload(meta), pub, sig)) throw new Error('Invalid update signature');
}
function shortError(err) {
  let msg = String((err && err.message) || err || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
  msg = msg.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '');
  msg = msg.replace(/(?:^|[\s(:,'"])(?:\/[^\s:,'")]+)+/g, ' ');
  msg = msg.replace(/[A-Za-z]:\\[^\s:,'")]+/g, '');
  msg = msg.replace(/\s+/g, ' ').trim().slice(0, 80);
  return msg || 'Update check failed';
}
function zipEntries(buf) {
  let end = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('Invalid update zip');
  const count = buf.readUInt16LE(end + 10), offset = buf.readUInt32LE(end + 16), entries = []; let at = offset, unpacked = 0;
  if (!count || count === 65535) throw new Error('Unsupported update zip');
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('Invalid update zip');
    const len = buf.readUInt16LE(at + 28), name = buf.subarray(at + 46, at + 46 + len).toString('utf8'), mode = buf.readUInt32LE(at + 38) >>> 16;
    if (!(name.startsWith('Epoch Browser.app/') || name.startsWith('__MACOSX/Epoch Browser.app/') || name === '__MACOSX/' || name === '__MACOSX/._Epoch Browser.app') || name.includes('\\') || name.includes('\0') || name.split('/').some(s => s === '..' || s === '.')) throw new Error('Unsafe update zip');
    const size = buf.readUInt32LE(at + 24);
    unpacked += size; if (unpacked > 2 * 1024 * 1024 * 1024) throw new Error('Update expands too large');
    const local = buf.readUInt32LE(at + 42);
    if (buf.readUInt32LE(local) !== 0x04034b50 || buf.subarray(local + 30, local + 30 + buf.readUInt16LE(local + 26)).toString('utf8') !== name) throw new Error('Mismatched zip entry');
    entries.push({ name: name.replace(/\/$/, ''), link: (mode & 0xf000) === 0xa000, size }); at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  for (const e of entries.filter(e => e.link)) if (entries.some(x => x.name.startsWith(e.name + '/'))) throw new Error('Unsafe linked zip entry');
  return entries;
}
function checkSpace(dir, bytes) {
  if (!bytes) return;
  let volume;
  try { volume = fs.statfsSync(dir); } catch { return; } // some volumes do not report space
  if (volume.bsize > 0 && volume.bavail * volume.bsize < bytes) throw Error('Free up disk space to update Epoch');
}
// §457: the Windows installer unpacks into the temp folder and takes the old Epoch away before the new one is in place. A disk that
// fills up in between would leave no Epoch at all, so each drive it uses needs plainly more room than the 470 MB it unpacks there.
const WIN_ROOM = 1024 ** 3;
const winRoom = root => { for (const dir of [root, require('node:os').tmpdir(), path.dirname(process.execPath)]) checkSpace(dir, WIN_ROOM); };
async function verify(candidate, installed, version, run = execFile) {
  for (const app of [installed, candidate]) await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const identity = async app => { const r = await run('/usr/bin/codesign', ['-d', '--verbose=4', app]); const s = r.stdout + r.stderr; return { team: /^TeamIdentifier=(.+)$/m.exec(s)?.[1], id: /^Identifier=(.+)$/m.exec(s)?.[1] }; };
  const a = await identity(installed), b = await identity(candidate);
  if (!a.team || a.team === 'not set' || a.team !== b.team || b.id !== 'com.yuuv.epochbrowser' || a.id !== b.id) throw new Error('Update signing identity does not match Epoch');
  await run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', candidate]);
  const v = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(candidate, 'Contents/Info.plist')]);
  if (v.stdout.trim() !== version.replace(/^v/, '')) throw new Error('Update version does not match');
}
/**
 * §208: the swap after Epoch quits. Positional arguments only; no paths or release strings are evaluated as shell code, and
 * the swap stays on one volume. $1 old pid, $2 installed app, $3 new app, $4 where the previous app is kept, $5 the mark
 * the new app writes once it has started (launch-guard), $6 seconds to wait for it, $7 the opener. Without the mark in
 * time the new app is closed and set aside ($4.failed) and the previous one comes back and opens. Epoch reopens even when
 * the folder is not writable (nothing was swapped then, and nothing is rolled back).
 * §454: rename whole apps only, macOS refuses to put anything into one from here; keep the dot in front of their names, or
 * the Dock follows the old app.
 */
const SWAP = [
  'while kill -0 "$1" 2>/dev/null; do sleep 1; done',
  'rm -f "$5"',
  'if mv "$2" "$4"; then mv "$3" "$2" || mv "$4" "$2"; fi',
  '"$7" "$2"',
  'i=0; while [ ! -f "$5" ] && [ "$i" -lt "$6" ] && [ -d "$4" ]; do sleep 1; i=$((i+1)); done',
  'if [ ! -f "$5" ] && [ -d "$4" ]; then pkill -f "$2/Contents/MacOS/Epoch Browser"; sleep 2; if mv "$2" "$4.failed"; then mv "$4" "$2"; fi; "$7" "$2"; fi'
].join('\n');
/** 155: the previous app each update leaves beside Epoch is removed once it is a week old; §208 keeps it until then for rollback. */
function sweepOld(parent, now = Date.now()) {
  let names = []; try { names = fs.readdirSync(parent); } catch {}
  // ctime: the swap's rename stamps it; mtime is still the old build's date
  return Promise.all(names.filter(n => /^\.Epoch-update-(?:[a-f0-9]{16}|manual-\d{10,13})\.app(?:\.old(?:\.failed)?)?$/.test(n) /* §211: a copy a failed swap left too */) /* §177: hand installs leave manual-<time> copies */.map(n => path.join(parent, n)).filter(f => { try { const s = fs.lstatSync(f); return s.isDirectory() && now - s.ctimeMs > 7 * 86400000; } catch { return false; } })
    .map(f => fs.promises.rm(f, { recursive: true, force: true }).catch(() => {})));
}
// The signed format stays identical for Blob, GitHub and both channels.
function validateFeedManifest(meta, current, opts = {}) {
  const { platform = 'darwin', arch = process.arch, channel = 'regular', updateKey } = typeof opts === 'string' ? { arch: opts } : (opts || {});
  if (typeof updateKey !== 'string' || !updateKey.trim()) throw new Error('Update signing key is missing');
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)
    || meta.platform !== platform || !['darwin', 'win32'].includes(platform)
    || (channel !== 'regular' && channel !== 'early') || meta.channel !== channel
    || typeof meta.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.version)
    || (platform === 'win32' ? arch !== 'x64' : !['arm64', 'x64'].includes(arch))
    || meta.arch !== arch || meta.file !== `Epoch-Browser-${meta.version}-${arch}${platform === 'win32' ? '-setup.exe' : '.zip'}`
    || typeof meta.vmp !== 'boolean' || typeof meta.sha512 !== 'string' || !/^[a-f0-9]{128}$/i.test(meta.sha512)
    || (meta.notes !== undefined && (typeof meta.notes !== 'string' || meta.notes.length > MAX_NOTES))) {
    throw new Error('Invalid update manifest');
  }
  verifyManifestSignature(meta, updateKey);
  return { current: !newer(meta.version, current), meta: { ...meta, sha512: meta.sha512.toLowerCase(), notes: cleanNotes(meta.notes) } };
}
// GitHub resolves latest to this repository's version tag. The early URL
// already names its tag. Only the final asset URL may carry a signed query.
function githubRedirect(current, location, name, rc) {
  const refuse = () => { throw new Error('Update redirect refused'); };
  if (!location || /[\s\\#]/.test(location)) refuse();
  let next;
  try { next = new URL(location, current); } catch { refuse(); }
  if (next.username || next.password || next.protocol !== 'https:' ||
      (location !== next.href && location !== next.pathname + next.search)) refuse();
  if (current.href === rc.GITHUB_FEED + name) {
    const tag = /^v\d+\.\d+\.\d+$/.exec(next.pathname.split('/').at(-2))?.[0];
    if (!tag || next.href !== rc.GITHUB_RELEASES + 'download/' + tag + '/' + name ||
        (name.startsWith('Epoch-Browser-') && !name.startsWith('Epoch-Browser-' + tag.slice(1) + '-'))) refuse();
  } else if (current.origin !== 'https://github.com' ||
             next.origin !== GITHUB_ASSET_ORIGIN || next.pathname === '/') {
    refuse();
  }
  return next;
}

async function requestFeed(url, feed, max, json = false, fetchImpl = fetch) {
  const rc = require('./release-config');
  const github = feed === rc.GITHUB_FEED || feed === rc.GITHUB_EARLY;
  if (!github && (!feed || rc.validate({ updateFeed: feed }, { allowLoopback: rc.testLoopback() }).updateFeed !== feed))
    throw new Error('Invalid update feed');
  const base = new URL(feed);
  let u = new URL(url, base);
  if (u.origin !== base.origin || u.username || u.password) throw new Error('Cross-origin update refused');
  const name = u.pathname.split('/').at(-1);
  if (github) {
    const manifest = /^epoch-update-(early-)?(?:arm64|x64|win-x64)\.json$/.exec(name);
    const file = /^Epoch-Browser-\d+\.\d+\.\d+-(?:(?:arm64|x64)\.zip|x64-setup\.exe)$/.test(name);
    const raw = String(url);
    if (u.href !== feed + name ||
        (raw !== name && raw !== u.href) ||
        (manifest ? !!manifest[1] !== (feed === rc.GITHUB_EARLY) : !file))
      throw new Error('Invalid GitHub update asset');
  }
  // A manifest is tiny, but the whole app can take most of an hour on a slow line.
  const signal = AbortSignal.timeout(json ? 120000 : 3600000);
  // The owner reads one plain line; the update history keeps the cause.
  const failed = cause => Object.assign(new Error(json ? "Couldn't check for updates" : "Couldn't download the update"), { cause });
  let response;
  for (let hops = 0; ; hops++) {
    // The last host never redirects: 'error' streams the body, so the size limit below stops it while it arrives.
    response = await fetchImpl(u, { redirect: github && u.origin !== GITHUB_ASSET_ORIGIN ? 'manual' : 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal })
      .catch(e => { throw failed(e); });
    if (response.redirected || (response.url && response.url !== u.href)) {
      await response.body?.cancel();
      throw new Error('Update redirect refused');
    }
    if (response.status < 300 || response.status >= 400) break;
    await response.body?.cancel();
    if (!github || hops >= 3 || ![301, 302, 303, 307, 308].includes(response.status)) throw new Error('Update redirect refused');
    u = githubRedirect(u, response.headers.get('location'), name, rc);
  }
  if (response.status !== 200 || !response.ok) {
    await response.body?.cancel();
    const err = failed(new Error('Update server answered ' + response.status));
    err.status = response.status;
    err.afterRedirect = u.href !== new URL(url, base).href;
    throw err;
  }
  if (github && u.origin !== GITHUB_ASSET_ORIGIN) {
    await response.body?.cancel();
    throw new Error('Expected GitHub release asset redirect');
  }
  const chunks = []; let size = 0;
  const read = response.body[Symbol.asyncIterator]();
  for (;;) {
    const { value, done } = await read.next().catch(e => { throw failed(e); });
    if (done) break;
    size += value.length;
    if (size > max) { await read.return?.(); throw new Error('Update asset is too large'); }
    chunks.push(value);
  }
  const data = Buffer.concat(chunks); return json ? JSON.parse(data.toString()) : data;
}

let liveController = null;
let testOpsOverride = null;

function _setTestOps(ops) {
  testOpsOverride = ops && typeof ops === 'object' ? ops : null;
  if (liveController) liveController.resetForTest();
}
function onLaunch(W) {
  return liveController ? liveController.onLaunch(W) : Promise.resolve();
}

function register(ctx) {
  if (!ctx.isTest && process.platform === 'darwin' && ctx.app.isPackaged) sweepOld(path.dirname(path.resolve(process.execPath, '../../..')));
  if (!ctx.isTest) {
    let names = [];
    try { names = fs.readdirSync(ctx.root); } catch {}
    for (const name of names) {
      if (!/^update-[a-f0-9]{16}$/.test(name)) continue;
      // NSIS can still hold its installer open while the updated Epoch starts.
      try { fs.rmSync(path.join(ctx.root, name), { recursive: true, force: true }); } catch {}
    }
  }
  const profiles = require('./profiles');
  const statePath = path.join(ctx.root, 'update-state.json');
  const historyPath = path.join(ctx.root, 'update-history.json');

  function loadPersisted() {
    const saved = readJson(statePath, 8192);
    return {
      checked: Number.isFinite(saved?.checked) ? saved.checked : 0,
      early: saved?.early === true,
      moveDismissed: saved?.moveDismissed === true,
      moveAskedUpdate: saved?.moveAskedUpdate === true,
      tokenCleared: saved?.tokenCleared === true,
      tokenClearedProfiles: Array.isArray(saved?.tokenClearedProfiles) ? saved.tokenClearedProfiles.filter(x => typeof x === 'string') : []
    };
  }
  let persisted = loadPersisted();
  function savePersisted(changes) {
    const next = { ...persisted, ...changes };
    try { if (writePrivate(statePath, JSON.stringify(next)) === false) return false; }
    catch { return false; }
    persisted = next;
    return true;
  }

  function readHistory() {
    const raw = readJson(historyPath, 32768);
    if (!Array.isArray(raw)) return [];
    return raw.filter(x => x && Number.isFinite(x.at) && (x.channel === 'regular' || x.channel === 'early') && typeof x.result === 'string').slice(0, MAX_HISTORY);
  }
  function recordHistory(channel, result) {
    // History is diagnostic. A full disk must not strand staging or undo a
    // verified update just because its history entry could not be written.
    try {
      const list = [{ at: Date.now(), channel: channel === 'early' ? 'early' : 'regular', result: String(result).slice(0, 80) }, ...readHistory()].slice(0, MAX_HISTORY);
      writePrivate(historyPath, JSON.stringify(list));
    } catch {}
  }

  let state = { status: 'idle', version: '', notes: '', channel: '', checked: persisted.checked, candidate: '', installed: '', prompted: false };
  let installLocked = false;
  let moving = false;
  let checkInFlight = null;
  let movePromptedThisRun = false;
  let restartPrompt = null;

  function changed() {
    // About is app-wide. Refresh trusted Settings pages in every open
    // window without making an inactive window the new prompt target.
    for (const P of profiles.list()) {
      if (!profiles.isUnlocked(P) || !profiles.windowOf(P)) continue;
      const owner = ctx.forProfile(P);
      owner.sendToAll?.('settings','updates:changed',{});
    }
  }

  function dismissRestart() {
    restartPrompt?.abort();
    restartPrompt = null;
  }

  const ops = () => {
    const injected = ctx.updateOps || (ctx.isTest ? testOpsOverride : null);
    const installedPath = () => injected?.installedPath ? injected.installedPath() : path.resolve(process.execPath, '../../..');
    return {
      injected: !!injected,
      isPackaged: () => (injected?.isPackaged ? injected.isPackaged() : ctx.app.isPackaged),
      platform: () => (injected?.platform ? injected.platform() : process.platform),
      arch: () => (injected?.arch ? injected.arch() : process.arch),
      installedPath,
      applicationsAppPath: () => (injected?.applicationsAppPath ? injected.applicationsAppPath() : '/Applications/Epoch Browser.app'),
      readAppVersion: injected?.readAppVersion || (p => readBundleVersion(p)),
      isInApplicationsFolder: () => (injected?.isInApplicationsFolder ? injected.isInApplicationsFolder()
        : (typeof ctx.app.isInApplicationsFolder === 'function' ? ctx.app.isInApplicationsFolder() : false)),
      isParentWritable: () => {
        if (injected?.isParentWritable) return injected.isParentWritable();
        try { fs.accessSync(path.dirname(installedPath()), fs.constants.W_OK); return true; } catch { return false; }
      },
      releaseSingleInstanceLock: () => (injected?.releaseSingleInstanceLock ? injected.releaseSingleInstanceLock() : ctx.app.releaseSingleInstanceLock?.()),
      requestSingleInstanceLock: () => (injected?.requestSingleInstanceLock ? injected.requestSingleInstanceLock() : ctx.app.requestSingleInstanceLock?.()),
      quit: () => (injected?.quit ? injected.quit() : ctx.app.quit?.()),
      moveToApplicationsFolder: opts => (injected?.moveToApplicationsFolder ? injected.moveToApplicationsFolder(opts) : ctx.app.moveToApplicationsFolder(opts)),
      extract: injected?.extract || (async (zipFile, dir) => { await execFile('/usr/bin/ditto', ['-x', '-k', zipFile, dir]); }),
      verify: injected?.verify || verify,
      spawn: injected?.spawn || cp.spawn,
      armInstall: injected?.armInstall || null
    };
  };

  const isPackagedMac = () => {
    const o = ops();
    return o.isPackaged() && o.platform() === 'darwin';
  };
  const needsMove = () => isPackagedMac() && !ops().isInApplicationsFolder();
  const cantUpdateHere = () => {
    const o = ops();
    return isPackagedMac() && o.isInApplicationsFolder() && !o.isParentWritable();
  };

  const onQuit = (go, undo) => require('./launch-guard').onQuit(ctx.app, go, undo);
  const active = () => profiles.list().some(P => require('./takeover').list(P).length || require('./agent').isBusy(P) || require('./chat-store').of.has(P.id) && require('./chat-store').of(P).busy());
  const loadConfig = () => require('./release-config').load();

  function targetProfile() {
    const ordered = [profiles.lastUsed?.(), ...(profiles.recentList?.() || []), ...profiles.list()];
    const seen = new Set();
    for (const P of ordered) {
      if (!P || P.incognito || seen.has(P.id)) continue;
      seen.add(P.id);
      if (profiles.isUnlocked(P) && profiles.windowOf(P)) return P;
    }
    return null;
  }

  function statusView() {
    const cfg = loadConfig();
    const effective = (state.status === 'idle' || state.status === 'move-needed' || state.status === 'not-writable')
      ? (needsMove() ? 'move-needed' : cantUpdateHere() ? 'not-writable' : 'idle')
      : state.status;
    return {
      ok: true,
      status: effective,
      version: state.version,
      notes: state.notes,
      channel: state.channel,
      checked: state.checked,
      source: cfg.updateFeed ? 'feed' : null,
      early: persisted.early,
      history: readHistory()
    };
  }

  // §247: clear any stored legacy GitHub update token slot once across shared keys and every profile with a key file (including locked ones as they unlock).
  let sharedTokenCleared = persisted.tokenCleared;
  const purgedProfiles = new Set(persisted.tokenClearedProfiles);

  function hasKeyFile(P) {
    return !!(P && !P.incognito && P.dir && (fs.existsSync(path.join(P.dir, 'keys.bin')) || fs.existsSync(path.join(P.dir, 'key-meta.json'))));
  }

  function purgeLegacyTokens(onlyProfile = null) {
    if (persisted.tokenCleared) return Promise.resolve();
    let keys; try { keys = require('./keys'); } catch { return Promise.resolve(); }
    if (!keys || typeof keys.purgeRetired !== 'function') return Promise.resolve();
    const tasks = [];
    if (!sharedTokenCleared) {
      tasks.push(Promise.resolve(keys.ready).then(() => keys.purgeRetired('github-updates')).then(res => {
        if (res !== 'locked') sharedTokenCleared = true;
      }));
    }
    const candidates = onlyProfile ? [onlyProfile] : profiles.list();
    for (const P of candidates) {
      if (!hasKeyFile(P) || !profiles.isUnlocked(P) || purgedProfiles.has(P.id)) continue;
      tasks.push(Promise.resolve(keys.readyFor(P)).then(() => keys.purgeRetired('github-updates', P)).then(res => {
        if (res !== 'locked') purgedProfiles.add(P.id);
      }));
    }
    return Promise.allSettled(tasks).then(() => {
      if (persisted.tokenCleared) return;
      const pending = profiles.list().some(P => hasKeyFile(P) && !purgedProfiles.has(P.id));
      if (sharedTokenCleared && !pending) {
        savePersisted({tokenCleared:true, tokenClearedProfiles:[]});
      } else {
        const nextList = [...purgedProfiles];
        if (JSON.stringify(nextList) !== JSON.stringify(persisted.tokenClearedProfiles)) {
          savePersisted({tokenClearedProfiles:nextList});
        }
      }
    }).catch(() => {});
  }
  purgeLegacyTokens();
  if (typeof profiles.onUnlock === 'function') profiles.onUnlock(P => { purgeLegacyTokens(P); });

  async function moveToApplications(fromPrompt = false, promptWin = null) {
    if (moving) throw new Error('Already moving to Applications');
    const o = ops();
    if (!o.isPackaged() || o.platform() !== 'darwin') throw new Error('Move to Applications needs a packaged Mac build');
    if (o.isInApplicationsFolder()) throw new Error("Epoch can't update itself here");
    moving = true;
    let runningConflict = false, newerConflict = false;
    const retakeLock = () => {
      let got = false;
      try { got = o.requestSingleInstanceLock(); } catch { got = false; }
      if (got === false) o.quit();
    };
    const notifyConflict = msg => {
      if (fromPrompt) {
        const ask = promptWin && ctx.promptInWindow ? (req, opt) => ctx.promptInWindow(promptWin, req, opt)
          : (() => { const P = targetProfile(); return P ? (req, opt) => ctx.forProfile(P).prompt(req, opt) : null; })();
        if (ask) ask({ kind: 'update', origin: 'Epoch', text: msg, choices: [{ id: 'ok', label: 'OK' }], safe: 'ok' }).catch(() => {});
        return { ok: false, message: msg };
      }
      throw new Error(msg);
    };
    o.releaseSingleInstanceLock();
    let moved = false;
    try {
      moved = !!o.moveToApplicationsFolder({
        conflictHandler: conflictType => {
          if (conflictType === 'existsAndRunning') { runningConflict = true; return false; }
          if (conflictType === 'exists') {
            const existingVersion = o.readAppVersion(o.applicationsAppPath());
            const currentVersion = require('./package.json').version;
            if (existingVersion && !newer(currentVersion, existingVersion)) {
              newerConflict = true;
              return false;
            }
            return true;
          }
          return false;
        }
      });
    } catch (e) {
      moving = false;
      retakeLock();
      throw e;
    }
    if (runningConflict) {
      moving = false;
      retakeLock();
      return notifyConflict('Quit the other Epoch first');
    }
    if (newerConflict) {
      moving = false;
      retakeLock();
      return notifyConflict('A newer Epoch is already in Applications');
    }
    if (!moved) {
      moving = false;
      retakeLock();
      throw new Error('Could not move Epoch to Applications');
    }
    // The quit moveToApplicationsFolder starts may be called off: re-take the lock (or quit if it is lost).
    onQuit(() => {}, () => { moving = false; retakeLock(); });
    return { ok: true };
  }

  function promptMove(W, { rememberDismiss }) {
    const ask = W && ctx.promptInWindow ? (req, opt) => ctx.promptInWindow(W, req, opt)
      : (() => { const P = targetProfile(); return P ? (req, opt) => ctx.forProfile(P).prompt(req, opt) : null; })();
    if (!ask) return Promise.resolve('later');
    return ask({ kind: 'update', origin: 'Epoch', text: 'Move Epoch to Applications?', choices: [{ id: 'later', label: 'Not now' }, { id: 'move', label: 'Move' }], safe: 'later' }, { timeoutMs: 0 })
      .then(choice => {
        if (choice === 'move') return moveToApplications(true, W).catch(() =>
          ask({ kind:'update', origin:'Epoch', text:'Could not move Epoch · try again in Settings › About',
            choices:[{id:'ok', label:'OK'}], safe:'ok' }));
        if (rememberDismiss) savePersisted({moveDismissed:true});
      }).catch(() => {});
  }

  async function handleLaunch(W) {
    const o = ops();
    if ((ctx.isTest && !o.injected) || !o.isPackaged() || o.platform() !== 'darwin') return;
    if (o.isInApplicationsFolder() || persisted.moveDismissed || movePromptedThisRun) return;
    movePromptedThisRun = true;
    if (W && W.shellReady) { try { await W.shellReady; } catch {} }
    return promptMove(W, { rememberDismiss: true });
  }

  function maybePromptMoveForUpdate() {
    const o = ops();
    if (!o.isPackaged() || o.platform() !== 'darwin' || o.isInApplicationsFolder()) return;
    if (!persisted.moveDismissed || persisted.moveAskedUpdate) return;
    const P = targetProfile();
    if (!P) return;
    if (!savePersisted({moveAskedUpdate:true})) return;
    promptMove(null, { rememberDismiss: false });
  }

  async function fetchBestManifest(cfg, currentVersion, arch) {
    const platform = ops().platform() === 'win32' ? 'win32' : 'darwin';
    const suffix = platform === 'win32' ? 'win-' + arch : arch;
    const loadOne = async (name, channel) => {
      const feed = require('./release-config').channelFeed(cfg.updateFeed, channel);
      const raw = await requestFeed(name, feed, 16384, true);
      return validateFeedManifest(raw, currentVersion, { platform, arch, channel, updateKey: cfg.updateKey });
    };
    if (!persisted.early) {
      return loadOne(`epoch-update-${suffix}.json`, 'regular');
    }
    const results = await Promise.allSettled([
      loadOne(`epoch-update-${suffix}.json`, 'regular'),
      loadOne(`epoch-update-early-${suffix}.json`, 'early')
    ]);
    const valid = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    if (!valid.length) {
      const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
      throw errors.find(e => e && e.status !== 404) || errors[0];
    }
    if (valid.length === 1) return valid[0];
    const [reg, early] = valid;
    return newer(early.meta.version, reg.meta.version) ? early : reg;
  }

  function channelAllowed(channel) {
    return channel !== 'early' || persisted.early;
  }

  function removeStaging(dir) {
    try { fs.rmSync(dir, { recursive:true, force:true }); } catch {} // swept again at launch
  }

  function discardCandidate(status, dir = state.candidate && path.dirname(state.candidate)) {
    dismissRestart();
    Object.assign(state, { status, version:'', notes:'', channel:'', sha512:'', candidate:'', installed:'', unpacked:0, prompted:false });
    if (dir) removeStaging(dir);
  }

  function discardDisabledCandidate() {
    if (!channelAllowed(state.channel) && !installLocked) discardCandidate('idle');
  }

  async function runCheck() {
    if (state.status === 'ready' || installLocked || state.status === 'installing') return statusView();
    const o = ops();
    const cfg = loadConfig();
    const testFeed = ctx.isTest && !o.isPackaged() && require('./release-config').testLoopback() && !!cfg.updateFeed;
    if (!testFeed && ((ctx.isTest && !o.injected) || !o.isPackaged() || !['darwin', 'win32'].includes(o.platform()))) {
      throw new Error('Updates need a packaged Mac build');
    }
    if (!cfg.updateFeed) throw new Error('Update feed is not configured');
    if (!cfg.updateKey) throw new Error('Update signing key is missing');

    state.status = 'checking';
    state.checked = Date.now();
    changed();

    const dir = path.join(ctx.root, 'update-' + crypto.randomBytes(8).toString('hex'));
    let staging = null;
    try {
      if (!savePersisted({checked:state.checked})) throw Error('Could not save update settings');
      const currentVersion = require('./package.json').version;
      const arch = o.arch();
      const chosen = await fetchBestManifest(cfg, currentVersion, arch);
      if (!channelAllowed(chosen.meta.channel)) {
        state.status = 'idle';
        return statusView();
      }
      if (chosen.current) {
        state.status = needsMove() ? 'move-needed' : cantUpdateHere() ? 'not-writable' : 'current';
        state.version = '';
        state.notes = '';
        state.channel = chosen.meta.channel;
        recordHistory(chosen.meta.channel, 'current');
        return statusView();
      }
      if (needsMove()) {
        state.status = 'move-needed';
        state.version = chosen.meta.version;
        state.notes = chosen.meta.notes;
        state.channel = chosen.meta.channel;
        recordHistory(chosen.meta.channel, 'Move to Applications needed');
        maybePromptMoveForUpdate();
        return statusView();
      }
      if (cantUpdateHere()) {
        state.status = 'not-writable';
        state.version = chosen.meta.version;
        state.notes = chosen.meta.notes;
        state.channel = chosen.meta.channel;
        recordHistory(chosen.meta.channel, "Epoch can't update itself here");
        return statusView();
      }
      if (testFeed) throw new Error('Update staging needs a packaged Mac build');

      const feed = require('./release-config').channelFeed(cfg.updateFeed, chosen.meta.channel);
      const bytes = await requestFeed(chosen.meta.file, feed, MAX);
      if (crypto.createHash('sha512').update(bytes).digest('hex') !== chosen.meta.sha512) throw new Error('Update checksum does not match');
      const win = o.platform() === 'win32';
      const candidate = path.join(dir, win ? chosen.meta.file : 'Epoch Browser.app');
      const installed = win ? '' : o.installedPath();
      const unpacked = win ? 0 : zipEntries(bytes).reduce((total, entry) => total + entry.size, 0);
      if (win) winRoom(ctx.root); else checkSpace(ctx.root, bytes.length + unpacked);
      fs.mkdirSync(dir, { mode: 0o700 });
      staging = dir;
      if (win) {
        if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) throw new Error('Invalid PE header');
        if (writePrivate(candidate, bytes) === false) throw new Error('Could not save Windows update');
      } else {
        const zip = path.join(dir,'update.zip');
        writePrivate(zip, bytes);
        await o.extract(zip, dir);
        fs.unlinkSync(zip);
        await o.verify(candidate, installed, chosen.meta.version);
      }
      if (!channelAllowed(chosen.meta.channel)) {
        removeStaging(dir);
        state.status = 'idle';
        return statusView();
      }
      Object.assign(state, { status: 'ready', version: chosen.meta.version, notes: chosen.meta.notes, channel: chosen.meta.channel, sha512: chosen.meta.sha512, candidate, installed, unpacked, prompted: false });
      recordHistory(chosen.meta.channel, 'ready ' + chosen.meta.version);
      for (const P of profiles.list()) {
        if (profiles.isUnlocked(P) && profiles.windowOf(P)) ctx.forProfile(P).sendInternal('updates:ready', { version: state.version, notes: state.notes });
      }
      offerRestart();
      return statusView();
    } catch (e) {
      discardCandidate('error', staging);
      recordHistory(persisted.early ? 'early' : 'regular', shortError(e.cause || e));
      throw e;
    }
  }

  function check() {
    if (checkInFlight) return checkInFlight;
    const p = runCheck().finally(() => {
      if (checkInFlight === p) { checkInFlight = null; changed(); }
    });
    checkInFlight = p;
    return p;
  }

  async function verifyStaged(o) {
    try {
      if (o.platform() !== 'win32') {
        await o.verify(state.candidate, state.installed, state.version);
        return;
      }
      const hash = crypto.createHash('sha512');
      let size = 0;
      for await (const chunk of fs.createReadStream(state.candidate)) {
        size += chunk.length;
        if (size > MAX) throw Error('Update too large');
        hash.update(chunk);
      }
      if (hash.digest('hex') !== state.sha512) throw Error('Update checksum does not match');
    } catch {
      const channel = state.channel;
      discardCandidate('error');
      recordHistory(channel, 'Update file missing or invalid');
      throw Error('Could not verify the download · check for updates again');
    }
  }

  async function install() {
    if (installLocked || state.status === 'installing') throw new Error('Already installing');
    discardDisabledCandidate();
    if (state.status !== 'ready' || !channelAllowed(state.channel)) throw new Error('Check for updates first');
    if (active()) throw new Error('Finish agent work before restarting');
    installLocked = true;
    state.status = 'installing';
    dismissRestart();
    changed();
    const o = ops();
    let next;
    try {
      await verifyStaged(o);
      if (active()) throw new Error('Finish agent work before restarting');
      if (!channelAllowed(state.channel)) throw new Error('Early builds are disabled');
      if (o.platform() === 'win32') {
        winRoom(ctx.root);
        const candidate = state.candidate;
        const launch = () => {
          if (!channelAllowed(state.channel) || active()) return;
          o.spawn(candidate, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
        };
        onQuit(launch, () => {
          installLocked = false;
          state.status = 'ready';
          state.prompted = false;
          discardDisabledCandidate();
          changed();
        });
        o.quit();
        return { ok: true };
      }
      const parent = path.dirname(state.installed);
      checkSpace(parent, state.unpacked);
      if (o.armInstall) {
        await o.armInstall({ version: state.version, candidate: state.candidate, installed: state.installed });
        return { ok: true };
      }
      next = path.join(parent, '.Epoch-update-' + crypto.randomBytes(8).toString('hex') + '.app');
      const old = next + '.old';
      await execFile('/usr/bin/ditto', [state.candidate, next]);
      await o.verify(next, state.installed, state.version);
      if (active()) throw new Error('Finish agent work before restarting');
      if (!channelAllowed(state.channel)) throw new Error('Early builds are disabled');
      const marker = path.join(ctx.root, require('./launch-guard').STARTED), copy = next;
      const swap = () => {
        if (!channelAllowed(state.channel)) {
          removeStaging(copy);
          installLocked = false;
          discardDisabledCandidate();
          return;
        }
        require('node:child_process').spawn('/bin/sh', ['-c', SWAP, 'epoch-update', String(process.pid), state.installed, copy, old, marker, '120', '/usr/bin/open'], { detached: true, stdio: 'ignore' }).unref();
      };
      // §211: the owner stayed: disarm the swap and offer the update again
      onQuit(swap, () => {
        installLocked = false;
        state.status = 'ready';
        state.prompted = false;
        removeStaging(copy);
        discardDisabledCandidate();
        changed();
      });
      ctx.app.quit();
      return { ok: true };
    } catch (e) {
      installLocked = false;
      // Keep a valid download after contention, a cancelled install or an
      // unwritable Applications folder. Verification failures discarded it.
      if (state.status === 'installing') state.status = 'ready';
      if (next) removeStaging(next);
      discardDisabledCandidate();
      changed();
      throw e;
    }
  }

  function offerRestart() {
    if (state.status !== 'ready' || state.prompted || active()) return;
    const P = targetProfile();
    if (!P) return;
    state.prompted = true;
    const candidate = state.candidate;
    const label = require('./pages/ui-copy').versionLabel(state.version);
    const text = state.notes ? `Version ${label} is ready · ${state.notes}` : `Version ${label} is ready`;
    const pending = restartPrompt = new AbortController();
    ctx.forProfile(P).prompt({ kind: 'update', origin: 'Epoch', text, choices: [{ id: 'later', label: 'Later' }, { id: 'install', label: 'Install and restart' }], safe: 'later' }, {signal:pending.signal}).then(choice => {
      if (restartPrompt === pending) restartPrompt = null;
      if (choice === 'install' && !pending.signal.aborted && state.candidate === candidate) return install();
    }).catch(() => ctx.forProfile(P).prompt({ kind: 'update', origin: 'Epoch',
      text: state.status === 'error' ? 'Check for updates again in Settings › About' : 'Open Settings › About to finish updating',
      choices: [{ id: 'later', label: 'Later' }], safe: 'later' })).catch(() => {});
  }

  ctx.handle('updates:status', () => statusView(), 'settings');
  ctx.handle('updates:check', () => check(), 'settings');
  ctx.handle('updates:install', () => install(), 'settings');
  ctx.handle('updates:move', () => moveToApplications(false), 'settings');
  ctx.handle('updates:early', ({ enabled }) => {
    if (typeof enabled !== 'boolean') throw new Error('Invalid early builds setting');
    if (!savePersisted({early:enabled})) throw Error('Could not save update settings');
    discardDisabledCandidate();
    changed();
    return { ok: true, early: persisted.early };
  }, 'settings');

  const tick = () => {
    offerRestart();
    if (!require('./first-web-page').seen) return;
    const cfg = loadConfig();
    if (!cfg.updateFeed || !cfg.updateKey) return;
    if (Math.abs(Date.now() - state.checked) <= 86400000) return; // §457: a last check in the future is a clock that was ahead
    const anyAuto = profiles.list().some(P => !P.incognito && profiles.isUnlocked(P) && require('./settings-store').of(P).get('updates').automatic);
    if (anyAuto) check().catch(() => {});
  };
  if (!ctx.isTest) {
    const timer = setInterval(tick, 60000); timer.unref(); setTimeout(tick, 15000).unref();
  }

  liveController = {
    onLaunch: handleLaunch,
    tick,
    channel: () => (loadConfig().updateFeed ? (persisted.early ? 'early' : 'regular') : 'manual'),
    resetForTest() {
      dismissRestart();
      persisted = loadPersisted();
      sharedTokenCleared = persisted.tokenCleared;
      purgedProfiles.clear();
      for (const id of persisted.tokenClearedProfiles) purgedProfiles.add(id);
      state = { status: 'idle', version: '', notes: '', channel: '', checked: persisted.checked, candidate: '', installed: '', prompted: false };
      installLocked = false;
      moving = false;
      checkInFlight = null;
      movePromptedThisRun = false;
    }
  };
  return liveController;
}

function channel() {
  if (liveController) return liveController.channel();
  return require('./release-config').load().updateFeed ? 'regular' : 'manual';
}

module.exports = { register, newer, zipEntries, verify, sweepOld, SWAP, cleanNotes, manifestPayload, signManifest, verifyManifestSignature, validateFeedManifest, requestFeed, shortError, readBundleVersion, onLaunch, channel, _setTestOps };
if (require.main === module) require('./test/phase-f').updates().catch(e => { console.error(e); process.exitCode = 1; });
