// Chrome extensions, per profile: installed from the Chrome Web Store (crx.js) or loaded unpacked, loaded into each of the
// profile's shared session, with electron-chrome-extensions (MIT) for chrome.action, tabs and windows over Epoch's tabs.
// Area: extensions-plugins. Contract: ARCHITECTURE.md 31. Electron and the library are required inside functions, so
// `node extensions.js` runs the self-check under plain Node.
// Never in incognito (Electron cannot load an extension into an in-memory session), never in a ghost tab (a ghost on a
// space with extensions gets a cookie-seeded twin session instead), never in Epoch's pages (default session, file:// URLs
// and dot-plugin:// are outside every extension's reach: no file access, no custom schemes). The library checks no
// permissions of its own, so Epoch gates cookies, tab data, webNavigation and tabs.update here (31.3).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const crx = require('./crx');
const { readJson, writePrivate } = require('./store');
const profiles = require('./profiles');

const FILE = 'extensions.json', DIR = 'Extensions';
const MAX_ITEMS = 100;
const DAY = 24 * 3600 * 1000, FIRST_CHECK_MS = 60 * 1000;
const BAD = { ok: false, error: 'bad-input' };
const GONE = { ok: false, error: 'not-found', message: 'that extension is gone' };
const tabsMod = () => require('./tabs');

let ctx = null;
let popup = null, lastMenu = null, lastPopup = null; // tests: menus are recorded, action pop-ups never shown
let picker = null;  // tests: the folder Load unpacked gets, instead of the macOS dialog
let store = null;   // tests: {crx(id), update(id, version)} on 127.0.0.1 instead of Google's update service
const sessions = new Map(); // Session -> { P, space, ext: ElectronChromeExtensions|null, loaded: Set<id> }
const tracked = new Map();  // webContents id -> { wc, win, P }: every tab Epoch showed in a space session
const quiet = new Set();    // webContents ids Epoch itself is taking out of the extension system (no tab closes)
const icons = new Map();    // cache key -> data URL
const installing = new Set();
const errors = new Map();   // '<profile>/<id>' -> why it did not load (memory only)
const twins = new WeakSet(); // ghost twin sessions: never loaded with extensions
const grantCache = new WeakMap();
let nativeRefusals = 0;     // tests: native messaging calls Epoch refused

// ---- the per-profile list: Profiles/<id>/extensions.json ----
/** One item: {id, kind: 'store'|'unpacked', path?: string (unpacked), enabled, pinned, name, version}. Bad entries drop. */
function clean(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || !crx.ID_RE.test(x.id) || out.some(y => y.id === x.id) || out.length >= MAX_ITEMS) continue;
    if (x.kind !== 'store' && !(x.kind === 'unpacked' && typeof x.path === 'string' && path.isAbsolute(x.path))) continue;
    out.push({ id: x.id, kind: x.kind, ...(x.kind === 'unpacked' ? { path: x.path } : {}), enabled: x.enabled !== false, pinned: x.pinned === true,
      name: typeof x.name === 'string' ? x.name.slice(0, 80) : x.id, version: typeof x.version === 'string' ? x.version.slice(0, 40) : '',
      ...(typeof x.declined === 'string' ? { declined: x.declined.slice(0, 40) } : {}) });
  }
  return out;
}
function create(c) {
  const P = c.profile, dir = c.dir || P.dir, file = path.join(dir, FILE), data = readJson(file, 256 * 1024);
  const items = clean(data && data.v === 1 ? data.items : []);
  // icons are drawn for the page (listOf) and never saved: a big data URL would push the file past readJson's cap
  return { P, dir, items, find: id => items.find(x => x.id === id) || null,
    save(next = items) { return writePrivate(file, JSON.stringify({ v: 1, items: next.map(({ icon, ...x }) => x) })); } };
}
const of = profiles.scoped(create, { incognito: 'base' });

