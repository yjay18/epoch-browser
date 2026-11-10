// Hidden throwaway-profile checks for the whiteboard (§159): the command, real pointer input, autosave, reload, the note block and export.
'use strict';
const fs = require('node:fs'), path = require('node:path');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports }) => {
  const { dialog } = require('electron'), docs = require('../docs'), store = docs.of(P0), W = mainExports.windowOf(P0);
  const saved = { active: tabs.activeId(), save: dialog.showSaveDialog, docs: new Set(store.list().map(d => d.id)) }, opened = [];
  const output = fs.mkdtempSync(path.join(P0.dir, 'draw-output-')); let destination;
  try {
    check('W22 Draw windows stay hidden', !W.win.isVisible());
    const r = await S("run('/draw')"), tab = r?.tabId; opened.push(tab); await loaded(tab);
    const wc = tabs.wcOf(tab), D = code => wc.executeJavaScript(code), url = tabs.list().tabs.find(t => t.id === tab)?.url || '', id = /^dot:\/\/draw\/([a-f0-9]{16})$/.exec(url)?.[1];
    check('W22 /draw opens a drawing in its own tab', !!id, url);
    check('W22 the drawing is listed in Notes as a note of its own', store.drawingDoc(id)?.title === 'Untitled' && !!store.list().find(d => d.drawing === id));
    check('W22 the page is ready with one tool row', !!await until(() => D("window.__drawReady === true && document.querySelectorAll('.draw-bar .draw-tool').length === 16 && document.querySelector('[aria-label=\"Select\"]').getAttribute('aria-pressed') === 'true'")));
    check('W22 the page has no inline styles or page errors', await D("!document.querySelector('style') && !document.querySelector('.draw-status').textContent"));
    // a rectangle with real key and pointer input
    wc.focus(); await D("document.querySelector('.draw-canvas').focus(); true");
    for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'r' });
    check('W22 R picks the rectangle tool', !!await until(() => D("document.querySelector('[aria-label=\"Rectangle\"]').getAttribute('aria-pressed') === 'true'")));
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    wc.sendInputEvent({ type: 'mouseMove', x: 300, y: 220 }); await sleep(40);
    wc.sendInputEvent({ type: 'mouseDown', x: 300, y: 220, button: 'left', clickCount: 1 }); await sleep(40);
    for (const [x, y] of [[340, 250], [420, 300], [480, 340]]) { wc.sendInputEvent({ type: 'mouseMove', x, y, button: 'left', modifiers: ['leftbuttondown'] }); await sleep(30); }
    wc.sendInputEvent({ type: 'mouseUp', x: 480, y: 340, button: 'left', clickCount: 1 });
    const drawn = await until(() => { const e = store.drawings.get(id).scene.elements; return e.length === 1 && e[0].type === 'rect' && e[0]; });
    check('W22 a dragged rectangle autosaves', !!drawn && Math.abs(drawn.w - 180) < 4 && Math.abs(drawn.h - 120) < 4, drawn || await D("({ status: document.querySelector('.draw-status').textContent, tool: document.querySelector('.draw-canvas').dataset.tool, undo: document.querySelector('[aria-label=\"Undo\"]').disabled, size: [document.querySelector('.draw-canvas').clientWidth, document.querySelector('.draw-canvas').clientHeight, innerWidth, innerHeight, document.querySelector('.draw-page').clientHeight, getComputedStyle(document.querySelector('.draw-page')).position, getComputedStyle(document.querySelector('.draw-canvas')).height], focus: document.activeElement?.className })").then(x => ({ ...x, bounds: tabs.viewOf(tab).getBounds(), win: W.win.getContentSize() })));
    check('W22 the tool returns to select with the shape selected', await D("document.querySelector('[aria-label=\"Select\"]').getAttribute('aria-pressed') === 'true' && !document.querySelector('[aria-label=\"Undo\"]').disabled"));
    // undo and redo through the keyboard
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'z', modifiers: ['meta'] }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'z', modifiers: ['meta'] });
    check('W22 Cmd+Z removes it', !!await until(() => store.drawings.get(id).scene.elements.length === 0));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'z', modifiers: ['meta', 'shift'] }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'z', modifiers: ['meta', 'shift'] });
    check('W22 Shift+Cmd+Z brings it back', !!await until(() => store.drawings.get(id).scene.elements.length === 1));
    // leaving saves the picture; a reload shows the same scene
    check('W22 leaving flushes the scene and its picture', await D('window.DotDocs.leave()') === true && /^dot-asset:[a-f0-9]{32}\.png$/.test(store.drawings.get(id).preview || ''), store.drawings.get(id).preview);
    wc.reload(); await loaded(tab);
    check('W22 the drawing survives a reload', !!await until(() => D("window.__drawReady === true && !document.querySelector('[aria-label=\"More\"]').disabled")) && store.drawings.get(id).scene.elements.length === 1);
    // rename through the name field
    await D("(() => { const t = document.querySelector('.draw-title'); t.value = 'Fixture sketch'; t.dispatchEvent(new Event('change')); return true; })()");
    check('W22 the name field renames the note', !!await until(() => store.drawingDoc(id)?.title === 'Fixture sketch'));
    // export
    dialog.showSaveDialog = async (_win, options) => { destination = path.join(output, options.defaultPath); return { canceled: false, filePath: destination }; };
    await D("document.querySelector('[aria-label=\"More\"]').click(); [...document.querySelectorAll('.notes-menu button')].find(b => b.textContent === 'Export PNG').click(); true");
    check('W22 Export PNG writes a PNG', !!await until(() => destination?.endsWith('Fixture sketch.png') && fs.existsSync(destination) && fs.readFileSync(destination).subarray(1, 4).toString() === 'PNG'), destination);
    destination = null;
    await D("document.querySelector('[aria-label=\"More\"]').click(); [...document.querySelectorAll('.notes-menu button')].find(b => b.textContent === 'Export SVG').click(); true");
    check('W22 Export SVG writes the scene', !!await until(() => destination?.endsWith('.svg') && fs.existsSync(destination) && fs.readFileSync(destination, 'utf8').startsWith('<svg xmlns=')), destination);
    // a note shows the drawing's picture, and the slash menu inserts a new one
    const note = store.add({ title: 'Draw holder', markdown: 'Before\n\n![](dot-draw:' + id + ')\n\n' });
    const noteTab = tabs.create({ url: require('../tabs').normalizeInput(docs.link(note.id)).url }); opened.push(noteTab); await loaded(noteTab);
    const nwc = tabs.wcOf(noteTab), N = code => nwc.executeJavaScript(code);
    check('W22 a note shows the drawing as a figure', !!await until(() => N("!!document.querySelector('.doc-drawing img')?.src.startsWith('data:image/png;base64,')")));
    await N("(() => { const blocks = document.querySelectorAll('.doc-editor [data-block]'), last = blocks[blocks.length - 1], range = document.createRange(); range.selectNodeContents(last); range.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(range); document.querySelector('.doc-editor').focus(); return true; })()");
    nwc.focus(); await nwc.insertText('/draw');
    check('W22 the slash menu offers Drawing', !!await until(() => N("[...document.querySelectorAll('.doc-slash button')].some(b => b.textContent === 'Drawing')")));
    await N("[...document.querySelectorAll('.doc-slash button')].find(b => b.textContent === 'Drawing').click(); true");
    const second = await until(() => { const other = require('../drawings').refs(store.get(note.id).markdown).find(x => x !== id); return other && store.drawings.has(other) && other; }, 12000);
    check('W22 the block is saved in the note and its drawing exists', !!second, { markdown: store.get(note.id).markdown, files: fs.existsSync(path.join(P0.dir, 'docs', 'drawings')) ? fs.readdirSync(path.join(P0.dir, 'docs', 'drawings')) : null, first: id });
    const secondTab = await until(() => tabs.list().tabs.find(t => t.url === 'dot://draw/' + second)); if (secondTab) opened.push(secondTab.id);
    check('W22 the new drawing opens in its own tab', !!secondTab);
    check('W22 a drawing made in a note is not listed on its own', !store.list().some(d => d.drawing === second));
    // deleting the note for good takes its drawings with it
    for (const t of opened.splice(0)) if (tabs.list().tabs.some(x => x.id === t)) tabs.close(t, { quiet: true });
    store.remove(note.id); store.hardDelete(note.id);
    check('W22 a hard-deleted note takes its own drawing', !store.drawings.has(second) && store.drawings.has(id));
    check('W22 Draw checks ran to the end', true);
  } catch (e) { check('W22 Draw checks ran to the end', false, e.stack); }
  finally {
    dialog.showSaveDialog = saved.save;
    for (const t of opened) if (tabs.list().tabs.some(x => x.id === t)) tabs.close(t, { quiet: true });
    for (const d of store.list()) if (!saved.docs.has(d.id)) { try { store.remove(d.id); store.hardDelete(d.id); } catch {} }
    fs.rmSync(output, { recursive: true, force: true });
    if (tabs.list().tabs.some(t => t.id === saved.active)) tabs.activate(saved.active);
  }
};
