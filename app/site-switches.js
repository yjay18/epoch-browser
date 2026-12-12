// §186: the shield's per-site switches: JavaScript, autoplay, mobile site, dark page and hidden elements. Per profile in
// settings.siteSwitches.sites[site], holding only what differs from the default. The reviewed reset (siteBroken) puts a site
// back to the defaults and turns its blocking, fingerprint protection and cookie-banner rejection off.
// How each one works: JavaScript off adds a script-src 'none' policy to the site's documents (streaming.js headers);
// autoplay off pauses media that starts without a click (the page preload, from forFrame); mobile site sends an Android
// Chrome User-Agent (headers here, navigator in the preload); dark page and hidden elements are inserted CSS.
'use strict';
const settings = require('./settings-store'), profiles = require('./profiles');
const { siteOf } = require('./agent'); // pure

const ON = Object.freeze({ js: true, autoplay: true, mobile: false, dark: false, annoyances: true });
const MAX_SITES = 500, MAX_HIDDEN = 50, MAX_SEL = 300, MAX_LABEL = 60, WORLD = 1023;
const DARK = 'html { filter: invert(1) hue-rotate(180deg) !important; background-color: #fff; } ' +
  'img, video, picture, canvas, iframe, embed, object, [style*="background-image"] { filter: invert(1) hue-rotate(180deg) !important; }';
const MOBILE_UA = `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${parseInt(process.versions.chrome, 10) || 156}.0.0.0 Mobile Safari/537.36`;
const BAD = { ok: false, error: 'bad-input' };
const web = url => /^https?:\/\//i.test(String(url || ''));
const fail = m => { throw new Error(m); };

/** A hidden-element selector is safe to put in front of `{ display: none }`: nothing outside escapes can end the rule. */
function safeSelector(sel) {
  if (typeof sel !== 'string' || !sel.trim() || sel.length > MAX_SEL) return false;
  const bare = sel.replace(/\\[\s\S]/g, '');
  return !/[{};@\\\n\r]|\/\*|\*\//.test(bare);
}
/** settings-store's validator for siteSwitches. */
function validate(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !v.sites || typeof v.sites !== 'object' || Array.isArray(v.sites)) fail('sites must be an object');
  const keys = Object.keys(v.sites);
  if (keys.length > MAX_SITES) fail(`at most ${MAX_SITES} sites`);
  const sites = {};
  for (const site of keys) {
    if (!/^[a-z0-9.-]{1,253}$/.test(site) || siteOf('http://' + site + '/') !== site) fail('not a site: ' + site.slice(0, 80));
    const e = v.sites[site], out = {};
    if (!e || typeof e !== 'object' || Array.isArray(e)) fail('bad site entry');
    for (const k of Object.keys(ON)) if (k in e) { if (typeof e[k] !== 'boolean') fail(k + ' must be true or false'); if (e[k] !== ON[k]) out[k] = e[k]; }
    if ('hidden' in e) {
      if (!Array.isArray(e.hidden) || e.hidden.length > MAX_HIDDEN) fail(`at most ${MAX_HIDDEN} hidden elements a site`);
      const hidden = e.hidden.filter(h => h && safeSelector(h.sel) && typeof h.label === 'string').map(h => ({ sel: h.sel, label: h.label.slice(0, MAX_LABEL) }));
      if (hidden.length) out.hidden = hidden;
    }
    if (Object.keys(out).length) sites[site] = out;
  }
  return { sites };
}

/** One page's switches: { site, js, autoplay, mobile, dark, hidden: [{sel, label}] }; site '' for a non-web page. */
function of(P, url) {
  const site = web(url) ? siteOf(url) : '';
  const e = site && P ? settings.of(P).get('siteSwitches').sites[site] : null;
  return { site, ...ON, ...(e || {}), hidden: e?.hidden || [] };
}
function save(P, site, next) {
  const s = settings.of(P), sites = { ...s.get('siteSwitches').sites };
  sites[site] = { ...Object.fromEntries(Object.keys(ON).map(k => [k, next[k]])), hidden: next.hidden };
  return s.set('siteSwitches', { sites }); // the validator drops defaults and an empty entry
}
/** The shield's switch: kind js | autoplay | mobile | dark. */
function set(P, url, kind, value) {
  const cur = of(P, url);
  if (!cur.site || !Object.hasOwn(ON, kind) || typeof value !== 'boolean') return BAD;
  return save(P, cur.site, { ...cur, [kind]: value });
}

