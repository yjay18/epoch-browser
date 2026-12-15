// Main-only browser readers. Every database is opened from a private, disposable copy, including its WAL/journal.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { sourcePath } = require('./source-path'), copies = require('./temp-copies');
const MAC_PROFILES = Object.freeze({ chrome: 'Google/Chrome/Default', brave: 'BraveSoftware/Brave-Browser/Default',
  edge: 'Microsoft Edge/Default', vivaldi: 'Vivaldi/Default', arc: 'Arc/User Data/Default', helium: 'net.imput.helium/Default', comet: 'Comet/Default',
  perplexity: 'Perplexity/Default', chromium: 'Chromium/Default', opera: 'com.operasoftware.Opera/Default', operagx: 'com.operasoftware.OperaGX/Default' });
const NAMES = Object.freeze({ chrome: 'Chrome', brave: 'Brave', edge: 'Microsoft Edge', vivaldi: 'Vivaldi', arc: 'Arc', helium: 'Helium',
  comet: 'Comet', perplexity: 'Perplexity', chromium: 'Chromium', opera: 'Opera', operagx: 'Opera GX' });
const SAFE_STORAGE_ACCOUNT = name => `${name} Safe Storage`;
const SERVICES = { helium: ['Helium Storage Key'], comet: ['Comet Safe Storage', 'Perplexity Safe Storage', 'Chrome Safe Storage'],
  perplexity: ['Perplexity Safe Storage', 'Comet Safe Storage', 'Chrome Safe Storage'],
  operagx: ['Opera Safe Storage', 'Opera GX Safe Storage'], arc: ['Arc Safe Storage', 'Chrome Safe Storage'],
  chromium: ['Chromium Safe Storage', 'Chrome Safe Storage'] };
