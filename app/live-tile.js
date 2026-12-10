// §198: live tiles. /tile shows the page's picture (masked, as /sketch does); the owner drags a box over the part to keep
// and presses Pin. A small window that stays on top then shows that part of the real page, live: its own copy of the page
// in the profile's session, laid out at the tab's size and moved so only the box shows, scrolled to where it was. Links
// in it open as tabs. It reloads every 5 minutes for pages that only change on a reload. Tiles are not saved; at most 8.
'use strict';
const path = require('node:path'), capture = require('./page-capture'), documents = require('./page-document');
const pending = new Map(), tiles = new Set(); // window -> the open picker; the open tile windows
const MAX = 8, RELOAD_MS = 5 * 60 * 1000;
let ctx;
async function begin(W, mode = 'tile') { // mode 'ruler' (§200): the same picker measures and pins nothing
  if (!W?.tabs || !W.win || W.win.isDestroyed()) throw Error('Open a web page first');
  if (mode === 'tile' && W.profile.incognito) throw Error('Not in a private window');
  if (mode === 'tile' && tiles.size >= MAX) throw Error('Close a tile first');
  pending.get(W)?.end();
  const id = W.tabs.activeId(), wc = W.tabs.wcOf(id), view = W.tabs.viewOf(id);
  if (!wc || !view || !/^https?:/.test(wc.getURL())) throw Error('Open a web page first');
  const document = documents.snapshot(wc), b = view.getBounds();
  const scroll = await wc.executeJavaScriptInIsolatedWorld(1025, [{ code: '[scrollX, scrollY]' }]).catch(() => [0, 0]);
  const image = await capture.capture(wc);
  if (!documents.current(wc, document) || W.win.isDestroyed() || W.tabs.activeId() !== id) throw Error('Page changed · try again');
  const { WebContentsView } = require('electron');
  const overlay = new WebContentsView({ webPreferences: { ...(ctx?.isTest ? { offscreen: true } : {}), sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'pages/preload-tile-pick.js') } });
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', e => e.preventDefault());
  overlay.setBounds(b); W.win.contentView.addChildView(overlay);
  const s = { W, id, wc, overlay, document, b, mode, scroll: Array.isArray(scroll) ? scroll.map(n => Math.max(0, Math.round(Number(n) || 0))) : [0, 0], url: wc.getURL(), title: wc.getTitle(), ended: false,
    end() {
      if (s.ended) return; s.ended = true; clearInterval(s.timer);
      if (pending.get(W) === s) pending.delete(W);
      if (!W.win.isDestroyed()) W.win.contentView.removeChildView(overlay);
      if (!overlay.webContents.isDestroyed()) overlay.webContents.close();
    } };
  s.timer = setInterval(() => { if (W.win.isDestroyed() || !documents.current(wc, document) || W.tabs.activeId() !== id) s.end(); }, 200); s.timer.unref();
  pending.set(W, s);
  overlay.webContents.once('did-finish-load', () => { if (!s.ended) { overlay.webContents.send('tile:show', { image: image.toDataURL(), mode }); overlay.webContents.focus(); } });
  overlay.webContents.loadFile(path.join(__dirname, 'pages/tile-pick.html')).catch(() => s.end());
  return { ok: true };
}
/** The chosen box -> the tile window. rect: CSS pixels of the tab's view. */
function done(s, p) {
  if (s.ended) return { ok: false };
  if (p?.cancel === true || s.mode === 'ruler') { s.end(); return { ok: true }; }
  const r = p?.rect, n = v => Number.isInteger(v) && v >= 0;
  if (!r || ![r.x, r.y, r.width, r.height].every(n) || r.width < 40 || r.height < 30 || r.x + r.width > s.b.width || r.y + r.height > s.b.height) return { ok: false, message: 'Drag over the part to keep' };
  if (!documents.current(s.wc, s.document)) { s.end(); return { ok: false, message: 'Page changed · try again' }; }
  s.end();
  return open(s.W, { url: s.url, title: s.title, session: s.wc.session, page: { width: s.b.width, height: s.b.height }, rect: r, scroll: s.scroll });
}
function open(W, t) {
  const { BaseWindow, WebContentsView } = require('electron');
  let host = ''; try { host = new URL(t.url).host; } catch {}
  const win = new BaseWindow({ width: t.rect.width, height: t.rect.height, useContentSize: true, alwaysOnTop: true, minimizable: false, maximizable: false, fullscreenable: false,
    title: 'Tile · ' + (String(t.title || '').slice(0, 60) || host), show: !ctx?.isTest, backgroundColor: '#ffffff' });
  const view = new WebContentsView({ webPreferences: { session: t.session, sandbox: true, contextIsolation: true, nodeIntegration: false, ...(ctx?.isTest ? { offscreen: true } : {}) } });
  const wc = view.webContents;
  require('./profiles').tag(wc, W.profile);
  view.setBounds({ x: -t.rect.x, y: -t.rect.y, width: t.page.width, height: t.page.height }); // laid out at the tab's size; only the box shows
  win.contentView.addChildView(view);
  const place = () => {
    if (wc.isDestroyed()) return;
    wc.insertCSS('html, body { overflow: hidden !important; }').catch(() => {});
    wc.executeJavaScriptInIsolatedWorld(1025, [{ code: `scrollTo(${t.scroll[0]}, ${t.scroll[1]}); true` }]).catch(() => {});
  };
  wc.on('did-finish-load', () => { place(); setTimeout(place, 1500).unref?.(); });
  // only the owner's own click or key in the tile opens a tab; a page script or a redirect on the timed reload opens nothing
  let touched = 0;
  wc.on('input-event', (_e, input) => { if (/^(mouseDown|mouseUp|keyDown|rawKeyDown|touchEnd|gestureTap)$/.test(input?.type)) touched = Date.now(); });
  const openTab = url => { if (Date.now() - touched < 2000 && /^https?:/i.test(url) && !W.win.isDestroyed()) W.tabs.create({ url }); };
  wc.setWindowOpenHandler(({ url }) => { openTab(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, u) => { e.preventDefault(); openTab(e.url || u); }); // the tile keeps its page
  const timer = setInterval(() => { if (!wc.isDestroyed()) wc.reload(); }, RELOAD_MS); timer.unref?.();
  const tile = { win, view, url: t.url, rect: t.rect, scroll: t.scroll };
  tiles.add(tile);
  win.on('closed', () => { clearInterval(timer); tiles.delete(tile); if (!wc.isDestroyed()) wc.close(); });
  wc.loadURL(t.url).catch(() => {});
  return { ok: true };
}
function register(c) {
  ctx = c;
  c.handle('tile:start', async (p, { W }) => { try { return await begin(W, p?.mode === 'ruler' ? 'ruler' : 'tile'); } catch (e) { return { ok: false, error: 'bad-input', message: String(e.message).slice(0, 120) }; } }, ['shell']);
  require('electron').ipcMain.handle('tile:done', (e, p) => {
    const s = [...pending.values()].find(s => s.overlay.webContents === e.sender && require('./internal-pages').senderPage(e) === 'pages/tile-pick.html');
    if (!s || !p || typeof p !== 'object') return { ok: false };
    try { return done(s, p); } catch { s.end(); return { ok: false, message: 'Could not pin the tile' }; }
  });
}
function closeWindow(W) { pending.get(W)?.end(); }
module.exports = { begin, done, open, register, closeWindow, pending, tiles };
