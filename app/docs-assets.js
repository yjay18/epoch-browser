// Notes-only asset bytes; references remain plain Markdown everywhere else.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const MAX_BYTES = 10 * 1024 * 1024;
const ID = /^[a-f0-9]{32}\.(?:png|jpg|gif|webp)$/;
const reference = id => 'epoch-asset:' + id;
function idOf(ref) { const m = typeof ref === 'string' && /^(?:epoch|dot)-asset:(.+)$/.exec(ref); if (!m || !ID.test(m[1])) throw Error('Invalid image'); return m[1]; }
function refs(markdown) { return [...new Set([...String(markdown).matchAll(/(?:epoch|dot)-asset:([a-f0-9]{32}\.(?:png|jpg|gif|webp))\b/g)].map(m => m[1]))]; }
function directory(P) {
  if (!P || P.incognito || !P.dir) throw Error('Images unavailable');
  const dir = path.join(P.dir, 'docs', 'assets');
  if (fs.existsSync(dir) && (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(dir).isSymbolicLink())) throw Error('Invalid image');
  return dir;
}
function sniff(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_BYTES) throw Error('Invalid image');
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))) return 'gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'webp';
  throw Error('Invalid image');
}
function animatedGif(bytes) {
  if (bytes.length < 13) throw Error('Invalid image');
  let at = 13 + (bytes[10] & 128 ? 3 * (1 << ((bytes[10] & 7) + 1)) : 0), frames = 0;
  const skipBlocks = () => { while (at < bytes.length) { const size = bytes[at++]; if (!size) return; at += size; } throw Error('Invalid image'); };
  while (at < bytes.length) {
    const tag = bytes[at++];
    if (tag === 0x3b) return frames > 1;
    if (tag === 0x21) { at++; skipBlocks(); }
    else if (tag === 0x2c && at + 9 <= bytes.length) { const packed = bytes[at + 8]; at += 9 + (packed & 128 ? 3 * (1 << ((packed & 7) + 1)) : 0); at++; skipBlocks(); frames++; }
    else throw Error('Invalid image');
  }
  throw Error('Invalid image');
}
function animatedWebp(bytes) {
  for (let at = 12; at + 8 <= bytes.length;) {
    const tag = bytes.subarray(at, at + 4).toString('ascii'), size = bytes.readUInt32LE(at + 4);
    if (tag === 'ANIM' || tag === 'ANMF' || tag === 'VP8X' && size >= 1 && (bytes[at + 8] & 2)) return true;
    at += 8 + size + (size % 2);
  }
  return false;
}
function put(P, input, nativeImage = require('electron').nativeImage) {
  const dir = directory(P);
  if (!(input instanceof Uint8Array) || input.byteLength > MAX_BYTES) throw Error('Invalid image');
  let bytes = Buffer.from(input), type = sniff(bytes);
  // Animated GIF/WebP retain their frames. Every still becomes a metadata-free PNG.
  if (!(type === 'gif' && animatedGif(bytes)) && !(type === 'webp' && animatedWebp(bytes))) {
    const image = nativeImage.createFromBuffer(bytes); if (image.isEmpty()) throw Error('Invalid image');
    const size = image.getSize(); if (size.width * size.height > 40 * 1024 * 1024) throw Error('Invalid image');
    // Rebuild from pixels: nativeImage may otherwise return the original PNG and its metadata.
    bytes = nativeImage.createFromBitmap(image.toBitmap(), size).toPNG(); type = 'png'; if (!bytes.length || bytes.length > MAX_BYTES) throw Error('Invalid image');
  }
  const id = crypto.randomBytes(16).toString('hex') + '.' + type;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(dir, id), bytes, { mode: 0o600, flag: 'wx' });
  return reference(id);
}
async function add(P, input, { nativeImage, BrowserWindow } = require('electron')) {
  directory(P);
  if (!(input instanceof Uint8Array)) throw Error('Invalid image');
  let bytes = Buffer.from(input); const type = sniff(bytes);
  // nativeImage decodes PNG/JPEG only; Chromium decodes still GIF/WebP in an isolated, bridge-free page.
  if (type === 'gif' && !animatedGif(bytes) || type === 'webp' && !animatedWebp(bytes)) {
    const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'notes-image-' + crypto.randomBytes(12).toString('hex') } });
    let timer;
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', e => e.preventDefault());
      const pages = require('node:url').pathToFileURL(path.join(__dirname, 'pages') + path.sep).href;
      win.webContents.session.webRequest.onBeforeRequest((details, done) => done({ cancel: !details.url.startsWith(pages) && !details.url.startsWith('data:image/') }));
      const decoded = await Promise.race([(async () => {
        await win.loadFile(path.join(__dirname, 'pages', 'docs-print.html'));
        return win.webContents.executeJavaScript('window.decodeNoteImage(' + JSON.stringify('data:' + mime(type) + ';base64,' + bytes.toString('base64')) + ')');
      })(), new Promise((_resolve, reject) => { timer = setTimeout(() => reject(Error('Invalid image')), 10000); })]);
      if (typeof decoded !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(decoded) || decoded.length > Math.ceil(MAX_BYTES / 3) * 4 + 22) throw Error('Invalid image');
      bytes = Buffer.from(decoded.slice(22), 'base64');
      if (sniff(bytes) !== 'png') throw Error('Invalid image');
    } finally { clearTimeout(timer); if (!win.isDestroyed()) win.destroy(); }
  }
  return put(P, bytes, nativeImage);
}
function read(P, ref) {
  const id = idOf(ref), file = path.join(directory(P), id), fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { const stat = fs.fstatSync(fd); if (!stat.isFile() || stat.size > MAX_BYTES) throw Error('Invalid image'); const bytes = fs.readFileSync(fd); const type = sniff(bytes); return { bytes, type, id }; }
  finally { fs.closeSync(fd); }
}
const mime = type => 'image/' + (type === 'jpg' ? 'jpeg' : type);
function dataURL(P, ref) { const { bytes, type } = read(P, ref); return 'data:' + mime(type) + ';base64,' + bytes.toString('base64'); }
const FRESH_MS = 60 * 60 * 1000;
/** Unused images go: at once when a deleted note (`retired` Markdown) owned them, otherwise once they are FRESH_MS old. */
function cleanup(P, remaining, retired = []) {
  if (P?.incognito || !P?.dir) return;
  if (!Array.isArray(remaining)) throw Error('Remaining notes required');
  const used = new Set(remaining.flatMap(refs)), dir = directory(P);
  if (!fs.existsSync(dir)) return;
  const fresh = Date.now() - FRESH_MS, gone = new Set(retired.flatMap(refs));
  for (const id of fs.readdirSync(dir).filter(id => ID.test(id))) if (!used.has(id)) {
    // Failed unlinks remain on disk for the next load or purge sweep. A just-pasted image is not in saved Markdown yet.
    try { const file = path.join(dir, id); if (gone.has(id) || fs.statSync(file).mtimeMs <= fresh) fs.unlinkSync(file); } catch {}
  }
}
module.exports = { MAX_BYTES, idOf, refs, reference, sniff, animatedGif, animatedWebp, put, add, read, dataURL, cleanup };
