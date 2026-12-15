// No plugin preload, IPC, default session or browsing partition. The only bridge is browser postMessage.
'use strict';
const crypto = require('node:crypto'), F = require('./plugin-format'), plugins = require('./plugins');
const WORLD = 1005, MAX_MS = 10000, views = new Set(), transitions = new Map(), previews = new Map();
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', woff2: 'font/woff2' };
const BRIDGE = `(() => { const contexts = new Set(), settingsListeners = new Set(); let context = null;
  const send = (type, value) => window.postMessage({epochPlugin:1,type,value}, '*');
  const api = Object.freeze({ready:()=>send('ready'), done:()=>send('done'), openDashboard:name=>send('open',String(name).slice(0,64)), getContext:()=>context,
    onContext: cb => {if(typeof cb!=='function')return ()=>{}; contexts.add(cb);if(context)cb(context);return ()=>contexts.delete(cb);},
    settings:()=>context?.settings || {}, onSettings:cb=>{if(typeof cb!=='function')return ()=>{};settingsListeners.add(cb);if(context)cb(context.settings);return ()=>settingsListeners.delete(cb);},log:v=>send('log',String(v).slice(0,300))});
  window.epochPlugin = api; window.dotPlugin = api;
  addEventListener('message', e=>{if(e.source!==window || (e.data?.epochHost!==1 && e.data?.dotHost!==1) || e.data.type!=='context')return;
    context=e.data.value;for(const cb of contexts)try{cb(context)}catch{};for(const cb of settingsListeners)try{cb(context.settings)}catch{};});
})();`;
const COLLECT = `(() => {if(window.__epochMessages)return;window.__epochMessages=[];addEventListener('message',e=>{
  if(e.source!==window || (e.data?.epochPlugin!==1 && e.data?.dotPlugin!==1) || !['ready','done','log','open'].includes(e.data.type) || window.__epochMessages.length>=16)return;
  window.__epochMessages.push(e.data.type==='open'?{type:'open',value:String(e.data.value).slice(0,64)}:{type:e.data.type});});})()`;
