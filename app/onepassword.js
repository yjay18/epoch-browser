// Optional 1Password bridge: when the `op` CLI is installed and the owner enables it in settings, Dot can fill logins
// and 2FA codes on pages, save/update post-sign-in logins via stdin JSON, transfer Dot logins into 1Password (copy by
// default), and export 1Password-compatible CSV. Passwords/OTP reach MAIN and isolated autofill world only, never a
// renderer, prompt card, cache, argv, or log. In tests a fake `op` shim is injected; the real `op` is never run here.
// Self-check: node onepassword.js
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

let opPath = 'op'; // overridable for tests (a fake shim); never the real CLI in a test
const TIMEOUT_MS = 60000; // the owner may take a while to approve in 1Password
let cacheTtlMs = 5 * 60 * 1000;
const FILL_TTL_MS = 60 * 1000;
const MAX_BUF = 8 * 1024 * 1024;
const REF_ID = /^[A-Za-z0-9]{1,64}$/; // 1Password vault/item ids: never let a title or URL shape args or op:// refs

const metaCache = new Map(); // `${profileId}:${vaultId || '*'}` -> { at, items: [{ id, title, vaultId, username, urls, hasTotp }] }
const transferred = new Map(); // profileId -> Set<dotLoginId> confirmed created in 1Password
const recentFills = new Map(); // profileId -> Map<sha256, expiresAt>
let hooksBound = false;
let quitHookBound = false;

// An app started from Finder has a bare PATH, so look where Homebrew and the 1Password installer put `op`.
const bin = () => (opPath !== 'op' ? opPath : ['/opt/homebrew/bin/op', '/usr/local/bin/op'].find(p => fs.existsSync(p)) || 'op');
const profileKey = P => (P && P.id) ? String(P.id) : 'default';

function vaultIdOf(P) {
  try {
    const ss = require('./settings-store');
    const v = (P ? ss.of(P) : ss).get('vault');
    return v && typeof v.onepasswordVault === 'string' && REF_ID.test(v.onepasswordVault) ? v.onepasswordVault : '';
  } catch { return ''; }
}

/** Classify op stderr without ever leaking item names, secrets, or paths. */
function classifyOpError(stderr, code) {
  const s = String(stderr || '').toLowerCase();
  if (/sign in|not signed in|no accounts|session expired|authorization|biometric|touch id|authentication required|cancel|locked|connect.*1password|app integration/.test(s)) {
    return { error: 'locked', message: 'Unlock 1Password in the 1Password app and allow CLI access.' };
  }
  if (/isn't an item|not found|could not find|no matching|no one-time password|does not have.*one-time/.test(s)) {
    return { error: 'not-found', message: 'No matching item or code found in 1Password.' };
  }
  return { error: code === 'bad-output' ? 'bad-output' : 'op-failed', message: 'Could not complete request in 1Password.' };
}