/** The folder an item loads from: an unpacked folder as the owner picked it; a store package's <version>_0, the version in the list. */
function folderOf(reg, it) {
  if (it.kind === 'unpacked') return it.path;
  const root = path.join(reg.dir, DIR, it.id), kept = it.version + '_0';
  let all = [];
  try { all = fs.readdirSync(root).filter(d => /^\d+(\.\d+){0,3}_0$/.test(d)); } catch {}
  // §457: an update can lie beside it, still waiting for the owner's Update; the newest folder only when the list's own is gone
  const best = all.includes(kept) ? kept : all.reduce((a, d) => (a && !crx.newer(d.slice(0, -2), a.slice(0, -2)) ? a : d), null);
  return best ? path.join(root, best) : null;
}
/** JSON as Chromium reads a manifest: a UTF-8 BOM and line or block comments are fine, trailing commas are not (checked on 45). */
function parseManifest(text) {
  let out = '', i = 0, str = false;
  text = String(text).replace(/^\uFEFF/, '');
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (str) { out += c; if (c === '\\') { out += n ?? ''; i += 2; continue; } if (c === '"') str = false; i++; continue; }
    if (c === '"') { str = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = text.indexOf('*/', i + 2); if (e < 0) throw new SyntaxError('unclosed comment'); i = e + 2; out += ' '; continue; }
    out += c; i++;
  }
  return JSON.parse(out);
}
/** manifest.json of a folder, or null. Localised names (__MSG_x__) come from _locales/<default>/messages.json. */
function manifestOf(dir) {
  try {
    const m = parseManifest(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    if (!m || typeof m !== 'object') return null;
    const msg = s => {
      const k = typeof s === 'string' && /^__MSG_(\w+)__$/.exec(s);
      if (!k || typeof m.default_locale !== 'string' || !/^[\w-]{1,20}$/.test(m.default_locale)) return s;
      try { const t = parseManifest(fs.readFileSync(path.join(dir, '_locales', m.default_locale, 'messages.json'), 'utf8')); const e = Object.entries(t).find(([n]) => n.toLowerCase() === k[1].toLowerCase()); return e ? e[1].message : s; } catch { return s; }
    };
    return { ...m, name: String(msg(m.name) || '').slice(0, 80), description: String(msg(m.description) || '').slice(0, 300) };
  } catch { return null; }
}
const optionsOf = m => (m && (m.options_ui && typeof m.options_ui.page === 'string' ? m.options_ui.page : typeof m.options_page === 'string' ? m.options_page : null)) || null;
const actionOf = m => !!(m && (m.action || m.browser_action));
/** §176: does manifest b ask for any API permission or site the owner did not approve in a? (a missing a counts as more) */
function grew(a, b) {
  // §211: <all_urls> and *://*/* cover every site; http://*/* covers only http sites, https://*/* only https ones
  const covers = (h, x) => h === '<all_urls>' || /^\*:\/\/\*\//.test(h) || (/^(https?):\/\/\*\//.test(h) && x.startsWith(h.slice(0, h.indexOf('://') + 3)) && !x.startsWith('<')), str = x => typeof x === 'string';
  // site access (permissions and host_permissions) and content-script reach are compared apart: one never covers the other
  const asks = m => [...(m?.permissions || []).filter(str).map(x => (isPattern(x) ? 'site ' : 'api ') + x), ...(m?.host_permissions || []).filter(str).map(x => 'site ' + x),
    ...(m?.content_scripts || []).flatMap(c => c?.matches || []).filter(str).map(x => 'script ' + x)];
  if (!a) return true;
  const had = new Set(asks(a)), every = (kind, x) => [...had].some(y => y.startsWith(kind + ' ') && covers(y.slice(kind.length + 1), x.slice(kind.length + 1)));
  return asks(b).some(x => !had.has(x) && !(x.startsWith('site ') && every('site', x)) && !(x.startsWith('script ') && every('script', x)));
}
/** A short, plain line about what the extension can reach (the install card). */
function reachOf(m) {
  const perms = (m.permissions || []).filter(p => typeof p === 'string');
  const pats = [...(m.host_permissions || []), ...(m.manifest_version === 2 ? perms.filter(isPattern) : []),
    ...(m.content_scripts || []).flatMap(c => c.matches || [])].filter(isPattern);
  const all = pats.some(p => p === '<all_urls>' || /^(\*|https?):\/\/\*\//.test(p));
  const hosts = new Set(pats.map(p => (/^[^:]+:\/\/([^/]+)/.exec(p) || [])[1]).filter(Boolean));
  const where = all ? 'everything on every site' : `${[...hosts].slice(0, 3).join(', ')}${hosts.size > 3 ? ` and ${hosts.size - 3} more` : ''}`;
  const cookies = perms.includes('cookies') ? (all ? ', including your sign-in cookies' : ', including their sign-in cookies') : '';
  return all || hosts.size ? `it can read and change ${where}${cookies}` : 'it needs no access to sites';
}

// ---- what an extension may see (Chrome's rules; the library checks none, 31.3) ----
const isPattern = p => typeof p === 'string' && (p === '<all_urls>' || /^[a-z*]+:\/\//i.test(p));
/** {api: Set of API permissions, hosts: explicit host patterns} of a loaded extension (content-script matches are not host access). */
function grants(e) {
  let g = grantCache.get(e);
  if (g) return g;
  const m = (e && e.manifest) || {}, perms = (m.permissions || []).filter(x => typeof x === 'string');
  g = { api: new Set(perms.filter(x => !isPattern(x))), hosts: [...(m.manifest_version === 2 ? perms.filter(isPattern) : []), ...(m.host_permissions || []).filter(isPattern)] };
  grantCache.set(e, g);
  return g;
}
/** A Chrome match pattern against a URL. file:// never matches: Epoch never gives file access. */
function matchPattern(p, url) {
  let u; try { u = new URL(url); } catch { return false; }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return false;
  if (p === '<all_urls>') return true;
  const x = /^(\*|https?|wss?):\/\/(\*|\*\.[^/*:]+|[^/*:]+)(?::(\d+|\*))?(\/.*)$/.exec(p);
  if (!x) return false;
  const [, sch, host, port, pth] = x, h = u.hostname;
  if (sch === '*' ? !['http:', 'https:'].includes(u.protocol) : u.protocol !== sch + ':') return false;
  if (host !== '*' && !(host.startsWith('*.') ? h === host.slice(2) || h.endsWith(host.slice(1)) : h === host)) return false;
  if (port && port !== '*' && (u.port || (u.protocol === 'https:' ? '443' : '80')) !== port) return false;
  return new RegExp('^' + pth.split('*').map(t => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(u.pathname + u.search);
}
const hostOk = (e, url) => grants(e).hosts.some(p => matchPattern(p, url));
/** A tab's address and title: with the tabs permission or host access to that page (tabs.query, events, onUpdated). */
const canSee = (e, url) => grants(e).api.has('tabs') || (typeof url === 'string' && hostOk(e, url));
const cookieUrls = c => (c && c.secure ? ['https'] : ['http', 'https']).map(sch => `${sch}://${String(c && c.domain || '').replace(/^\./, '')}${(c && c.path) || '/'}`); // §211: a Secure cookie is an https one
const cookieOk = (e, c) => grants(e).api.has('cookies') && cookieUrls(c).some(u => hostOk(e, u));
const TAB_DATA = ['url', 'pendingUrl', 'title', 'favIconUrl'];
function scrubTab(e, t) { if (!t || typeof t !== 'object' || canSee(e, t.url)) return t; const c = { ...t }; for (const k of TAB_DATA) delete c[k]; return c; }
/** Tab details anywhere in a result or an event: alone, in a list, or in a window's tabs. */
function scrub(e, v) {
  if (Array.isArray(v)) return v.map(x => scrub(e, x));
  if (v && typeof v === 'object') { if (Array.isArray(v.tabs)) return { ...v, tabs: v.tabs.map(t => scrubTab(e, t)) }; if ('windowId' in v && 'index' in v) return scrubTab(e, v); }
  return v;
}
/** An event's arguments for one extension, or null when it must not hear it. */
function gateEvent(e, name, args) {
  const g = grants(e);
  if (name === 'cookies.onChanged') return cookieOk(e, args[0] && args[0].cookie) ? args : null;
  if (name.startsWith('webNavigation.')) return g.api.has('webNavigation') ? args : null;
  if (name === 'tabs.onUpdated') {
    const [id, info, tab] = args;
    if (canSee(e, tab && tab.url)) return args;
    const rest = { ...info }; for (const k of TAB_DATA) delete rest[k];
    return Object.keys(rest).length ? [id, rest, scrubTab(e, tab)] : null;
  }
  if (name === 'browserAction.onClicked' || name === 'contextMenus.onClicked') return g.api.has('activeTab') ? args : args.map(a => scrub(e, a)); // a click grants activeTab
  if (/^(tabs|windows)\./.test(name)) return args.map(a => scrub(e, a));
  return args;
}
/** A 32 px data URL of the extension's own icon (settings, the menu), or ''. */
function fileIcon(dir, m) {
  try {
    const set = m && (m.icons || (m.action || m.browser_action || {}).default_icon);
    const pick = typeof set === 'string' ? set : set && typeof set === 'object' ? Object.entries(set).sort((a, b) => Math.abs(a[0] - 32) - Math.abs(b[0] - 32))[0]?.[1] : null;
    if (typeof pick !== 'string') return '';
    const f = path.resolve(dir, pick.replace(/^\//, ''));
    if (!f.startsWith(path.resolve(dir) + path.sep)) return '';
    const img = require('electron').nativeImage.createFromPath(f);
    return img.isEmpty() ? '' : img.resize({ width: 32, height: 32 }).toDataURL();
  } catch { return ''; }
}

// ---- sessions ----
const isTestCtx = () => !!(ctx && ctx.isTest);
/** The library's instance for a space session, made the first time an extension loads there. */
function libOf(ses) {
  const s = sessions.get(ses);
  if (!s) return null;
  if (s.ext) return s.ext;
  const { ElectronChromeExtensions } = require('electron-chrome-extensions');
  const ext = s.ext = new ElectronChromeExtensions({
    session: ses,
    createTab: d => openTab(s, d),
    selectTab: wc => { if (adding) return; const m = tabsMod().managerOf(wc), id = m && m.idOf(wc); if (id != null && m.activeId() !== id) m.activate(id); },
    removeTab: wc => { if (quiet.has(wc.id) || wc.isDestroyed()) return; const m = tabsMod().managerOf(wc), id = m && m.idOf(wc); if (id != null) m.close(id); },
    createWindow: async d => (await openTab(s, { url: [].concat(d && d.url || [])[0], active: true }))[1], // a tab in the current window
    removeWindow: () => {}, // an extension never closes an Epoch window
    assignTabDetails: (d, wc) => tabDetails(d, wc),
    requestPermissions: async () => false // optional permissions asked at run time are declined (31.6)
  });
  guard(ext, ses);
  ext.on('browser-action-popup-created', p => {
    lastPopup = p;
    if (isTestCtx()) p.show = function () { this.hidden = false; }; // a test never shows a window
    // a frameless window under the bar: it stays on its extension's own pages; links open as Epoch tabs
    const wc = p.browserWindow && p.browserWindow.webContents, own = `chrome-extension://${p.extensionId}/`;
    if (!wc) return;
    wc.setWindowOpenHandler(({ url }) => { openTab(s, { url, active: true }).catch(() => {}); return { action: 'deny' }; });
    const stay = (e, url) => { if (!String(e.url || url).startsWith(own)) e.preventDefault(); };
    wc.on('will-navigate', stay); wc.on('will-redirect', stay);
  });
  // the library tells its observers (the bar) when a badge, title, icon or pop-up changes
  ext.api.browserAction.observers.add({ isDestroyed: () => false, send: () => barSoon(s.P) });
  for (const t of tracked.values()) if (!t.wc.isDestroyed() && t.wc.session === ses) addTab(ext, t.wc, t.win);
  return ext;
}

/** Epoch's own checks over the library's handlers and events (it checks no permissions itself). */
function guard(ext, ses) {
  const r = ext.ctx.router, T = tabsMod(), send = r.sendEvent.bind(r);
  r.sendEvent = (target, name, ...args) => { // every event, per listening extension, through gateEvent
    const ids = target ? [target] : [...new Set((r.listeners.get(name) || []).map(l => l.extensionId))];
    for (const id of ids) { const e = ses.extensions.getExtension(id), a = e && gateEvent(e, name, args); if (a) send(id, name, ...a); }
  };
  const wrap = (n, fn) => { const h = r.getHandler(n); r.handle(n, (ev, ...a) => fn(ev, h, ...a), { extensionContext: h.extensionContext, allowRemote: h.allowRemote, permission: h.permission }); };
  // native messaging would start programs registered for Chrome on this Mac: refused for every extension
  for (const n of ['runtime.connectNative', 'runtime.sendNativeMessage']) r.handle(n, () => { nativeRefusals++; throw new Error('native messaging is not available in Epoch'); });
  for (const n of ['tabs.get', 'tabs.getCurrent', 'tabs.getAllInWindow', 'tabs.create', 'tabs.reload', 'tabs.goForward', 'tabs.goBack',
    'windows.get', 'windows.getCurrent', 'windows.getLastFocused', 'windows.getAll', 'windows.create', 'windows.update'])
    wrap(n, async (ev, h, ...a) => scrub(ev.extension, await h.callback(ev, ...a)));
  wrap('tabs.query', async (ev, h, info = {}, ...a) => { // a query by address or title only finds pages it may see
    let list = await h.callback(ev, info, ...a);
    if (info && (info.url || info.title) && !grants(ev.extension).api.has('tabs')) list = list.filter(t => hostOk(ev.extension, t.url));
    return scrub(ev.extension, list);
  });
  wrap('tabs.insertCSS', (ev, h, tabId, d) => { const t = ext.ctx.store.getTabById(tabId); if (!t || !hostOk(ev.extension, t.getURL())) throw new Error('no host permission for that tab'); return h.callback(ev, tabId, d); });
  // tabs.update loads through Epoch's tab model: Epoch's address rules, and an agent run's gate (a main-process load skips will-navigate)
  r.handle('tabs.update', async (ev, a1, a2) => {
    const e = ev.extension, props = (a1 && typeof a1 === 'object' ? a1 : a2) || {}, st = ext.ctx.store;
    const wc = typeof a1 === 'number' ? st.getTabById(a1) : st.getActiveTabOfCurrentWindow();
    if (!wc) return undefined;
    const m = T.managerOf(wc), id = m && m.idOf(wc);
    if (id == null) throw new Error('not an Epoch tab');
    if (props.url !== undefined) {
      let u; try { u = new URL(String(props.url), e.url).href; } catch { throw new Error('Invalid URL'); }
      if (!(/^https?:/i.test(u) && T.isAllowedUrl(u)) && !u.startsWith(`chrome-extension://${e.id}/`)) throw new Error('Epoch opens only web pages and this extension\'s own pages');
      if (!m.navigate(id, u, { gated: true })) throw new Error('this tab cannot go there now');
    }
    if (typeof props.muted === 'boolean') m.setMuted(id, props.muted);
    if (typeof props.pinned === 'boolean') m.pin(id, props.pinned);
    if (props.active === true) m.activate(id);
    return scrub(e, ext.api.tabs.createTabDetails(wc));
  });
  // cookies: the "cookies" permission and host access to the cookie's site, as in Chrome
  const need = (ev, url) => {
    if (!grants(ev.extension).api.has('cookies')) throw new Error('chrome.cookies needs the "cookies" permission');
    if (!hostOk(ev.extension, String(url || ''))) throw new Error('no host permission for that address');
  };
  for (const n of ['cookies.get', 'cookies.remove']) wrap(n, (ev, h, d = {}) => { need(ev, d && d.url); return h.callback(ev, d); });
  wrap('cookies.set', (ev, h, d = {}) => {
    need(ev, d && d.url);
    if (d.secure) {
      const u = new URL(String(d.url));
      if (u.protocol === 'http:') { u.protocol = 'https:'; if (!hostOk(ev.extension, u.href)) throw new Error('no host permission for that address'); }
    }
    if (d.domain && !cookieUrls({ domain: d.domain, path: '/', secure: !!d.secure }).some(u => hostOk(ev.extension, u))) throw new Error('no host permission for that domain');
    return h.callback(ev, d);
  });
  wrap('cookies.getAll', async (ev, h, d = {}) => {
    if (!grants(ev.extension).api.has('cookies')) throw new Error('chrome.cookies needs the "cookies" permission');
    if (d && d.url !== undefined) need(ev, d.url);
    return (await h.callback(ev, d)).filter(c => cookieOk(ev.extension, c));
  });
  for (const n of ['webNavigation.getFrame', 'webNavigation.getAllFrames']) wrap(n, (ev, h, ...a) => {
    if (!grants(ev.extension).api.has('webNavigation')) throw new Error('chrome.webNavigation needs the "webNavigation" permission');
    return h.callback(ev, ...a);
  });
}

/** chrome.tabs.create / windows.create: a tab in the current space, in the given window or P's current one. */
async function openTab(s, d = {}) {
  const T = tabsMod(), url = typeof d.url === 'string' ? d.url : undefined;
  const ses = [...sessions].find(([, x]) => x === s)?.[0];
  if (url && !(/^https?:/i.test(url) && T.isAllowedUrl(url)) && !extPage(url, ses)) throw new Error('Epoch opens only web pages and an extension\'s own pages');
  let m = null;
  if (Number.isInteger(d.windowId)) for (const t of tracked.values()) if (t.P.id === s.P.id && t.win && !t.win.isDestroyed() && t.win.id === d.windowId) { m = T.managerOf(t.wc); if (m) break; }
  m = m || T.of(s.P);
  if (!m) throw new Error('no window');
  const id = m.create({ url, space: m.currentSpace(), activate: d.active !== false });
  const wc = m.wcOf(id), t = wc && tracked.get(wc.id);
  if (!wc || !t) throw new Error('the tab did not open');
  return [wc, t.win];
}
const extPage = (url, ses) => { const x = /^chrome-extension:\/\/([a-p]{32})\//.exec(String(url)); return !!x && !!ses && !!ses.extensions.getExtension(x[1]); };

/** chrome.tabs details from Epoch's tab: its place in the strip, pin, mute; the start page reads as a new tab page. */
function tabDetails(d, wc) {
  const T = tabsMod(), m = T.managerOf(wc), id = m && m.idOf(wc);
  if (id == null) return;
  const sp = m.spaceOf(id), list = (m.listAll().spaces[sp] || { tabs: [] }).tabs, i = list.findIndex(t => t.id === id), st = list[i];
  if (!st) return;
  d.index = i; d.pinned = !!st.pinned; d.mutedInfo = { muted: !!st.muted };
  if (st.isHome) { d.url = 'chrome://newtab/'; d.title = 'New Tab'; d.favIconUrl = undefined; }
}

/** Loads one item into one session (the library's instance first, so the action's state is there from the start). */
async function loadInto(ses, P, it, reg, dir = folderOf(reg, it)) {
  const s = sessions.get(ses);
  if (!s || !dir) return false;
  if (s.loaded.has(it.id)) return true;
  if (s.holds) { s.waiting.add(it.id); return true; } // a shared ghost works in this session: it loads when the ghost ends
  libOf(ses);
  try {
    const e = await ses.extensions.loadExtension(dir, { allowFileAccess: false });
    if (e.id !== it.id) { ses.extensions.removeExtension(e.id); throw new Error('the folder\'s id changed'); }
    // §176: turned off or removed while it loaded: it does not stay running
    if (!it.enabled || reg.find(it.id) !== it || sessions.get(ses) !== s) { try { ses.extensions.removeExtension(e.id); } catch {} return false; }
    s.loaded.add(it.id); errors.delete(P.id + '/' + it.id);
    if (e.manifest && e.manifest.background && e.manifest.background.service_worker) ses.serviceWorkers.startWorkerForScope(`chrome-extension://${e.id}/`).catch(() => {});
    return true;
  } catch (e) { errors.set(P.id + '/' + it.id, String(e && e.message || e).slice(0, 200)); return false; }
}
function unloadFrom(ses, id) {
  const s = sessions.get(ses);
  if (s) s.waiting.delete(id);
  if (!s || !s.loaded.has(id)) return;
  s.loaded.delete(id);
  try { ses.extensions.removeExtension(id); } catch {}
}
const sessionsOf = P => [...sessions].filter(([, s]) => s.P.id === P.id).map(([ses]) => ses);
async function loadEverywhere(P, it) { const reg = of(P); await Promise.all(sessionsOf(P).map(ses => loadInto(ses, P, it, reg))); barSoon(P); listSoon(P); }

/** spaces.onSession: every space session of a saved profile gets that profile's enabled extensions. Never incognito, a twin or a temporary tab. */
function onSession(ses, space, P) {
  if (!P || P.incognito || twins.has(ses) || sessions.has(ses) || require('./temp-tabs').isTemporary(ses)) return; // §189: not in temporary tabs
  if (require('./launch-guard').safe()) return; // §207: safe mode loads no extensions this run
  sessions.set(ses, { P, space, ext: null, loaded: new Set(), holds: 0, waiting: new Set() });
  let reg; try { reg = of(P); } catch { return; }
  for (const it of reg.items) if (it.enabled) loadInto(ses, P, it, reg);
}
/** Whether a ghost on ses needs a twin: from the saved list (extensions still loading at launch count), or anything loaded. */
function inSession(ses) {
  const s = sessions.get(ses);
  if (!s) return false;
  if (s.loaded.size) return true;
  try { return of(s.P).items.some(x => x.enabled); } catch { return false; }
}
/** A shared ghost works in ses (ghost.js): nothing loads there until every such ghost ends. @returns {() => void} release */
function holdSession(ses) {
  const s = sessions.get(ses);
  if (!s) return () => {};
  s.holds++;
  let done = false;
  return () => {
    if (done) return; done = true;
    if (--s.holds > 0 || !s.waiting.size) return;
    let reg; try { reg = of(s.P); } catch { return; }
    const ids = [...s.waiting]; s.waiting.clear();
    Promise.all(ids.map(id => reg.find(id)).filter(it => it && it.enabled).map(it => loadInto(ses, s.P, it, reg))).then(() => barSoon(s.P));
  };
}

/** Every cookie of a session with its partition key (Electron's own list has none): through a blank helper page's DevTools. */
async function cdpCookies(ses) {
  const { WebContentsView } = require('electron');
  const v = new WebContentsView({ webPreferences: { session: ses, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
  const wc = v.webContents;
  try {
    await wc.loadURL('about:blank').catch(() => {});
    wc.debugger.attach('1.3');
    return (await wc.debugger.sendCommand('Network.getAllCookies')).cookies || [];
  } finally { try { wc.debugger.detach(); } catch {} wc.close(); }
}
const SAME_SITE = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' };
const keyOf = c => `${c.name}|${c.domain}|${c.path}`;
const urlOf = c => `http${c.secure ? 's' : ''}://${String(c.domain || '').replace(/^\./, '')}${c.path || '/'}`;
/** A DevTools cookie into a session (host-only when its domain has no leading dot). */
const setCdp = (ses, c) => ses.cookies.set({ url: urlOf(c), name: c.name, value: c.value, ...(String(c.domain).startsWith('.') ? { domain: c.domain } : {}), path: c.path,
  secure: !!c.secure, httpOnly: !!c.httpOnly, ...(c.session || !(c.expires > 0) ? {} : { expirationDate: c.expires }), ...(SAME_SITE[c.sameSite] ? { sameSite: SAME_SITE[c.sameSite] } : {}) });
/** Deletes exactly that cookie (name, domain and path), as an expired overwrite does. */
const expire = (ses, c) => ses.cookies.set({ url: urlOf(c), name: c.name, value: '', ...(String(c.domain).startsWith('.') ? { domain: c.domain } : {}), path: c.path || '/', secure: !!c.secure, expirationDate: 1 });

/**
 * A ghost tab's session for a space whose session has extensions: an in-memory twin (no extension can load there) with
 * the space's own hooks (blocker, downloads, permissions), seeded with the space's unpartitioned cookies. Cookies the
 * ghost's pages then set or delete go back to the space, exactly; partitioned ones never do. Site storage does not (31.3).
 * @returns {{ses, ready: Promise<void>, flush: () => Promise<void>, dispose: () => Promise<void>}}
 */
function ghostTwin(spaceSes, P, space) {
  const { session } = require('electron'), ses = session.fromPartition('ghost-x-' + crypto.randomUUID());
  twins.add(ses);
  require('./spaces').prepare(ses, space, P);
  const pending = new Map(); // key -> the cookie as Electron reported its last change
  let timer = null, chain = Promise.resolve(), live = true;
  const flush = () => (chain = chain.then(async () => {
    clearTimeout(timer); timer = null;
    if (!pending.size) return;
    const changed = new Map(pending); pending.clear();
    const now = new Map((await cdpCookies(ses).catch(() => [])).map(c => [keyOf(c), c]));
    for (const [k, c] of changed) {
      const cur = now.get(k);
      if (cur) { if (!cur.partitionKey) await setCdp(spaceSes, cur).catch(() => {}); } // a partitioned cookie stays in its partition
      else await expire(spaceSes, c).catch(() => {});
    }
  }));
  // the half of an overwrite that removes, natural expiry and eviction are not the page deleting a cookie
  const onChange = (_e, c, cause, removed) => {
    if (!live || (removed && cause !== 'explicit' && cause !== 'expired-overwrite')) return;
    pending.set(keyOf(c), c);
    if (!timer) timer = setTimeout(flush, 50);
  };
  const ready = (async () => {
    try { for (const c of await cdpCookies(spaceSes)) if (!c.partitionKey) await setCdp(ses, c).catch(() => {}); } catch {}
    ses.cookies.on('changed', onChange); // only after the seed: the copies themselves never echo back
  })();
  return { ses, ready, flush, dispose: async () => {
    await ready; await flush(); live = false;
    ses.cookies.removeListener('changed', onChange);
    ses.clearStorageData().catch(() => {});
  } };
}

// ---- tabs (main's onWebContents and onActive hooks) ----
/** Taken out of the extension system without closing the tab (Epoch's own move, or a page going back to being a ghost). */
function untrack(wc) {
  const s = sessions.get(wc.session);
  if (!s || !s.ext) return;
  quiet.add(wc.id);
  try { s.ext.removeTab(wc); } catch {} finally { quiet.delete(wc.id); }
}
// The library marks each page it learns about as the active tab and asks Epoch to select it: a background tab, a woken
// sleeping tab or an extension's first load would steal the front. It hears Epoch's real active tab back instead.
let adding = false;
function addTab(ext, wc, win) {
  adding = true;
  try {
    ext.addTab(wc, win);
    const m = tabsMod().managerOf(wc), a = m && m.wcOf(m.activeId());
    if (a && a !== wc && tracked.has(a.id) && a.session === wc.session) { try { ext.selectTab(a); } catch {} }
  } finally { adding = false; }
}
/**
 * Every tab's WebContents (create, a renderer swap, a moved or adopted view): known to the extensions of its session.
 * @returns {() => void} the disposer tabs.detach calls (through main) when a surfaced ghost goes back to being a ghost
 */
function watch(P, _tabId, wc, win) {
  if (!wc || wc.isDestroyed() || !win) return () => {};
  const was = tracked.get(wc.id), s = sessions.get(wc.session);
  tracked.set(wc.id, { wc, win, P });
  if (!was) {
    wc.once('destroyed', () => { tracked.delete(wc.id); quiet.delete(wc.id); });
    wc.on('input-event', (_e, i) => { if (GESTURES.has(i && i.type)) storeTab(wc).input = Date.now(); }); // 34: a real click or key in this tab
  }
  const dispose = () => { tracked.delete(wc.id); if (!wc.isDestroyed()) untrack(wc); };
  if (!s || !s.ext) return dispose;
  if (was && was.win !== win) untrack(wc); // moved to another window
  addTab(s.ext, wc, win);
  return dispose;
}
/** The active tab changed in one of P's windows. */
function activated(P, m, id) {
  const wc = m && m.wcOf(id), s = wc && sessions.get(wc.session);
  if (s && s.ext && tracked.has(wc.id)) { try { s.ext.selectTab(wc); } catch {} }
  barSoon(P);
}

// ---- the bar ----
const color = c => (Array.isArray(c) && c.length >= 3 ? '#' + c.slice(0, 3).map(n => Math.max(0, Math.min(255, n | 0)).toString(16).padStart(2, '0')).join('')
  : typeof c === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? c : null);
async function actionIcon(ext, id, tabId, stamp) {
  const key = `${id}|${tabId}|${stamp || 0}|${ext.ctx.session.storagePath}`;
  if (icons.has(key)) return icons.get(key);
  let url = '';
  try {
    const res = ext.api.browserAction.handleCRXRequest(new Request(`crx://extension-icon/${id}/32/2?tabId=${tabId}`));
    if (res.ok) url = 'data:image/png;base64,' + Buffer.from(await res.arrayBuffer()).toString('base64');
  } catch {}
  if (icons.size > 500) icons.clear();
  icons.set(key, url);
  return url;
}
/** What a window's bar shows: the enabled extensions of its current space, the active tab's badge and title. */
async function barState(P, m) {
  if (!P || P.incognito) return { ok: true, items: [], installed: [] };
  const reg = of(P), installed = reg.items.map(x => x.id);
  if (!m) return { ok: true, items: [], installed };
  let ses = null; try { ses = m.spaces.sessionFor(m.currentSpace()); } catch {}
  const s = ses && sessions.get(ses), wc = m.activeId() != null ? m.wcOf(m.activeId()) : null, tabId = wc ? wc.id : -1;
  const state = s && s.ext ? s.ext.api.browserAction.getState() : { actions: [] };
  const items = [];
  for (const it of reg.items) {
    if (!it.enabled || !s || !s.loaded.has(it.id)) continue;
    const a = state.actions.find(x => x.id === it.id), t = (a && a.tabs[tabId]) || {};
    const pick = k => (t[k] !== undefined ? t[k] : a ? a[k] : undefined);
    const icon = a ? await actionIcon(s.ext, it.id, tabId, pick('iconModified')) : '';
    items.push({ id: it.id, name: it.name, title: String(pick('title') || it.name).slice(0, 100), icon: icon || it.icon || '', action: !!a,
      badge: String(pick('text') || '').slice(0, 4), badgeColor: color(pick('color')), pinned: it.pinned });
  }
  return { ok: true, items, installed };
}
const barTimers = new Map();
/** Ask each bar to read its own tab and space, coalescing badge and icon changes. */
function barSoon(P) {
  if (!ctx || !P || P.incognito || barTimers.has(P.id)) return;
  barTimers.set(P.id, setTimeout(() => {
    barTimers.delete(P.id);
    ctx.extensionsChanged(P, 'bar');
  }, 100));
}
/** extensions:update to P's settings page: only when the list itself changed, so a badge never redraws its rows. */
function listSoon(P) {
  if (ctx && P && !P.incognito) ctx.extensionsChanged(P, 'settings');
  storeNotify(P);
}

// ---- actions ----
/** The toolbar button (or the menu's Open): the pop-up, anchored under rect (window pixels), or the extension's onClicked. */
function activate(P, m, id, rect, alignment) { // 'right': the pop-up runs right from the button, or one in the tab rail leaves the screen
  const wc = m && m.activeId() != null ? m.wcOf(m.activeId()) : null, s = wc && sessions.get(wc.session);
  if (!s || !s.ext || !s.loaded.has(id)) return GONE;
  if (!tracked.has(wc.id)) return { ok: false, error: 'no-page', message: 'extensions do not run on this page' };
  s.ext.api.browserAction.activateClick({ eventType: 'click', extensionId: id, tabId: wc.id, anchorRect: rect, alignment });
  return { ok: true };
}
/** Opens the extension's options page as a tab of the current space. */
function options(P, m, id) {
  const it = of(P).find(id), mf = it && manifestOf(folderOf(of(P), it)), page = optionsOf(mf);
  if (!it || !it.enabled || !page || !m) return GONE;
  return { ok: true, id: m.create({ url: `chrome-extension://${id}/${page.replace(/^\//, '')}` }) };
}
// Publish a settings change only after its small profile record commits.
// In particular, never delete an installed package on a failed removal.
function saveChange(reg, next) {
  try { if (reg.save(next) !== false) return null; } catch {}
  return { ok: false, error: 'save', message: 'Could not save extension settings' };
}
function setItem(P, id, { enabled, pinned } = {}) {
  const reg = of(P), it = reg.find(id);
  if (!it) return GONE;
  const next = { ...it, pinned: typeof pinned === 'boolean' ? pinned : it.pinned,
    enabled: typeof enabled === 'boolean' ? enabled : it.enabled };
  const failed = saveChange(reg, reg.items.map(row => row === it ? next : row));
  if (failed) return failed;
  it.pinned = next.pinned;
  if (next.enabled !== it.enabled) {
    it.enabled = next.enabled;
    if (it.enabled) loadEverywhere(P, it); else for (const ses of sessionsOf(P)) unloadFrom(ses, id);
  }
  barSoon(P); listSoon(P);
  return { ok: true };
}
function remove(P, id) {
  const reg = of(P), i = reg.items.findIndex(x => x.id === id);
  if (i < 0) return GONE;
  const failed = saveChange(reg, reg.items.filter((_, n) => n !== i));
  if (failed) return failed;
  const [it] = reg.items.splice(i, 1);
  for (const ses of sessionsOf(P)) unloadFrom(ses, id);
  if (it.kind === 'store') fs.rmSync(path.join(reg.dir, DIR, id), { recursive: true, force: true }); // Epoch's own copy; an unpacked folder stays
  errors.delete(P.id + '/' + id); barSoon(P); listSoon(P);
  return { ok: true };
}
/** Adds a loaded item to the list (or refreshes its name and version) and loads it in every space session. */
async function add(P, entry) {
  const reg = of(P), was = reg.find(entry.id);
  if (!was && reg.items.length >= MAX_ITEMS) return { ok: false, error: 'bad-input', message: `a profile has at most ${MAX_ITEMS} extensions` };
  const next = { id: entry.id, enabled: true, pinned: false, ...was, kind: entry.kind, name: entry.name, version: entry.version, ...(entry.path ? { path: entry.path } : {}) };
  const failed = saveChange(reg, was ? reg.items.map(x => (x === was ? next : x)) : [...reg.items, next]);
  if (failed && !was) return failed; // §457: never "added" when the next start would not know it; the caller takes it away
  // §457: another folder with this id: the one the list names runs, here and in the other spaces
  if (was && was.path !== entry.path) for (const s of sessionsOf(P)) unloadFrom(s, was.id);
  const it = failed ? was : Object.assign(was || {}, next);
  if (!was) reg.items.push(it);
  await loadEverywhere(P, it);
  if (failed) return failed;
  const err = errors.get(P.id + '/' + it.id);
  return err ? { ok: false, error: 'internal', message: err, id: it.id } : { ok: true, id: it.id, name: it.name };
}

/** Load unpacked: the folder stays where it is; its id is the one Electron gives that folder. Loading it again reloads it. */
async function loadUnpacked(P, dir) {
  const mf = manifestOf(dir);
  if (!mf || !mf.name || !mf.version || ![2, 3].includes(mf.manifest_version)) return { ok: false, error: 'bad-input', message: 'that folder has no usable manifest.json' };
  if (typeof mf.key === 'string') { // a folder with a key has that key's id: refuse before loading anything
    let kid = null; try { kid = crx.idOfKey(Buffer.from(mf.key, 'base64')); } catch {}
    const taken = kid && of(P).find(kid);
    if (taken && taken.kind !== 'unpacked') return { ok: false, error: 'bad-input', message: 'that extension is installed from the store' };
  }
  const ses = sessionsOf(P)[0] || (sp => sp.sessionFor(sp.defaultId()))(require('./spaces').of(P));
  if (!sessions.has(ses)) return { ok: false, error: 'unavailable', message: 'extensions are off in safe mode' }; // §207
  const same = of(P).items.find(x => x.kind === 'unpacked' && x.path === dir);
  if (same) for (const s of sessionsOf(P)) unloadFrom(s, same.id);
  libOf(ses);
  let e;
  try { e = await ses.extensions.loadExtension(dir, { allowFileAccess: false }); }
  catch (err) { return { ok: false, error: 'bad-input', message: String(err && err.message || err).slice(0, 200) }; }
  const taken = of(P).find(e.id);
  if (taken && taken.kind !== 'unpacked') { try { ses.extensions.removeExtension(e.id); } catch {} sessions.get(ses).loaded.delete(e.id); const reg = of(P); await loadInto(ses, P, taken, reg); return { ok: false, error: 'bad-input', message: 'that extension is installed from the store' }; }
  sessions.get(ses).loaded.add(e.id);
  const r = await add(P, { id: e.id, kind: 'unpacked', path: dir, name: mf.name, version: String(mf.version) });
  // §457: it had to load to learn its id; refused at the limit, or switched off, it does not stay running
  if (!of(P).find(e.id)?.enabled) for (const s of sessionsOf(P)) unloadFrom(s, e.id);
  return r;
}

/** A verified store package -> <Extensions>/<id>/<version>_0 with the store's key in its manifest (keeps the id). */
function unpackStore(reg, pkg, above = null) {
  const root = path.join(reg.dir, DIR, pkg.id), tmp = path.join(root, '.new-' + crypto.randomUUID());
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    crx.unzip(pkg.zip, tmp);
    const raw = parseManifest(fs.readFileSync(path.join(tmp, 'manifest.json'), 'utf8'));
    raw.key = pkg.key;
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(raw, null, 2));
    const mf = manifestOf(tmp);
    if (!mf || !mf.name || typeof raw.version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(raw.version) || ![2, 3].includes(raw.manifest_version)) throw new Error('the package has no usable manifest');
    if (above && !crx.newer(raw.version, above)) throw new Error('not a newer version'); // an update never replaces the folder in use
    const dest = path.join(root, raw.version + '_0');
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
    return { dir: dest, manifest: mf, version: raw.version };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
const crxUrl = id => (store ? store.crx(id) : crx.crxUrl(id));
const updUrl = (id, v) => (store ? store.update(id, v) : crx.updateUrl(id, v));

/**
 * Add to Epoch on a store page: download, check the signature against the id, ask in the bar, then install.
 * stop {signal, ok?}: whoever asked has gone (a Stop, the page left, 34): the card closes, and nothing installs when it
 * fires, or ok() is false, after the download or after the owner's Add.
 */
async function install(P, id, pc, stop = null) {
  const gone = () => !!stop && (stop.signal.aborted || (!!stop.ok && !stop.ok()));
  if (!crx.ID_RE.test(id)) return BAD;
  const reg = of(P);
  if (reg.find(id)) return { ok: true, id, already: true };
  if (installing.has(P.id + '/' + id)) return { ok: false, error: 'busy', message: 'already adding it' };
  installing.add(P.id + '/' + id);
  let unpacked = null;
  try {
    let pkg;
    try { pkg = crx.parse(await crx.fetchBytes(crxUrl(id), { local: !!store })); }
    catch (e) { return { ok: false, error: 'api', message: 'could not download it · ' + String(e.message).slice(0, 120) }; }
    if (pkg.id !== id) return { ok: false, error: 'api', message: 'the store sent another extension' };
    if (gone()) return { ok: false, error: 'cancelled', gone: true };
    unpacked = unpackStore(reg, pkg);
    const mf = unpacked.manifest;
    const ok = await pc.prompt({ kind: 'extension', origin: mf.name, icon: fileIcon(unpacked.dir, mf), text: `add to Epoch? ${reachOf(mf).replace(/^i/, 'I')}`, choices: [{ id: 'add', label: 'Add' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' }, stop ? { signal: stop.signal } : undefined);
    if (ok !== 'add' || gone()) { fs.rmSync(path.join(reg.dir, DIR, id), { recursive: true, force: true }); return { ok: false, error: 'cancelled', ...(ok === 'add' ? { gone: true } : {}) }; }
    const r = await add(P, { id, kind: 'store', name: mf.name, version: unpacked.version });
    if (!reg.find(id)) fs.rmSync(path.join(reg.dir, DIR, id), { recursive: true, force: true }); // §457: not in the list, so none of its files either
    return r;
  } catch (e) { if (unpacked && !reg.find(id)) fs.rmSync(path.join(reg.dir, DIR, id), { recursive: true, force: true }); return { ok: false, error: 'internal', message: String(e.message).slice(0, 200) }; } // §176: no orphaned files
  finally { installing.delete(P.id + '/' + id); }
}

/** The store's update check for P's store extensions; a newer, verified package replaces the old one in every session. */
async function checkUpdates(P) {
  const reg = of(P), done = [];
  for (const it of reg.items.filter(x => x.kind === 'store')) {
    try {
      const xml = String(await crx.fetchBytes(updUrl(it.id, it.version), { max: 256 * 1024, ms: 30000, local: !!store }));
      const up = crx.parseUpdate(xml, it.id);
      if (!up || !crx.newer(up.version, it.version)) continue;
      const pkg = crx.parse(await crx.fetchBytes(up.url, { local: !!store }));
      if (pkg.id !== it.id) continue;
      const old = folderOf(reg, it), u = unpackStore(reg, pkg, it.version);
      // §176: an update that asks for more than the owner approved waits for an Update; the old version keeps running meanwhile
      if (grew(old && manifestOf(old), u.manifest)) {
        const pc = ctx?.forProfile?.(P);
        const yes = it.declined !== u.version && !!pc && await pc.prompt({ kind: 'extension', origin: u.manifest.name, icon: fileIcon(u.dir, u.manifest), text: `update to ${u.version}? ${reachOf(u.manifest).replace(/^i/, 'I')}`, choices: [{ id: 'update', label: 'Update' }, { id: 'cancel', label: 'Not now' }], safe: 'cancel' }) === 'update';
        if (!yes) { fs.rmSync(u.dir, { recursive: true, force: true }); if (pc && reg.find(it.id)) { it.declined = u.version; reg.save(); } continue; }
        if (!reg.find(it.id)) { fs.rmSync(u.dir, { recursive: true, force: true }); continue; } // removed while the card was up
      }
      const live = it.enabled ? sessionsOf(P).filter(ses => sessions.get(ses).loaded.has(it.id)) : [];
      let ok = true;
      for (const ses of live) { unloadFrom(ses, it.id); if (!await loadInto(ses, P, it, reg, u.dir)) { ok = false; break; } }
      const next = { ...it, version: u.version, name: u.manifest.name };
      if (!ok || saveChange(reg, reg.items.map(x => (x === it ? next : x)))) { // back to the old folder everywhere it was loaded; the new one goes. Also (§457) when the list, which says which one loads, cannot be saved
        for (const ses of live) { unloadFrom(ses, it.id); await loadInto(ses, P, it, reg, old); }
        fs.rmSync(u.dir, { recursive: true, force: true });
        continue;
      }
      Object.assign(it, next);
      if (old && old !== u.dir) fs.rmSync(old, { recursive: true, force: true });
      done.push({ id: it.id, version: u.version });
    } catch {}
  }
  if (done.length) { barSoon(P); listSoon(P); }
  return done;
}

/** The overflow (puzzle) menu: each extension with Open, Pin to bar, Options and Remove; then Manage extensions. */
function menuItems(P, m, rect, pc) {
  const reg = of(P), live = id => fn => () => { if (reg.find(id)) fn(); };
  const rows = reg.items.filter(x => x.enabled).sort((a, b) => a.name.localeCompare(b.name)).map(it => {
    const mf = manifestOf(folderOf(reg, it)), go = live(it.id);
    return { label: it.name.slice(0, 60), submenu: [
      { label: 'Open', enabled: actionOf(mf), click: go(() => activate(P, m, it.id, rect)) },
      { label: 'Pin to bar', type: 'checkbox', checked: it.pinned, click: go(() => setItem(P, it.id, { pinned: !it.pinned })) },
      { label: 'Options', enabled: !!optionsOf(mf), click: go(() => options(P, m, it.id)) },
      { type: 'separator' },
      { label: 'Remove…', click: go(() => askRemove(P, it, pc)) }
    ] };
  });
  return [...rows, ...(rows.length ? [{ type: 'separator' }] : []), { label: 'Manage extensions', click: () => openSettings(m) }];
}
async function askRemove(P, it, pc, stop = null) {
  const r = await pc.prompt({ kind: 'extension', origin: it.name, text: 'remove from Epoch?', choices: [{ id: 'remove', label: 'Remove' }, { id: 'keep', label: 'Keep' }], safe: 'keep' }, stop ? { signal: stop.signal } : undefined);
  return r === 'remove' && !(stop && (stop.signal.aborted || (stop.ok && !stop.ok()))) ? remove(P, it.id) : { ok: false, error: 'cancelled' };
}
function openSettings(m) {
  const id = m.openSettings(), wc = m.wcOf(id);
  if (!wc) return;
  const go = () => wc.executeJavaScript(`location.hash = '#extensions'`).catch(() => {});
  if (wc.isLoading() || !wc.getURL()) wc.once('did-finish-load', go); else go();
}

// ---- the Chrome Web Store's own button (ARCHITECTURE.md 41): the page only asks; main checks; the owner decides in Epoch's card ----
const STORE_ORIGIN = 'https://chromewebstore.google.com';
const GESTURES = new Set(['mouseDown', 'rawKeyDown', 'keyDown', 'touchEnd']);
const GESTURE_MS = 5000, STORE_RATE = 5, STORE_WAIT_MS = 3 * 60 * 1000; // a click or key within 5 s; 5 asks a minute per tab; 3 min at most
const storeTabs = new WeakMap(); // tab webContents -> { input: last real click or key (ms), pending, asks: [ms] }
const storeTab = wc => { let t = storeTabs.get(wc); if (!t) storeTabs.set(wc, t = { input: 0, pending: false, asks: [] }); return t; };
/** P when frame is the store's top frame (exact origin) in a watched tab of a saved profile's space session; else null (incognito, twins, ghosts). */
function storeFrame(wc, frame) {
  try {
    if (!wc || wc.isDestroyed() || !frame || frame.parent || new URL(String(frame.url)).origin !== STORE_ORIGIN) return null;
    const t = tracked.get(wc.id), s = sessions.get(wc.session);
    if (!t || t.wc !== wc || !s || s.P.incognito || require('./ghost').ownerOf(wc)) return null;
    return s.P;
  } catch { return null; }
}
const storeNo = (error, message) => ({ ok: false, error, message }); // error: the store's own result words (webstorePrivate.Result)
/**
 * One call of the store page's shim (preload-page.js webStore). Only main's facts count: the sending frame, its tab, the
 * tab's last real input. Nothing the page sends but an op and an id; the package comes from Google's update service and
 * is verified (install), and nothing installs or goes without the owner's click in Epoch's card.
 */
async function storeCall(wc, frame, op, arg) {
  const P = storeFrame(wc, frame);
  if (!P) return storeNo('unknown_error', 'Not available here');
  const reg = of(P), id = arg && typeof arg.id === 'string' && crx.ID_RE.test(arg.id) ? arg.id : null;
  if (op === 'list') return { ok: true, items: storeItems(reg).map(storeInfo) };
  if (!id) return storeNo('invalid_id', 'Invalid id');
  const it = storeItems(reg).find(x => x.id === id); // §442: other kinds never reach store pages, not even by id
  if (op === 'status') return { ok: true, status: !it ? 'installable' : it.enabled ? 'enabled' : 'disabled' };
  if (op !== 'install' && op !== 'uninstall') return storeNo('unknown_error', 'Not supported');
  const st = storeTab(wc), now = Date.now();
  if (now - st.input > GESTURE_MS) return storeNo('user_gesture_required', 'Needs a click or key press in the tab');
  st.input = 0; // one click, one request
  if (op === 'install' && crx.storeIdOf(frame.url) !== id) return storeNo('invalid_id', 'Not this page\'s extension');
  if (op === 'uninstall' && !it) return storeNo('unknown_error', 'Not installed');
  if (st.pending) return storeNo('install_in_progress', 'Another request is waiting');
  st.asks = st.asks.filter(x => now - x < 60000);
  if (st.asks.length >= STORE_RATE) return storeNo('unknown_error', 'Too many requests, try again in a minute');
  st.asks.push(now); st.pending = true;
  // the request belongs to this document and its item: leaving it (another document, another item in the same one, the
  // renderer gone, the tab closed) or 3 minutes end it, and its card closes as Cancel
  const top = wc.mainFrame, item = crx.storeIdOf(frame.url), stop = new AbortController(), end = why => { if (!stop.signal.aborted) stop.abort(why); };
  const onNav = (e, url, inPlace, isMain) => {
    const d = e && typeof e.url === 'string' ? e : { url, isSameDocument: inPlace, isMainFrame: isMain };
    if (d.isMainFrame && (!d.isSameDocument || crx.storeIdOf(d.url) !== item)) end('left');
  };
  const ears = [['did-start-navigation', onNav], ['render-process-gone', () => end('left')], ['destroyed', () => end('left')]];
  for (const [ev, fn] of ears) wc.on(ev, fn);
  const timer = setTimeout(() => end('time'), STORE_WAIT_MS);
  const still = () => !wc.isDestroyed() && wc.mainFrame === top && storeFrame(wc, top) === P && crx.storeIdOf(top.url) === item; // checked after the download and after Add
  try {
    const pc = ctx.forProfile(P), stp = { signal: stop.signal, ok: still };
    const r = op === 'install' ? await install(P, id, pc, stp) : await askRemove(P, it, pc, stp);
    if (r.ok) return { ok: true };
    if (stop.signal.aborted || r.gone) return storeNo('unknown_error', stop.signal.reason === 'time' ? 'Timed out' : 'The page changed');
    if (r.error === 'cancelled') return storeNo('user_cancelled', op === 'install' ? 'User cancelled install' : 'User cancelled uninstall');
    if (r.error === 'busy') return storeNo('install_in_progress', 'Already adding it');
    return storeNo('install_error', String(r.message || 'Could not add it').slice(0, 200));
  } catch (e) { return storeNo('unknown_error', String(e && e.message || e).slice(0, 200)); }
  finally { st.pending = false; clearTimeout(timer); for (const [ev, fn] of ears) wc.removeListener(ev, fn); }
}
// Installs and removals from anywhere (the bar, Settings, the agent, another tab) reach every store page main allowed, as
// chrome.management.onInstalled / onUninstalled; each is checked again as it is told
const storeDocs = new Map(); // tab webContents id -> { wc, P }: its store page has the shim (one top document per tab)
const storeSnap = new Map(); // profile id -> Set of the ids store pages were last told about
const storeItems = reg => reg.items.filter(x => x.kind === 'store');
function storeAllowed(wc, frame) {
  const P = storeFrame(wc, frame);
  if (!P) return false;
  storeDocs.set(wc.id, { wc, P });
  if (!storeSnap.has(P.id)) try { storeSnap.set(P.id, new Set(storeItems(of(P)).map(x => x.id))); } catch {}
  return true;
}
const storeInfo = x => ({ id: x.id, name: x.name, version: x.version, enabled: x.enabled, type: 'extension', installType: x.kind === 'store' ? 'normal' : 'development' });
function storeNotify(P) {
  if (!P || !storeSnap.has(P.id)) return;
  let reg; try { reg = of(P); } catch { return; }
  const items = storeItems(reg), was = storeSnap.get(P.id), now = new Set(items.map(x => x.id));
  storeSnap.set(P.id, now);
  const events = [...items.filter(x => !was.has(x.id)).map(x => ({ type: 'installed', item: storeInfo(x) })), ...[...was].filter(id => !now.has(id)).map(id => ({ type: 'uninstalled', id }))];
  if (!events.length) return;
  for (const [key, d] of storeDocs) {
    if (d.P.id !== P.id) continue;
    if (d.wc.isDestroyed() || storeFrame(d.wc, d.wc.mainFrame) !== P) { storeDocs.delete(key); continue; } // left the store, or no longer allowed
    for (const ev of events) try { d.wc.mainFrame.send('epoch:store-event', ev); } catch {}
  }
}
/** The agent's install_extension (34): a store detail address or an id; the owner's Yes first, then the same card. null: declined.
 *  signal: the task's Stop, which closes the card and installs nothing, also once the download is done. */
async function agentInstall(P, what, ask, signal = null, chatPrompt = null) {
  const s = String(what || '').trim(), id = crx.ID_RE.test(s) ? s : crx.storeIdOf(s);
  if (!id) throw new Error('give the extension\'s Chrome Web Store address (chromewebstore.google.com/detail/…) or its 32-letter id');
  if (!P || P.incognito || !ctx) throw new Error('extensions are not available here');
  if (of(P).find(id)) return 'already installed';
  if (!(await ask({ action: 'install', target: id, origin: 'chromewebstore.google.com', question: 'Download extension ' + require('./chat-consent').quote(id) + '?', reason: 'https://chromewebstore.google.com/detail/' + id, signal }))) return null;
  if (signal && signal.aborted) throw Object.assign(new Error('stopped'), { code: 'stopped' });
  const r = await install(P, id, chatPrompt ? { prompt: (req, options) => chatPrompt({ ...req, target: id, text: req.text + '\n' + id }, options) } : ctx.forProfile(P), signal ? { signal } : null);
  if (signal && signal.aborted) throw Object.assign(new Error('stopped'), { code: 'stopped' });
  if (r.ok) return r.already ? 'already installed' : `installed ${r.name || id}`;
  if (r.error === 'cancelled') return 'the owner cancelled in the install card; do not retry';
  throw new Error(r.message || 'could not install it');
}

// A manifest describes requests, including optional ones. It does not say
// which APIs Electron implements or grant anything. Keep the two separate.
function requestedAccess(m) {
  if (!m) return null;
  const strings = items => Array.isArray(items) ? items.filter(v => typeof v === 'string' && v.trim()) : [];
  const api = strings(m.permissions);
  const hosts = strings(m.host_permissions).concat(m.manifest_version === 2 ? api.filter(isPattern) : []);
  const matches = Array.isArray(m.content_scripts) ? m.content_scripts.flatMap(s => strings(s?.matches)) : [];
  const allSites = hosts.includes('<all_urls>') || matches.includes('<all_urls>');
  // Bound both the IPC payload and the number of DOM nodes per group.
  const group = list => {
    const unique = [...new Set(list)];
    const items = unique.slice(0, 25).map(s => s.length > 200 ? s.slice(0, 199) + '…' : s);
    return { items, more: unique.length - items.length };
  };
  return { allSites, hosts: group(hosts), scripts: group(matches), permissions: group(api.filter(v => !isPattern(v))),
    optional: group([...strings(m.optional_permissions), ...strings(m.optional_host_permissions)]) };
}

/** Settings › Extensions rows. */
function listOf(P) {
  const reg = of(P);
  return { ok: true, items: reg.items.map(it => {
    const dir = folderOf(reg, it), mf = dir && manifestOf(dir), err = errors.get(P.id + '/' + it.id);
    if (!it.icon && dir) it.icon = fileIcon(dir, mf); // memory only (never saved)
    return { id: it.id, name: it.name, version: it.version, kind: it.kind, enabled: it.enabled, pinned: it.pinned, icon: it.icon || '',
      description: mf ? mf.description : '', access: requestedAccess(mf), options: !!optionsOf(mf), action: actionOf(mf),
      ...(err ? { error: err } : {}), ...(dir ? {} : { error: 'its files are missing' }) };
  }) };
}

// ---- IPC (31.7) ----
const inRail = ({ W, sender }) => !!W?.tabRail && sender === W.tabRail.webContents;
const rectOf = (r, meta) => {
  const n = v => (Number.isFinite(v) ? Math.round(v) : NaN), x = { x: n(r && r.x), y: n(r && r.y), width: n(r && r.width), height: n(r && r.height) };
  if (Object.values(x).some(v => !Number.isFinite(v) || Math.abs(v) > 100000) || x.width < 0 || x.height < 0) return null;
  const v = inRail(meta) ? meta.W.tabRail : meta.W?.shellView, b = v ? v.getBounds() : { x: 0, y: 0 }; // the sender's pixels -> window content pixels
  return { ...x, x: x.x + b.x, y: x.y + b.y };
};
function show(template, meta) {
  const win = meta.ctx && meta.ctx.win ? meta.ctx.win() : null;
  if (popup) popup(template, win);
  else require('electron').Menu.buildFromTemplate(template).popup(win ? { window: win } : {});
}
function register(c) {
  ctx = c;
  if (c.isTest && !popup) popup = t => { lastMenu = t; };
  require('./spaces').onSession(onSession);
  const T = tabsMod(), id = p => (typeof p.id === 'string' && crx.ID_RE.test(p.id) ? p.id : null);
  c.handle('extensions:bar', (_p, {profile,W}) => barState(profile, W.tabs));
  c.handle('extensions:list', (_p, meta) => listOf(meta.profile), ['settings', 'shell']);
  c.handle('extensions:browse', (p, { W }) => Object.keys(p).length ? BAD
    : { ok: true, id: W.tabs.create({ url: STORE_ORIGIN + '/' }) }, 'settings');
  c.handle('extensions:set', (p, meta) => (id(p) ? setItem(meta.profile, p.id, { enabled: typeof p.enabled === 'boolean' ? p.enabled : undefined, pinned: typeof p.pinned === 'boolean' ? p.pinned : undefined }) : BAD), ['settings', 'shell']);
  c.handle('extensions:remove', (p, meta) => (id(p) && p.confirmed === true ? remove(meta.profile, p.id) : BAD), 'settings');
  c.handle('extensions:options', (p, meta) => (id(p) ? options(meta.profile, T.of(meta.profile), p.id) : BAD), ['settings', 'shell']);
  c.handle('extensions:activate', (p, meta) => { const r = rectOf(p.rect, meta); return id(p) && r ? activate(meta.profile, T.of(meta.profile), p.id, r, inRail(meta) ? 'right' : undefined) : BAD; });
  c.handle('extensions:menu', (p, meta) => {
    const r = rectOf(p.rect, meta), m = T.of(meta.profile);
    if (!r) return BAD;
    if (!m) return { ok: false, error: 'no-tab' };
    show(menuItems(meta.profile, m, r, meta.ctx), meta);
    return { ok: true };
  });
  c.handle('extensions:install', (p, meta) => (id(p) ? install(meta.profile, p.id, meta.ctx) : BAD));
  // 34: the store page's shim, through the page preload: whether it runs in this frame (sync, once per store top frame), then its calls
  const { ipcMain } = require('electron');
  ipcMain.on('epoch:store', e => { e.returnValue = storeAllowed(e.sender, e.senderFrame); });
  ipcMain.handle('epoch:store-call', (e, op, arg) => storeCall(e.sender, e.senderFrame, op, arg));
  c.handle('extensions:load-unpacked', async (_p, meta) => {
    let dir = null;
    if (picker) dir = await picker();
    else {
      const win = meta.ctx.win(), r = await require('electron').dialog.showOpenDialog(win, { properties: ['openDirectory'], buttonLabel: 'Load' });
      dir = r.canceled ? null : r.filePaths[0];
    }
    if (!dir) return { ok: false, error: 'cancelled' };
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) return BAD;
    return loadUnpacked(meta.profile, dir);
  }, 'settings');
  // Store timers begin at the first web page; direct fixture-backed checkUpdates calls remain available in tests.
  if (!c.isTest) {
    const run = () => { for (const P of new Set([...sessions.values()].map(s => s.P))) checkUpdates(P).catch(() => {}); };
    require('./first-web-page').ready.then(() => {
      setTimeout(run, FIRST_CHECK_MS).unref?.(); setInterval(run, DAY).unref?.();
    });
  }
}

/** Tests: fn(template, win) instead of a real menu (null: the real one; under ctx.isTest the default records). */
function _setPopup(fn) { popup = typeof fn === 'function' ? fn : null; }
function _setPicker(fn) { picker = typeof fn === 'function' ? fn : null; }
/** Tests: {crx(id) -> url, update(id, version) -> url} on 127.0.0.1, or null for Google's update service. */
function _setStore(s) { store = s && typeof s.crx === 'function' && typeof s.update === 'function' ? s : null; }

module.exports = { install, register, watch, activated, inSession, holdSession, ghostTwin, cdpCookies, barState, checkUpdates, storeIdOf: crx.storeIdOf, reachOf, clean, agentInstall, storeFrame, storeCall, storeAllowed, storeNotify, setItem,
  matchPattern, parseManifest, _setPopup, _setPicker, _setStore, _lastMenu: () => lastMenu, _lastPopup: () => lastPopup, _sessions: () => sessions,
  _nativeRefusals: () => nativeRefusals, of };

// node extensions.js: the saved list's rules, the install card's line, colours; Electron-free parts only (e2eExt drives the rest).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const A = 'a'.repeat(32), B = 'b'.repeat(32);
  assert.deepEqual(clean([{ id: A, kind: 'store', enabled: false, pinned: true, name: 'x'.repeat(100), version: '1.0' }]),
    [{ id: A, kind: 'store', enabled: false, pinned: true, name: 'x'.repeat(80), version: '1.0' }]);
  assert.deepEqual(clean([{ id: A, kind: 'unpacked', path: '/x' }, { id: A, kind: 'store' }]).map(x => x.kind), ['unpacked'], 'one entry per id');
  for (const bad of [{ id: 'nope', kind: 'store' }, { id: A, kind: 'unpacked' }, { id: A, kind: 'unpacked', path: 'rel/dir' }, { id: A, kind: 'web' }, null, 'x'])
    assert.deepEqual(clean([bad]), [], JSON.stringify(bad));
  assert.equal(clean(Array.from({ length: 150 }, (_, i) => ({ id: [...i.toString(16).padStart(32, '0')].map(c => String.fromCharCode(97 + parseInt(c, 16))).join(''), kind: 'store' }))).length, MAX_ITEMS);
  assert.equal(clean([{ id: B, kind: 'store', version: '1.0', declined: '2.0' }])[0].declined, '2.0', 'a refused update stays refused after a restart');
  assert.deepEqual(clean([{ id: B, kind: 'store' }])[0], { id: B, kind: 'store', enabled: true, pinned: false, name: B, version: '' }, 'defaults: on, not pinned');
  assert.equal(reachOf({ manifest_version: 3, host_permissions: ['<all_urls>'] }), 'it can read and change everything on every site');
  assert.equal(reachOf({ manifest_version: 3, content_scripts: [{ matches: ['https://*/*'] }] }), 'it can read and change everything on every site');
  assert.equal(reachOf({ manifest_version: 3, host_permissions: ['https://a.com/*', 'https://b.com/*'] }), 'it can read and change a.com, b.com');
  assert.equal(reachOf({ manifest_version: 3, permissions: ['storage'] }), 'it needs no access to sites');
  { // §176: what counts as asking for more on update
    const base = { permissions: ['storage'], host_permissions: ['https://a.test/*'], content_scripts: [{ matches: ['<all_urls>'] }] };
    assert.equal(grew(base, base), false); assert.equal(grew(base, { ...base, permissions: ['storage', 'cookies'] }), true, 'a new API permission');
    assert.equal(grew(base, { ...base, host_permissions: ['<all_urls>'] }), true, 'content-script reach never covers site access');
    assert.equal(grew({ ...base, host_permissions: ['<all_urls>'] }, { ...base, host_permissions: ['https://b.test/*'] }), false, 'narrower than every site');
    assert.equal(grew(null, base), true, 'no old manifest to compare: ask');
    assert.equal(grew({ ...base, host_permissions: ['http://*/*'] }, { ...base, host_permissions: ['https://*/*'] }), true, '§211: every http site never covers https sites');
    assert.equal(grew({ ...base, host_permissions: ['http://*/*'] }, { ...base, host_permissions: ['<all_urls>'] }), true, '§211: nor every site');
    assert.equal(grew({ ...base, host_permissions: ['https://*/*'] }, { ...base, host_permissions: ['https://b.test/*'] }), false, 'an https site under every https site');
    assert.deepEqual(cookieUrls({ domain: '.a.test', path: '/', secure: true }), ['https://a.test/'], '§211: a Secure cookie is only an https one');
  }
  assert.equal(reachOf({ manifest_version: 2, permissions: ['tabs', 'http://*/*'] }), 'it can read and change everything on every site');
  assert.equal(color([255, 106, 43, 255]), '#ff6a2b'); assert.equal(color('#abc'), '#abc');
  for (const c of ['red', 'url(x)', '#12345', [1, 2], null]) assert.equal(color(c), null, String(c));
  const mf = manifestOf(path.join(__dirname, 'test', 'fixtures', 'ext-basic'));
  const access = requestedAccess(mf);
  assert(access.allSites);
  assert.deepEqual(access.hosts.items, ['<all_urls>']);
  assert.deepEqual(access.scripts.items, ['<all_urls>']);
  assert.deepEqual(access.permissions.items, ['storage', 'scripting', 'nativeMessaging']);
  const older = requestedAccess({ manifest_version: 2, permissions: ['https://one.test/*', 'tabs', 'tabs'],
    optional_permissions: ['cookies'], optional_host_permissions: ['<all_urls>'], content_scripts: [null, { matches: 1 }] });
  assert.deepEqual(older.hosts.items, ['https://one.test/*']);
  assert.deepEqual(older.permissions.items, ['tabs']);
  assert.deepEqual(older.optional.items, ['cookies', '<all_urls>']);
  assert.equal(older.allSites, false);
  assert.deepEqual(older.scripts.items, []);
  const many = requestedAccess({ host_permissions: [...Array.from({ length: 40 }, (_, i) => 'https://' + i + '.test/*'), '<all_urls>'] });
  assert(many.allSites && many.hosts.items.length === 25 && many.hosts.more === 16);
  assert.equal(requestedAccess(null), null);
  assert.ok(mf.name === 'Epoch test extension' && optionsOf(mf) === 'options.html' && actionOf(mf));
  assert.equal(manifestOf(path.join(__dirname, 'nope')), null);
  assert.equal(crx.storeIdOf('https://chromewebstore.google.com/detail/x/' + A), A);
  // the review's MV2 case: <all_urls> in permissions; cookies said out loud
  assert.equal(reachOf({ manifest_version: 2, permissions: ['<all_urls>', 'cookies'] }), 'it can read and change everything on every site, including your sign-in cookies');
  assert.equal(reachOf({ manifest_version: 3, permissions: ['cookies'], host_permissions: ['https://a.com/*'] }), 'it can read and change a.com, including their sign-in cookies');
  // match patterns: scheme, host, subdomains, port, path; never file://
  const M = (p, u) => matchPattern(p, u);
  assert.ok(M('<all_urls>', 'https://x.com/a') && !M('<all_urls>', 'file:///etc/passwd') && !M('<all_urls>', 'chrome-extension://' + A + '/x'));
  assert.ok(M('*://*.a.com/*', 'http://a.com/') && M('*://*.a.com/*', 'https://b.a.com/x?y') && !M('*://*.a.com/*', 'https://evila.com/'));
  assert.ok(M('https://a.com/x/*', 'https://a.com/x/y') && !M('https://a.com/x/*', 'https://a.com/z') && !M('https://a.com/*', 'http://a.com/'));
  assert.ok(M('http://127.0.0.1/*', 'http://127.0.0.1:5555/p') && M('http://127.0.0.1:5555/*', 'http://127.0.0.1:5555/p') && !M('http://127.0.0.1:1/*', 'http://127.0.0.1:5555/p'));
  assert.ok(!M('file:///*', 'file:///etc/passwd') && !M('garbage', 'https://a.com/'));
  // what an extension may see: fake extensions, the library's shapes
  const ext = (perms, hosts = [], mv = 3) => ({ manifest: { manifest_version: mv, permissions: perms, host_permissions: hosts } });
  const none = ext([]), tabsE = ext(['tabs']), one = ext(['cookies'], ['http://127.0.0.1/*']), wn = ext(['webNavigation']), act = ext(['activeTab']);
  const tab = { id: 4, index: 0, windowId: 1, url: 'https://bank.test/acct', title: 'Bank', favIconUrl: 'x', status: 'complete' };
  assert.deepEqual(scrubTab(none, tab), { id: 4, index: 0, windowId: 1, status: 'complete' });
  assert.equal(scrubTab(tabsE, tab), tab);
  assert.deepEqual(scrub(one, [tab, { ...tab, url: 'http://127.0.0.1:9/x' }]).map(t => t.url), [undefined, 'http://127.0.0.1:9/x']);
  assert.deepEqual(scrub(none, { id: 1, tabs: [tab] }).tabs[0].url, undefined, 'a window\'s tabs too');
  assert.equal(gateEvent(none, 'cookies.onChanged', [{ cookie: { domain: '127.0.0.1', path: '/' } }]), null);
  assert.equal(gateEvent(ext([], ['<all_urls>']), 'cookies.onChanged', [{ cookie: { domain: 'a.com', path: '/' } }]), null, 'hosts without the cookies permission');
  assert.ok(gateEvent(one, 'cookies.onChanged', [{ cookie: { domain: '127.0.0.1', path: '/' } }]));
  assert.equal(gateEvent(one, 'cookies.onChanged', [{ cookie: { domain: '.bank.test', path: '/' } }]), null);
  assert.equal(gateEvent(none, 'webNavigation.onCompleted', [{ url: 'https://bank.test/' }]), null);
  assert.ok(gateEvent(wn, 'webNavigation.onCompleted', [{ url: 'https://bank.test/' }]));
  assert.equal(gateEvent(none, 'tabs.onUpdated', [4, { title: 'Bank' }, tab]), null, 'a change only in data it may not see is not sent');
  assert.deepEqual(gateEvent(none, 'tabs.onUpdated', [4, { status: 'loading', url: tab.url }, tab]), [4, { status: 'loading' }, scrubTab(none, tab)]);
  assert.deepEqual(gateEvent(none, 'tabs.onCreated', [tab])[0].url, undefined);
  assert.equal(gateEvent(act, 'browserAction.onClicked', [tab])[0].url, tab.url, 'a click grants activeTab');
  assert.equal(gateEvent(none, 'browserAction.onClicked', [tab])[0].url, undefined);
  { // cookies.set enforces §211: setting a Secure cookie requires https host access for both url and domain
    const handlers = new Map(), stub = () => ({ callback: (_ev, d) => ({ ok: true, d }) });
    const router = { listeners: new Map(), sendEvent() {}, getHandler: n => handlers.get(n) || stub(), handle: (n, callback, opts) => handlers.set(n, { callback, ...opts }) };
    guard({ ctx: { router, store: {} }, api: { tabs: {} } }, { extensions: { getExtension: () => null } });
    const setCookie = handlers.get('cookies.set').callback;
    const httpOnly = ext(['cookies'], ['http://*.a.test/*']);
    const subHttps = ext(['cookies'], ['https://sub.a.test/*', 'http://*.a.test/*']);
    const httpsAll = ext(['cookies'], ['https://*.a.test/*']);
    assert.throws(() => setCookie({ extension: httpOnly }, { url: 'http://a.test/', name: 's', value: '1', secure: true }), /host permission/, 'http-only cannot set Secure cookie via url');
    assert.throws(() => setCookie({ extension: httpOnly }, { url: 'http://sub.a.test/', domain: '.a.test', name: 's', value: '1', secure: true }), /host permission/, 'http-only cannot set Secure cookie via domain');
    assert.throws(() => setCookie({ extension: subHttps }, { url: 'https://sub.a.test/', domain: '.a.test', name: 's', value: '1', secure: true }), /host permission/, 'https sub + http wildcard cannot set Secure cookie on parent domain');
    assert.equal(setCookie({ extension: httpOnly }, { url: 'http://sub.a.test/', domain: '.a.test', name: 's', value: '1', secure: false }).ok, true);
    assert.equal(setCookie({ extension: httpsAll }, { url: 'https://sub.a.test/', domain: '.a.test', name: 's', value: '1', secure: true }).ok, true);
  }
  // a manifest as Chromium reads it
  assert.deepEqual(parseManifest('\uFEFF{ // note\n "a": "x // y /* z */", /* block */ "b": [1] }'), { a: 'x // y /* z */', b: [1] });
  assert.deepEqual(parseManifest('{"q":"a\\"b"}'), { q: 'a"b' });
  assert.throws(() => parseManifest('{"a":1,}'), SyntaxError, 'trailing commas: Chromium refuses them too');

  // 34: the store page's shim, main's side (fake tabs and frames; the card is a fake prompt the check answers)
  (async () => {
    const os = require('node:os'), EventEmitter = require('node:events');
    const pdir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-ext-'));
    fs.writeFileSync(path.join(pdir, FILE), JSON.stringify({ v: 1, items: [{ id: B, kind: 'store', enabled: true, name: 'Bee', version: '1.0' }, { id: 'c'.repeat(32), kind: 'unpacked', path: '/x', enabled: false, name: 'Sea' }] }));
    const P = { id: 'storep01', dir: pdir }, ses = {}, other = {};
    const registry = of(P), save = registry.save;
    try {
      for (const fail of [() => false, () => { throw Error('fixture'); }]) {
        registry.save = fail;
        assert.equal(setItem(P, B, { enabled: false, pinned: true }).error, 'save');
        assert.equal(remove(P, B).error, 'save');
        assert.equal(registry.find(B).enabled, true);
        assert.equal(registry.find(B).pinned, false);
      }
    } finally { registry.save = save; }
    { // §457: an update waiting for its Update is not loaded without it; a folder refused or switched off does not keep running
      const dir = path.join(pdir, 'versions'), root = path.join(dir, DIR, A), pick = v => path.basename(folderOf({ dir }, { id: A, kind: 'store', version: v }) || '');
      for (const v of ['1.9_0', '1.10_0', '.new-x']) fs.mkdirSync(path.join(root, v), { recursive: true });
      assert.deepEqual([pick('1.9'), pick('1.10'), pick('1.8'), pick('')], ['1.9_0', '1.10_0', '1.10_0', '1.10_0'], 'the version in the list, else the newest');
      assert.equal(folderOf({ dir }, { id: B, kind: 'store', version: '1.0' }), null);
      const running = new Map(), U = { id: 'unpack01', dir }, one = { extensions: { loadExtension: async from => { running.set(A, from); return { id: A }; }, removeExtension: id => running.delete(id) } };
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Folder', version: '1.0' }));
      sessions.set(one, { P: U, space: 'home', ext: {}, loaded: new Set(), holds: 0, waiting: new Set() });
      assert.equal((await loadUnpacked(U, dir)).ok, true); assert.deepEqual([...running], [[A, dir]], 'a new one runs');
      setItem(U, A, { enabled: false }); assert.equal(running.size, 0);
      assert.equal((await loadUnpacked(U, dir)).ok, true); assert.deepEqual([running.size, of(U).find(A).enabled], [0, false], 'switched off stays off');
      const list = of(U), keep = list.save; list.save = () => false; setItem(U, A, { enabled: true }); assert.equal(running.size, 0); list.save = keep; setItem(U, A, { enabled: true });
      list.save = () => false; fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Folder', version: '2.0' }));
      assert.equal((await loadUnpacked(U, dir)).error, 'save'); assert.deepEqual([running.size, list.find(A).version], [1, '1.0'], 'one in the list is loaded again, and what the list says stays');
      const twin = path.join(pdir, 'twin'), there = [], two = { extensions: { loadExtension: async from => { there[0] = from; return { id: A }; }, removeExtension() { there.length = 0; } } }; // a second folder with the same id, and another space
      fs.mkdirSync(twin); fs.copyFileSync(path.join(dir, 'manifest.json'), path.join(twin, 'manifest.json')); there[0] = dir;
      sessions.set(two, { P: U, space: 'work', ext: {}, loaded: new Set([A]), holds: 0, waiting: new Set() });
      assert.equal((await loadUnpacked(U, twin)).error, 'save'); assert.deepEqual([running.get(A), there[0], list.find(A).path], [dir, dir, dir], 'not saved: the folder the list names runs');
      list.save = keep; assert.equal((await loadUnpacked(U, twin)).ok, true); assert.deepEqual([running.get(A), there[0], list.find(A).path], [twin, twin, twin], 'saved: the new folder runs in every space');
      sessions.delete(two); list.save = () => false;
      for (const s of [one]) unloadFrom(s, A); list.items.length = 0;
      assert.equal((await loadUnpacked(U, dir)).error, 'save'); assert.deepEqual([running.size, list.items.length], [0, 0], 'a new one the list cannot take does not stay running'); list.save = keep;
      of(U).items.push(...Array.from({ length: MAX_ITEMS }, (_, i) => ({ id: [...(i + 1).toString(16).padStart(32, '0')].map(c => String.fromCharCode(97 + parseInt(c, 16))).join(''), kind: 'store', enabled: false })));
      assert.match((await loadUnpacked(U, dir)).message, /at most/); assert.equal(running.size, 0, 'refused at the limit');
      sessions.delete(one);
    }
    sessions.set(ses, { P, space: 'home', ext: null, loaded: new Set(), holds: 0, waiting: new Set() });
    let n = 0;
    const DETAIL = `${STORE_ORIGIN}/detail/x/${A}`, top = url => ({ url, parent: null, sent: [], send(ch, d) { this.sent.push([ch, d]); } });
    const tab = (session = ses, url = DETAIL) => { const wc = Object.assign(new EventEmitter(), { id: ++n, session, isDestroyed: () => false, mainFrame: top(url) }); tracked.set(wc.id, { wc, win: {}, P }); return wc; };
    const wc = tab(), tap = w => { storeTab(w).input = Date.now(); }; // a real click or key (watch() records them; e2e clicks for real)
    // origin gating: exact origin, top frame, watched tab of a space session; never a subdomain, a lookalike, http, a port, a frame
    assert.equal(storeFrame(wc, top(DETAIL)), P);
    assert.equal(storeFrame(wc, top(STORE_ORIGIN + ':443/')), P, 'the default port is the same origin');
    for (const u of [`https://x.chromewebstore.google.com/detail/x/${A}`, `https://chromewebstore.google.com.evil.test/detail/x/${A}`, `http://chromewebstore.google.com/detail/x/${A}`,
      `https://chromewebstore.google.com:8443/detail/x/${A}`, `https://evilchromewebstore.google.com/`, `https://chrome.google.com/webstore/detail/${A}`, 'about:blank', 'not a url'])
      assert.equal(storeFrame(wc, top(u)), null, u);
    assert.equal(storeFrame(wc, { url: DETAIL, parent: top('https://other.test/') }), null, 'a store frame inside another page');
    assert.equal(storeFrame(wc, { url: DETAIL, parent: top(DETAIL) }), null, 'a frame inside the store itself');
    assert.equal(storeFrame(tab(other), top(DETAIL)), null, 'a session without extensions (incognito, a twin, an isolated ghost)');
    const loose = Object.assign(new EventEmitter(), { id: 999, session: ses, isDestroyed: () => false });
    assert.equal(storeFrame(loose, top(DETAIL)), null, 'not a watched tab (a ghost working for the agent)');
    assert.equal(storeFrame(wc, null), null);
    // what it reports: store-installed items only (unpacked developer extensions stay private)
    let r = await storeCall(wc, top(DETAIL), 'list');
    assert.deepEqual(r.items.map(x => [x.id, x.enabled, x.installType]), [[B, true, 'normal']]);
    assert.deepEqual([(await storeCall(wc, top(DETAIL), 'status', { id: A })).status, (await storeCall(wc, top(DETAIL), 'status', { id: B })).status,
      (await storeCall(wc, top(DETAIL), 'status', { id: 'c'.repeat(32) })).status], ['installable', 'enabled', 'installable']);
    // ids: 32 letters a-p only
    for (const bad of ['A'.repeat(32), 'q'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), ' ' + 'a'.repeat(31), 42, null, { toString: () => A }])
      assert.equal((await storeCall(wc, top(DETAIL), 'install', { id: bad })).error, 'invalid_id', String(bad));
    assert.equal((await storeCall(wc, top('https://x.chromewebstore.google.com/'), 'list')).ok, false, 'a call from a refused frame');
    // the gesture: a real click or key in the tab within 5 s, used once
    assert.equal((await storeCall(wc, top(DETAIL), 'install', { id: A })).error, 'user_gesture_required');
    storeTab(wc).input = Date.now() - GESTURE_MS - 1;
    assert.equal((await storeCall(wc, top(DETAIL), 'install', { id: A })).error, 'user_gesture_required', 'too long ago');
    tap(wc); assert.equal((await storeCall(wc, top(DETAIL), 'install', { id: B })).error, 'invalid_id', 'another id than the page\'s');
    assert.equal((await storeCall(wc, top(DETAIL), 'install', { id: A })).error, 'user_gesture_required', 'that click was used');
    // one pending request per tab: removal waits on the card; a second click gets install_in_progress
    let answer; ctx = { forProfile: () => ({ prompt: (req, o) => new Promise(res => { answer = res; if (o && o.signal) o.signal.addEventListener('abort', () => res(req.safe)); }) }) };
    tap(wc); const first = storeCall(wc, top(DETAIL), 'uninstall', { id: B });
    await new Promise(res => setImmediate(res));
    tap(wc); assert.equal((await storeCall(wc, top(DETAIL), 'uninstall', { id: B })).error, 'install_in_progress');
    assert.equal((await storeCall(wc, top(DETAIL), 'status', { id: B })).status, 'enabled', 'reading never waits');
    answer('keep'); assert.deepEqual(await first, { ok: false, error: 'user_cancelled', message: 'User cancelled uninstall' });
    tap(wc); assert.equal((await storeCall(wc, top(DETAIL), 'uninstall', { id: A })).message, 'Not installed');
    // another tab is not held by this one's wait; a closed tab drops its card
    const wc2 = tab(); tap(wc2); const held = storeCall(wc2, top(DETAIL), 'uninstall', { id: B });
    await new Promise(res => setImmediate(res)); wc2.emit('destroyed');
    assert.deepEqual(await held, { ok: false, error: 'unknown_error', message: 'The page changed' });
    // at most 5 asks a minute per tab
    storeTab(wc).asks = [Date.now(), Date.now(), Date.now(), Date.now(), Date.now()];
    tap(wc); assert.match((await storeCall(wc, top(DETAIL), 'uninstall', { id: B })).message, /Too many/);
    storeTab(wc).asks = [Date.now() - 61000]; tap(wc); const later = storeCall(wc, top(DETAIL), 'uninstall', { id: B });
    await new Promise(res => setImmediate(res)); answer('keep'); assert.equal((await later).error, 'user_cancelled', 'older asks age out');
    // a request belongs to its document and item: leaving either closes the card and installs nothing
    const http = require('node:http'), pk = crx._pack(path.join(__dirname, 'test', 'fixtures', 'ext-basic')), SID = pk.id, SURL = `${STORE_ORIGIN}/detail/x/${SID}`;
    let onFetch = () => {}, fetched = 0, updates = '';
    const srv = http.createServer((req, res) => { fetched++; onFetch(); res.end(req.url === '/u' ? updates : pk.crx); });
    await new Promise(res => srv.listen(0, '127.0.0.1', res));
    store = { crx: () => `http://127.0.0.1:${srv.address().port}/x.crx`, update: () => `http://127.0.0.1:${srv.address().port}/u` };
    let asks = 0, closed = 0;
    ctx = { forProfile: () => ({ prompt: (req, o) => new Promise(res => { asks++; answer = res; if (o && o.signal) o.signal.addEventListener('abort', () => { closed++; res(req.safe); }); }) }) };
    const card = async () => { for (let i = 0; i < 200 && !answer; i++) await new Promise(res => setTimeout(res, 10)); const a = answer; answer = null; return a; };
    const noFiles = () => !fs.existsSync(path.join(pdir, DIR, SID));
    answer = null;
    r = await install(P, SID, ctx.forProfile(P), { signal: new AbortController().signal, ok: () => false });
    assert.ok(r.error === 'cancelled' && r.gone && fetched === 1 && asks === 0 && noFiles(), 'the page changed during the download: no card, no files');
    { // §457: a list that cannot be saved takes nothing in, and an update it cannot note is taken back
      ctx.extensionsChanged = () => {}; registry.save = () => false; const adding = install(P, SID, ctx.forProfile(P)); (await card())('add');
      assert.deepEqual([(await adding).error, registry.find(SID), noFiles()], ['save', null, true], 'not added: no entry, no files');
      const root = path.join(pdir, DIR, SID), ran = [], two = { extensions: { loadExtension: async dir => { ran.push(path.basename(dir)); return { id: SID }; }, removeExtension() {} } };
      fs.cpSync(path.join(__dirname, 'test', 'fixtures', 'ext-basic'), path.join(root, '0.1_0'), { recursive: true });
      const item = { id: SID, kind: 'store', enabled: true, pinned: false, name: 'Old', version: '0.1' }; registry.items.push(item);
      sessions.set(two, { P, space: 'home', ext: {}, loaded: new Set([SID]), holds: 0, waiting: new Set() });
      updates = `<app appid="${SID}"><updatecheck status="ok" codebase="http://127.0.0.1:${srv.address().port}/x.crx" version="1.0.0"/></app>`;
      const update = async () => [(await checkUpdates(P)).length, item.version, fs.readdirSync(root), ran.splice(0)];
      assert.deepEqual(await update(), [0, '0.1', ['0.1_0'], ['1.0.0_0', '0.1_0']], 'back to the version the list names');
      registry.save = save; assert.deepEqual(await update(), [1, '1.0.0', ['1.0.0_0'], ['1.0.0_0']]);
      registry.items.pop(); sessions.delete(two); fs.rmSync(root, { recursive: true, force: true }); fetched = 1; asks = 0;
    }
    const nav = (w, url, same) => w.emit('did-start-navigation', { url, isSameDocument: same, isMainFrame: true });
    const p1 = tab(ses, SURL);
    for (const [label, leave] of [['another document', w => nav(w, SURL, false)], ['another item in the same document', w => nav(w, DETAIL, true)],
      ['the renderer gone', w => w.emit('render-process-gone', {}, { reason: 'crashed' })]]) {
      tap(p1); storeTab(p1).asks = [];
      const req = storeCall(p1, p1.mainFrame, 'install', { id: SID }), c = await card();
      assert.ok(c, label + ': the card shows');
      nav(p1, SURL + '?hl=en', true); await new Promise(res => setTimeout(res, 20)); // the same item in the same document: it stays
      assert.equal(storeTab(p1).pending, true, label);
      const before = closed; leave(p1);
      assert.deepEqual(await req, { ok: false, error: 'unknown_error', message: 'The page changed' }, label);
      assert.ok(closed === before + 1 && noFiles() && !of(P).find(SID), label + ': its card closed, nothing installed');
    }
    tap(p1); storeTab(p1).asks = [];
    const late = storeCall(p1, p1.mainFrame, 'install', { id: SID }), lc = await card();
    p1.mainFrame.url = DETAIL; lc('add'); // the owner pressed Add, but the page shows another item by then (no event seen)
    assert.deepEqual(await late, { ok: false, error: 'unknown_error', message: 'The page changed' });
    assert.ok(noFiles() && !of(P).find(SID), 'checked again before installing');
    // the agent's Stop: during the download (no card at all) and while the card shows (it closes); nothing installs
    let ctl = new AbortController(); onFetch = () => ctl.abort(); asks = 0;
    await assert.rejects(agentInstall(P, SID, async () => true, ctl.signal), /stopped/);
    assert.ok(asks === 0 && noFiles(), 'a Stop during the download shows no card');
    ctl = new AbortController(); onFetch = () => {};
    const ag = agentInstall(P, SID, async () => true, ctl.signal); await card();
    const before = closed; ctl.abort();
    await assert.rejects(ag, /stopped/);
    assert.ok(closed === before + 1 && noFiles() && !of(P).find(SID), 'a Stop closes the card');
    srv.close(); store = null;
    // installs and removals reach every allowed store page, checked again as they are told
    const s1 = tab(), s2 = tab(), s3 = tab(other);
    assert.ok(storeAllowed(s1, s1.mainFrame) && storeAllowed(s2, s2.mainFrame) && !storeAllowed(s3, s3.mainFrame));
    s2.mainFrame.url = 'https://other.test/'; // left the store
    of(P).items.push({ id: SID, kind: 'store', enabled: true, pinned: false, name: 'New', version: '1.0.0' }); storeNotify(P);
    assert.deepEqual(s1.mainFrame.sent, [['epoch:store-event', { type: 'installed', item: { id: SID, name: 'New', version: '1.0.0', enabled: true, type: 'extension', installType: 'normal' } }]]);
    assert.ok(!s2.mainFrame.sent.length && !s3.mainFrame.sent.length && !storeDocs.has(s2.id), 'a page that left the store is told nothing and dropped');
    of(P).items.pop(); storeNotify(P); storeNotify(P);
    assert.deepEqual(s1.mainFrame.sent[1], ['epoch:store-event', { type: 'uninstalled', id: SID }]);
    assert.equal(s1.mainFrame.sent.length, 2, 'only changes are told');
    of(P).items.push({ id: 'd'.repeat(32), kind: 'unpacked', path: '/y', enabled: true, pinned: false, name: 'Dev', version: '0.1' }); storeNotify(P);
    of(P).items.pop(); storeNotify(P);
    assert.equal(s1.mainFrame.sent.length, 2, 'unpacked changes are never sent to store pages');
    // the agent's tool: an id or a store address; the owner's Yes before anything (the card is checked in e2e)
    let asked = 0; const no = async () => { asked++; return false; };
    await assert.rejects(agentInstall(P, 'https://evil.test/detail/x/' + A, no), /Chrome Web Store address/);
    await assert.rejects(agentInstall(P, 'ublock', no), /Chrome Web Store address/);
    assert.equal(await agentInstall(P, B, no), 'already installed');
    assert.equal(await agentInstall(P, DETAIL, no), null); assert.equal(await agentInstall(P, A, no), null);
    assert.equal(asked, 2, 'asked for the new id only');
    await assert.rejects(agentInstall({ ...P, incognito: true }, A, no), /not available/);
    ctx = null; sessions.delete(ses); fs.rmSync(pdir, { recursive: true, force: true });
    console.log('extensions.js self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
