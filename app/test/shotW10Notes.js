// One dark workspace scene with a nested tree and the production rendered editor.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), docs = require('../docs'), store = docs.of(profile), saved = { theme: plugins.data.theme, prefs: store.workspace().preferences, active: tabs.activeId() }, folders = [], ids = []; let tab, wc;
  try {
    const research = store.folderAdd({ name: 'Research' }); folders.push(research.id); const browsers = store.folderAdd({ name: 'Browsers', parentId: research.id }); folders.push(browsers.id); const projects = store.folderAdd({ name: 'Projects' }); folders.push(projects.id);
    const add = (title, folderId, markdown = '') => { const d = store.add({ title, folderId, markdown }); ids.push(d.id); return d; };
    add('A thought for later', null); add('Reading on the web', research.id); add('Source comparison', browsers.id); add('Studio notebook', projects.id);
    const doc = add('A quieter web', browsers.id, '# A quieter web\n\nA browser should give ideas room to develop. Keep the source close, collect what matters, and make every draft your own.\n\n## Research principles\n\n| Principle | Approach |\n|---|---|\n| Context | Keep sources beside the conversation |\n| Ownership | Make every draft editable |\n| Continuity | Keep versions as ideas develop |\n\n## Next steps\n\n- [x] Compare reading workflows\n- [x] Review the findings\n- [ ] Refine the prototype\n\n> Good research leaves a clear trail.');
    store.preferences({ sidebarHidden: false, width: 270, collapsed: [], sort: 'updated' }); plugins.configure({ theme: 'dot-dark' });
    tab = docs.open(require('../profiles').windowOf(profile), doc.id).tabId; await loaded(tab); wc = tabs.wcOf(tab); await fit(wc, tabs.viewOf(tab).getBounds());
    await until('W10 Notes workspace ready', () => wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-dark'&&!!document.querySelector('.notes-tree [data-kind=folder]')&&document.querySelector('.doc-title')?.value==='A quieter web'&&!!document.querySelector('.doc-markdown table')"));
    await wc.executeJavaScript('docsEditor.focus();true'); await sleep(settle); await shoot(p + 'w10-notes-workspace-dark');
  } finally {
    if (wc && !wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until('W10 Notes scene closed', () => !tabs.has(tab)); }
    for (const id of ids) if (store.has(id)) store.remove(id); for (const id of folders.reverse()) store.folderDelete(id);
    store.preferences(saved.prefs); plugins.configure({ theme: saved.theme }); if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