/** Run `op <args>` directly via spawn (never a shell). Always closes stdin so `op` never hangs on [Y/n]. */
function execOp(args, { stdin, timeoutMs = TIMEOUT_MS, signal } = {}) {
  return new Promise(resolve => {
    if (signal && signal.aborted) { resolve({ ok: false, error: 'aborted', message: 'Canceled.' }); return; }
    const { spawn } = require('node:child_process');
    let child;
    try { child = spawn(bin(), args, { stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (err) {
      resolve(err && err.code === 'ENOENT'
        ? { ok: false, error: 'not-installed', message: 'Install the 1Password CLI to use 1Password.' }
        : { ok: false, error: 'op-failed', message: 'Could not start 1Password CLI.' });
      return;
    }
    let settled = false, timedOut = false, aborted = false, outBytes = 0, errBytes = 0;
    const out = [], err = [];
    const finish = res => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve(res);
    };
    const kill = () => {
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 400).unref();
    };
    const onAbort = () => { aborted = true; kill(); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    if (timer.unref) timer.unref();

    child.stdout.on('data', chunk => {
      outBytes += chunk.length;
      if (outBytes > MAX_BUF) { kill(); return; }
      out.push(chunk);
    });
    child.stderr.on('data', chunk => {
      errBytes += chunk.length;
      if (errBytes <= 64 * 1024) err.push(chunk);
    });
    child.on('error', e => {
      finish(e && e.code === 'ENOENT'
        ? { ok: false, error: 'not-installed', message: 'Install the 1Password CLI to use 1Password.' }
        : { ok: false, error: 'op-failed', message: 'Could not run 1Password CLI.' });
    });
    child.on('close', code => {
      if (timedOut) { finish({ ok: false, error: 'timeout', message: '1Password took too long to respond.' }); return; }
      if (aborted) { finish({ ok: false, error: 'aborted', message: 'Canceled.' }); return; }
      if (outBytes > MAX_BUF) { finish({ ok: false, error: 'op-failed', message: '1Password output was too large.' }); return; }
      const stdout = Buffer.concat(out).toString('utf8');
      if (code === 0) { finish({ ok: true, stdout }); return; }
      const stderr = Buffer.concat(err).toString('utf8');
      finish({ ok: false, ...classifyOpError(stderr) });
    });
    child.stdin.on('error', () => {});
    try {
      if (stdin !== undefined && stdin !== null) child.stdin.write(typeof stdin === 'string' ? stdin : JSON.stringify(stdin));
      child.stdin.end();
    } catch {}
  });
}

async function execOpJson(args, opts) {
  const r = await execOp(args, opts);
  if (!r.ok) return r;
  try { return { ok: true, data: JSON.parse(r.stdout || 'null') }; }
  catch { return { ok: false, error: 'bad-output', message: 'Could not read 1Password output.' }; }
}

/** stdout of `op <args>`, or null on any failure. Never logs stderr. */
async function run(args, opts) {
  const r = await execOp(args, opts);
  return r.ok ? r.stdout : null;
}

/** Turned on in P's settings (vault.onepassword; off by default; per profile, 17.9). */
function enabled(P) { try { const ss = require('./settings-store'), v = (P ? ss.of(P) : ss).get('vault'); return !!(v && v.onepassword); } catch { return false; } }
/** Does the `op` CLI answer? */
async function installed() { return /^\d+\.\d+/.test((await run(['--version'], { timeoutMs: 5000 })) || ''); }
/** Is the `op` CLI available and enabled in settings? */
async function available(P) { return enabled(P) && installed(); }

/** Build the argv for a read, so tests can assert it without running `op`. Pure. */
function readArgs(ref) { return ['read', String(ref)]; }

function parseHostPort(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const urlStr = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s.replace(/^\/+/, '');
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (!host) return null;
    return { host, bare: host.startsWith('www.') ? host.slice(4) : host, port: u.port || '' };
  } catch { return null; }
}

/** Does an item's `urls` array match `target` (www <-> apex, matching port when parsed)? Set `strict` for exact host match. */
function siteMatches(urls, target, strict = false) {
  const { siteKeyOf } = require('./vault');
  const tKey = siteKeyOf(target);
  const tParsed = parseHostPort(target);
  if (!tKey && !tParsed) return false;
  for (const u of Array.isArray(urls) ? urls : []) {
    const href = typeof u === 'string' ? u : (u && (u.href || u.url));
    if (!href) continue;
    const uParsed = parseHostPort(href);
    if (strict) {
      if (tKey && siteKeyOf(href) === tKey && (!uParsed || !tParsed || uParsed.port === tParsed.port)) return true;
      continue;
    }
    if (uParsed && tParsed) {
      if (uParsed.bare === tParsed.bare && uParsed.port === tParsed.port) return true;
    } else if (tKey && siteKeyOf(href) === tKey) {
      return true;
    }
  }
  return false;
}

function summarizeItem(it) {
  if (!it || !REF_ID.test(String(it.id || ''))) return null;
  const vaultId = it.vault && typeof it.vault.id === 'string' && REF_ID.test(it.vault.id) ? it.vault.id : '';
  if (it.vault && it.vault.id && !vaultId) return null;
  let username = String(it.additional_information || '').trim();
  let hasTotp = null;
  if (Array.isArray(it.fields)) {
    hasTotp = it.fields.some(f => f && (f.type === 'OTP' || f.purpose === 'OTP'));
    if (!username) {
      const uf = it.fields.find(f => f && (f.purpose === 'USERNAME' || f.id === 'username' || String(f.label || '').toLowerCase() === 'username'));
      if (uf && typeof uf.value === 'string') username = uf.value.trim();
    }
  }
  const urls = Array.isArray(it.urls)
    ? it.urls.map(u => (typeof u === 'string' ? { href: u } : u && u.href ? { href: String(u.href), primary: !!u.primary } : null)).filter(Boolean)
    : [];
  return { id: String(it.id), title: String(it.title || '').slice(0, 120), vaultId, username, urls, hasTotp };
}

function cacheKey(P, vaultId) { return `${profileKey(P)}:${vaultId || '*'}`; }

function getWarmBucket(P, vaultId) {
  const key = cacheKey(P, vaultId);
  const entry = metaCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > cacheTtlMs) { metaCache.delete(key); return null; }
  return entry;
}

function clearCache(profileId) {
  if (!profileId) { metaCache.clear(); return; }
  const prefix = `${String(profileId)}:`;
  for (const k of metaCache.keys()) if (k.startsWith(prefix)) metaCache.delete(k);
}

function updateCachedMeta(P, itemId, patch) {
  const prefix = `${profileKey(P)}:`;
  for (const [k, entry] of metaCache.entries()) {
    if (!k.startsWith(prefix)) continue;
    const hit = entry.items.find(x => x.id === itemId);
    if (hit) Object.assign(hit, patch);
  }
}

/** Synchronously inspect warm cache for `siteOrUrl`: returns matching metadata array, or `null` if cold/expired. */
function peekCachedMatches(P, siteOrUrl) {
  if (!enabled(P)) return null;
  const entry = getWarmBucket(P, vaultIdOf(P));
  if (!entry) return null;
  return entry.items.filter(it => siteMatches(it.urls, siteOrUrl, false));
}

/** Query 1Password login items (metadata only; never passwords) and cache for 5 min. */
async function listMatches(P, siteOrUrl, { refresh = false, signal } = {}) {
  if (!await available(P)) return { ok: false, error: 'unavailable', items: [] };
  const vault = vaultIdOf(P);
  let entry = refresh ? null : getWarmBucket(P, vault);
  if (!entry) {
    const args = ['item', 'list', '--categories', 'Login', '--format', 'json', ...(vault ? ['--vault', vault] : [])];
    const r = await execOpJson(args, { signal });
    if (!r.ok) return { ...r, items: [] };
    if (!Array.isArray(r.data)) return { ok: false, error: 'bad-output', items: [] };
    const items = r.data.map(summarizeItem).filter(Boolean);
    entry = { at: Date.now(), items };
    metaCache.set(cacheKey(P, vault), entry);
  }
  const items = siteOrUrl ? entry.items.filter(it => siteMatches(it.urls, siteOrUrl, false)) : entry.items.slice();
  return { ok: true, items };
}

