// Login vault: Epoch's own encrypted store of site logins (safeStorage, like keys.bin), one per profile. Passwords are
// NEVER shown to any AI and NEVER returned to a renderer; reveal in settings needs Touch ID. Main process; Electron is
// required inside functions. Area: identity-autofill. Contract: ARCHITECTURE.md 16.6
// and 17.9. File: <profile>/vault.bin. Self-check (fake safeStorage, temp dirs, no Keychain, no Touch ID): node vault.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { savePrivate, readSealed } = require('./store');
const profiles = require('./profiles');

const FILE = 'vault.bin'; // safeStorage-encrypted JSON: { v:1, logins:[Login] }
const MAX_LOGINS = 10000;
const GEN_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const GEN_UPPER = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const GEN_DIGITS = '23456789';
const GEN_POOL = GEN_LOWER + GEN_DIGITS;
/** @typedef {{ id:string, site:string, origin:string, username:string, password:string, at:number }} Login  (password never leaves main) */

/** Three groups of six characters joined by hyphens (20 chars), no ambiguous l/o/0/1/i, 1 upper-case and >=1 digit. */
function generatePassword() {
  for (;;) {
    const chars = Array.from({ length: 18 }, () => GEN_POOL[crypto.randomInt(GEN_POOL.length)]);
    chars[crypto.randomInt(18)] = GEN_UPPER[crypto.randomInt(GEN_UPPER.length)];
    if (chars.some(c => GEN_DIGITS.includes(c)) && chars.some(c => GEN_LOWER.includes(c))) {
      return `${chars.slice(0, 6).join('')}-${chars.slice(6, 12).join('')}-${chars.slice(12).join('')}`;
    }
  }
}

const safe = () => require('electron').safeStorage; // looked up per call, so the self-check can swap in a fake
let isTest = false;
let touchId = null;   // test hook (e2e): async reason -> boolean; never the real sheet in a test
const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * The vault site key: the HOST (with its port, without domain folding) of an origin, URL or bare host, lower-cased; ''
 * if none. Deliberately not the registrable domain: alice.github.io and attacker.github.io (or localhost:3000 and
 * localhost:4000) are different sites to the vault, so a login is only ever filled where it was saved.
 */
function siteKeyOf(origin) {
  const s = String(origin || '').trim();
  if (!s || s.length > 2048) return '';
  const href = /^https?:\/\//i.test(s) ? s : /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? null : 'https://' + s;
  let u;
  try { u = new URL(href); } catch { return ''; }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return '';
  return u.host.toLowerCase().replace(/\.(?=:|$)/, '');
}

/** A renderer/AI-safe view of a login: no password, ever. */
const publicView = l => ({ id: l.id, site: l.site, origin: l.origin, username: l.username, at: l.at });

