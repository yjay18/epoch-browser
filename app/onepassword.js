// Optional 1Password bridge: when the `op` CLI is installed and the owner enables it in settings, Epoch can fill logins
// and 2FA codes on pages, save post-sign-in logins via stdin JSON, transfer Epoch logins into 1Password (copy by
// default), and export 1Password-compatible CSV. Passwords/OTP reach MAIN and isolated autofill world only, never a
// renderer, prompt card, cache, argv, or log. In tests a fake `op` shim is injected; the real `op` is never run here.
// Self-check: node onepassword.js
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

let opPath = 'op'; // overridable for tests (a fake shim); never the real CLI in a test
let customVerifier = null; // overridable for tests only; packaged app always uses verifyBinary
const TIMEOUT_MS = 60000; // the owner may take a while to approve in 1Password
const VERIFY_TIMEOUT_MS = 5000;
let cacheTtlMs = 5 * 60 * 1000;
const FILL_TTL_MS = 60 * 1000;
const MAX_BUF = 8 * 1024 * 1024;
const REF_ID = /^[A-Za-z0-9]{1,64}$/; // 1Password vault/item ids: never let a title or URL shape args or op:// refs
const UNVERIFIED_MESSAGE = '1Password CLI could not be verified';
const MAC_CODESIGN_REQ = 'identifier "com.1password.op" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "2BUA8C4S2C"';
const WIN_VERIFY_CMD = '$s = Get-AuthenticodeSignature -LiteralPath $env:EPOCH_OP_PATH; [pscustomobject]@{ Status = [string]$s.Status; Subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress';

const metaCache = new Map(); // Per-profile, account and vault. Metadata only.
const verifyCache = new Map(); // `${realPath}\0${size}\0${mtimeNs}\0${ino}` -> boolean
const transfers = new Map(); // progress of active copies by profile
const recentFills = new Map(); // profileId -> Map<sha256, expiresAt>
let hooksBound = false;
let quitHookBound = false;

const unverifiedError = () => ({ ok: false, error: 'unverified', message: UNVERIFIED_MESSAGE });

function parseWindowsSignature(stdout) {
  let parsed;
  try { parsed = JSON.parse(String(stdout || '').trim()); } catch { return false; }
  if (!parsed || typeof parsed !== 'object') return false;
  if (String(parsed.Status || '').trim() !== 'Valid') return false;
  // The real op.exe (2.20 to 2.43) is signed as "CN=Agilebits, O=Agilebits, [L=Toronto, ]S=Ontario, C=CA": pin the whole
  // organisation, so a look-alike such as "O=Not Agilebits Ltd" fails.
  // Read the whole subject, one single-valued attribute after another; anything else ("+", a stray quote, a repeated
  // attribute) is not a signer this check can trust.
  const f = {}, s = String(parsed.Subject || ''), re = /\s*([\w.]+)\s*=\s*("(?:[^"]|"")*"|[^,+"]*?)\s*(?:,|$)/y;
  while (re.lastIndex < s.length) {
    const m = re.exec(s), k = m && m[1].toUpperCase().replace(/^ST$/, 'S');
    if (!m || k in f) return false;
    f[k] = m[2].startsWith('"') ? m[2].slice(1, -1).replace(/""/g, '"') : m[2];
  }
  return /^agilebits$/i.test(f.O || '') && f.C === 'CA' && /^ontario$/i.test(f.S || '');
}