function fieldValue(fields, pred) {
  if (!Array.isArray(fields)) return '';
  const hit = fields.find(f => f && pred(f));
  return hit && hit.value != null ? String(hit.value) : '';
}

/** Fetch one Login credential by ID (MAIN ONLY). Never caches the password or TOTP secret. */
async function getCredential(P, itemId, vaultId = '', opts = {}) {
  if (!REF_ID.test(String(itemId || ''))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password item id.' };
  const vault = vaultId && REF_ID.test(String(vaultId)) ? String(vaultId) : vaultIdOf(P);
  if (vaultId && !REF_ID.test(String(vaultId))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password vault id.' };
  const args = ['item', 'get', String(itemId), '--format', 'json', ...(vault ? ['--vault', vault] : [])];
  const r = await execOpJson(args, opts);
  if (!r.ok) return r;
  const it = r.data;
  if (!it || typeof it !== 'object') return { ok: false, error: 'bad-output', message: 'Could not read 1Password item.' };
  const fields = Array.isArray(it.fields) ? it.fields : [];
  const username = fieldValue(fields, f => f.purpose === 'USERNAME' || f.id === 'username' || String(f.label || '').toLowerCase() === 'username');
  const password = fieldValue(fields, f => f.purpose === 'PASSWORD' || f.id === 'password' || String(f.label || '').toLowerCase() === 'password');
  const hasTotp = fields.some(f => f.type === 'OTP' || f.purpose === 'OTP');
  const hasPasskey = fields.some(f => f.type === 'PASSKEY' || f.purpose === 'PASSKEY');
  updateCachedMeta(P, String(itemId), { ...(username ? { username } : {}), hasTotp });
  if (!password) return { ok: false, error: 'not-found', message: 'That 1Password item has no saved password.' };
  return {
    ok: true,
    id: String(it.id || itemId),
    title: String(it.title || ''),
    vaultId: (it.vault && it.vault.id) || vault,
    username,
    password,
    hasTotp,
    hasPasskey
  };
}

/** Ask 1Password CLI for the live TOTP code of `itemId`. */
async function getOtp(P, itemId, vaultId = '', opts = {}) {
  if (!REF_ID.test(String(itemId || ''))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password item id.' };
  const vault = vaultId && REF_ID.test(String(vaultId)) ? String(vaultId) : vaultIdOf(P);
  if (vaultId && !REF_ID.test(String(vaultId))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password vault id.' };
  const args = ['item', 'get', String(itemId), '--otp', ...(vault ? ['--vault', vault] : [])];
  const r = await execOp(args, opts);
  if (!r.ok) {
    if (r.error === 'not-found') updateCachedMeta(P, String(itemId), { hasTotp: false });
    return r;
  }
  const code = String(r.stdout || '').trim();
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) {
    updateCachedMeta(P, String(itemId), { hasTotp: false });
    return { ok: false, error: 'no-otp', message: 'No one-time code saved on that 1Password item.' };
  }
  updateCachedMeta(P, String(itemId), { hasTotp: true });
  return { ok: true, code };
}

/**
 * Ask 1Password for the Login item of `site` (optionally one username); the owner approves in 1Password.
 * Returns { username, password } to MAIN ONLY, or null. Strictly matches exact siteKeyOf for existing agent/login flows.
 */
async function fetchItem(site, username, P, signal) {
  const { siteKeyOf } = require('./vault');
  const key = siteKeyOf(site);
  if (!key) return null;
  const vault = vaultIdOf(P);
  let items;
  try {
    const args = ['item', 'list', '--categories', 'Login', '--format', 'json', ...(vault ? ['--vault', vault] : [])];
    items = JSON.parse((await run(args, { signal })) || 'null');
  } catch { return null; }
  if (!Array.isArray(items)) return null;
  const hit = items.find(it => it && Array.isArray(it.urls) && it.urls.some(u => u && siteKeyOf(u.href) === key) &&
    (!username || it.additional_information === username) && it.vault && REF_ID.test(it.vault.id) && REF_ID.test(it.id));
  if (!hit) return null;
  const ref = field => `op://${hit.vault.id}/${hit.id}/${field}`;
  const strip = s => s.replace(/\r?\n$/, ''); // `op read` ends with a newline
  const password = await run(readArgs(ref('password')), { signal });
  if (!password || !strip(password)) return null;
  const user = await run(readArgs(ref('username')), { signal });
  return { username: strip(user || ''), password: strip(password) };
}

/** Remember a credential just filled via 1Password (sha256 only) so post-login save doesn't re-prompt. */
function rememberFilled(P, originOrSite, username, password) {
  const { siteKeyOf } = require('./vault');
  const site = siteKeyOf(originOrSite);
  if (!site || !password) return;
  const hash = crypto.createHash('sha256').update(`${site}\0${String(username || '')}\0${String(password)}`).digest('hex');
  const k = profileKey(P);
  let bag = recentFills.get(k);
  if (!bag) { bag = new Map(); recentFills.set(k, bag); }
  const now = Date.now();
  for (const [h, exp] of bag.entries()) if (exp <= now) bag.delete(h);
  bag.set(hash, now + FILL_TTL_MS);
}

function wasRecentlyFilled(P, originOrSite, username, password) {
  const { siteKeyOf } = require('./vault');
  const site = siteKeyOf(originOrSite);
  if (!site || !password) return false;
  const bag = recentFills.get(profileKey(P));
  if (!bag || !bag.size) return false;
  const hash = crypto.createHash('sha256').update(`${site}\0${String(username || '')}\0${String(password)}`).digest('hex');
  const exp = bag.get(hash);
  if (!exp) return false;
  if (exp <= Date.now()) { bag.delete(hash); return false; }
  return true;
}

function normalizeOriginHref(origin, site) {
  if (origin) {
    try {
      const u = new URL(origin);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
    } catch {}
  }
  return site ? `https://${site}` : '';
}

/** Create a new Login item in 1Password via stdin JSON (never secrets in argv). */
async function createItem(P, { origin, site, title, username = '', password, totp, vaultId, _skipAvailableCheck = false } = {}) {
  if (P && P.incognito) return { ok: false, error: 'refused', message: 'Not available in a Private window.' };
  const { siteKeyOf, isCard, totpUri } = require('./vault');
  if (!_skipAvailableCheck && !await available(P)) return { ok: false, error: 'unavailable', message: 'Turn on 1Password in Settings first.' };
  if (!password || typeof password !== 'string') return { ok: false, error: 'bad-input', message: 'Password is empty.' };
  if (isCard(password) || isCard(username)) return { ok: false, error: 'refused', message: 'Card numbers cannot be stored as logins.' };
  if (vaultId && !REF_ID.test(String(vaultId))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password vault id.' };
  const vault = vaultId ? String(vaultId) : vaultIdOf(P);
  const resolvedSite = siteKeyOf(origin) || String(site || '').trim().toLowerCase();
  if (!resolvedSite) return { ok: false, error: 'bad-input', message: 'Invalid website origin.' };
  const href = normalizeOriginHref(origin, resolvedSite);
  const fields = [
    { id: 'username', type: 'STRING', purpose: 'USERNAME', label: 'username', value: String(username || '') },
    { id: 'password', type: 'CONCEALED', purpose: 'PASSWORD', label: 'password', value: String(password) }
  ];
  let hasTotp = false;
  if (totp) {
    const uri = typeof totp === 'string' ? totp : totpUri({ site: resolvedSite, username, totp });
    if (uri) {
      fields.push({ id: 'one_time_password', type: 'OTP', label: 'one-time password', value: uri });
      hasTotp = true;
    }
  }
  const body = {
    title: String(title || resolvedSite || 'Login').slice(0, 120),
    category: 'LOGIN',
    urls: href ? [{ primary: true, href }] : [],
    fields
  };
  const args = ['item', 'create', '--format', 'json', ...(vault ? ['--vault', vault] : []), '-'];
  const r = await execOpJson(args, { stdin: JSON.stringify(body) });
  if (!r.ok) return r;
  const createdId = r.data && typeof r.data.id === 'string' ? r.data.id : '';
  if (!REF_ID.test(createdId)) return { ok: false, error: 'bad-output', message: '1Password did not return a valid item id.' };
  const resVaultId = (r.data.vault && REF_ID.test(String(r.data.vault.id || '')) && r.data.vault.id) || vault;
  const entry = getWarmBucket(P, vaultIdOf(P));
  if (entry && (!vault || !vaultIdOf(P) || vault === vaultIdOf(P))) {
    entry.items.unshift({ id: createdId, title: body.title, vaultId: resVaultId, username: String(username || ''), urls: body.urls, hasTotp });
  }
  return { ok: true, id: createdId, vaultId: resVaultId };
}

/** Update an existing 1Password Login item's password via stdin JSON, refusing items that hold passkeys. */
async function updateItem(P, itemId, { username, password, vaultId } = {}) {
  if (P && P.incognito) return { ok: false, error: 'refused', message: 'Not available in a Private window.' };
  const { isCard } = require('./vault');
  if (!await available(P)) return { ok: false, error: 'unavailable', message: 'Turn on 1Password in Settings first.' };
  if (!REF_ID.test(String(itemId || ''))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password item id.' };
  if (!password || typeof password !== 'string') return { ok: false, error: 'bad-input', message: 'Password is empty.' };
  if (isCard(password) || isCard(username)) return { ok: false, error: 'refused', message: 'Card numbers cannot be stored as logins.' };
  if (vaultId && !REF_ID.test(String(vaultId))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password vault id.' };
  const vault = vaultId ? String(vaultId) : vaultIdOf(P);

  const got = await execOpJson(['item', 'get', String(itemId), '--format', 'json', ...(vault ? ['--vault', vault] : [])]);
  if (!got.ok) return got;
  const item = got.data;
  if (!item || typeof item !== 'object') return { ok: false, error: 'bad-output', message: 'Could not read 1Password item.' };
  const fields = Array.isArray(item.fields) ? item.fields.map(f => (f ? { ...f } : f)) : [];
  if (fields.some(f => f && (f.type === 'PASSKEY' || f.purpose === 'PASSKEY'))) {
    return { ok: false, error: 'has-passkey', message: 'Not updated in 1Password because this item contains a passkey.' };
  }
  let pwUpdated = false;
  for (const f of fields) {
    if (f && (f.purpose === 'PASSWORD' || f.id === 'password' || String(f.label || '').toLowerCase() === 'password')) {
      f.value = String(password);
      pwUpdated = true;
      break;
    }
  }
  if (!pwUpdated) fields.push({ id: 'password', type: 'CONCEALED', purpose: 'PASSWORD', label: 'password', value: String(password) });
  if (typeof username === 'string' && username) {
    const uf = fields.find(f => f && (f.purpose === 'USERNAME' || f.id === 'username' || String(f.label || '').toLowerCase() === 'username'));
    if (uf && !uf.value) uf.value = username;
    else if (!uf) fields.push({ id: 'username', type: 'STRING', purpose: 'USERNAME', label: 'username', value: username });
  }
  const next = { ...item, fields };
  const args = ['item', 'edit', String(itemId), '--format', 'json', ...(vault ? ['--vault', vault] : [])];
  const edited = await execOpJson(args, { stdin: JSON.stringify(next) });
  if (!edited.ok) return edited;
  return { ok: true, id: (edited.data && REF_ID.test(String(edited.data.id || '')) && edited.data.id) || String(itemId) };
}

/** List accessible 1Password vaults ({ id, name }). */
async function listVaults(P) {
  if (!await available(P)) return { ok: false, error: 'unavailable', vaults: [] };
  const r = await execOpJson(['vault', 'list', '--format', 'json']);
  if (!r.ok) return { ...r, vaults: [] };
  if (!Array.isArray(r.data)) return { ok: false, error: 'bad-output', vaults: [] };
  const vaults = r.data
    .filter(v => v && REF_ID.test(String(v.id || '')))
    .map(v => ({ id: String(v.id), name: String(v.name || v.id) }));
  return { ok: true, vaults };
}

/** Settings status report; only invokes `op vault list` when `fetchVaults` is explicitly true. */
async function status(P, { fetchVaults = false } = {}) {
  const inst = await installed();
  const en = enabled(P);
  const vaultId = vaultIdOf(P);
  const warm = Boolean(getWarmBucket(P, vaultId));
  const transferredCount = (transferred.get(profileKey(P)) && transferred.get(profileKey(P)).size) || 0;
  let vaults = [];
  let locked = false;
  let message = '';
  if (fetchVaults && inst && en) {
    const vr = await listVaults(P);
    if (vr.ok) vaults = vr.vaults;
    else { locked = vr.error === 'locked'; message = vr.message || ''; }
  }
  return { ok: true, installed: inst, enabled: en, vaultId, unlocked: warm, vaults, locked, message, transferredCount };
}

/** Copy Dot logins (+ TOTP) into 1Password (Touch-ID gated, dedups exact site+username, preserves Dot entries by default). */
async function transferFromVault(P, { vaultId } = {}) {
  if (P && P.incognito) return { ok: false, error: 'refused', message: 'Not available in a Private window.' };
  if (!await available(P)) return { ok: false, error: 'unavailable', message: 'Turn on 1Password and install the CLI first.' };
  const vaultMod = require('./vault');
  if (vaultId && !REF_ID.test(String(vaultId))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password vault id.' };
  if (!await vaultMod.confirmOwner('transfer saved Dot logins to 1Password')) {
    return { ok: false, error: 'not-approved', message: 'Touch ID did not confirm' };
  }
  let logins;
  try { logins = await vaultMod.of(P).exportAll(); }
  catch (e) {
    if (e && e.code === 'locked') return { ok: false, error: 'locked', message: 'Dot’s login vault could not be unlocked.' };
    return { ok: false, error: 'internal', message: 'Could not read Dot’s saved logins.' };
  }
  const targetVault = vaultId ? String(vaultId) : vaultIdOf(P);
  if (!logins.length) {
    return { ok: true, total: 0, created: 0, skipped: 0, failed: 0, transferredCount: (transferred.get(profileKey(P))?.size || 0) };
  }

  // List existing items in target vault once so exact site+username duplicates are skipped without recreating.
  const listArgs = ['item', 'list', '--categories', 'Login', '--format', 'json', ...(targetVault ? ['--vault', targetVault] : [])];
  const existingRes = await execOpJson(listArgs);
  if (!existingRes.ok) return existingRes;
  if (!Array.isArray(existingRes.data)) return { ok: false, error: 'bad-output', message: 'Could not read existing 1Password logins.' };

  const existingKeys = new Set();
  for (const raw of existingRes.data) {
    const s = summarizeItem(raw);
    if (!s) continue;
    const uKey = String(s.username || '').trim().toLowerCase();
    for (const u of s.urls) {
      const k = vaultMod.siteKeyOf(u.href);
      if (k) existingKeys.add(`${k}\0${uKey}`);
    }
  }

  const pk = profileKey(P);
  let verified = transferred.get(pk);
  if (!verified) { verified = new Set(); transferred.set(pk, verified); }
  let created = 0, skipped = 0, failed = 0, firstError = null;
  for (const l of logins) {
    const site = l.site || vaultMod.siteKeyOf(l.origin);
    const uKey = String(l.username || '').trim().toLowerCase();
    const dedupKey = `${site}\0${uKey}`;
    if (existingKeys.has(dedupKey)) { skipped++; continue; }
    const cr = await createItem(P, {
      origin: l.origin,
      site,
      title: site,
      username: l.username,
      password: l.password,
      totp: l.totp,
      vaultId: targetVault,
      _skipAvailableCheck: true
    });
    if (cr.ok && REF_ID.test(cr.id)) {
      created++;
      existingKeys.add(dedupKey);
      verified.add(l.id);
    } else {
      failed++;
      if (!firstError) firstError = cr;
      if (cr.error === 'locked' || cr.error === 'not-installed' || cr.error === 'timeout') break;
    }
  }
  clearCache(pk);
  return {
    ok: true,
    total: logins.length,
    created,
    skipped,
    failed,
    message: firstError && !created && failed ? firstError.message : '',
    transferredCount: verified.size
  };
}

/** Delete ONLY Dot logins verified transferred to 1Password in this session, gated on Touch ID. */
async function clearTransferred(P) {
  if (P && P.incognito) return { ok: false, error: 'refused', message: 'Not available in a Private window.' };
  const pk = profileKey(P);
  const verified = transferred.get(pk);
  if (!verified || !verified.size) return { ok: true, removed: 0, transferredCount: 0 };
  const vaultMod = require('./vault');
  if (!await vaultMod.confirmOwner('remove transferred logins from Dot')) {
    return { ok: false, error: 'not-approved', message: 'Touch ID did not confirm' };
  }
  let removed = 0;
  try { removed = await vaultMod.of(P).removeMany([...verified]); }
  catch (e) {
    if (e && e.code === 'locked') return { ok: false, error: 'locked', message: 'Dot’s login vault could not be unlocked.' };
    return { ok: false, error: 'internal', message: 'Could not update Dot’s login vault.' };
  }
  verified.clear();
  transferred.delete(pk);
  return { ok: true, removed, transferredCount: 0 };
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Format Dot logins into 1Password-compatible CSV (`Title,Website,Username,Password,OTPAuth,Notes`). */
function formatCsv(rows) {
  const { totpUri, siteKeyOf } = require('./vault');
  const lines = ['Title,Website,Username,Password,OTPAuth,Notes'];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.password) continue;
    const site = r.site || siteKeyOf(r.origin) || '';
    const website = normalizeOriginHref(r.origin, site);
    const otp = r.totp ? totpUri({ site, username: r.username, totp: r.totp }) : '';
    lines.push([site, website, r.username || '', r.password, otp, ''].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

/** Touch-ID-gated CSV export written with 0o600 permissions for fallback import into 1Password. */
async function exportCsv(P, win, opts = {}) {
  if (P && P.incognito) return { ok: false, error: 'refused', message: 'Not available in a Private window.' };
  const vaultMod = require('./vault');
  if (!await vaultMod.confirmOwner('export saved Dot logins to CSV')) {
    return { ok: false, error: 'not-approved', message: 'Touch ID did not confirm' };
  }
  let rows;
  try { rows = await vaultMod.of(P).exportAll(); }
  catch (e) {
    if (e && e.code === 'locked') return { ok: false, error: 'locked', message: 'Dot’s login vault could not be unlocked.' };
    return { ok: false, error: 'internal', message: 'Could not read Dot’s saved logins.' };
  }
  let outPath = opts && typeof opts.filePath === 'string' ? opts.filePath : '';
  if (!outPath) {
    const { dialog } = require('electron');
    const dialogOpts = {
      title: 'Export logins for 1Password',
      defaultPath: 'dot-logins-1password.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    };
    const res = (win && !win.isDestroyed())
      ? await dialog.showSaveDialog(win, dialogOpts)
      : await dialog.showSaveDialog(dialogOpts);
    if (res.canceled || !res.filePath) return { ok: true, canceled: true, count: 0 };
    outPath = res.filePath;
  }
  fs.writeFileSync(outPath, formatCsv(rows), { mode: 0o600, encoding: 'utf8' });
  try { fs.chmodSync(outPath, 0o600); } catch {}
  return { ok: true, count: rows.length, filePath: outPath };
}

/** For tests only: point at a fake `op` shim and reset session caches. */
function _setOpPath(p) {
  opPath = String(p || 'op');
  clearCache();
  transferred.clear();
  recentFills.clear();
}
function _setCacheTtl(ms) { cacheTtlMs = Math.max(0, Number(ms) || 0); }

function register(ctx) {
  if (ctx && ctx.handle) {
    ctx.handle('onepassword:status', async (p, { profile }) => status(profile, { fetchVaults: Boolean(p && p.fetchVaults) }), 'settings');
    ctx.handle('onepassword:transfer', async (p, { profile }) => transferFromVault(profile, { vaultId: p && p.vaultId }), 'settings');
    ctx.handle('onepassword:clear-transferred', async (_, { profile }) => clearTransferred(profile), 'settings');
    ctx.handle('onepassword:export-csv', async (p, { profile, W }) => exportCsv(profile, W && W.win, p), 'settings');
  }
  try {
    const { app, powerMonitor } = require('electron');
    if (powerMonitor && !hooksBound) {
      hooksBound = true;
      powerMonitor.on('suspend', () => clearCache());
      powerMonitor.on('lock-screen', () => clearCache());
    }
    if (app && !quitHookBound) {
      quitHookBound = true;
      app.on('before-quit', () => clearCache());
    }
  } catch {}
}

module.exports = {
  available,
  installed,
  enabled,
  fetchItem,
  readArgs,
  siteMatches,
  peekCachedMatches,
  listMatches,
  getCredential,
  getOtp,
  createItem,
  updateItem,
  listVaults,
  status,
  transferFromVault,
  clearTransferred,
  clearCache,
  rememberFilled,
  wasRecentlyFilled,
  formatCsv,
  exportCsv,
  register,
  _setOpPath,
  _setCacheTtl
};

// node onepassword.js : full bridge self-check against a fake `op` shim (never the real CLI).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  assert.deepEqual(readArgs('op://vault/item/password'), ['read', 'op://vault/item/password']);
  require('electron');
  require.cache[require.resolve('electron')].exports = {
    safeStorage: {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async s => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
      decryptStringAsync: async b => {
        const s = b.toString();
        if (!s.startsWith('ENC:')) throw new Error('bad');
        return { result: Buffer.from(s.slice(4), 'base64').toString(), shouldReEncrypt: false };
      }
    },
    systemPreferences: { canPromptTouchID: () => { throw new Error('real Touch ID touched in a test'); } }
  };
  (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-op-'));
    const vaultMod = require('./vault');
    const ss = require('./settings-store');
    try {
      const shim = path.join(tmp, 'op');
      const stateFile = path.join(tmp, 'state.json');
      const calls = path.join(tmp, 'calls.log');
      const initialState = {
        items: [
          { id: 'evil1', title: 'x', vault: { id: '../../x' }, urls: [{ href: 'https://example.com' }] },
          {
            id: 'item1', title: 'Example', vault: { id: 'vault1' }, additional_information: 'ann',
            urls: [{ href: 'https://example.com/login', primary: true }],
            fields: [
              { id: 'username', purpose: 'USERNAME', label: 'username', value: 'ann' },
              { id: 'password', purpose: 'PASSWORD', label: 'password', value: 's3cret pw' },
              { id: 'otp', type: 'OTP', purpose: 'OTP', label: 'one-time password', value: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' }
            ]
          },
          { id: 'item2', title: 'Other', vault: { id: 'vault1' }, urls: [{ href: 'https://other.test' }], fields: [] },
          {
            id: 'item3', title: 'Passkey', vault: { id: 'vault1' }, additional_information: 'pk',
            urls: [{ href: 'https://passkey.test' }],
            fields: [
              { id: 'username', purpose: 'USERNAME', label: 'username', value: 'pk' },
              { id: 'password', purpose: 'PASSWORD', label: 'password', value: 'pkpw' },
              { id: 'pk1', type: 'PASSKEY', purpose: 'PASSKEY', label: 'Passkey' }
            ]
          }
        ],
        vaults: [{ id: 'vault1', name: 'Personal' }, { id: 'vault2', name: 'Work' }],
        nextId: 10,
        otp: { item1: '123456' }
      };
      fs.writeFileSync(stateFile, JSON.stringify(initialState));
      fs.writeFileSync(shim, `#!${process.execPath}
const fs = require('fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, stdin }) + '\\n');
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
if (args[0] === '--version') { console.log('2.39.0'); }
else if (args[0] === 'vault' && args[1] === 'list') { console.log(JSON.stringify(state.vaults)); }
else if (args[0] === 'item' && args[1] === 'list') {
  const v = flag('--vault');
  const rows = v ? state.items.filter(x => x.vault && x.vault.id === v) : state.items;
  console.log(JSON.stringify(rows.map(({ fields, ...summary }) => summary)));
}
else if (args[0] === 'read') {
  if (args[1] === 'op://vault1/item1/username') console.log('ann');
  else if (args[1] === 'op://vault1/item1/password') console.log('s3cret pw');
  else process.exit(1);
}
else if (args[0] === 'item' && args[1] === 'get') {
  const id = args[2];
  const hit = state.items.find(x => x.id === id);
  if (!hit) { console.error('not found'); process.exit(1); }
  if (args.includes('--otp')) {
    if (state.otp[id]) console.log(state.otp[id]);
    else { console.error('no one-time password'); process.exit(1); }
  } else {
    console.log(JSON.stringify(hit));
  }
}
else if (args[0] === 'item' && args[1] === 'create') {
  const payload = JSON.parse(stdin);
  const v = flag('--vault') || 'vault1';
  const id = 'created' + (state.nextId++);
  const uf = (payload.fields || []).find(f => f.purpose === 'USERNAME');
  const item = { ...payload, id, vault: { id: v }, additional_information: uf ? uf.value : '' };
  state.items.push(item);
  fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state));
  console.log(JSON.stringify({ id, title: item.title, vault: { id: v }, urls: item.urls }));
}
else if (args[0] === 'item' && args[1] === 'edit') {
  const id = args[2];
  const idx = state.items.findIndex(x => x.id === id);
  if (idx < 0) process.exit(1);
  const next = JSON.parse(stdin);
  state.items[idx] = { ...next, id };
  fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state));
  console.log(JSON.stringify({ id }));
}
else process.exit(1);
`, { mode: 0o755 });

      _setOpPath(path.join(tmp, 'missing-op'));
      assert.equal(await installed(), false);
      _setOpPath(shim);
      assert.equal(await installed(), true);
      assert.equal(enabled(), false, 'off unless turned on in settings');
      assert.equal(await available(), false);

      assert.deepEqual(await fetchItem('https://example.com/login'), { username: 'ann', password: 's3cret pw' });
      assert.equal(await fetchItem('https://accounts.example.com'), null, 'another host of the domain is not the saved site');
      assert.deepEqual(await fetchItem('example.com', 'ann'), { username: 'ann', password: 's3cret pw' });
      assert.equal(await fetchItem('example.com', 'bob'), null);
      assert.equal(await fetchItem('other.test'), null, 'no password field -> null');
      assert.equal(await fetchItem('nothing.test'), null);
      assert.equal(await fetchItem(''), null);

      assert.equal(siteMatches([{ href: 'https://www.github.com/login' }], 'https://github.com/'), true);
      assert.equal(siteMatches([{ href: 'https://accounts.github.com' }], 'https://github.com/'), false);
      assert.equal(siteMatches([{ href: 'http://127.0.0.1:4100/login' }], 'http://127.0.0.1:4100/home'), true);
      assert.equal(siteMatches([{ href: 'http://127.0.0.1:4100/login' }], 'http://127.0.0.1:9999/home'), false);

      // Enable 1Password for a fake profile
      let vaultSetting = { enabled: true, onepassword: true, onepasswordVault: '' };
      const origOf = ss.of;
      ss.of = () => ({ get: () => vaultSetting });
      const profileDir = path.join(tmp, 'prof');
      fs.mkdirSync(profileDir, { recursive: true });
      const P = { id: 'test-op-prof', dir: profileDir };
      try {
        // status(fetchVaults: false) may check --version via installed() but must NEVER invoke `op vault list` or `item`
        const beforeCalls = fs.readFileSync(calls, 'utf8').trim().split('\n').length;
        const stNoFetch = await status(P);
        assert.equal(stNoFetch.ok, true);
        assert.equal(stNoFetch.vaults.length, 0);
        const noFetchNew = fs.readFileSync(calls, 'utf8').trim().split('\n').slice(beforeCalls).map(l => JSON.parse(l).args);
        assert.ok(noFetchNew.every(a => a[0] === '--version'), 'status(fetchVaults: false) never lists vaults or items');

        // status(fetchVaults: true) returns vaults
        const stFetch = await status(P, { fetchVaults: true });
        assert.deepEqual(stFetch.vaults.map(v => v.name), ['Personal', 'Work']);

        // Cold vs warm metadata cache
        assert.equal(peekCachedMatches(P, 'https://example.com'), null, 'cold cache -> null');
        const m1 = await listMatches(P, 'https://www.example.com');
        assert.equal(m1.ok, true);
        assert.equal(m1.items.length, 1);
        assert.ok(!('password' in m1.items[0]), 'cache holds no password');
        const callsAfterList = fs.readFileSync(calls, 'utf8').trim().split('\n').length;
        const m2 = peekCachedMatches(P, 'https://example.com/a');
        assert.equal(m2.length, 1);
        const m3 = await listMatches(P, 'https://example.com/b');
        assert.equal(m3.items.length, 1);
        const warmNew = fs.readFileSync(calls, 'utf8').trim().split('\n').slice(callsAfterList).map(l => JSON.parse(l).args);
        assert.ok(warmNew.every(a => a[0] === '--version'), 'warm cache serves without re-running op item list');

        // getCredential + getOtp
        const cred = await getCredential(P, 'item1');
        assert.equal(cred.ok, true);
        assert.equal(cred.password, 's3cret pw');
        assert.equal(cred.hasTotp, true);
        assert.equal((await getOtp(P, 'item1')).code, '123456');
        assert.equal((await getOtp(P, 'item2')).ok, false);

        // recent fill sha256 check
        rememberFilled(P, 'https://example.com/login', 'ann', 's3cret pw');
        assert.equal(wasRecentlyFilled(P, 'https://example.com', 'ann', 's3cret pw'), true);
        assert.equal(wasRecentlyFilled(P, 'https://example.com', 'ann', 'other'), false);

        // createItem + updateItem (including incognito guard, card guard & passkey guard)
        assert.equal((await createItem({ id: 'incog', incognito: true }, { origin: 'https://a.test', username: 'u', password: 'p' })).error, 'refused');
        assert.equal((await createItem(P, { origin: 'https://shop.test', username: 'a', password: '4111 1111 1111 1111' })).error, 'refused');
        const cr = await createItem(P, { origin: 'https://newsite.test', username: 'u@x', password: 'TopSecret=1,2"3', totp: { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1' } });
        assert.equal(cr.ok, true);
        assert.equal((await updateItem(P, cr.id, { password: 'UpdatedPw!9' })).ok, true);
        assert.equal((await updateItem(P, 'item3', { password: 'nope' })).error, 'has-passkey');

        // Touch-ID-gated vault transfer (copy by default) + verified clear + CSV export
        const V = vaultMod.of(P);
        await V.ready;
        await V.save({ origin: 'https://example.com', username: 'ann', password: 'dup' }); // duplicate -> skipped
        await V.save({ origin: 'https://move1.test', username: 'm1', password: 'pw=1,2"3' });
        await V.save({ origin: 'https://move2.test', username: 'm2', password: 'pw2' });
        const m1Row = V.listFor('move1.test')[0];
        vaultMod._setTouchId(async () => true);
        await V.setTotp(m1Row.id, 'JBSWY3DPEHPK3PXP');

        vaultMod._setTouchId(async () => false);
        assert.equal((await transferFromVault(P)).error, 'not-approved');
        assert.equal((await exportCsv(P, null, { filePath: path.join(tmp, 'out.csv') })).error, 'not-approved');

        vaultMod._setTouchId(async () => true);
        const tr = await transferFromVault(P);
        assert.equal(tr.ok, true);
        assert.equal(tr.created, 2);
        assert.equal(tr.skipped, 1);
        assert.equal(tr.transferredCount, 2);
        assert.equal(V.listFor().length, 3, 'copy by default retains all Dot logins');

        const csvPath = path.join(tmp, 'export.csv');
        const ex = await exportCsv(P, null, { filePath: csvPath });
        assert.equal(ex.ok, true);
        assert.equal(ex.count, 3);
        assert.equal(fs.statSync(csvPath).mode & 0o777, 0o600);
        const csvText = fs.readFileSync(csvPath, 'utf8');
        assert.ok(csvText.includes('"pw=1,2""3"') && csvText.includes('otpauth://totp/move1.test%3Am1'));

        const clr = await clearTransferred(P);
        assert.equal(clr.ok, true);
        assert.equal(clr.removed, 2);
        assert.equal(V.listFor().length, 1, 'untransferred duplicate remains in Dot');

        // Zero secrets in op argv logs
        const rawCalls = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
        for (const c of rawCalls) {
          const argvStr = JSON.stringify(c.args);
          assert.ok(!argvStr.includes('TopSecret'), 'secret never appears in op argv');
          assert.ok(!argvStr.includes('UpdatedPw!9'), 'updated password never appears in op argv');
          assert.ok(!argvStr.includes('pw=1,2'), 'transferred password never appears in op argv');
        }
        assert.ok(!fs.readFileSync(calls, 'utf8').includes('../'), 'an unsafe vault id never reaches op');
        clearCache(P.id);
        assert.equal(peekCachedMatches(P, 'https://example.com'), null);
        vaultMod.of.drop(P.id);
      } finally {
        ss.of = origOf;
        vaultMod._setTouchId(null);
      }
      console.log('onepassword self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
