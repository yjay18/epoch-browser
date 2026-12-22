// One-time macOS port before any profiles, sessions or encrypted stores open. Node-only checks use an injected runner.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const MARKER = '.ported-from-dot', STAGE = '.porting-from-dot';
const CACHES = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'GrShaderCache', 'ShaderCache']);
const running = 'Quit Dot, then open Epoch again to bring your data over';
const refused = "Epoch needs permission to bring over Dot's data";
const failed = "Epoch couldn't bring over Dot's data. Open Epoch again to retry.";
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const ownsData = name => /^(Profiles|Shared|Partitions|\.restore|update-launched|downloads-staging)$|\.(json|bin|seen)$|^Backup-4\.5-/.test(name);
// Another program may keep a folder called Dot. Only one that holds Dot's own stores has anything to bring over.
const isDot = old => !!stat(old)?.isDirectory() && fs.readdirSync(old).some(name => /^(Profiles|profiles\.json|keys\.bin)$/.test(name));
const record = count => JSON.stringify({ date: new Date().toISOString(), count });

function liveLock(old) {
  const lock = path.join(old, 'SingletonLock');
  if (!stat(lock)?.isSymbolicLink()) return false;
  const pid = Number(/-(\d+)$/.exec(fs.readlinkSync(lock))?.[1]);
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}

