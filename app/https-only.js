// HTTPS-only mode (ARCHITECTURE.md 69). blocker.js's sole onBeforeRequest asks here first: an http:// main-frame load
// becomes https:// (local names stay exempt). When that upgraded load fails, tabs.js shows the error page's "insecure"
// kind; its Continue and Back links are bound by main to that page, a one-time token and a real owner input, as the
// Safe Browsing warning's are. Continue lets the site load over http for this run, or always (settings.httpsOnly.always).
// Self-check (plain Node): node test/wave3-guard.js
'use strict';
const crypto = require('node:crypto');
const { siteOf } = require('./agent'); // pure
const settings = require('./settings-store');

const allowed = new Map();     // profile id -> Set<site> continued over http this run
const upgrades = new WeakMap(); // wc -> {from, to, back}: the upgrade its current navigation made
const warnings = new WeakMap(); // wc -> {token, url, back, site, P, input}: the insecure page it shows
const watched = new WeakSet();
const hostOf = url => { try { return new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return ''; } };

/** Local names never upgrade: localhost, .local, .test, one-label intranet names, loopback and private addresses. */
function exempt(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!h || h === 'localhost' || /\.(localhost|local|test)$/.test(h) || (!h.includes('.') && !h.startsWith('['))) return true;
  if (h.startsWith('[')) return /^\[(::1\]|f[cd]|fe[89ab])/.test(h);
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!ip) return false;
  const a = +ip[1], b = +ip[2];
  return a === 127 || a === 10 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** The https:// URL an http:// main-frame load of P should become, or null. */
function upgradeUrl(P, url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!P || u.protocol !== 'http:' || exempt(u.hostname)) return null;
  const s = settings.of(P).get('httpsOnly'), site = siteOf(url);
  if (!s.enabled || s.always.includes(site) || allowed.get(P.id)?.has(site)) return null;
  u.protocol = 'https:';
  return u.href;
}

/** Called by blocker's onBeforeRequest before anything else: {redirectURL} or null. */
function beforeRequest(P, d) {
  if (d.resourceType !== 'mainFrame') return null;
  const to = upgradeUrl(P, d.url);
  if (!to) return null;
  const wc = d.webContents;
  if (wc && !wc.isDestroyed()) {
    const cur = wc.getURL(), w = warnings.get(wc);
    upgrades.set(wc, { from: d.url, to, back: w ? w.back : /^https?:/i.test(cur) ? cur : '' });
    watch(wc);
  }
  return { redirectURL: to };
}

/**
 * tabs.js did-fail-load (main frame): when this failure is the upgrade's, the insecure page's data, else null.
 * @returns {{url: string, token: string}|null}
 */
function failed(wc, url, code) {
  const m = upgrades.get(wc);
  if (!m || code === -3 || hostOf(url) !== hostOf(m.to)) return null;
  upgrades.delete(wc);
  const token = crypto.randomBytes(16).toString('hex'), P = require('./profiles').ofWebContents(wc);
  warnings.set(wc, { token, url: m.from, back: m.back, site: siteOf(m.from), P, input: 0 });
  return { url: m.from, token };
}

/** Continue: P may load site over http, this run or always. */
function allow(P, site, always) {
  if (!P || !site) return;
  if (always) {
    const s = settings.of(P), cur = s.get('httpsOnly');
    if (!cur.always.includes(site) && cur.always.length < 500) s.set('httpsOnly', { ...cur, always: [...cur.always, site] });
  } else {
    if (!allowed.has(P.id)) allowed.set(P.id, new Set());
    allowed.get(P.id).add(site);
  }
}

function watch(wc) {
  if (watched.has(wc)) return;
  watched.add(wc);
  const tabs = require('./tabs'), ACTION = tabs.errorPageUrl({ kind: 'failed', code: 0, url: '' }).split('?')[0] + '?action=';
  wc.on('did-finish-load', () => { const m = upgrades.get(wc); if (m && wc.getURL() === m.to) upgrades.delete(wc); }); // the upgrade worked
  wc.on('input-event', (_e, i) => { const w = warnings.get(wc); if (w && ['mouseDown', 'keyDown', 'rawKeyDown'].includes(i.type)) w.input = Date.now(); });
  wc.on('will-navigate', (e, positional) => {
    const target = e.url || positional, w = warnings.get(wc);
    if (!target || !target.startsWith(ACTION)) return;
    e.preventDefault();
    // No IPC: only this tab's own insecure page, its token and a real click or key in the last 1.5 s choose
    if (!w || tabs.errorOf(wc.getURL())?.kind !== 'insecure' || !w.input || Date.now() - w.input > 1500) return;
    const q = new URL(target).searchParams;
    if (q.get('token') !== w.token) return;
    warnings.delete(wc);
    if (q.get('action') === 'continue') { allow(w.P, w.site, q.get('always') === '1'); wc.loadURL(w.url).catch(() => {}); }
    else if (q.get('action') === 'back') wc.loadURL(w.back || 'about:blank').catch(() => {});
  });
}

module.exports = { exempt, upgradeUrl, beforeRequest, failed, allow, warningOf: wc => warnings.get(wc) || null,
  _forget: P => allowed.delete(P.id) };
