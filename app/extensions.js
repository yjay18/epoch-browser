// Chrome extensions, per profile: installed from the Chrome Web Store (crx.js) or loaded unpacked, loaded into each of the
// profile's space sessions, with electron-chrome-extensions (MIT) for chrome.action, tabs and windows over Dot's tabs.
// OWNER: EXTENSIONS. Contract: ARCHITECTURE.md 31. Electron and the library are required inside functions, so
// `node extensions.js` runs the self-check under plain Node.
// Never in incognito (Electron cannot load an extension into an in-memory session), never in a ghost tab (a ghost on a
// space with extensions gets a cookie-seeded twin session instead), never in Dot's pages (default session, file:// URLs
// and dot-plugin:// are outside every extension's reach: no file access, no custom schemes).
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
const tracked = new Map();  // webContents id -> { wc, win, P }: every tab Dot showed in a space session
const quiet = new Set();    // webContents ids Dot itself is taking out of the extension system (no tab closes)
const icons = new Map();    // cache key -> data URL
const installing = new Set();
const errors = new Map();   // '<profile>/<id>' -> why it did not load (memory only)

// ---- the per-profile list: Profiles/<id>/extensions.json ----
/** One item: {id, kind: 'store'|'unpacked', path?: string (unpacked), enabled, pinned, name, version}. Bad entries drop. */
function clean(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || !crx.ID_RE.test(x.id) || out.some(y => y.id === x.id) || out.length >= MAX_ITEMS) continue;
    if (x.kind !== 'store' && !(x.kind === 'unpacked' && typeof x.path === 'string' && path.isAbsolute(x.path))) continue;
    out.push({ id: x.id, kind: x.kind, ...(x.kind === 'unpacked' ? { path: x.path } : {}), enabled: x.enabled !== false, pinned: x.pinned === true,
      name: typeof x.name === 'string' ? x.name.slice(0, 80) : x.id, version: typeof x.version === 'string' ? x.version.slice(0, 40) : '' });
  }
  return out;
}
function create(c) {
  const P = c.profile, dir = c.dir || P.dir, file = path.join(dir, FILE), data = readJson(file, 256 * 1024);
  const items = clean(data && data.v === 1 ? data.items : []);
  return { P, dir, items, save() { writePrivate(file, JSON.stringify({ v: 1, items })); }, find: id => items.find(x => x.id === id) || null };
}
const of = profiles.scoped(create, { incognito: 'base' });