// security -i may exit successfully even if an interactive command failed. Check the destination too.
// Never let child output, the input line or a runner exception reach diagnostics.
function cloneKey(name, bundle, security) {
  try {
    const run = (args, input) => security('/usr/bin/security', args, { input, stdio: ['pipe', 'pipe', 'pipe'] });
    const read = product => {
      const r = run(['find-generic-password', '-s', product + ' Safe Storage', '-a', product + ' Key', '-w']);
      return r.status === 0 && !r.error ? r.stdout.toString().replace(/\r?\n$/, '') : '';
    };
    const key = read('Dot');
    if (!key || /[\0\r\n]/.test(key + name + bundle)) return false;
    const quote = value => '"' + value.replace(/["\\]/g, '\\$&') + '"';
    const input = 'add-generic-password -U -s ' + quote(name + ' Safe Storage') + ' -a ' + quote(name + ' Key') +
      ' -T ' + quote(bundle) + ' -w ' + quote(key) + '\n';
    const result = run(['-i'], input);
    return result.status === 0 && !result.error && read(name) === key;
  } catch { return false; }
}

function moved(value, old, dest) {
  if (typeof value !== 'string') return value;
  return value === old || value.startsWith(old + '/') ? dest + value.slice(old.length) : value;
}

// Only known path fields in live stores. Leave documents, extension content and Chromium databases byte-for-byte.
function relocate(file, relative, old, dest) {
  if (!/^(?:(?:Profiles\/[^/]+\/|Shared\/)?(?:settings|extensions|downloads|mcp-agents|session|resume)\.json|Shared\/plugins\/[^/]+\/\.unpacked\.json)$/.test(relative)) return;
  const text = fs.readFileSync(file, 'utf8'), oldUrl = pathToFileURL(old).href;
  if (!text.includes(old) && !text.includes(oldUrl)) return;
  const newUrl = pathToFileURL(dest).href;
  let data;
  try { data = JSON.parse(text); } catch { return; } // normal storage recovery owns damaged files
  if (!data || typeof data !== 'object') return;
  const before = JSON.stringify(data), move = s => moved(s, old, dest);
  switch (path.basename(file)) {
    case 'settings.json':
      if (typeof data.downloads?.dir === 'string') data.downloads.dir = move(data.downloads.dir);
      break;
    case '.unpacked.json': data.path = move(data.path); break;
    case 'extensions.json':
    case 'downloads.json':
      if (Array.isArray(data.items)) for (const row of data.items) if (row?.path) row.path = move(row.path);
      break;
    case 'mcp-agents.json':
      if (Array.isArray(data.agents)) for (const row of data.agents) if (Array.isArray(row?.folders)) row.folders = row.folders.map(move);
      break;
    case 'session.json':
    case 'resume.json': {
      const proof = data.fileProof;
      delete data.fileProof;
      const unsigned = JSON.stringify(data);
      data = JSON.parse(unsigned, (k, v) => k === 'fileRoots' && Array.isArray(v) ? v.map(move) : k === 'url' ? moved(v, oldUrl, newUrl) : v);
      if (JSON.stringify(data) === unsigned) return;
      // Preserve §342's trust boundary. Only a previously valid session can carry grants across the move.
      const keyFile = path.join(path.dirname(file), 'local-file-session.key');
      if (typeof proof === 'string' && stat(keyFile)?.isFile()) {
        const key = fs.readFileSync(keyFile);
        const mac = s => require('node:crypto').createHmac('sha256', key).update(s).digest('hex');
        if (key.length === 32 && mac(unsigned) === proof) data.fileProof = mac(JSON.stringify(data));
      }
      break;
    }
  }
  const after = JSON.stringify(data);
  if (before !== after) fs.writeFileSync(file, after);
}

function clone(old, dest, stage) {
  let count = 0;
  const stores = [];
  fs.cpSync(old, stage, { recursive: true, mode: fs.constants.COPYFILE_FICLONE, filter(source) {
    if (source === old) return true;
    const name = path.basename(source), rel = path.relative(old, source);
    if (name.startsWith('Singleton') || CACHES.has(name) || [MARKER, STAGE, 'mcp.json', 'mcp.sock'].includes(rel)) return false;
    const item = fs.lstatSync(source);
    if (item.isDirectory()) return true;
    if (!item.isFile()) return false; // never follow links into the source or copy live sockets
    if (name.endsWith('.json')) stores.push(rel);
    count++;
    return true;
  } });
  for (const rel of stores) relocate(path.join(stage, rel), rel, old, dest);
  return count;
}

function copyTokens(home) {
  const from = path.join(home, '.config', 'dot', 'mcp'), parent = path.join(home, '.config', 'epoch');
  const to = path.join(parent, 'mcp');
  if (stat(to) || !stat(from)?.isDirectory()) return;
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const stage = fs.mkdtempSync(path.join(parent, '.mcp-'));
  try {
    fs.cpSync(from, stage, { recursive: true, mode: fs.constants.COPYFILE_FICLONE, filter: f => !fs.lstatSync(f).isSymbolicLink() });
    fs.renameSync(stage, to);
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

function port({ app, home, bundle, security }) {
  try {
    const dest = app.getPath('userData'), marker = path.join(dest, MARKER);
    if (stat(marker)) return;
    const old = path.join(app.getPath('appData'), 'Dot');
    if (dest !== path.join(app.getPath('appData'), app.getName()) || dest === old) return failed;
    fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
    if (!stat(dest).isDirectory()) return failed;
    const stage = path.join(dest, STAGE), files = path.join(stage, 'files'), ready = path.join(stage, 'ready');
    if (stat(stage) && !stat(stage).isDirectory()) return failed;
    // Once ready exists the copy is complete. An interrupted promotion resumes without asking for the key again.
    if (!stat(ready)) {
      if (!isDot(old) || fs.readdirSync(dest).some(ownsData)) {
        fs.writeFileSync(marker, record(0), { mode: 0o600, flag: 'wx' });
        return;
      }
      if (liveLock(old)) return running;
      if (!cloneKey(app.getName(), bundle, security)) return refused;
      if (liveLock(old)) return running;
      fs.rmSync(stage, { recursive: true, force: true });
      fs.mkdirSync(stage, { mode: 0o700 });
      const count = clone(old, dest, files);
      if (liveLock(old)) return running;
      copyTokens(home);
      fs.writeFileSync(ready, record(count), { mode: 0o600, flag: 'wx' });
    }
    if (!stat(ready).isFile() || !stat(files)?.isDirectory()) return failed;
    for (const name of fs.readdirSync(files)) {
      const target = path.join(dest, name);
      if (stat(target)) {
        if (ownsData(name)) return failed;
        // Only Chromium startup files can collide. Preserve the running instance's Singleton* lock.
        fs.renameSync(target, path.join(fs.mkdtempSync(path.join(stage, 'startup-')), name));
      }
      fs.renameSync(path.join(files, name), target);
    }
    fs.renameSync(ready, marker);
    try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
  } catch { return failed; }
}

function startup(app, test, platform = process.platform) {
  if (test || platform !== 'darwin' || !app.isPackaged) return;
  return port({ app, home: require('node:os').homedir(), bundle: path.resolve(process.execPath, '../../..'),
    security: require('node:child_process').spawnSync });
}
// The owner may start fresh and leave Dot's data where it is, unless a finished copy is already moving into place.
function canSkip(app, issue) { return issue !== running && !stat(path.join(app.getPath('userData'), STAGE, 'ready')); }
function skip(app) {
  const dest = app.getPath('userData');
  fs.rmSync(path.join(dest, STAGE), { recursive: true, force: true });
  fs.writeFileSync(path.join(dest, MARKER), record(0), { mode: 0o600 });
}
module.exports = { startup, port, moved, canSkip, skip };

if (require.main === module) {
  const assert = require('node:assert/strict'), crypto = require('node:crypto');
  const tmp = fs.mkdtempSync(path.join(__dirname, '.port-check-'));
  const put = (file, value = '') => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const get = file => fs.readFileSync(file, 'utf8');
  function fixture(id) {
    const home = path.join(tmp, id), name = 'Epoch Browser', appData = path.join(home, 'Application Support');
    const dest = path.join(appData, name), old = path.join(appData, 'Dot'), marker = path.join(dest, MARKER);
    const app = { getPath: key => ({ appData, userData: dest })[key], getName: () => name, isPackaged: true };
    const bundle = path.join(home, name + '.app'), key = crypto.randomBytes(16).toString('base64');
    let calls = 0, stdinOnly = false;
    function security(cmd, args, { input }) {
      calls++;
      if (cmd !== '/usr/bin/security' || args.some(a => a.includes(key))) return { status: 1 };
      if (calls === 2) {
        stdinOnly = JSON.stringify(args) === '["-i"]' && input === 'add-generic-password -U -s "' + name +
          ' Safe Storage" -a "' + name + ' Key" -T "' + bundle + '" -w "' + key + '"\n';
        return { status: stdinOnly ? 0 : 1 };
      }
      const product = calls === 1 ? 'Dot' : name;
      if (input || args.join('|') !== 'find-generic-password|-s|' + product + ' Safe Storage|-a|' + product + ' Key|-w') return { status: 1 };
      return { status: 0, stdout: Buffer.from(key + '\n') };
    }
    return { app, old, dest, home, marker, calls: () => calls, run: (runner = security) => port({ app, home, bundle, security: runner }),
      checked: () => stdinOnly && calls === 3 && !fs.readdirSync(home, { recursive: true }).some(rel => {
        const f = path.join(home, rel);
        return stat(f).isFile() && get(f).includes(key);
      }) };
  }
  try {
    const untouched = { getPath() { throw Error('unexpected path'); }, isPackaged: true };
    assert.equal(startup(untouched, true, 'darwin'), undefined);
    assert.equal(startup(untouched, false, 'win32'), undefined);
    assert.equal(startup({ ...untouched, isPackaged: false }, false, 'darwin'), undefined);
    const absent = fixture('absent');
    assert.equal(absent.run(), undefined);
    assert.equal(JSON.parse(get(absent.marker)).count, 0);
    put(path.join(absent.old, 'keys.bin'));
    assert.equal(absent.run(), undefined);
    assert.equal(absent.calls(), 0);
    for (const name of ['profiles.json', 'Profiles/default/settings.json', 'keys.bin', 'Shared/settings.json', 'Partitions/space-home/Cookies']) {
      const existing = fixture(name);
      put(path.join(existing.old, name), 'source'); put(path.join(existing.dest, name), 'existing');
      assert.equal(existing.run(), undefined);
      assert.equal(existing.calls(), 0);
      assert.equal(get(path.join(existing.dest, name)), 'existing');
      assert.equal(JSON.parse(get(existing.marker)).count, 0);
    }
    const blocked = fixture('busy');
    put(path.join(blocked.old, 'Profiles/default/vault.bin'));
    fs.symlinkSync('test-host-' + process.pid, path.join(blocked.old, 'SingletonLock'));
    assert.equal(blocked.run(), running); assert.equal(blocked.calls(), 0);
    assert.ok(!stat(blocked.marker) && !stat(path.join(blocked.dest, 'Profiles')));
    fs.unlinkSync(path.join(blocked.old, 'SingletonLock'));
    for (const deny of [() => ({ status: 1 }), () => { throw Error('cancelled'); },
      (_cmd, args) => ({ status: args[0] === '-i' ? 1 : 0, stdout: crypto.randomBytes(12).toString('hex') })]) {
      assert.equal(blocked.run(deny), refused);
      assert.ok(!stat(blocked.marker) && !stat(path.join(blocked.dest, 'Profiles')));
    }
    assert.ok(canSkip(blocked.app, refused) && canSkip(blocked.app, failed) && !canSkip(blocked.app, running));
    skip(blocked.app); const asked = blocked.calls();
    assert.equal(blocked.run(), undefined, 'starting without the data settles the question');
    assert.equal(blocked.calls(), asked); assert.ok(stat(path.join(blocked.old, 'Profiles/default/vault.bin')));
    const other = fixture('another-dot');
    put(path.join(other.old, 'config.json'), '{}'); put(path.join(other.old, 'Partitions/main/Cookies'));
    assert.equal(other.run(), undefined, 'a folder of the same name from another program is left alone');
    assert.equal(other.calls(), 0); assert.equal(JSON.parse(get(other.marker)).count, 0);
    const good = fixture('happy'), { old, dest, home, marker } = good;
    const profile = 'Profiles/default/', src = f => path.join(old, f), copy = f => path.join(dest, f);
    put(src('Local State'), 'cloned'); put(copy('Local State'), 'startup');
    put(src('Partitions/p-default-work/Cookies'), 'cookie'); put(src(profile + 'vault.bin'), 'sealed');
    put(src(profile + 'downloads.json'), { items: [{ path: src('a') }, { path: old + 'Next/b' }] });
    put(src('Shared/settings.json'), { downloads: { dir: src('out') } });
    put(src('Shared/plugins/example/.unpacked.json'), { path: src('plugin') });
    put(src(profile + 'extensions.json'), { items: [{ path: src('ext') }] });
    put(src(profile + 'mcp-agents.json'), { agents: [{ folders: [src('approved')] }] });
    put(src(profile + 'docs/note.json'), { path: src('literal') });
    const data = { v: 1, tabs: [{ url: pathToFileURL(src('folder/a')).href, fileRoots: [src('folder')] }] };
    const proofKey = crypto.randomBytes(16).toString('hex');
    const mac = d => crypto.createHmac('sha256', proofKey).update(JSON.stringify(d)).digest('hex');
    for (const p of [profile, 'Profiles/other/']) {
      put(src(p + 'local-file-session.key'), proofKey);
      put(src(p + 'session.json'), { ...data, fileProof: p === profile ? mac(data) : 'invalid' });
    }
    fs.symlinkSync('test-host-999999', src('SingletonLock'));
    for (const cache of CACHES) put(src('Partitions/p-default-work/' + cache + '/junk'));
    put(src('SingletonCookie')); put(src('SingletonSocket')); put(copy('SingletonCookie'), 'own');
    const token = name => path.join(home, '.config', name, 'mcp', 'fixture.token');
    put(token('dot'), 'fixture');
    assert.equal(good.run(), undefined); assert.ok(good.checked());
    const mark = JSON.parse(get(marker));
    assert.deepEqual(Object.keys(mark), ['date', 'count']); assert.ok(Date.parse(mark.date)); assert.equal(mark.count, 13);
    assert.equal(get(token('epoch')), 'fixture'); assert.equal(get(copy('Local State')), 'cloned');
    assert.equal(get(copy('Partitions/p-default-work/Cookies')), 'cookie');
    assert.equal(get(copy(profile + 'vault.bin')), 'sealed');
    for (const cache of CACHES) assert.ok(!stat(copy('Partitions/p-default-work/' + cache)));
    assert.ok(!stat(copy('SingletonLock')) && !stat(copy('SingletonSocket'))); assert.equal(get(copy('SingletonCookie')), 'own');
    for (const name of [profile + 'downloads.json', 'Shared/settings.json', 'Shared/plugins/example/.unpacked.json', profile + 'extensions.json', profile + 'mcp-agents.json']) {
      assert.equal(get(copy(name)), get(src(name)).replaceAll(old + '/', dest + '/'));
    }
    assert.equal(get(copy(profile + 'docs/note.json')), get(src(profile + 'docs/note.json')));
    const changed = JSON.parse(get(copy(profile + 'session.json'))), proof = changed.fileProof;
    delete changed.fileProof; assert.equal(proof, mac(changed)); assert.equal(changed.tabs[0].url, pathToFileURL(copy('folder/a')).href);
    assert.equal(JSON.parse(get(copy('Profiles/other/session.json'))).fileProof, undefined);
    put(copy(profile + 'vault.bin'), 'new'); assert.equal(good.run(), undefined);
    assert.equal(get(src(profile + 'vault.bin')), 'sealed'); assert.equal(get(copy(profile + 'vault.bin')), 'new');
    // A second launch can finish moving the staged tree even when a profile already moved.
    const interrupted = fixture('interrupted'), stage = path.join(interrupted.dest, STAGE);
    put(path.join(interrupted.dest, 'Profiles/default/settings.json'), 'installed');
    put(path.join(stage, 'files/Shared/settings.json'), 'remaining');
    put(path.join(stage, 'ready'), record(2));
    assert.ok(!canSkip(interrupted.app, failed), 'a finished copy is never thrown away');
    assert.equal(interrupted.run(), undefined);
    assert.equal(interrupted.calls(), 0);
    assert.equal(get(path.join(interrupted.dest, 'Profiles/default/settings.json')), 'installed');
    assert.equal(get(path.join(interrupted.dest, 'Shared/settings.json')), 'remaining');
    assert.equal(JSON.parse(get(interrupted.marker)).count, 2);
    assert.ok(!stat(stage));
    const separate = fixture('tokens');
    put(path.join(separate.old, 'keys.bin'));
    for (const name of ['dot', 'epoch']) put(path.join(separate.home, '.config', name, 'mcp', 'test'), name);
    assert.equal(separate.run(), undefined); assert.equal(get(path.join(separate.home, '.config', 'epoch/mcp/test')), 'epoch');
    console.log('macOS port self-check ok');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
