// Fingerprint protection and cookie-banner rejection (ARCHITECTURE.md 69). The page preload (preload-page.js) asks once
// per frame, synchronously, through `dot:privacy`; main answers only from its own facts (the frame's and its top frame's
// URL, the WebContents' profile and that profile's settings), never from anything the page sends. The noise seed is an
// HMAC of a per-run secret, the profile and the top page's site: stable within a site, different across sites, profiles
// and restarts. Epoch's own pages are file: URLs and never get either. Self-check (plain Node): node test/wave3-guard.js
'use strict';
const crypto = require('node:crypto');
const { siteOf } = require('./agent'); // pure
const settings = require('./settings-store');
const profiles = require('./profiles');

const SECRET = crypto.randomBytes(32); // memory only, new each run
const web = url => /^https?:\/\//i.test(String(url || ''));
const prefs = (P, key) => (P ? settings.of(P).get(key) : JSON.parse(JSON.stringify(settings.DEFAULTS[key])));

/** {seed, key, strict} for pages under topUrl, or null (off, switched off for the site, or not a web page). */
function fingerprintFor(P, topUrl) {
  const s = prefs(P, 'fingerprint'), site = web(topUrl) ? siteOf(topUrl) : '';
  if (!site || s.level === 'off' || s.off.includes(site)) return null;
  const scope = (P ? P.id : '') + '\n' + site;
  return { seed: crypto.createHmac('sha256', SECRET).update(scope).digest().readUInt32LE(0),
    key: crypto.createHmac('sha256', SECRET).update('readback\n' + scope).digest('hex'), strict: s.level === 'strict' };
}
/** Whether cookie banners are rejected on pages under topUrl. */
function bannersFor(P, topUrl) {
  const s = prefs(P, 'cookieBanners'), site = web(topUrl) ? siteOf(topUrl) : '';
  return !!site && s.enabled && !s.off.includes(site);
}

/**
 * The preload's `dot:privacy` answer for one frame. An about:blank or srcdoc frame takes its top page's protection (a
 * script could otherwise read clean natives through it); only http(s) frames reject banners.
 * @returns {{fp: {seed:number, key:string, strict:boolean}|null, banners: boolean}|null}
 */
function forFrame(wc, frame) {
  try {
    if (!wc || !frame || wc.isDestroyed()) return null;
    if (require('./cloudflare').forFrame(wc, frame)) return null;
    const url = String(frame.url || ''), top = String((frame.top || frame).url || '');
    if (!web(top) || !(web(url) || /^about:(blank|srcdoc)/.test(url))) return null;
    const P = profiles.ofWebContents(wc), fp = fingerprintFor(P, top), banners = web(url) && bannersFor(P, top);
    return fp || banners ? { fp, banners } : null;
  } catch { return null; }
}

// Banners rejected or hidden on each page: once per frame, at most 99, reset by a new top-level document.
const counts = new WeakMap(); // wc -> {url, n, frames:Set}
function noteBanner(wc, frame) {
  try {
    if (!wc || !frame || wc.isDestroyed()) return;
    const url = wc.getURL();
    if (!bannersFor(profiles.ofWebContents(wc), url)) return;
    let c = counts.get(wc);
    if (!c || c.url !== url) counts.set(wc, c = { url, n: 0, frames: new Set() });
    const key = frame.processId + ':' + frame.routingId;
    if (c.frames.has(key) || c.n >= 99) return;
    c.frames.add(key); c.n++;
  } catch {}
}
const bannerCount = wc => { const c = counts.get(wc); return c && !wc.isDestroyed() && c.url === wc.getURL() ? c.n : 0; };

/** The shield's view of one page. */
function siteView(P, wc, url) {
  const fp = prefs(P, 'fingerprint'), cb = prefs(P, 'cookieBanners'), site = siteOf(url);
  return { fingerprint: { available: fp.level !== 'off', on: fp.level !== 'off' && !fp.off.includes(site), level: fp.level },
    banners: { available: cb.enabled, on: cb.enabled && !cb.off.includes(site), count: bannerCount(wc) } };
}
/** The shield's per-site switch: kind 'fingerprint' | 'cookies'. */
function setSite(P, kind, url, on) {
  const key = kind === 'fingerprint' ? 'fingerprint' : kind === 'cookies' ? 'cookieBanners' : null, site = siteOf(url);
  if (!key || !site || typeof on !== 'boolean') return { ok: false, error: 'bad-input' };
  const s = settings.of(P), cur = s.get(key);
  return s.set(key, { ...cur, off: on ? cur.off.filter(x => x !== site) : [...cur.off.filter(x => x !== site), site] });
}

/** The two page-preload channels: the sync per-frame answer and the banner count. */
function register() {
  const { ipcMain } = require('electron');
  if (!ipcMain || typeof ipcMain.on !== 'function') return;
  ipcMain.on('epoch:privacy', e => { e.returnValue = forFrame(e.sender, e.senderFrame); }); // every path answers, or the frame waits
  ipcMain.on('epoch:banner', e => noteBanner(e.sender, e.senderFrame));
}

module.exports = { register, forFrame, fingerprintFor, bannersFor, noteBanner, bannerCount, siteView, setSite };
