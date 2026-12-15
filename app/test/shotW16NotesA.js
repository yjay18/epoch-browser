// Four integrator captures: formatting and find/code in both Looks, plus the native panel.
'use strict';
const { renderer, state, selectPanelNote } = require('./notes-harness');
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const poll = until; until = async (label, fn, ms) => { try { return await poll(label, fn, ms); } catch (error) { throw Error(error.message + ' :: ' + JSON.stringify(await state(W.notesView?.webContents))); } };
  const docs = require('../docs'), store = docs.of(profile), plugins = require('../plugins').of(profile), looks = require('../looks'), settings = require('../settings-store').of(profile), sidebar = require('../sidebar'), W = require('../profiles').windowOf(profile);
  const saved = { theme: plugins.data.theme, prefs: store.workspace().preferences, sidebar: settings.get('sidebar'), active: tabs.activeId() }, fitted = []; let tab, doc;
  try {
    doc = store.add({ title: 'Space to think', markdown: 'A note gives an idea somewhere to grow. Keep the useful details close, and leave room for the next thought.\n\n## Small tools, clear thoughts\n\nGive ==the important detail== a quiet highlight. A few **well chosen words** can carry a whole idea.\n\n```js\nconst readingTime = words => Math.ceil(words / 220);\n// Keep every draft editable.\n```\n\n- Collect what matters\n- Keep the source nearby\n- Return when the thought is ready' });
    store.preferences({ sidebarHidden: false, width: 250, collapsed: [] }); plugins.configure({ theme: 'dot-dark' }); tab = docs.open(W, doc.id).tabId; await loaded(tab); const wc = tabs.wcOf(tab), C = renderer(wc); await fit(wc, tabs.viewOf(tab).getBounds()); fitted.push(wc);
    await until('W16 dark editor', () => C("document.documentElement.dataset.epochTheme==='dot-dark'&&!!document.querySelector('.doc-word-count')&&!!document.querySelector('.doc-editor mark')"));
    await C("(()=>{const e=document.querySelector('.doc-editor'),n=e.querySelector('p').firstChild;e.focus();getSelection().setBaseAndExtent(n,0,n,6);return true})()");
    await until('W16 formatting bar', () => C("!document.querySelector('.doc-format-bar').hidden")); await sleep(settle); await shoot(p + 'w16-notes-tools-dark');
    await C("getSelection().collapseToEnd();document.querySelector('.doc-title').focus();EpochDocs.findFocused();const q=document.querySelector('.doc-find-query');q.value='thought';q.dispatchEvent(new Event('input'));true");
    await until('W16 find matches', () => C("CSS.highlights.get('doc-find')?.size>0")); await sleep(settle); await shoot(p + 'w16-notes-find-dark');
    plugins.configure({ theme: 'dot-light' }); await looks.apply(wc, profile, 'docs'); await until('W16 light editor', () => C("document.documentElement.dataset.epochTheme==='dot-light'"));
    await C("document.querySelector('[aria-label=\"Close find\"]').click();document.querySelector('#docsPage').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}));true");
    await until('W16 focus column', () => C("document.querySelector('#docsPage').classList.contains('notes-focus')")); await sleep(settle); await shoot(p + 'w16-notes-focus-light');
    await C("document.querySelector('.doc-title').blur();document.querySelector('.doc-editor').blur();true");
    settings.set('sidebar', { ...saved.sidebar, enabled: true, notes: true }); sidebar.open(W, '$notes'); W.win.emit('resize'); await until('W16 panel loaded', () => W.notesView && !W.notesView.webContents.isLoading());
    const nwc = W.notesView.webContents, N = renderer(nwc);
    await selectPanelNote(nwc, doc.id, until); await looks.apply(nwc, profile, 'docs');
    await until('W16 panel editor', () => N("!!window.docsEditor&&!!document.querySelector('.doc-find-bar')"));
    for (const view of [W.notesView, W.panelBar, W.panelFrame, W.panelDivider, W.sidebarView]) if (view?.getVisible()) { await fit(view.webContents, view.getBounds()); fitted.push(view.webContents); }
    await N("document.querySelector('.doc-title').focus();EpochDocs.findFocused();const q=document.querySelector('.doc-find-query');q.value='thought';q.dispatchEvent(new Event('input'));document.querySelector('.doc-find-row button[aria-expanded]').click();true");
    await until('W16 panel light find', () => N("document.documentElement.dataset.epochTheme==='dot-light'&&!document.querySelector('.doc-replace-row').hidden")); await sleep(settle); await shoot(p + 'w16-notes-panel-light');
  } finally {
    for (const wc of fitted) if (!wc.isDestroyed()) { await wc.executeJavaScript('document.activeElement?.blur();true').catch(() => {}); await unfit(wc).catch(() => {}); }
    if (doc) await until('W16 editor locks released', () => !store.editing(doc.id));
    sidebar.close(W); if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until('W16 tab closed', () => !tabs.has(tab)); }
    if (doc && store.has(doc.id)) store.remove(doc.id); store.preferences(saved.prefs); settings.set('sidebar', saved.sidebar); plugins.configure({ theme: saved.theme }); if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
