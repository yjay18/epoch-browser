// Import orchestrator: the IPC the import page and drag-drop use, routing to importers/chromium.js (direct) and
// importers/files.js (CSV/HTML), then writing into the vault (logins), bookmarks and history (never cookies/sessions)
// of ONE chosen Dot profile (17.9: the sender's by default; a locked one asks Touch ID first).
// Main process; Electron is required inside functions. OWNER: IMPORT builder (pass 4); PROFILES-STORES in pass 4.5.
// Contract: ARCHITECTURE.md 16 and 17.9. Self-check: node importers/index.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const chromium = require('./chromium');
const files = require('./files');
const profiles = require('../profiles');

// Injectable for tests: a fixture profile base + a fake Keychain secret provider, so no real profile or `security` CLI
// is ever touched. In real use these come from the owner picking a browser and macOS prompting for the Safe Storage secret.
let overrides = { appSupport: null, profilePaths: {}, secretProvider: null };
function _setOverrides(o) { overrides = { appSupport: null, profilePaths: {}, secretProvider: null, ...o }; }

const MAX_FILE = 20 * 1024 * 1024;
const SAMPLES = 5;
const BAD = msg => ({ ok: false, error: 'bad-input', ...(msg ? { message: msg } : {}) });
const err = (code, message) => Object.assign(new Error(message), { code });
const dropped = new Map(); // profile id -> Map(id -> { id, name, type, path, counts, samples }): files dropped in that profile's window. Paths come only from webUtils.
const pendingOf = P => { let m = dropped.get(P.id); if (!m) dropped.set(P.id, m = new Map()); return m; };
let fileSeq = 0;
let ctxRef = null;
let running = false;

// Real locations only outside tests; under ctx.isTest nothing but an override is ever looked at.
const appSupport = () => overrides.appSupport || (ctxRef && !ctxRef.isTest && ctxRef.app ? ctxRef.app.getPath('appData') : null);
const secretProvider = () => overrides.secretProvider || (ctxRef && !ctxRef.isTest ? chromium.keychainSecret : null);
const typeOf = p => (/\.csv$/i.test(p) ? 'passwords' : /\.html?$/i.test(p) ? 'bookmarks' : null);
const want3 = w => ({ logins: !!w && w.logins === true, bookmarks: !!w && w.bookmarks === true, history: !!w && w.history === true });

function detect() {
  const found = chromium.detect(appSupport());
  for (const id of Object.keys(overrides.profilePaths || {}))
    if (!found.some(b => b.id === id)) found.push({ id, name: chromium.NAMES[id] || id, profiles: ['Default'] });
  return found;
}

const BROWSER_PROFILE = /^(Default|Profile \d{1,3})$/; // Chromium's own profile folder names
/** {browserId, profile?} -> the args chromium.preview/read take; throws bad-input for an unknown browser. */
function sourceArgs({ browserId, profile }) {
  if (typeof browserId !== 'string' || !(browserId in chromium.MAC_PROFILES || browserId in (overrides.profilePaths || {}))) throw err('bad-input', 'unknown browser');
  if (profile != null && (typeof profile !== 'string' || !BROWSER_PROFILE.test(profile))) throw err('bad-input', 'unknown profile');
  const profilePath = (overrides.profilePaths || {})[browserId];
  return profilePath ? { browserId, profilePath } : { browserId, appSupport: appSupport(), profile: profile || 'Default' };
}

/** A dropped file's text: an absolute path to a regular file of at most 20 MB. */
function readText(p) {
  if (typeof p !== 'string' || p.length > 4096 || !path.isAbsolute(p) || p.includes('\0')) throw err('bad-input', 'not a file');
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st || !st.isFile()) throw err('not-found', 'that file is gone');
  if (st.size > MAX_FILE) throw err('bad-input', 'that file is too big to import (20 MB at most)');
  return fs.readFileSync(p, 'utf8');
}
/** Parse a dropped file into importer records (passwords stay in main). */
function parseFile(entry) {
  const text = readText(entry.path);
  if (entry.type === 'passwords') {
    const logins = files.parsePasswordsCsv(text).map(r => { try { return { origin: new URL(r.url).origin, username: r.username, password: r.password }; } catch { return null; } })
      .filter(l => l && l.password);
    return { logins, bookmarks: [], history: [] };
  }
  return { logins: [], bookmarks: files.parseBookmarksHtml(text), history: [] };
}
function filePreview(entry) {
  const d = parseFile(entry);
  return {
    counts: { logins: d.logins.length, bookmarks: d.bookmarks.length, history: 0 },
    samples: { logins: d.logins.slice(0, SAMPLES).map(l => ({ origin: l.origin, username: l.username })), bookmarks: d.bookmarks.slice(0, SAMPLES), history: [] }
  };
}
const publicFile = e => ({ id: e.id, name: e.name, type: e.type, counts: e.counts, samples: e.samples });

