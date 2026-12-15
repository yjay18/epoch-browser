// Main-only import orchestration. Shell IPC, fixture-only tests, one target, one backup, isolated categories.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const chromium = require('./chromium'), safari = require('./safari'), files = require('./files'), profiles = require('../profiles');
const { CATEGORIES, tick } = chromium;
let overrides = {};
function _setOverrides(o) { overrides = { ...o }; }
const copies = require('./temp-copies');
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
const appSupport = () => overrides.appSupport || (ctxRef && !ctxRef.isTest && ctxRef.app ? (process.platform === 'win32' ? process.env.LOCALAPPDATA : ctxRef.app.getPath('appData')) : null);
const secretProvider = () => overrides.secretProvider || (ctxRef && !ctxRef.isTest ? chromium.keychainSecret : null);
const typeOf = p => (/\.csv$/i.test(p) ? 'passwords' : /\.html?$/i.test(p) ? 'bookmarks' : null);
const safariDir = () => process.platform === 'win32' ? null : overrides.safariDir || (!ctxRef?.isTest && ctxRef?.app ? path.join(os.homedir(), 'Library/Safari') : null);
function detect() {
  const found = chromium.detect(appSupport());
  for (const id of Object.keys(overrides.profilePaths || {})) if (!found.some(b => b.id === id)) found.push({ id, name: chromium.NAMES[id] || id, profiles: ['Default'] });
  // Safari may be protected by TCC: keep it selectable so preview can explain Full Disk Access.
  if (safariDir()) found.push({ id: 'safari', name: 'Safari', profiles: ['Default'], profileNames: { Default: 'Safari' } });
  return found;
}
const BROWSER_PROFILE = /^(Default|Profile \d+)$/;
function sourceArgs({ browserId, profile = 'Default' }) {
  if (process.platform === 'win32' && !['chrome', 'edge'].includes(browserId)) throw err('bad-input', 'unknown browser');
  if (browserId === 'safari') return { safariDir: safariDir() };
  if (typeof browserId !== 'string' || !(browserId in chromium.MAC_PROFILES || browserId in (overrides.profilePaths || {}))) throw err('bad-input', 'unknown browser');
  if (typeof profile !== 'string' || !chromium.PROFILE_RE.test(profile)) throw err('bad-input', 'unknown profile');
  const override = overrides.profilePaths?.[browserId];
  if (override) { const profilePath = typeof override === 'object' ? override[profile] : override; if (!profilePath) throw err('bad-input', 'unknown profile'); return { browserId, profilePath }; }
  const found = detect().find(b => b.id === browserId);
  if (found && !found.profiles.includes(profile)) throw err('bad-input', 'unknown profile');
  return { browserId, appSupport: appSupport(), profile };
}
/** A dropped file's text: an absolute path to a regular file of at most 20 MB. */
function readText(p) {
  if (typeof p !== 'string' || p.length > 4096 || !path.isAbsolute(p) || p.includes('\0')) throw err('bad-input', 'not a file');
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st || !st.isFile()) throw err('not-found', 'that file is gone');
  if (st.size > MAX_FILE) throw Object.assign(err('bad-input', 'that file is too big to import (20 MB at most)'), { tooLarge: true });
  return fs.readFileSync(p, 'utf8');
}
/** Parse a dropped file into importer records (passwords stay in main). */
function parseFile(entry) {
  const text = readText(entry.path);
  const digest = require('node:crypto').createHash('sha256').update(text).digest('hex');
  if (entry.type === 'passwords') {
    const parsed = files.parsePasswordsCsv(text, { report: true });
    let rejected = parsed.rejected;
    const logins = parsed.rows.map(r => {
      try { if (!chromium.isWeb(r.url) || !r.password) throw new Error(); return { origin: new URL(r.url).origin, username: r.username, password: r.password, ...(r.totp ? { totp: r.totp } : {}) }; }
      catch { rejected++; return null; }
    }).filter(Boolean);
    return { logins, bookmarks: [], history: [], sourceRecords: parsed.total, complete: parsed.complete, failed: rejected, skipped: parsed.skipped || 0, digest };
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

/** The space imports land in for profile T: its window's current space, else its first space. */
function spaceFor(T) {
  let m = null;
  try { const tabs = require('../tabs'); m = typeof tabs.of === 'function' ? tabs.of(T) : tabs; } catch {}
  if (m) return m.currentSpace();
  return require('../spaces').of(T).defaultId();
}

/** The Epoch profile an import writes into: `id` (any profile, chosen on the page), else the sender's. -> {T} | {err} */
async function target(id, sender) {
  if (id == null) return { T: sender };
  const T = typeof id === 'string' ? profiles.get(id) : null;
  if (!T) return { err: { ok: false, error: 'not-found', message: 'that profile is gone' } };
  if (!(await profiles.unlock(T))) return { err: { ok: false, error: 'locked', message: `the "${T.name}" profile stays locked · Touch ID was not confirmed` } };
  return { T };
}

const progress = (P, category, done, total) => {
  const pc = ctxRef?.forProfile ? ctxRef.forProfile(P) : ctxRef;
  pc?.send?.('import:progress', { category, done, total });
};
async function writeCategory(cat, rows, space, T, options, sender) {
  const out = { imported: 0, updated: 0, skipped: 0, failed: 0 };
  if (cat === 'logins') {
    const v = require('../vault').of(T), r = await v.importMany(rows);
    out.imported = r.saved; out.updated = r.updated || 0; out.skipped = (r.skipped || 0) - (r.rejected || 0); out.failed = r.rejected || 0; out.confirmed = r.confirmed;
    if (r.totp) out.totp = r.totp;
  } else if (cat === 'addresses' || cat === 'cards') {
    const w = require('../wallet').of(T); await w.ready;
    const r = await w.importMany(cat, rows); out.imported = r.saved; out.skipped = r.skipped;
  } else if (cat === 'cookies') {
    const ses = require('../spaces').of(T).sessionFor(space);
    // Identity only, no cookie values retained or copied into a report.
    const existing = new Set((await ses.cookies.get({})).map(c => [c.domain.replace(/^\./, ''), c.path, c.name].join('\0')));
    for (let i = 0; i < rows.length; i++) {
      const c = rows[i], key = [(c.domain || new URL(c.url).hostname).replace(/^\./, ''), c.path, c.name].join('\0');
      try { await ses.cookies.set(c); out[existing.has(key) ? 'updated' : 'imported']++; existing.add(key); } catch { out.failed++; }
      c.value = ''; if (i % 100 === 0) { progress(sender, cat, i + 1, rows.length); await tick(); }
    }
    await ses.cookies.flushStore();
  } else if (cat === 'searchEngines') {
    const settings = require('../settings-store').of(T), list = settings.get('siteKeywords').slice();
    for (const r of rows) { if (list.some(x => x.keyword === r.keyword) || list.length >= 64) out.skipped++; else { list.push(r); out.imported++; } }
    if (out.imported) { const r = settings.set('siteKeywords', list); if (!r.ok) throw new Error('Search keywords could not be saved'); }
  } else if (cat === 'extensions') {
    const pc = ctxRef.forProfile(T);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!Array.isArray(options.extensionIds) || !options.extensionIds.includes(row.id)) { out.skipped++; continue; }
      // Native fixture runs must never contact the store; tests inject the existing flow's fake adapter.
      if (ctxRef.isTest && !overrides.installExtension) { out.skipped++; continue; }
      const r = await (overrides.installExtension || require('../extensions').install)(T, row.id, pc);
      if (r.ok) out[r.already ? 'skipped' : 'imported']++; else out[r.error === 'cancelled' ? 'skipped' : 'failed']++;
      progress(sender, cat, i + 1, rows.length); await tick();
    }
  } else {
    const store = require(cat === 'bookmarks' ? '../bookmarks' : '../history').of(T);
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500), r = cat === 'bookmarks' ? store.addMany(batch, space) : store.importMany(batch, space, { reportChanges: true });
      out.imported += r.added; out.updated += r.merged || 0; out.skipped += r.skipped;
      progress(sender, cat, Math.min(i + 500, rows.length), rows.length); await tick();
    }
  }
  return out;
}
async function apply({ browserId, sourceProfile, profile, target: to, fileId, want, extensionIds, googleOnly = false, googleSpace }, { profile: sender } = {}) {
  if (!sender || sender.incognito) return { ok: false, error: 'incognito' };
  const w = Object.fromEntries(CATEGORIES.map(c => [c, want?.[c] === true]));
  if (process.platform === 'win32' && fileId == null && CATEGORIES.some(c => w[c] && c !== 'bookmarks' && c !== 'history')) return BAD('Only bookmarks and history can be imported from browsers on Windows');
  if (!Object.values(w).some(Boolean)) return BAD('tick something to import');
  const browserProfile = sourceProfile || (profile && BROWSER_PROFILE.test(profile) ? profile : undefined);
  const { T, err: e } = await target(to ?? (sourceProfile ? undefined : profile && !browserProfile ? profile : undefined), sender);
  if (e) return e;
  if (!T || T.incognito) return { ok: false, error: 'incognito' };
  let data;
  try {
    const space = googleOnly ? googleSpace : spaceFor(T), entry = fileId != null ? pendingOf(sender).get(fileId) : null;
    if (fileId != null && !entry) return { ok: false, error: 'not-found' };
    const src = entry ? null : sourceArgs({ browserId, profile: browserProfile });
    const session = w.cookies ? require('../spaces').of(T).sessionFor(space) : null;
    if (entry) { entry.imported = false; delete entry.importedDigest; }
    return await require('../store-transaction').run(T.dir, async () => {
      copies.check();
      const backup = await require('../backup').beforeImport(T, session);
      const pc = ctxRef?.forProfile ? ctxRef.forProfile(sender) : ctxRef;
      pc?.send?.('import:progress', { category: 'backup', done: 1, total: 1, backup });
      await tick();
      let csvConfirmed = false, csvDigest = null; // the digest of the text this import read, not of a later preview
      const out = { ok: true, imported: {}, updated: {}, skipped: {}, failed: {}, errors: {}, backup, space, profile: T.id };
      for (const cat of CATEGORIES) {
        for (const key of ['imported', 'updated', 'skipped', 'failed']) out[key][cat] = 0;
        copies.check();
        if (!w[cat]) continue;
        progress(sender, cat, 0, 0); await tick();
        let attempted = 0;
        try {
          data = entry ? parseFile(entry) : await (browserId === 'safari' ? safari : chromium).read({ ...src, googleOnly, want: { [cat]: true, sessionCookies: want?.sessionCookies === true }, secretProvider: secretProvider() });
          copies.check();
          if (data.limited?.[cat]) (out.limited ||= {})[cat] = data.limited[cat];
          const rows = googleOnly && cat === 'cookies' ? (data[cat] || []).filter(require('../google-signin').googleCookie) : data[cat] || []; attempted = rows.length;
          const r = await writeCategory(cat, rows, space, T, { extensionIds }, sender);
          for (const key of ['imported', 'updated', 'skipped', 'failed']) out[key][cat] = r[key];
          if (cat === 'logins' && r.totp && ['imported', 'updated', 'skipped', 'failed'].some(k => r.totp[k] > 0)) {
            for (const key of ['imported', 'updated', 'skipped', 'failed']) out[key].totp = r.totp[key] || 0;
          }
          if (entry?.type === 'passwords' && cat === 'logins') { csvConfirmed = data.complete && data.sourceRecords > 0 && !data.failed && r.confirmed === data.sourceRecords; csvDigest = data.digest; }
          out.failed[cat] += data.failed || 0; out.skipped[cat] += data.skipped || 0;
          progress(sender, cat, rows.length, rows.length);
        } catch (e) {
          copies.check();
          out.failed[cat] += Math.max(attempted, 1);
          // Database/provider messages can contain source data: only fixed text crosses IPC.
          out.errors[cat] = e.code === 'full-disk-access' ? safari.FDA : 'This category could not be imported. Try again.';
        } finally {
          for (const rows of Object.values(data || {})) if (Array.isArray(rows)) for (const row of rows) { if ('password' in row) row.password = ''; if ('totp' in row) row.totp = ''; if ('number' in row) row.number = ''; if ('value' in row) row.value = ''; }
          data = null;
        }
      }
      if (entry) {
        if (entry.type === 'passwords' && csvConfirmed && !out.failed.logins && w.logins) { entry.imported = true; entry.importedDigest = csvDigest; out.trashFileId = entry.id; }
        else if (entry.type !== 'passwords' && !Object.values(out.failed).some(Boolean)) pendingOf(sender).delete(entry.id);
        sendUpdate(sender);
      }
      copies.check();
      return out;
    });
  } finally { if (T !== sender) profiles.relock?.(T); }
}
function addFiles(paths, P) {
  const pending = pendingOf(P);
  const out = [], issues = [], input = Array.isArray(paths) ? paths : [];
  const overLimit = Math.max(0, input.length - 20);
  for (const p of input.slice(0, 20)) {
    const type = typeof p === 'string' ? typeOf(p) : null;
    const name = typeof p === 'string' ? path.basename(p).slice(0, 200) : '';
    if (!type) { issues.push({ name, reason:'format' }); continue; }
    let entry = [...pending.values()].find(e => e.path === p);
    try {
      if (!entry) entry = { id: ++fileSeq, name, type, path: p };
      Object.assign(entry, filePreview(entry)); entry.imported = false; delete entry.importedDigest;
      pending.set(entry.id, entry);
      out.push(publicFile(entry));
    } catch (e) {
      // Only a basename and a fixed reason leave main. Never forward a path or a parser's error.
      if (entry && !entry.imported) pending.delete(entry.id);
      issues.push({ name, reason: e.tooLarge ? 'too-large' : 'read' });
    }
  }
  return { files: out, skipped: issues.length + overLimit, issues, overLimit };
}
function sendUpdate(P) {
  const pc = ctxRef && P && typeof ctxRef.forProfile === 'function' ? ctxRef.forProfile(P) : ctxRef;
  pc?.send?.('import:update', { files: [...pendingOf(P).values()].filter(e => !e.imported).map(publicFile) });
}