// A card number (13-19 digits passing Luhn) is never stored, as a username or as a password.
function isCard(s) {
  const d = String(s).replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = +d[d.length - 1 - i];
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

/** Validated login fields from an untrusted payload (settings, import, save-offer). Throws bad-input / refused. */
function clean({ origin, username = '', password } = {}) {
  let u;
  try { u = new URL(String(origin || '').trim()); } catch { throw fail('bad-input', 'the site must be a web address'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw fail('bad-input', 'the site must be a web address');
  const site = siteKeyOf(u.origin);
  if (!site) throw fail('bad-input', 'the site must be a web address');
  if (typeof username !== 'string' || username.trim().length > 256 || /[\0-\x1f]/.test(username)) throw fail('bad-input', 'the username is too long or has control characters');
  if (typeof password !== 'string' || !password || password.length > 1024 || password.includes('\0')) throw fail('bad-input', 'the password must be 1-1024 characters');
  if (isCard(username) || isCard(password)) throw fail('refused', 'the vault never stores card numbers');
  return { site, origin: u.origin, username: username.trim(), password };
}

const validId = id => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id);
const okLogin = l => l && validId(l.id) && [l.site, l.origin, l.username, l.password].every(v => typeof v === 'string') &&
  l.site && l.password && Number.isFinite(l.at);

/**
 * One profile's vault (17.2): <c.userData>/vault.bin, or memory only without a folder. Loading starts at once (a Keychain
 * prompt must not hold anything): wait for `ready`. A locked profile's vault is never made before it is unlocked.
 */
function create(c = {}) {
  const P = c.profile || null;
  const dir = c.userData || null;
  let logins = [];      // Login[], main memory only
  let grants = {};      // exact site -> owner decision; encrypted with the logins
  let state = 'ok';     // 'locked': vault.bin exists but the Keychain would not decrypt it (no write may replace it; retried
                        // before each write) · 'reset': vault.bin was damaged and moved to vault.bin.bad this run
  let settle;
  /** Settles when load() finishes, also on failure. */
  let ready = new Promise(resolve => { settle = resolve; });
  const transactionKey = dir || {};
  const serial = fn => require('./store-transaction').run(transactionKey, async () => { await ready; return fn(); });

  /** Decrypt the vault, drop malformed entries. When the instance is made, not awaited. Never rejects. */
  async function load() {
    logins = []; grants = {};
    try { if (dir) await read(); } finally { settle(); }
  }
  async function read(quiet) {
    const r = await readSealed(path.join(dir, FILE), safe());
    const foreign = r.state === 'ok' && Number(r.data?.v) > 1; // 155: a newer build's format is kept, never read as empty and overwritten
    state = r.state === 'locked' || foreign ? 'locked' : r.state === 'reset' ? 'reset' : 'ok';
    const obj = r.state === 'ok' ? r.data : null;
    // site keys are re-derived from each saved origin (older vaults keyed whole registrable domains)
    logins = obj && obj.v === 1 && Array.isArray(obj.logins) ? obj.logins.filter(okLogin).slice(0, MAX_LOGINS).map(l => ({ ...l, site: siteKeyOf(l.origin) || l.site })) : [];
    grants = {};
    if (obj?.v === 1 && obj.grants && typeof obj.grants === 'object') {
      for (const [site, g] of Object.entries(obj.grants).slice(0, MAX_LOGINS)) {
        if (siteKeyOf(site) === site && g && Number.isFinite(g.at)) grants[site] = { allowed: g.allowed === true, away: g.away === true, at: g.at };
      }
    }
    if (r.state === 'locked' && !quiet) process.stderr.write('the login vault could not be read\n'); // Keychain denied: none shown, file kept
  }
  // Before any write: a vault the Keychain would not unlock is read again; still locked -> nothing is written over it.
  async function unlocked() {
    if (state === 'locked') await read(true);
    if (state === 'locked') throw fail('locked', 'Login vault unavailable · nothing was saved');
  }

  // Writes the whole vault; an empty vault removes the file. No folder: memory only.
  async function write(next, decisions = grants) {
    if (!dir) return;
    const file = path.join(dir, FILE);
    if (!next.length && !Object.keys(decisions).length) { fs.rmSync(file, { force: true }); return; }
    if (!await safe().isAsyncEncryptionAvailable()) throw fail('no-keychain', 'Protected storage unavailable');
    savePrivate(file, await safe().encryptStringAsync(JSON.stringify({ v: 1, logins: next, grants: decisions })));
  }

  /** Logins for an origin, URL or site (all of them when empty), newest first, password excluded. */
  function listFor(originOrSite) {
    const site = originOrSite ? siteKeyOf(originOrSite) : '';
    if (originOrSite && !site) return [];
    return logins.filter(l => !site || l.site === site).sort((a, b) => b.at - a.at).map(publicView);
  }

  // Insert or update by site + username (or by id when given). One encrypted write for the whole batch.
  // keep is the legacy batch-save contract; importing uses exact origin + username and compares passwords.
  function upsert(items, { keep = false, importing = false } = {}) {
    return serial(async () => {
      await unlocked();
      const next = logins.slice();
      const out = [];
      let skipped = 0, existing = 0, updated = 0;
      const totp = { imported: 0, updated: 0, skipped: 0, failed: 0 };
      const byLogin = new Map(next.map((x, i) => [x.origin + "\0" + x.username, i]));
      for (const item of items) {
        let l;
        try { l = clean(item); } catch (e) { if (items.length === 1 && !importing) throw e; skipped++; continue; }
        let parsedTotp = null, hadTotp = false, badTotp = false;
        if (importing && typeof item.totp === 'string' && item.totp.trim()) {
          hadTotp = true;
          try { parsedTotp = require('./totp').parse(item.totp); } catch { badTotp = true; }
        }
        let i;
        if (item.id != null) i = next.findIndex(x => x.id === item.id);
        else if (importing) i = byLogin.get(l.origin + "\0" + l.username) ?? -1;
        else {
          i = next.findIndex(x => x.origin === l.origin && x.username === l.username);
          if (i < 0) i = next.findIndex(x => x.site === l.site && x.username === l.username);
        }
        const prevTotp = i >= 0 && next[i].site === l.site && next[i].totp ? next[i].totp : null;
        const totpChanged = !!parsedTotp && JSON.stringify(prevTotp) !== JSON.stringify(parsedTotp);
        if ((keep || importing && next[i]?.password === l.password && !totpChanged) && i >= 0) {
          existing++;
          if (hadTotp) totp.skipped++;
          continue;
        }
        if (item.id != null && i < 0) throw fail('not-found', 'that login is gone');
        if (importing && i < 0 && next.length >= MAX_LOGINS) { skipped++; continue; }
        if (i < 0 && next.length >= MAX_LOGINS) throw fail('refused', `the vault holds at most ${MAX_LOGINS} logins`);
        const nextTotp = parsedTotp || prevTotp;
        const row = { ...(nextTotp ? { totp: nextTotp } : {}), id: i < 0 ? crypto.randomBytes(8).toString('hex') : next[i].id, ...l, at: Date.now() };
        if (i < 0) { byLogin.set(l.origin + "\0" + l.username, next.length); next.push(row); } else { next[i] = row; updated++; }
        if (hadTotp) {
          if (badTotp) totp.skipped++;
          else if (totpChanged) totp[prevTotp ? 'updated' : 'imported']++;
          else totp.skipped++;
        }
        if (importing && out.length % 250 === 0) await new Promise(resolve => setImmediate(resolve));
        out.push(publicView(row));
      }
      const decisions = { ...grants };
      for (const site of Object.keys(decisions)) if (!next.some(l => l.site === site)) decisions[site] = { ...decisions[site], allowed: false, away: false };
      if (out.length) await write(next, decisions);
      logins = next; grants = decisions;
      let confirmed = 0;
      if (importing) for (const item of items) {
        try {
          const l = clean(item), saved = next[byLogin.get(l.origin + "\0" + l.username)];
          if (saved?.password !== l.password) continue;
          if (typeof item.totp === 'string' && item.totp.trim()) {
            const pt = require('./totp').parse(item.totp);
            if (JSON.stringify(saved.totp || null) !== JSON.stringify(pt)) continue;
          }
          confirmed++;
        } catch {}
      }
      return { out, skipped, existing, updated, confirmed, totp };
    });
  }

  /** Save or update one login (encrypted write). Called by autofill's save-offer and by settings. -> publicView */
  async function save(login) { return (await upsert([login])).out[0]; }
  /** Many logins in one write (import). Bad rows are skipped, not thrown; logins Epoch already has are kept. -> { saved, skipped, existing } */
  async function saveMany(list) {
    const { out, skipped, existing } = await upsert(Array.isArray(list) ? list.slice(0, MAX_LOGINS) : [], { keep: true });
    return { saved: out.length, skipped, existing };
  }

  // Import updates only a changed password for the exact origin + username.
  async function importMany(list) {
    const { out, skipped, existing, updated, confirmed, totp } = await upsert(list, { importing: true });
    return { saved: out.length - updated, updated, skipped: skipped + existing, rejected: skipped, confirmed, totp };
  }

  /** Delete one or more logins in one atomic write. -> count removed. */
  async function removeSet(drop) {
    await unlocked();
    if (!drop.size) return 0;
    const next = logins.filter(l => !drop.has(l.id));
    const removed = logins.length - next.length;
    if (!removed) return 0;
    const decisions = { ...grants };
    for (const site of Object.keys(decisions)) if (!next.some(l => l.site === site)) decisions[site] = { ...decisions[site], allowed: false, away: false };
    await write(next, decisions);
    logins = next; grants = decisions;
    return removed;
  }

  /** Delete one login. -> true if it was there. */
  function remove(id) { return serial(async () => (await removeSet(new Set(validId(id) ? [id] : []))) > 0); }

  /** Delete several logins in one atomic write. -> number removed. */
  function removeMany(ids) { return serial(() => removeSet(new Set((Array.isArray(ids) ? ids : []).filter(validId)))); }

  const transferredIds = () => logins.filter(l => l.transferred === true).map(l => l.id);
  function markTransferred(row) {
    return serial(async () => {
      await unlocked();
      const saved = logins.find(l => l.id === row.id);
      if (!saved || saved.password !== row.password || saved.origin !== row.origin || saved.username !== row.username ||
          JSON.stringify(saved.totp || null) !== JSON.stringify(row.totp)) return;
      const next = logins.map(l => l === saved ? { ...l, transferred: true } : l);
      await write(next);
      logins = next;
    });
  }
  function removeTransferred() { return serial(() => removeSet(new Set(transferredIds()))); }

  /** All logins with decrypted passwords and TOTP configs (main-only: Touch-ID-gated transfer and CSV export). */
  async function exportAll() {
    await unlocked();
    return logins.map(l => ({
      id: l.id,
      origin: l.origin,
      site: l.site,
      username: l.username,
      password: l.password,
      totp: l.totp ? { ...l.totp } : null
    }));
  }

  /** A login's password, to MAIN ONLY (autofill's fill, the Touch-ID-gated reveal). Never put it in a Result or a log. */
  async function secret(id) {
    await ready;
    const l = logins.find(x => x.id === id);
    return l ? l.password : null;
  }

  function agentDecision(site) { const key = siteKeyOf(site), g = Object.hasOwn(grants, key) ? grants[key] : null; return g ? { site: siteKeyOf(site), ...g } : null; }
  function agentGrants() { return Object.entries(grants).filter(([site, g]) => g.allowed && logins.some(l => l.site === site)).map(([site, g]) => ({ site, ...g })); }
  function decision(site, allowed, away = false, once = false) {
    return serial(async () => {
      await unlocked();
      const key = siteKeyOf(site);
      if (P?.incognito || !key) throw fail('refused', 'agent sign-in is unavailable here');
      if (once && Object.hasOwn(grants, key)) return null;
      if (allowed && !logins.some(l => l.site === key)) throw fail('not-found', 'save a login first');
      const next = { ...grants, [key]: { allowed: allowed === true, away: allowed === true && away === true, at: Date.now() } };
      await write(logins, next); grants = next;
      return agentDecision(key);
    });
  }
  async function allowAgent(site, away = false) {
    if (P?.incognito || !await confirmOwner(`let the agent sign in to ${siteKeyOf(site)}`)) throw fail('not-approved', 'Touch ID did not confirm');
    return decision(site, true, away);
  }
  async function setTotp(id, value) {
    const config = value ? require('./totp').parse(value) : null;
    if (P?.incognito || !await confirmOwner('change a saved one-time code')) throw fail('not-approved', 'Touch ID did not confirm');
    return serial(async () => {
      await unlocked();
      if (!logins.some(l => l.id === id)) throw fail('not-found', 'that login is gone');
      const next = logins.map(l => l.id === id ? { ...l, transferred: false, totp: config } : l);
      await write(next); logins = next; return true;
    });
  }
  async function code(id) { await ready; const l = logins.find(l => l.id === id); return l?.totp ? require('./totp').current(l.totp) : null; }

  /** 'ok' | 'locked' | 'reset' (see `state`). */
  const status = () => state;
  /** Whether the vault can take one more login now (unlocked, not full, and Keychain available when backed by disk). */
  async function available() {
    await ready;
    if (state === 'locked' || logins.length >= MAX_LOGINS) return false;
    if (!dir) return true;
    try { return !!(await safe().isAsyncEncryptionAvailable()); } catch { return false; }
  }
  /** Read the file again (tests; a Keychain that unlocked later is also picked up by the next write). */
  const reload = () => serial(() => { ready = new Promise(resolve => { settle = resolve; }); return load().then(() => ready); });
  const inst = { profile: P, get ready() { return ready; }, listFor, save, saveMany, importMany, remove, removeMany, transferredIds, markTransferred, removeTransferred, exportAll, secret, status, available, reload, agentDecision, agentGrants, decision, allowAgent, setTotp, code,
    _find: id => logins.find(x => x.id === id), dispose() {} };
  load().then(() => { // told once, in that profile's window
    const pc = pctx(P);
    if (state === 'reset' && pc && pc.notify) pc.notify({ title: 'Epoch · login vault', body: 'The vault file was damaged and was set aside (vault.bin.bad) · new logins save normally' });
  });
  return inst;
}

/** Tell the owner, always, that a login was not saved and why (§457: a full disk or vault used to say nothing). pc: that profile's ctx. */
function notSaved(pc, e) {
  const why = ['refused', 'bad-input', 'not-found'].includes(e?.code) ? e.message : e?.code === 'locked' || e?.code === 'no-keychain' ? 'vault unavailable'
    : e?.code === 'ENOSPC' ? 'the disk is full' : 'the vault file could not be written';
  pc?.notify?.({ title: 'Epoch · login vault', body: 'Login not saved · ' + why });
}

const of = profiles.scoped(create, { incognito: 'base' }); // incognito may fill saved logins; autofill never offers a save there
let ctxRef = null;
const pctx = P => (ctxRef && P && typeof ctxRef.forProfile === 'function' ? ctxRef.forProfile(P) : ctxRef);

// ---- deprecated (pass 4.5): the fallback profile's vault; plain-Node callers without a profile get a memory-only one.
let loose = null;
const legacy = () => { const P = profiles.fallback(); return P ? of(P) : (loose || (loose = create({}))); };
const listFor = o => legacy().listFor(o);       // deprecated (pass 4.5)
const save = l => legacy().save(l);             // deprecated (pass 4.5)
const saveMany = l => legacy().saveMany(l);     // deprecated (pass 4.5)
const remove = id => legacy().remove(id);       // deprecated (pass 4.5)
const secret = id => legacy().secret(id);       // deprecated (pass 4.5)
const status = () => legacy().status();         // deprecated (pass 4.5)
/** deprecated (pass 4.5): plain-Node callers read <d>/vault.bin as the loose vault. */
async function load(d) { const P = profiles.fallback(); if (P) return legacy().reload(); loose = create({ userData: d || null }); await loose.ready; }

/** Availability alone never substitutes for the separate owner confirmation. */
function canConfirm() {
  if (process.platform !== 'darwin') return false;
  if (touchId) return true;
  if (isTest || !process.versions.electron) return false;
  try { return require('electron').systemPreferences.canPromptTouchID() === true; }
  catch { return false; }
}

/** Touch ID before a reveal (and before each card fill, owner-fill.js). Tests never show the real sheet: they deny unless e2e injects a fake via _setTouchId. */
async function confirmOwner(reason) {
  if (touchId) return !!(await touchId(reason));
  if (isTest) return false;
  const { systemPreferences } = require('electron');
  if (process.platform === 'win32' || !systemPreferences.canPromptTouchID()) throw fail('refused', process.platform === 'win32' ? 'Not available on Windows yet' : 'Touch ID is not available on this Mac, so passwords cannot be revealed');
  try { await systemPreferences.promptTouchID(reason); return true; } catch { return false; }
}

/** For e2e only: a fake Touch ID (async reason -> boolean). null restores the real one. */
function _setTouchId(fn) { touchId = typeof fn === 'function' ? fn : null; }

/**
 * vault:list {}, vault:delete {id}, vault:reveal {id} (Touch ID first; the value goes ONLY to the settings page that
 * asked, as this handler's reply), vault:save {origin, username, password, id?} for a manual add or edit. Settings only,
 * each on the sender's profile's vault. AI sign-in goes through autofill.login(site), which never returns the password.
 */
function register(ctx) {
  ctxRef = ctx;
  isTest = !!ctx.isTest;
  const BAD = { ok: false, error: 'bad-input' };
  ctx.handle('vault:list', async (_p, { profile } = {}) => {
    const v = of(profile);
    await v.ready;
    return { ok: true, canConfirm: canConfirm(), logins: v.listFor().map(l => ({ ...l, hasTotp: !!v._find(l.id)?.totp })), grants: profile?.incognito ? [] : v.agentGrants(), ...(v.status() !== 'ok' ? { [v.status()]: true } : {}) };
  }, 'settings');
  ctx.handle('vault:grant', async ({ site, revoke, away }, { profile } = {}) => {
    if (profile?.incognito || typeof site !== 'string') return BAD;
    const v = of(profile); await v.ready;
    if (!v.agentDecision(site)?.allowed) return { ok: false, error: 'not-found' };
    if (revoke === true) await v.decision(site, false);
    else { if (typeof away !== 'boolean') return BAD; await v.allowAgent(site, away); }
    return { ok: true };
  }, 'settings');
  ctx.handle('vault:totp-save', async ({ id, value }, { profile } = {}) => {
    if (profile?.incognito || !validId(id) || typeof value !== 'string') return BAD;
    await of(profile).setTotp(id, value); return { ok: true };
  }, 'settings');
  ctx.handle('vault:totp-view', async ({ id }, { profile } = {}) => {
    if (profile?.incognito || !validId(id)) return BAD;
    if (!await confirmOwner('view a saved one-time code')) return { ok: false, error: 'not-approved' };
    const code = await of(profile).code(id);
    return code ? { ok: true, ...code } : { ok: false, error: 'not-found' };
  }, 'settings');
  ctx.handle('vault:delete', async ({ id }, { profile } = {}) => {
    if (!validId(id)) return BAD;
    const v = of(profile);
    await v.ready;
    return (await v.remove(id)) ? { ok: true } : { ok: false, error: 'not-found' };
  }, 'settings');
  ctx.handle('vault:reveal', async ({ id }, { profile } = {}) => {
    if (!validId(id)) return BAD;
    const v = of(profile);
    await v.ready;
    const l = v._find(id);
    if (!l) return { ok: false, error: 'not-found' };
    if (!await confirmOwner(`reveal the saved password for ${l.site}`)) return { ok: false, error: 'not-approved', message: 'Touch ID did not confirm' };
    const password = await v.secret(id);
    return password ? { ok: true, password } : { ok: false, error: 'not-found' };
  }, 'settings');
  ctx.handle('vault:save', async ({ id, origin, username, password }, { profile } = {}) => {
    if (id != null && !validId(id)) return BAD;
    const v = of(profile);
    await v.ready;
    return { ok: true, login: await v.save({ id: id == null ? undefined : id, origin, username, password }) };
  }, 'settings');
  ctx.handle('vault:generate', async () => ({ ok: true, password: generatePassword() }), 'settings');
}

/** Build a standard otpauth:// URI for a stored TOTP config (main-only: 1Password transfer and CSV export). */
function totpUri({ site, username, totp } = {}) {
  if (!totp || !totp.secret) return '';
  const issuer = String(site || 'Epoch').replace(/[:\r\n]/g, '');
  const account = String(username || '').replace(/[:\r\n]/g, '');
  const label = account ? `${issuer}:${account}` : issuer;
  const q = new URLSearchParams({ secret: String(totp.secret) });
  if (issuer) q.set('issuer', issuer);
  if (totp.algorithm && String(totp.algorithm).toUpperCase() !== 'SHA1') q.set('algorithm', String(totp.algorithm).toUpperCase());
  if (totp.digits && Number(totp.digits) !== 6) q.set('digits', String(totp.digits));
  if (totp.period && Number(totp.period) !== 30) q.set('period', String(totp.period));
  return `otpauth://totp/${encodeURIComponent(label)}?${q.toString()}`;
}

module.exports = { of, create, notSaved, siteKeyOf, publicView, isCard, totpUri, generatePassword, canConfirm, confirmOwner, register, _setTouchId,
  load, status, listFor, save, saveMany, remove, secret }; // the last seven (and `ready`): deprecated (pass 4.5)
// deprecated (pass 4.5): the fallback profile's `ready`; assignable, so old tests that stub it keep working
Object.defineProperty(module.exports, 'ready', { configurable: true, enumerable: true,
  get: () => legacy().ready, set(v) { Object.defineProperty(module.exports, 'ready', { value: v, writable: true, configurable: true, enumerable: true }); } });

// ---------------------------------------------------------------------------------------------
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  // Plain node: 'electron' is only the binary's path, so stand in a reversible fake safeStorage. Never the Keychain.
  let deny = false; // a Keychain "Deny": nothing decrypts
  const fake = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async s => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decryptStringAsync: async b => {
      const s = b.toString();
      if (deny || !s.startsWith('ENC:')) throw new Error('bad');
      return { result: Buffer.from(s.slice(4), 'base64').toString(), shouldReEncrypt: false };
    }
  };
  require('electron');
  require.cache[require.resolve('electron')].exports = { safeStorage: fake, systemPreferences: { canPromptTouchID: () => { throw new Error('real Touch ID touched in a test'); } } };

  assert.equal(siteKeyOf('https://www.example.com/login'), 'www.example.com');
  assert.equal(siteKeyOf('accounts.example.co.uk'), 'accounts.example.co.uk', 'a host, not a registrable domain');
  assert.notEqual(siteKeyOf('https://alice.github.io'), siteKeyOf('https://attacker.github.io'), 'shared hosting: one site per host');
  assert.equal(siteKeyOf('http://localhost:3000/login'), 'localhost:3000'); assert.equal(siteKeyOf('localhost:3000'), 'localhost:3000');
  assert.notEqual(siteKeyOf('http://127.0.0.1:3000'), siteKeyOf('http://127.0.0.1:4000'), 'ports are different sites');
  assert.equal(siteKeyOf('javascript:alert(1)'), ''); assert.equal(siteKeyOf('android://hash@com.app/'), '');
  const v = publicView({ id: '1', site: 'example.com', origin: 'https://example.com', username: 'ann', password: 'hunter2', at: 5 });
  assert.ok(!('password' in v), 'public view must never carry the password');
  assert.deepEqual(v, { id: '1', site: 'example.com', origin: 'https://example.com', username: 'ann', at: 5 });
  assert.ok(isCard('4111 1111 1111 1111') && isCard('5500-0000-0000-0004') && !isCard('4111111111111112') && !isCard('hunter2'));
  // password generator: 20 chars, 3 groups of 6, 1 upper-case, >=1 digit, no ambiguous characters, 1,000 samples all distinct
  {
    const seen = new Set(), upperPos = new Set();
    for (let i = 0; i < 1000; i++) {
      const pw = generatePassword();
      assert.equal(pw.length, 20);
      const groups = pw.split('-');
      assert.equal(groups.length, 3);
      assert.ok(groups.every(g => g.length === 6));
      assert.ok(!/[lo01iILO]/.test(pw), 'no ambiguous characters');
      const body = groups.join('');
      const uppers = [...body].filter(c => /[A-Z]/.test(c));
      assert.equal(uppers.length, 1, 'exactly one upper-case letter');
      assert.ok(/[2-9]/.test(body), 'at least one digit');
      assert.ok(/^[a-hjkmnp-zA-HJKMNP-Z2-9]+$/.test(body));
      upperPos.add(body.indexOf(uppers[0]));
      seen.add(pw);
    }
    assert.equal(seen.size, 1000, '1,000 generated passwords are all distinct');
    assert.ok(upperPos.size > 10, 'upper-case position varies across slots');
  }

  (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-vault-'));
    const PA = { id: 'a', dir: tmp }, PB = { id: 'b', dir: path.join(tmp, 'B') };
    fs.mkdirSync(PB.dir);
    try {
      const handlers = {}, h = {};
      const ctx = { userData: tmp, isTest: true, handle: (ch, fn, from) => { assert.equal(from, 'settings', ch + ' is settings-only'); h[ch] = fn; } };
      register(ctx);
      for (const ch of Object.keys(h)) handlers[ch] = p => h[ch](p, { profile: PA }); // the settings page of profile A
      const V = of(PA);
      const { save, saveMany, listFor, secret, remove, status } = V, load = () => V.reload();
      await V.ready;
      const PW = 'correct horse battery';
      const r = await handlers['vault:save']({ origin: 'https://example.com/login?x=1', username: ' ann@example.com ', password: PW });
      assert.equal(r.ok, true);
      assert.deepEqual(Object.keys(r.login).sort(), ['at', 'id', 'origin', 'site', 'username']);
      assert.equal(r.login.origin, 'https://example.com'); assert.equal(r.login.site, 'example.com'); assert.equal(r.login.username, 'ann@example.com');
      // the file is encrypted, private, and holds no plaintext password
      const file = path.join(tmp, FILE);
      assert.ok(!fs.readFileSync(file, 'utf8').includes(PW)); assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      // same site + username updates in place; another username adds
      const again = await save({ origin: 'https://example.com', username: 'ann@example.com', password: 'new pw' });
      assert.equal(again.id, r.login.id);
      await save({ origin: 'https://example.com', username: 'bob', password: 'b0b' });
      assert.equal(listFor('example.com').length, 2); assert.equal(listFor('https://other.test').length, 0);
      assert.ok(listFor().every(l => !('password' in l)));
      const list = await handlers['vault:list']({});
      assert.equal(list.canConfirm,false,'test mode never probes a real authenticator');
      assert.ok(list.ok && list.logins.length === 2 && !JSON.stringify(list).includes('new pw') && !JSON.stringify(list).includes('b0b'));
      assert.equal(await secret(r.login.id), 'new pw');
      // cards and junk are refused; batches skip bad rows in one write
      await assert.rejects(save({ origin: 'https://shop.test', username: 'ann', password: '4111 1111 1111 1111' }), e => e.code === 'refused');
      await assert.rejects(save({ origin: 'android://hash@com.app/', username: 'a', password: 'x' }), e => e.code === 'bad-input');
      await assert.rejects(save({ origin: 'https://a.test', username: 'a', password: '' }), e => e.code === 'bad-input');
      assert.deepEqual(await saveMany([{ origin: 'https://a.test', username: 'a', password: 'x' }, { origin: 'ftp://b', password: 'y' },
        { origin: 'https://c.test', username: '4111111111111111', password: 'z' }]), { saved: 1, skipped: 2, existing: 0 });
      // an import never overwrites a login the vault already has
      assert.deepEqual(await saveMany([{ origin: 'https://a.test/', username: 'a', password: 'other' }]), { saved: 0, skipped: 0, existing: 1 });
      assert.equal(await secret(listFor('a.test')[0].id), 'x');
      // reveal: Touch ID first; tests deny unless faked; the real sheet is never touched
      const denied = await handlers['vault:reveal']({ id: r.login.id });
      assert.deepEqual(denied, { ok: false, error: 'not-approved', message: 'Touch ID did not confirm' });
      let reason = '';
      _setTouchId(async why => { reason = why; return true; });
      assert.equal((await handlers['vault:list']({})).canConfirm,process.platform==='darwin');
      assert.equal(reason,'','listing logins and capabilities never prompts');
      assert.deepEqual(await handlers['vault:reveal']({ id: r.login.id }), { ok: true, password: 'new pw' });
      assert.equal(reason, 'reveal the saved password for example.com');
      _setTouchId(async () => false);
      assert.equal((await handlers['vault:reveal']({ id: r.login.id })).ok, false);
      _setTouchId(null);
      assert.deepEqual(await handlers['vault:reveal']({ id: 'nope' }), { ok: false, error: 'bad-input' });
      assert.deepEqual(await handlers['vault:reveal']({ id: '0123456789abcdef' }), { ok: false, error: 'not-found' });
      // a reload sees every login; delete; an edit by id; the last delete removes the file
      await load(tmp);
      assert.equal(listFor().length, 3);
      assert.deepEqual(await handlers['vault:delete']({ id: r.login.id }), { ok: true });
      assert.deepEqual(await handlers['vault:delete']({ id: r.login.id }), { ok: false, error: 'not-found' });
      const bob = listFor('example.com')[0];
      assert.equal((await handlers['vault:save']({ id: bob.id, origin: 'https://example.com', username: 'robert', password: 'b0b2' })).login.id, bob.id);
      assert.equal(listFor('example.com')[0].username, 'robert');
      for (const l of listFor()) await remove(l.id);
      assert.ok(!fs.existsSync(file));
      // a Keychain "Deny": none shown, the file is kept and no save may replace it until it unlocks again
      await save({ origin: 'https://keep.test', username: 'k1', password: 'p1' });
      await save({ origin: 'https://keep.test', username: 'k2', password: 'p2' });
      const sealed = fs.readFileSync(file);
      deny = true;
      const w = process.stderr.write; let said = '';
      process.stderr.write = s => { said += s; return true; };
      try { await load(tmp); } finally { process.stderr.write = w; }
      assert.equal(said, 'the login vault could not be read\n'); assert.equal(listFor().length, 0); assert.equal(status(), 'locked');
      assert.equal((await handlers['vault:list']({})).locked, true, 'settings is told');
      await assert.rejects(save({ origin: 'https://new.test', username: 'n', password: 'p' }), e => e.code === 'locked');
      assert.deepEqual(fs.readFileSync(file), sealed, 'a locked vault.bin is never overwritten');
      deny = false; // unlocked later: the next save reads the old logins first and keeps them
      await save({ origin: 'https://new.test', username: 'n', password: 'p' });
      assert.deepEqual(listFor().map(l => l.username).sort(), ['k1', 'k2', 'n']); assert.equal(status(), 'ok');
      // 155: a file in another build's format is locked, never read as empty and replaced
      const good = fs.readFileSync(file), newer = Buffer.from('ENC:' + Buffer.from(JSON.stringify({ v: 2, logins: [] })).toString('base64'));
      fs.writeFileSync(file, newer); await load(tmp);
      assert.equal(status(), 'locked'); await assert.rejects(save({ origin: 'https://v2.test', username: 'n', password: 'p' }), e => e.code === 'locked');
      assert.deepEqual(fs.readFileSync(file), newer); fs.writeFileSync(file, good); await load(tmp); assert.equal(listFor().length, 3);
      require('./store').leaveAlone(file); process.stderr.write = () => true; // §457: a file that may not be written is an error, never "saved"
      try { await assert.rejects(save({ origin: 'https://late.test', username: 'n', password: 'p' }), /not saved/); } finally { process.stderr.write = w; }
      assert.equal(listFor().length, 3); assert.deepEqual(fs.readFileSync(file), good); await load(tmp); await save({ origin: 'https://new.test', username: 'n', password: 'p2' });
      // a damaged file (the Keychain works): moved to vault.bin.bad, saving works again
      fs.writeFileSync(file, 'garbage');
      process.stderr.write = () => true;
      try { await load(tmp); } finally { process.stderr.write = w; }
      assert.equal(status(), 'reset'); assert.equal(listFor().length, 0); assert.ok(fs.existsSync(file + '.bad') && !fs.existsSync(file));
      await save({ origin: 'https://after.test', username: 'a', password: 'p' });
      assert.equal(listFor().length, 1);

      // two profiles: B's vault is its own file; A's logins never show, fill or reveal in B, and B cannot delete them
      const B = of(PB);
      await B.ready;
      assert.equal(B.listFor().length, 0);
      const aId = listFor()[0].id;
      assert.equal(await B.secret(aId), null, 'B never hands out A\'s password');
      assert.deepEqual(await h['vault:reveal']({ id: aId }, { profile: PB }), { ok: false, error: 'not-found' });
      assert.deepEqual(await h['vault:delete']({ id: aId }, { profile: PB }), { ok: false, error: 'not-found' });
      assert.equal((await h['vault:list']({}, { profile: PB })).logins.length, 0);
      assert.equal((await h['vault:save']({ origin: 'https://b.test', username: 'bee', password: 'b-pw' }, { profile: PB })).ok, true);
      assert.ok(fs.existsSync(path.join(PB.dir, FILE)));
      assert.ok(!listFor().some(l => l.username === 'bee') && listFor().length === 1);
      of.drop(PB.id);
      await of(PB).ready;
      assert.deepEqual(of(PB).listFor().map(l => l.username), ['bee'], 'B reads back only its own');
      // exportAll + removeMany + totpUri
      await save({ origin: 'https://t1.test', username: 'u1', password: 'pw1' });
      await save({ origin: 'https://t2.test', username: 'u2', password: 'pw2' });
      const t1 = listFor('t1.test')[0], t2 = listFor('t2.test')[0];
      _setTouchId(async () => true);
      try {
        await h['vault:totp-save']({ id: t1.id, value: 'otpauth://totp/t1.test:u1?secret=JBSWY3DPEHPK3PXP&digits=8&period=60&algorithm=SHA256' }, { profile: PA });
      } finally { _setTouchId(null); }
      const exported = await V.exportAll();
      const ex1 = exported.find(x => x.id === t1.id);
      await V.markTransferred(ex1);
      assert.deepEqual(V.transferredIds(), [t1.id]);
      await V.save({ ...ex1, password: 'changed-fixture' });
      await V.markTransferred(ex1);
      assert.deepEqual(V.transferredIds(), []);
      assert.equal(await V.removeTransferred(), 0);
      assert.equal(ex1.password, 'pw1');
      assert.ok(ex1.totp && ex1.totp.secret === 'JBSWY3DPEHPK3PXP');
      const uri = totpUri(ex1);
      assert.ok(uri.startsWith('otpauth://totp/t1.test%3Au1?') && uri.includes('secret=JBSWY3DPEHPK3PXP') && uri.includes('digits=8') && uri.includes('period=60') && uri.includes('algorithm=SHA256'));
      assert.equal(await V.removeMany([t1.id, t2.id, 'missing']), 2);
      assert.equal(listFor('t1.test').length, 0);
      assert.equal(listFor('t2.test').length, 0);

      // save() without id prefers exact origin+username when importMany created both http and https for the same site
      await V.importMany([
        { origin: 'http://dup.test', username: 'ann', password: 'old-http' },
        { origin: 'https://dup.test', username: 'ann', password: 'old-https', totp: 'JBSWY3DPEHPK3PXP' }
      ]);
      const httpsBefore = listFor('dup.test').find(l => l.origin === 'https://dup.test');
      const httpBefore = listFor('dup.test').find(l => l.origin === 'http://dup.test');
      await V.save({ origin: 'https://dup.test', username: 'ann', password: 'new-https' });
      const dupAfter = listFor('dup.test');
      assert.equal(dupAfter.filter(l => l.origin === 'https://dup.test').length, 1, 'no duplicate https login');
      assert.equal(dupAfter.filter(l => l.origin === 'http://dup.test').length, 1, 'http login left intact');
      assert.equal(await V.secret(httpsBefore.id), 'new-https', 'https login updated in place');
      assert.equal(await V.secret(httpBefore.id), 'old-http', 'http login untouched');
      assert.match((await V.code(httpsBefore.id)).code, /^\d{6}$/, 'https login keeps its TOTP');
      await V.removeMany([httpsBefore.id, httpBefore.id]);

      const gen = await handlers['vault:generate']({});
      assert.deepEqual(Object.keys(gen).sort(), ['ok', 'password']);
      assert.equal(gen.ok, true);
      assert.equal(gen.password.length, 20);
      assert.equal(await V.available(), true);
      { // §457: a full vault takes no new login, and every failed save is told
        const full = create({}), told = [], pc = { notify: n => told.push(n.body) };
        await full.importMany(Array.from({ length: MAX_LOGINS - 1 }, (_, i) => ({ origin: 'https://s' + i + '.test', username: 'ann', password: 'pw' + i })));
        assert.equal(await full.available(), true); await full.save({ origin: 'https://last.test', username: 'ann', password: 'pw' }); assert.equal(await full.available(), false);
        await assert.rejects(full.save({ origin: 'https://more.test', username: 'ann', password: 'pw' }), e => { notSaved(pc, e); return e.code === 'refused'; });
        for (const code of ['locked', 'ENOSPC', 'EACCES']) notSaved(pc, Object.assign(new Error('/private/path'), { code }));
        assert.deepEqual(told, ['the vault holds at most 10000 logins', 'vault unavailable', 'the disk is full', 'the vault file could not be written'].map(x => 'Login not saved · ' + x));
      }
      console.log('vault self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