/** Write the ticked records into profile T. Logins go to its vault in one batch (it refuses cards); passwords are dropped after. */
async function write(data, w, space, T) {
  const vault = require('../vault').of(T), bookmarks = require('../bookmarks').of(T), history = require('../history').of(T);
  const out = { imported: { logins: 0, bookmarks: 0, history: 0 }, skipped: { logins: 0, bookmarks: 0, history: 0 } };
  if (w.bookmarks) { const r = bookmarks.addMany(data.bookmarks, space); out.imported.bookmarks = r.added; out.skipped.bookmarks = r.skipped; }
  if (w.history) { // the original visit times and counts; a page Dot already knows is merged, not counted twice
    const r = history.importMany(data.history, space);
    out.imported.history = r.added; out.skipped.history = r.merged + r.skipped;
  }
  if (w.logins && data.logins.length) {
    const rows = data.logins.map(l => ({ origin: l.origin, username: l.username, password: l.password }));
    try {
      let r;
      try { r = await vault.saveMany(rows); } // one encrypted write; bad rows (cards, junk) are skipped
      catch (e) { if (rows.length === 1 && (e.code === 'bad-input' || e.code === 'refused')) r = { saved: 0, skipped: 1 }; else throw e; }
      out.imported.logins = r.saved; out.skipped.logins = r.skipped + (r.existing || 0); // a login Dot has is never overwritten
    } finally { for (const l of [...rows, ...data.logins]) l.password = ''; }
  }
  return out;
}

/** The space imports land in for profile T: its window's current space, else its first space. */
function spaceFor(T) {
  let m = null;
  try { const tabs = require('../tabs'); m = typeof tabs.of === 'function' ? tabs.of(T) : tabs; } catch {}
  if (m) return m.currentSpace();
  return require('../spaces').of(T).defaultId();
}

/** The Dot profile an import writes into: `id` (any profile, chosen on the page), else the sender's. -> {T} | {err} */
async function target(id, sender) {
  if (id == null) return { T: sender };
  const T = typeof id === 'string' ? profiles.get(id) : null;
  if (!T) return { err: { ok: false, error: 'not-found', message: 'that profile is gone' } };
  if (!(await profiles.unlock(T))) return { err: { ok: false, error: 'locked', message: `the "${T.name}" profile stays locked · Touch ID was not confirmed` } };
  return { T };
}

// `profile` stays the other BROWSER's profile folder ("Default", "Profile 2"), as in pass 4; the Dot profile it goes into
// is `target` (the import page), or a `profile` that is not a browser folder name (17.11's spelling).
async function apply({ browserId, profile, target: to, fileId, want }, { profile: sender } = {}) {
  const w = want3(want);
  if (!w.logins && !w.bookmarks && !w.history) return BAD('tick something to import');
  const browserProfile = profile != null && BROWSER_PROFILE.test(String(profile)) ? profile : undefined;
  const { T, err: e } = await target(to != null ? to : profile != null && browserProfile === undefined ? profile : undefined, sender);
  if (e) return e;
  try { return await applyInto(T, { browserId, browserProfile, fileId, w }, sender); }
  finally { if (T !== sender && typeof profiles.relock === 'function') profiles.relock(T); } // Touch ID for this import only
}
async function applyInto(T, { browserId, browserProfile, fileId, w }, sender) {
  const space = spaceFor(T);
  if (fileId != null) {
    const pending = pendingOf(sender), entry = pending.get(fileId);
    if (!entry) return { ok: false, error: 'not-found', message: 'that file is no longer waiting to import' };
    const r = await write(parseFile(entry), w, space, T);
    pending.delete(fileId);
    sendUpdate(sender);
    return { ok: true, ...r, failed: { logins: 0 }, space, profile: T.id };
  }
  const src = sourceArgs({ browserId, profile: browserProfile });
  // bookmarks + history first: a Keychain "deny" for passwords must not lose them
  const rest = (w.bookmarks || w.history) ? await chromium.read({ ...src, want: { ...w, logins: false } }) : { logins: [], bookmarks: [], history: [] };
  const r = await write(rest, { ...w, logins: false }, space, T);
  let failed = 0, loginsError;
  if (w.logins) {
    try {
      const l = await chromium.read({ ...src, want: { logins: true }, secretProvider: secretProvider() });
      failed = l.failed;
      const lr = await write(l, { logins: true }, space, T);
      r.imported.logins = lr.imported.logins; r.skipped.logins = lr.skipped.logins;
    } catch (e) { loginsError = String(e && e.message || 'passwords could not be read'); }
  }
  return { ok: true, ...r, failed: { logins: failed }, ...(loginsError ? { errors: { logins: loginsError } } : {}), space, profile: T.id };
}

