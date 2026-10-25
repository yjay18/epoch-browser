// Direct import from Chromium browsers (Comet, Chrome, Brave, Edge, Arc, Vivaldi, …): read a COPY of the profile's
// Login Data / Bookmarks / History, preview counts, import only what the owner ticks, never modify the source browser.
// Passwords need the browser's "<Name> Safe Storage" Keychain secret (macOS asks the owner to approve).
// Main process; node:sqlite + node:crypto are required inside functions. OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
//
// HARD RULE: never open the owner's REAL profiles or call the real `security` Keychain CLI in any test. Tests pass an
// override `profilePath` to a FIXTURE profile and an injected `secretProvider`. Self-check: node importers/chromium.js
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Default profile locations, macOS. Used ONLY when the owner explicitly starts an import and picks a browser; every
// test MUST pass an override path to a fixture instead. (These paths are never auto-scanned.)
const MAC_PROFILES = Object.freeze({
  chrome: 'Google/Chrome/Default',
  brave: 'BraveSoftware/Brave-Browser/Default',
  edge: 'Microsoft Edge/Default',
  vivaldi: 'Vivaldi/Default',
  arc: 'Arc/User Data/Default',
  comet: 'Comet/Default',
  perplexity: 'Perplexity/Default',
  chromium: 'Chromium/Default'
});
// Display name = the Keychain name: "<Name> Safe Storage". comet/perplexity names are unverified (no docs offline).
const NAMES = Object.freeze({
  chrome: 'Chrome', brave: 'Brave', edge: 'Microsoft Edge', vivaldi: 'Vivaldi', arc: 'Arc',
  comet: 'Comet', perplexity: 'Perplexity', chromium: 'Chromium'
});
const SAFE_STORAGE_ACCOUNT = name => `${name} Safe Storage`; // Keychain account holding the AES secret
const PROFILE_RE = /^(Default|Profile \d{1,3})$/;
const FILES = { logins: 'Login Data', bookmarks: 'Bookmarks', history: 'History' }; // never Cookies, never Web Data (cards)
const MAX = { logins: 5000, bookmarks: 10000, history: 50000 }; // history.js keeps 50 000, bookmarks.js 10 000
const SAMPLES = 5;

/**
 * Resolve the profile directory to read from. `override` (a fixture) always wins; otherwise the macOS default for the
 * browser id under Application Support. The caller copies Login Data / Bookmarks / History out of here into a temp dir
 * BEFORE reading (the DBs may be locked, and we never touch the originals).
 */
function profileDir(browserId, { appSupport, override, profile = 'Default' } = {}) {
  if (override) return override;
  const rel = MAC_PROFILES[browserId];
  if (!rel || !appSupport || !PROFILE_RE.test(profile)) return null;
  return path.join(appSupport, path.dirname(rel), profile);
}

/** Which browsers + profiles exist under appSupport: directory names only, no file is opened. */
function detect(appSupport) {
  if (!appSupport) return [];
  const out = [];
  for (const id of Object.keys(MAC_PROFILES)) {
    const root = path.join(appSupport, path.dirname(MAC_PROFILES[id]));
    let names = [];
    try { names = fs.readdirSync(root).filter(n => PROFILE_RE.test(n)).sort(); } catch { continue; }
    const profiles = names.filter(n => Object.values(FILES).some(f => fs.existsSync(path.join(root, n, f))));
    if (profiles.length) out.push({ id, name: NAMES[id], profiles });
  }
  return out;
}

/** Copy what is wanted (plus any SQLite journal) into a private temp dir; fn(tmpDir) reads the copies; always cleaned up. */
async function withCopies(dir, want, fn) {
  let isDir = false; try { isDir = !!dir && fs.statSync(dir).isDirectory(); } catch {}
  if (!isDir) throw Object.assign(new Error('that browser profile was not found'), { code: 'not-found' });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-import-')); // 0o700
  try {
    for (const [k, f] of Object.entries(FILES)) {
      if (!want[k]) continue;
      for (const sfx of ['', '-journal', '-wal']) {
        const src = path.join(dir, f + sfx);
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmp, f + sfx)); // read-only on the source
      }
    }
    return await fn(tmp);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); } // the copy holds encrypted passwords: never leave it
}

const openDb = file => { const { DatabaseSync } = require('node:sqlite'); return new DatabaseSync(file); }; // the temp copy
const isWeb = u => /^https?:\/\//i.test(String(u || ''));
const originOf = u => { try { return new URL(u).origin; } catch { return null; } };

function readBookmarks(tmp) {
  const file = path.join(tmp, FILES.bookmarks);
  if (!fs.existsSync(file)) return [];
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = [];
  const walk = (node, folder) => {
    if (!node || typeof node !== 'object' || out.length >= MAX.bookmarks) return;
    if (node.type === 'url') { if (isWeb(node.url)) out.push({ url: String(node.url), title: String(node.name || '').slice(0, 300), folder }); return; }
    const name = String(node.name || '').slice(0, 100);
    for (const c of Array.isArray(node.children) ? node.children : []) walk(c, folder ? `${folder}/${name}` : name);
  };
  for (const root of Object.values((json && json.roots) || {})) walk(root, '');
  return out;
}

