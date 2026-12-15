// Owner-only picker in a separate trusted view. Attachment bytes stay in memory in the sending window.
'use strict';
const path = require('node:path'), crypto = require('node:crypto'), capture = require('./page-capture');
const documents = require('./page-document');
const pending = new Map(), attachments = new Map(), starting = new Map();
let ctx;
const clean = (s, n = 2000) => { const t = String(s || '').replace(/\s+/g, ' ').trim().slice(0, n); return require('./takeover').secretText(t) ? '' : t; };
function get(id, P, tabs) {
  const a = attachments.get(id);
  if (!a || a.profile !== P || a.tabs !== tabs || Date.now() - a.at > 3600e3) throw Error('Select on page again');
  return a;
}
function forget(id, P, tabs) { get(id, P, tabs); attachments.delete(id); }
function prune(tabs) { for (const [id, old] of attachments) if (Date.now() - old.at > 3600e3 || old.tabs === tabs) attachments.delete(id); }
function rect(r, b) {
  if (!r || !['x', 'y', 'width', 'height'].every(k => Number.isFinite(r[k]))) throw Error('Invalid selection');
  const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
  const width = Math.min(b.width - x, Math.ceil(r.width)), height = Math.min(b.height - y, Math.ceil(r.height));
  if (width < 2 || height < 2) throw Error('Choose a larger area');
  return { x, y, width, height };
}
async function begin(meta) {
  const { W, sender, request } = meta;
  if (starting.has(W) || pending.has(W)) return { ok: false, error: 'busy', message: 'Finish the current selection' };
  const controller = new AbortController();
  const task = { sender, request, cancel() {
    if (starting.get(W) !== task) return;
    starting.delete(W);
    controller.abort();
    pending.get(W)?.end();
  } };
  const navigation = (e, _url, inPlace, main) => {
    if ((e?.isMainFrame ?? main) && !(e?.isSameDocument ?? inPlace)) task.cancel();
  };
  starting.set(W, task);
  sender?.once('destroyed', task.cancel);
  sender?.on('epoch-chat-closed', task.cancel);
  sender?.on('did-start-navigation', navigation);
  try {
    return await beginPicker(meta, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, error: 'cancelled' };
    throw error;
  } finally {
    if (starting.get(W) === task) starting.delete(W);
    sender?.removeListener('destroyed', task.cancel);
    sender?.removeListener('epoch-chat-closed', task.cancel);
    sender?.removeListener('did-start-navigation', navigation);
  }
}
// Shared per-use incognito card; only trusted owner surfaces call this helper.
async function confirmPrivate(context, W, { origin, text, label }, signal) {
  return await context.promptInWindow(W, { kind: 'action', origin, text, choices: [{ id: 'yes', label }, { id: 'no', label: 'Cancel' }], safe: 'no' }, { signal }) === 'yes';
}
async function beginPicker({ profile: P, W, purpose, sender, request }, signal) {
  if (!W?.tabs || !W.win || W.win.isDestroyed()) throw Error('Open a web page first');
  const tabs = W.tabs, active = tabs.list().tabs.find(t => t.id === tabs.activeId());
  const id = active?.internal === 'chat' ? tabs.lastWebTab() : active?.id;
  const wc = tabs.wcOf(id), page = tabs.viewOf(id);
  if (!wc || !page || !/^https?:/.test(wc.getURL())) throw Error('Open a web page first');
  const document = documents.snapshot(wc), url = wc.getURL(), b = page.getBounds(), zoom = wc.getZoomFactor();
  const current = () => !W.win.isDestroyed() && documents.current(wc, document) && wc.getURL() === url && tabs.activeId() === active.id &&
    JSON.stringify(page.getBounds()) === JSON.stringify(b) && wc.getZoomFactor() === zoom;
  if (P.incognito) {
    if (!await confirmPrivate(ctx, W, { origin: 'Select on page', text: purpose === 'image' ? 'Use part of this private page for image questions?' : 'Attach part of this incognito page to chat?', label: 'Select' }, signal)) return { ok: false, error: 'cancelled' };
    signal.throwIfAborted();
    if (!current()) throw Error('Page changed · select again');
  }
  const image = await capture.capture(wc, undefined, signal);
  signal.throwIfAborted();
  if (!current()) throw Error('Page changed · select again');
  const { WebContentsView } = require('electron');
  const view = new WebContentsView({ webPreferences: { ...(ctx.isTest ? { offscreen: true } : {}), sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'pages/preload-selection.js') } });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', e => e.preventDefault());
  view.setBounds(b); W.win.contentView.addChildView(view);
  return new Promise(resolve => {
    const s = { W, P, tabs, id, purpose, wc, view, url, document, b, zoom, image, current, ended: false, busy: false,
      end(result = { ok: false, error: 'cancelled' }) {
        if (s.ended) return; s.ended = true; clearInterval(s.timer); clearTimeout(s.deadline);
        if (pending.get(W) === s) pending.delete(W);
        if (!W.win.isDestroyed()) W.win.contentView.removeChildView(view);
        if (!view.webContents.isDestroyed()) view.webContents.close();
        resolve(result);
      } };
    s.timer = setInterval(() => { if (!current()) s.end(); }, 150);
    s.timer.unref(); s.deadline = setTimeout(() => s.end(), 120000); s.deadline.unref();
    pending.set(W, s);
    view.webContents.once('did-finish-load', () => {
      if (s.ended || !current()) return s.end();
      const docked = !!request && W.dockOpen === true && W.dock?.webContents === sender;
      view.webContents.send('selection:show', { image: image.toDataURL(), width: b.width, height: b.height, docked });
      if (request && sender && !sender.isDestroyed()) sender.send('chat:update', { kind: 'selection-ready', request });
      view.webContents.focus();
    });
    view.webContents.loadFile(path.join(__dirname, 'pages/selection.html')).catch(() => s.end());
  });
}
async function pick(s, p) {
  if (s.ended || s.busy || !s.current()) return { ok: false };
  if (p.cancel === true) { s.end(); return { ok: true }; }
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return { ok: false };
  const query = { x: p.x / s.zoom, y: p.y / s.zoom };
  if (p.rect) { const r = rect(p.rect, s.b); query.rect = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v / s.zoom])); }
  const result = await capture.inspect(s.wc, query), raw = result.selection;
  if (!raw || s.ended || !s.current()) return { ok: false, message: 'Choose content outside fields' };
  const area = rect(Object.fromEntries(Object.entries(raw.rect).map(([k, v]) => [k, v * s.zoom])), s.b);
  if (!p.commit) return { ok: true, rect: area };
  s.busy = true;
  try {
    // Crop the masked snapshot the owner is looking at: a page that repaints after opening cannot swap the attached pixels.
    const image = s.image.crop(area);
    const id = crypto.randomUUID(), text = clean(raw.text, 8000), url = clean(require('./takeover').cleanUrl(s.url), 500);
    if (!url || !clean(raw.css, 2048)) throw Error('Cannot attach sensitive content');
    const a = { id, profile: s.P, tabs: s.tabs, at: Date.now(), url, space: s.tabs.spaceOf(s.id), text,
      structure: { tag: clean(raw.tag, 40), role: clean(raw.role, 80), label: clean(raw.label, 200), links: raw.links.map(l => ({ text: clean(l.text, 200), url: clean(require('./takeover').cleanUrl(l.url), 500) })) },
      locator: { css: clean(raw.css, 2048), tag: raw.tag, attrs: {}, anchor: text.slice(0, 160), pattern: { kind: 'text', prefix: text.slice(0, 60), suffix: '' } },
      image: { mime: 'image/jpeg', data: image.toJPEG(75).toString('base64') } };
    if (s.purpose === 'image') { a.png = image.toPNG(); if (a.png.length > require('./image-source').MAX_IMAGE) throw Error('Choose a smaller image'); }
    prune(s.tabs);
    attachments.set(id, a);
    const thumbnail = image.resize({ width: Math.min(180, image.getSize().width) }).toDataURL();
    s.end({ ok: true, selection: { id, thumbnail, text: text.slice(0, 100), url, ...(s.P.incognito ? { canWidget:false } : {}), ...(s.purpose === 'image' ? { rect: area, tabId: s.id } : {}) } });
    return { ok: true };
  } finally { s.busy = false; }
}
function attachImage(P, tabs, tabId, bytes, mime) {
  const wc = tabs.wcOf(tabId), url = clean(require('./takeover').cleanUrl(wc?.getURL()), 500);
  if (!url || !/^https?:/.test(url) || require('./image-source').sniff(bytes) !== mime) throw Error('Choose an image on a web page');
  const id = crypto.randomUUID(), image = require('electron').nativeImage.createFromBuffer(bytes);
  prune(tabs);
  attachments.set(id, { id, profile: P, tabs, at: Date.now(), url, space: tabs.spaceOf(tabId), text: '', structure: { tag: 'img', role: 'img', label: '', links: [] }, locator: { css: 'img', tag: 'img', attrs: {}, anchor: '', pattern: { kind: 'text', prefix: '', suffix: '' } }, image: { mime, data: bytes.toString('base64') } });
  return { id, url, ...(!image.isEmpty() ? { thumbnail: image.resize({ width: 180 }).toDataURL() } : {}), text: 'Image', ...(P.incognito ? { canWidget:false } : {}) };
}
/** §221: dropped files have no page behind them. They cannot create widgets or watches. */
function attachFile(P, tabs, bytes, name, type = '') {
  const buf = Buffer.isBuffer(bytes) ? bytes : bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.alloc(0);
  const unknown = 'Choose a PNG, JPEG, WebP, PDF or text file';
  let kind, content, thumbnail;
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) {
    if (buf.length > 20 * 1024 * 1024) throw Error('Choose a PDF of 20 MB or less');
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw Error(unknown);
    kind = 'pdf'; content = { data: buf.toString('base64') };
  } else if (type.startsWith('text/') || type === 'application/json' || /\.(txt|md|markdown|csv|tsv|json|log|xml|yaml|yml|js|ts|py|html|css|sh|sql)$/i.test(name)) {
    if (buf.length > 200 * 1024) throw Error('Choose a text file of 200 KB or less');
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw Error(unknown); }
    if (text.includes('\u0000')) throw Error(unknown);
    kind = 'text'; content = { text };
  } else {
    let mime;
    try { mime = require('./image-source').sniff(buf); } catch { throw Error(unknown); }
    if (mime === 'image/webp') {
      if (buf.readUInt32LE(4) + 8 !== buf.length) throw Error(unknown);
    } else {
      const image = require('electron').nativeImage.createFromBuffer(buf);
      if (image.isEmpty()) throw Error(unknown);
      thumbnail = image.resize({ width: 180 }).toDataURL();
    }
    kind = 'image'; content = { image: { mime, data: buf.toString('base64') } };
  }
  const id = crypto.randomUUID(), label = clean(name, 80) || (kind === 'image' ? 'Image' : 'File');
  prune(tabs);
  attachments.set(id, { id, profile: P, tabs, at: Date.now(), url: '', dropped: true, kind, text: '', structure: { tag: kind === 'image' ? 'img' : kind, role: kind === 'image' ? 'img' : '', label, links: [] }, ...content });
  return { id, ...(thumbnail ? { thumbnail } : {}), text: label, dropped: true, kind };
}
const dropped = id => attachments.get(id)?.dropped === true;
function closeWindow(W) {
  starting.get(W)?.cancel();
  pending.get(W)?.end();
  for(const [id,a]of attachments)if(a.tabs===W.tabs)attachments.delete(id);
}
function register(c) {
  ctx = c;
  c.handle('chat:select-page', ({ request }, meta) =>
    begin({ ...meta, request: Number.isSafeInteger(request) && request > 0 ? request : undefined }), 'chat');
  c.handle('chat:cancel-selection', ({ request }, { W, sender }) => {
    const task = starting.get(W);
    if (!task || !request || task.sender !== sender || task.request !== request) return { ok: false, error: 'cancelled' };
    task.cancel();
    return { ok: true };
  }, 'chat');
  c.handle('chat:attach-image', ({ bytes, name, type }, { profile, W }) => ({ ok: true, selection: attachFile(profile, W.tabs, bytes, typeof name === 'string' ? name : '', typeof type === 'string' ? type : '') }), 'chat');
  c.handle('chat:selection-action', ({ id, action }, { profile, W }) => {
    const a = get(id, profile, W.tabs);
    if (action === 'remove') { attachments.delete(id); return { ok: true }; }
    if (action === 'preview') {
      // The exact in-memory crop or file already owned by this window. Never
      // reopen a path, recapture a page, render a PDF, or return page tooling.
      if (a.kind === 'pdf') return { ok: false, error: 'unsupported' };
      return { ok: true, text: a.text, image: a.image ? 'data:' + a.image.mime + ';base64,' + a.image.data : '' };
    }
    if (a.dropped) throw Error('Invalid selection action');
    if (profile.incognito) throw Error('Widgets are unavailable in incognito');
    if (!['widget', 'watch'].includes(action)) throw Error('Invalid selection action');
    return require('./widget-service').fromSelection(profile, a, action);
  }, 'chat');
  const { ipcMain } = require('electron');
  ipcMain.handle('selection:pick', async (e, p) => {
    const s = [...pending.values()].find(s => s.view.webContents === e.sender && require('./internal-pages').senderPage(e) === 'pages/selection.html');
    if (!s || !p || typeof p !== 'object') return { ok: false };
    try { return await pick(s, p); } catch { return { ok: false, message: 'Page changed · select again' }; }
  });
  setInterval(() => { for (const [id, a] of attachments) if (Date.now() - a.at > 3600e3 || !require('./profiles').windowOf(a.profile)) attachments.delete(id); }, 60000).unref();
}
module.exports = { attachImage, attachFile, dropped, confirmPrivate, begin, register, closeWindow, get, forget, rect, clean, pending, pick };
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(rect({ x: -1, y: 2, width: 500, height: 20 }, { width: 100, height: 100 }), { x: 0, y: 2, width: 100, height: 20 });
  assert.throws(() => rect({ x: NaN }, {})); assert.throws(() => get('forged', {}, {}));
  assert.equal(clean('4242 4242 4242 4242'), ''); assert.throws(() => attachFile({}, {}, Buffer.from('not an image'), 'x.png'), /Choose a PNG, JPEG, WebP, PDF or text file/); assert.equal(clean('A useful fact'), 'A useful fact');
  const P = {}, tabs = {}, text = '# A file\nA useful fact';
  for (const [name, type] of [['notes.MD', ''], ['notes', 'text/plain'], ['data', 'application/json']]) {
    const a = attachFile(P, tabs, Buffer.from(text), name, type);
    assert.equal(get(a.id, P, tabs).kind, 'text'); assert.equal(get(a.id, P, tabs).text, text);
    assert.equal(a.text, name); assert.equal(a.thumbnail, undefined); assert.equal(dropped(a.id), true);
    assert.throws(() => get(a.id, {}, tabs)); assert.throws(() => get(a.id, P, {}));
    forget(a.id, P, tabs);
  }
  assert.throws(() => attachFile(P, tabs, Buffer.from('a\u0000b'), 'notes.txt'), /Choose a PNG, JPEG, WebP, PDF or text file/);
  assert.throws(() => attachFile(P, tabs, Buffer.from([0xff]), 'notes.txt'), /Choose a PNG, JPEG, WebP, PDF or text file/);
  const limit = attachFile(P, tabs, Buffer.alloc(200 * 1024, 97), 'notes.txt'); forget(limit.id, P, tabs);
  assert.throws(() => attachFile(P, tabs, Buffer.alloc(200 * 1024 + 1, 97), 'notes.txt'), /Choose a text file of 200 KB or less/);
  assert.throws(() => attachFile(P, tabs, Buffer.from('not a pdf'), 'report.pdf'), /Choose a PNG, JPEG, WebP, PDF or text file/);
  assert.throws(() => attachFile(P, tabs, Buffer.alloc(20 * 1024 * 1024 + 1), 'report.pdf'), /Choose a PDF of 20 MB or less/);
  assert.throws(() => attachFile(P, tabs, Buffer.alloc(20 * 1024 * 1024 + 1), 'archive.zip'), /Choose a PNG, JPEG, WebP, PDF or text file/);
  for (const [name, type] of [['report.PDF', ''], ['report', 'application/pdf']]) {
    const bytes = Buffer.from('%PDF-1.7\nfixture'), a = attachFile(P, tabs, bytes, name, type), stored = get(a.id, P, tabs);
    assert.equal(stored.kind, 'pdf'); assert.equal(stored.data, bytes.toString('base64')); assert.equal(a.thumbnail, undefined);
    stored.at -= 3600e3 + 1; assert.throws(() => get(a.id, P, tabs)); attachments.delete(a.id);
  }
  (async () => {
    const electronId = require.resolve('electron'), previous = require.cache[electronId], inspect = capture.inspect;
    let decoded = 0, empty = false;
    const image = { isEmpty: () => empty, resize() { assert.equal(empty, false); return this; }, toDataURL: () => 'data:image/png;base64,fixture', toJPEG: () => Buffer.from('fixture'), getSize: () => ({ width: 20 }) };
    require.cache[electronId] = { exports: { nativeImage: { createFromBuffer() { decoded++; return image; } } } };
    const wc = { getURL: () => 'https://fixture.test/' }, windowTabs = { wcOf: () => wc, spaceOf: () => 'home' }, otherTabs = {};
    try {
      const other = attachFile(P, otherTabs, Buffer.from('other window'), 'other.txt');
      let last = attachFile(P, windowTabs, Buffer.from('%PDF-1.7\nfixture'), 'old.pdf');
      const png = Buffer.from('89504e470d0a1a0a', 'hex');
      const next = attachImage(P, windowTabs, 1, png, 'image/png');
      assert.throws(() => get(last.id, P, windowTabs), /Select on page again/); last = next;
      const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
      const calls = decoded, file = attachFile(P, windowTabs, webp, 'fixture.webp');
      assert.equal(decoded, calls, 'WebP bypasses nativeImage'); assert.equal(file.thumbnail, undefined);
      assert.equal(get(file.id, P, windowTabs).image.data, webp.toString('base64'));
      assert.throws(() => get(last.id, P, windowTabs), /Select on page again/);
      for (const bad of [webp.subarray(0, -1), Buffer.concat([webp, Buffer.from([0])])]) assert.throws(() => attachFile(P, windowTabs, bad, 'bad.webp'), /Choose a PNG, JPEG, WebP, PDF or text file/);
      assert.ok(get(file.id, P, windowTabs), 'failed validation keeps the current attachment');
      empty = true;
      const attached = attachImage(P, windowTabs, 1, webp, 'image/webp');
      assert.equal(attached.thumbnail, undefined); assert.throws(() => get(file.id, P, windowTabs));
      empty = false;
      capture.inspect = async () => ({ selection: { rect: { x: 0, y: 0, width: 20, height: 20 }, text: 'Fixture', css: 'img', tag: 'img', links: [] } });
      let result;
      const s = { wc, document: documents.snapshot(wc), current: () => documents.current(wc, s.document), zoom: 1, b: { width: 100, height: 100 }, image: { crop: () => image }, P, tabs: windowTabs, id: 1, url: wc.getURL(), end: value => result = value };
      assert.equal((await pick(s, { x: 0, y: 0, commit: true })).ok, true);
      assert.throws(() => get(attached.id, P, windowTabs)); assert.ok(get(result.selection.id, P, windowTabs));
      assert.ok(get(other.id, P, otherTabs), 'replacement preserves other windows');
      closeWindow({ tabs: windowTabs }); closeWindow({ tabs: otherTabs });
    } finally { capture.inspect = inspect; if (previous) require.cache[electronId] = previous; else delete require.cache[electronId]; }
    console.log('page-selection self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