const PROFILE_RE = /^(?!\.)(?!.*[\\/])[a-zA-Z0-9 _.-]{1,100}$/;
const WIN_PROFILES = { chrome: 'Google/Chrome/User Data/Default', edge: 'Microsoft/Edge/User Data/Default' };
const browserProfiles = process.platform === 'win32' ? WIN_PROFILES : MAC_PROFILES;
const CATEGORIES = ['logins', 'cookies', 'bookmarks', 'history', 'addresses', 'cards', 'searchEngines', 'extensions'];
const FILES = { logins: 'Login Data', bookmarks: 'Bookmarks', history: 'History', cookies: 'Cookies', addresses: 'Web Data', cards: 'Web Data', searchEngines: 'Web Data', extensions: 'Preferences' };
const MAX = Object.freeze({ logins: 10000, bookmarks: 10000, history: 50000 });
// Keep the existing import bounds. A single extra match distinguishes a full batch from a partial import.
function limitRows(rows, cat, report) {
  if (rows.length > MAX[cat]) {
    (report.limited ||= {})[cat] = MAX[cat];
    rows.length = MAX[cat];
  }
  return rows;
}
const tick = () => new Promise(resolve => setImmediate(resolve)).then(() => copies.check());
const isWeb = u => { try { const v = new URL(u); return ['http:', 'https:'].includes(v.protocol) && !v.username && !v.password; } catch { return false; } };
const originOf = u => { try { return new URL(u).origin; } catch { return null; } };
function profileDir(browserId, { appSupport, override, profile = 'Default' } = {}) {
  if (override) return override;
  if (!browserProfiles[browserId] || !appSupport || !PROFILE_RE.test(profile)) return null;
  const root = path.join(appSupport, path.dirname(browserProfiles[browserId]));
  // Opera also uses a single-profile layout with the databases directly in its application directory.
  return profile === 'Default' && browserId.startsWith('opera') && !fs.existsSync(path.join(root, 'Default')) ? root : path.join(root, profile);
}
function detect(appSupport) {
  if (!appSupport) return [];
  const out = [];
  for (const id of Object.keys(browserProfiles)) {
    const root = path.join(appSupport, path.dirname(browserProfiles[id]));
    try {
      if (!sourcePath(appSupport, path.relative(appSupport, root))) continue;
      let cache = {}; try { const state = sourcePath(root, 'Local State'); if (state) cache = JSON.parse(fs.readFileSync(state, 'utf8')).profile?.info_cache || {}; } catch (e) { if (e.code === 'unsafe-source') throw e; }
      const names = [...new Set([...Object.keys(cache), ...fs.readdirSync(root).filter(n => /^(Default|Profile \d+)$/.test(n))])].filter(n => PROFILE_RE.test(n)).sort();
      if (id.startsWith('opera') && Object.values(FILES).some(f => sourcePath(root, f))) names.push('Default');
      const ps = [...new Set(names)].filter(n => {
        try { const dir = profileDir(id, { appSupport, profile: n }); return sourcePath(root, path.relative(root, dir)) && Object.values(FILES).some(f => sourcePath(root, path.relative(root, path.join(dir, f)))); } catch { return false; }
      });
      if (ps.length) out.push({ id, name: NAMES[id], profiles: ps, profileNames: Object.fromEntries(ps.map(n => [n, String(cache[n]?.name || n).slice(0, 100)])) });
    } catch {}
  }
  return out;
}
function withCopies(dir, want, fn, root = dir) {
  return copies.run(() => copySource(dir, want, fn, root));
}
async function copySource(dir, want, fn, root) {
  if (!dir || !fs.existsSync(dir)) throw Object.assign(new Error('that browser profile was not found'), { code: 'not-found' });
  sourcePath(root, path.relative(root, dir));
  const source = name => sourcePath(root, path.relative(root, path.join(dir, name)));
  const tmp = copies.create();
  try {
    const names = new Set(CATEGORIES.filter(k => want[k]).map(k => FILES[k]));
    if (want.cookies && source('Network/Cookies')) { names.delete('Cookies'); names.add('Network/Cookies'); }
    if (want.extensions) names.add('Secure Preferences');
    for (const f of names) for (const suffix of ['', '-wal', '-journal']) {
      copies.check();
      const from = source(f + suffix), to = path.join(tmp, f + suffix);
      if (!from) continue;
      try { await fs.promises.mkdir(path.dirname(to), { recursive: true, mode: 0o700 }); await fs.promises.copyFile(from, to); await fs.promises.chmod(to, 0o600); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    const manifests = {};
    if (want.extensions) {
      // Inventory metadata only: never copy extension files, scripts, storage or data.
      const ext = source('Extensions');
      if (ext) for (const id of fs.readdirSync(ext).filter(n => /^[a-p]{32}$/.test(n))) {
        const versions = fs.readdirSync(source('Extensions/' + id));
        for (const version of versions) source(path.join('Extensions', id, version));
        versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
        for (const version of versions) {
          const from = source(path.join('Extensions', id, version, 'manifest.json'));
          if (!from) continue;
          try {
            const mf = require('../extensions').parseManifest(await fs.promises.readFile(from, 'utf8'));
            const message = /^__MSG_(.+)__$/i.exec(mf.name || '');
            if (message && /^[a-zA-Z0-9_-]+$/.test(mf.default_locale || '')) {
              try { const messages = require('../extensions').parseManifest(await fs.promises.readFile(source(path.join('Extensions', id, version, '_locales', mf.default_locale, 'messages.json')), 'utf8')); mf.name = Object.entries(messages).find(([key]) => key.toLowerCase() === message[1].toLowerCase())?.[1]?.message || mf.name; } catch (e) { if (e.code === 'unsafe-source') throw e; }
            }
            manifests[id] = { name: String(mf.name || id).slice(0, 200) };
          } catch (e) { if (e.code === 'unsafe-source') throw e; }
          break;
        }
        await tick();
      }
    }
    return await fn(tmp, manifests);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const openDb = file => new (require('node:sqlite').DatabaseSync)(file);
async function query(file, sql) {
  if (!fs.existsSync(file)) return [];
  const db = openDb(file), rows = [];
  try { for (const r of db.prepare(sql).iterate()) { rows.push(r); if (rows.length % 250 === 0) await tick(); } return rows; }
  finally { db.close(); }
}
function readBookmarks(tmp) {
  const f = path.join(tmp, 'Bookmarks'); if (!fs.existsSync(f)) return [];
  const out = [];
  function walk(n, folder) {
    if (!n || out.length > MAX.bookmarks) return;
    if (n.type === 'url') { if (isWeb(n.url)) out.push({ url: n.url, title: String(n.name || '').slice(0, 300), folder }); return; }
    const next = [folder, String(n.name || '').slice(0, 100)].filter(Boolean).join('/');
    for (const child of n.children || []) walk(child, next);
  }
  for (const n of Object.values(JSON.parse(fs.readFileSync(f, 'utf8')).roots || {})) walk(n, '');
  return out;
}
async function readHistory(tmp, report) {
  const rows = await query(path.join(tmp, 'History'), `SELECT url,title,visit_count,MAX(last_visit_time/1000-11644473600000,0) AS last FROM urls WHERE hidden=0 AND (url LIKE 'https://%' OR url LIKE 'http://%') ORDER BY last_visit_time DESC LIMIT ${MAX.history + 1}`);
  return limitRows(rows, 'history', report).filter(r => isWeb(r.url)).map(r => ({ url: r.url, title: r.title || '', count: Number(r.visit_count) || 1, last: Number(r.last) }));
}
async function loginRows(tmp, report) {
  const file = path.join(tmp, 'Login Data');
  const rows = await query(file, 'SELECT origin_url,username_value,password_value FROM logins WHERE blacklisted_by_user=0 LIMIT ' + MAX.logins);
  // Only test for another row. Never load a credential beyond the existing limit.
  if (rows.length === MAX.logins && (await query(file, 'SELECT 1 FROM logins WHERE blacklisted_by_user=0 LIMIT 1 OFFSET ' + MAX.logins)).length) {
    (report.limited ||= {}).logins = MAX.logins;
  }
  return rows.filter(r => isWeb(r.origin_url)).map(r => ({ origin: originOf(r.origin_url), username: r.username_value || '', enc: Buffer.from(r.password_value || []) }));
}
const keyFrom = secret => crypto.pbkdf2Sync(String(secret), 'saltysalt', 1003, 16, 'sha1');
function decryptBytes(enc, key) {
  const b = Buffer.from(enc || []);
  if (b.length < 19 || b.subarray(0, 3).toString() !== 'v10') return null;
  try { const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 32)); return Buffer.concat([d.update(b.subarray(3)), d.final()]); } catch { return null; }
}
const utf8 = b => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return null; } };
function decryptPassword(enc, key) { const b = decryptBytes(enc, key); if (!b) return null; try { return utf8(b); } finally { b.fill(0); } }
async function storageKey(browserId, provider) {
  if (typeof provider !== 'function') throw Object.assign(new Error('no Keychain access for passwords'), { code: 'refused' });
  for (const service of SERVICES[browserId] || [SAFE_STORAGE_ACCOUNT(NAMES[browserId])]) {
    const secret = await copies.wait(Promise.resolve().then(() => provider(service, browserId === 'helium' ? 'Helium' : undefined))); if (secret) return keyFrom(secret);
  }
  throw Object.assign(new Error('macOS did not hand over the browser Safe Storage key'), { code: 'cancelled' });
}
function cookieDetails(r, value, sessions = false, now = Date.now() / 1000) {
  const host = String(r.host_key || ''), domain = host.startsWith('.'), bare = domain ? host.slice(1) : host;
  const secure = r.is_secure === 1, persistent = r.is_persistent === 1 && r.has_expires === 1;
  const expires = Number(r.expires_utc) / 1e6 - 11644473600;
  if (!bare || /[^a-zA-Z0-9.:-]/.test(bare) || bare.includes('..') || !r.name || /[\x00-\x20\x7f;=]/.test(r.name) || typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)
    || !String(r.path || '').startsWith('/') || /[\x00-\x1f\x7f]/.test(r.path) || (r.source_scheme != null && ![0, 1, 2].includes(r.source_scheme))
    || (r.top_frame_site_key && r.top_frame_site_key !== '') || (!persistent && !sessions) || (persistent && (!Number.isFinite(expires) || expires <= now))) return null;
  if (r.name.startsWith('__Secure-') && !secure || r.name.startsWith('__Host-') && (!secure || domain || r.path !== '/')) return null;
  const sameSite = { '-1': 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict' }[r.samesite];
  if (!sameSite || sameSite === 'no_restriction' && !secure) return null;
  const url = `${secure ? 'https' : 'http'}://${bare}${r.path}`;
  try { if (new URL(url).hostname !== bare.toLowerCase()) return null; } catch { return null; }
  return { url, name: r.name, value, ...(domain ? { domain: host } : {}), path: r.path, secure, httpOnly: r.is_httponly === 1, sameSite, ...(persistent ? { expirationDate: expires } : {}) };
}
async function readCookies(tmp, key, sessions, preview, googleOnly = false) {
  const file = fs.existsSync(path.join(tmp, 'Network/Cookies')) ? path.join(tmp, 'Network/Cookies') : path.join(tmp, 'Cookies');
  if (!fs.existsSync(file)) return { rows: [], skipped: 0, failed: 0 };
  const meta = await query(file, "SELECT value FROM meta WHERE key='version'"), version = Number(meta[0]?.value || 0);
  const cols = (await query(file, 'PRAGMA table_info(cookies)')).map(r => r.name);
  const fields = ['host_key', 'name', 'value', 'encrypted_value', 'path', 'expires_utc', 'is_secure', 'is_httponly', 'samesite', 'has_expires', 'is_persistent', 'source_scheme', 'top_frame_site_key'].filter(c => cols.includes(c)).map(c => c === 'expires_utc' ? 'CAST(expires_utc AS REAL) AS expires_utc' : c);
  const rows = [], raw = await query(file, 'SELECT ' + fields.join(',') + ' FROM cookies'); let skipped = 0, failed = 0;
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    if (googleOnly && !require('../google-signin').googleCookie({ domain: r.host_key })) { skipped++; continue; }
    let value = r.value || '', plain;
    if (!preview && r.encrypted_value?.length) {
      plain = decryptBytes(r.encrypted_value, key);
      if (!plain) { failed++; continue; }
      if (version >= 24) {
        const hash = crypto.createHash('sha256').update(r.host_key).digest();
        if (plain.length < 32 || !plain.subarray(0, 32).equals(hash)) { plain.fill(0); failed++; continue; }
        value = utf8(plain.subarray(32));
      } else value = utf8(plain);
      plain.fill(0);
    }
    const details = cookieDetails(r, value, sessions);
    if (details) rows.push(details); else skipped++;
    if (i % 250 === 0) await tick();
  }
  return { rows, skipped, failed };
}
async function readAddresses(tmp) {
  const file = path.join(tmp, 'Web Data'); if (!fs.existsSync(file)) return [];
  const tables = new Set((await query(file, "SELECT name FROM sqlite_master WHERE type='table'")).map(r => r.name));
  const raw = tables.has('autofill_profiles') ? await query(file, 'SELECT * FROM autofill_profiles') : [];
  const db = openDb(file), out = [];
  try {
    const related = (table, guid) => tables.has(table) ? db.prepare(`SELECT * FROM ${table} WHERE guid=? LIMIT 1`).get(guid) || {} : {};
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i], n = related('autofill_profile_names', r.guid), e = related('autofill_profile_emails', r.guid), p = related('autofill_profile_phones', r.guid);
      out.push({ name: n.full_name || [n.first_name, n.middle_name, n.last_name].filter(Boolean).join(' ') || r.full_name || '', organisation: r.company_name || '',
        street: String(r.street_address || [r.address_line_1, r.address_line_2].filter(Boolean).join('\n')).split('\n'), city: r.city || '', region: r.state || '', postcode: r.zipcode || '', country: r.country_code || r.country || '', email: e.email || '', phone: p.number || '' });
      if (i % 250 === 0) await tick();
    }
    // Current Chrome stores address values by Chromium FieldType; older versions used the profile tables above.
    // https://chromium.googlesource.com/chromium/src/+/main/components/autofill/core/browser/webdata/addresses/address_autofill_table.h
    for (const table of ['address_type_tokens', 'local_addresses_type_tokens', 'contact_info_type_tokens']) {
      if (!tables.has(table)) continue;
      const grouped = new Map();
      for (const row of await query(file, `SELECT guid,type,value FROM ${table}`)) {
        if (!grouped.has(row.guid)) grouped.set(row.guid, {}); grouped.get(row.guid)[row.type] = row.value;
      }
      for (const t of grouped.values()) out.push({ name: t[7] || [t[3], t[4], t[5]].filter(Boolean).join(' '), organisation: t[60] || '',
        street: String(t[77] || [t[30], t[31], t[83]].filter(Boolean).join('\n')).split('\n'), city: t[33] || '', region: t[34] || '', postcode: t[35] || '', country: t[36] || '', email: t[9] || '', phone: t[14] || '' });
    }
    return out;
  } finally { db.close(); }
}
async function readKeywords(tmp) {
  let skipped = 0;
  const rules = require('../site-keywords'), used = new Set([...rules.BUILTINS.map(r => r.keyword), ...require('../command-list').map(r => r.c.slice(1))]), out = [];
  for (const r of await query(path.join(tmp, 'Web Data'), 'SELECT keyword,url FROM keywords')) {
    try {
      const row = rules.validate([{ keyword: r.keyword, template: r.url.replaceAll('{searchTerms}', '%s') }])[0];
      if (!used.has(row.keyword)) { out.push(row); used.add(row.keyword); } else skipped++;
    } catch { skipped++; }
  }
  return { rows: out, skipped };
}
function readExtensions(tmp, manifests) {
  const settings = Object.create(null);
  let readable = 0, damaged = 0;
  for (const name of ['Preferences', 'Secure Preferences']) {
    const f = path.join(tmp, name); if (!fs.existsSync(f)) continue;
    try {
      const rows = JSON.parse(fs.readFileSync(f, 'utf8')).extensions?.settings || {};
      // Secure Preferences wins per field; an empty disable_reasons list must replace an older bitmask.
      for (const [id, row] of Object.entries(rows)) if (row && typeof row === 'object' && !Array.isArray(row)) settings[id] = { ...settings[id], ...row };
      readable++;
    }
    catch { damaged++; }
  }
  if (damaged && !readable) throw new Error('Extension preferences could not be read');
  const out = [];
  for (const [id, r] of Object.entries(settings)) {
    if (!/^[a-p]{32}$/.test(id) || r.from_webstore !== true) continue;
    const mf = manifests[id]; if (!mf) continue;
    const noReasons = r.disable_reasons === undefined || r.disable_reasons === 0 || Array.isArray(r.disable_reasons) && r.disable_reasons.length === 0;
    out.push({ id, name: String(mf.name || r.manifest?.name || id).slice(0, 200), enabled: noReasons && (r.state === undefined || r.state === 1) });
  }
  return out;
}
const sourceOf = a => profileDir(a.browserId, { appSupport: a.appSupport, override: a.profilePath, profile: a.profile });
function rootOf(a) {
  if (a.profilePath) return path.dirname(a.profilePath);
  const root = path.join(a.appSupport, path.dirname(browserProfiles[a.browserId]));
  sourcePath(a.appSupport, path.relative(a.appSupport, root));
  return root;
}
async function read(a = {}) {
  const w = a.want || {}, out = Object.fromEntries(CATEGORIES.map(k => [k, []])); out.failed = 0; out.skipped = 0;
  return withCopies(sourceOf(a), w, async (tmp, manifests) => {
    let key;
    try {
      if (w.logins) {
        const rows = await loginRows(tmp, out);
        if (!a.preview && rows.length) key = await storageKey(a.browserId, a.secretProvider);
        for (let i = 0; i < rows.length; i++) { const r = rows[i], password = a.preview ? '' : decryptPassword(r.enc, key); if (a.preview || password) out.logins.push({ origin: r.origin, username: r.username, password }); else out.failed++; if (i % 250 === 0) await tick(); }
      }
      if (w.bookmarks) out.bookmarks = limitRows(readBookmarks(tmp), 'bookmarks', out);
      if (w.history) out.history = await readHistory(tmp, out);
      if (w.addresses) out.addresses = await readAddresses(tmp);
      if (w.searchEngines) { const r = await readKeywords(tmp); out.searchEngines = r.rows; out.skipped += r.skipped; }
      if (w.extensions) out.extensions = readExtensions(tmp, manifests);
      if (w.cards) {
        const rows = await query(path.join(tmp, 'Web Data'), 'SELECT * FROM credit_cards');
        if (rows.length && !a.preview) key ||= await storageKey(a.browserId, a.secretProvider);
        for (const r of rows) {
          const number = a.preview ? '' : decryptPassword(r.card_number_encrypted, key);
          if (a.preview || number) out.cards.push({ name: r.name_on_card || '', number, expMonth: r.expiration_month, expYear: r.expiration_year, nickname: r.nickname || '' }); else out.failed++;
        }
      }
      if (w.cookies) {
        if (!a.preview) key ||= await storageKey(a.browserId, a.secretProvider);
        const r = await readCookies(tmp, key, w.sessionCookies === true, a.preview, a.googleOnly === true); out.cookies = r.rows; out.skipped = r.skipped; out.failed = r.failed;
      }
      return out;
    } finally { key?.fill(0); }
  }, rootOf(a));
}
async function preview(a = {}) {
  if (!sourceOf(a) || !fs.existsSync(sourceOf(a))) throw Object.assign(new Error('that browser profile was not found'), { code: 'not-found' });
  const counts = {}, samples = {}, errors = {}, limited = {};
  for (const cat of process.platform === 'win32' ? ['bookmarks', 'history'] : CATEGORIES) {
    try {
      const r = await read({ ...a, preview: true, want: { [cat]: true, sessionCookies: true } }); counts[cat] = r[cat].length;
      if (r.limited?.[cat]) limited[cat] = r.limited[cat];
      const rows = cat === 'history' ? require('../pages/import-samples').distinct(r[cat]) : r[cat];
      samples[cat] = ['searchEngines', 'extensions'].includes(cat) ? rows : cat === 'cards' || cat === 'cookies' || cat === 'addresses' ? [] : rows.slice(0, 5).map(({ password, ...row }) => row);
    } catch { counts[cat] = 0; errors[cat] = 'This category could not be read'; }
  }
  return { counts, samples, errors, limited };
}
function keychainSecret(service, account) {
  const exec = args => new Promise(resolve => require('node:child_process').execFile('/usr/bin/security', args, { timeout: 120000, signal: copies.signal() }, (error, stdout) => resolve({ error, stdout })));
  const identity = ['-s', service, ...(account ? ['-a', account] : [])];
  return (async () => {
    const found = await exec(['find-generic-password', ...identity]);
    if (found.error?.code === 44) return null; // missing service: continue the ordered candidate list
    if (found.error) throw Object.assign(new Error('macOS did not unlock browser Safe Storage'), { code: 'cancelled' });
    const result = await exec(['find-generic-password', '-w', ...identity]);
    if (result.error) throw Object.assign(new Error('macOS did not unlock browser Safe Storage'), { code: 'cancelled' });
    return String(result.stdout).trim() || null;
  })();
}
module.exports = { MAX, limitRows, MAC_PROFILES, NAMES, SAFE_STORAGE_ACCOUNT, PROFILE_RE, CATEGORIES, profileDir, detect, preview, read, keychainSecret, withCopies, query, isWeb, tick, cookieDetails, _crypto: { keyFrom, decryptPassword } };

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
    const temps = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('epoch-import-')).sort().join();
    const tempsBefore = temps();
    try {
      assert.deepEqual(detect(fx.appSupport).filter(b => b.id !== 'helium'), [{ id: 'brave', name: 'Brave', profiles: ['Default', 'Profile 1'], profileNames: { Default: 'Personal', 'Profile 1': 'Work' } }]);
      assert.equal(detect(fx.appSupport).find(b => b.id === 'helium').name, 'Helium');
      const helium = await read({ browserId: 'helium', appSupport: fx.appSupport, want: { bookmarks: true, logins: true }, secretProvider: fx.heliumSecretProvider });
      assert.equal(helium.logins[0].password, fx.passwords[0]);
      assert.equal(helium.bookmarks[0].url, 'https://helium-fixture.test/');
      const cp = require('node:child_process'), realExec = cp.execFile, calls = [];
      cp.execFile = (bin, args, _opts, done) => { assert.equal(bin, '/usr/bin/security'); calls.push(args); done(null, fx.secret); };
      try {
        assert.equal(await keychainSecret('Helium Storage Key', 'Helium'), fx.secret);
        assert.deepEqual(calls, [['find-generic-password', '-s', 'Helium Storage Key', '-a', 'Helium'], ['find-generic-password', '-w', '-s', 'Helium Storage Key', '-a', 'Helium']]);
      } finally { cp.execFile = realExec; }
      const dir = profileDir('brave', { appSupport: fx.appSupport });
      const before = fs.readFileSync(path.join(dir, 'Login Data'));
      const p = await preview({ browserId: 'brave', appSupport: fx.appSupport });
      assert.deepEqual(p.counts, { logins: 3, cookies: 6, bookmarks: 3, history: 2, addresses: 1, cards: 1, searchEngines: 1, extensions: 1 }); // never-save row dropped, ftp bookmark dropped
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
