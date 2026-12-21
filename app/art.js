// Per-profile PNG library and owner-only art/editor IPC. Generated art never enters the shared plugin library.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { writePrivate } = require('./store'), source = require('./image-source'), media = require('./media-ai');
const CAP = 200 * 1024 * 1024, ID = /^[a-f0-9]{32}$/, sessions = new WeakMap(), editorInputs = new WeakMap();
const fingerprint = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
let ctx;
function privateCheck(P) { if (!P || P.incognito) throw Error('Art is unavailable in private windows'); }
function index(value) {
  if (!value || value.v !== 1 || !Array.isArray(value.items) || value.items.length > 4000) throw Error('Art index is invalid');
  const ids = new Set();
  for (const r of value.items) {
    if (!r || !ID.test(r.id) || ids.has(r.id) || !Number.isSafeInteger(r.bytes) || r.bytes < 1 || r.bytes > source.MAX_IMAGE || !Number.isFinite(r.at) || r.at < 0 || typeof r.title !== 'string' || r.title.length > 120 || /[\x00-\x1f]/.test(r.title) || Object.keys(r).some(k => !['id', 'bytes', 'at', 'title'].includes(k))) throw Error('Art index is invalid');
    r.title = require('./media-text').redact(r.title);
    ids.add(r.id);
  }
  return value;
}
function library(P, limit = CAP) {
  privateCheck(P);
  const dir = path.join(P.dir, 'art'), file = path.join(dir, 'index.json');
  function regular(f) { const s = fs.lstatSync(f); if (s.isSymbolicLink() || !s.isFile()) throw Error('Art file is invalid'); return s; }
  function prepare() { if (fs.existsSync(dir) && (fs.lstatSync(dir).isSymbolicLink() || !fs.statSync(dir).isDirectory())) throw Error('Art folder is invalid'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }
  function load() {
    if (!fs.existsSync(dir)) return { v: 1, items: [] };
    if (fs.lstatSync(dir).isSymbolicLink()) throw Error('Art folder is invalid');
    if (!fs.existsSync(file)) return { v: 1, items: [] };
    if (regular(file).size > 2 * 1024 * 1024) throw Error('Art index is invalid');
    return index(JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  function used() { return fs.existsSync(dir) ? fs.readdirSync(dir).reduce((n, name) => n + regular(path.join(dir, name)).size, 0) : 0; }
  function read(id) {
    if (!ID.test(id) || !load().items.some(r => r.id === id)) throw Error('Choose an image from this library');
    const f = path.join(dir, id + '.png'), row = load().items.find(r => r.id === id); if (regular(f).size !== row.bytes || row.bytes > source.MAX_IMAGE) throw Error('Image is too large');
    const png = fs.readFileSync(f); if (source.sniff(png) !== 'image/png') throw Error('Art file is invalid'); return png;
  }
  function add(png, title = 'Make art') {
    if (source.sniff(png) !== 'image/png' || typeof title !== 'string') throw Error('Save a PNG image');
    require('./media-text').reject(title);
    prepare(); const before = load(), id = crypto.randomBytes(16).toString('hex');
    const row = { id, bytes: png.length, at: Date.now(), title: title.replace(/[\x00-\x1f]/g, ' ').slice(0, 120) };
    const next = index({ v: 1, items: [...before.items, row] }), json = JSON.stringify(next);
    if (used() + png.length + Buffer.byteLength(json) > limit) throw Error('Art library is full · 200 MB maximum');
    const image = path.join(dir, id + '.png'); writePrivate(image, png);
    try { writePrivate(file, json); } catch { fs.rmSync(image, { force: true }); throw Error('Art could not save'); }
    return row;
  }
  return { list: () => load().items, read, add, used };
}
function pngInput(value) {
  const bytes = require('./media-ipc').binary(value, source.MAX_IMAGE);
  if (!bytes || source.sniff(bytes) !== 'image/png') throw Error('Choose a PNG under 20 MB');
  const image = require('electron').nativeImage.createFromBuffer(bytes), size = image.getSize();
  if (image.isEmpty()) throw Error('Image could not open'); require('./image-tools').dimensions(size.width, size.height);
  return bytes;
}
function palette(P) {
  const tokens = require('./plugins').look(P).tokens;
  const hex = (value, fallback) => /^#[a-f0-9]{6}$/i.test(value || '') ? value : fallback;
  return [hex(tokens.accent, '#ff6a2b'), hex(tokens.fg, '#ecebe6'), hex(tokens.muted, '#858585')];
}
function open(W) { privateCheck(W.profile); return { ok: true, id: W.tabs.openInternal('art') }; }
function openEditor(W, bytes) {
  const mime = source.sniff(bytes); editorInputs.set(W, { bytes, mime });
  const existing = W.tabs.internalContents('image-edit'); for (const sender of existing) sessions.get(sender)?.stop();
  const id = W.tabs.openInternal('image-edit'), wc = W.tabs.wcOf(id);
  if (wc && !wc.isDestroyed()) wc.send('image:editor-source'); return { ok: true, id };
}
function use(P, id, target, dashboardId) {
  privateCheck(P); library(P).read(id);
  if (target === 'dashboard') {
    const d = require('./dashboards').of(P), board = d.get(dashboardId);
    if (!board) throw Error('Choose a dashboard');
    d.save(board.id, { ...board, background: 'art:' + id }, d.state.revision); require('./dashboards').syncBackground(P);
  } else if (target === 'accent') {
    const p = require('./plugins').of(P); p.configure({ accentImages: { ...p.data.accentImages, [require('./plugins').look(P).theme]: id } });
  } else throw Error('Choose a dashboard or look accent');
  return { ok: true };
}
function accent(P, theme) { if (P.incognito) return null; const id = require('./plugins').of(P).data.accentImages?.[theme]; try { return id ? 'data:image/png;base64,' + library(P).read(id).toString('base64') : null; } catch { return null; } }
function background(P, W, id) {
  const png = library(P).read(id.slice(4)), { WebContentsView } = require('electron');
  const view = new WebContentsView({ webPreferences: { ...(ctx?.isTest ? { offscreen: true } : {}), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); view.webContents.on('will-navigate', e => e.preventDefault());
  const html = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\';img-src data:;style-src \'unsafe-inline\'"><style>html,body{margin:0;height:100%;background:#000}img{width:100%;height:100%;object-fit:cover}</style><img alt="" src="data:image/png;base64,' + png.toString('base64') + '">';
  return { id, view, url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html), update() {}, close() { if (!view.webContents.isDestroyed()) view.webContents.close(); } };
}
function register(c) {
  ctx = c;
  const wrap = fn => async (p, meta) => { try { return await fn(p, meta); } catch (e) { if (e.mediaError === 'key-in-text') return { ...require('./media-text').KEY_IN_TEXT }; const known = ['Art is unavailable in private windows', 'Art library is full · 200 MB maximum', 'Art index is invalid', 'Choose a dashboard', 'Choose a PNG under 20 MB', 'Choose a smaller image']; return { ok: false, error: 'bad-input', message: known.includes(e.message) ? e.message : 'Image action could not finish · check the image and try again' }; } };
  const handle = (ch, fn, senders) => c.handle(ch, wrap(fn), senders);
  const state = sender => {
    if (!sessions.has(sender)) { const s = { calls: new Set(), gemini: new Set() }; sessions.set(sender, s); s.stop = () => { for (const ctrl of s.calls) ctrl.abort(); }; sender.once('destroyed', s.stop); sender.on('did-start-navigation', (_e, _u, same, main) => { if (main && !same) { s.stop(); s.gemini.clear(); } }); }
    return sessions.get(sender);
  };
  async function run(meta, work) { const s = state(meta.sender); if (s.calls.size) return { ok: false, message: 'Finish the current image request' }; const ctrl = new AbortController(); s.calls.add(ctrl); try { return await work(ctrl.signal); } finally { s.calls.delete(ctrl); } }
  handle('image:open-art', (_p, { W }) => open(W), ['shell', 'settings', 'dashboard']);
  handle('image:config', (_p, { profile: P }) => ({ ok: true, private: !!P.incognito, ...media.mediaOptions(P), sizes: media.SIZES, palette: palette(P), glyphs: require('./data/page-glyphs.json'), dashboards: P.incognito ? [] : require('./dashboards').of(P).list().dashboards.map(({ id, name }) => ({ id, name })) }), ['art', 'image-edit']);
  handle('image:library', (_p, { profile }) => ({ ok: true, items: library(profile).list() }), ['art']);
  handle('image:read-art', ({ id }, { profile }) => ({ ok: true, image: 'data:image/png;base64,' + library(profile).read(id).toString('base64') }), ['art']);
  handle('image:generate', (p, meta) => {
    privateCheck(meta.profile); require('./media-text').reject(p.prompt);
    if (typeof p.prompt !== 'string' || !p.prompt.trim() || p.prompt.length > 4000 || !media.SIZES.includes(p.size)) throw Error();
    return run(meta, async signal => {
      const lib = library(meta.profile); if (lib.used() >= CAP) return { ok: false, message: 'Art library is full · 200 MB maximum' };
      const items = [];
      // Each variation is separately gated/metered by the foundation; retain a successful first result if the next hits a cap.
      for (let i = 0; i < 2; i++) {
        const r = await media.generateImage(meta.profile, { prompt: p.prompt, size: p.size, background: p.background, feature: 'image', isTest: !!c.isTest, signal });
        if (!r.ok) return { ...r, items };
        if (signal.aborted) return { ok: false, message: 'Stopped', items };
        try { items.push(lib.add(pngInput(r.png), p.prompt)); } catch { return { ok: false, message: 'Art could not save · library limit is 200 MB', items }; }
      }
      return { ok: true, items };
    });
  }, ['art']);
  handle('image:save-library', ({ png, title }, { profile }) => { privateCheck(profile); require('./media-text').reject(title); return { ok: true, item: library(profile).add(pngInput(png), typeof title === 'string' ? title : 'Edited image') }; }, ['art', 'image-edit']);
  handle('image:use-art', ({ id, target, dashboardId }, { profile }) => use(profile, id, target, dashboardId), ['art']);
  handle('image:editor-source', (_p, { W }) => { const image = editorInputs.get(W); if (!image) return { ok: false, message: 'Open an image from its menu or a download' }; editorInputs.delete(W); return { ok: true, image: 'data:' + image.mime + ';base64,' + image.bytes.toString('base64') }; }, ['image-edit']);
  handle('image:edit', (p, meta) => {
    privateCheck(meta.profile); require('./media-text').reject(p.prompt); const image = pngInput(p.png);
    const prompts = { remove: 'Remove the background. Keep the subject unchanged with clean edges. Return a transparent PNG.', upscale: 'Upscale this image to twice its detail. Preserve all content. The requested output dimensions are the model limit.' };
    const prompt = (Object.hasOwn(prompts, p.tool) ? prompts[p.tool] : null) || (p.tool === 'prompt' && typeof p.prompt === 'string' && p.prompt.trim().length > 0 && p.prompt.length <= 4000 ? p.prompt : null);
    if (!prompt || !media.SIZES.includes(p.size)) throw Error();
    const mask = p.mask === undefined ? undefined : pngInput(p.mask);
    return run(meta, async signal => {
      const r = await media.editImage(meta.profile, { image, mask, mime: 'image/png', prompt, size: p.size,
        background: p.tool === 'remove' ? 'transparent' : 'opaque', feature: 'image', isTest: !!c.isTest, signal });
      if (!r.ok) return r;
      const png = pngInput(r.png);
      if (r.provider === 'gemini' && !signal.aborted) {
        // Only exact provider outputs from this editor may bypass the clipboard re-encode.
        const known = state(meta.sender).gemini;
        known.add(fingerprint(png));
        if (known.size > 12) known.delete(known.values().next().value);
      }
      return { ok: true, png: new Uint8Array(png), preserve: r.provider === 'gemini' };
    });
  }, ['image-edit']);
  handle('image:output', async ({ png, action }, { W, sender }) => {
    const bytes = pngInput(png), { clipboard, ClipboardItem, nativeImage, dialog } = require('electron');
    if (action === 'copy') {
      const output = sessions.get(sender)?.gemini.has(fingerprint(bytes)) ? bytes : nativeImage.createFromBuffer(bytes).toPNG();
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([output], { type: 'image/png' }) })]);
      return { ok: true, message: 'Copied' };
    }
    if (action !== 'save') throw Error();
    if (c.isTest) return { ok: true, message: 'Save dialog suppressed in tests' };
    const r = await dialog.showSaveDialog(W.win, { defaultPath: 'Epoch image.png', filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (!r.canceled && r.filePath) require('./docs-output').write(r.filePath, bytes);
    return { ok: !r.canceled };
  }, ['image-edit']);
  handle('image:stop', (_p, { sender, W }) => { state(sender).stop(); return { ok: true }; }, ['art', 'image-edit']);
}
module.exports = { CAP, ID, index, library, privateCheck, pngInput, palette, open, openEditor, use, accent, background, register };