/** Dropped paths -> P's pending previews. Unknown types are skipped; the same path twice keeps one entry. */
function addFiles(paths, P) {
  const pending = pendingOf(P);
  const out = []; let skipped = 0;
  for (const p of (Array.isArray(paths) ? paths : []).slice(0, 20)) {
    const type = typeof p === 'string' ? typeOf(p) : null;
    if (!type) { skipped++; continue; }
    let entry = [...pending.values()].find(e => e.path === p);
    try {
      if (!entry) entry = { id: ++fileSeq, name: path.basename(p).slice(0, 200), type, path: p };
      Object.assign(entry, filePreview(entry));
      pending.set(entry.id, entry);
      out.push(publicFile(entry));
    } catch { skipped++; }
  }
  return { files: out, skipped };
}
function sendUpdate(P) {
  const pc = ctxRef && P && typeof ctxRef.forProfile === 'function' ? ctxRef.forProfile(P) : ctxRef;
  if (pc && pc.sendTo) pc.sendTo('import', 'import:update', { files: [...pendingOf(P).values()].map(publicFile) });
}

/** Serialise imports: a double click never imports twice. */
const once = fn => async (p, meta) => {
  if (running) return { ok: false, error: 'busy', message: 'an import is already running' };
  running = true;
  try { return await fn(p, meta); } finally { running = false; }
};

/**
 * import:detect {} -> {browsers:[{id,name,profiles}], files:[pending drops], profiles: ProfileView[], current} (directory names only, never contents)
 * import:preview {browserId, profile?} | {fileId} -> {source, counts, samples, space} (no password ever; space: the sender's)
 * import:apply {browserId, profile?, want, target?} | {fileId, want, target?} -> {imported, skipped, failed, errors?, space, profile}
 *   (counts only); target = the Dot profile id it goes into (default: the sender's; locked: Touch ID first; unknown: not-found)
 * import:files {paths} -> {files, skipped}; from the shell it also opens dot://import. Drops are the sender's profile's.
 */
function register(ctx) {
  ctxRef = ctx;
  const FROM = ['shell', 'import'];
  ctx.handle('import:detect', (_p, { profile } = {}) => ({ ok: true, browsers: detect(), files: [...pendingOf(profile).values()].map(publicFile),
    profiles: profiles.list().map(P => profiles.view(P, profile)), current: profile.id }), FROM);
  ctx.handle('import:preview', async ({ browserId, profile: bp, fileId }, { profile } = {}) => {
    if (fileId != null) {
      const entry = pendingOf(profile).get(fileId);
      return entry ? { ok: true, source: { kind: 'file', id: entry.id, name: entry.name, type: entry.type }, ...filePreview(entry), space: spaceFor(profile) }
        : { ok: false, error: 'not-found', message: 'that file is no longer waiting to import' };
    }
    const src = sourceArgs({ browserId, profile: bp });
    const p = await chromium.preview(src);
    return { ok: true, source: { kind: 'browser', browserId, name: chromium.NAMES[browserId] || browserId, profile: src.profile || 'Default' }, ...p,
      space: spaceFor(profile) }; // bookmarks and history go into the space open now: the page says which
  }, FROM);
  ctx.handle('import:apply', once(apply), FROM);
  ctx.handle('import:files', ({ paths }, { from, profile } = {}) => {
    if (!Array.isArray(paths)) return BAD();
    const r = addFiles(paths, profile);
    if (r.files.length) {
      if (from === 'shell') { const tabs = require('../tabs'); (typeof tabs.of === 'function' ? tabs.of(profile) : tabs).openImport(); }
      sendUpdate(profile);
    }
    return { ok: true, ...r };
  }, FROM);
}

