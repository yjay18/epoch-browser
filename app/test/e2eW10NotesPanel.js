// The owner adds/removes the native Notes panel from quick settings; all content is local.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const W = mainExports.windowOf(P0), sidebar = require('../sidebar'), settings = require('../settings-store').of(P0), docs = require('../docs'), store = docs.of(P0);
  const saved = { sidebar: settings.get('sidebar'), active: tabs.activeId(), prefs: store.workspace().preferences }, ids = [], folders = []; let tab;
  const quick = async () => { await S('dotPhaseA.closeQuick(); dot.sidebar.quick()'); await until(() => S('!document.getElementById("quickSettings").hidden && !!document.getElementById("quickNotes")')); };
  try {
    tab = docs.open(W).tabId; await loaded(tab); const twc = tabs.wcOf(tab), T = code => twc.executeJavaScript(code);
    await quick(); await S("document.getElementById('quickNotes').checked=true;document.getElementById('quickNotes').dispatchEvent(new Event('change'));true");
    check('W10 Notes quick settings adds the pin', !!await until(() => settings.get('sidebar').notes && W.sidebarView && !W.sidebarView.webContents.isLoading() && W.sidebarView.webContents.executeJavaScript("!!document.querySelector('#notesOpen svg circle')&&!document.getElementById('notesOpen').hidden")));
    await S('dotPhaseA.closeQuick();true'); await W.sidebarView.webContents.executeJavaScript("document.getElementById('notesOpen').click();true");
    check('W10 Notes pin opens its native panel', !!await until(() => W.panelId === '$notes' && W.notesView && !W.notesView.webContents.isLoading()));
    const wc = W.notesView.webContents, N = code => wc.executeJavaScript(code);
    await until(() => N("!!document.querySelector('.notes-panel .notes-tree')&&!!window.dotDocs"));
    check('W10 Notes panel has only its Docs bridge', await N("!window.dot&&!!window.dotDocs&&typeof dotDocs.approveSuggestion==='undefined'"));
    await N("[...document.querySelectorAll('.notes-toolbar button')].find(b=>b.textContent==='New doc').click();true");
    await until(() => N("!!window.docsEditor&&!document.querySelector('.doc-editor').hidden"));
    const id = await N("new URL(location.href).searchParams.get('id')"); ids.push(id);
    await N("document.querySelector('.doc-title').value='Sidebar notebook';document.querySelector('.doc-title').dispatchEvent(new Event('input'));document.querySelector('.doc-editor').value='# Sidebar draft\\n\\nWritten beside the page.';document.querySelector('.doc-editor').dispatchEvent(new Event('input'));true");
    check('W10 Notes panel blocks AI while the owner edits', !!await until(() => store.editing(id)));
    let refused = false; try { store.update(id, { append: 'AI edit' }, 'ai'); } catch (e) { refused = e.message === docs.EDITING; } check('W10 Notes panel owner-editing refusal', refused);
    check('W10 Notes panel autosaves', !!await until(() => store.get(id).title === 'Sidebar notebook' && store.get(id).markdown.includes('Written beside the page.') && !store.editing(id)));
    check('W10 Notes panel creation syncs to the open Notes tab', !!await until(() => T(`document.querySelector('[data-id="${id}"]')?.textContent.includes('Sidebar notebook')`)));
    await T(`document.querySelector('[data-id="${id}"]').click();true`); await until(() => T("!!window.docsEditor&&document.querySelector('.doc-title').value==='Sidebar notebook'"));
    await N("document.querySelector('.doc-editor').value='# Updated in the panel';document.querySelector('.doc-editor').dispatchEvent(new Event('input'));true");
    check('W10 Notes panel edits sync to the tab editor', !!await until(() => T("document.querySelector('.doc-editor').value==='# Updated in the panel'")));
    await T("docsEditor.mode(true).then(()=>{document.querySelector('.doc-editor').value='# Updated in the tab';document.querySelector('.doc-editor').dispatchEvent(new Event('input'));return true})");
    check('W10 Notes tab edits sync to the panel editor', !!await until(() => N("document.querySelector('.doc-editor').value==='# Updated in the tab'")));
    await N("[...document.querySelectorAll('.docs-actions button')].find(b=>b.textContent==='Version history').click();true");
    check('W10 Notes panel history is accessible', !!await until(() => N("!document.querySelector('.doc-history').hidden&&!!document.querySelector('.doc-version')")));
    store.update(id, { append: '\n\nAI update' }, 'ai'); check('W10 Notes AI updates sync to the panel', !!await until(() => N("document.querySelector('.doc-editor').value.includes('AI update')")));
    const folder = store.folderAdd({ name: 'Panel sync folder' }); folders.push(folder.id);
    check('W10 Notes folders sync to the tab', !!await until(() => T(`!!document.querySelector('[data-id="${folder.id}"]')`)));
    await N("document.querySelector('.notes-back').click();true");
    check('W10 Notes back returns to the searchable tree', !!await until(() => N("!document.querySelector('.notes-sidebar').hidden&&!document.querySelector('.notes-panel').classList.contains('notes-reading')")));
    const suggested = store.add({ title: 'Panel suggested doc', markdown: 'Keep this draft', folderSuggestion: 'Sidebar suggested/Research' }, 'ai'); ids.push(suggested.id);
    await until(() => N(`!!document.querySelector('[data-id="${suggested.id}"]')`)); await N(`document.querySelector('[data-id="${suggested.id}"]').click();true`);
    check('W10 Notes panel shows auto-sort suggestion actions', !!await until(() => N("!document.querySelector('.notes-suggestion').hidden&&document.querySelector('.notes-suggestion-create').textContent==='Create and move'")));
    const before = new Set(store.workspace().folders.map(f => f.id));
    const point = await N("(()=>{const r=document.querySelector('.notes-suggestion-create').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
    wc.focus(); wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    check('W10 Notes panel native Create and move files the doc', !!await until(() => require('../docs-folders').folderPath(store.workspace().folders, store.get(suggested.id).folderId) === 'Sidebar suggested/Research'));
    for (const f of store.workspace().folders) if (!before.has(f.id)) folders.push(f.id);
    await N("document.querySelector('.notes-back').click();true"); await until(() => N("!document.querySelector('.notes-sidebar').hidden"));
    const dismissed = store.add({ title: 'Panel dismissed doc', markdown: '', folderSuggestion: 'Do not create' }, 'ai'); ids.push(dismissed.id);
    await until(() => N(`!!document.querySelector('[data-id="${dismissed.id}"]')`)); await N(`document.querySelector('[data-id="${dismissed.id}"]').click();true`);
    await until(() => N("!document.querySelector('.notes-suggestion').hidden")); await N("document.querySelector('.notes-suggestion button:last-child').click();true");
    check('W10 Notes panel Dismiss clears the suggestion without folders', !!await until(() => !store.get(dismissed.id).folderSuggestion && !store.workspace().folders.some(f => f.name === 'Do not create')));
    await N("document.querySelector('.notes-back').click();true"); await until(() => N("!document.querySelector('.notes-sidebar').hidden"));
    await N("document.querySelector('.notes-search').value='Sidebar notebook';document.querySelector('.notes-search').dispatchEvent(new Event('input'));true");
    check('W10 Notes panel search finds its doc', await N(`!!document.querySelector('[data-id="${id}"]')&&!document.querySelector('[data-id="${folder.id}"]')`));
    await N(`document.querySelector('[data-id="${id}"]').click();true`); await until(() => N("!!document.querySelector('.notes-reading')"));
    await N("document.querySelector('.notes-open-tab').click();true");
    check('W10 Notes Open in tab opens the normal doc URL', !!await until(() => tabs.list().tabs.some(t => t.url === docs.link(id))));
    const opened = tabs.list().tabs.find(t => t.url === docs.link(id)); if (opened.id !== tab) { tabs.close(opened.id, { quiet: true }); await until(() => !tabs.has(opened.id)); }
    check('W10 Notes panel cannot use shell navigation IPC', (await invoke('nav:go', wc, { text: 'https://example.test' })).error === 'forbidden');
    await quick(); await S("document.getElementById('quickNotes').checked=false;document.getElementById('quickNotes').dispatchEvent(new Event('change'));true");
    check('W10 Notes quick settings removes and closes the panel', !!await until(() => !settings.get('sidebar').notes && W.panelId !== '$notes' && W.sidebarView.webContents.executeJavaScript("document.getElementById('notesOpen').hidden")));
  } finally {
    await S('dotPhaseA.closeQuick();true').catch(() => {}); sidebar.close(W);
    if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until(() => !tabs.has(tab)); }
    for (const id of ids) if (store.has(id)) store.remove(id); for (const id of folders.reverse()) store.folderDelete(id);
    store.preferences(saved.prefs); settings.set('sidebar', saved.sidebar); if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