function allowed(url, id) { try { const u = new URL(url); return u.protocol === 'dot-plugin:' && u.hostname === id && !u.username && !u.password && !u.port; } catch { return false; } }
function csp(id, nonce, sound) { return `default-src 'none'; script-src dot-plugin://${id} 'nonce-${nonce}'; style-src dot-plugin://${id} 'unsafe-inline'; img-src dot-plugin://${id} data:; font-src dot-plugin://${id}; media-src dot-plugin://${id}; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`; }
function response(snapshot, request, { home = false, sound = false } = {}) {
  const id = snapshot.manifest.id;
  if (!allowed(request.url, id) || request.method && request.method !== 'GET') return new Response('forbidden', { status: 403 });
  let name; try { name = decodeURIComponent(new URL(request.url).pathname.slice(1)); } catch { return new Response('invalid path', { status: 400 }); }
  if (name === '__epoch_bridge__.js' || name === '__dot_bridge__.js') return new Response(BRIDGE, { headers: { 'content-type': MIME.js, 'cache-control': 'no-store' } });
  const dataPreview = name === '__epoch_data_preview__.html' || name === '__dot_data_preview__.html';
  if ((name === '__epoch_home__.html' || name === '__dot_home__.html') && home) name = snapshot.manifest.entries.background;
  if (!dataPreview && (!F.fileName(name) || !Object.hasOwn(snapshot.files, name))) return new Response('not found', { status: 404 });
  const ext = name.split('.').at(-1), nonce = crypto.randomBytes(18).toString('base64'), policy = csp(id, nonce, sound);
  const dataText=dataPreview?JSON.stringify({manifest:snapshot.manifest,looks:Object.fromEntries(Object.entries(snapshot.files).filter(([f])=>/\.(json|css)$/.test(f)).map(([f,v])=>[f,Buffer.from(v,'base64').toString()]))},null,2):'';
  let data = dataPreview ? Buffer.from('<!doctype html><head><title>Plugin data preview</title><style>body{background:#09090a;color:#ecebe6;font:13px/1.5 ui-monospace,monospace;padding:24px}pre{white-space:pre-wrap}</style></head><body><pre>'+dataText.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</pre></body>') : Buffer.from(snapshot.files[name], 'base64');
  if (ext === 'html') {
    // The legacy road is copied byte for byte. Its delivered document is wrapped, never its source file edited.
    let html = data.toString('utf8').replace(/<script\b([^>]*)>/gi, (_m, attrs) => `<script nonce="${nonce}"${attrs.replace(/\snonce\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')}>`);
    const script = `<script nonce="${nonce}" src="/__epoch_bridge__.js"></script>`;
    html = html.replace(/<head\b[^>]*>/i, m => m + script);
    if (!/<head\b/i.test(html)) html = script + html;
    if (home) html += `<script nonce="${nonce}">if(typeof window.epochState!=='function'&&typeof window.dotState!=='function'){let dashboard=null;window.epochState=()=>({mode:dashboard?'dash':'home',dashboard,time:'day',commands:['home','work','personal','studio'].map(c=>({c:'/'+c,d:c}))});window.epochRun=c=>{if(['/home','/work','/personal','/studio'].includes(c))dashboard=c==='/home'?null:c.slice(1);};window.dotState=window.epochState;window.dotRun=window.epochRun;}</script>`;
    data = Buffer.from(html);
  }
  return new Response(data, { headers: { 'content-type': MIME[ext] || 'application/octet-stream', 'content-security-policy': policy, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=()' } });
}
function make(P, id, slot, { preview = false, prefs = {}, context = {} } = {}) {
  const { session, WebContentsView } = require('electron'), store = plugins.of(P), state = store.state(id);
  const snapshot = preview ? store.edit(id).pending : store.current(id);
  if (!snapshot || !(slot==='data-preview'&&preview) && !snapshot.manifest.provides.includes(slot)) F.error('plugin does not provide this slot');
  const ses = session.fromPartition('epoch-plugin-' + crypto.randomUUID(), { cache: false });
  // The protocol callback closes over immutable, validated bytes, never a path supplied by a renderer.
  ses.protocol.handle('dot-plugin', req => response(snapshot, req, { home: slot === 'background', sound: state.sound && snapshot.manifest.capabilities.includes('sound') }));
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !allowed(d.url, id) }));
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false)); ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false); ses.setDisplayMediaRequestHandler((_r, cb) => cb({}));
  ses.on('will-download', e => e.preventDefault());
  const { preload: ignoredPreload, ...safePrefs } = prefs;
  const view = new WebContentsView({ webPreferences: { ...safePrefs, session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, plugins: false, disableDialogs: true, autoplayPolicy: 'no-user-gesture-required' } }), wc = view.webContents;
  // No privileged preload or sender-kind registration: even a profile-tagged background fails the IPC kind check.
  const block = e => e.preventDefault(); wc.on('will-navigate', block); wc.on('will-redirect', block); wc.on('will-frame-navigate', block);
  wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.setAudioMuted(!(state.sound && snapshot.manifest.capabilities.includes('sound')));
  wc.on('before-mouse-event', (e, m) => { if (!plugins.entries.has(id) || !store.state(id).interactive || !snapshot.manifest.capabilities.includes('interactive')) e.preventDefault(); else if (m.type === 'mouseUp') rec.clickAt = Date.now(); });
  wc.on('before-input-event', (e, i) => { if (i.key !== 'Escape' && (!store.state(id).interactive || !snapshot.manifest.capabilities.includes('interactive'))) e.preventDefault(); });
  const rec = { P, id, slot, preview, view, snapshot, context, close: null, update: null, stop: null };
  let closed = false, poll = null, polling = false;
  const scene = () => ({ ...live(P, snapshot.manifest.capabilities.includes('scene'), (slot !== 'background' || view.getVisible()) && !rec.context.dashboard), visible: slot !== 'background' || view.getVisible(), from: String(rec.context.from || '').slice(0, 32), to: String(rec.context.to || '').slice(0, 32),
    timeOfDay: new Date().getHours() < 7 || new Date().getHours() >= 19 ? 'night' : new Date().getHours() >= 17 ? 'dusk' : 'day',
    profile: snapshot.manifest.capabilities.includes('scene') ? P.name : undefined, settings: Object.fromEntries(Object.entries(snapshot.manifest.settings).map(([k,def])=>{try{return [k,F.setting(def,store.state(id).settings[k] ?? def.default)];}catch{return [k,def.default];}})), interactive: store.state(id).interactive && snapshot.manifest.capabilities.includes('interactive') });
  rec.update = () => { if (!closed && !wc.isDestroyed() && plugins.entries.has(id)) { wc.setAudioMuted(!(store.state(id).sound && snapshot.manifest.capabilities.includes('sound'))); return wc.executeJavaScript(`window.postMessage({epochHost:1,dotHost:1,type:'context',value:${JSON.stringify(scene())}}, '*')`).catch(() => {}); } };
  wc.on('dom-ready', () => { wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: COLLECT }]).then(() => rec.update()).catch(() => {}); });
  wc.on('did-finish-load', () => { if (preview) store.markPreview(id, snapshot); rec.update(); });
  let idleTicks = 0;
  poll = setInterval(async () => {
    if (polling || closed || wc.isDestroyed()) return;
    if (!view.getVisible() && ++idleTicks % 13) return; // §211: hidden, it asks about once a second instead of 13 times
    polling = true;
    try {
      const messages = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'window.__epochMessages?.splice(0) || []' }]);
      for (const m of messages || []) { if (m.type === 'ready') { rec.update(); rec.release?.(); } if (m.type === 'done' && slot === 'transition') rec.stop?.('done'); if (m.type === 'open') openFrom(rec, m.value); }
      if (slot==='background' && !preview && !rec.context.dashboard && view.getVisible()) {
        const to=await wc.executeJavaScript(`(() => {const fn=typeof epochState==='function'?epochState:typeof dotState==='function'?dotState:null;const s=fn?fn():null;return s&&typeof s.dashboard==='string'?s.dashboard.slice(0,32):'home';})()`);
        const from=rec.dashboard || 'home'; rec.dashboard=to;
        if(from!==to && rec.context.to!==to) { rec.context={from,to}; rec.update(); startTransition(P,from,to); }
      }
    } catch {} finally { polling = false; }
  }, 75); poll.unref();
  rec.close = () => { if (closed) return; closed = true; clearInterval(poll); views.delete(rec); try { ses.protocol.unhandle('dot-plugin'); if (!wc.isDestroyed()) wc.close(); } catch {} };
  wc.once('destroyed', rec.close);
  wc.on('render-process-gone', () => rec.stop?.('crash'));
  wc.on('did-fail-load', (_e, _code, _desc, _url, main) => { if (main) rec.stop?.('failed'); });
  views.add(rec); view.setBackgroundColor(slot === 'transition' ? '#00000000' : '#09090a');
  rec.url = 'dot-plugin://' + id + '/' + (slot === 'background' ? '__epoch_home__.html?embed=1' : slot==='data-preview' ? '__epoch_data_preview__.html' : snapshot.manifest.entries[slot]);
  return rec;
}
/** Live scene fields: the time and date always; the weather and the profile's dashboard names only with the scene capability.
 * shown: the scene is on screen, so a due weather request may go out (a hidden start page waits until it is shown). */
