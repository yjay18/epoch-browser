// Native output writes only to owner-selected destinations; content is never HTML.
'use strict';
const fs = require('node:fs'), path = require('node:path'), assets = require('./docs-assets');
function filename(title) {
  const clean = title.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_'); let name = '';
  for (const letter of clean) { if (Buffer.byteLength(name + letter) > 180) break; name += letter; }
  return name.replace(/[. ]+$/g, '') || 'Untitled';
}
function bundle(P, title, markdown, parent) {
  const name = filename(title), folder = fs.mkdtempSync(path.join(parent, name + '-'));
  try {
    const ids = assets.refs(markdown), assetName = name + ' assets';
    // A new directory owns both outputs, so no existing file or symlink can be overwritten.
    fs.mkdirSync(path.join(folder, assetName), { mode: 0o700 });
    for (const id of ids) { const { bytes } = assets.read(P, assets.reference(id)), target = encodeURIComponent(assetName).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()) + '/' + id; fs.writeFileSync(path.join(folder, assetName, id), bytes, { flag: 'wx', mode: 0o600 }); markdown = markdown.split(assets.reference(id)).join(target).split('dot-asset:' + id).join(target); }
    fs.writeFileSync(path.join(folder, name + '.md'), markdown, { flag: 'wx', mode: 0o600 }); return folder;
  } catch (e) { fs.rmSync(folder, { recursive: true, force: true }); throw e; }
}
async function pdf(P, doc) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'notes-print-' + require('node:crypto').randomBytes(12).toString('hex') } });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    // Only installed print resources and in-memory images are admitted, including stylesheet fetches.
    const pages = require('node:url').pathToFileURL(path.join(__dirname, 'pages') + path.sep).href;
    win.webContents.session.webRequest.onBeforeRequest((details, done) => done({ cancel: !details.url.startsWith(pages) && !details.url.startsWith('data:image/') }));
    await win.loadFile(path.join(__dirname, 'pages', 'docs-print.html'));
    const look = require('./plugins').look(P, new Date(), false);
    // Retain the Look's typography and spacing, with legible light print colours.
    Object.assign(look.tokens, { bg: '#ffffff', fg: '#171717', soft: '#333333', muted: '#666666', hover: '#f4f4f4', line: '#dddddd', 'line-strong': '#bbbbbb', 'color-scheme': 'light' });
    await win.webContents.insertCSS(require('./looks').cssFor(look, 'docs'), { cssOrigin: 'user' });
    const images = Object.fromEntries(assets.refs(doc.markdown).map(id => [id, assets.dataURL(P, assets.reference(id))]));
    await win.webContents.executeJavaScript('window.renderNote(' + JSON.stringify({ title: doc.title, markdown: doc.markdown, images }) + ')');
    return await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  } finally { if (!win.isDestroyed()) win.destroy(); }
}
/** §180: one picture as a one-page PDF shaped like it (the canvas's Export PDF, so a marked-up page saves as a copy). */
async function imagePdf(png, clear = false) {
  const { BrowserWindow, nativeImage } = require('electron'), size = nativeImage.createFromBuffer(png).getSize();
  if (!size.width || !size.height) throw Error('Invalid drawing');
  const w = Math.min(size.width, 1240), h = Math.max(1, Math.round(size.height * w / size.width));
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, partition: 'draw-print-' + require('node:crypto').randomBytes(12).toString('hex') } });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.webContents.session.webRequest.onBeforeRequest((details, done) => done({ cancel: !details.url.startsWith('data:image/') }));
    await win.loadURL('about:blank'); // nothing but the picture: no stylesheet of its own to fight the page size
    await win.webContents.insertCSS(`@page { size: ${w}px ${h}px; margin: 0 } html, body { margin: 0; padding: 0; background: ${clear ? 'transparent' : '#fff'} } img { display: block; width: ${w}px; height: ${h}px }`);
    await win.webContents.executeJavaScript(`(() => { const i = new Image(); i.src = ${JSON.stringify('data:image/png;base64,' + png.toString('base64'))}; document.body.replaceChildren(i); return i.decode().then(() => true); })()`);
    return await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } });
  } finally { if (!win.isDestroyed()) win.destroy(); }
}
async function run({ W, profile }, doc, format, folder = false) {
  const { dialog } = require('electron');
  if (profile.incognito) throw Error('Export unavailable');
  if (format === 'markdown' && folder) {
    const result = await dialog.showOpenDialog(W.win, { properties: ['openDirectory', 'createDirectory'] });
    if (!result.canceled && result.filePaths.length === 1) bundle(profile, doc.title, doc.markdown, result.filePaths[0]);
  } else {
    const ext = format === 'pdf' ? 'pdf' : 'md', bytes = format === 'pdf' ? await pdf(profile, doc) : doc.markdown;
    const result = await dialog.showSaveDialog(W.win, { defaultPath: filename(doc.title) + '.' + ext, filters: [{ name: format === 'pdf' ? 'PDF' : 'Markdown', extensions: [ext] }] });
    if (!result.canceled && result.filePath) {
      write(result.filePath, bytes);
    }
  }
  return { ok: true };
}
function write(destination, bytes) {
  const refuseLink = () => { try { if (fs.lstatSync(destination).isSymbolicLink()) throw Error('Invalid destination'); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  refuseLink();
  const temporary = path.join(path.dirname(destination), '.epoch-export-' + require('node:crypto').randomBytes(16).toString('hex'));
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    refuseLink();
    fs.renameSync(temporary, destination);
  } finally { fs.rmSync(temporary, { force: true }); }
}
module.exports = { filename, bundle, pdf, run, write, imagePdf };
