// The one-time, zero-loss move of the pass-3/pass-4 data at the userData root into the first profile (Profiles/default):
// stage copies, verify them (hash, parse, decrypt), commit with one atomic rename (the committed profile.json is the
// marker), then move the originals into a dated backup folder. Idempotent and crash-safe. Main process, no Electron.
// OWNER: PROFILES-CORE builder (pass 4.5). Contract: ARCHITECTURE.md 17.5. Self-check: node migrate.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { writePrivate } = require('./store');
const { PROFILES_DIRNAME, SHARED_DIRNAME, PLUGINS_DIRNAME } = require('./paths');

/** Profile-scoped stores pass 3/4 wrote at the root: copied into Profiles/default, originals moved to the backup. */
const LEGACY_FILES = Object.freeze(['session.json', 'settings.json', 'history.json', 'zoom.json', 'permissions.json',
  'bookmarks.json', 'chats.bin', 'vault.bin', 'mcp-agents.json']);
/** Shared stores: stay at the root, never touched. */
const SHARED_FILES = Object.freeze(['keys.bin', 'key-meta.json', 'models.json', 'usage.json', 'usage-caps.json']);
/** The pass-3/4 spaces: the migrated profile keeps them as space ids, with their partitions (persist:space-<id>). */
const LEGACY_SPACES = Object.freeze(['home', 'work', 'personal', 'studio']);
const BACKUP_PREFIX = 'Backup-4.5-';
const CRASH_POINTS = Object.freeze(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']); // stage, verify, describe, commit, registry, cleanup

const DEFAULT_ID = 'default';
const FIRST_COLOR = '#ff6a2b'; // profiles.PALETTE[0]
const STAGING = '.default.staging';
const ID_RE = /^(default|[a-z0-9]{8})$/;
const BACKUP_RE = /^Backup-4\.5-\d{8}-\d{6}$/;
const DECRYPT_MS = 20000; // a Keychain prompt nobody answers must not hold the launch forever: it counts as locked

class Crash extends Error {} // self-checks only: stands for the process dying at a crash point

const rawJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };
const parses = f => { try { JSON.parse(fs.readFileSync(f, 'utf8')); return true; } catch { return false; } };
const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const two = n => String(n).padStart(2, '0');
/** Local YYYYMMDD-HHMMSS. */
function stampOf(now) {
  const d = new Date(now);
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}
const withTimeout = p => { let t; return Promise.race([p, new Promise((_, rej) => { t = setTimeout(rej, DECRYPT_MS, new Error('timeout')); })]).finally(() => clearTimeout(t)); };

/**
 * Committed profiles: a folder Profiles/<id> (never a dot-folder: staging and broken copies start with '.') whose
 * profile.json parses with that id. A default folder whose profile.json was damaged later but which still holds a
 * profile's data counts too (only ever made by renaming a complete staging folder in), so it is never migrated over.
 */
function committed(pdir) {
  let names = [];
  try { names = fs.readdirSync(pdir, { withFileTypes: true }).filter(d => d.isDirectory() && ID_RE.test(d.name)).map(d => d.name); } catch {}
  const out = [];
  for (const id of names) {
    const dir = path.join(pdir, id), meta = rawJson(path.join(dir, 'profile.json'));
    if (meta && typeof meta === 'object' && meta.id === id) out.push({ id, meta });
    else if ([...LEGACY_FILES, 'spaces.json'].some(f => isFile(path.join(dir, f)))) out.push({ id, meta: null });
  }
  return out;
}

/** profiles.json as migrate writes it; profiles.js rebuilds it when lost. */
function writeRegistry(root, ids, crashAt) {
  const file = path.join(root, 'profiles.json'), data = JSON.stringify({ v: 1, order: ids, last: ids[0], trash: [] });
  if (crashAt === 'C5') { fs.writeFileSync(file + '.tmp', data.slice(0, 10)); throw new Crash('C5'); } // dies mid-write
  writePrivate(file, data);
}