const once = fn => async (p, meta) => {
  if (running) return { ok: false, error: 'busy' };
  running = true; try { return await copies.run(() => fn(p, meta)); } finally { running = false; }
};
function countsReport(p) {
  const hasTotp = ['imported', 'updated', 'skipped', 'failed'].some(key => Number.isSafeInteger(p?.[key]?.totp) && p[key].totp > 0);
  const cats = hasTotp ? [...CATEGORIES, 'totp'] : CATEGORIES;
  const labels = { logins: 'Passwords', cookies: 'Cookies', bookmarks: 'Bookmarks', history: 'History', addresses: 'Addresses', cards: 'Cards', searchEngines: 'Search engines', extensions: 'Extensions', totp: 'One-time codes' };
  return cats.map(cat => {
    const counts = ['imported', 'updated', 'skipped', 'failed'].map(key => key + ' ' + (Number.isSafeInteger(p[key]?.[cat]) && p[key][cat] >= 0 ? p[key][cat] : 0)).join(', ');
    const limit = chromium.MAX[cat];
    return labels[cat] + ': ' + counts + (limit && p.limited?.[cat] === limit ? ', partial (limit ' + limit + ')' : '');
  }).join('\n');
}
function register(ctx) {
  ctxRef = ctx;
  // Each handler also refuses private profiles when called directly by fixture checks.
  const handle = (ch, fn) => ctx.handle(ch, (p, meta = {}) => meta.profile?.incognito ? { ok: false, error: 'incognito' } : copies.run(() => fn(p, meta)).catch(e => { if (e.code === 'cancelled') return { ok: false, error: 'cancelled' }; throw e; }), 'shell');
  handle('import:detect', (_, { profile }) => ({ ok: true, browsers: detect(), files: [...pendingOf(profile).values()].filter(e => !e.imported).map(publicFile), profiles: profiles.list().map(P => profiles.view(P, profile)), current: profile.id }));
  handle('import:preview', async ({ browserId, sourceProfile, profile: bp, fileId, includeCardLast4 }, { profile }) => {
    if (fileId != null) { const entry = pendingOf(profile).get(fileId); return entry ? { ok: true, source: { name: entry.name }, ...filePreview(entry) } : { ok: false, error: 'not-found' }; }
    const src = sourceArgs({ browserId, profile: sourceProfile || bp });
    const result = await (browserId === 'safari' ? safari : chromium).preview(src);
    if (process.platform !== 'win32' && includeCardLast4 === true && browserId !== 'safari') {
      let data;
      try { data = await chromium.read({ ...src, want: { cards: true }, secretProvider: secretProvider() }); result.samples.cards = data.cards.map(c => ({ last4: String(c.number).slice(-4), expMonth: c.expMonth, expYear: c.expYear })); }
      catch { result.errors.cards = 'macOS did not unlock the card preview'; }
      finally { for (const card of data?.cards || []) card.number = ''; }
    }
    return { ok: true, ...result, source: { name: browserId === 'safari' ? 'Safari' : chromium.NAMES[browserId], profile: sourceProfile || bp || 'Default' }, space: spaceFor(profile) };
  });
  handle('import:apply', once((p, meta) => apply({ ...p, googleOnly: false, googleSpace: undefined }, meta)));
  handle('import:files', ({ paths }, { profile, from }) => {
    if (!Array.isArray(paths)) return BAD();
    const r = addFiles(paths, profile); if (r.files.length && from === 'shell') require('../tabs').of(profile).openImport(); sendUpdate(profile); return { ok: true, ...r };
  });
  handle('import:trash-csv', async ({ fileId }, { profile }) => {
    const e = pendingOf(profile).get(fileId);
    if (!e?.imported || e.type !== 'passwords') return BAD();
    const digest = require('node:crypto').createHash('sha256').update(readText(e.path)).digest('hex');
    if (digest !== e.importedDigest) return BAD('The CSV changed since import. Import it again before moving it to Trash.');
    if (ctx.isTest && !overrides.trashItem) return { ok: false, error: 'refused' };
    await (overrides.trashItem || require('electron').shell.trashItem)(e.path);
    pendingOf(profile).delete(fileId); return { ok: true };
  });
  handle('import:copy-report', async p => {
    const report = countsReport(p);
    if (!ctx.isTest) require('electron').clipboard.writeText(report);
    return { ok: true };
  });
  handle('import:safari-access', async () => {
    if (!ctx.isTest) await require('electron').shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles');
    return { ok: true };
  });
}
async function importGoogle(P, space) {
  if (!P || P.incognito) return { ok: false, error: 'incognito' };
  const r = await copies.run(() => once(apply)({ browserId: 'chrome', sourceProfile: 'Default', want: { cookies: true, sessionCookies: true }, googleOnly: true, googleSpace: space }, { profile: P }));
  return r.ok && !r.failed.cookies && (r.imported.cookies || r.updated.cookies) ? { ok: true } : { ok: false, error: 'import-failed', message: 'Google sign-in could not be imported' };
}
module.exports = { register, _setOverrides, countsReport, startup: copies.startup, shutdown: copies.shutdown, importGoogle };

// The fixture integration self-check is in test/wave3-import.js (npm run check).
if (require.main === module) console.log('import orchestrator ok; fixture checks: test/wave3-import.js');
