// Password health (ARCHITECTURE.md 69): which saved logins are weak, reused or in a known breach. Worked out in main
// only, never in a renderer and never for an AI: a password leaves the vault only into this module's memory for one
// check. Breaches use Have I Been Pwned's k-anonymity range API through Epoch's main-process fetch (http.js): only the first
// 5 hex characters of a password's SHA-1 are sent, with padding, and the rest is compared here. The file keeps booleans
// per login id and the check's time; never a password, hash or prefix. File: <profile>/password-health.json.
// Self-check (plain Node, a local fake range server): node test/wave3-guard.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson, writePrivate } = require('./store');

const FILE = 'password-health.json';
const WEEK = 7 * 24 * 3600e3;
const BAD = { ok: false, error: 'bad-input' };
let base = 'https://api.pwnedpasswords.com'; // tests point this at a local fake
let common = null;
const commonList = () => common || (common = new Set(fs.readFileSync(path.join(__dirname, 'data', 'common-passwords.txt'), 'utf8')
  .split('\n').map(s => s.trim().toLowerCase()).filter(s => s && !s.startsWith('#'))));
const validId = id => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id);

/** Weak: short, a common password (also with digits or punctuation added), one repeated character, or too few kinds of character for its length. */
function weak(pw) {
  const s = String(pw), lower = s.toLowerCase(), kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter(r => r.test(s)).length;
  return s.length < 8 || commonList().has(lower) || commonList().has(lower.replace(/[\d\W_]+$/, '')) || /^(.)\1*$/.test(s)
    || (s.length < 12 && kinds < 3) || (s.length < 16 && kinds < 2);
}

/**
 * passwords -> Map(password -> true (breached) | false | null (not checked: the service failed)). One request per
 * distinct 5-character prefix; the response's padding rows (count 0) never count.
 */