/** Step 8: move each copied original into the backup, once. A tampered profile.json can never name another file. */
function cleanup(root, migrated, crashAt) {
  if (!migrated || typeof migrated.backup !== 'string' || !BACKUP_RE.test(migrated.backup) || !Array.isArray(migrated.files)) return 0;
  const files = migrated.files.filter(f => LEGACY_FILES.includes(f));
  const todo = files.filter(f => isFile(path.join(root, f)) && !fs.existsSync(path.join(root, migrated.backup, f)));
  if (!todo.length) return 0;
  fs.mkdirSync(path.join(root, migrated.backup), { recursive: true });
  todo.forEach((f, i) => {
    fs.renameSync(path.join(root, f), path.join(root, migrated.backup, f)); // same folder tree, same volume: atomic per file
    if (i === 0 && crashAt === 'C6') throw new Crash('C6');
  });
  return todo.length;
}

/** Step 7: the one atomic rename. A Profiles/default that is not a committed profile is moved aside, never deleted. */
function commit(pdir, staging, stamp) {
  const dflt = path.join(pdir, DEFAULT_ID);
  if (fs.existsSync(dflt)) {
    let aside = path.join(pdir, `.default.broken-${stamp}`);
    for (let n = 2; fs.existsSync(aside); n++) aside = path.join(pdir, `.default.broken-${stamp}-${n}`);
    fs.renameSync(dflt, aside);
  }
  fs.renameSync(staging, dflt);
}

/** The outcome of decrypting a staged .bin copy: 'ok', 'locked' (the Keychain said no) or 'unreadable'. Never throws. */
async function decryptOutcome(safe, file) {
  if (!safe) return 'locked';
  try {
    if (!(await withTimeout(Promise.resolve(safe.isAsyncEncryptionAvailable())))) return 'locked';
    JSON.parse((await withTimeout(safe.decryptStringAsync(fs.readFileSync(file)))).result);
    return 'ok';
  } catch {}
  try { // a Keychain that round-trips now means the file itself is bad; one that does not is only locked
    if ((await withTimeout(safe.decryptStringAsync(await withTimeout(safe.encryptStringAsync('dot'))))).result === 'dot') return 'unreadable';
  } catch {}
  return 'locked';
}

function sharedSettings(root, legacySettings) {
  const shared = path.join(root, SHARED_DIRNAME, 'settings.json');
  if (fs.existsSync(shared) || !legacySettings) return;
  const s = rawJson(legacySettings), d = s && typeof s === 'object' ? s.downloads : null;
  const dir = d && typeof d === 'object' ? d.dir : null;
  if (typeof dir !== 'string' || dir.length > 1024 || dir.includes('\0') || (dir !== '' && !path.isAbsolute(dir))) return;
  writePrivate(shared, JSON.stringify({ v: 1, downloads: { dir } }));
}