function live(P, scene, shown) {
  const SI = require('./scene-info'), now = new Date(), out = { time: SI.timeText(now, SI.hour12()), date: SI.dateText(now, SI.country()) };
  if (!scene) return out;
  try { out.weather = SI.weather(P, shown); } catch { out.weather = null; }
  try { out.dashboards = require('./dashboards').of(P).state.dashboards.slice(0, 40).map(d => ({ name: d.name, slug: d.slug })); } catch { out.dashboards = []; }
  return out;
}
/** A start-page background may open one of the profile's own dashboards, by name, right after a real click in it. Nothing else. */
function openFrom(rec, name) {
  if (rec.slot !== 'background' || rec.preview || rec.context.dashboard || typeof name !== 'string' || !rec.view.getVisible() || Date.now() - (rec.clickAt || 0) > 1500) return false;
  const ds = require('./dashboards'), want = name.trim().toLowerCase(), d = ds.of(rec.P).state.dashboards.find(x => x.slug === want || x.name.toLowerCase() === want);
  if (!d) return false;
  rec.clickAt = 0; // one click opens one dashboard
  try { ds.open(rec.P, d.id); return true; } catch { return false; }
}
/** Sends every open scene of P (or of every profile) its context again: a new minute, new weather, renamed dashboards, shown or hidden. */
function refresh(P) { for (const r of views) if (!P || r.P.id === P.id) r.update?.(); }
const held = (P, view) => !!view && !!transitions.get(P.id)?.held?.has(view);
let ticker = null;
function tick() { clearTimeout(ticker); ticker = setTimeout(() => { refresh(); tick(); }, 60000 - Date.now() % 60000 + 200); ticker.unref?.(); }
function background(P, prefs, chosen) {
  if (!plugins.isInitialized()) return null;
  const s = plugins.of(P), id = chosen === undefined ? s.data.background : chosen;
  if (!id || !plugins.entries.has(id) || !s.state(id).enabled || !s.current(id).manifest.provides.includes('background')) return null;
  return make(P, id, 'background', { prefs });
}
// hold: the views showing where the owner came from stay on screen under the overlay until its first frame (ready), so a
// scene that starts from the same picture (the street, from its start page) begins without a cut.
function startTransition(P, from, to, { hold = [], sourceRects = [] } = {}) {
  if (require('./home-themes').usesHost(P)) { endTransition(P, 'theme'); return require('./home-themes').transition(P, from, to, { sourceRects }); }
  endTransition(P, 'replaced'); if (from === to) return null;
  const id = plugins.transition(P, from, to); if (!id) return null;
  const W = require('./profiles').windowOf(P); if (!W || W.win.isDestroyed()) return null;
  let r; try { r = make(P, id, 'transition', { prefs: W.viewPrefs, context: { from, to } }); } catch { return null; }
  r.ownerWindow = W;
  transitions.set(P.id, r);
  let timer;
  r.stop = reason => {
    if (transitions.get(P.id) !== r) return;
    transitions.delete(P.id); clearTimeout(timer); r.release();
    try { W.win.contentView.removeChildView(r.view); } catch {}
    r.close();
    const bar = W.shellView.webContents;
    if (bar.isDestroyed()) return;
    bar.send('transition:update', { active: false, reason });
    if (reason !== 'bar' && reason !== 'closed' && !bar.isFocused()) W.tabs.wcOf(W.tabs.activeId())?.focus();
  };
  const live = v => !!v?.webContents && !v.webContents.isDestroyed(); // a held view can close while held (a replaced start page)
  r.held = new Set(hold.filter(v => live(v) && v !== W.tabs.viewOf(W.tabs.activeId())));
  r.release = () => { clearTimeout(r.releaseTimer); if (!r.held.size) return; const active = W.tabs.viewOf(W.tabs.activeId()); for (const v of r.held) if (v !== active && live(v)) v.setVisible(false); r.held.clear(); require('./dashboards').syncBackground(P); refresh(P); };
  r.releaseTimer = setTimeout(r.release, 1500); r.releaseTimer.unref?.();
  // Deadline starts before load: a hung load, busy JS thread or absent done() cannot hold the destination.
  timer = setTimeout(() => r.stop('timeout'), MAX_MS); timer.unref();
  for (const v of r.held) { W.win.contentView.addChildView(v); v.setVisible(true); }
  W.win.contentView.addChildView(r.view); layout(P); W.win.contentView.addChildView(W.shellView);
  r.view.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); r.stop('skip'); } else if (!plugins.of(P).state(id).interactive) e.preventDefault(); });
  W.shellView.webContents.send('transition:update', { active: true, from, to, id });
  r.view.webContents.loadURL(r.url).catch(() => r.stop('failed')); r.view.webContents.focus(); return r;
}
function endTransition(P, reason = 'skip', origin) {
  const r = transitions.get(P.id);
  if (!r || (origin && r.ownerWindow !== origin)) return false;
  r.stop(reason);
  return true;
}
function preview(P, id) {
  closePreview(P); const W = require('./profiles').windowOf(P); if (!W) F.error('open this profile first');
  const s = plugins.of(P).edit(id).pending; if (!s) F.error('no preview waiting');
  const slot = s.manifest.provides.includes('background') ? 'background' : s.manifest.provides.includes('transition') ? 'transition' : 'data-preview', r = make(P, id, slot, { preview: true, prefs: W.viewPrefs, context: { from: 'preview', to: 'preview' } });
  // Late load/crash callbacks from a retired preview must not close its replacement.
  const close = () => { if (previews.get(P.id) === r) closePreview(P); };
  r.stop=close;
  previews.set(P.id, r); W.win.contentView.addChildView(r.view); layout(P); W.win.contentView.addChildView(W.shellView); W.shellView.webContents.send('plugin:preview', { active: true, id });
  r.view.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); close(); } });
  r.view.webContents.loadURL(r.url).catch(close); return { ok: true };
}
function closePreview(P) { const r = previews.get(P.id); if (!r) return; previews.delete(P.id); const W = require('./profiles').windowOf(P); try { W?.win.contentView.removeChildView(r.view); } catch {} r.close(); W?.shellView.webContents.send('plugin:preview', { active: false }); }
function layout(P) { const W = require('./profiles').windowOf(P); if (!W) return; const b = W.tabs.viewOf(W.tabs.activeId())?.getBounds(); if (b) for (const r of [transitions.get(P.id), previews.get(P.id)]) r?.view.setBounds(b); }
function closeProfile(P) { endTransition(P, 'closed'); closePreview(P); for (const r of [...views]) if (r.P.id === P.id) r.close(); }
function register(c) {
  tick();
  c.handle('transition:skip', (_p, { profile, W }) => { if (W) endTransition(profile, 'skip', W); return { ok: true }; });
  c.handle('plugins:preview', (p, { profile }) => preview(profile, p.id), 'settings');
  c.handle('plugins:close-preview', (_p, { profile }) => { closePreview(profile); return { ok: true }; }, ['settings', 'shell']);
  c.handle('plugins:preview-resolve', (p, { profile }) => { if (typeof p.apply !== 'boolean') return { ok: false, error: 'bad-input' }; const r = previews.get(profile.id); if (!r) return { ok: false, error: 'not-found' }; const out = plugins.of(profile).resolve(r.id, p.apply); closePreview(profile); return out; }, ['settings', 'shell']);
  plugins.onChange((P, kind) => { for (const r of views) if (require('./profiles').base(r.P).id === P.id && !r.preview) { if(!plugins.entries.has(r.id)) { if(r.slot==='transition')r.stop?.('removed'); } else r.update(); } if (kind === 'code') closePreview(P); });
}
module.exports = { WORLD, MAX_MS, BRIDGE, allowed, csp, response, make, background, startTransition, endTransition, preview, closePreview, closeProfile, layout, register, refresh, held, openFrom, transitions, previews };
if (require.main === module) {
  const a = require('node:assert/strict'), vm = require('node:vm');
  a.ok(allowed('dot-plugin://fade/transition.html', 'fade')); for (const u of ['https://fade/x', 'file:///tmp/x', 'dot-plugin://road/x', 'dot-plugin://fade:12/x']) a.ok(!allowed(u, 'fade'));
  const s = { manifest: { id: 'fade', entries: { transition: 'x.html' } }, files: { 'x.html': Buffer.from('<head></head><script>epochPlugin.ready()</script>').toString('base64') } };
  a.equal(response(s, { url: 'dot-plugin://road/x.html' }).status, 403); a.equal(response(s, { url: 'dot-plugin://fade/../secret' }).status, 404);
  const r = response(s, { url: 'dot-plugin://fade/x.html' }); a.match(r.headers.get('content-security-policy'), /connect-src 'none'/); a.match(r.headers.get('content-security-policy'), /frame-src 'none'/);
  a.equal(response(s, { url: 'dot-plugin://fade/__epoch_bridge__.js' }).status, 200);
  a.equal(response(s, { url: 'dot-plugin://fade/__dot_bridge__.js' }).status, 200);
  const sent = [], bListeners = [], sandbox = vm.createContext({ postMessage: d => sent.push(d), addEventListener: (t, fn) => { if (t === 'message') bListeners.push(fn); } });
  const win = vm.runInContext(`window = this; ${BRIDGE}; window`, sandbox);
  a.strictEqual(win.dotPlugin, win.epochPlugin);
  win.epochPlugin.ready(); win.dotPlugin.done();
  a.deepEqual(sent.map(d => [d.epochPlugin, d.type]), [[1, 'ready'], [1, 'done']]);
  bListeners[0]({ source: win, data: { epochHost: 1, type: 'context', value: { settings: { ok: true } } } });
  a.deepEqual(win.epochPlugin.getContext(), { settings: { ok: true } });
  bListeners[0]({ source: win, data: { dotHost: 1, type: 'context', value: { settings: { legacy: true } } } });
  a.deepEqual(win.dotPlugin.getContext(), { settings: { legacy: true } });
  const cListeners = [], csandbox = vm.createContext({ addEventListener: (t, fn) => { if (t === 'message') cListeners.push(fn); } });
  const cwin = vm.runInContext(`window = this; ${COLLECT}; window`, csandbox);
  for (const d of [{ epochPlugin: 1, type: 'ready' }, { dotPlugin: 1, type: 'done' }]) cListeners[0]({ source: cwin, data: d });
  a.deepEqual([...cwin.__epochMessages].map(x => ({ ...x })), [{ type: 'ready' }, { type: 'done' }]);
  // openDashboard: only a shown start-page background, right after a real click in it (the dashboard lookup comes last)
  const bg = { slot: 'background', preview: false, context: {}, view: { getVisible: () => true }, P: { id: 'x' }, clickAt: Date.now() };
  for (const r of [{ ...bg, slot: 'transition' }, { ...bg, preview: true }, { ...bg, context: { dashboard: true } }, { ...bg, clickAt: Date.now() - 2000 }, { ...bg, view: { getVisible: () => false } }]) a.equal(openFrom(r, 'work'), false);
  a.match(BRIDGE, /openDashboard:name=>send\('open'/); a.match(COLLECT, /'open'/);
  r.text().then(html => { a.match(html, /__epoch_bridge__/); a.match(html, /nonce=/); console.log('plugin-host self-check ok'); });
}