function defaultExecFile(file, args, opts) {
  return new Promise(resolve => {
    require('node:child_process').execFile(file, args, opts, (err, stdout, stderr) => {
      if (!err) resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
      else resolve({ ok: false, timedOut: Boolean(err.killed || err.code === 'ETIMEDOUT'), code: err.code, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

/** Verify the resolved CLI binary's code signature before spawning anything (even --version). */
async function verifyBinary(realPath, { platform = process.platform, runner = defaultExecFile } = {}) {
  if (platform === 'darwin') {
    const r = await runner('/usr/bin/codesign', ['--verify', '--strict', `-R=${MAC_CODESIGN_REQ}`, realPath], { timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
    return { ok: !!(r && r.ok === true), timedOut: !!(r && r.timedOut) };
  }
  if (platform === 'win32') {
    const r = await runner('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_VERIFY_CMD], {
      timeout: VERIFY_TIMEOUT_MS,
      windowsHide: true,
      env: { ...process.env, EPOCH_OP_PATH: realPath }
    });
    return { ok: !!(r && r.ok === true && parseWindowsSignature(r.stdout)), timedOut: !!(r && r.timedOut) };
  }
  return { ok: false, timedOut: false };
}

function findInPath(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const names = process.platform === 'win32' && !/\.(exe|cmd|bat)$/i.test(name) ? [name + '.exe', name] : [name];
  for (const dir of dirs) {
    for (const n of names) {
      const full = path.join(dir, n);
      try { if (fs.statSync(full).isFile()) return full; } catch {}
    }
  }
  return null;
}

async function resolveVerifiedBin() {
  const raw = bin();
  const hasSep = raw.includes('/') || (process.platform === 'win32' && raw.includes('\\'));
  const candidate = hasSep ? raw : findInPath(raw);
  if (!candidate) return { ok: false, error: 'not-installed', message: '1Password CLI not found. Install the CLI and refresh.' };
  let realPath;
  try { realPath = await fs.promises.realpath(candidate); }
  catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) {
      return { ok: false, error: 'not-installed', message: '1Password CLI not found. Install the CLI and refresh.' };
    }
    return unverifiedError();
  }
  let st;
  try { st = await fs.promises.stat(realPath, { bigint: true }); }
  catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) {
      return { ok: false, error: 'not-installed', message: '1Password CLI not found. Install the CLI and refresh.' };
    }
    return unverifiedError();
  }
  if (!st.isFile()) return unverifiedError();
  const key = `${realPath}\0${st.size}\0${st.mtimeNs}\0${st.ino}`;
  if (verifyCache.has(key)) return verifyCache.get(key) ? { ok: true, path: realPath } : unverifiedError();
  const verify = customVerifier || verifyBinary;
  let res;
  try { res = await verify(realPath); }
  catch { res = { ok: false, timedOut: false }; }
  const ok = !!(res && res.ok === true);
  if (!res?.timedOut) verifyCache.set(key, ok);
  return ok ? { ok: true, path: realPath } : unverifiedError();
}

// An app started from Finder has a bare PATH, so look where Homebrew and the 1Password installer put `op`.
function bin() {
  if (opPath !== 'op') return opPath;
  const candidates = process.platform === 'win32'
    ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft/WinGet/Links/op.exe'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, '1Password CLI/op.exe')].filter(Boolean)
    : ['/opt/homebrew/bin/op', '/usr/local/bin/op', '/opt/local/bin/op', ...['.local/bin/op', '.nix-profile/bin/op'].map(rel => path.join(require('node:os').homedir(), rel))];
  return candidates.find(p => fs.existsSync(p)) || 'op';
}
const profileKey = P => (P && P.id) ? String(P.id) : 'default';

const accountOf = P => vaultIdOf(P, 'onepasswordAccount');
function vaultIdOf(P, field = 'onepasswordVault') {
  try {
    const ss = require('./settings-store');
    const v = (P ? ss.of(P) : ss).get('vault');
    return v && typeof v[field] === 'string' && REF_ID.test(v[field]) ? v[field] : '';
  } catch { return ''; }
}

/** Classify op stderr without ever leaking item names, secrets, or paths. */
function classifyOpError(stderr, code) {
  const s = String(stderr || '').toLowerCase();
  if (/timed? out|timeout/.test(s)) return approvalTimeout();
  if (/multiple accounts|more than one account|specify.*account/.test(s)) return chooseAccount();
  if (/no accounts|no account|integration|connect.*1password/.test(s)) return setupError();
  if (/denied|sign in|not signed in|session expired|authorization|biometric|touch id|authentication required|cancel|locked/.test(s)) {
    return { error: 'locked', message: 'Unlock 1Password in the 1Password app and allow CLI access.' };
  }
  if (/isn't an item|not found|could not find|no matching|no one-time password|does not have.*one-time/.test(s)) {
    return { error: 'not-found', message: 'No matching item or code found in 1Password.' };
  }
  return { error: code === 'bad-output' ? 'bad-output' : 'op-failed', message: 'Could not complete request in 1Password.' };
}

/** Run `op <args>` directly via spawn (never a shell). Verifies the resolved binary first and always closes stdin. */
async function execOp(args, { stdin, timeoutMs = TIMEOUT_MS, signal } = {}) {
  if (signal && signal.aborted) return { ok: false, error: 'aborted', message: 'Cancelled.' };
  const verified = await resolveVerifiedBin();
  if (!verified.ok) return verified;
  if (signal && signal.aborted) return { ok: false, error: 'aborted', message: 'Cancelled.' };
  return new Promise(resolve => {
    const { spawn } = require('node:child_process');
    let child;
    try { child = spawn(verified.path, args, { stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (err) {
      resolve(err && err.code === 'ENOENT'
        ? { ok: false, error: 'not-installed', message: '1Password CLI not found. Install the CLI and refresh.' }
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
        ? { ok: false, error: 'not-installed', message: '1Password CLI not found. Install the CLI and refresh.' }
        : { ok: false, error: 'op-failed', message: 'Could not run 1Password CLI.' });
    });
    child.on('close', code => {
      if (timedOut) { finish(approvalTimeout()); return; }
      if (aborted) { finish({ ok: false, error: 'aborted', message: 'Cancelled.' }); return; }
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

/** Turned on in P's settings (vault.onepassword; off by default; per profile, 17.9). */
function enabled(P) { try { const ss = require('./settings-store'), v = (P ? ss.of(P) : ss).get('vault'); return !!(v && v.onepassword); } catch { return false; } }
/** Does the `op` CLI answer? */
async function installed() { return (await cliVersion()).ok; }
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

function transferSite(url) {
  const p = parseHostPort(url);
  return p && p.bare + (p.port ? ':' + p.port : '');
}

function relatedMatches(P, url) {
  const entry = getWarmBucket(P, vaultIdOf(P));
  const domainOf = host => {
    const p = require('tldts-experimental').parse(host, { allowPrivateDomains: true });
    return !p.isIp && p.publicSuffix !== 'localhost' && p.domain;
  };
  const target = parseHostPort(url);
  const domain = target && domainOf(target.host);
  if (!entry || !domain) return [];
  return entry.items.flatMap(item => {
    if (siteMatches(item.urls, url)) return [];
    const saved = item.urls.map(u => parseHostPort(u.href)).find(p => p && p.bare !== target.bare && domainOf(p.host) === domain);
    return saved ? [{ ...item, savedHost: saved.host, domain }] : [];
  });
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

function cacheKey(P, vaultId) { return `${profileKey(P)}:${accountOf(P)}:${vaultId || '*'}`; }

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
  const prefix = `${profileKey(P)}:${accountOf(P)}:`;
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
  if (!enabled(P)) return { ok: false, error: 'unavailable', items: [] };
  const vault = vaultIdOf(P);
  const key = cacheKey(P, vault);
  let entry = refresh ? null : getWarmBucket(P, vault);
  if (!entry) {
    const args = ['item', 'list', '--categories', 'Login', '--format', 'json', ...(vault ? ['--vault', vault] : [])];
    const r = await accountCall(P, args, { signal });
    if (!r.ok) return { ...r, items: [] };
    if (!Array.isArray(r.data)) return { ok: false, error: 'bad-output', items: [] };
    const items = r.data.map(summarizeItem).filter(Boolean).map(item => ({ ...item, accountId: r.accountId }));
    entry = { at: Date.now(), items, accountId: r.accountId };
    if (key !== cacheKey(P, vaultIdOf(P))) return { ok: false, error: 'changed', items: [] };
    metaCache.set(key, entry);
  }
  const items = siteOrUrl ? entry.items.filter(it => siteMatches(it.urls, siteOrUrl, false)) : entry.items.slice();
  return { ok: true, items, accountId: entry.accountId };
}

async function accountCall(P, args, opts, json = true) {
  const selected = accountOf(P);
  const ver = await cliVersion();
  if (!ver.ok) return ver;
  const account = await resolveAccount(selected);
  if (!account.ok) return account;
  if (selected !== accountOf(P) || opts?.accountId && opts.accountId !== account.id) return chooseAccount();
  const result = await (json ? execOpJson : execOp)([...args, '--account', account.id], opts);
  if (selected !== accountOf(P) && args[1] !== 'create') return chooseAccount();
  return { ...result, accountId: account.id };
}

async function cliVersion() {
  const r = await execOp(['--version'], { timeoutMs: 5000 });
  if (!r.ok) return r;
  const m = /^(\d+)\.(\d+)/.exec(r.stdout);
  return m && (+m[1] > 2 || +m[1] === 2 && +m[2] >= 30) ? { ok: true } :
    { ok: false, error: 'old-cli', message: 'Update the 1Password CLI to version 2.30 or later.' };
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
  const args = ['item', 'get', String(itemId), '--reveal', '--format', 'json', ...(vault ? ['--vault', vault] : [])];
  const r = await accountCall(P, args, opts);
  if (!r.ok) return r;
  const it = r.data;
  if (!it || typeof it !== 'object') return { ok: false, error: 'bad-output', message: 'Could not read 1Password item.' };
  const fields = Array.isArray(it.fields) ? it.fields : [];
  const username = fieldValue(fields, f => f.purpose === 'USERNAME' || f.id === 'username' || String(f.label || '').toLowerCase() === 'username');
  const password = fieldValue(fields, f => f.purpose === 'PASSWORD' || f.id === 'password' || String(f.label || '').toLowerCase() === 'password');
  const hasTotp = fields.some(f => f.type === 'OTP' || f.purpose === 'OTP');
  updateCachedMeta(P, String(itemId), { ...(username ? { username } : {}), hasTotp });
  if (!password) return { ok: false, error: 'not-found', noPassword: true, message: 'That 1Password item has no saved password.' };
  return {
    ok: true,
    id: String(it.id || itemId),
    title: String(it.title || ''),
    vaultId: (it.vault && it.vault.id) || vault,
    username,
    password,
    hasTotp
  };
}

/** Ask 1Password CLI for the live TOTP code of `itemId`. */
async function getOtp(P, itemId, vaultId = '', opts = {}) {
  if (!REF_ID.test(String(itemId || ''))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password item id.' };
  const vault = vaultId && REF_ID.test(String(vaultId)) ? String(vaultId) : vaultIdOf(P);
  if (vaultId && !REF_ID.test(String(vaultId))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password vault id.' };
  const args = ['item', 'get', String(itemId), '--otp', ...(vault ? ['--vault', vault] : [])];
  const r = await accountCall(P, args, opts, false);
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
  const args = ['item', 'list', '--categories', 'Login', '--format', 'json', ...(vault ? ['--vault', vault] : [])];
  const listed = await accountCall(P, args, { signal });
  const items = listed.data;
  if (!Array.isArray(items)) return null;
  const hit = items.find(it => it && Array.isArray(it.urls) && it.urls.some(u => u && siteKeyOf(u.href) === key) &&
    (!username || it.additional_information === username) && it.vault && REF_ID.test(it.vault.id) && REF_ID.test(it.id));
  if (!hit) return null;
  const ref = field => `op://${hit.vault.id}/${hit.id}/${field}`;
  const strip = s => s.replace(/\r?\n$/, ''); // `op read` ends with a newline
  const password = (await accountCall(P, readArgs(ref('password')), { signal, accountId: listed.accountId }, false)).stdout;
  if (!password || !strip(password)) return null;
  const user = (await accountCall(P, readArgs(ref('username')), { signal, accountId: listed.accountId }, false)).stdout;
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
async function createItem(P, { origin, site, title, username = '', password, totp, vaultId, accountId, _skipAvailableCheck = false } = {}) {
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
  const r = await accountCall(P, args, { stdin: JSON.stringify(body), accountId });
  if (!r.ok) return r;
  const createdId = r.data && typeof r.data.id === 'string' ? r.data.id : '';
  if (!REF_ID.test(createdId)) return { ok: false, error: 'bad-output', message: '1Password did not return a valid item id.' };
  const resVaultId = (r.data.vault && REF_ID.test(String(r.data.vault.id || '')) && r.data.vault.id) || vault;
  const entry = getWarmBucket(P, vaultIdOf(P));
  if (entry && entry.accountId === r.accountId && (!vault || !vaultIdOf(P) || vault === vaultIdOf(P))) {
    entry.items.unshift({ id: createdId, accountId: r.accountId, title: body.title, vaultId: resVaultId, username: String(username || ''), urls: body.urls, hasTotp });
  }
  return { ok: true, id: createdId, vaultId: resVaultId };
}

async function listAccounts() {
  const r = await execOpJson(['account', 'list', '--format', 'json']);
  if (!r.ok) return r;
  if (!Array.isArray(r.data) || r.data.some(a => !a || typeof a.account_uuid !== 'string' || !REF_ID.test(a.account_uuid))) {
    return { ok: false, error: 'bad-output', message: 'Could not read 1Password accounts.' };
  }
  if (!r.data.length) return setupError();
  return { ok: true, accounts: r.data.map(a => ({ id: a.account_uuid, label: [a.email, a.url].filter(Boolean).join(' · ') || a.account_uuid })) };
}

const approvalTimeout = () => ({ ok: false, error: 'timeout', message: 'Approval timed out. Try again and approve the request in 1Password.' });
const setupError = () => ({ ok: false, error: 'setup', message: 'Add an account and enable CLI integration in 1Password.' });
const chooseAccount = () => ({ ok: false, error: 'choose-account', message: 'Choose a 1Password account in Settings.' });

async function resolveAccount(id) {
  if (id) return { ok: true, id };
  const r = await listAccounts();
  if (!r.ok) return r;
  return r.accounts.length === 1 ? { ok: true, id: r.accounts[0].id } : chooseAccount();
}

async function openItem(P, itemId, vaultId, { accountId, open = url => require('electron').shell.openExternal(url) } = {}) {
  if (P?.incognito || !enabled(P)) return { ok: false, error: 'refused' };
  if (![itemId, vaultId].every(id => typeof id === 'string' && REF_ID.test(id))) return { ok: false, error: 'bad-input' };
  const account = await resolveAccount(accountOf(P));
  if (!account.ok) return account;
  if (accountId && accountId !== account.id) return chooseAccount();
  const id = account.id;
  const link = new URL('onepassword://view-item');
  link.search = new URLSearchParams({ a: id, v: vaultId, i: itemId }).toString();
  try { await open(link.href); return { ok: true }; }
  catch { return { ok: false, error: 'open-failed', message: 'Could not open the item in 1Password.' }; }
}

/** List accessible 1Password vaults ({ id, name }). */
async function listVaults(P) {
  if (!await available(P)) return { ok: false, error: 'unavailable', vaults: [] };
  const r = await accountCall(P, ['vault', 'list', '--format', 'json']);
  if (!r.ok) return { ...r, vaults: [] };
  if (!Array.isArray(r.data)) return { ok: false, error: 'bad-output', vaults: [] };
  const vaults = r.data
    .filter(v => v && REF_ID.test(String(v.id || '')))
    .map(v => ({ id: String(v.id), name: String(v.name || v.id) }));
  return { ok: true, vaults };
}

/** Settings status report; only invokes `op vault list` when `fetchVaults` is explicitly true. */
async function status(P, { fetchVaults = false } = {}) {
  const version = await cliVersion();
  const inst = version.ok;
  const en = enabled(P);
  const vaultId = vaultIdOf(P);
  const warm = Boolean(getWarmBucket(P, vaultId));
  const localVault = require('./vault').of(P);
  await localVault.ready;
  const transferredCount = localVault.transferredIds().length;
  let vaults = [];
  let locked = false;
  let message = version.message || '';
  let accounts = [];
  if (fetchVaults && inst && en) {
    const ar = await listAccounts();
    if (ar.ok) accounts = ar.accounts;
    const vr = !ar.ok ? ar : accounts.length > 1 && !accountOf(P) ? chooseAccount() : await listVaults(P);
    if (vr.ok) vaults = vr.vaults;
    else { locked = vr.error === 'locked'; message = vr.message || ''; }
  }
  return { ok: true, installed: inst, canConfirm: require('./vault').canConfirm(), accounts, enabled: en, vaultId, unlocked: warm, vaults, locked, message, transferredCount };
}

/** Copy Epoch logins (+ TOTP) into 1Password (Touch-ID gated, dedups exact site+username, preserves Epoch entries by default). */
async function transferFromVault(P, opts = {}) {
  const key = profileKey(P);
  if (transfers.has(key)) return { ok: false, error: 'busy', message: 'A copy is already running.' };
  const progress = { done: 0, total: 0, cancelled: false, account: accountOf(P) };
  transfers.set(key, progress);
  try { return await copyLogins(P, opts, progress); }
  finally { transfers.delete(key); }
}

async function copyLogins(P, { vaultId, onProgress }, progress) {
  if (P && P.incognito) return { ok: false, error: 'refused', message: 'Not available in a Private window.' };
  if (!enabled(P)) return { ok: false, error: 'unavailable', message: 'Turn on 1Password in Settings.' };
  const vaultMod = require('./vault');
  if (vaultId && !REF_ID.test(String(vaultId))) return { ok: false, error: 'bad-input', message: 'Invalid 1Password vault id.' };
  const account = await resolveAccount(progress.account);
  if (!account.ok) return account;

  if (!await vaultMod.confirmOwner('transfer saved Epoch logins to 1Password').catch(() => false)) {
    return { ok: false, error: 'refused', message: 'Touch ID must confirm before Epoch can transfer saved Epoch logins to 1Password.' };
  }
  let logins;
  try { logins = await vaultMod.of(P).exportAll(); }
  catch (e) {
    if (e && e.code === 'locked') return { ok: false, error: 'locked', message: 'Epoch’s login vault could not be unlocked.' };
    return { ok: false, error: 'internal', message: 'Could not read Epoch’s saved logins.' };
  }
  const targetVault = vaultId ? String(vaultId) : vaultIdOf(P);
  if (!logins.length) {
    return { ok: true, total: 0, created: 0, skipped: 0, failed: 0, transferredCount: vaultMod.of(P).transferredIds().length };
  }

  // List existing items in target vault once so exact site+username duplicates are skipped without recreating.
  const listArgs = ['item', 'list', '--categories', 'Login', '--format', 'json', ...(targetVault ? ['--vault', targetVault] : [])];
  const existingRes = await accountCall(P, listArgs, { accountId: account.id });
  if (!existingRes.ok) return existingRes;
  if (!Array.isArray(existingRes.data)) return { ok: false, error: 'bad-output', message: 'Could not read existing 1Password logins.' };

  const existingKeys = new Set();
  for (const raw of existingRes.data) {
    const s = summarizeItem(raw);
    if (!s) continue;
    const uKey = String(s.username || '').trim().toLowerCase();
    for (const u of s.urls) {
      const k = transferSite(u.href);
      if (k) existingKeys.add(`${k}\0${uKey}`);
    }
  }

  const pk = profileKey(P);
  progress.total = logins.length;
  let created = 0, skipped = 0, failed = 0, firstError = null;
  for (const l of logins) {
    if (accountOf(P) !== progress.account || !enabled(P)) progress.cancelled = true;
    if (progress.cancelled) break;
    progress.done++;
    onProgress?.(progress.done, progress.total);
    const site = l.site || vaultMod.siteKeyOf(l.origin);
    const uKey = String(l.username || '').trim().toLowerCase();
    const dedupKey = `${transferSite(l.origin || site)}\0${uKey}`;
    if (existingKeys.has(dedupKey)) { skipped++; continue; }
    const cr = await createItem(P, {
      origin: l.origin,
      site,
      title: site,
      username: l.username,
      password: l.password,
      totp: l.totp,
      vaultId: targetVault,
      accountId: existingRes.accountId,
      _skipAvailableCheck: true
    });
    if (cr.ok && REF_ID.test(cr.id)) {
      created++;
      existingKeys.add(dedupKey);
      await vaultMod.of(P).markTransferred(l);
    } else {
      failed++;
      if (!firstError) firstError = cr;
      if (cr.error === 'choose-account' || cr.error === 'locked' || cr.error === 'not-installed' || cr.error === 'unverified' || cr.error === 'timeout') break;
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
    cancelled: progress.cancelled,
    transferredCount: vaultMod.of(P).transferredIds().length
  };
}

/** Delete ONLY Epoch logins verified transferred to 1Password in this session, gated on Touch ID. */
async function clearTransferred(P) {
  if (P && P.incognito) return { ok: false, error: 'refused', message: 'Not available in a Private window.' };
  const vaultMod = require('./vault');
  const v = vaultMod.of(P);
  await v.ready;
  if (!v.transferredIds().length) return { ok: true, removed: 0, transferredCount: 0 };
  if (!await vaultMod.confirmOwner('remove transferred logins from Epoch').catch(() => false)) {
    return { ok: false, error: 'refused', message: 'Touch ID must confirm before Epoch can remove transferred logins from Epoch.' };
  }
  let removed = 0;
  try { removed = await v.removeTransferred(); }
  catch (e) {
    if (e && e.code === 'locked') return { ok: false, error: 'locked', message: 'Epoch’s login vault could not be unlocked.' };
    return { ok: false, error: 'internal', message: 'Could not update Epoch’s login vault.' };
  }
  return { ok: true, removed, transferredCount: 0 };
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Format Epoch logins into 1Password-compatible CSV (`Title,Website,Username,Password,OTPAuth,Notes`). */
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
  if (!await vaultMod.confirmOwner('export saved Epoch logins to CSV').catch(() => false)) {
    return { ok: false, error: 'refused', message: 'Touch ID must confirm before Epoch can export saved Epoch logins to CSV.' };
  }
  let rows;
  try { rows = await vaultMod.of(P).exportAll(); }
  catch (e) {
    if (e && e.code === 'locked') return { ok: false, error: 'locked', message: 'Epoch’s login vault could not be unlocked.' };
    return { ok: false, error: 'internal', message: 'Could not read Epoch’s saved logins.' };
  }
  let outPath = opts && typeof opts.filePath === 'string' ? opts.filePath : '';
  if (!outPath) {
    const { dialog } = require('electron');
    const dialogOpts = {
      title: 'Export logins for 1Password',
      defaultPath: 'epoch-logins-1password.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    };
    const res = (win && !win.isDestroyed())
      ? await dialog.showSaveDialog(win, dialogOpts)
      : await dialog.showSaveDialog(dialogOpts);
    if (res.canceled || !res.filePath) return { ok: true, canceled: true, count: 0 };
    outPath = res.filePath;
  }
  require('./store').writePrivate(outPath, formatCsv(rows));
  return { ok: true, count: rows.length, filePath: outPath };
}

/** For tests only: point at a fake `op` shim and reset session caches. */
function _setOpPath(p) {
  opPath = String(p || 'op');
  clearCache();
  verifyCache.clear();
  transfers.clear();
  recentFills.clear();
}
/** For tests only: inject a binary verifier (null restores the real signature verifier). */
function _setVerifier(fn) {
  customVerifier = typeof fn === 'function' ? fn : null;
  verifyCache.clear();
}
function _setCacheTtl(ms) { cacheTtlMs = Math.max(0, Number(ms) || 0); }

function register(ctx) {
  if (ctx && ctx.handle) {
    ctx.handle('onepassword:status', async (p, { profile }) => status(profile, { fetchVaults: Boolean(p && p.fetchVaults) }), 'settings');
    ctx.handle('onepassword:progress', async (p, { profile }) => {
      const current = transfers.get(profileKey(profile));
      if (current && p?.cancel === true) current.cancelled = true;
      return { ok: true, done: current?.done || 0, total: current?.total || 0 };
    }, 'settings');
    ctx.handle('onepassword:transfer', async (p, { profile, sender, W }) => {
      // Only the Settings document that started the copy gets counts. Its timers
      // can be throttled while Touch ID or another window has focus.
      const senderFrame = sender.mainFrame;
      let last = 0;
      return transferFromVault(profile, { vaultId: p && p.vaultId, onProgress(done, total) {
        const now = Date.now();
        if (done !== 1 && done !== total && now - last < 80) return;
        last = now;
        try {
          if (!sender.isDestroyed() && W.tabs.isSettingsSender({ sender, senderFrame })) {
            senderFrame.send('onepassword:copy-progress', { done, total });
          }
        } catch { /* The original page closed. Reporting progress never interrupts a copy. */ }
      } });
    }, 'settings');
    ctx.handle('onepassword:clear-transferred', async (_, { profile }) => clearTransferred(profile), 'settings');
    ctx.handle('onepassword:export-csv', async (p, { profile, W }) => exportCsv(profile, W && W.win), 'settings');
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
  relatedMatches,
  peekCachedMatches,
  listMatches,
  getCredential,
  getOtp,
  createItem,
  openItem,
  listAccounts,
  listVaults,
  status,
  transferFromVault,
  clearTransferred,
  clearCache,
  rememberFilled,
  wasRecentlyFilled,
  formatCsv,
  exportCsv,
  verifyBinary,
  parseWindowsSignature,
  register,
  _setOpPath,
  _setVerifier,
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
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-op-'));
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
          { id: 'tenant', title: 'Tenant', vault: { id: 'vault1' }, urls: [{ href: 'https://one.github.io' }] },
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
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args }) + '\\n');
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
if (args[0] === '--version') { console.log(state.version || '2.39.0'); }
else if (args[0] === 'account') console.log(JSON.stringify(state.accounts || [{ account_uuid: 'account1' }]));
else if (state.failure) { console.error(state.failure); process.exit(1); }
else if (!['account1','account2'].includes(flag('--account'))) process.exit(1);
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
else process.exit(1);
`, { mode: 0o755 });

      // Code-signature verification: real macOS check on /bin/ls, runner args, Windows parsing, refusal, cache, timeout, symlink resolution
      {
        // Unit-test verifyBinary with injectable runner on macOS, Windows, and unsupported platforms
        const macCalls = [];
        const macOk = await verifyBinary('/opt/homebrew/bin/op', {
          platform: 'darwin',
          runner: async (file, args, opts) => { macCalls.push({ file, args, opts }); return { ok: true }; }
        });
        assert.equal(macOk.ok, true);
        assert.equal(macCalls[0].file, '/usr/bin/codesign');
        assert.deepEqual(macCalls[0].args, ['--verify', '--strict', `-R=${MAC_CODESIGN_REQ}`, '/opt/homebrew/bin/op']);
        assert.equal(macCalls[0].opts.shell, undefined);
        assert.ok(macCalls[0].opts.timeout > 0);

        const winCalls = [];
        const winPath = 'C:\\Users\\owner\\op.exe';
        const winOk = await verifyBinary(winPath, {
          platform: 'win32',
          runner: async (file, args, opts) => {
            winCalls.push({ file, args, opts });
            return { ok: true, stdout: JSON.stringify({ Status: 'Valid', Subject: 'CN=Agilebits, O=Agilebits, L=Toronto, S=Ontario, C=CA' }) };
          }
        });
        assert.equal(winOk.ok, true);
        assert.equal(winCalls[0].file, 'powershell.exe');
        assert.equal(winCalls[0].args[0], '-NoProfile');
        assert.equal(winCalls[0].args[1], '-NonInteractive');
        assert.ok(!winCalls[0].args.join(' ').includes(winPath), 'Windows path is never interpolated into the command');
        assert.equal(winCalls[0].opts.env.EPOCH_OP_PATH, winPath);
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: 'CN=Agilebits, O=Agilebits, S=Ontario, C=CA' })), true, 'op 2.20 to 2.26 have no L=');
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: 'CN="Agilebits", O="Agilebits", S=Ontario, C=CA' })), true);
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: 'CN=Not Agilebits, O=Not Agilebits, S=Ontario, C=CA' })), false, 'look-alike organisation');
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: 'CN="Agilebits, Ltd", O="Agilebits, Ltd", S=Ontario, C=CA' })), false, 'quoted look-alike');
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: 'CN=Agilebits, O=Agilebits, S=Texas, C=US' })), false, 'same name elsewhere');
        for (const crafted of ['CN=Evil Corp, C=US, S=Texas, O=Evil + SERIALNUMBER="1, O=Agilebits, S=Ontario, C=CA, X=y"', 'CN=Agilebits, O=Evil, O=Agilebits, S=Ontario, C=CA', 'CN=Agilebits, O=Agilebits", S=Ontario, C=CA'])
          assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: crafted })), false, crafted);
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'NotSigned', Subject: 'CN=Agilebits, O=Agilebits, L=Toronto, S=Ontario, C=CA' })), false);
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'HashMismatch', Subject: 'CN=Agilebits, O=Agilebits, L=Toronto, S=Ontario, C=CA' })), false);
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: 'CN=Other Corp, O=Other Corp' })), false);
        assert.equal(parseWindowsSignature(JSON.stringify({ Status: 'Valid', Subject: 'CN=Other, L=AgileBits, C=CA' })), false);
        assert.equal(parseWindowsSignature('not-json'), false);

        let linuxCalled = false;
        assert.equal((await verifyBinary('/usr/bin/op', { platform: 'linux', runner: async () => { linuxCalled = true; return { ok: true }; } })).ok, false);
        assert.equal(linuxCalled, false, 'unsupported platforms refuse without spawning');
        assert.equal((await verifyBinary('/opt/homebrew/bin/op', { platform: 'darwin', runner: async () => ({ ok: false, code: 'ENOENT' }) })).ok, false);

        // Real macOS verifier against /bin/ls (skipped off macOS)
        if (process.platform === 'darwin') {
          _setVerifier(null);
          assert.equal((await verifyBinary('/bin/ls')).ok, false, 'real macOS codesign refuses /bin/ls');
          _setOpPath('/bin/ls');
          assert.equal((await execOp(['--version'])).error, 'unverified');
          assert.equal(await installed(), false);
        }

        // Unverified binary is NEVER spawned (--version included); symlink resolves to realpath; cache invalidates on change; timeout refuses
        const marker = path.join(tmp, 'spawned.marker');
        const unverifiedShim = path.join(tmp, 'unsigned-op');
        fs.writeFileSync(unverifiedShim, `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(marker)}, process.argv[1]); console.log('2.39.0');\n`, { mode: 0o755 });
        const linkShim = path.join(tmp, 'link-op');
        fs.symlinkSync(unverifiedShim, linkShim);

        const seenPaths = [];
        let verdict = { ok: false, timedOut: false };
        _setOpPath(linkShim);
        _setVerifier(async p => { seenPaths.push(p); return verdict; });

        const refused = await execOp(['--version']);
        assert.deepEqual(refused, { ok: false, error: 'unverified', message: '1Password CLI could not be verified' });
        assert.equal(fs.existsSync(marker), false, 'unverified binary is never spawned');
        assert.equal(seenPaths[0], fs.realpathSync(unverifiedShim), 'verifier receives realpath, not symlink');

        // Timeout refuses without spawning and does not poison cache permanently
        _setVerifier(async p => { seenPaths.push(p); return verdict; });
        verdict = { ok: false, timedOut: true };
        assert.equal((await execOp(['--version'])).error, 'unverified');
        assert.equal(fs.existsSync(marker), false, 'timed-out verification never spawns binary');

        // Pass spawns the resolved realpath and caches verdict for unchanged file
        verdict = { ok: true, timedOut: false };
        const beforePass = seenPaths.length;
        const ok1 = await execOp(['--version']);
        assert.equal(ok1.ok, true);
        assert.equal(fs.readFileSync(marker, 'utf8'), fs.realpathSync(unverifiedShim), 'spawn uses resolved realpath, not symlink');
        const ok2 = await execOp(['--version']);
        assert.equal(ok2.ok, true);
        assert.equal(seenPaths.length, beforePass + 1, 'cached verdict avoids re-verifying unchanged file');

        // Changing file content (size/mtime) invalidates cache and re-verifies
        fs.appendFileSync(unverifiedShim, '// modified\n');
        verdict = { ok: false, timedOut: false };
        fs.rmSync(marker, { force: true });
        assert.equal((await execOp(['--version'])).error, 'unverified');
        assert.equal(seenPaths.length, beforePass + 2, 'changed file invalidates verification cache');
        assert.equal(fs.existsSync(marker), false, 'modified unverified file is never spawned');

        // Replacing file via rename (new inode, same size) also invalidates cache
        const repl = path.join(tmp, 'unsigned-op-new');
        fs.writeFileSync(repl, fs.readFileSync(unverifiedShim), { mode: 0o755 });
        fs.renameSync(repl, unverifiedShim);
        verdict = { ok: true, timedOut: false };
        assert.equal((await execOp(['--version'])).ok, true);
        assert.equal(seenPaths.length, beforePass + 3, 'replaced inode invalidates verification cache');
      }

      _setVerifier(async () => ({ ok: true }));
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
        assert.equal((await execOp(['--version'], { timeoutMs: 1 })).error, 'timeout');
        const stNoFetch = await status(P);
        assert.equal(stNoFetch.ok, true);
        assert.equal(stNoFetch.vaults.length, 0);
        const noFetchNew = fs.readFileSync(calls, 'utf8').trim().split('\n').slice(beforeCalls).map(l => JSON.parse(l).args);
        assert.ok(noFetchNew.every(a => a[0] === '--version'), 'status(fetchVaults: false) never lists vaults or items');

        // status(fetchVaults: true) returns vaults
        const stFetch = await status(P, { fetchVaults: true });
        assert.deepEqual(stFetch.vaults.map(v => v.name), ['Personal', 'Work']);

        const fixture = changes => fs.writeFileSync(stateFile, JSON.stringify({ ...initialState, ...changes }));
        fixture({ accounts: [{ account_uuid: 'account1' }, { account_uuid: 'account2' }] });
        assert.equal((await listMatches(P, 'example.com')).error, 'choose-account');
        assert.equal((await transferFromVault(P)).error, 'choose-account');
        const multiStatus = await status(P, { fetchVaults: true });
        assert.equal(multiStatus.message, chooseAccount().message);
        assert.equal(multiStatus.accounts.length, 2);
        vaultSetting.onepasswordAccount = 'account2';
        assert.ok((await listMatches(P, 'example.com')).ok);
        vaultSetting.onepasswordAccount = '';
        assert.equal(peekCachedMatches(P, 'example.com'), null);
        for (const [failure, error] of [['app integration disabled', 'setup'], ['authorization denied', 'locked'], ['timed out waiting for approval', 'timeout'], ['multiple accounts', 'choose-account'], ['unrecognised', 'op-failed']]) {
          fixture({ failure });
          assert.equal((await listMatches(P, 'example.com')).error, error);
        }
        fixture({ accounts: [] });
        assert.equal((await listAccounts()).error, 'setup');
        fixture({ version: '2.29.4' });
        assert.equal((await getCredential(P, 'item1')).error, 'old-cli');
        fixture({});
        // Cold vs warm metadata cache
        assert.equal(peekCachedMatches(P, 'https://example.com'), null, 'cold cache -> null');
        const m1 = await listMatches(P, 'https://www.example.com');
        assert.equal(m1.ok, true);
        assert.equal(m1.items.length, 1);
        assert.equal((await getCredential(P, 'item1', 'vault1', { accountId: 'account2' })).error, 'choose-account');
        assert.ok(!('password' in m1.items[0]), 'cache holds no password');
        const callsAfterList = fs.readFileSync(calls, 'utf8').trim().split('\n').length;
        assert.equal(relatedMatches(P, 'https://login.example.com')[0].savedHost, 'example.com');
        assert.deepEqual(relatedMatches(P, 'https://127.0.0.1'), []);
        assert.deepEqual(relatedMatches(P, 'https://localhost'), []);
        assert.deepEqual(relatedMatches(P, 'https://two.github.io'), []);
        assert.equal(relatedMatches(P, 'https://login.one.github.io')[0].savedHost, 'one.github.io');
        assert.ok(!relatedMatches(P, 'https://other.example.net').length);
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

        // Create and open
        assert.equal((await createItem({ id: 'incog', incognito: true }, { origin: 'https://a.test', username: 'u', password: 'p' })).error, 'refused');
        assert.equal((await createItem(P, { origin: 'https://shop.test', username: 'a', password: '4111 1111 1111 1111' })).error, 'refused');
        const cr = await createItem(P, { origin: 'https://newsite.test', username: 'u@x', password: 'TopSecret=1,2"3', totp: { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1' } });
        assert.equal(cr.ok, true);
        let opened;
        assert.ok((await openItem(P, cr.id, 'vault1', { open: url => { opened = url; } })).ok);
        assert.equal(opened, `onepassword://view-item?a=account1&v=vault1&i=${cr.id}`);

        // Touch-ID-gated vault transfer (copy by default) + verified clear + CSV export
        const V = vaultMod.of(P);
        await V.ready;
        await V.save({ origin: 'https://www.example.com', username: 'ann', password: 'dup' }); // duplicate -> skipped
        await V.save({ origin: 'https://move1.test', username: 'm1', password: 'pw=1,2"3' });
        await V.save({ origin: 'https://move2.test', username: 'm2', password: 'pw2' });
        const m1Row = V.listFor('move1.test')[0];
        vaultMod._setTouchId(async () => true);
        await V.setTotp(m1Row.id, 'JBSWY3DPEHPK3PXP');

        vaultMod._setTouchId(async () => false);
        assert.equal((await transferFromVault(P)).error, 'refused');
        assert.equal((await exportCsv(P, null, { filePath: path.join(tmp, 'out.csv') })).error, 'refused');

        vaultMod._setTouchId(async () => true);
        const counts = [];
        const tr = await transferFromVault(P, { onProgress: (done, total) => counts.push([done, total]) });
        assert.deepEqual(counts, [[1, 3], [2, 3], [3, 3]]);
        assert.equal(tr.ok, true);
        assert.equal(tr.created, 2);
        assert.equal(tr.skipped, 1);
        assert.equal(tr.transferredCount, 2);
        assert.equal(V.listFor().length, 3, 'copy by default retains all Epoch logins');

        const csvPath = path.join(tmp, 'export.csv');
        fs.writeFileSync(csvPath, 'old-public', { mode: 0o644 });
        fs.chmodSync(csvPath, 0o644);
        const priorIno = fs.statSync(csvPath).ino;
        const priorFd = fs.openSync(csvPath, 'r');
        try {
          const ex = await exportCsv(P, null, { filePath: csvPath });
          assert.equal(ex.ok, true);
          assert.equal(ex.count, 3);
          assert.equal(fs.statSync(csvPath).mode & 0o777, 0o600);
          assert.notEqual(fs.statSync(csvPath).ino, priorIno, 'exportCsv replaces an existing 0644 file atomically rather than writing secrets into it');
          assert.equal(fs.readFileSync(priorFd, 'utf8'), 'old-public', 'prior 0644 inode never receives plaintext passwords');
        } finally { fs.closeSync(priorFd); }
        const csvText = fs.readFileSync(csvPath, 'utf8');
        assert.ok(csvText.includes('"pw=1,2""3"') && csvText.includes('otpauth://totp/move1.test%3Am1'));

        await V.reload();
        assert.equal(V.transferredIds().length, 2);
        vaultMod._setTouchId(async () => { throw new Error('unavailable'); });
        assert.equal((await clearTransferred(P)).error, 'refused');
        assert.equal((await exportCsv(P, null)).error, 'refused');
        assert.equal((await transferFromVault(P)).error, 'refused');
        vaultMod._setTouchId(async () => true);
        const clr = await clearTransferred(P);
        assert.equal(clr.ok, true);
        assert.equal(clr.removed, 2);
        assert.equal(V.listFor().length, 1, 'untransferred duplicate remains in Epoch');

        const handlers = {};
        register({ handle: (name, fn) => { handlers[name] = fn; } });
        const ignored = path.join(tmp, 'ignored.csv');
        require('electron').dialog = { showSaveDialog: async () => ({ canceled: true }) };
        assert.ok((await handlers['onepassword:export-csv']({ filePath: ignored }, { profile: P })).canceled);
        assert.equal(fs.existsSync(ignored), false);
        await V.save({ origin: 'https://cancel.test', username: 'test', password: 'fixture' });
        await V.save({ origin: 'https://cancel2.test', username: 'test', password: 'fixture' });
        const mark = V.markTransferred;
        V.markTransferred = async row => {
          await mark(row);
          const progress = await handlers['onepassword:progress']({ cancel: true }, { profile: P });
          assert.ok(progress.done < progress.total);
        };
        const stopped = await transferFromVault(P);
        assert.equal(stopped.created, 1);
        assert.equal(stopped.cancelled, true);
        // Zero secrets in op argv logs
        const rawCalls = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
        for (const c of rawCalls) {
          const argvStr = JSON.stringify(c.args);
          assert.ok(!argvStr.includes('TopSecret'), 'secret never appears in op argv');
          assert.ok(!(c.args[0] === 'item' && c.args[1] === 'edit'));
          assert.ok(!argvStr.includes('pw=1,2'), 'transferred password never appears in op argv');
        }
        assert.ok(!fs.readFileSync(calls, 'utf8').includes('../'), 'an unsafe vault id never reaches op');
        // Settings status surfaces unverified error message cleanly
        _setVerifier(async () => ({ ok: false }));
        const stUnverified = await status(P);
        assert.equal(stUnverified.ok, true);
        assert.equal(stUnverified.installed, false);
        assert.equal(stUnverified.message, '1Password CLI could not be verified');
        _setVerifier(async () => ({ ok: true }));

        clearCache(P.id);
        assert.equal(peekCachedMatches(P, 'https://example.com'), null);
        vaultMod.of.drop(P.id);
      } finally {
        ss.of = origOf;
        _setVerifier(null);
        vaultMod._setTouchId(null);
      }
      console.log('onepassword self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
