// Quick settings on real tabs in the existing hidden runner; local pages only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0 }) => {
  const previous = tabs.activeId(), made = [], bookmarks = require('../bookmarks').of(P0), list = require('../reading-list').of(P0);
  const server = http.createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Quick settings fixture</title><article><h1>Quiet reading</h1><p>' + 'A local article for testing page actions. '.repeat(30) + '</p></article>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/article`;
  const open = async () => { await S('epochPhaseA.closeQuick(); epoch.sidebar.quick()'); await until(() => S('!!window.epochQuickSettings && !document.getElementById("quickSettings").hidden')); };
  const key = (id, key) => S(`document.getElementById(${JSON.stringify(id)}).dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true})); true`);
  try {
    const home = tabs.create({ homeDefault: false }); made.push(home); await loaded(home); tabs.activate(home); await open();
    check('W6 Quick settings hides page options on Home', await S(`document.getElementById('quickPage').hidden && !document.querySelector('#quickSettings .quick-note')`));
    const existing = new Set(tabs.list().tabs.map(t => t.id));
    const internal = tabs.openSettings(); if (!existing.has(internal)) made.push(internal); await loaded(internal); await open();
    check('W6 Quick settings hides page options on internal tabs too', await S(`document.getElementById('quickPageControls').hidden && document.getElementById('quickPage').hidden`));
    const web = tabs.create({ url }); made.push(web); await loaded(web); tabs.activate(web); await open();
    check('W6 Quick settings names the website', !!await until(() => S(`document.getElementById('quickPageLegend').textContent === 'This page · 127.0.0.1' && !document.getElementById('quickPageControls').hidden && !document.getElementById('quickBookmark').disabled`)));
    check('W6 Quick settings uses actions and a compact Epoch language picker', await S(`['quickReadAloud','quickTranslate','quickBookmark'].every(id => document.getElementById(id).tagName === 'BUTTON') && document.getElementById('quickReader').getAttribute('role') === 'switch' && document.getElementById('readingLanguage').hidden && document.getElementById('readingLanguageButton').getAttribute('aria-haspopup') === 'listbox' && document.getElementById('quickReadingSave').closest('fieldset').id === 'quickPage'`));
    await S(`document.getElementById('quickBookmark').click(); true`);
    check('W6 Quick settings bookmarks with a check and folder dropdown', !!await until(() => S(`document.getElementById('quickBookmark').getAttribute('aria-pressed') === 'true' && document.getElementById('quickBookmark').textContent === 'Bookmarked' && !!document.querySelector('#quickBookmark svg circle') && !document.getElementById('bookmarkFolderButton').closest('.quick-picker').hidden`)));
    await S(`document.getElementById('bookmarkFolderButton').click(); true`); await key('bookmarkFolderOptions', 'End');
    check('W6 Quick settings folder menu supports arrow keys and New folder', await S(`document.activeElement.textContent === 'New folder…'`));
    await S(`document.activeElement.click(); true`);
    await S(`document.getElementById('quickFolderName').value='W6 quick folder'; document.getElementById('quickNewFolder').requestSubmit(); true`);
    check('W6 Quick settings creates a folder for the bookmark', !!await until(() => bookmarks.list(tabs.currentSpace()).some(b => b.url === url && b.folder === 'W6 quick folder')));
    await S(`document.getElementById('bookmarkFolderButton').click(); true`); await key('bookmarkFolderOptions', 'Escape');
    check('W6 Quick settings Escape closes picker before the dialog', await S(`document.getElementById('bookmarkFolderOptions').hidden && !document.getElementById('quickSettings').hidden && document.activeElement.id === 'bookmarkFolderButton'`));
    await S(`document.getElementById('quickReadingSave').click(); true`);
    check('W6 Quick settings shows saved reading-list state', !!await until(() => S(`document.getElementById('quickReadingSave').textContent === 'Saved to reading list'`)));
    check('W6 Quick settings has four equal tiles in a 2 by 2 grid', await S(`(() => { const t=[...document.querySelectorAll('#quickTiles > button')], r=t.map(b=>b.getBoundingClientRect()); return t.map(b=>b.textContent).join('|') === 'Performance|Manage panels|Reading list|Downloads' && r.every(b=>Math.abs(b.width-r[0].width)<1 && b.height===r[0].height) && r[0].top===r[1].top && r[2].top===r[3].top && r[2].top>r[0].bottom && t.every(b=>b.querySelector('svg circle')); })()`));
    await S(`document.getElementById('quickPerformance').focus(); true`); await key('quickPerformance', 'ArrowDown');
    check('W6 Quick settings tile arrows follow the grid', await S(`document.activeElement.id === 'quickReadingList'`));
    await S(`document.getElementById('quickDownloads').click(); true`);
    check('W6 Quick settings Downloads opens the downloads panel', !!await until(() => S(`!document.getElementById('downloadsPanel').hidden && document.getElementById('quickSettings').hidden`)));
    await S('epochDownloadsPanel.hide(); true'); await open();
    await S(`document.getElementById('quickBookmark').click(); true`);
    check('W6 Quick settings hides folders after removing a bookmark', !!await until(() => S(`document.getElementById('quickBookmark').getAttribute('aria-pressed') === 'false' && document.getElementById('bookmarkFolderButton').closest('.quick-picker').hidden`)));
  } finally {
    await S('epochPhaseA.closeQuick(); window.epochDownloadsPanel?.hide(); true').catch(() => {});
    bookmarks.remove(url, tabs.currentSpace()); for (const item of list.list().filter(b => b.url === url)) list.remove(item.id);
    for (const id of made) if (tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    await new Promise(r => server.close(r));
  }
};
