// §184: Sketch to change. /sketch lays a trusted view over the page showing its masked snapshot; the owner draws on it
// and says what should change, then the picture goes to chat's /restyle beside the page, with Keep and Undo as usual.
// The page itself is never drawn on; the sketch picture stays in memory as a chat attachment.
'use strict';
const path = require('node:path'), capture = require('./page-capture'), documents = require('./page-document');
const pending = new Map(); // window -> the open sketch
let ctx;
async function begin(W) {
  if (!W?.tabs || !W.win || W.win.isDestroyed()) throw Error('Open a web page first');
  pending.get(W)?.end();
  const id = W.tabs.activeId(), wc = W.tabs.wcOf(id), view = W.tabs.viewOf(id);
  if (!wc || !view || !/^https?:/.test(wc.getURL())) throw Error('Open a web page first');
  const document = documents.snapshot(wc), b = view.getBounds(), image = await capture.capture(wc);
  if (!documents.current(wc, document) || W.win.isDestroyed() || W.tabs.activeId() !== id) throw Error('Page changed · try again');
  const { WebContentsView } = require('electron');
  const overlay = new WebContentsView({ webPreferences: { ...(ctx?.isTest ? { offscreen: true } : {}), sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'pages/preload-sketch.js') } });
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', e => e.preventDefault());
  overlay.setBounds(b); W.win.contentView.addChildView(overlay);
  return new Promise(resolve => {
    const s = { W, id, wc, overlay, document, b, ended: false,
      end(result = { ok: false, error: 'cancelled' }) {
        if (s.ended) return; s.ended = true; clearInterval(s.timer); clearTimeout(s.deadline);
        if (pending.get(W) === s) pending.delete(W);
        if (!W.win.isDestroyed()) W.win.contentView.removeChildView(overlay);
        if (!overlay.webContents.isDestroyed()) overlay.webContents.close();
        resolve(result);
      } };
    s.timer = setInterval(() => { if (W.win.isDestroyed() || !documents.current(wc, document) || W.tabs.activeId() !== id || JSON.stringify(view.getBounds()) !== JSON.stringify(b)) s.end(); }, 200);
    s.timer.unref(); s.deadline = setTimeout(() => s.end(), 10 * 60 * 1000); s.deadline.unref();
    pending.set(W, s);
    overlay.webContents.once('did-finish-load', () => { if (!s.ended) { overlay.webContents.send('sketch:show', { image: image.toDataURL(), width: b.width, height: b.height }); overlay.webContents.focus(); } });
    overlay.webContents.loadFile(path.join(__dirname, 'pages/sketch.html')).catch(() => s.end());
  });
}
/** The finished sketch: a PNG of the page with the owner's marks, and what should change. -> chat's /restyle with it attached. */
async function done(s, p) {
  if (s.ended) return { ok: false };
  if (p?.cancel === true) { s.end(); return { ok: true }; }
  const note = typeof p?.note === 'string' ? p.note.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
  const m = typeof p?.png === 'string' && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(p.png);
  if (!m) return { ok: false, message: 'Draw on the page first' };
  const bytes = Buffer.from(m[1], 'base64');
  if (bytes.length > require('./image-source').MAX_IMAGE) return { ok: false, message: 'The sketch is too large' };
  if (!documents.current(s.wc, s.document)) { s.end(); return { ok: false, message: 'Page changed · sketch again' }; }
  const { W, id } = s; s.end({ ok: true });
  const a = require('./page-selection').attachImage(W.profile, W.tabs, id, bytes, 'image/png');
  return ctx.sketchToChat(W, '/restyle Change this page to match my sketch' + (note ? ': ' + note : '. The marks drawn on the picture show what to change.'), a.id);
}
function register(c) {
  ctx = c;
  c.handle('sketch:start', async (_p, { W }) => { try { return await begin(W); } catch (e) { return { ok: false, error: 'bad-input', message: String(e.message).slice(0, 120) }; } }, ['shell']);
  require('electron').ipcMain.handle('sketch:done', async (e, p) => {
    const s = [...pending.values()].find(s => s.overlay.webContents === e.sender && require('./internal-pages').senderPage(e) === 'pages/sketch.html');
    if (!s || !p || typeof p !== 'object') return { ok: false };
    try { return await done(s, p); } catch { s.end(); return { ok: false, message: 'Could not send the sketch' }; }
  });
}
function closeWindow(W) { pending.get(W)?.end(); }
module.exports = { begin, done, register, closeWindow, pending };
