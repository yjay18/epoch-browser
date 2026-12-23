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
const upgrades = new WeakMap(); // wc -> {from, to, current, back}: this navigation's upgrade and latest redirect
const warnings = new WeakMap(); // wc -> {token, url, back, site, P, input}: the insecure page it shows
const watched = new WeakSet();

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

// §188: Wi-Fi sign-in. A network that holds every page behind its sign-in page breaks https loads, and so every upgrade.
// After a main-frame load fails with a connection or certificate error, Epoch asks Apple's check page over plain http, as
// macOS does; any answer but its "Success" means a sign-in page is in the way. That tab then opens it, with upgrades
// paused for the tab until the check passes again. Tests replace the check and the page (setPortal); null turns it off.
let portal = { url: 'http://captive.apple.com/hotspot-detect.html', fetch: (...a) => fetch(...a) }; // http.js: a sign-in page often answers with a redirect, which net.fetch reports as an error
const portalTabs = new WeakSet();
let probe = null, probedAt = 0, lastCaptive = false;
function setPortal(p) { portal = p; probe = null; probedAt = 0; lastCaptive = false; }
/** Whether the network is behind a sign-in page; at most one check every 15 seconds. */
function captive() {
  if (!portal) return Promise.resolve(false);
  if (probe) return probe;
  if (Date.now() - probedAt < 15000) return Promise.resolve(lastCaptive);
  const p = portal;
  probe = Promise.resolve().then(() => p.fetch(p.url, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(5000) }))
    .then(async r => r.status !== 200 || !/Success/.test(await r.text()), () => false) // offline: no answer, not a sign-in
    .then(v => { lastCaptive = v; probedAt = Date.now(); probe = null; return v; });
  return probe;
}
/** tabs.js did-fail-load (main frame): a sign-in page in the way opens in the tab, unless it has gone somewhere else since
 * (isError: whether a URL is the error page the tab shows for this failure). */
function afterFailure(wc, code, isError) {
  if (!(code <= -100 && code > -300) || portalTabs.has(wc) || !portal) return; // connection and certificate errors only
  const url = portal.url;
  let moved = false;
  const nav = (d, u, inPlace, main) => { if ((d?.isMainFrame ?? main) && !(d?.isSameDocument ?? inPlace) && !isError(d?.url || u)) moved = true; };
  wc.on('did-start-navigation', nav);
  captive().then(yes => new Promise(r => setImmediate(r, yes))).then(yes => { // after tabs.js has started its error page
    if (!wc.isDestroyed()) wc.removeListener('did-start-navigation', nav);
    if (!yes || wc.isDestroyed() || moved) return;
    portalTabs.add(wc);
    const done = () => { probedAt = 0; captive().then(still => { if (!still) { portalTabs.delete(wc); if (!wc.isDestroyed()) wc.removeListener('did-finish-load', done); } }); };
    wc.on('did-finish-load', done); // signed in: the check passes, and upgrades come back for the tab
    wc.loadURL(url).catch(() => {});
  });
}

/** Called by blocker's onBeforeRequest before anything else: {redirectURL} or null. */
function beforeRequest(P, d) {
  if (d.resourceType !== 'mainFrame') return null;
  if (d.webContents && portalTabs.has(d.webContents)) return null; // §188: signing in to the network
  const to = upgradeUrl(P, d.url);
  if (!to) return null;
  const wc = d.webContents;
  if (wc && !wc.isDestroyed()) {
    const cur = wc.getURL(), w = warnings.get(wc);
    const m = upgrades.get(wc);
    // An HTTP redirect within the same navigation may itself need upgrading. Keep the original fallback and Back.
    if (m && m.current === d.url) { m.to = to; m.current = to; }
    else upgrades.set(wc, { from: d.url, to, current: to, back: w ? w.back : /^https?:/i.test(cur) ? cur : '' });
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
  if (!m || code === -3 || url !== m.current) return null;
  upgrades.delete(wc);
  const token = crypto.randomBytes(16).toString('hex'), P = require('./profiles').ofWebContents(wc);
  warnings.set(wc, { token, url: m.from, back: m.back, site: siteOf(m.from), P, input: 0 });
  return { url: m.from, token };
}

/** Continue: P may load site over http, this run or always. */
function allow(P, site, always) {
  if (!P || !site) return { ok: false, error: 'bad-input' };
  let failure = null;
  if (always) {
    try {
      const s = settings.of(P), cur = s.get('httpsOnly');
      const r = cur.always.includes(site) ? { ok: true } : s.set('httpsOnly', { ...cur, always: [...cur.always, site] });
      if (r.ok) return { ok: true, always: true };
      failure = r.error || 'not-saved';
    } catch { failure = 'not-saved'; }
  }
  // Continue always grants this run's exception, including when Always could not be saved.
  if (!allowed.has(P.id)) allowed.set(P.id, new Set());
  allowed.get(P.id).add(site);
  return { ok: true, always: false, ...(failure ? { error: failure } : {}) };
}

function watch(wc) {
  if (watched.has(wc)) return;
  watched.add(wc);
  const tabs = require('./tabs'), ACTION = tabs.errorPageUrl({ kind: 'failed', code: 0, url: '' }).split('?')[0] + '?action=';
  wc.on('did-start-navigation', (d, u, inPlace, isMain) => {
    const main = d.isMainFrame ?? isMain, same = d.isSameDocument ?? inPlace;
    if (!main || same) return;
    upgrades.delete(wc); // redirects have their own event; every new navigation supersedes the upgrade
  });
  wc.on('did-redirect-navigation', (d, u, inPlace, isMain) => {
    if (!(d.isMainFrame ?? isMain) || (d.isSameDocument ?? inPlace)) return;
    const m = upgrades.get(wc);
    if (m) m.current = d.url || u;
  });
  wc.on('did-navigate', () => upgrades.delete(wc)); // main-frame commit, including a successful redirect
  wc.on('did-finish-load', () => upgrades.delete(wc));
  wc.on('did-stop-loading', () => upgrades.delete(wc)); // stopped/aborted upgrades must not survive
  wc.on('input-event', (_e, i) => { const w = warnings.get(wc); if (w && ['mouseDown', 'keyDown', 'rawKeyDown'].includes(i.type)) w.input = Date.now(); });
  wc.on('will-navigate', (e, positional) => {
    const target = e.url || positional, w = warnings.get(wc);
    if (!target || !target.startsWith(ACTION)) return;
    e.preventDefault();
    // No IPC: only this tab's own insecure page, its token and a real click or key in the last 1.5 s choose
    if (!w || tabs.errorOf(wc.getURL())?.kind !== 'insecure' || !w.input || Date.now() - w.input > 1500) return;
    const q = new URL(target).searchParams;
    if (q.get('token') !== w.token) return;
    if (q.get('action') === 'continue') {
      const r = allow(w.P, w.site, q.get('always') === '1');
      if (!r.ok) return;
      warnings.delete(wc);
      wc.loadURL(w.url).catch(() => {});
    } else if (q.get('action') === 'back') { warnings.delete(wc); wc.loadURL(w.back || 'about:blank').catch(() => {}); }
  });
}

module.exports = { exempt, upgradeUrl, beforeRequest, failed, allow, afterFailure, captive, setPortal, inPortal: wc => portalTabs.has(wc), warningOf: wc => warnings.get(wc) || null,
  _forget: P => allowed.delete(P.id) };