async function breached(passwords, { fetch = globalThis.fetch, from = base } = {}) {
  const byPrefix = new Map(), out = new Map();
  for (const pw of new Set(passwords)) {
    const sha = crypto.createHash('sha1').update(pw, 'utf8').digest('hex').toUpperCase(), prefix = sha.slice(0, 5);
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
    byPrefix.get(prefix).push([pw, sha.slice(5)]);
  }
  for (const [prefix, items] of byPrefix) {
    let hits = null;
    try {
      const r = await fetch(`${from}/range/${prefix}`, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('status ' + r.status);
      const text = await r.text();
      if (!text.trim() || text.length > 4 * 1024 * 1024) throw new Error('invalid range');
      const parsed = new Set();
      for (const line of text.trim().split(/\r?\n/)) {
        const m = /^([0-9A-F]{35}):(\d+)$/i.exec(line);
        if (!m || !Number.isSafeInteger(Number(m[2]))) throw new Error('invalid range');
        if (Number(m[2]) > 0) parsed.add(m[1].toUpperCase());
      }
      hits = parsed; // publish only a completely validated response
    } catch {}
    for (const [pw, suffix] of items) out.set(pw, hits ? hits.has(suffix) : null);
  }
  return out;
}

/** The saved state: {v, at, offline, results: {id: {w, r, b, t}}, dismissed: {id: t}} (t: the login's saved-at time). */
function load(P) {
  const d = P.dir ? readJson(path.join(P.dir, FILE), 1024 * 1024) : null;
  if (!d || d.v !== 1 || typeof d.results !== 'object' || !d.results) return { v: 1, at: 0, offline: false, results: {}, dismissed: {} };
  const results = {}, dismissed = {};
  for (const [id, x] of Object.entries(d.results)) if (validId(id) && x && Number.isFinite(x.t)) results[id] = { w: x.w === true, r: x.r === true, b: x.b === true ? true : x.b === false && !d.offline ? false : null, t: x.t };
  for (const [id, t] of Object.entries(d.dismissed || {})) if (validId(id) && Number.isFinite(t)) dismissed[id] = t;
  return { v: 1, at: Number.isFinite(d.at) ? d.at : 0, offline: d.offline === true, results, dismissed };
}
const save = (P, state) => { if (P.dir) writePrivate(path.join(P.dir, FILE), JSON.stringify(state)); };

/** What Settings shows: flagged logins by site and username only, minus dismissed ones and ones changed since the check. */
async function view(P) {
  const v = require('./vault').of(P);
  await v.ready;
  const state = load(P), logins = v.listFor();
  const items = logins.map(l => ({ l, x: state.results[l.id] })).filter(({ l, x }) => x && x.t === l.at && (x.w || x.r || x.b) && state.dismissed[l.id] !== l.at)
    .map(({ l, x }) => ({ id: l.id, site: l.site, username: l.username, weak: x.w, reused: x.r, breached: x.b }));
  const incomplete = state.offline || v.status?.() === 'locked' || logins.some(l => state.results[l.id]?.t !== l.at || state.results[l.id]?.b == null);
  return { ok: true, at: state.at || null, offline: incomplete, checked: logins.filter(l => state.results[l.id]?.t === l.at).length, items,
    canConfirm: require('./vault').canConfirm(), weekly: require('./settings-store').of(P).get('passwordHealth').weekly };
}

const running = new Map(); // profile id -> the check in progress
/** Checks every saved login of P. The passwords stay in this function's memory; only booleans are kept. */
function check(P, opts = {}) {
  if (running.has(P.id)) return running.get(P.id);
  const job = (async () => {
    const v = require('./vault').of(P);
    await v.ready;
    // §457: a vault that did not open lists no logins: that is no clean result, and the last check stays
    if (v.status?.() === 'locked') return { ok: false, error: 'locked', message: 'Login vault unavailable · nothing was checked' };
    const rows = [];
    for (const l of v.listFor()) { const pw = await v.secret(l.id); if (pw) rows.push({ id: l.id, at: l.at, pw }); }
    const uses = new Map();
    for (const r of rows) uses.set(r.pw, (uses.get(r.pw) || 0) + 1);
    const leaks = await breached(rows.map(r => r.pw), opts);
    const prev = load(P), results = {};
    let offline = false;
    for (const r of rows) {
      const b = leaks.get(r.pw), old = prev.results[r.id];
      if (b == null) offline = true;
      results[r.id] = { w: weak(r.pw), r: uses.get(r.pw) > 1, b: b == null ? (old?.t === r.at && old.b === true ? true : null) : b, t: r.at };
    }
    rows.length = 0; uses.clear(); leaks.clear();
    const dismissed = Object.fromEntries(Object.entries(prev.dismissed).filter(([id]) => results[id]));
    save(P, { v: 1, at: Date.now(), offline, results, dismissed });
    return view(P);
  })();
  running.set(P.id, job);
  job.finally(() => running.delete(P.id)).catch(() => {});
  return job;
}

async function dismiss(P, id) {
  const l = require('./vault').of(P).listFor().find(x => x.id === id), state = load(P);
  if (!l || !state.results[id]) return { ok: false, error: 'not-found' };
  state.dismissed[id] = l.at;
  save(P, state);
  return view(P);
}

/** The site's change-password page (the well-known URL), from the saved login's own origin, never from the renderer. */
function changeUrl(origin) {
  try { const u = new URL(origin); return /^https?:$/.test(u.protocol) ? new URL('/.well-known/change-password', u.origin).href : null; } catch { return null; }
}

/** The weekly re-check, for each open, unlocked profile that turned it on (the owner confirmed with Touch ID then). */
async function weekly(list) {
  const settings = require('./settings-store');
  for (const P of list) {
    try { if (settings.of(P).get('passwordHealth').weekly && Date.now() - load(P).at >= WEEK) await check(P); } catch {}
  }
}

/** IPC (settings only, refused in private windows by incognito.js): passwords:health/check/dismiss/change/weekly. */
function register(ctx) {
  const vault = require('./vault');
  ctx.handle('passwords:health', (_p, { profile }) => view(profile), 'settings');
  ctx.handle('passwords:check', async (_p, { profile }) => {
    if (!await vault.confirmOwner('check your saved passwords')) return { ok: false, error: 'not-approved', message: 'Touch ID did not confirm' };
    const v = vault.of(profile); await v.ready;
    if (v.status() === 'locked') await v.reload(); // the Keychain may open it by now; the weekly check never asks for that
    return check(profile);
  }, 'settings');
  ctx.handle('passwords:dismiss', ({ id }, { profile }) => (validId(id) ? dismiss(profile, id) : BAD), 'settings');
  ctx.handle('passwords:change', async ({ id }, { profile, W }) => {
    if (!validId(id)) return BAD;
    const v = vault.of(profile); await v.ready;
    const l = v.listFor().find(x => x.id === id), url = l && changeUrl(l.origin);
    if (!url) return { ok: false, error: 'not-found' };
    return { ok: true, id: W.tabs.create({ url }) };
  }, 'settings');
  ctx.handle('passwords:weekly', async ({ enabled }, { profile }) => {
    if (typeof enabled !== 'boolean') return BAD;
    if (enabled && !await vault.confirmOwner('re-check your saved passwords every week')) return { ok: false, error: 'not-approved', message: 'Touch ID did not confirm' };
    const r = require('./settings-store').of(profile).set('passwordHealth', { weekly: enabled });
    return r.ok ? view(profile) : r;
  }, 'settings');
  if (ctx.isTest) return; // tests run checks themselves, against a local fake
  const profiles = require('./profiles');
  const timer = setInterval(() => weekly(profiles.list().filter(P => profiles.isUnlocked(P))), 3600e3);
  timer.unref();
}

module.exports = { register, weak, breached, check, view, dismiss, changeUrl, weekly, load, WEEK,
  _setBase(url) { base = url; } };