module.exports = { register, _setOverrides };

// node importers/index.js : the IPC end to end against a FIXTURE profile + files, with the vault/history/tabs stubbed.
// No real profile, Keychain or `security` CLI is touched (no ctx.app, isTest, overrides only).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const { fixture } = require('./fixture');
  // two Dot profiles: A (the sender) and B (a locked one, picked under "import into"); fake vault/history per profile,
  // the real bookmarks store in memory per profile
  const PA = { id: 'aaaaaaaa', name: 'work', color: '#ff6a2b', locked: false }, PB = { id: 'bbbbbbbb', name: 'home', color: '#5aa9e6', locked: true };
  const saved = [], visits = [], savedB = [], visitsB = [];
  const fakeVault = out => ({ saveMany: async list => { out.push(...list.map(l => ({ ...l }))); return { saved: list.length, skipped: 0 }; } });
  const fakeHistory = out => ({ importMany: (list, space) => { out.push(...list.map(v => ({ ...v, space }))); return { added: list.length, merged: 0, skipped: 0 }; } });
  require('../vault').of = P => (P === PA ? fakeVault(saved) : fakeVault(savedB));
  require('../history').of = P => (P === PA ? fakeHistory(visits) : fakeHistory(visitsB));
  const bookmarks = require('../bookmarks'), bms = new Map([[PA.id, bookmarks.create({ profile: PA })], [PB.id, bookmarks.create({ profile: PB })]]);
  bookmarks.of = P => bms.get(P.id);
  const tabsMod = require('../tabs');
  Object.assign(tabsMod, { of: P => (P === PA ? tabsMod : null), currentSpace: () => 'home', openImport: () => 7 }); // B has no window
  require('../spaces').of = () => ({ defaultId: () => 'home' });
  const profilesMod = require('../profiles');
  let touch = false;
  Object.assign(profilesMod, { list: () => [PA, PB], get: id => [PA, PB].find(P => P.id === id) || null, unlock: async P => !P.locked || touch });
  const h = {}, sent = [];
  register({ isTest: true, handle: (ch, fn, from) => { h[ch] = { fn, from }; }, sendTo: (...a) => sent.push(a), send() {} });
  const call = (ch, p = {}, from = 'import') => h[ch].fn(p, { from, profile: PA });
  for (const ch of ['import:detect', 'import:preview', 'import:apply', 'import:files']) assert.deepEqual(h[ch].from, ['shell', 'import'], ch);

  (async () => {
    const fx = fixture();
    try {
      // test mode without overrides: nothing real is looked at, no Keychain
      assert.deepEqual((await call('import:detect')).browsers, []);
      await assert.rejects(call('import:preview', { browserId: 'nope' }), { code: 'bad-input' });
      await assert.rejects(call('import:preview', { browserId: 'chrome' }), { code: 'not-found' }); // no appSupport in tests

      _setOverrides({ appSupport: fx.appSupport, secretProvider: () => fx.secret });
      const d = await call('import:detect');
      assert.deepEqual(d.browsers.map(b => b.id), ['brave']);
      const p = await call('import:preview', { browserId: 'brave' });
      assert.deepEqual(p.counts, { logins: 3, bookmarks: 3, history: 2 });
      assert.equal(p.source.name, 'Brave');
      assert.ok(!JSON.stringify(p).includes(fx.passwords[0]));
      assert.equal((await call('import:apply', { browserId: 'brave', want: {} })).error, 'bad-input');

      const r = await call('import:apply', { browserId: 'brave', want: { logins: true, bookmarks: true, history: true } });
      assert.deepEqual(r.imported, { logins: 2, bookmarks: 3, history: 2 });
      assert.deepEqual(r.failed, { logins: 1 });
      assert.ok(!JSON.stringify(r).includes(fx.passwords[0]), 'the apply result never carries a password');
      assert.deepEqual(saved.map(s => [s.origin, s.username, s.password]), [['https://shop.test', 'ann', fx.passwords[0]], ['https://mail.test', 'bob@mail.test', fx.passwords[1]]]);
      assert.deepEqual(visits.map(v => v.url).sort(), ['https://news.test/', 'https://old.test/page']);
      assert.ok(visits.every(v => v.space === 'home' && v.last > 0 && v.count >= 1), 'their own visit times and counts');
      assert.equal(r.space, 'home', 'the result names the space they went into');
      assert.equal(p.space, 'home', 'so does the preview');
      assert.equal(bms.get(PA.id).list('home').length, 3);
      assert.equal(r.profile, PA.id);

      // Keychain denied: bookmarks still import, logins report the reason
      _setOverrides({ appSupport: fx.appSupport, secretProvider: () => null });
      const denied = await call('import:apply', { browserId: 'brave', want: { logins: true, bookmarks: true } });
      assert.ok(denied.ok && /did not hand over/.test(denied.errors.logins));
      assert.equal(denied.skipped.bookmarks, 3); // already there

      // concurrent apply is refused
      const [a1, a2] = await Promise.all([call('import:apply', { browserId: 'brave', want: { history: true } }), call('import:apply', { browserId: 'brave', want: { history: true } })]);
      assert.equal(a1.ok, true); assert.equal(a2.error, 'busy');

      // dropped files: classify, preview, apply once
      saved.length = 0;
      const f = await call('import:files', { paths: [fx.csvPath, fx.htmlPath, '/etc/hosts', 'relative.csv'] }, 'shell');
      assert.deepEqual(f.files.map(x => [x.type, x.counts.logins, x.counts.bookmarks]), [['passwords', 1, 0], ['bookmarks', 0, 2]]);
      assert.equal(f.skipped, 2);
      assert.ok(!JSON.stringify(f).includes('csv,pw') && sent.length > 0);
      assert.equal((await call('import:detect')).files.length, 2);
      const csvId = f.files[0].id, htmlId = f.files[1].id;
      assert.equal((await call('import:preview', { fileId: htmlId })).samples.bookmarks[0].title, 'One & Two');
      const ra = await call('import:apply', { fileId: csvId, want: { logins: true } });
      assert.equal(ra.imported.logins, 1); assert.equal(saved[0].password, 'csv,pw'); // the vault (main) gets it, nothing else
      assert.equal((await call('import:apply', { fileId: csvId, want: { logins: true } })).error, 'not-found'); // consumed
      assert.equal((await call('import:apply', { fileId: htmlId, want: { bookmarks: true } })).imported.bookmarks, 2);
      assert.equal((await call('import:detect')).files.length, 0);

      // import into another profile: B is locked (Touch ID first), has no window (its first space); A gets nothing
      const det = await call('import:detect');
      assert.deepEqual(det.profiles.map(p => [p.id, p.current]), [[PA.id, true], [PB.id, false]]); assert.equal(det.current, PA.id);
      assert.ok(det.profiles.every(p => !('dir' in p)), 'never a folder');
      _setOverrides({ appSupport: fx.appSupport, secretProvider: () => fx.secret });
      const n = saved.length, nb = bms.get(PA.id).list().length;
      const locked = await call('import:apply', { browserId: 'brave', profile: 'Default', want: { logins: true, bookmarks: true }, target: PB.id });
      assert.equal(locked.error, 'locked'); assert.equal(savedB.length, 0);
      touch = true;
      const rb = await call('import:apply', { browserId: 'brave', profile: 'Default', want: { logins: true, bookmarks: true, history: true }, target: PB.id });
      assert.ok(rb.ok && rb.profile === PB.id && rb.space === 'home', JSON.stringify(rb));
      assert.equal(savedB.length, 2); assert.equal(visitsB.length, 2); assert.equal(bms.get(PB.id).list('home').length, 3);
      assert.equal(saved.length, n, 'nothing into A'); assert.equal(bms.get(PA.id).list().length, nb);
      assert.equal((await call('import:apply', { browserId: 'brave', want: { history: true }, target: 'cccccccc' })).error, 'not-found');
      assert.equal((await call('import:apply', { browserId: 'brave', want: { history: true }, profile: PB.id })).profile, PB.id, '17.11\'s spelling');
      // a file dropped in A's window is A's: B's import page never lists it
      const fB = await call('import:files', { paths: [fx.htmlPath] });
      assert.equal((await h['import:detect'].fn({}, { from: 'import', profile: PB })).files.length, 0);
      assert.equal((await call('import:apply', { fileId: fB.files[0].id, want: { bookmarks: true }, target: PB.id })).imported.bookmarks, 2);
      console.log('importers-index self-check ok');
    } finally { fx.cleanup(); }
  })().catch(e => { console.error(e); process.exit(1); });
}