function readHistory(tmp) {
  const file = path.join(tmp, FILES.history);
  if (!fs.existsSync(file)) return [];
  const db = openDb(file);
  try {
    // last_visit_time: microseconds since 1601 (past 2^53), so convert to ms since 1970 inside SQLite
    return db.prepare(`SELECT url, title, visit_count, MAX(last_visit_time / 1000 - 11644473600000, 0) AS last
      FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT ?`)
      .all(MAX.history).filter(r => isWeb(r.url))
      .map(r => ({ url: String(r.url), title: String(r.title || ''), count: Number(r.visit_count) || 1, last: Number(r.last) }));
  } finally { db.close(); }
}

/** Rows of Login Data (never-save entries dropped). password stays encrypted here. */
function loginRows(tmp) {
  const file = path.join(tmp, FILES.logins);
  if (!fs.existsSync(file)) return [];
  const db = openDb(file);
  try {
    return db.prepare('SELECT origin_url, username_value, password_value FROM logins WHERE blacklisted_by_user = 0 LIMIT ?')
      .all(MAX.logins).filter(r => isWeb(r.origin_url) && originOf(r.origin_url))
      .map(r => ({ origin: originOf(r.origin_url), username: String(r.username_value || ''), enc: Buffer.from(r.password_value || []) }));
  } finally { db.close(); }
}

/** macOS Chromium: key = PBKDF2-SHA1(safe-storage secret, 'saltysalt', 1003, 16 bytes). The secret string is used as-is. */
function keyFrom(secret) { return require('node:crypto').pbkdf2Sync(String(secret), 'saltysalt', 1003, 16, 'sha1'); }
/** "v10" + AES-128-CBC (IV = 16 spaces, PKCS#7). Anything else (or a wrong key) -> null; never throws, never logs. */
function decryptPassword(enc, key) {
  const b = Buffer.from(enc);
  if (b.length < 19 || b.subarray(0, 3).toString('latin1') !== 'v10') return null;
  try {
    const d = require('node:crypto').createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    return Buffer.concat([d.update(b.subarray(3)), d.final()]).toString('utf8');
  } catch { return null; }
}

const sourceOf = ({ browserId, profilePath, appSupport, profile }) => {
  if (!profilePath && !MAC_PROFILES[browserId]) throw Object.assign(new Error('unknown browser'), { code: 'bad-input' });
  return profileDir(browserId, { appSupport, override: profilePath, profile });
};
const ALL = { logins: true, bookmarks: true, history: true };

/**
 * Counts + a few samples, from copies. No password is decrypted or returned (no Keychain prompt at preview time).
 * @returns {Promise<{counts:{logins,bookmarks,history}, samples:{logins:{origin,username}[], bookmarks:{title,url,folder}[], history:{title,url}[]}}>}
 */
async function preview({ browserId, profilePath, appSupport, profile } = {}) {
  return withCopies(sourceOf({ browserId, profilePath, appSupport, profile }), ALL, tmp => {
    const logins = loginRows(tmp), bookmarks = readBookmarks(tmp), history = readHistory(tmp);
    return {
      counts: { logins: logins.length, bookmarks: bookmarks.length, history: history.length },
      samples: {
        logins: logins.slice(0, SAMPLES).map(l => ({ origin: l.origin, username: l.username })),
        bookmarks: bookmarks.slice(0, SAMPLES),
        history: history.slice(0, SAMPLES).map(h => ({ title: h.title, url: h.url }))
      }
    };
  });
}

/**
 * The ticked categories as plain records for vault.save / bookmarks.add / history.add. MAIN ONLY: logins carry the
 * decrypted password. Never cookies/sessions. secretProvider(account) -> secret string (injected in tests; the Keychain
 * in real use) is asked only when logins are wanted and the profile has some.
 * @returns {Promise<{logins:{origin,username,password}[], bookmarks:{url,title,folder}[], history:{url,title,count,last}[], failed:number}>}
 */
async function read({ browserId, profilePath, appSupport, profile, secretProvider, want = {} } = {}) {
  const w = { logins: want.logins === true, bookmarks: want.bookmarks === true, history: want.history === true };
  return withCopies(sourceOf({ browserId, profilePath, appSupport, profile }), w, async tmp => {
    const out = { logins: [], bookmarks: w.bookmarks ? readBookmarks(tmp) : [], history: w.history ? readHistory(tmp) : [], failed: 0 };
    const rows = w.logins ? loginRows(tmp) : [];
    if (rows.length) {
      if (typeof secretProvider !== 'function') throw Object.assign(new Error('no Keychain access for passwords'), { code: 'refused' });
      const secret = await secretProvider(SAFE_STORAGE_ACCOUNT(NAMES[browserId] || 'Chrome'));
      if (!secret) throw Object.assign(new Error(`macOS did not hand over the ${NAMES[browserId] || 'browser'} passwords`), { code: 'cancelled' });
      const key = keyFrom(secret);
      for (const r of rows) {
        const password = r.enc.length ? decryptPassword(r.enc, key) : '';
        if (password) out.logins.push({ origin: r.origin, username: r.username, password }); else out.failed++;
      }
    }
    return out;
  });
}