async function migrate(root, { safe, now = Date.now(), crashAt } = {}) {
  const pdir = path.join(root, PROFILES_DIRNAME), staging = path.join(pdir, STAGING);
  const crash = point => { if (crashAt === point) throw new Crash(point); };
  const plugins = path.join(root, SHARED_DIRNAME, PLUGINS_DIRNAME);

  // 1. Already done: finish an interrupted cleanup, make sure the registry and Shared/plugins exist, change nothing else.
  const done = committed(pdir);
  if (done.length) {
    let moved = 0, last = null;
    for (const c of done) if (c.meta && c.meta.migrated) { moved += cleanup(root, c.meta.migrated, crashAt); last = c.meta.migrated; }
    if (!fs.existsSync(path.join(root, 'profiles.json'))) writeRegistry(root, done.map(c => c.id).sort((a, b) => (a === DEFAULT_ID ? -1 : b === DEFAULT_ID ? 1 : a < b ? -1 : 1)));
    fs.mkdirSync(plugins, { recursive: true });
    return moved ? { ok: true, state: 'migrated', backup: last.backup, files: last.files.filter(f => LEGACY_FILES.includes(f)) } : { ok: true, state: 'done' };
  }

  // 2. Detect pass-3/4 data at the root.
  const present = LEGACY_FILES.filter(f => isFile(path.join(root, f)));
  const legacy = present.length > 0 || LEGACY_SPACES.some(s => isDir(path.join(root, 'Partitions', 'space-' + s)));
  const stamp = stampOf(now);
  const meta = extra => JSON.stringify({ v: 1, id: DEFAULT_ID, name: 'main', color: FIRST_COLOR, locked: false, createdAt: now, ...extra });

  // 3. Fresh install: one profile with one space.
  if (!legacy) {
    fs.rmSync(staging, { recursive: true, force: true }); // only ever copies or an unfinished fresh profile
    fs.mkdirSync(staging, { recursive: true });
    writePrivate(path.join(staging, 'profile.json'), meta({}));
    writePrivate(path.join(staging, 'spaces.json'), JSON.stringify({ v: 1, spaces: [{ id: 'home', name: 'home' }] }));
    commit(pdir, staging, stamp);
    fs.mkdirSync(plugins, { recursive: true });
    writeRegistry(root, [DEFAULT_ID]);
    return { ok: true, state: 'fresh' };
  }

  // 4. Stage (C1): copies only; the root is only read.
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  present.forEach((f, i) => {
    fs.copyFileSync(path.join(root, f), path.join(staging, f), fs.constants.COPYFILE_EXCL);
    fs.chmodSync(path.join(staging, f), 0o600);
    if (i === 0) crash('C1');
  });
  crash('C1');

  // 5. Verify (C2): same size and bytes; a JSON copy parses exactly when its original does; a .bin copy is decrypted,
  // and the outcome only goes into notes (the bytes are identical, so a Keychain refusal never blocks or overwrites).
  const notes = {};
  for (const [i, f] of present.entries()) {
    const a = path.join(root, f), b = path.join(staging, f);
    const same = fs.statSync(a).size === fs.statSync(b).size && sha(a) === sha(b) && (!f.endsWith('.json') || parses(a) === parses(b));
    if (!same) { fs.rmSync(staging, { recursive: true, force: true }); return { ok: false, error: 'verify', message: f }; }
    if (f.endsWith('.bin')) notes[f] = await decryptOutcome(safe, b);
    if (i === 0) crash('C2');
  }
  crash('C2');

  // 6. Describe (C3): the marker-to-be, the four legacy spaces, the shared folder.
  const backup = BACKUP_PREFIX + stamp;
  writePrivate(path.join(staging, 'profile.json'), meta({ migrated: { at: now, backup, files: present } }));
  crash('C3');
  writePrivate(path.join(staging, 'spaces.json'), JSON.stringify({ v: 1, spaces: LEGACY_SPACES.map(id => ({ id, name: id })) }));
  fs.mkdirSync(plugins, { recursive: true });
  sharedSettings(root, present.includes('settings.json') ? path.join(root, 'settings.json') : null);

  // 7. Commit (C4), then the registry (C5; not critical, rebuilt when missing).
  commit(pdir, staging, stamp);
  crash('C4');
  writeRegistry(root, [DEFAULT_ID], crashAt);

  // 8. Cleanup (C6): the originals into the dated backup. Nothing is ever deleted; partitions are never moved.
  cleanup(root, { backup, files: present }, crashAt);
  return { ok: true, state: 'migrated', backup, files: present, notes };
}

/**
 * @param {string} root userData
 * @param {{ safe?: object, now?: number, crashAt?: string, isTest?: boolean }} [opts] safe: Electron's safeStorage
 * @returns {Promise<{ok:true, state:'done'|'fresh'|'migrated', backup?:string, files?:string[], notes?:object}
 *   | {ok:false, error:string, message:string}>}  never rejects
 */
async function run(root, opts = {}) {
  try { return await migrate(root, opts); }
  catch (e) {
    if (e instanceof Crash) return { ok: false, error: 'crash', message: e.message };
    return { ok: false, error: 'internal', message: String((e && (e.code || e.message)) || e) };
  }
}

module.exports = { LEGACY_FILES, SHARED_FILES, LEGACY_SPACES, BACKUP_PREFIX, CRASH_POINTS, run, stampOf };