// ---- hidden elements and dark pages: CSS inserted after the page's DOM is ready, removable without a reload ----
const inserted = new WeakMap(); // wc -> {url, keys: Map(sel | ':dark' -> css key)}
async function insert(wc, id, css) {
  let x = inserted.get(wc);
  if (!x || x.url !== wc.getURL()) inserted.set(wc, x = { url: wc.getURL(), keys: new Map() });
  if (x.keys.has(id)) return;
  x.keys.set(id, null);
  const key = await wc.insertCSS(css).catch(() => null);
  if (key && x.keys.has(id) && !wc.isDestroyed()) x.keys.set(id, key); else if (key && !wc.isDestroyed()) wc.removeInsertedCSS(key).catch(() => {});
}
function uninsert(wc, id) {
  const x = inserted.get(wc), key = x?.url === wc.getURL() ? x.keys.get(id) : null;
  x?.keys.delete(id);
  if (key && !wc.isDestroyed()) wc.removeInsertedCSS(key).catch(() => {});
}
const rule = sel => `${sel} { display: none !important; }`;
function apply(P, wc) {
  if (!wc || wc.isDestroyed()) return;
  inserted.delete(wc); // dom-ready: a new document, even at the same address (a reload); its CSS is gone
  const s = of(P, wc.getURL());
  if (!s.site) return;
  if (s.dark) insert(wc, ':dark', DARK);
  for (const h of s.hidden) insert(wc, h.sel, rule(h.sel)); // one rule each: a selector the page's CSS cannot parse drops only itself
}
/** main.js onWebContents: every page of the tab gets its site's CSS. -> dispose */
function watch(P, wc) {
  const ready = () => apply(P, wc);
  wc.on('dom-ready', ready);
  return () => { if (!wc.isDestroyed()) wc.removeListener('dom-ready', ready); };
}
function setDark(P, wc, url, on) {
  const r = set(P, url, 'dark', on);
  if (r.ok) { if (on) insert(wc, ':dark', DARK); else uninsert(wc, ':dark'); }
  return r;
}

