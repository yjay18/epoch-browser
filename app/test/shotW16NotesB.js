// Two theme captures show the real pinned tree, tags, internal links and backlink list.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const docs = require('../docs'), store = docs.of(profile), plugins = require('../plugins').of(profile), saved = { theme: plugins.data.theme, prefs: store.workspace().preferences, active: tabs.activeId() }, ids = []; let tab, wc, folder;
  try {
    folder = store.folderAdd({ name: 'W16 studio' });
    const note = store.add({ title: 'Studio planning', folderId: folder.id, markdown: '# A week of ideas\n\n#studio/planning #next-week\n\nKeep the next step close to the work.\n\n## This week\n\n- [x] Gather the research\n- [ ] Shape the first draft\n- [ ] Review [[Field observations]]\n\n## Open questions\n\nWhat deserves a little more attention?' }); ids.push(note.id); store.pin(note.id, true);
    ids.push(store.add({ title: 'Field observations', folderId: folder.id, markdown: 'Collected details for [[Studio planning]]. #studio/planning' }).id);
    ids.push(store.add({ title: 'Meeting notes', markdown: 'Follow up with [[Studio planning]]. #meetings' }).id);
    store.preferences({ sidebarHidden: false, width: 280, collapsed: [] }); tab = docs.open(require('../profiles').windowOf(profile), note.id).tabId; await loaded(tab); wc = tabs.wcOf(tab); await fit(wc, tabs.viewOf(tab).getBounds());
    for (const theme of ['dot-dark', 'dot-light']) {
      plugins.configure({ theme }); await until('W16 B ' + theme + ' scene', () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme===${JSON.stringify(theme)}&&document.querySelector('.doc-title')?.value==='Studio planning'&&!!document.querySelector('[data-key=pinned]')&&!!document.querySelector('.doc-tag')&&!!document.querySelector('.notes-backlinks button')`));
      await wc.executeJavaScript('document.activeElement?.blur();true'); await sleep(settle); await shoot(p + 'w16-notes-b-' + theme.slice(4));
    }
  } finally {
    if (wc && !wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until('W16 B scene closed', () => !tabs.has(tab)); }
    for (const id of ids) { if (store.has(id)) store.remove(id); if (store.trash().some(d => d.id === id)) store.hardDelete(id); }
    if (folder) store.folderDelete(folder.id); store.preferences(saved.prefs); plugins.configure({ theme: saved.theme }); if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
