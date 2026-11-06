// The parallel runner supplies a hidden window and disposable profile; no network or system clipboard.
'use strict';
const { replace } = require('./docs-input-fixture');
const { renderer, state, selectPanelNote, releasePanel } = require('./notes-harness');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const docs = require('../docs'), store = docs.of(P0), settings = require('../settings-store').of(P0), sidebar = require('../sidebar'), W = mainExports.windowOf(P0);
  const saved = { active: tabs.activeId(), sidebar: settings.get('sidebar') }, ids = []; let tab;
  const source = 'Alpha target target.\n\n## Colour study\n\n==A quiet highlight==\n\n```js\nconst answer = 42; // local\n```\n\nKeep _this_ spelling.\r\n';
  async function exercise(wc, label) {
    const C = renderer(wc);
    const verify = async (name, ok, info) => check(name, ok, ok ? info : { ...await state(wc), detail: info });
    const press = async (keyCode, modifiers = []) => {
      const seen = await C("window.w16Keyups ??= (addEventListener('keyup', () => window.w16Keyups++, true), 0)");
      wc.focus();
      const nativeKey = keyCode === 'Enter' ? 'Return' : keyCode;
      wc.sendInputEvent({ type: 'keyDown', keyCode: nativeKey, modifiers });
      // Chromium activates native buttons on the Return character event.
      if (keyCode === 'Enter' && !modifiers.includes('meta') && !modifiers.includes('control')) wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode: nativeKey, modifiers });
      if (!await until(() => C(`window.w16Keyups > ${seen}`))) throw Error('Missing keyup ' + keyCode + ' :: ' + JSON.stringify(await state(wc)));
    };
    const toolbarState = () => C(`(() => {const b=document.querySelector('.doc-format-bar'),s=getSelection();return {active:document.activeElement?.outerHTML,selected:s?.toString(),toolbarHidden:b?.hidden,strong:[...document.querySelectorAll('.doc-editor strong')].map(n=>n.textContent),markdown:docsEditor.markdown,keyups:window.w16Keyups}})()`);
    const select = async (start = 0, end = 5) => C(`(() => {const e=document.querySelector('.doc-editor'),n=e.querySelector('[data-block="0"]').firstChild;e.focus();getSelection().setBaseAndExtent(n,${start},n,${end});return true})()`);
    await C(replace('.doc-editor', source, true));
    await C("document.querySelector('.notes-pane').scrollTop=0;true"); await select();
    await verify(label + ' floating bar clears the selection', !!await until(() => C("(()=>{const b=document.querySelector('.doc-format-bar'),r=getSelection().getRangeAt(0).getBoundingClientRect();return !b.hidden&&b.getBoundingClientRect().bottom<=r.top})()")));
    await press('Tab'); await verify(label + ' floating bar is keyboard reachable', await C("document.activeElement.textContent==='Bold'&&!!document.activeElement.closest('.doc-format-bar')"), await toolbarState());
    await press('Enter'); await verify(label + ' keyboard toolbar formats selected text', !!await until(() => C("document.querySelector('.doc-editor strong')?.textContent==='Alpha'")), await toolbarState());
    for (const [key, modifiers, tag, delimiter] of [['I', ['meta'], 'em', '*'], ['X', ['meta', 'shift'], 's', '~~'], ['E', ['meta'], 'code.ic', '`'], ['H', ['meta', 'shift'], 'mark', '==']]) {
      await C(replace('.doc-editor', source, true)); await select(); await press(key, modifiers);
      await verify(label + ' ' + tag + ' shortcut serializes its mark', !!await until(() => C(`document.querySelector('.doc-editor ${tag}')?.textContent==='Alpha'&&docsEditor.markdown.startsWith(${JSON.stringify(delimiter + 'Alpha' + delimiter)})`)));
    }
    await C(replace('.doc-editor', source, true)); await select(); await press('K', ['meta']);
    await until(() => C("!!document.querySelector('.doc-link-dialog input')")); await C("document.querySelector('.doc-link-dialog input').value='https://example.test';document.querySelector('.doc-link-dialog form').requestSubmit();true");
    await verify(label + ' link uses validated inline entry', !!await until(() => C("document.querySelector('.doc-editor a')?.href==='https://example.test/'")));
    await C(replace('.doc-editor', source, true)); await select(); await press('Escape'); await verify(label + ' Escape hides formatting', await C("document.querySelector('.doc-format-bar').hidden"));
    await select(6, 12); await C("document.querySelector('.notes-pane').dispatchEvent(new Event('scroll'));true"); await verify(label + ' scrolling hides formatting', await C("document.querySelector('.doc-format-bar').hidden"));
    await C("document.querySelector('.doc-title').focus();true"); await press('F', ['meta']);
    await verify(label + ' native Cmd+F opens note find', !!await until(() => C("!document.querySelector('.doc-find-bar').hidden&&document.activeElement.classList.contains('doc-find-query')")));
    await verify(label + ' page find stays closed', await W.shellView.webContents.executeJavaScript("document.getElementById('find').hidden"));
    await C("{const q=document.querySelector('.doc-find-query');q.value='target';q.dispatchEvent(new Event('input'));}true");
    await verify(label + ' matches have paint-only highlights', await C("document.querySelector('.doc-find-count').textContent==='1 of 2'&&CSS.highlights.get('doc-find').size===2&&!document.querySelector('.doc-editor .doc-find-query')"));
    await press('Enter'); await verify(label + ' next match', await C("document.querySelector('.doc-find-count').textContent==='2 of 2'")); await press('Enter', ['shift']); await verify(label + ' previous match', await C("document.querySelector('.doc-find-count').textContent==='1 of 2'"));
    await C("{const q=document.querySelector('.doc-find-query');q.value='TARGET';q.dispatchEvent(new Event('input'));document.querySelector('[aria-label=\"Match case\"]').click();}true"); await verify(label + ' match case', await C("document.querySelector('.doc-find-count').textContent==='0 of 0'"));
    await C("document.querySelector('[aria-label=\"Match case\"]').click();true"); await press('F', ['meta', 'alt']);
    await verify(label + ' replace shortcut opens Replace', !!await until(() => C("!document.querySelector('.doc-replace-row').hidden")));
    await C("document.querySelector('.doc-find-replacement').value='value';[...document.querySelectorAll('.doc-replace-row button')].find(b=>b.textContent==='Replace all').click();true");
    await verify(label + ' replace all preserves other source', await C(`docsEditor.markdown===${JSON.stringify(source.replaceAll('target', 'value'))}`));
    await press('Z', ['meta']); await verify(label + ' one Undo restores Replace all', await C(`docsEditor.markdown===${JSON.stringify(source)}`));
    await C("document.querySelector('.doc-find-query').value='target';document.querySelector('.doc-find-query').dispatchEvent(new Event('input'));document.querySelector('.doc-replace-row button').click();true");
    await verify(label + ' Replace edits one match', await C(`docsEditor.markdown===${JSON.stringify(source.replace('target', 'value'))}`));
    await press('Z', ['meta']); await press('Escape'); await verify(label + ' Escape closes find and restores title focus', await C("document.querySelector('.doc-find-bar').hidden&&document.activeElement.classList.contains('doc-title')"));
    await verify(label + ' offline code colours leave text intact', !!await until(() => C("CSS.highlights.get('doc-keyword')?.size>0&&CSS.highlights.get('doc-number')?.size>0&&document.querySelector('.doc-code code').textContent==='const answer = 42; // local'&&document.querySelector('.doc-code code').children.length===0")));
    await select(); await verify(label + ' selection count updates', !!await until(() => C("document.querySelector('.doc-word-count').textContent==='1 word · 1 min'"))); await C("getSelection().collapseToEnd();true"); await verify(label + ' full count returns', !!await until(() => C("document.querySelector('.doc-word-count').textContent!=='1 word · 1 min'")));
    await press('Enter', ['meta', 'shift']); await verify(label + ' focus shortcut enters mode', await C("document.querySelector('#docsPage').classList.contains('notes-focus')"));
    await verify(label + ' focus hides surface controls', await C("getComputedStyle(document.querySelector('.notes-panel')?document.querySelector('.notes-back'):document.querySelector('.notes-sidebar')).display==='none'"));
    await press('Escape'); await verify(label + ' Escape exits focus mode', await C("!document.querySelector('#docsPage').classList.contains('notes-focus')"));
    await C("[...document.querySelectorAll('.docs-actions button')].find(b=>b.textContent==='More').click();[...document.querySelectorAll('.doc-more-menu button')].find(b=>b.textContent==='Focus mode').click();true"); await verify(label + ' More enters focus mode', await C("document.querySelector('#docsPage').classList.contains('notes-focus')")); await press('Enter', ['meta', 'shift']);
    await C("document.querySelector('.doc-title').blur();document.querySelector('.doc-editor').blur();docsEditor.flush()");
  }
  try {
    check('W16 Notes A stays hidden', !W.win.isVisible(), { visible: W.win.isVisible() });
    for (const surface of ['tab', 'panel']) {
      const d = store.add({ title: 'W16 tools ' + surface, markdown: source }); ids.push(d.id);
      if (surface === 'tab') { tab = docs.open(W, d.id).tabId; await loaded(tab); await until(() => tabs.wcOf(tab).executeJavaScript("!!window.docsEditor&&!!document.querySelector('.doc-find-bar')")); await exercise(tabs.wcOf(tab), 'W16 Notes tab'); }
      else {
        settings.set('sidebar', { ...saved.sidebar, enabled: true, notes: true }); sidebar.open(W, '$notes'); W.win.emit('resize');
        if (!await until(() => W.notesView && !W.notesView.webContents.isLoading())) throw Error('Notes panel did not load');
        const wc = W.notesView.webContents;
        await selectPanelNote(wc, d.id, async (label, fn) => { if (!await until(fn)) throw Error(label + ' :: ' + JSON.stringify(await state(wc))); });
        await exercise(wc, 'W16 Notes panel');
        const response = await invoke('nav:go', wc, { text: 'https://example.test' });
        check('W16 panel cannot use shell IPC', response.error === 'forbidden', { response });
      }
    }
  } finally {
    sidebar.close(W); settings.set('sidebar', saved.sidebar);
    if (W.notesView && !W.notesView.webContents.isDestroyed()) await releasePanel(W.notesView.webContents);
    if (W.notesView && !W.notesView.webContents.isDestroyed()) await until(() => W.notesView.webContents.executeJavaScript("!window.docsEditor"));
    if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until(() => !tabs.has(tab)); }
    for (const id of ids) if (store.has(id)) store.remove(id); if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
