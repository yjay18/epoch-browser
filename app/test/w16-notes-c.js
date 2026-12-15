// Capture, assets and output boundaries with disposable profiles and fake native images.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const docs = require('../docs'), assets = require('../docs-assets'), output = require('../docs-output'), capture = require('../docs-capture'), M = require('../pages/docs-blocks');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4+uH5fwAJdgPM0sM4DwAAAABJRU5ErkJggg==', 'base64');
function assetSweepRegression(nativeImage) {
  for (const retry of ['load', 'purge', 'delete']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-asset-sweep-')), P = { dir }; let s;
    try {
      s = docs.create(P);
      const old = new Date(Date.now() - 2 * 3600e3), md = ref => '![](' + ref + ')';
      const put = () => { const ref = assets.put(P, png, nativeImage); fs.utimesSync(path.join(dir, 'docs/assets', assets.idOf(ref)), old, old); return ref; }; // the sweep spares images under an hour old (156)
      const active = put(), trashed = put(), templated = put(), orphan = put(), nextOrphan = put();
      const note = s.add({ title: 'Active', markdown: md(active) });
      const trash = s.add({ title: 'Trash revision', markdown: md(trashed) });
      s.update(trash.id, { markdown: 'Still owned by a revision' }); s.remove(trash.id);
      s.templates.add('Retained template', md(templated));
      const removed = s.templates.add('Only reference', md(orphan));
      const unlink = fs.unlinkSync; let attempts = 0;
      try {
        fs.unlinkSync = file => { if (file === path.join(dir, 'docs/assets', assets.idOf(orphan))) { attempts++; throw Object.assign(Error('Denied'), { code: 'EACCES' }); } return unlink(file); };
        a.doesNotThrow(() => s.templates.remove(removed.id), 'asset unlink failure must not block template deletion');
        a.ok(attempts > 0); a.ok(!s.templates.list().some(t => t.id === removed.id));
        a.ok(!JSON.parse(fs.readFileSync(path.join(dir, 'docs/templates.json'))).some(t => t.id === removed.id));
        a.ok(assets.read(P, orphan)); a.throws(() => assets.read(P, nextOrphan), 'one failure must not stop the sweep');
        s.purgeTrash(); a.ok(attempts > 1, 'purge retries without a deleted template record');
        if (retry === 'load') { s.dispose(); s = docs.create(P); a.ok(assets.read(P, orphan), 'load survives unlink failure'); }
      } finally { fs.unlinkSync = unlink; }
      if (retry === 'load') { s.dispose(); s = docs.create(P); }
      if (retry === 'purge') s.purgeTrash();
      if (retry === 'delete') { s.remove(note.id); s.hardDelete(note.id); }
      a.throws(() => assets.read(P, orphan), retry + ' reclaims the orphan');
      if (retry !== 'delete') a.ok(assets.read(P, active));
      a.ok(assets.read(P, trashed)); a.ok(assets.read(P, templated));
      const failedDeleteRef = put(), failedDelete = s.add({ title: 'Delete with failed unlink', markdown: md(failedDeleteRef) }); s.remove(failedDelete.id);
      try { fs.unlinkSync = () => { throw Object.assign(Error('Denied'), { code: 'EACCES' }); }; a.doesNotThrow(() => s.hardDelete(failedDelete.id)); }
      finally { fs.unlinkSync = unlink; }
      a.ok(!s.trash().some(d => d.id === failedDelete.id)); a.ok(assets.read(P, failedDeleteRef));
      s.purgeTrash(); a.throws(() => assets.read(P, failedDeleteRef));
      const retained = put(), pending = s.add({ title: 'Failed metadata delete', markdown: md(retained) }); s.remove(pending.id);
      const rm = fs.rmSync, file = path.join(dir, 'docs', pending.id + '.json');
      try { fs.rmSync = (target, options) => { if (target === file) throw Object.assign(Error('Denied'), { code: 'EACCES' }); return rm(target, options); }; a.throws(() => s.hardDelete(pending.id), { code: 'EACCES' }); }
      finally { fs.rmSync = rm; }
      a.ok(fs.existsSync(file)); a.ok(s.trash().some(d => d.id === pending.id)); a.ok(assets.read(P, retained));
      if (retry === 'load') {
        const unowned = put(), disk = require('../store'), readJson = disk.readJson;
        s.dispose();
        try { disk.readJson = (target, ...args) => { if (target === file) throw Error('Unreadable note'); return readJson(target, ...args); }; s = docs.create(P); }
        finally { disk.readJson = readJson; }
        s.purgeTrash(); a.ok(assets.read(P, retained)); a.ok(assets.read(P, unowned));
        s.dispose(); s = docs.create(P); a.ok(assets.read(P, retained)); a.throws(() => assets.read(P, unowned));
      }
      s.hardDelete(pending.id); a.throws(() => assets.read(P, retained));
    } finally { s?.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
  }
}
async function imageDecodeRegression(P, nativeImage) {
  let dimensions = { naturalWidth: 2, naturalHeight: 2 }, fail = false, windows = 0, destroyed = 0;
  const window = {}, image = class { constructor() { Object.assign(this, dimensions); } async decode() {} };
  const document = { createElement: tag => { a.equal(tag, 'canvas'); return { getContext: () => ({ drawImage() {} }), toDataURL: type => { a.equal(type, 'image/png'); return 'data:image/png;base64,' + png.toString('base64'); } }; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/docs-print'), 'utf8'), { window, document, Image: image });
  const BrowserWindow = class {
    constructor(options) {
      windows++; a.equal(options.show, false); a.equal(options.webPreferences.offscreen, true); a.equal(options.webPreferences.sandbox, true); a.equal(options.webPreferences.nodeIntegration, false); a.equal(options.webPreferences.preload, undefined); a.ok(!options.webPreferences.partition.startsWith('persist:'));
      this.webContents = { setWindowOpenHandler: fn => a.equal(fn().action, 'deny'), on() {}, session: { webRequest: { onBeforeRequest: fn => {
        for (const url of ['https://remote.test/', 'file:///etc/passwd']) fn({ url }, result => a.equal(result.cancel, true));
      } } }, executeJavaScript: async code => { if (fail) throw Error('Decode failed'); return vm.runInNewContext(code, { window }); } };
    }
    async loadFile(file) { a.equal(path.basename(file), 'docs-print.html'); }
    isDestroyed() { return !!this.closed; } destroy() { this.closed = true; destroyed++; }
  };
  const electron = { nativeImage, BrowserWindow };
  const gif = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
  const webp = Buffer.alloc(30); webp.write('RIFF'); webp.write('WEBPVP8X', 8); webp.writeUInt32LE(10, 16);
  for (const input of [gif, webp]) {
    a.throws(() => assets.put(P, input, nativeImage), /Invalid image/, 'nativeImage cannot decode these still formats');
    const ref = await assets.add(P, input, electron); a.ok(ref.endsWith('.png')); a.deepEqual(assets.read(P, ref).bytes, png);
  }
  a.equal(windows, 2); a.equal(destroyed, windows);
  webp[20] = 2; const animated = await assets.add(P, webp, electron); a.ok(animated.endsWith('.webp')); a.deepEqual(assets.read(P, animated).bytes, webp); a.equal(windows, 2);
  dimensions = { naturalWidth: 100000, naturalHeight: 100000 }; await a.rejects(assets.add(P, gif, electron), /Invalid image/); a.equal(destroyed, windows);
  fail = true; await a.rejects(assets.add(P, gif, electron), /Decode failed/); a.equal(destroyed, windows);
  const before = windows; await a.rejects(assets.add({ incognito: true }, gif, electron)); a.equal(windows, before);
}
async function previewRegression() {
  const { EventEmitter } = require('node:events'), baseRequire = require('node:module').createRequire(require.resolve('../plugin-host'));
  const loads = [], listeners = [], handlers = new Map(), profile = { id: 'preview-fixture' };
  const snapshot = { manifest: { id: 'fixture', provides: ['background'], entries: { background: 'art.html' }, capabilities: [], settings: {} }, files: {} };
  const edit = { pending: snapshot, versions: [], previewed: null };
  const store = { state: () => ({ settings: {} }), edit: () => edit, markPreview: (_id, shown) => { if (shown === edit.pending) edit.previewed = shown; }, resolve: () => {
    a.equal(edit.previewed, edit.pending); edit.versions.push(edit.pending); edit.pending = null; listeners.forEach(fn => fn(profile, 'code')); return { ok: true };
  } };
  const plugins = { of: () => store, entries: new Map([['fixture', {}]]), onChange: fn => listeners.push(fn) };
  class WebContentsView {
    constructor() {
      const wc = this.webContents = new EventEmitter();
      Object.assign(wc, { isDestroyed: () => !!wc.closed, close() { wc.closed = true; wc.emit('destroyed'); }, setWindowOpenHandler() {}, setAudioMuted() {}, executeJavaScript: async () => true,
        loadURL: () => new Promise((_resolve, reject) => loads.push(reject)) });
    }
    setBackgroundColor() {} setBounds() {} getVisible() { return true; }
  }
  const session = { fromPartition: () => Object.assign(new EventEmitter(), { protocol: { handle() {}, unhandle() {} }, webRequest: { onBeforeRequest() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {} }) };
  const owner = { win: { contentView: { addChildView() {}, removeChildView() {} } }, tabs: { activeId() {}, viewOf: () => ({ getBounds: () => ({}) }) }, shellView: { webContents: { send() {} } } };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../plugin-host'), 'utf8'), { module, require: name => name === 'electron' ? { WebContentsView, session } : name === './plugins' ? plugins : name === './profiles' ? { windowOf: () => owner, base: p => p } : name === './scene-info' ? { timeText() {}, hour12() {}, dateText() {}, country() {} } : baseRequire(name),
    setInterval: () => ({ unref() {} }), clearInterval() {}, setTimeout: () => ({ unref() {} }), clearTimeout() {} });
  const host = module.exports; host.register({ handle: (name, fn) => handlers.set(name, fn) });
  host.preview(profile, 'fixture'); const old = host.previews.get(profile.id);
  host.closePreview(profile); host.preview(profile, 'fixture'); const current = host.previews.get(profile.id);
  loads[0](Error('Old load aborted')); await Promise.resolve(); await Promise.resolve();
  a.equal(host.previews.get(profile.id), current, 'a retired load rejection cannot close the new preview');
  old.stop(); old.view.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'Escape' });
  a.equal(host.previews.get(profile.id), current, 'retired callbacks cannot close the new preview');
  current.view.webContents.emit('did-finish-load');
  a.equal(handlers.get('plugins:preview-resolve')({ apply: true }, { profile }).ok, true); a.equal(edit.versions.length, 1); a.equal(host.previews.has(profile.id), false);
  edit.pending = snapshot; host.preview(profile, 'fixture'); loads.at(-1)(Error('Current load failed')); await Promise.resolve(); await Promise.resolve(); a.equal(host.previews.has(profile.id), false, 'a live failure still closes its own preview');
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w16-c-')), P = { id: 'w16-c', dir }, Q = { id: 'w16-other', dir: path.join(dir, 'other') }, privateP = { id: 'private', incognito: true, get dir() { throw Error('Private path accessed'); } };
  let encodes = 0;
  const nativeImage = { createFromBuffer: bytes => ({ isEmpty: () => !['png', 'jpg'].includes(assets.sniff(bytes)), getSize: () => ({ width: 1, height: 1 }), toBitmap: () => Buffer.alloc(4), toPNG: () => { throw Error('Must rebuild pixels to strip PNG metadata'); } }), createFromBitmap: () => ({ toPNG: () => { encodes++; return png; } }) };
  try {
    const s = docs.of(P), note = s.add({ title: 'Field / notes', markdown: 'Original' });
    const ref = assets.put(P, png, nativeImage); a.equal(encodes, 1); a.deepEqual(assets.read(P, ref).bytes, png); a.match(assets.dataURL(P, ref), /^data:image\/png;base64,/);
    a.equal(fs.statSync(path.join(dir, 'docs/assets', assets.idOf(ref))).mode & 0o777, 0o600);
    a.throws(() => assets.put(privateP, png, nativeImage)); a.throws(() => assets.read(Q, ref)); a.throws(() => assets.read(privateP, ref));
    const legacyRef = ref.replace(/^epoch-asset:/, 'dot-asset:');
    a.equal(assets.idOf(legacyRef), assets.idOf(ref)); a.deepEqual([...assets.refs('![](' + legacyRef + ')')], [assets.idOf(ref)]); a.deepEqual(assets.read(P, legacyRef), assets.read(P, ref));
    for (const bad of ['epoch-asset:../notes.json', 'dot-asset:../notes.json', 'epoch-asset:%2e%2e/x', 'file:///tmp/a', ref + '?x', ref + '/x']) a.throws(() => assets.read(P, bad));
    for (const input of [Buffer.from('<svg/>'), Buffer.alloc(assets.MAX_BYTES + 1), new Uint8Array(), [], 'png']) a.throws(() => assets.put(P, input, nativeImage));
    const gifFrame = Buffer.from([0x2c,0,0,0,0,1,0,1,0,0,2,2,0x44,1,0]);
    const gifHeader = Buffer.from('47494638396101000100800000000000ffffff', 'hex');
    const gifBytes = Buffer.concat([gifHeader, gifFrame, gifFrame, Buffer.from([0x3b])]);
    const gif = assets.put(P, gifBytes, nativeImage); a.ok(gif.endsWith('.gif')); a.equal(encodes, 1);
    a.equal(assets.animatedGif(Buffer.concat([gifHeader, gifFrame, Buffer.from([0x3b])])), false);
    a.throws(() => assets.animatedGif(Buffer.from('GIF89a')));
    const webp = Buffer.alloc(30); webp.write('RIFF'); webp.write('WEBPVP8X', 8); webp.writeUInt32LE(10, 16); webp[20] = 2;
    a.ok(assets.put(P, webp, nativeImage).endsWith('.webp')); a.equal(encodes, 1); webp[20] = 0; a.throws(() => assets.put(P, webp, nativeImage), /Invalid image/);
    const imageMD = '![](' + ref + ')';
    for (const md of [imageMD, 'Before\r\n\r\n' + imageMD + '\r\n\r\nAfter']) { a.equal(M.serialize(M.parse(md)), md); a.equal(M.parse(md).blocks.find(b => b.type === 'image').text, ref); }
    a.equal(M.parse('![remote](https://image.test/x)').blocks[0].type, 'paragraph');
    s.update(note.id, { markdown: imageMD });
    const exported = output.bundle(P, note.title, imageMD, dir), md = fs.readFileSync(path.join(exported, 'Field _ notes.md'), 'utf8');
    a.match(md, /Field%20_%20notes%20assets\//); a.ok(!md.includes('epoch-asset:') && !md.includes('dot-asset:')); a.deepEqual(fs.readFileSync(path.join(exported, 'Field _ notes assets', assets.idOf(ref))), png);
    a.notEqual(output.bundle(P, note.title, imageMD, dir), exported); a.equal(output.filename('../bad:*'), '.._bad__'); a.equal(output.filename('..'), 'Untitled'); a.ok(Buffer.byteLength(output.filename('界'.repeat(200))) <= 180); a.ok(!output.filename('😀'.repeat(200)).includes('\ufffd'));
    const special = output.bundle(P, "A#B(idea)", imageMD, dir); a.match(fs.readFileSync(path.join(special, 'A#B(idea).md'), 'utf8'), /A%23B%28idea%29%20assets/);
    // A partial ENOSPC write or failed replace must leave the owner's previous export intact.
    const destination = path.join(dir, 'existing.md'), prior = 'Previous export'; fs.writeFileSync(destination, prior);
    const writeFile = fs.writeFileSync, rename = fs.renameSync, beforeFiles = fs.readdirSync(dir);
    try {
      fs.writeFileSync = (fd) => { a.equal(typeof fd, 'number'); writeFile(fd, 'partial'); throw Object.assign(Error('Full'), { code: 'ENOSPC' }); };
      a.throws(() => output.write(destination, 'Replacement'), { code: 'ENOSPC' });
    } finally { fs.writeFileSync = writeFile; }
    a.equal(fs.readFileSync(destination, 'utf8'), prior); a.deepEqual(fs.readdirSync(dir), beforeFiles);
    try { fs.renameSync = () => { throw Object.assign(Error('Denied'), { code: 'EACCES' }); }; a.throws(() => output.write(destination, png), { code: 'EACCES' }); } finally { fs.renameSync = rename; }
    a.equal(fs.readFileSync(destination, 'utf8'), prior); a.deepEqual(fs.readdirSync(dir), beforeFiles);
    output.write(destination, 'Replacement'); a.equal(fs.readFileSync(destination, 'utf8'), 'Replacement');
    const link = path.join(dir, 'link.md'); fs.symlinkSync(destination, link); a.throws(() => output.write(link, 'Bad')); a.equal(fs.readFileSync(destination, 'utf8'), 'Replacement');
    a.throws(() => assets.cleanup(P, imageMD));
    const retiredRef = assets.put(P, png, nativeImage), retired = s.add({ title: 'Retired', markdown: '![](' + retiredRef + ')' }); s.remove(retired.id); a.ok(assets.read(P, retiredRef)); s.trashRestore(retired.id); a.ok(assets.read(P, retiredRef)); s.remove(retired.id); s.hardDelete(retired.id); a.throws(() => assets.read(P, retiredRef));
    // 156: an image pasted moments ago is not in saved Markdown yet, so a sweep keeps it until it is an hour old
    { const pasted = assets.put(P, png, nativeImage), file = path.join(P.dir, 'docs', 'assets', assets.idOf(pasted)); assets.cleanup(P, []); a.ok(assets.read(P, pasted)); const old = new Date(Date.now() - 2 * 3600e3); fs.utimesSync(file, old, old); assets.cleanup(P, []); a.throws(() => assets.read(P, pasted)); }
    // Legacy records still migrate their placement defaults, with no asset schema field.
    const legacy = s.get(note.id); delete legacy.folderId; delete legacy.placementVersion; delete legacy.order; fs.writeFileSync(path.join(dir, 'docs', note.id + '.json'), JSON.stringify(legacy));
    const migrated = docs.create(P); a.equal(migrated.get(note.id).folderId, null); a.equal(migrated.get(note.id).markdown, imageMD); migrated.dispose();
    const shared = s.add({ title: 'Shared', markdown: imageMD }); s.remove(note.id); s.hardDelete(note.id); a.deepEqual(assets.read(P, ref).bytes, png);
    s.update(shared.id, { markdown: 'No image' }); // A saved revision still owns the asset.
    const second = s.add({ title: 'Last', markdown: imageMD }); s.remove(second.id); s.hardDelete(second.id); a.deepEqual(assets.read(P, ref).bytes, png); s.remove(shared.id); s.hardDelete(shared.id); a.throws(() => assets.read(P, ref));
    const undoRef = assets.put(P, png, nativeImage), undoNote = s.add({ title: 'Undoable', markdown: '![](' + undoRef + ')' }), token = s.remove(undoNote.id);
    a.ok(assets.read(P, undoRef)); s.undo(token); a.equal(s.get(undoNote.id).markdown, '![](' + undoRef + ')');
    const text = capture.quote('**plain**\n<img src=x>', '[Page] *title*', 'https://page.test/a(b)?x=1');
    a.match(text, /> \\\*\\\*plain/); a.ok(text.includes('\\[Page\\]')); a.ok(text.includes('\\<img')); a.throws(() => capture.quote('text', 'Title', 'file:///tmp/x')); a.throws(() => capture.quote('', 'T', 'https://x.test'));
    const wc = { isDestroyed: () => false, executeJavaScript: async code => { if (code.includes('leave')) { const d = s.get(undoNote.id); s.update(d.id, { markdown: 'Unsaved draft' }, 'owner', d.updatedAt); return true; } return true; } };
    capture.register({ windows: () => [{ profile: P, tabs: { internalContents: kind => kind === 'docs' ? [wc] : [] } }] });
    const clipped = await capture.capture(P, undoNote.id, text); a.ok(clipped.markdown.startsWith('Unsaved draft\n\n> ')); a.equal(clipped.revisions.at(-1).markdown, 'Unsaved draft');
    s.lock(undoNote.id, 'unreachable editor', true); await a.rejects(capture.capture(P, undoNote.id, text)); s.release('unreachable editor');
    await a.rejects(capture.capture(privateP, undefined, text));
    const manager = { wcOf: () => ({ getURL: () => 'https://page.test/', getTitle: () => 'Page' }) };
    a.equal(capture.menuItems(1, { selectionText: 'text' }, P, manager)[0].submenu.length, Math.min(5, s.list().length) + 1);
    a.deepEqual(capture.menuItems(1, { selectionText: '' }, P, manager), []); a.deepEqual(capture.menuItems(1, { selectionText: 'text' }, privateP, manager), []); a.deepEqual(capture.menuItems(1, { selectionText: 'text' }, P, { wcOf: () => ({ getURL: () => 'epoch://docs' }) }), []);
    const handlers = new Map(); docs.register({ windows: () => [], handle: (name, fn, from) => handlers.set(name, { fn, from }) });
    const sender = { once() {}, on() {} }, meta = { profile: P, sender };
    for (const name of ['image-add', 'image-read', 'export']) { a.deepEqual(handlers.get('docs:' + name).from, ['docs', 'notes-panel']); a.equal((await handlers.get('docs:' + name).fn({ surprise: true }, meta)).ok, false); }
    for (const payload of [{ reference: '../x' }, { reference: 1 }, { reference: 'epoch-asset:abc' }, { reference: 'dot-asset:abc' }]) a.equal((await handlers.get('docs:image-read').fn(payload, meta)).ok, false);
    for (const payload of [{ id: undoNote.id, bytes: 'bad' }, { id: '../x', bytes: png }]) a.equal((await handlers.get('docs:image-add').fn(payload, meta)).ok, false);
    for (const payload of [{ id: undoNote.id, title: 'T', markdown: '', format: 'html', folder: false }, { id: undoNote.id, title: 'T', markdown: '', format: 'pdf', folder: true }]) a.equal((await handlers.get('docs:export').fn(payload, meta)).ok, false);
    // Trash retains current and revision assets; every permanent-delete IPC shares cleanup.
    const fixture = title => { const reference = assets.put(P, png, nativeImage); return { reference, note: s.add({ title, markdown: '![](' + reference + ')' }) }; };
    const forever = fixture('Delete forever image'), empty = fixture('Empty trash image');
    s.remove(forever.note.id); s.remove(empty.note.id);
    a.ok(assets.read(P, forever.reference)); a.ok(assets.read(P, empty.reference));
    a.equal((await handlers.get('docs:hard-delete').fn({ id: forever.note.id, confirmed: true }, meta)).ok, true); a.throws(() => assets.read(P, forever.reference));
    a.equal((await handlers.get('docs:empty-trash').fn({ confirmed: true }, meta)).ok, true); a.throws(() => assets.read(P, empty.reference));
    const expiry = fixture('Purge image'); s.remove(expiry.note.id); a.ok(assets.read(P, expiry.reference));
    s.purgeTrash(Date.now() + docs.TRASH_AGE); a.throws(() => assets.read(P, expiry.reference));
    const loadExpiry = fixture('Load purge image'); s.remove(loadExpiry.note.id);
    const loadFile = path.join(dir, 'docs', loadExpiry.note.id + '.json'), loadRecord = JSON.parse(fs.readFileSync(loadFile)); loadRecord.deletedAt = Date.now() - docs.TRASH_AGE; fs.writeFileSync(loadFile, JSON.stringify(loadRecord));
    const reloaded = docs.create(P); a.ok(!reloaded.trash().some(d => d.id === loadExpiry.note.id)); a.throws(() => assets.read(P, loadExpiry.reference)); reloaded.dispose(); s.hardDelete(loadExpiry.note.id);
    const trashRef = assets.put(P, png, nativeImage), survivor = s.add({ title: 'Trashed revision', markdown: '![](' + trashRef + ')' });
    s.update(survivor.id, { markdown: 'Image remains in revision' }); s.remove(survivor.id);
    const lastActive = s.add({ title: 'Active reference', markdown: '![](' + trashRef + ')' }); s.remove(lastActive.id); s.hardDelete(lastActive.id); a.ok(assets.read(P, trashRef));
    s.trashRestore(survivor.id); a.ok(assets.read(P, trashRef)); s.remove(survivor.id); s.hardDelete(survivor.id); a.throws(() => assets.read(P, trashRef));
    // Templates own assets independently of their source, including after every purge route and reload.
    for (const route of ['forever', 'empty', 'expiry', 'load']) {
      const { note: source, reference } = fixture('Template source ' + route);
      const saved = await handlers.get('docs:template-save').fn({ id: source.id }, meta); a.equal(saved.ok, true);
      const template = saved.template, twin = s.templates.add('Second template', source.markdown);
      s.remove(source.id);
      if (route === 'forever') a.equal((await handlers.get('docs:hard-delete').fn({ id: source.id, confirmed: true }, meta)).ok, true);
      if (route === 'empty') a.equal((await handlers.get('docs:empty-trash').fn({ confirmed: true }, meta)).ok, true);
      if (route === 'expiry') s.purgeTrash(Date.now() + docs.TRASH_AGE);
      if (route === 'load') {
        const file = path.join(dir, 'docs', source.id + '.json'), record = JSON.parse(fs.readFileSync(file)); record.deletedAt = Date.now() - docs.TRASH_AGE; fs.writeFileSync(file, JSON.stringify(record));
        const loaded = docs.create(P); a.ok(!loaded.trash().some(d => d.id === source.id)); a.deepEqual(assets.read(P, reference).bytes, png); loaded.dispose(); s.hardDelete(source.id);
      }
      a.deepEqual(assets.read(P, reference).bytes, png, route + ' preserves the template image');
      const made = await handlers.get('docs:template-create').fn({ id: template.id }, meta); a.equal(made.ok, true); a.equal(made.doc.markdown, source.markdown);
      const persisted = docs.create(P); a.ok(persisted.templates.list().some(t => t.id === template.id)); a.equal(persisted.get(made.doc.id).markdown, source.markdown); persisted.dispose();
      // Deleting a template keeps other templates, active notes and trashed revision references alive.
      a.equal((await handlers.get('docs:template-delete').fn({ id: template.id, confirmed: true }, meta)).ok, true); a.ok(assets.read(P, reference));
      s.templates.remove(twin.id); a.ok(assets.read(P, reference));
      const last = s.templates.add('Last template', source.markdown);
      s.update(made.doc.id, { markdown: 'Image in revision' }); s.remove(made.doc.id);
      s.templates.remove(last.id); a.ok(assets.read(P, reference));
      const sole = s.templates.add('Sole reference', source.markdown); s.hardDelete(made.doc.id); a.ok(assets.read(P, reference));
      const disk = require('../store'), write = disk.writePrivate;
      try { disk.writePrivate = () => { throw Error('Storage unavailable'); }; a.throws(() => s.templates.remove(sole.id), /Storage unavailable/); }
      finally { disk.writePrivate = write; }
      a.ok(s.templates.list().some(t => t.id === sole.id)); a.ok(assets.read(P, reference));
      s.templates.remove(sole.id); a.throws(() => assets.read(P, reference));
    }
    // Recent capture choices and export reject Trash, including an already-open menu target.
    const excluded = s.add({ title: 'Recent trashed note', markdown: 'Saved content' }); s.remove(excluded.id);
    const sketch = s.addDrawing({ title: 'Board sketch' });
    const recent = capture.menuItems(1, { selectionText: 'text' }, P, manager)[0].submenu;
    a.ok(!recent.some(item => item.label === excluded.title)); a.ok(!recent.some(item => item.label === sketch.doc.title), 'drawing notes are excluded from Add to note'); a.deepEqual(recent.slice(1).map(item => item.label), s.list().filter(d => !('drawing' in d)).slice(0, 5).map(d => d.title.replace(/&/g, '&&')));
    s.remove(sketch.doc.id); s.hardDelete(sketch.doc.id);
    await a.rejects(capture.capture(P, excluded.id, text), /Doc not found/);
    const originalOutput = output.run; let outputs = 0;
    try { output.run = async () => { outputs++; return { ok: true }; };
      const payload = { id: excluded.id, title: excluded.title, markdown: excluded.markdown, format: 'pdf', folder: false };
      a.equal((await handlers.get('docs:export').fn(payload, meta)).ok, false); a.equal(outputs, 0);
      s.trashRestore(excluded.id); a.equal((await handlers.get('docs:export').fn(payload, meta)).ok, true); a.equal(outputs, 1);
    } finally { output.run = originalOutput; }
    const template = s.templates.add('Clip template', 'Template {{date}}'), fromTemplate = await handlers.get('docs:template-create').fn({ id: template.id }, meta);
    a.equal(fromTemplate.ok, true); const appended = await capture.capture(P, fromTemplate.doc.id, text); a.ok(appended.markdown.startsWith(fromTemplate.doc.markdown + '\n\n')); a.equal(appended.revisions.at(-1).markdown, fromTemplate.doc.markdown);
    // Production editor: paste and drop wait for storage, then delete one atomic image block.
    const { Node, document, window } = require('./docs-dom-fixture')(); window.EpochDocsBlocks = M;
    window.EpochChatMarkdown = { render: (md, opts) => require('../pages/chat-markdown').render(md, { ...opts, document }) };
    vm.runInNewContext(fs.readFileSync(require.resolve('../pages/docs-block-editor'), 'utf8'), { window, document, structuredClone, Uint8Array });
    const parent = new Node('main'), root = new Node('article'); parent.append(root);
    const localRef = assets.put(P, png, nativeImage); let failures = 0;
    let reads = 0;
    const editor = window.EpochDocsBlockEditor.mount(root, { change() {}, imageRead: async () => { reads++; return { ok: true, url: 'data:image/png;base64,eA==' }; }, imagePaste: async () => ({ ok: true, reference: localRef }), imageError: () => failures++ });
    editor.set('Text'); editor.restore({ block: 0, offset: 4 });
    root.onpaste({ preventDefault() {}, clipboardData: { files: [{ size: png.length, arrayBuffer: async () => png }], getData: () => '' } }); a.ok(editor.pending); await editor.pending;
    a.ok(editor.markdown.includes('![](' + localRef + ')')); a.ok(root.querySelector('.doc-image')); a.equal(failures, 0);
    const image = root.querySelector('.doc-image'); root.onkeydown({ key: 'Backspace', target: image, preventDefault() {}, stopPropagation() {} }); a.ok(!editor.markdown.includes(localRef));
    root.ondrop({ preventDefault() {}, dataTransfer: { files: [{ size: png.length, arrayBuffer: async () => png }] } }); await editor.pending; a.ok(editor.markdown.includes(localRef)); a.equal(reads, 1, 'one read per image, however often it renders (156)');
    editor.set('```js\nconst value = 1;\n```'); editor.restore({ block: 0, offset: 0 }); root.onpaste({ preventDefault() {}, clipboardData: { files: [{ size: png.length, arrayBuffer: async () => png }] } }); await editor.pending; a.ok(editor.markdown.startsWith('```js\nconst value = 1;\n```')); a.ok(root.querySelector('.doc-image'));
    const paste = async (count = 1) => { root.onpaste({ preventDefault() {}, clipboardData: { files: Array.from({ length: count }, () => ({ size: png.length, arrayBuffer: async () => png })) } }); await editor.pending; };
    for (const original of ['- [x] Done', '- [ ] Done', '## Done', '  3. Done', '> Done']) {
      for (const drop of [false, true]) {
        editor.set(original + '\r\n\r\nUntouched'); editor.restore({ block: 0, offset: 4 });
        if (drop) { root.ondrop({ preventDefault() {}, dataTransfer: { files: [{ size: png.length, arrayBuffer: async () => png }] } }); await editor.pending; } else await paste();
        a.ok(editor.markdown.startsWith(original + '\n\n![]('), original + ' retains its type/state');
        a.ok(editor.markdown.endsWith('\r\n\r\nUntouched')); a.equal(M.parse(editor.markdown).blocks[0].type, M.parse(original).blocks[0].type);
      }
    }
    editor.set('- [x] **Done later**'); editor.restore({ block: 0, offset: 4 }); await paste();
    a.equal(editor.markdown, '- [x] **Done**\n\n![](' + localRef + ')\n\n- [x] ** later**');
    editor.set('## Done'); editor.restore({ block: 0, offset: 0 }); await paste(2);
    a.equal(M.parse(editor.markdown).blocks.filter(b => b.type === 'image').length, 2); a.ok(editor.markdown.endsWith('## Done'));
    editor.dispose();
    // Render production print code with the real inert renderer, checking list continuity and hierarchy.
    const titleNode = new Node('h1'), printBody = new Node('article'), rendered = [];
    document.querySelector = selector => selector === '#title' ? titleNode : printBody; document.fonts = { ready: Promise.resolve() };
    const createElement = document.createElement;
    document.createElement = tag => { const n = createElement(tag); if (tag === 'img') n.decode = async () => {}; return n; };
    window.EpochNotesSyntax = require('../pages/notes-syntax');
    window.EpochChatMarkdown.render = (md, options) => { rendered.push(md); return require('../pages/chat-markdown').render(md, { ...options, document }); };
    vm.runInNewContext(fs.readFileSync(require.resolve('../pages/docs-print'), 'utf8'), { window, document });
    const lists = '1. One\n1. Two\n  - Child';
    await window.renderNote({ title: '<Literal>', markdown: lists, images: {} });
    a.deepEqual(rendered, [lists]); a.equal(titleNode.textContent, '<Literal>');
    const ol = printBody.querySelector('ol'); a.equal(ol.children.length, 2); a.equal(ol.start, 1); a.equal(ol.children[1].querySelector('ul').textContent, 'Child');
    rendered.length = 0;
    const first = '  \r\n' + lists + '\r\n\r\n', last = '\r\n\r\n- [x] Task\r\n';
    await window.renderNote({ title: 'T', markdown: first + '![](' + localRef + ')' + last, images: { [assets.idOf(localRef)]: 'data:image/png;base64,eA==' } });
    a.deepEqual(rendered, [first, last]); a.equal(printBody.querySelectorAll('img').length, 1); a.equal(printBody.querySelector('input').checked, true);
    await window.renderNote({ title: 'Syntax', markdown: '[[Plan]] #work ==bright== `[[literal]] #code ==raw==`', images: {} });
    a.equal(printBody.querySelector('.doc-wikilink').textContent, 'Plan'); a.equal(printBody.querySelector('.doc-wikilink').getAttribute('role'), null);
    a.equal(printBody.querySelector('.doc-tag').textContent, '#work'); a.equal(printBody.querySelector('mark').textContent, 'bright'); a.equal(printBody.querySelector('code').textContent, '[[literal]] #code ==raw==');
    a.ok(!printBody.textContent.includes('[[Plan]]'));
    for (const literal of ['# heading', '1. literal', '1) literal', '- item', '+ item', '---', '### title', '> nested', '```js', '  # indented', '* item', 'a==b==c', '==highlight==', '[[Plan]] #work', 'Text #café and #one/two', '[[Plan]] ==bright== #work `code` **bold**', 'https://example.test/#work', 'https://example.test/?a=b', 'http://example.test/?a==b', 'HTTPS://example.test/[[Plan]]', 'https://example.test/?a=[[Plan]]&b==c#work', 'https://example.test/#work ==bright== [[Plan]] #tags']) {
      const clipped = capture.quote(literal, 'Title', 'https://page.test/'), block = M.parse(clipped).blocks[0];
      a.equal(block.type, 'quote', literal); const dom = require('../pages/chat-markdown').render(M.format(block), { document, notesSyntax: require('../pages/notes-syntax') });
      a.equal(dom.querySelector('blockquote').textContent, literal); a.equal(dom.querySelectorAll('ol,h1,h2,h3,ul,pre').length, 0);
      a.equal(dom.querySelectorAll('mark,.doc-tag,.doc-wikilink').length, 0); a.deepEqual(require('../pages/notes-syntax').scan(clipped), []);
      a.equal(dom.querySelectorAll('a').length, 0, 'literal clip URLs stay plain');
    }
    assetSweepRegression(nativeImage);
    await imageDecodeRegression(P, nativeImage);
    await previewRegression();
    console.log('w16-notes-c: capture, migration, image storage, editor, cleanup, export and IPC validation passed');
  } finally { docs.of.drop(P.id); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
