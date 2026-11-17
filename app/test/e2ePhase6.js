// Hidden phase 6 (§190–): picked tabs and their menu; the auto-hidden tab rail. Loopback pages only; settings put back.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports }) => {
  const W = mainExports.windowOf(P0), shell = W.shellView.webContents, S = js => shell.executeJavaScript(js);
  const plugins = require('../plugins'), savedLayout = { ...plugins.of(P0).data.layout };
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Page ' + req.url.slice(1) + '</title><p>x'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port, previous = tabs.activeId(), open = [];
  try {
    // §190: ⌘-click picks tabs; the right-click menu acts on all of them
    for (const n of ['a', 'b', 'c']) { const id = tabs.create({ url: base + '/' + n, activate: false }); open.push(id); await loaded(id); }
    tabs.activate(open[0]);
    await until(() => S(`document.querySelectorAll('.tab[data-id="${open[2]}"]').length === 1`), 3000);
    const click = (id, mods) => S(`document.querySelector('.tab[data-id="${id}"] .t').dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} })); true`);
    await click(open[1], 'metaKey: true');
    check('190 ⌘-click picks a tab with the active one', !!await until(() => S(`[...document.querySelectorAll('.tab.picked')].map(n => +n.dataset.id).sort().join() === '${[open[0], open[1]].sort().join()}'`), 2000) && tabs.activeId() === open[0]);
    await click(open[2], 'shiftKey: true');
    check('190 Shift-click picks the run from the active tab', !!await until(() => S(`document.querySelectorAll('.tab.picked').length === 3`), 2000));
    const split = require('../split'); let menu = null; split._setPopup(t => { menu = t; });
    try {
      await S(`document.querySelector('.tab[data-id="${open[1]}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); true`);
      await until(() => menu, 3000);
      const labels = (menu || []).map(i => i.label || '-');
      check('190 a right-click on a picked tab shows the menu for all of them', labels.includes('Add 3 tabs to new group') && labels.includes('Bookmark 3 tabs') && labels.includes('Close 3 tabs'), labels);
      menu.find(i => i.label === 'Add 3 tabs to new group').click();
      const g = tabs.list().tabs.find(t => t.id === open[0])?.group;
      check('190 Add to new group groups all three', g != null && open.every(id => tabs.list().tabs.find(t => t.id === id)?.group === g));
      await click(tabs.activeId(), ''); // a plain click lets the pick go
      check('190 a plain click lets the picked tabs go', !!await until(() => S(`document.querySelectorAll('.tab.picked').length === 0`), 2000));
      await click(open[1], 'metaKey: true'); menu = null;
      await until(() => S(`document.querySelectorAll('.tab.picked').length === 2`), 2000);
      await S(`document.querySelector('.tab[data-id="${open[1]}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); true`);
      await until(() => menu, 3000);
      menu?.find(i => i.label === 'Close 2 tabs')?.click();
      check('190 Close closes the picked tabs only', !!await until(() => !tabs.has(open[0]) && !tabs.has(open[1]) && tabs.has(open[2]), 3000), { left: open.filter(id => tabs.has(id)), labels: (menu || []).map(i => i.label) });
    } finally { split._setPopup(null); }

    // §191: under auto-hide the vertical tab rail is a 4 px edge until the pointer reaches it
    plugins.of(P0).configure({ layout: { position: 'top', verticalTabs: true, autoHide: true, compact: false } });
    check('191 auto-hide narrows the tab rail to its edge', !!await until(() => W.tabRail?.getVisible() && W.tabRail.getBounds().width === 4, 5000), W.tabRail?.getBounds());
    const page = tabs.viewOf(tabs.activeId()).getBounds().x;
    await until(() => W.tabRail.webContents.executeJavaScript('!!window.dot').catch(() => false), 5000);
    await W.tabRail.webContents.executeJavaScript('dot.ui.revealRail(true)');
    check('191 revealed, it lies over the page without moving it', !!await until(() => W.tabRail.getBounds().width === 184, 3000) && tabs.viewOf(tabs.activeId()).getBounds().x === page, { rail: W.tabRail.getBounds(), page });
    await W.tabRail.webContents.executeJavaScript('dot.ui.revealRail(false)');
    check('191 and goes back to its edge', !!await until(() => W.tabRail.getBounds().width === 4, 3000));
  } finally {
    plugins.of(P0).configure({ layout: savedLayout });
    for (const id of open) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