/**
 * The real secret provider: asks the macOS Keychain (the owner approves in the system dialog). Use ONLY for an import
 * the owner started; importers/index.js never uses it under ctx.isTest.
 */
function keychainSecret(account) {
  return new Promise(resolve => {
    require('node:child_process').execFile('/usr/bin/security', ['find-generic-password', '-w', '-s', account],
      { timeout: 120000 }, (err, stdout) => resolve(err ? null : String(stdout).trim() || null));
  });
}

module.exports = { MAC_PROFILES, NAMES, SAFE_STORAGE_ACCOUNT, profileDir, detect, preview, read, keychainSecret,
  _crypto: { keyFrom, decryptPassword } };

// node importers/chromium.js : builds a FIXTURE profile in a temp dir (fake key, fake Login Data/Bookmarks/History).
// No real profile is ever opened and the real `security` CLI is never run here.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(profileDir('brave', { appSupport: '/AS' }), '/AS/BraveSoftware/Brave-Browser/Default');
  assert.equal(profileDir('arc', { appSupport: '/AS', profile: 'Profile 2' }), '/AS/Arc/User Data/Profile 2');
  assert.equal(profileDir('chrome', { appSupport: '/AS', profile: '../../x' }), null);
  assert.equal(profileDir('x', { appSupport: '/AS' }), null);
  assert.equal(profileDir('chrome', { override: '/tmp/fixture' }), '/tmp/fixture'); // fixture always wins
  assert.equal(SAFE_STORAGE_ACCOUNT('Brave'), 'Brave Safe Storage');

  const { fixture } = require('./fixture');
  (async () => {
    const fx = fixture();
    const temps = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('dot-import-')).sort().join();
    const tempsBefore = temps();
    try {
      assert.deepEqual(detect(fx.appSupport), [{ id: 'brave', name: 'Brave', profiles: ['Default', 'Profile 1'] }]);
      const dir = profileDir('brave', { appSupport: fx.appSupport });
      const before = fs.readFileSync(path.join(dir, 'Login Data'));
      const p = await preview({ browserId: 'brave', appSupport: fx.appSupport });
      assert.deepEqual(p.counts, { logins: 3, bookmarks: 3, history: 2 }); // never-save row dropped, ftp bookmark dropped
      assert.ok(!JSON.stringify(p).includes(fx.passwords[0]), 'preview never carries a password');
      assert.deepEqual(p.samples.bookmarks[1], { url: 'https://dev.test/docs', title: 'Docs', folder: 'Bookmarks bar/Dev' });
      assert.equal(p.samples.history[0].url, 'https://news.test/'); // most recent first

      let asked = null;
      const r = await read({ browserId: 'brave', profilePath: dir, want: { logins: true }, secretProvider: a => { asked = a; return fx.secret; } });
      assert.equal(asked, 'Brave Safe Storage');
      assert.deepEqual(r.logins.map(l => l.password), fx.passwords.slice(0, 2));
      assert.equal(r.failed, 1); // the row encrypted with another key
      assert.deepEqual(r.bookmarks, []); assert.deepEqual(r.history, []); // not ticked -> not read
      const wrong = await read({ browserId: 'brave', profilePath: dir, want: { logins: true }, secretProvider: () => 'wrong-secret' });
      assert.equal(wrong.logins.length, 0); assert.equal(wrong.failed, 3);
      await assert.rejects(read({ browserId: 'brave', profilePath: dir, want: { logins: true } }), { code: 'refused' });
      await assert.rejects(read({ browserId: 'brave', profilePath: dir, want: { logins: true }, secretProvider: () => null }), { code: 'cancelled' });
      const h = await read({ browserId: 'brave', profilePath: dir, want: { history: true, bookmarks: true } });
      assert.equal(h.history.length, 2); assert.equal(h.bookmarks.length, 3);
      assert.ok(Math.abs(h.history[0].last - (fx.at - 60000)) < 2 && h.history[0].count === 9, 'visit time + count survive');
      await assert.rejects(preview({ browserId: 'brave', profilePath: path.join(fx.root, 'missing') }), { code: 'not-found' });
      assert.ok(before.equals(fs.readFileSync(path.join(dir, 'Login Data'))), 'the source profile is never modified');
      assert.equal(temps(), tempsBefore, 'temp copies are removed');
      console.log('chromium-import self-check ok');
    } finally { fx.cleanup(); }
  })().catch(e => { console.error(e); process.exit(1); });
}