/** Runs in the page's isolated world: the element under (x, y) worth hiding, as a selector and a short label. */
function pickInPage(x, y, MAX_LABEL) {
  let el = document.elementFromPoint(x, y);
  const root = document.documentElement, body = document.body, area = innerWidth * innerHeight;
  if (!el || el === root || el === body) return null;
  const box = n => { const r = n.getBoundingClientRect(); return r.width * r.height; };
  const BOXES = 'iframe,img,video,picture,svg,canvas,aside,section,article,header,footer,nav,form,figure,ins,dialog,li,[role=dialog],[role=banner],[role=complementary],[role=region],[role=alert]';
  let pick = null;
  for (let n = el, i = 0; n && n !== body && n !== root && i < 15; n = n.parentElement, i++) {
    const pos = getComputedStyle(n).position;
    if (pos === 'fixed' || pos === 'sticky') { pick = n; break; } // an overlay or a bar: the whole of it
    if (!pick && (n.matches(BOXES) || box(n) >= area * 0.02)) pick = n;
  }
  pick = pick || el;
  while (pick.parentElement && pick.parentElement !== body && pick.parentElement !== root && box(pick.parentElement) <= box(pick) * 1.15) pick = pick.parentElement; // wrappers of the same size
  if (box(pick) >= area * 0.6) return null; // not the whole page
  const unique = s => { try { const all = document.querySelectorAll(s); return all.length === 1 && all[0] === pick; } catch { return false; } };
  const parts = [];
  for (let n = pick; n && n !== root && parts.length < 8; n = n.parentElement) {
    if (n.id && !/\d{4,}/.test(n.id) && document.querySelectorAll('#' + CSS.escape(n.id)).length === 1) { parts.unshift('#' + CSS.escape(n.id)); if (unique(parts.join(' > '))) break; continue; }
    let p = n.localName;
    const cls = [...n.classList].filter(c => /^[A-Za-z_-][\w-]{0,40}$/.test(c) && !/\d{4,}/.test(c)).slice(0, 2);
    p += cls.map(c => '.' + CSS.escape(c)).join('');
    const same = n.parentElement ? [...n.parentElement.children].filter(c => c.matches(p)) : [];
    if (same.length > 1) p += `:nth-of-type(${[...n.parentElement.children].filter(c => c.localName === n.localName).indexOf(n) + 1})`;
    parts.unshift(p);
    if (unique(parts.join(' > '))) break;
  }
  const sel = parts.join(' > ');
  if (!unique(sel)) return null;
  const label = String(pick.getAttribute('aria-label') || pick.getAttribute('alt') || pick.innerText || pick.getAttribute('title') || pick.localName).replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
  return { sel, label: label || pick.localName };
}
/** Right-click Hide element: picks, stores and hides it at once. -> the stored item, or null. */
async function hide(P, wc, x, y) {
  const url = wc.getURL(), cur = of(P, url);
  if (!cur.site || cur.hidden.length >= MAX_HIDDEN) return null;
  const h = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${pickInPage})(${Number(x) || 0},${Number(y) || 0},${MAX_LABEL})` }]).catch(() => null);
  if (!h || !safeSelector(h.sel) || typeof h.label !== 'string' || wc.isDestroyed() || wc.getURL() !== url) return null;
  const item = { sel: h.sel, label: h.label.slice(0, MAX_LABEL) };
  const r = save(P, cur.site, { ...cur, hidden: [...cur.hidden.filter(x => x.sel !== item.sel), item] });
  if (!r.ok) return null;
  insert(wc, item.sel, rule(item.sel));
  return item;
}
/** The shield's Show on one hidden element. */
function unhide(P, wc, url, sel) {
  const cur = of(P, url);
  if (!cur.site || !cur.hidden.some(h => h.sel === sel)) return BAD;
  const r = save(P, cur.site, { ...cur, hidden: cur.hidden.filter(h => h.sel !== sel) });
  if (r.ok) uninsert(wc, sel);
  return r;
}
// §357: the saved reset is separate from the blocker's one-document retry. Keep
// only this site's previous choices, in memory, on the tab which made the change.
const resets = new WeakMap();
const exceptions = [['blocker', 'exceptions', 'Blocking'], ['fingerprint', 'off', 'Fingerprint protection'],
  ['cookieBanners', 'off', 'Cookie banner rejection']];
function snapshot(P, url) {
  const sw = of(P, url), s = settings.of(P);
  const off = exceptions.map(([key, field]) => s.get(key)[field].includes(sw.site));
  const revision = require('node:crypto').createHash('sha256').update(JSON.stringify([sw, off])).digest('hex');
  return { sw, off, revision };
}
function reviewReset(P, wc, url) {
  const { sw, off, revision } = snapshot(P, url), changes = [];
  if (!sw.site) return null;
  for (const [i, [, , label]] of exceptions.entries()) if (!off[i]) changes.push(label + ' off');
  if (!sw.js) changes.push('JavaScript on');
  if (!sw.autoplay) changes.push('Autoplay on');
  if (sw.mobile) changes.push('Desktop site');
  if (sw.dark) changes.push('Dark page off');
  if (!sw.annoyances) changes.push('Remove the custom annoyance rule');
  if (sw.hidden.length) changes.push('Show ' + sw.hidden.length + ' hidden ' + (sw.hidden.length === 1 ? 'element' : 'elements'));
  const last = resets.get(wc);
  return { site:sw.site, revision, changes, undo:last?.profile === P && last.after === revision };
}
function applyChoices(P, sw, off) {
  const s = settings.of(P), site = sw.site, prefs = { siteSwitches:s.get('siteSwitches') };
  if (!sw.hidden.length && Object.keys(ON).every(k => ON[k] === sw[k])) delete prefs.siteSwitches.sites[site];
  else prefs.siteSwitches.sites[site] = { ...Object.fromEntries(Object.keys(ON).map(k => [k, sw[k]])), hidden:sw.hidden };
  for (const [i, [key, field]] of exceptions.entries()) {
    const cfg = prefs[key] = s.get(key);
    if (off[i] && !cfg[field].includes(site)) cfg[field].push(site);
    if (!off[i]) cfg[field] = cfg[field].filter(v => v !== site);
  }
  return s.setSitePreferences(prefs);
}
function siteBroken(P, url, wc, revision, undo = false) {
  const before = snapshot(P, url), site = before.sw.site;
  if (!site) return BAD;
  const last = resets.get(wc);
  if ((wc && revision !== before.revision) || (undo && (last?.profile !== P || last.after !== before.revision)))
    return { ok:false, error:'refused', message:'Site settings changed. Open site settings again.' };
  if (undo) {
    const r = applyChoices(P, last.before.sw, last.before.off);
    if (r.ok) resets.delete(wc);
    return r;
  }
  const r = applyChoices(P, { site, ...ON, hidden:[] }, [true, true, true]);
  if (r.ok && wc) {
    const after = snapshot(P, url).revision;
    if (after !== before.revision) resets.set(wc, { profile:P, before, after });
  }
  return r;
}

// ---- requests and frames ----
/** The page preload's per-frame answer (cloudflare.js dot:page-policy): {autoplay: false, mobile: true} parts, or null. */
function forFrame(wc, frame) {
  if (!wc || !frame || wc.isDestroyed()) return null;
  const top = String((frame.top || frame).url || '');
  const s = of(profiles.ofWebContents(wc), top), out = {};
  if (!s.autoplay) out.autoplay = false;
  if (s.mobile) out.mobile = MOBILE_UA;
  return Object.keys(out).length ? out : null;
}
const topUrl = d => d.resourceType === 'mainFrame' ? d.url : (() => { try { return d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : ''; } catch { return ''; } })();
/** streaming.js onHeadersReceived: JavaScript off adds a policy forbidding every script to the site's documents. */
function responseHeaders(P, d) {
  if (d.resourceType !== 'mainFrame' && d.resourceType !== 'subFrame') return null;
  if (of(P, topUrl(d)).js) return null;
  const out = {}, csp = [];
  for (const [k, v] of Object.entries(d.responseHeaders || {})) if (k.toLowerCase() === 'content-security-policy') csp.push(...[].concat(v)); else out[k] = v;
  out['Content-Security-Policy'] = [...csp, "script-src 'none'"];
  return out;
}
/** streaming.js onBeforeSendHeaders: mobile site sends Android Chrome's User-Agent and mobile hint. */
function requestHeaders(P, d, headers) {
  if (!of(P, topUrl(d)).mobile) return headers;
  const out = {};
  for (const [k, v] of Object.entries(headers)) if (!/^(user-agent|sec-ch-ua-mobile|sec-ch-ua-platform)$/i.test(k)) out[k] = v;
  out['User-Agent'] = MOBILE_UA;
  if (Object.keys(headers).some(k => /^sec-ch-ua$/i.test(k))) { out['sec-ch-ua-mobile'] = '?1'; out['sec-ch-ua-platform'] = '"Android"'; }
  return out;
}

/** The page menu's item: Hide element. */
function menuItems(tabId, p, P, m) {
  const wc = m?.wcOf(tabId);
  if (!wc || !web(wc.getURL()) || p.isEditable || p.selectionText?.trim()) return [];
  return [{ label: 'Hide element', click: () => { if (!wc.isDestroyed()) hide(P, wc, p.x, p.y).catch(() => {}); } }];
}

module.exports = { ON, of, set, setDark, hide, unhide, reviewReset, siteBroken, validate, safeSelector, watch, apply, forFrame, responseHeaders, requestHeaders, menuItems, pickInPage, MOBILE_UA, DARK, WORLD };

if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(safeSelector('#ad') && safeSelector('div.x > li:nth-of-type(2)') && safeSelector('#a\\{b') && safeSelector('#a\\;b'));
  for (const bad of ['a{}', 'a}body{display:none', 'a;b', '@import x', 'a /* x', 'a\\', 'a\nb', '', 'x'.repeat(MAX_SEL + 1)]) assert.ok(!safeSelector(bad), bad);
  assert.deepEqual(validate({ sites: { 'news.test': { js: false, autoplay: true, dark: true, hidden: [{ sel: '#ad', label: 'Ad' }, { sel: 'a{', label: 'x' }] }, 'clean.test': { js: true } } }),
    { sites: { 'news.test': { js: false, dark: true, hidden: [{ sel: '#ad', label: 'Ad' }] } } }, 'defaults and unsafe selectors are dropped; an empty site goes');
  assert.throws(() => validate({ sites: { 'www.news.test': {} } }), /not a site/);
  assert.throws(() => validate({ sites: { 'news.test': { js: 'no' } } }));
  // headers, against a stub profile store
  const real = settings.of; let stored = { sites: { 'news.test': { js: false, mobile: true } } };
  settings.of = () => ({ get: () => stored, set: (_k, v) => { stored = validate(v); return { ok: true }; } });
  try {
    const P = { id: 'p' };
    const h = responseHeaders(P, { resourceType: 'mainFrame', url: 'https://www.news.test/a', responseHeaders: { 'content-security-policy': ["default-src 'self'"] } });
    assert.deepEqual(h['Content-Security-Policy'], ["default-src 'self'", "script-src 'none'"]);
    assert.equal(responseHeaders(P, { resourceType: 'script', url: 'https://www.news.test/a.js' }), null, 'documents only');
    assert.equal(responseHeaders(P, { resourceType: 'mainFrame', url: 'https://other.test/' }), null);
    const rq = requestHeaders(P, { resourceType: 'mainFrame', url: 'https://news.test/' }, { 'user-agent': 'desk', 'sec-ch-ua': 'x', 'Sec-CH-UA-Mobile': '?0', Accept: '*/*' });
    assert.deepEqual(rq, { 'sec-ch-ua': 'x', Accept: '*/*', 'User-Agent': MOBILE_UA, 'sec-ch-ua-mobile': '?1', 'sec-ch-ua-platform': '"Android"' });
    assert.ok(set(P, 'https://news.test/x', 'js', true).ok && of(P, 'https://news.test/').js === true && of(P, 'https://news.test/').mobile === true);
    assert.deepEqual(set(P, 'https://news.test/', 'nope', true), BAD);
    assert.deepEqual(set(P, 'file:///x', 'js', false), BAD);
  } finally { settings.of = real; }
  new Function('return ' + pickInPage.toString());
  console.log('site-switches self-check ok');
}
