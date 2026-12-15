// Exactly one light scene of the native Notes editor beside a local web page.
'use strict';
const { renderer, state, selectPanelNote } = require('./notes-harness');
const http = require('node:http');
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const poll = until; until = async (label, fn, ms) => { try { return await poll(label, fn, ms); } catch (error) { throw Error(error.message + ' :: ' + JSON.stringify(await state(W.notesView?.webContents))); } };
  const W = require('../profiles').windowOf(profile), docs = require('../docs').of(profile), settings = require('../settings-store').of(profile), sidebar = require('../sidebar'), plugins = require('../plugins').of(profile);
  const saved = { sidebar: settings.get('sidebar'), theme: plugins.data.theme, active: tabs.activeId() }, fitted = []; let tab, doc;
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Field Notes · A quieter web</title><style>body{margin:0;background:#f5f3ed;color:#292a25;font:18px/1.8 Georgia,serif}main{max-width:620px;margin:90px auto;padding:0 60px}small{font:12px monospace;letter-spacing:.18em;color:#8b6c47}h1{font-size:52px;line-height:1.1;font-weight:400}p{color:#66685d}hr{border:0;border-top:1px solid #d7d7ca;margin:40px 0}</style><main><small>FIELD NOTES / RESEARCH</small><h1>A little room<br>to think.</h1><p>The best tools leave space for ideas. Read with attention, keep the details that matter, and let a thought become a draft.</p><hr><p>Collect what is useful. Make it your own.</p></main>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    plugins.configure({ theme: 'dot-light' }); tab = tabs.create({ url: 'http://127.0.0.1:' + server.address().port }); await loaded(tab);
    doc = docs.add({ title: 'Research notebook', markdown: '# A quieter web\n\nKeep ideas beside their source.\n\n## What matters\n\n- Read with attention\n- Collect the useful details\n- Keep every draft editable\n\n> Give a thought room to develop.\n\n## Next steps\n\n- [x] Gather the findings\n- [ ] Shape the first draft' });
    settings.set('sidebar', { ...saved.sidebar, enabled: true, notes: true }); sidebar.open(W, '$notes'); require('../profiles').windowOf(profile).win.emit('resize');
    await until('Notes sidebar loaded', () => W.notesView && !W.notesView.webContents.isLoading()); const wc = W.notesView.webContents;
    await selectPanelNote(wc, doc.id, until); await require('../looks').apply(wc, profile, 'docs');
    await until('Notes sidebar light doc', () => renderer(wc)("document.documentElement.dataset.epochTheme==='dot-light'&&document.querySelector('.doc-title')?.value==='Research notebook'&&!!document.querySelector('.notes-back')"));
    for (const view of [tabs.viewOf(tab), W.notesView, W.panelBar, W.panelFrame, W.panelDivider, W.sidebarView]) if (view?.getVisible()) { await fit(view.webContents, view.getBounds()); fitted.push(view.webContents); }
    await renderer(wc)('docsEditor.focus();true'); await sleep(settle); await shoot(p + 'w10-notes-sidebar-light');
  } finally {
    if (W.notesView && !W.notesView.webContents.isDestroyed()) await W.notesView.webContents.executeJavaScript('document.activeElement?.blur();true').catch(() => {});
    if (doc) await until('Notes sidebar focus released', () => !docs.editing(doc.id));
    sidebar.close(W); for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until('Notes sidebar web fixture closed', () => !tabs.has(tab)); }
    if (doc && docs.has(doc.id)) docs.remove(doc.id); settings.set('sidebar', saved.sidebar); plugins.configure({ theme: saved.theme }); if (tabs.has(saved.active)) tabs.activate(saved.active);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
