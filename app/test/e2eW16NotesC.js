// Hidden Notes capture/output checks, native print, fake dialogs and disposable profile assets.
'use strict';
const { renderer, state, selectPanelNote, releasePanel } = require('./notes-harness');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { replace } = require('./docs-input-fixture');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const { dialog, BrowserWindow } = require('electron'), docs = require('../docs'), assets = require('../docs-assets'), capture = require('../docs-capture');
  const W = mainExports.windowOf(P0), store = docs.of(P0), settings = require('../settings-store').of(P0), sidebar = require('../sidebar');
  const saved = { active: tabs.activeId(), sidebar: settings.get('sidebar'), save: dialog.showSaveDialog, folder: dialog.showOpenDialog };
  const output = fs.mkdtempSync(path.join(P0.dir, 'notes16c-output-')), ids = [], refs = []; let tab, webTab, destination, currentView;
  const verify = async (label, ok, detail) => check(label, ok, ok ? detail : { detail, destination, notes: store.list(), renderer: await state(currentView), panel: await state(W.notesView?.webContents) });
  const poll = until; until = async (fn, ms) => { const value = await poll(fn, ms); if (!value) throw Error('Notes C wait failed: ' + String(fn) + ' :: ' + JSON.stringify(await state(currentView))); return value; };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4+uH5fwAJdgPM0sM4DwAAAABJRU5ErkJggg==', 'base64');
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>[Source] *page*</title><p id="selection">A plain quotation.</p>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    await verify('W16C stays hidden', !W.win.isVisible());
    const d = store.add({ title: 'Capture notebook', markdown: 'Original draft' }); ids.push(d.id);
    tab = docs.open(W, d.id).tabId; await loaded(tab); const wc = tabs.wcOf(tab), N = renderer(wc); currentView = wc;
    await until(() => N("!!window.docsEditor&&document.querySelector('.doc-title')?.value==='Capture notebook'"));
    webTab = tabs.create({ url: 'http://127.0.0.1:' + server.address().port }); await loaded(webTab); const web = tabs.wcOf(webTab);
    const selectionText = await web.executeJavaScript("{const r=document.createRange();r.selectNodeContents(document.querySelector('#selection'));getSelection().removeAllRanges();getSelection().addRange(r);}getSelection().toString()");
    const menu = require('../nav-extras').contextMenuItems(webTab, { selectionText }, P0).find(i => i.label === 'Add to note');
    await verify('W16C native page menu has new and recent notes', !!menu && menu.submenu[0].label === 'New note' && menu.submenu.length <= 6);
    // Leave an unsaved buffer immediately before the native capture action.
    await N(replace('.doc-editor', 'Unflushed owner edit', true));
    await menu.submenu.find(i => i.label === d.title).click();
    await verify('W16C clip merges the pending editor buffer', !!await until(() => store.get(d.id).markdown.startsWith('Unflushed owner edit\n\n> A plain quotation.')));
    await verify('W16C clip has escaped source and revision', store.get(d.id).markdown.includes('\\[Source\\] \\*page\\*') && store.get(d.id).revisions.some(r => r.markdown === 'Unflushed owner edit'));
    await verify('W16C clip confirmation has Open', !!await until(() => S("!!document.querySelector('#echo .clip-open')")));
    await S("document.querySelector('#echo .clip-open').click();true"); await verify('W16C Open returns to the target note', !!await until(() => tabs.activeId() === tab));
    const beforeNew = new Set(store.list().map(row => row.id)); await menu.submenu[0].click(); const created = store.list().find(row => !beforeNew.has(row.id)); if (created) ids.push(created.id);
    await verify('W16C clip creates a note', !!created && store.get(created.id).markdown.startsWith('> A plain quotation.'));
    await verify('W16C no clip without selection or on internal page', !capture.menuItems(webTab, {}, P0, tabs).length && !capture.menuItems(tab, { selectionText }, P0, tabs).length);
    for (const channel of ['docs:image-add', 'docs:image-read', 'docs:export']) await verify('W16C web sender blocked ' + channel, (await invoke(channel, web, {})).error === 'forbidden');
    tabs.activate(tab);
    for (const type of ['image/jpeg', 'image/webp', 'image/gif']) {
      const r = await N(`(async()=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=2;const url=canvas.toDataURL(${JSON.stringify(type)});const bytes=${type === 'image/gif' ? "Uint8Array.from(atob('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='),c=>c.charCodeAt(0))" : "Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0))"};return dotDocs.imageAdd(${JSON.stringify(d.id)},bytes);})()`);
      await verify('W16C still image re-encodes ' + type, !!r?.ok && r.reference.endsWith('.png'), { type, result: r });
      if (r?.ok) assets.cleanup(P0, r.reference, []);
    }
    settings.set('sidebar', { ...saved.sidebar, enabled: true, notes: true }); sidebar.open(W, '$notes');
    await until(() => W.notesView && !W.notesView.webContents.isLoading()); const panel = W.notesView.webContents; currentView = panel;
    await selectPanelNote(panel, d.id, (_label, fn) => until(fn));
    await until(() => renderer(panel)("document.querySelector('.doc-title')?.value==='Capture notebook'"));
    for (const [surface, view, kind] of [['tab', wc, 'paste'], ['panel', panel, 'drop']]) {
      currentView = view;
      await renderer(view)(`(()=>{const e=document.querySelector('.doc-editor');e.focus();const r=document.createRange();r.selectNodeContents(e);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(${JSON.stringify([...png])})],'fixture.png',{type:'image/png'}));e.dispatchEvent(${kind === 'paste' ? "new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})" : "new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true})"});return true;})()`);
      await verify('W16C ' + surface + ' imports and paints an image', !!await until(() => renderer(view)("!!document.querySelector('.doc-image img')?.naturalWidth")));
      await renderer(view)('window.DotDocs.leave()'); await renderer(view)('window.DotDocs.resume();true');
      const reference = assets.refs(store.get(d.id).markdown).at(-1); if (reference) refs.push(assets.reference(reference));
      await verify('W16C ' + surface + ' saves only the asset reference', !!reference && !store.get(d.id).markdown.includes('base64'));
      await renderer(view)("document.querySelector('.doc-image').focus();true"); view.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' }); view.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
      await verify('W16C ' + surface + ' Backspace deletes image block', !!await until(() => renderer(view)("!document.querySelector('.doc-image')")));
      await renderer(view)('window.DotDocs.leave()'); await renderer(view)('window.DotDocs.resume();true');
      // Give the other live editor a saved revision before continuing.
      await until(() => (surface === 'tab' ? panel : wc).executeJavaScript(`window.docsEditor?.markdown===${JSON.stringify(store.get(d.id).markdown)}`));
    }
    currentView = wc;
    await renderer(panel)('document.activeElement?.blur();true'); await N('document.activeElement?.blur();true');
    const image = refs[0]; store.update(d.id, { append: '\n\n![](' + image + ')\n\n![Remote](https://never-request.test/image.png)' });
    await until(() => N("!!document.querySelector('.doc-image img')?.naturalWidth"));
    await verify('W16C remote image remains inert', await N("document.querySelectorAll('.doc-editor img').length===1"));
    dialog.showSaveDialog = async (_win, options) => { destination = path.join(output, options.defaultPath); return { canceled: false, filePath: destination }; };
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [output] });
    const click = async text => { await N(`document.querySelector('.doc-export-menu:popover-open')?.hidePopover();[...document.querySelectorAll('.docs-actions button')].find(b=>b.textContent==='More').click();[...document.querySelectorAll('.doc-export-menu button')].find(b=>b.textContent===${JSON.stringify(text)}).click();true`); };
    await click('Export as PDF');
    await verify('W16C actual hidden print writes a PDF', !!await until(() => destination?.endsWith('.pdf') && fs.existsSync(destination), 20000) && fs.readFileSync(destination).subarray(0, 4).toString() === '%PDF');
    await verify('W16C print never opens a window', BrowserWindow.getAllWindows().every(win => !win.isVisible()));
    destination = null; await click('Export as Markdown'); await N("[...document.querySelectorAll('.doc-export-menu:popover-open button')].find(b=>b.textContent==='Markdown only').click();true");
    await verify('W16C Markdown export preserves reference text', !!await until(() => destination?.endsWith('.md') && fs.existsSync(destination)) && fs.readFileSync(destination, 'utf8').includes(image));
    await click('Export as Markdown'); await N("[...document.querySelectorAll('.doc-export-menu:popover-open button')].find(b=>b.textContent==='Markdown with images').click();true");
    const bundle = await until(() => fs.readdirSync(output).find(name => fs.statSync(path.join(output, name)).isDirectory()));
    await verify('W16C folder export writes relative image links', !!bundle && fs.readFileSync(path.join(output, bundle, 'Capture notebook.md'), 'utf8').includes('Capture%20notebook%20assets/'));
    await verify('W16C Notes panel has export actions', await renderer(panel)("[...document.querySelectorAll('.docs-actions button')].some(b=>b.textContent==='More')"));
  } finally {
    dialog.showSaveDialog = saved.save; dialog.showOpenDialog = saved.folder;
    if (W.notesView && !W.notesView.webContents.isDestroyed()) { await releasePanel(W.notesView.webContents); }
    sidebar.close(W);
    for (const id of [tab, webTab]) if (id && tabs.has(id)) { tabs.close(id, { quiet: true }); await until(() => !tabs.has(id)); }
    for (const id of ids) if (store.has(id)) { await until(() => !store.editing(id)); store.remove(id); store.hardDelete(id); }
    settings.set('sidebar', saved.sidebar); if (tabs.has(saved.active)) tabs.activate(saved.active);
    fs.rmSync(output, { recursive: true, force: true }); server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