/** The folder an item loads from: an unpacked folder as the owner picked it; a store package's newest <version>_0. */
function folderOf(reg, it) {
  if (it.kind === 'unpacked') return it.path;
  const root = path.join(reg.dir, DIR, it.id);
  let best = null;
  try { for (const d of fs.readdirSync(root)) if (/^\d+(\.\d+){0,3}_0$/.test(d) && (!best || crx.newer(d.slice(0, -2), best.slice(0, -2)))) best = d; } catch {}
  return best ? path.join(root, best) : null;
}
/** manifest.json of a folder, or null. Localised names (__MSG_x__) come from _locales/<default>/messages.json. */
function manifestOf(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    if (!m || typeof m !== 'object') return null;
    const msg = s => {
      const k = typeof s === 'string' && /^__MSG_(\w+)__$/.exec(s);
      if (!k || typeof m.default_locale !== 'string' || !/^[\w-]{1,20}$/.test(m.default_locale)) return s;
      try { const t = JSON.parse(fs.readFileSync(path.join(dir, '_locales', m.default_locale, 'messages.json'), 'utf8')); const e = Object.entries(t).find(([n]) => n.toLowerCase() === k[1].toLowerCase()); return e ? e[1].message : s; } catch { return s; }
    };
    return { ...m, name: String(msg(m.name) || '').slice(0, 80), description: String(msg(m.description) || '').slice(0, 300) };
  } catch { return null; }
}
const optionsOf = m => (m && (m.options_ui && typeof m.options_ui.page === 'string' ? m.options_ui.page : typeof m.options_page === 'string' ? m.options_page : null)) || null;
const actionOf = m => !!(m && (m.action || m.browser_action));
/** A short, plain line about what the extension can reach (the install card). */
function reachOf(m) {
  const pats = [...(m.host_permissions || []), ...(m.manifest_version === 2 ? (m.permissions || []).filter(p => /[:/*]/.test(p)) : []),
    ...(m.content_scripts || []).flatMap(c => c.matches || [])].filter(p => typeof p === 'string');
  if (pats.some(p => p === '<all_urls>' || /^(\*|https?):\/\/\*\//.test(p))) return 'it can read and change everything on every site';
  const hosts = new Set(pats.map(p => (/^[^:]+:\/\/([^/]+)/.exec(p) || [])[1]).filter(Boolean));
  return hosts.size ? `it can read and change ${[...hosts].slice(0, 3).join(', ')}${hosts.size > 3 ? ` and ${hosts.size - 3} more` : ''}` : 'it needs no access to sites';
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
    selectTab: wc => { const m = tabsMod().managerOf(wc), id = m && m.idOf(wc); if (id != null && m.activeId() !== id) m.activate(id); },
    removeTab: wc => { if (quiet.has(wc.id) || wc.isDestroyed()) return; const m = tabsMod().managerOf(wc), id = m && m.idOf(wc); if (id != null) m.close(id); },
    createWindow: async d => (await openTab(s, { url: [].concat(d && d.url || [])[0], active: true }))[1], // a tab in the current window
    removeWindow: () => {}, // an extension never closes a Dot window
    assignTabDetails: (d, wc) => tabDetails(d, wc),
    requestPermissions: async () => false // optional permissions asked at run time are declined (31.6)
  });
  // native messaging would start programs registered for Chrome on this Mac: refused for every extension
  for (const n of ['runtime.connectNative', 'runtime.sendNativeMessage']) ext.ctx.router.handle(n, () => { throw new Error('native messaging is not available in Dot'); });
  ext.on('browser-action-popup-created', p => {
    lastPopup = p;
    if (isTestCtx()) p.show = function () { this.hidden = false; }; // a test never shows a window
  });
  // the library tells its observers (the bar) when a badge, title, icon or pop-up changes
  ext.api.browserAction.observers.add({ isDestroyed: () => false, send: () => barSoon(s.P) });
  for (const t of tracked.values()) if (!t.wc.isDestroyed() && t.wc.session === ses) ext.addTab(t.wc, t.win);
  return ext;
}

/** chrome.tabs.create / windows.create: a tab in this session's space, in the given window or P's current one. */
async function openTab(s, d = {}) {
  const T = tabsMod(), url = typeof d.url === 'string' ? d.url : undefined;
  const ses = [...sessions].find(([, x]) => x === s)?.[0];
  if (url && !(/^https?:/i.test(url) && T.isAllowedUrl(url)) && !extPage(url, ses)) throw new Error('Dot opens only web pages and an extension\'s own pages');
  let m = null;
  if (Number.isInteger(d.windowId)) for (const t of tracked.values()) if (t.P.id === s.P.id && t.win && !t.win.isDestroyed() && t.win.id === d.windowId) { m = T.managerOf(t.wc); if (m) break; }
  m = m || T.of(s.P);
  if (!m) throw new Error('no window');
  const id = m.create({ url, space: m.spaces.has(s.space) ? s.space : undefined, activate: d.active !== false });
  const wc = m.wcOf(id), t = wc && tracked.get(wc.id);
  if (!wc || !t) throw new Error('the tab did not open');
  return [wc, t.win];
}
const extPage = (url, ses) => { const x = /^chrome-extension:\/\/([a-p]{32})\//.exec(String(url)); return !!x && !!ses && !!ses.extensions.getExtension(x[1]); };

/** chrome.tabs details from Dot's tab: its place in the strip, pin, mute; the start page reads as a new tab page. */
function tabDetails(d, wc) {
  const T = tabsMod(), m = T.managerOf(wc), id = m && m.idOf(wc);
  if (id == null) return;
  const sp = m.spaceOf(id), list = (m.listAll().spaces[sp] || { tabs: [] }).tabs, i = list.findIndex(t => t.id === id), st = list[i];
  if (!st) return;
  d.index = i; d.pinned = !!st.pinned; d.mutedInfo = { muted: !!st.muted };
  if (st.isHome) { d.url = 'chrome://newtab/'; d.title = 'New Tab'; d.favIconUrl = undefined; }
}

/** Loads one item into one session (the library's instance first, so the action's state is there from the start). */
async function loadInto(ses, P, it, reg) {
  const s = sessions.get(ses), dir = folderOf(reg, it);
  if (!s || !dir || s.loaded.has(it.id)) return;
  libOf(ses);
  try {
    const e = await ses.extensions.loadExtension(dir, { allowFileAccess: false });
    if (e.id !== it.id) { ses.extensions.removeExtension(e.id); throw new Error('the folder\'s id changed'); }
    s.loaded.add(it.id); errors.delete(P.id + '/' + it.id);
    if (e.manifest && e.manifest.background && e.manifest.background.service_worker) ses.serviceWorkers.startWorkerForScope(`chrome-extension://${e.id}/`).catch(() => {});
  } catch (e) { errors.set(P.id + '/' + it.id, String(e && e.message || e).slice(0, 200)); }
}
function unloadFrom(ses, id) {
  const s = sessions.get(ses);
  if (!s || !s.loaded.has(id)) return;
  s.loaded.delete(id);
  try { ses.extensions.removeExtension(id); } catch {}
}
const sessionsOf = P => [...sessions].filter(([, s]) => s.P.id === P.id).map(([ses]) => ses);
async function loadEverywhere(P, it) { const reg = of(P); await Promise.all(sessionsOf(P).map(ses => loadInto(ses, P, it, reg))); barSoon(P); }

/** spaces.onSession: every space session of a saved profile gets that profile's enabled extensions. Never incognito. */
function onSession(ses, space, P) {
  if (!P || P.incognito || sessions.has(ses)) return;
  sessions.set(ses, { P, space, ext: null, loaded: new Set() });
  let reg; try { reg = of(P); } catch { return; }
  for (const it of reg.items) if (it.enabled) loadInto(ses, P, it, reg);
}
/** True when ses has an extension loaded: a ghost tab must not use it (ghost.js asks before it opens one). */
const inSession = ses => !!sessions.get(ses)?.loaded.size;

/**
 * A ghost tab's session for a space whose session has extensions: an in-memory twin seeded with the space's cookies,
 * whose own cookie changes go back to the space (a sign-in the agent makes carries over). Site storage does not (31.4).
 * @returns {{ses, ready: Promise<void>, dispose: () => void}}
 */
function ghostTwin(spaceSes) {
  const { session } = require('electron'), ses = session.fromPartition('ghost-x-' + crypto.randomUUID());
  const urlOf = c => `http${c.secure ? 's' : ''}://${String(c.domain || '').replace(/^\./, '')}${c.path || '/'}`;
  const copy = (c, to) => to.cookies.set({ url: urlOf(c), name: c.name, value: c.value, ...(c.hostOnly ? {} : { domain: c.domain }), path: c.path,
    secure: c.secure, httpOnly: c.httpOnly, ...(c.session ? {} : { expirationDate: c.expirationDate }), ...(c.sameSite ? { sameSite: c.sameSite } : {}) }).catch(() => {});
  const ready = spaceSes.cookies.get({}).then(list => Promise.all(list.map(c => copy(c, ses)))).then(() => {}, () => {});
  const back = (_e, c, _cause, removed) => { if (removed) spaceSes.cookies.remove(urlOf(c), c.name).catch(() => {}); else copy(c, spaceSes); };
  ses.cookies.on('changed', back);
  return { ses, ready, dispose: () => { ses.cookies.removeListener('changed', back); ses.clearStorageData().catch(() => {}); } };
}

// ---- tabs (main's onWebContents and onActive hooks) ----
/** Every tab's WebContents (create, a renderer swap, a moved or adopted view): known to the extensions of its session. */
function watch(P, _tabId, wc, win) {
  if (!wc || wc.isDestroyed() || !win) return;
  const was = tracked.get(wc.id), s = sessions.get(wc.session);
  tracked.set(wc.id, { wc, win, P });
  if (!was) wc.once('destroyed', () => { tracked.delete(wc.id); quiet.delete(wc.id); });
  if (!s || !s.ext) return;
  if (was && was.win !== win) { quiet.add(wc.id); try { s.ext.removeTab(wc); } finally { quiet.delete(wc.id); } } // moved to another window
  s.ext.addTab(wc, win);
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
/** extensions:update to P's current window bar and its settings page, at most every 100 ms. */
function barSoon(P) {
  if (!ctx || !P || P.incognito || barTimers.has(P.id)) return;
  barTimers.set(P.id, setTimeout(async () => {
    barTimers.delete(P.id);
    try { const pc = ctx.forProfile(P), st = await barState(P, tabsMod().of(P)); pc.send('extensions:update', st); pc.sendInternal('extensions:update', st); } catch {}
  }, 100));
}

// ---- actions ----
/** The toolbar button (or the menu's Open): the pop-up, anchored under rect (window pixels), or the extension's onClicked. */
function activate(P, m, id, rect) {
  const wc = m && m.activeId() != null ? m.wcOf(m.activeId()) : null, s = wc && sessions.get(wc.session);
  if (!s || !s.ext || !s.loaded.has(id)) return GONE;
  if (!tracked.has(wc.id)) return { ok: false, error: 'no-page', message: 'extensions do not run on this page' };
  s.ext.api.browserAction.activateClick({ eventType: 'click', extensionId: id, tabId: wc.id, anchorRect: rect });
  return { ok: true };
}
/** Opens the extension's options page as a tab of the current space. */
function options(P, m, id) {
  const it = of(P).find(id), mf = it && manifestOf(folderOf(of(P), it)), page = optionsOf(mf);
  if (!it || !it.enabled || !page || !m) return GONE;
  return { ok: true, id: m.create({ url: `chrome-extension://${id}/${page.replace(/^\//, '')}` }) };
}
function setItem(P, id, { enabled, pinned } = {}) {
  const reg = of(P), it = reg.find(id);
  if (!it) return GONE;
  if (typeof pinned === 'boolean') it.pinned = pinned;
  if (typeof enabled === 'boolean' && enabled !== it.enabled) {
    it.enabled = enabled;
    if (enabled) loadEverywhere(P, it); else for (const ses of sessionsOf(P)) unloadFrom(ses, id);
  }
  reg.save(); barSoon(P);
  return { ok: true };
}
function remove(P, id) {
  const reg = of(P), i = reg.items.findIndex(x => x.id === id);
  if (i < 0) return GONE;
  const [it] = reg.items.splice(i, 1);
  for (const ses of sessionsOf(P)) unloadFrom(ses, id);
  reg.save();
  if (it.kind === 'store') fs.rmSync(path.join(reg.dir, DIR, id), { recursive: true, force: true }); // Dot's own copy; an unpacked folder stays
  errors.delete(P.id + '/' + id); barSoon(P);
  return { ok: true };
}
/** Adds a loaded item to the list (or refreshes its name and version) and loads it in every space session. */
async function add(P, entry) {
  const reg = of(P), was = reg.find(entry.id);
  if (!was && reg.items.length >= MAX_ITEMS) return { ok: false, error: 'bad-input', message: `a profile has at most ${MAX_ITEMS} extensions` };
  const it = was || { id: entry.id, kind: entry.kind, enabled: true, pinned: false };
  Object.assign(it, { kind: entry.kind, name: entry.name, version: entry.version, ...(entry.path ? { path: entry.path } : {}) });
  if (!was) reg.items.push(it);
  reg.save();
  await loadEverywhere(P, it);
  const err = errors.get(P.id + '/' + it.id);
  return err ? { ok: false, error: 'internal', message: err, id: it.id } : { ok: true, id: it.id, name: it.name };
}

/** Load unpacked: the folder stays where it is; its id is the one Electron gives that folder. Loading it again reloads it. */
async function loadUnpacked(P, dir) {
  const mf = manifestOf(dir);
  if (!mf || !mf.name || !mf.version || ![2, 3].includes(mf.manifest_version)) return { ok: false, error: 'bad-input', message: 'that folder has no usable manifest.json' };
  const sp = require('./spaces').of(P), ses = sessionsOf(P)[0] || sp.sessionFor(sp.defaultId());
  const same = of(P).items.find(x => x.kind === 'unpacked' && x.path === dir);
  if (same) for (const s of sessionsOf(P)) unloadFrom(s, same.id);
  libOf(ses);
  let e;
  try { e = await ses.extensions.loadExtension(dir, { allowFileAccess: false }); }
  catch (err) { return { ok: false, error: 'bad-input', message: String(err && err.message || err).slice(0, 200) }; }
  const taken = of(P).find(e.id);
  if (taken && taken.kind !== 'unpacked') return { ok: false, error: 'bad-input', message: 'that extension is installed from the store' };
  sessions.get(ses).loaded.add(e.id);
  return add(P, { id: e.id, kind: 'unpacked', path: dir, name: mf.name, version: String(mf.version) });
}

/** A verified store package -> <Extensions>/<id>/<version>_0 with the store's key in its manifest (keeps the id). */
function unpackStore(reg, pkg) {
  const root = path.join(reg.dir, DIR, pkg.id), tmp = path.join(root, '.new-' + crypto.randomUUID());
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    crx.unzip(pkg.zip, tmp);
    const raw = JSON.parse(fs.readFileSync(path.join(tmp, 'manifest.json'), 'utf8'));
    raw.key = pkg.key;
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(raw, null, 2));
    const mf = manifestOf(tmp);
    if (!mf || !mf.name || typeof raw.version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(raw.version) || ![2, 3].includes(raw.manifest_version)) throw new Error('the package has no usable manifest');
    const dest = path.join(root, raw.version + '_0');
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
    return { dir: dest, manifest: mf, version: raw.version };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
const crxUrl = id => (store ? store.crx(id) : crx.crxUrl(id));
const updUrl = (id, v) => (store ? store.update(id, v) : crx.updateUrl(id, v));

/** Add to Dot on a store page: download, check the signature against the id, ask in the bar, then install. */
async function install(P, id, pc) {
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
    unpacked = unpackStore(reg, pkg);
    const mf = unpacked.manifest;
    const ok = await pc.prompt({ kind: 'extension', origin: mf.name, text: `add to Dot? ${reachOf(mf).replace(/^i/, 'I')}`, choices: [{ id: 'add', label: 'Add' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
    if (ok !== 'add') { fs.rmSync(path.join(reg.dir, DIR, id), { recursive: true, force: true }); return { ok: false, error: 'cancelled' }; }
    return await add(P, { id, kind: 'store', name: mf.name, version: unpacked.version });
  } catch (e) { return { ok: false, error: 'internal', message: String(e.message).slice(0, 200) }; }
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
      const old = folderOf(reg, it), u = unpackStore(reg, pkg);
      it.version = u.version; it.name = u.manifest.name; reg.save();
      if (it.enabled) for (const ses of sessionsOf(P)) { if (sessions.get(ses).loaded.has(it.id)) { unloadFrom(ses, it.id); await loadInto(ses, P, it, reg); } }
      if (old && old !== u.dir) fs.rmSync(old, { recursive: true, force: true });
      done.push({ id: it.id, version: u.version });
    } catch {}
  }
  if (done.length) barSoon(P);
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
async function askRemove(P, it, pc) {
  const r = await pc.prompt({ kind: 'extension', origin: it.name, text: 'remove from Dot?', choices: [{ id: 'remove', label: 'Remove' }, { id: 'keep', label: 'Keep' }], safe: 'keep' });
  return r === 'remove' ? remove(P, it.id) : { ok: false, error: 'cancelled' };
}
function openSettings(m) {
  const id = m.openSettings(), wc = m.wcOf(id);
  if (!wc) return;
  const go = () => wc.executeJavaScript(`location.hash = '#extensions'`).catch(() => {});
  if (wc.isLoading() || !wc.getURL()) wc.once('did-finish-load', go); else go();
}

/** Settings › Extensions rows. */
function listOf(P) {
  const reg = of(P);
  return { ok: true, items: reg.items.map(it => {
    const dir = folderOf(reg, it), mf = dir && manifestOf(dir), err = errors.get(P.id + '/' + it.id);
    if (!it.icon && dir) it.icon = fileIcon(dir, mf); // memory only (never saved)
    return { id: it.id, name: it.name, version: it.version, kind: it.kind, enabled: it.enabled, pinned: it.pinned, icon: it.icon || '',
      description: mf ? mf.description : '', options: !!optionsOf(mf), action: actionOf(mf), ...(err ? { error: err } : {}), ...(dir ? {} : { error: 'its files are missing' }) };
  }) };
}

// ---- IPC (31.7) ----
const rectOf = (r, W) => {
  const n = v => (Number.isFinite(v) ? Math.round(v) : NaN), x = { x: n(r && r.x), y: n(r && r.y), width: n(r && r.width), height: n(r && r.height) };
  if (Object.values(x).some(v => !Number.isFinite(v) || Math.abs(v) > 100000) || x.width < 0 || x.height < 0) return null;
  const b = W && W.shellView ? W.shellView.getBounds() : { x: 0, y: 0 }; // shell pixels -> window content pixels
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
  c.handle('extensions:bar', (_p, meta) => barState(meta.profile, T.of(meta.profile)));
  c.handle('extensions:list', (_p, meta) => listOf(meta.profile), ['settings', 'shell']);
  c.handle('extensions:set', (p, meta) => (id(p) ? setItem(meta.profile, p.id, { enabled: typeof p.enabled === 'boolean' ? p.enabled : undefined, pinned: typeof p.pinned === 'boolean' ? p.pinned : undefined }) : BAD), ['settings', 'shell']);
  c.handle('extensions:remove', (p, meta) => (id(p) && p.confirmed === true ? remove(meta.profile, p.id) : BAD), 'settings');
  c.handle('extensions:options', (p, meta) => (id(p) ? options(meta.profile, T.of(meta.profile), p.id) : BAD), ['settings', 'shell']);
  c.handle('extensions:activate', (p, meta) => { const r = rectOf(p.rect, meta.W); return id(p) && r ? activate(meta.profile, T.of(meta.profile), p.id, r) : BAD; });
  c.handle('extensions:menu', (p, meta) => {
    const r = rectOf(p.rect, meta.W), m = T.of(meta.profile);
    if (!r) return BAD;
    if (!m) return { ok: false, error: 'no-tab' };
    show(menuItems(meta.profile, m, r, meta.ctx), meta);
    return { ok: true };
  });
  c.handle('extensions:install', (p, meta) => (id(p) ? install(meta.profile, p.id, meta.ctx) : BAD));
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
  // the store's updates: a minute after launch, then daily while Dot is open (never in a test unless _setStore was called)
  if (!c.isTest) {
    const run = () => { for (const P of new Set([...sessions.values()].map(s => s.P))) checkUpdates(P).catch(() => {}); };
    setTimeout(run, FIRST_CHECK_MS).unref?.(); setInterval(run, DAY).unref?.();
  }
}

/** Tests: fn(template, win) instead of a real menu (null: the real one; under ctx.isTest the default records). */
function _setPopup(fn) { popup = typeof fn === 'function' ? fn : null; }
function _setPicker(fn) { picker = typeof fn === 'function' ? fn : null; }
/** Tests: {crx(id) -> url, update(id, version) -> url} on 127.0.0.1, or null for Google's update service. */
function _setStore(s) { store = s && typeof s.crx === 'function' && typeof s.update === 'function' ? s : null; }

module.exports = { register, watch, activated, inSession, ghostTwin, barState, checkUpdates, storeIdOf: crx.storeIdOf, reachOf, clean,
  _setPopup, _setPicker, _setStore, _lastMenu: () => lastMenu, _lastPopup: () => lastPopup, _sessions: () => sessions, of };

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
  assert.deepEqual(clean([{ id: B, kind: 'store' }])[0], { id: B, kind: 'store', enabled: true, pinned: false, name: B, version: '' }, 'defaults: on, not pinned');
  assert.equal(reachOf({ manifest_version: 3, host_permissions: ['<all_urls>'] }), 'it can read and change everything on every site');
  assert.equal(reachOf({ manifest_version: 3, content_scripts: [{ matches: ['https://*/*'] }] }), 'it can read and change everything on every site');
  assert.equal(reachOf({ manifest_version: 3, host_permissions: ['https://a.com/*', 'https://b.com/*'] }), 'it can read and change a.com, b.com');
  assert.equal(reachOf({ manifest_version: 3, permissions: ['storage'] }), 'it needs no access to sites');
  assert.equal(reachOf({ manifest_version: 2, permissions: ['tabs', 'http://*/*'] }), 'it can read and change everything on every site');
  assert.equal(color([255, 106, 43, 255]), '#ff6a2b'); assert.equal(color('#abc'), '#abc');
  for (const c of ['red', 'url(x)', '#12345', [1, 2], null]) assert.equal(color(c), null, String(c));
  const mf = manifestOf(path.join(__dirname, 'test', 'fixtures', 'ext-basic'));
  assert.ok(mf.name === 'Dot test extension' && optionsOf(mf) === 'options.html' && actionOf(mf));
  assert.equal(manifestOf(path.join(__dirname, 'nope')), null);
  assert.equal(crx.storeIdOf('https://chromewebstore.google.com/detail/x/' + A), A);
  console.log('extensions.js self-check ok');
}
