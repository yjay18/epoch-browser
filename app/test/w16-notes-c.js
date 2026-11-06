// Capture, assets and output boundaries with disposable profiles and fake native images.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const docs = require('../docs'), assets = require('../docs-assets'), output = require('../docs-output'), capture = require('../docs-capture'), M = require('../pages/docs-blocks');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4+uH5fwAJdgPM0sM4DwAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-w16-c-')), P = { id: 'w16-c', dir }, Q = { id: 'w16-other', dir: path.join(dir, 'other') }, privateP = { id: 'private', incognito: true, get dir() { throw Error('Private path accessed'); } };
  let encodes = 0;
  const nativeImage = { createFromBuffer: () => ({ isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), toPNG: () => { encodes++; return png; } }) };
  try {
    const s = docs.of(P), note = s.add({ title: 'Field / notes', markdown: 'Original' });
    const ref = assets.put(P, png, nativeImage); a.equal(encodes, 1); a.deepEqual(assets.read(P, ref).bytes, png); a.match(assets.dataURL(P, ref), /^data:image\/png;base64,/);
    a.equal(fs.statSync(path.join(dir, 'docs/assets', assets.idOf(ref))).mode & 0o777, 0o600);
    a.throws(() => assets.put(privateP, png, nativeImage)); a.throws(() => assets.read(Q, ref)); a.throws(() => assets.read(privateP, ref));
    for (const bad of ['dot-asset:../notes.json', 'dot-asset:%2e%2e/x', 'file:///tmp/a', ref + '?x', ref + '/x']) a.throws(() => assets.read(P, bad));
    for (const input of [Buffer.from('<svg/>'), Buffer.alloc(assets.MAX_BYTES + 1), new Uint8Array(), [], 'png']) a.throws(() => assets.put(P, input, nativeImage));
    const gifFrame = Buffer.from([0x2c,0,0,0,0,1,0,1,0,0,2,2,0x44,1,0]);
    const gifHeader = Buffer.from('47494638396101000100800000000000ffffff', 'hex');
    const gifBytes = Buffer.concat([gifHeader, gifFrame, gifFrame, Buffer.from([0x3b])]);
    const gif = assets.put(P, gifBytes, nativeImage); a.ok(gif.endsWith('.gif')); a.equal(encodes, 1);
    a.equal(assets.animatedGif(Buffer.concat([gifHeader, gifFrame, Buffer.from([0x3b])])), false);
    a.throws(() => assets.animatedGif(Buffer.from('GIF89a')));
    const webp = Buffer.alloc(30); webp.write('RIFF'); webp.write('WEBPVP8X', 8); webp.writeUInt32LE(10, 16); webp[20] = 2;
    a.ok(assets.put(P, webp, nativeImage).endsWith('.webp')); a.equal(encodes, 1); webp[20] = 0; assets.put(P, webp, nativeImage); a.equal(encodes, 2);
    const imageMD = '![](' + ref + ')';
    for (const md of [imageMD, 'Before\r\n\r\n' + imageMD + '\r\n\r\nAfter']) { a.equal(M.serialize(M.parse(md)), md); a.equal(M.parse(md).blocks.find(b => b.type === 'image').text, ref); }
    a.equal(M.parse('![remote](https://image.test/x)').blocks[0].type, 'paragraph');
    s.update(note.id, { markdown: imageMD });
    const exported = output.bundle(P, note.title, imageMD, dir), md = fs.readFileSync(path.join(exported, 'Field _ notes.md'), 'utf8');
    a.match(md, /Field%20_%20notes%20assets\//); a.ok(!md.includes('dot-asset:')); a.deepEqual(fs.readFileSync(path.join(exported, 'Field _ notes assets', assets.idOf(ref))), png);
    a.notEqual(output.bundle(P, note.title, imageMD, dir), exported); a.equal(output.filename('../bad:*'), '.._bad__'); a.equal(output.filename('..'), 'Untitled'); a.ok(Buffer.byteLength(output.filename('界'.repeat(200))) <= 180); a.ok(!output.filename('😀'.repeat(200)).includes('\ufffd'));
    const special = output.bundle(P, "A#B(idea)", imageMD, dir); a.match(fs.readFileSync(path.join(special, 'A#B(idea).md'), 'utf8'), /A%23B%28idea%29%20assets/);
    a.throws(() => assets.cleanup(P, imageMD));
    const retiredRef = assets.put(P, png, nativeImage), retired = s.add({ title: 'Retired', markdown: '![](' + retiredRef + ')' }); s.remove(retired.id); s.retireDeleted(); a.throws(() => assets.read(P, retiredRef));
    // Legacy records still migrate their placement defaults, with no asset schema field.
    const legacy = s.get(note.id); delete legacy.folderId; delete legacy.placementVersion; delete legacy.order; fs.writeFileSync(path.join(dir, 'docs', note.id + '.json'), JSON.stringify(legacy));
    const migrated = docs.create(P); a.equal(migrated.get(note.id).folderId, null); a.equal(migrated.get(note.id).markdown, imageMD);
    const shared = s.add({ title: 'Shared', markdown: imageMD }); s.hardDelete(note.id); a.deepEqual(assets.read(P, ref).bytes, png);
    s.update(shared.id, { markdown: 'No image' }); // A saved revision still owns the asset.
    const second = s.add({ title: 'Last', markdown: imageMD }); s.hardDelete(second.id); a.deepEqual(assets.read(P, ref).bytes, png); s.hardDelete(shared.id); a.throws(() => assets.read(P, ref));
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
    a.deepEqual(capture.menuItems(1, { selectionText: '' }, P, manager), []); a.deepEqual(capture.menuItems(1, { selectionText: 'text' }, privateP, manager), []); a.deepEqual(capture.menuItems(1, { selectionText: 'text' }, P, { wcOf: () => ({ getURL: () => 'dot://docs' }) }), []);
    const handlers = new Map(); docs.register({ windows: () => [], handle: (name, fn, from) => handlers.set(name, { fn, from }) });
    const sender = { once() {}, on() {} }, meta = { profile: P, sender };
    for (const name of ['image-add', 'image-read', 'export']) { a.deepEqual(handlers.get('docs:' + name).from, ['docs', 'notes-panel']); a.equal((await handlers.get('docs:' + name).fn({ surprise: true }, meta)).ok, false); }
    for (const payload of [{ reference: '../x' }, { reference: 1 }, { reference: 'dot-asset:abc' }]) a.equal((await handlers.get('docs:image-read').fn(payload, meta)).ok, false);
    for (const payload of [{ id: undoNote.id, bytes: 'bad' }, { id: '../x', bytes: png }]) a.equal((await handlers.get('docs:image-add').fn(payload, meta)).ok, false);
    for (const payload of [{ id: undoNote.id, title: 'T', markdown: '', format: 'html', folder: false }, { id: undoNote.id, title: 'T', markdown: '', format: 'pdf', folder: true }]) a.equal((await handlers.get('docs:export').fn(payload, meta)).ok, false);
    // Production editor: paste and drop wait for storage, then delete one atomic image block.
    const { Node, document, window } = require('./docs-dom-fixture')(); window.DotDocsBlocks = M;
    window.DotChatMarkdown = { render: (md, opts) => require('../pages/chat-markdown').render(md, { ...opts, document }) };
    vm.runInNewContext(fs.readFileSync(require.resolve('../pages/docs-block-editor'), 'utf8'), { window, document, structuredClone, Uint8Array });
    const parent = new Node('main'), root = new Node('article'); parent.append(root);
    const localRef = assets.put(P, png, nativeImage); let failures = 0;
    const editor = window.DotDocsBlockEditor.mount(root, { change() {}, imageRead: async () => ({ ok: true, url: 'data:image/png;base64,eA==' }), imagePaste: async () => ({ ok: true, reference: localRef }), imageError: () => failures++ });
    editor.set('Text'); editor.restore({ block: 0, offset: 4 });
    root.onpaste({ preventDefault() {}, clipboardData: { files: [{ size: png.length, arrayBuffer: async () => png }], getData: () => '' } }); a.ok(editor.pending); await editor.pending;
    a.ok(editor.markdown.includes('![](' + localRef + ')')); a.ok(root.querySelector('.doc-image')); a.equal(failures, 0);
    const image = root.querySelector('.doc-image'); root.onkeydown({ key: 'Backspace', target: image, preventDefault() {}, stopPropagation() {} }); a.ok(!editor.markdown.includes(localRef));
    root.ondrop({ preventDefault() {}, dataTransfer: { files: [{ size: png.length, arrayBuffer: async () => png }] } }); await editor.pending; a.ok(editor.markdown.includes(localRef));
    editor.set('```js\nconst value = 1;\n```'); editor.restore({ block: 0, offset: 0 }); root.onpaste({ preventDefault() {}, clipboardData: { files: [{ size: png.length, arrayBuffer: async () => png }] } }); await editor.pending; a.ok(editor.markdown.startsWith('```js\nconst value = 1;\n```')); a.ok(root.querySelector('.doc-image')); editor.dispose();
    console.log('w16-notes-c: capture, migration, image storage, editor, cleanup, export and IPC validation passed');
  } finally { docs.of.drop(P.id); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
