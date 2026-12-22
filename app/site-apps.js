// Owner-installed site windows. They never enter the tab, agent or MCP registries.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const settings = require('./settings-store'), profiles = require('./profiles'), icons = require('./pages/panel-presets');
const plist = () => require(require('./paths').PACKAGED ? path.join(process.resourcesPath, 'site-app-libs/node_modules/plist') : 'plist');
const BAD = { ok: false, error: 'bad-input' }, live = new Map(), cleaned = new Set();
const validId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const fromArgv = argv => { if (process.platform === 'win32') return null; const id = (Array.isArray(argv) && argv.find(a => typeof a === 'string' && a.startsWith('--site-app=')) || '').slice(11); return validId(id) ? id : null; };
const validName = name => typeof name === 'string' && name === name.trim() && name.length > 0 && name.length <= 40 && !/[\x00-\x1f\x7f/\\:]/.test(name) && name !== '.' && name !== '..';
function webUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\x00-\x20\x7f]/.test(raw)) return null;
  try { const u = new URL(raw); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : null; } catch { return null; }
}
function validate(value) {
  if (!Array.isArray(value) || value.length > 40) throw new Error('At most 40 apps');
  const ids = new Set(), names = new Set();
  return value.map(a => {
    if (!a || !validId(a.id) || ids.has(a.id) || !validName(a.name) || names.has(a.name.toLowerCase()) || !webUrl(a.url) || !icons.validIcon(a.icon) || (a.color !== undefined && !/^#[a-f0-9]{6}$/i.test(a.color))) throw new Error('Invalid app');
    ids.add(a.id); names.add(a.name.toLowerCase());
    return { id: a.id, name: a.name, url: webUrl(a.url), icon: { kind: a.icon.kind, value: a.icon.value }, ...(a.color ? { color: a.color } : {}) };
  });
}
const partition = (P, id) => { if (!validId(id) || !/^(?:default|[a-z0-9]{8})$/.test(P.id)) throw new Error('Invalid app id'); return `persist:site-app-${P.id}-${id}`; };
let ctx;
const basePath = () => ctx.siteAppsDir || (ctx.isTest ? path.join(ctx.root, 'Applications', 'Epoch Apps') : path.join(require('node:os').homedir(), 'Applications', 'Epoch Apps'));
// Profile suffixes avoid collisions between equally named apps in different profiles.
const bundlePath = (P, a) => { partition(P, a.id); if (!validName(a.name)) throw new Error('Invalid app name'); return path.join(basePath(), `${a.name}${P.id === 'default' ? '' : ' (' + P.id + ')'}.app`); };
function writeLauncher(P, a, png) {
  if (!validId(a.id) || !validName(a.name) || !Buffer.isBuffer(png) || png.length > 256 * 1024 || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Invalid app icon');
  fs.mkdirSync(basePath(), { recursive: true });
  const dest = bundlePath(P, a);
  if (fs.existsSync(dest)) throw new Error('An app with this name already exists');
  const tmp = fs.mkdtempSync(path.join(basePath(), '.install-'));
  try {
    fs.mkdirSync(path.join(tmp, 'Contents', 'MacOS'), { recursive: true }); fs.mkdirSync(path.join(tmp, 'Contents', 'Resources'));
    fs.writeFileSync(path.join(tmp, 'Contents', 'Info.plist'), plist().build({ CFBundleName: a.name, CFBundleDisplayName: a.name, CFBundleIdentifier: `com.yuuv.epochbrowser.site.${P.id}.${a.id}`, CFBundleVersion: '1', CFBundlePackageType: 'APPL', CFBundleExecutable: 'launch', CFBundleIconFile: 'icon.png' }), { mode: 0o600 });
    fs.writeFileSync(path.join(tmp, 'Contents', 'Resources', 'icon.png'), png, { mode: 0o600 });
    fs.writeFileSync(path.join(tmp, 'Contents', 'MacOS', 'launch'), `#!/bin/sh\nexec /usr/bin/open -n -b com.yuuv.epochbrowser --args --site-app=${a.id} --profile=${P.id}\n`, { mode: 0o755 });
    fs.renameSync(tmp, dest);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return dest;
}
function ownedBundle(P, a) {
  const dest = bundlePath(P, a);
  if (!fs.existsSync(dest)) return null;
  if (fs.lstatSync(dest).isSymbolicLink()) throw new Error('Invalid app launcher');
  let info; try { info = plist().parse(fs.readFileSync(path.join(dest, 'Contents', 'Info.plist'), 'utf8')); } catch { return null; } // damaged: leave it, never block uninstall
  if (info.CFBundleIdentifier !== `com.yuuv.epochbrowser.site.${P.id}.${a.id}`) throw new Error('This launcher belongs to another app');
  return dest;
}
function edit(W, p) {
  if (!W || W.profile.incognito) return BAD;
  const t = Object.values(W.tabs.listAll().spaces).flatMap(s => s.tabs).find(t => t.id === p.tabId);
  if (!t || t.url !== p.url || t.internal || t.isHome || !webUrl(t.url)) return BAD;
  const icon = icons.validIcon({ kind: 'favicon', value: t.favicon }) ? { kind: 'favicon', value: t.favicon } : { kind: 'glyph', value: 'globe' };
  W.siteAppEdit = { tabId: t.id, url: t.url };
  W.shellView.webContents.send('site-apps:edit', { siteApp: true, panel: { name: (t.title || new URL(t.url).hostname).replace(/[\x00-\x1f\x7f/\\:]/g, '').trim().slice(0, 40) || 'Site app', url: t.url, icon }, favicon: icon.kind === 'favicon' ? icon.value : '' });
  return { ok: true };
}
async function install(W, p) {
  if (!W || W.profile.incognito || !W.siteAppEdit) return BAD;
  const draft = W.siteAppEdit, t = Object.values(W.tabs.listAll().spaces).flatMap(s => s.tabs).find(t => t.id === draft.tabId);
  if (!t || t.url !== draft.url || !validName(p.name) || !icons.validIcon(p.icon) || typeof p.png !== 'string' || p.png.length > 350000 || !/^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(p.png)) return BAD;
  const a = { id: require('node:crypto').randomUUID().replaceAll('-', ''), name: p.name, url: draft.url, icon: p.icon, ...(p.color ? { color: p.color } : {}) };
  const store = settings.of(W.profile), before = store.get('siteApps');
  try { validate([...before, a]); } catch { return BAD; }
  const image = require('electron').nativeImage.createFromDataURL(p.png);
  if (image.isEmpty() || image.getSize().width > 512 || image.getSize().height > 512) return BAD;
  const dest = writeLauncher(W.profile, a, image.toPNG());
  let result;
  try { result = store.set('siteApps', [...before, a]); } catch (e) { fs.rmSync(dest, { recursive: true, force: true }); throw e; }
  if (!result.ok) { fs.rmSync(dest, { recursive: true, force: true }); return result; }
  delete W.siteAppEdit; open(W.profile, a.id); return { ok: true, id: a.id };
}
function open(P, id) {
  if (process.platform === 'win32') return { ok: false, error: 'unsupported' };
  if (!P || P.incognito || !profiles.isUnlocked(P) || !validId(id)) return BAD;
  const a = settings.of(P).get('siteApps').find(a => a.id === id);
  if (!a) return BAD;
  if(require('./focus').blocks(P,a.url))return {ok:false,error:'focus',message:'End focus to open this app'};
  const key = P.id + ':' + id, old = live.get(key);
  if (old) { if (!ctx.isTest) old.win.focus(); return { ok: true }; }
  const { BaseWindow, WebContentsView } = require('electron');
  const win = new BaseWindow({ width: 1000, height: 760, minWidth: 460, minHeight: 320, title: a.name, show: !ctx.isTest, fullscreenable: !ctx.isTest, ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 16 } } : {}), backgroundColor: '#09090a' });
  const ses = require('./spaces').of(P).sessionFor(require('./spaces').of(P).defaultId());
  const prefs = { sandbox: true, contextIsolation: true, nodeIntegration: false, ...(ctx.isTest ? { offscreen: { deviceScaleFactor: 2 } } : {}) };
  const view = new WebContentsView({ webPreferences: { ...prefs, ...require('./tabs').tabPrefs(), session: ses } });
  const chrome = new WebContentsView({ webPreferences: { ...prefs, preload: path.join(__dirname, 'preload-site-app.js') } });
  const wc = view.webContents, bar = chrome.webContents, record = { win, view, chrome, profile: P, app: a, session: ses };
  live.set(key, record); profiles.tag(wc, P); profiles.tag(bar, P); require('./looks').attach(bar, P, 'shell');
  wc.on('did-start-navigation', (e, url, inPlace, mainFrame) => {
    require('./first-web-page').observe(e.url ?? url, e.isMainFrame ?? mainFrame, e.isSameDocument ?? inPlace);
  });
  require('./safe-browsing').watch(P, wc); const off = require('./blocker').watch(P, null, wc);
  const normal = url => { if (!webUrl(url)) return; ctx.openBrowser(P).tabs.create({ url }); };
  // Same registrable site stays in the app (app.example.com <-> example.com, www). Server redirects are not checked, so
  // sign-in round trips through another site use the profile's shared session.
  // §211: sign-in pages (Google, Apple, Microsoft, Okta, …) stay in the app, so a multi-step sign-in finishes there
  const signIn = require('./blocker').AUTH_SITES.map(p => { const i = p.indexOf('/'); return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i)]; });
  const { siteOf } = require('./agent'), home = siteOf(a.url), inApp = u => !!webUrl(u) && (siteOf(u) === home || require('./blocker').isAuth(u, signIn));
  const focusGuard=(e,url)=>{if(e.isMainFrame!==false&&require('./focus').blocks(P,e.url||url)){e.preventDefault();record.focusTarget=e.url||url;record.focusHidden=true;wc.stop();win.hide();return true;}return false;};
  const guard = (e, url) => { const u = e.url || url;if(focusGuard(e,url))return;if (e.isMainFrame !== false && !inApp(u)) { e.preventDefault(); normal(u); } };
  wc.on('will-navigate', guard);wc.on('will-redirect',focusGuard); wc.setWindowOpenHandler(({ url }) => { if(require('./focus').blocks(P,url))return {action:'deny'};if (inApp(url)) wc.loadURL(url).catch(() => {}); else normal(url); return { action: 'deny' }; });
  bar.on('will-navigate', e => e.preventDefault()); bar.on('will-redirect', e => e.preventDefault()); bar.setWindowOpenHandler(() => ({ action: 'deny' }));
  const update = () => { if (!bar.isDestroyed()) bar.send('site-app:state', { host: shownHost(wc, a), back: wc.navigationHistory.canGoBack(), name: record.app.name }); }; // §211: where it is now
  bar.on('did-finish-load', update); wc.on('did-navigate', update); wc.on('did-navigate-in-page', update);
  win.contentView.addChildView(view); win.contentView.addChildView(chrome);
  const layout = () => { const [width, height] = win.getContentSize(); chrome.setBounds({ x: 0, y: 0, width, height: 48 }); view.setBounds({ x: 0, y: 48, width, height: Math.max(0, height - 48) }); };
  win.on('resize', layout); layout();
  // §447: a page the owner used may ask before its window closes
  const leave = require('./leave-page'); let asking = false;
  record.mayLeave = () => leave.mayClose(wc, () => { if (!ctx.isTest) win.show(); return leave.ask(win, shownHost(wc, record.app)); });
  wc.on('input-event', (_e, i) => leave.input(wc, i)); wc.on('did-navigate', () => leave.fresh(wc));
  win.on('close', e => {
    if (wc.isDestroyed() || !leave.used(wc)) return;
    e.preventDefault();
    if (asking) return; asking = true;
    record.mayLeave().then(ok => { asking = false; if (ok && !win.isDestroyed()) win.close(); });
  });
  win.on('closed', () => { live.delete(key); if (![...live.values()].some(r => r.profile.id === P.id)) profiles.relock(P); if (typeof off === 'function') off(); for (const v of [view, chrome]) if (!v.webContents.isDestroyed()) v.webContents.close(); });
  bar.loadFile(path.join(__dirname, 'shell', 'site-app.html')).catch(() => {}); wc.loadURL(a.url).catch(() => {});
  return { ok: true };
}
/** §211: the host the app window shows: the page's own (a server redirect may have left the app's site), else the app's. */
function shownHost(wc, a) { try { return new URL(wc.getURL()).host || new URL(a.url).host; } catch { return new URL(a.url).host; } }
async function manage(W, p) {
  const P = W?.profile;
  if (!P || P.incognito || !validId(p?.id) || !['open', 'rename', 'uninstall'].includes(p.op)) return BAD;
  const store = settings.of(P), apps = store.get('siteApps'), a = apps.find(a => a.id === p.id);
  if (!a) return BAD;
  if (p.op === 'open') return open(P, a.id);
  if (p.op === 'rename') {
    if (!validName(p.name)) return BAD;
    const next = apps.map(x => x.id === a.id ? { ...x, name: p.name } : x);
    try { validate(next); } catch { return BAD; }
    if (a.name === p.name) return { ok: true };
    const old = ownedBundle(P, a), renamed = bundlePath(P, next.find(x => x.id === a.id));
    if (!old || (fs.existsSync(renamed) && renamed.toLowerCase() !== old.toLowerCase())) return BAD; // case-only renames: same file on APFS
    const infoFile = path.join(old, 'Contents', 'Info.plist'), original = fs.readFileSync(infoFile, 'utf8'), info = plist().parse(original);
    info.CFBundleName = info.CFBundleDisplayName = p.name;
    fs.writeFileSync(infoFile, plist().build(info));
    try { fs.renameSync(old, renamed); } catch (e) { fs.writeFileSync(infoFile, original); throw e; }
    let r;
    try { r = store.set('siteApps', next); } catch (e) { fs.renameSync(renamed, old); fs.writeFileSync(infoFile, original); throw e; }
    if (!r.ok) { fs.renameSync(renamed, old); fs.writeFileSync(infoFile, original); }
    else { const record = live.get(P.id + ':' + a.id); if (record) { record.app.name = p.name; record.win.setTitle(p.name); record.chrome.webContents.send('site-app:state', { host: shownHost(record.view.webContents, a), back: record.view.webContents.navigationHistory.canGoBack(), name: p.name }); } }
    return r;
  }
  if (p.confirmed !== true) return BAD;
  const dest = ownedBundle(P, a), r = live.get(P.id + ':' + a.id); if (r) r.win.destroy(); // confirmed: its page is not asked
  // Chromium holds partition files open. Queue deletion before any sessions are prepared next launch.
  const pending = path.join(P.dir, 'site-app-trash.json'), saved = require('./store').readJson(pending, 16384), queued = Array.isArray(saved) ? saved : [];
  const trash = [...new Set([...queued.filter(validId), a.id])];
  if (trash.length > 400) throw new Error('Restart Epoch to finish removing apps');
  require('./store').writePrivate(pending, JSON.stringify(trash));
  const staged = dest && path.join(basePath(), '.remove-' + a.id);
  if (dest) fs.renameSync(dest, staged);
  let result;
  try { result = store.set('siteApps', apps.filter(x => x.id !== a.id)); } catch (e) { if (dest) fs.renameSync(staged, dest); throw e; }
  if (staged) { if (result.ok) fs.rmSync(staged, { recursive: true }); else fs.renameSync(staged, dest); }
  return result;
}
function clean(P) {
  if (process.platform === 'win32') return;
  if (cleaned.has(P.id)) return; cleaned.add(P.id);
  const file = path.join(P.dir, 'site-app-trash.json'), ids = require('./store').readJson(file, 16384);
  if (!Array.isArray(ids)) return;
  const installed = new Set(settings.of(P).get('siteApps').map(a => a.id));
  for (const id of ids.filter(id => validId(id) && !installed.has(id))) fs.rmSync(path.join(ctx.root, 'Partitions', partition(P, id).slice(8)), { recursive: true, force: true });
  fs.rmSync(file, { force: true });
}
function forget(P) {
  const partitions = [], found = [];
  for (const [key, r] of live) if (r.profile.id === P.id) { r.win.destroy(); live.delete(key); }
  const prefix = `site-app-${P.id}-`;
  let entries = []; try { entries = fs.readdirSync(path.join(ctx?.root || path.dirname(path.dirname(P.dir)), 'Partitions'), { withFileTypes: true }); } catch {}
  for (const e of entries) if (e.isDirectory() && e.name.startsWith(prefix) && validId(e.name.slice(prefix.length))) partitions.push('Partitions/' + e.name);
  for (const a of settings.of(P).get('siteApps')) { const dest = ownedBundle(P, a); if (dest) fs.rmSync(dest, { recursive: true }); const rel = 'Partitions/' + partition(P, a.id).slice(8); if (!partitions.includes(rel)) partitions.push(rel); }
  return { partitions, sessions: found };
}
function register(c) {
  if (process.platform === 'win32') return;
  ctx = c;
  c.handle('site-apps:edit', (p, { W }) => edit(W, p));
  c.handle('site-apps:install', (p, { W }) => install(W, p));
  c.handle('site-apps:cancel', (_p, { W }) => { delete W.siteAppEdit; return { ok: true }; });
  c.handle('site-apps:manage', (p, { W }) => manage(W, p));
  require('electron').ipcMain.handle('site-app:action', (e, payload) => {
    const r = [...live.values()].find(r => r.chrome.webContents === e.sender && require('./internal-pages').senderPage(e) === 'shell/site-app.html' && profiles.isUnlocked(r.profile));
    if (!r) return { ok: false, error: 'forbidden' };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return BAD;
    const { op } = payload;
    if (r.view.webContents.isDestroyed() || !['back', 'reload', 'open'].includes(op)) return BAD;
    const wc = r.view.webContents;
    if (op === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (op === 'reload') wc.reload();
    if (op === 'open') { const url = webUrl(wc.getURL()); if (url) ctx.openBrowser(r.profile).tabs.create({ url }); }
    return { ok: true };
  });
}
/** §447: quitting asks every app window's page as well. @returns {Promise<boolean>} false: the owner stays */
async function mayLeave() { for (const r of [...live.values()]) if (!await r.mayLeave()) return false; return true; }
const lookContents = P => [...live.values()].filter(r => r.profile.id === P.id).map(r => r.chrome.webContents);
module.exports = { lookContents, mayLeave, register, edit, install, manage, open, clean, forget, has: P => [...live.values()].some(r => r.profile.id === P.id), validate, validId, fromArgv, validName, webUrl, partition, writeLauncher, bundlePath, live };
