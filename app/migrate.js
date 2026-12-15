// The one-time, zero-loss move of the pass-3/pass-4 data at the userData root into the first profile (Profiles/default):
// stage copies, verify them (size, hash, parse), commit with one atomic rename (the committed profile.json is the
// marker), then move the originals into a dated backup folder. Idempotent and crash-safe; one run at a time (a lock
// file); after the commit a launch never fails. Data an older Epoch writes at the root later is noticed: an original it
// changed before the cleanup is carried into the profile, anything else goes to a dated "late" folder and the owner is
// told. Main process, no Electron.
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
const LATE_PREFIX = 'Backup-4.5-late-';
const LOCK = '.migrate.lock';
const LOCK_STALE_MS = 10 * 60 * 1000; // a lock older than this, or whose process is gone, was left by a crash

class Crash extends Error {} // self-checks only: stands for the process dying at a crash point

const rawJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };
const parses = f => { try { JSON.parse(fs.readFileSync(f, 'utf8')); return true; } catch { return false; } };
const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
// An unreadable original still identifies an upgrade; staging and cleanup leave that original untouched.
const hasLegacy = root => LEGACY_FILES.some(f => isFile(path.join(root, f))) || LEGACY_SPACES.some(s => isDir(path.join(root, 'Partitions', 'space-' + s)));
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const two = n => String(n).padStart(2, '0');
/** Local YYYYMMDD-HHMMSS. */
function stampOf(now) {
  const d = new Date(now);
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}
const readable = f => { try { fs.closeSync(fs.openSync(f, 'r')); return true; } catch { return false; } };
const push = (notes, k, v) => { (notes[k] = notes[k] || []).push(v); };

/** One migration at a time per folder (two launches, a test mode and the app): -> release() | null (another holds it). */
function takeLock(root) {
  const f = path.join(root, LOCK);
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(f, 'wx', 0o600);
      try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() })); } finally { fs.closeSync(fd); }
      return () => { try { if ((rawJson(f) || {}).pid === process.pid) fs.rmSync(f, { force: true }); } catch {} };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0, pid = 0;
      try { age = Date.now() - fs.statSync(f).mtimeMs; pid = (rawJson(f) || {}).pid; } catch { continue; }
      const alive = (() => { if (!Number.isInteger(pid) || pid <= 0) return true; try { process.kill(pid, 0); return true; } catch (k) { return k.code === 'EPERM'; } })();
      if (alive && age < LOCK_STALE_MS) return null;
      fs.rmSync(f, { force: true }); // its holder died mid-run: the steps below are crash-safe, so start again
    }
  }
  return null;
}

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

/** Moves a root file into dir/name (made when missing), never over an existing one. -> true when moved */
function moveInto(root, f, dirName) {
  const dest = path.join(root, dirName, f);
  fs.mkdirSync(path.join(root, dirName), { recursive: true });
  if (fs.existsSync(dest)) return false;
  fs.renameSync(path.join(root, f), dest); // same folder tree, same volume: atomic per file
  return true;
}

/**
 * Step 8 (and every later launch): move each copied original into the backup, once, and notice what an older Epoch wrote
 * at the root since. A file failing to move stays where it is (notes.pending) and never fails the launch: the profile
 * is already committed. A tampered profile.json can never name another file or folder.
 *  - an original an older build changed after the commit (sha differs) while the profile's copy is untouched: the newer
 *    root file becomes the profile's copy (notes.adopted); when both changed, the root one goes to the backup
 *    (notes.conflict) and the profile keeps its own;
 *  - a legacy file written after the cleanup (its backup copy exists, or it was never migrated): moved to a dated
 *    Backup-4.5-late-<stamp> folder (notes.late, notes.lateDir), so it is kept and the owner is told once.
 */