// node migrate.js : 17.5.5 over temp fixture folders with a fake safeStorage (never the real Keychain).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const NOW = new Date(2026, 9, 24, 9, 5, 7).getTime(), STAMP = '20261024-090507';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-migrate-'));
  const fakeSafe = (works = true) => ({
    isAsyncEncryptionAvailable: async () => works,
    encryptStringAsync: async s => { if (!works) throw new Error('locked'); return Buffer.from('enc:' + s); },
    decryptStringAsync: async b => { const t = Buffer.from(b).toString(); if (!works || !t.startsWith('enc:')) throw new Error('no'); return { result: t.slice(4) }; }
  });
  const sealed = obj => Buffer.from('enc:' + JSON.stringify(obj));
  /** relative path -> 'dir' | sha256 + mode, for "same tree, same bytes". */
  const tree = dir => {
    const out = {};
    const walk = rel => {
      for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
        const r = path.join(rel, d.name);
        if (d.isDirectory()) { out[r] = 'dir'; walk(r); }
        else out[r] = sha(path.join(dir, r)) + ':' + (fs.statSync(path.join(dir, r)).mode & 0o777).toString(8);
      }
    };
    walk('');
    return out;
  };
  let n = 0;
  const fixture = kind => {
    const root = path.join(tmp, `${kind}-${++n}`);
    fs.mkdirSync(path.join(root, 'Partitions', 'space-home'), { recursive: true });
    fs.mkdirSync(path.join(root, 'Partitions', 'space-work'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Partitions', 'space-work', 'Cookies'), 'cookie-bytes');
    fs.mkdirSync(path.join(root, 'downloads-staging'));
    const w = (f, d) => fs.writeFileSync(path.join(root, f), typeof d === 'string' || Buffer.isBuffer(d) ? d : JSON.stringify(d), { mode: 0o600 });
    w('session.json', { v: 2, current: 'work', spaces: { work: { tabs: [{ url: 'https://w.example/', active: true }] } } });
    w('settings.json', { v: 1, search: 'kagi', downloads: { dir: '/Users/someone/Desktop' } });
    w('history.json', { v: 1, entries: [{ url: 'https://h.example/', title: 'H', space: 'home', at: 1 }] });
    w('zoom.json', { v: 1, hosts: { 'z.example': 1.1 } });
    w('permissions.json', { v: 1, origins: {} });
    w('keys.bin', sealed({ anthropic: 'sk-ant-test-fixture' }));
    w('history.json.bad', 'old damaged copy');
    w('Local State', '{}');
    if (kind === 'pass4') {
      w('bookmarks.json', '{"v":1,"items":[');              // corrupt: carried over byte for byte
      w('chats.bin', Buffer.from('not sealed: ' + 'x'.repeat(48))); // undecryptable
      w('vault.bin', sealed({ v: 1, logins: [] }));
      w('mcp-agents.json', { v: 1, agents: [] });
      w('key-meta.json', { v: 1, slots: {} }); w('models.json', {}); w('usage.json', { v: 1 }); w('usage-caps.json', {});
    }
    return root;
  };
  (async () => {
    try {
      // fresh install
      let root = path.join(tmp, 'fresh'); fs.mkdirSync(root);
      let r = await run(root, { safe: fakeSafe(), now: NOW });
      assert.deepEqual(r, { ok: true, state: 'fresh' });
      assert.deepEqual(rawJson(path.join(root, 'Profiles', 'default', 'profile.json')), { v: 1, id: 'default', name: 'main', color: FIRST_COLOR, locked: false, createdAt: NOW });
      assert.deepEqual(rawJson(path.join(root, 'Profiles', 'default', 'spaces.json')), { v: 1, spaces: [{ id: 'home', name: 'home' }] });
      assert.ok(isDir(path.join(root, 'Shared', 'plugins')));
      assert.deepEqual(rawJson(path.join(root, 'profiles.json')), { v: 1, order: ['default'], last: 'default', trash: [] });
      let before = tree(root);
      assert.deepEqual(await run(root, { safe: fakeSafe(), now: NOW + 1 }), { ok: true, state: 'done' });
      assert.deepEqual(tree(root), before, 'a second run changes nothing');

      for (const kind of ['pass3', 'pass4']) {
        root = fixture(kind);
        const orig = tree(root);
        const files = LEGACY_FILES.filter(f => isFile(path.join(root, f)));
        const hashes = Object.fromEntries(files.map(f => [f, sha(path.join(root, f))]));
        const err = process.stderr.write; process.stderr.write = () => true;
        try { r = await run(root, { safe: fakeSafe(), now: NOW }); } finally { process.stderr.write = err; }
        assert.equal(r.ok && r.state, 'migrated', JSON.stringify(r));
        assert.equal(r.backup, BACKUP_PREFIX + STAMP); assert.deepEqual(r.files, files);
        const D = path.join(root, 'Profiles', 'default'), B = path.join(root, r.backup);
        for (const f of files) {
          assert.equal(sha(path.join(D, f)), hashes[f], `${f} copied byte for byte`);
          assert.equal(fs.statSync(path.join(D, f)).mode & 0o777, 0o600);
          assert.equal(sha(path.join(B, f)), hashes[f], `${f} original kept in the backup`);
          assert.ok(!fs.existsSync(path.join(root, f)), `${f} left the root`);
        }
        const meta = rawJson(path.join(D, 'profile.json'));
        assert.deepEqual(meta, { v: 1, id: 'default', name: 'main', color: FIRST_COLOR, locked: false, createdAt: NOW, migrated: { at: NOW, backup: r.backup, files } });
        assert.deepEqual(rawJson(path.join(D, 'spaces.json')).spaces.map(s => s.id), [...LEGACY_SPACES]);
        assert.deepEqual(rawJson(path.join(root, 'Shared', 'settings.json')), { v: 1, downloads: { dir: '/Users/someone/Desktop' } });
        // shared files, partitions and everything else at the root are untouched
        const now = tree(root);
        for (const [rel, h] of Object.entries(orig)) if (!LEGACY_FILES.includes(rel)) assert.equal(now[rel], h, `${rel} untouched`);
        // nothing lost: every original file's bytes are still somewhere
        const all = new Set(Object.values(now).map(h => h.split(':')[0]));
        for (const [rel, h] of Object.entries(orig)) if (h !== 'dir') assert.ok(all.has(h.split(':')[0]), `${rel} survives`);
        if (kind === 'pass4') {
          assert.deepEqual(r.notes, { 'chats.bin': 'unreadable', 'vault.bin': 'ok' });
          assert.equal(fs.readFileSync(path.join(D, 'bookmarks.json'), 'utf8'), '{"v":1,"items":[', 'a corrupt JSON goes across as it is');
        } else assert.deepEqual(r.notes, {});
        // a second run is done and changes nothing; a root file an older build writes later is left alone
        before = tree(root);
        assert.deepEqual(await run(root, { safe: fakeSafe(), now: NOW + 5000 }), { ok: true, state: 'done' });
        assert.deepEqual(tree(root), before);
        fs.writeFileSync(path.join(root, 'settings.json'), '{"v":1,"written":"by pass 4 later"}');
        fs.writeFileSync(path.join(root, 'bookmarks.json'), '{"v":1,"items":[]}');
        before = tree(root);
        assert.deepEqual(await run(root, { safe: fakeSafe(), now: NOW + 9000 }), { ok: true, state: 'done' });
        assert.deepEqual(tree(root), before, 'never migrates twice');

        // a crash at every point, then a rerun: exactly the crash-free tree
        const want = (() => { const x = fixture(kind); return x; })();
        process.stderr.write = () => true;
        try { await run(want, { safe: fakeSafe(), now: NOW }); } finally { process.stderr.write = err; }
        const wantTree = tree(want);
        for (const point of CRASH_POINTS) {
          const x = fixture(kind);
          process.stderr.write = () => true;
          let c, again;
          try { c = await run(x, { safe: fakeSafe(), now: NOW, crashAt: point }); again = await run(x, { safe: fakeSafe(), now: NOW }); }
          finally { process.stderr.write = err; }
          assert.deepEqual(c, { ok: false, error: 'crash', message: point }, point);
          assert.ok(again.ok && (again.state === 'migrated' || again.state === 'done'), `${point}: ${JSON.stringify(again)}`);
          const got = tree(x);
          assert.deepEqual(got, wantTree, `${point}: same tree and bytes after the rerun`);
          assert.deepEqual(await run(x, { safe: fakeSafe(), now: NOW }), { ok: true, state: 'done' }, `${point}: then done`);
        }
      }

      // a locked Keychain only goes into notes: the migration still happens, byte for byte
      root = fixture('pass4');
      r = await run(root, { safe: fakeSafe(false), now: NOW });
      assert.equal(r.state, 'migrated'); assert.deepEqual(r.notes, { 'chats.bin': 'locked', 'vault.bin': 'locked' });
      r = await (async () => { const x = fixture('pass4'); return run(x, { now: NOW }); })(); // no safeStorage at all
      assert.equal(r.state, 'migrated');

      // a verify mismatch (an original changed between copy and check) leaves the root untouched
      root = fixture('pass4');
      const tampered = { ...fakeSafe(), decryptStringAsync: async b => { fs.appendFileSync(path.join(root, 'mcp-agents.json'), ' '); return fakeSafe().decryptStringAsync(b); } };
      const pre = tree(root);
      r = await run(root, { safe: tampered, now: NOW });
      assert.deepEqual(r, { ok: false, error: 'verify', message: 'mcp-agents.json' });
      const post = tree(root);
      delete pre['mcp-agents.json']; delete post['mcp-agents.json'];
      delete post.Profiles; delete post['Shared']; delete post[path.join('Shared', 'plugins')];
      assert.deepEqual(post, pre, 'only the file we changed differs');
      assert.ok(!fs.existsSync(path.join(root, 'Profiles', 'default')) && !fs.existsSync(path.join(root, 'Profiles', STAGING)));

      // a Profiles/default without a profile.json or any data is moved aside, never deleted; one with data is kept
      root = fixture('pass3');
      fs.mkdirSync(path.join(root, 'Profiles', 'default'), { recursive: true }); fs.writeFileSync(path.join(root, 'Profiles', 'default', 'junk'), 'x');
      r = await run(root, { safe: fakeSafe(), now: NOW });
      assert.equal(r.state, 'migrated');
      assert.equal(fs.readFileSync(path.join(root, 'Profiles', `.default.broken-${STAMP}`, 'junk'), 'utf8'), 'x');
      fs.writeFileSync(path.join(root, 'Profiles', 'default', 'profile.json'), '{damaged');
      fs.writeFileSync(path.join(root, 'session.json'), '{"v":2}'); // an older build again
      before = tree(root);
      assert.deepEqual(await run(root, { safe: fakeSafe(), now: NOW }), { ok: true, state: 'done' });
      assert.deepEqual(tree(root), before, 'a committed profile with a damaged profile.json is never migrated over');

      // a partitions-only pass-3 install still becomes the default profile with the four spaces
      root = path.join(tmp, 'parts'); fs.mkdirSync(path.join(root, 'Partitions', 'space-studio'), { recursive: true });
      r = await run(root, { safe: fakeSafe(), now: NOW });
      assert.deepEqual([r.state, r.files], ['migrated', []]);
      assert.deepEqual(rawJson(path.join(root, 'Profiles', 'default', 'spaces.json')).spaces.length, 4);
      assert.ok(isDir(path.join(root, 'Partitions', 'space-studio')), 'partitions never move');
      // a tampered profile.json can never make cleanup move another file
      root = fixture('pass3');
      await run(root, { safe: fakeSafe(), now: NOW, crashAt: 'C5' });
      const pj = path.join(root, 'Profiles', 'default', 'profile.json'), m = rawJson(pj);
      m.migrated.files.push('keys.bin', '../outside'); m.migrated.backup = '../../evil';
      fs.writeFileSync(pj, JSON.stringify(m));
      await run(root, { safe: fakeSafe(), now: NOW });
      assert.ok(isFile(path.join(root, 'keys.bin')) && isFile(path.join(root, 'session.json')), 'nothing moved on a bad backup name');
      assert.ok(!fs.existsSync(path.join(root, '..', 'evil')));
      // never throws
      assert.equal((await run(path.join(tmp, 'missing', '\0bad'))).ok, false);
      console.log('migrate self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