function cleanup(root, migrated, { crashAt, notes = {}, now = Date.now(), dir } = {}) {
  if (!migrated || typeof migrated.backup !== 'string' || !BACKUP_RE.test(migrated.backup) || !Array.isArray(migrated.files)) return 0;
  const files = migrated.files.filter(f => LEGACY_FILES.includes(f));
  const sums = migrated.sha && typeof migrated.sha === 'object' ? migrated.sha : {};
  const atRoot = LEGACY_FILES.filter(f => isFile(path.join(root, f)));
  const todo = atRoot.filter(f => files.includes(f) && !fs.existsSync(path.join(root, migrated.backup, f)));
  const skipped = Array.isArray(migrated.skipped) ? migrated.skipped : []; // unreadable originals: they stay at the root
  const late = atRoot.filter(f => !todo.includes(f) && !skipped.includes(f));
  let moved = 0;
  todo.forEach((f, i) => {
    try {
      const want = typeof sums[f] === 'string' ? sums[f] : null, mine = dir && path.join(dir, f);
      if (want && sha(path.join(root, f)) !== want) { // an older Epoch kept writing the original after the commit
        if (mine && isFile(mine) && sha(mine) === want) { // the profile never changed its copy: take the newer one
          fs.copyFileSync(path.join(root, f), mine + '.late');
          fs.chmodSync(mine + '.late', 0o600);
          fs.renameSync(mine + '.late', mine);
          push(notes, 'adopted', f);
        } else push(notes, 'conflict', f);
      }
      if (moveInto(root, f, migrated.backup)) moved++; else push(notes, 'pending', f);
    } catch { push(notes, 'pending', f); }
    if (i === 0 && crashAt === 'C6') throw new Crash('C6');
  });
  if (late.length) {
    const lateDir = LATE_PREFIX + stampOf(now);
    for (const f of late) { try { if (moveInto(root, f, lateDir)) { push(notes, 'late', f); notes.lateDir = lateDir; } else push(notes, 'pending', f); } catch { push(notes, 'pending', f); } }
  }
  return moved;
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

function sharedSettings(root, legacySettings) {
  const shared = path.join(root, SHARED_DIRNAME, 'settings.json');
  if (fs.existsSync(shared) || !legacySettings) return;
  const s = rawJson(legacySettings), d = s && typeof s === 'object' ? s.downloads : null;
  const dir = d && typeof d === 'object' ? d.dir : null;
  if (typeof dir !== 'string' || dir.length > 1024 || dir.includes('\0') || (dir !== '' && !path.isAbsolute(dir))) return;
  writePrivate(shared, JSON.stringify({ v: 1, downloads: { dir } }));
}

// Shared/plugins (pass 5's library) is made when missing; a stray file in its way is noted, never fatal.
function plugins(root, notes) { try { fs.mkdirSync(path.join(root, SHARED_DIRNAME, PLUGINS_DIRNAME), { recursive: true }); } catch (e) { notes.shared = e.code || 'failed'; } }
const withNotes = (r, notes) => (Object.keys(notes).length ? { ...r, notes } : r);

async function migrate(root, { now = Date.now(), crashAt, onStaged } = {}) { // onStaged: self-checks only
  const pdir = path.join(root, PROFILES_DIRNAME), staging = path.join(pdir, STAGING);
  const crash = point => { if (crashAt === point) throw new Crash(point); };
  const notes = {};

  // 1. Already done: finish an interrupted cleanup (noticing what an older build wrote since), make sure the registry and
  // Shared/plugins exist, change nothing else. Nothing here fails a launch: the profile is committed.
  const done = committed(pdir);
  if (done.length) {
    let moved = 0, last = null;
    for (const c of done) if (c.meta && c.meta.migrated) { moved += cleanup(root, c.meta.migrated, { crashAt, notes, now, dir: path.join(pdir, c.id) }); last = c.meta.migrated; }
    try { if (!fs.existsSync(path.join(root, 'profiles.json'))) writeRegistry(root, done.map(c => c.id).sort((a, b) => (a === DEFAULT_ID ? -1 : b === DEFAULT_ID ? 1 : a < b ? -1 : 1))); }
    catch (e) { if (e instanceof Crash) throw e; notes.registry = e.code || 'failed'; } // profiles.js rebuilds it
    plugins(root, notes);
    return withNotes(moved ? { ok: true, state: 'migrated', backup: last.backup, files: last.files.filter(f => LEGACY_FILES.includes(f)) } : { ok: true, state: 'done' }, notes);
  }
  // a plain file named Profiles would stop every launch: set it aside (kept), then go on
  if (fs.existsSync(pdir) && !isDir(pdir)) fs.renameSync(pdir, `${pdir}.not-a-folder-${stampOf(now)}`);

  // 2. Detect pass-3/4 data at the root. An original Epoch cannot read (owned by root, mode 000) is left where it is, like
  // a damaged one in pass 4: that store starts fresh and the owner is told; it never blocks the launch.
  const unreadable = LEGACY_FILES.filter(f => isFile(path.join(root, f)) && !readable(path.join(root, f)));
  const present = LEGACY_FILES.filter(f => isFile(path.join(root, f)) && !unreadable.includes(f));
  if (unreadable.length) notes.unreadable = unreadable;
  const legacy = hasLegacy(root);
  const stamp = stampOf(now);
  const meta = extra => JSON.stringify({ v: 1, id: DEFAULT_ID, name: 'main', color: FIRST_COLOR, locked: false, createdAt: now, ...extra });

  // 3. Fresh install: one profile with one space.
  if (!legacy) {
    fs.rmSync(staging, { recursive: true, force: true }); // only ever copies or an unfinished fresh profile
    fs.mkdirSync(staging, { recursive: true });
    writePrivate(path.join(staging, 'profile.json'), meta({}));
    writePrivate(path.join(staging, 'spaces.json'), JSON.stringify({ v: 1, spaces: [{ id: 'home', name: 'home' }] }));
    commit(pdir, staging, stamp);
    plugins(root, notes);
    try { writeRegistry(root, [DEFAULT_ID]); } catch (e) { notes.registry = e.code || 'failed'; }
    return withNotes({ ok: true, state: 'fresh' }, notes);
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
  if (typeof onStaged === 'function') onStaged();

  // 5. Verify (C2): same size and bytes; a JSON copy parses exactly when its original does. Encrypted copies are not
  // decrypted here: their bytes are proven identical, and a Keychain prompt must never hold the launch before a window.
  const sums = {};
  for (const [i, f] of present.entries()) {
    const a = path.join(root, f), b = path.join(staging, f);
    const same = fs.statSync(a).size === fs.statSync(b).size && (sums[f] = sha(a)) === sha(b) && (!f.endsWith('.json') || parses(a) === parses(b));
    if (!same) { fs.rmSync(staging, { recursive: true, force: true }); return { ok: false, error: 'verify', message: f }; }
    if (i === 0) crash('C2');
  }
  crash('C2');

  // 6. Describe (C3): the marker-to-be, the four legacy spaces, the shared folder.
  const backup = BACKUP_PREFIX + stamp;
  // sha: each original's checksum, so a later launch can tell an original an older build changed after the commit
  writePrivate(path.join(staging, 'profile.json'), meta({ migrated: { at: now, backup, files: present, sha: sums, ...(unreadable.length ? { skipped: unreadable } : {}) } }));
  crash('C3');
  writePrivate(path.join(staging, 'spaces.json'), JSON.stringify({ v: 1, spaces: LEGACY_SPACES.map(id => ({ id, name: id })) }));
  plugins(root, notes);
  try { sharedSettings(root, present.includes('settings.json') ? path.join(root, 'settings.json') : null); }
  catch (e) { notes.shared = e.code || 'failed'; } // the downloads folder falls back to the default

  // 7. Commit (C4), then the registry (C5; not critical, rebuilt when missing). From here on nothing fails the launch.
  commit(pdir, staging, stamp);
  crash('C4');
  try { writeRegistry(root, [DEFAULT_ID], crashAt); } catch (e) { if (e instanceof Crash) throw e; notes.registry = e.code || 'failed'; }

  // 8. Cleanup (C6): the originals into the dated backup. Nothing is ever deleted; partitions are never moved.
  cleanup(root, { backup, files: present, sha: sums, skipped: unreadable }, { crashAt, notes, now, dir: path.join(pdir, DEFAULT_ID) });
  return withNotes({ ok: true, state: 'migrated', backup, files: present }, notes);
}

/**
 * @param {string} root userData
 * @param {{ safe?: object, now?: number, crashAt?: string, isTest?: boolean }} [opts] safe: Electron's safeStorage
 * @returns {Promise<{ok:true, state:'done'|'fresh'|'migrated', backup?:string, files?:string[], notes?:object}
 *   | {ok:false, error:string, message:string}>}  never rejects
 */
async function run(root, opts = {}) {
  let release = null;
  try {
    release = takeLock(root);
    if (!release) return { ok: false, error: 'busy', message: 'another Epoch is updating this folder' };
    return await migrate(root, opts);
  } catch (e) {
    if (e instanceof Crash) return { ok: false, error: 'crash', message: e.message };
    // after the commit nothing throws (each step is caught), so this is always "nothing was changed"
    const committedNow = committed(path.join(root, PROFILES_DIRNAME)).length > 0;
    if (committedNow) return { ok: true, state: 'done', notes: { error: String((e && (e.code || e.message)) || e) } };
    return { ok: false, error: 'internal', message: String((e && (e.code || e.message)) || e) };
  } finally { if (release) release(); }
}

module.exports = { LEGACY_FILES, SHARED_FILES, LEGACY_SPACES, BACKUP_PREFIX, LATE_PREFIX, CRASH_POINTS, hasLegacy, run, stampOf };

// node migrate.js : 17.5.5 over temp fixture folders with a fake safeStorage (never the real Keychain).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const NOW = new Date(2026, 9, 24, 9, 5, 7).getTime(), STAMP = '20261024-090507';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-migrate-'));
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
        assert.deepEqual(meta, { v: 1, id: 'default', name: 'main', color: FIRST_COLOR, locked: false, createdAt: NOW, migrated: { at: NOW, backup: r.backup, files, sha: hashes } });
        assert.deepEqual(rawJson(path.join(D, 'spaces.json')).spaces.map(s => s.id), [...LEGACY_SPACES]);
        assert.deepEqual(rawJson(path.join(root, 'Shared', 'settings.json')), { v: 1, downloads: { dir: '/Users/someone/Desktop' } });
        // shared files, partitions and everything else at the root are untouched
        const now = tree(root);
        for (const [rel, h] of Object.entries(orig)) if (!LEGACY_FILES.includes(rel)) assert.equal(now[rel], h, `${rel} untouched`);
        // nothing lost: every original file's bytes are still somewhere
        const all = new Set(Object.values(now).map(h => h.split(':')[0]));
        for (const [rel, h] of Object.entries(orig)) if (h !== 'dir') assert.ok(all.has(h.split(':')[0]), `${rel} survives`);
        assert.equal(r.notes, undefined, 'nothing to tell: encrypted copies are never decrypted before a window opens');
        if (kind === 'pass4') assert.equal(fs.readFileSync(path.join(D, 'bookmarks.json'), 'utf8'), '{"v":1,"items":[', 'a corrupt JSON goes across as it is');
        // a second run is done and changes nothing; a root file an older build writes later is left alone
        before = tree(root);
        assert.deepEqual(await run(root, { safe: fakeSafe(), now: NOW + 5000 }), { ok: true, state: 'done' });
        assert.deepEqual(tree(root), before);
        // an older build run again later wrote root files: kept in a dated "late" folder, the owner is told, the
        // profile never migrates twice
        fs.writeFileSync(path.join(root, 'settings.json'), '{"v":1,"written":"by pass 4 later"}');
        fs.writeFileSync(path.join(root, 'bookmarks.json'), '{"v":1,"items":[]}');
        const profBefore = tree(D);
        r = await run(root, { safe: fakeSafe(), now: NOW + 9000 });
        const LATE = LATE_PREFIX + stampOf(NOW + 9000);
        assert.deepEqual(r, { ok: true, state: 'done', notes: { late: ['settings.json', 'bookmarks.json'], lateDir: LATE } });
        assert.equal(fs.readFileSync(path.join(root, LATE, 'settings.json'), 'utf8'), '{"v":1,"written":"by pass 4 later"}');
        assert.ok(!fs.existsSync(path.join(root, 'settings.json')) && !fs.existsSync(path.join(root, 'bookmarks.json')));
        assert.deepEqual(tree(D), profBefore, 'never migrates twice');
        before = tree(root);
        assert.deepEqual(await run(root, { safe: fakeSafe(), now: NOW + 9500 }), { ok: true, state: 'done' });
        assert.deepEqual(tree(root), before, 'then nothing more');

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

      // a locked Keychain changes nothing: the migration never decrypts, it compares bytes
      root = fixture('pass4');
      r = await run(root, { safe: fakeSafe(false), now: NOW });
      assert.equal(r.state, 'migrated');
      r = await (async () => { const x = fixture('pass4'); return run(x, { now: NOW }); })(); // no safeStorage at all
      assert.equal(r.state, 'migrated');

      // a verify mismatch (an original changed between copy and check) leaves the root untouched
      root = fixture('pass4');
      const pre = tree(root);
      r = await run(root, { safe: fakeSafe(), now: NOW, onStaged: () => fs.appendFileSync(path.join(root, 'mcp-agents.json'), ' ') });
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

      // pass 4.5 fixes ------------------------------------------------------------------------------------------
      // after the commit a failing move never fails a launch (a file where the backup folder goes): it waits, noted
      root = fixture('pass4');
      fs.writeFileSync(path.join(root, BACKUP_PREFIX + STAMP), 'in the way');
      for (let i = 0; i < 2; i++) {
        r = await run(root, { now: NOW });
        assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(r.notes.pending.includes('history.json'), JSON.stringify(r));
      }
      assert.ok(isFile(path.join(root, 'Profiles', 'default', 'history.json')) && isFile(path.join(root, 'history.json')), 'nothing lost, nothing moved');
      fs.rmSync(path.join(root, BACKUP_PREFIX + STAMP));
      r = await run(root, { now: NOW });
      assert.ok(r.ok && !r.notes && !isFile(path.join(root, 'history.json')) && isFile(path.join(root, BACKUP_PREFIX + STAMP, 'history.json')), 'then it finishes');
      // an original Epoch cannot read is left at the root (like a damaged one) and never blocks the launch
      if (process.getuid && process.getuid() !== 0) {
        root = fixture('pass4');
        fs.chmodSync(path.join(root, 'zoom.json'), 0o000);
        try {
          r = await run(root, { now: NOW });
          assert.equal(r.state, 'migrated'); assert.deepEqual(r.notes.unreadable, ['zoom.json']); assert.ok(!r.files.includes('zoom.json'));
          assert.equal((await run(root, { now: NOW })).ok, true, 'and the next launch too');
        } finally { fs.chmodSync(path.join(root, 'zoom.json'), 0o600); }
        assert.ok(isFile(path.join(root, 'zoom.json')), 'left where it was');
      }
      // Shared or Profiles as a plain file: noted or set aside, the migration still happens
      root = fixture('pass3'); fs.writeFileSync(path.join(root, 'Shared'), 'x');
      r = await run(root, { now: NOW }); assert.equal(r.state, 'migrated'); assert.ok(r.notes.shared);
      root = fixture('pass3'); fs.writeFileSync(path.join(root, 'Profiles'), 'x');
      r = await run(root, { now: NOW }); assert.equal(r.state, 'migrated');
      assert.equal(fs.readFileSync(path.join(root, `Profiles.not-a-folder-${STAMP}`), 'utf8'), 'x');
      // a crash after the commit, then the OLD build changed an original before the cleanup: the profile takes the newer
      // copy when its own is untouched; when both changed, both are kept and the owner is told
      for (const both of [false, true]) {
        root = fixture('pass4');
        assert.equal((await run(root, { now: NOW, crashAt: 'C5' })).error, 'crash');
        const newer = '{"v":1,"items":[{"url":"https://new.example/","title":"saved in pass 4 later"}]}';
        fs.writeFileSync(path.join(root, 'bookmarks.json'), newer);
        const mine = path.join(root, 'Profiles', 'default', 'bookmarks.json');
        if (both) fs.writeFileSync(mine, '{"v":1,"items":[{"url":"https://mine.example/"}]}');
        r = await run(root, { now: NOW });
        assert.equal(r.state, 'migrated');
        assert.deepEqual(r.notes, both ? { conflict: ['bookmarks.json'] } : { adopted: ['bookmarks.json'] });
        assert.equal(fs.readFileSync(mine, 'utf8'), both ? '{"v":1,"items":[{"url":"https://mine.example/"}]}' : newer);
        assert.equal(fs.readFileSync(path.join(root, r.backup, 'bookmarks.json'), 'utf8'), newer, 'the older build\'s copy is kept');
        assert.equal(fs.statSync(mine).mode & 0o777, 0o600);
      }
      // one run at a time: a live lock -> busy (nothing touched); a lock its process left behind is taken over
      root = fixture('pass3');
      fs.writeFileSync(path.join(root, LOCK), JSON.stringify({ pid: process.pid, at: Date.now() }));
      const held = tree(root);
      assert.deepEqual(await run(root, { now: NOW }), { ok: false, error: 'busy', message: 'another Epoch is updating this folder' });
      assert.deepEqual(tree(root), held);
      const dead = require('node:child_process').spawnSync(process.execPath, ['-e', '0']).pid;
      fs.writeFileSync(path.join(root, LOCK), JSON.stringify({ pid: dead, at: Date.now() }));
      r = await run(root, { now: NOW }); assert.equal(r.state, 'migrated'); assert.ok(!fs.existsSync(path.join(root, LOCK)), 'released');
      // two runs at once on one folder: one migrates, the other is busy; the complete profile is never stranded
      root = fixture('pass4');
      const [ra, rb] = await Promise.all([run(root, { now: NOW }), run(root, { now: NOW })]);
      assert.deepEqual([ra.ok, rb.ok].sort(), [false, true]); assert.equal((ra.ok ? rb : ra).error, 'busy');
      assert.deepEqual(fs.readdirSync(path.join(root, 'Profiles')), ['default']);
      console.log('migrate self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
