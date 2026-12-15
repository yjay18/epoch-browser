// Hidden trail map (§182): a tab goes a → b → c, back to b, then on to x; holding Back shows a, b, c and the x branch.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, S }) => {
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Page ' + req.url.slice(1) + '</title><p>' + req.url + '</p>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = p => 'http://127.0.0.1:' + server.address().port + '/' + p, previous = tabs.activeId();
  let tab;
  try {
    tab = tabs.create({ url: at('a') }); await loaded(tab); const wc = tabs.wcOf(tab);
    for (const p of ['b', 'c']) { await wc.loadURL(at(p)); await until(() => !wc.isLoading()); }
    wc.navigationHistory.goBack(); await until(() => wc.getURL() === at('b') && !wc.isLoading());
    await wc.loadURL(at('x')); await until(() => !wc.isLoading() && wc.getTitle() === 'Page x');
    tabs.activate(tab); await until(() => S('!document.getElementById("back").disabled'));
    await S('window.epochTrail.open()');
    const rows = await until(() => S("window.epochTrail.isOpen() && [...document.querySelectorAll('#trailPopover .trail-row')].map(b => b.textContent + (b.getAttribute('aria-current') ? '*' : ''))"), 5000);
    check('182 holding Back shows the trail with the old way on kept', JSON.stringify(rows) === JSON.stringify(['Page a', 'Page b', 'Page c', 'Page x*']), rows);
    check('182 the branch is drawn in its own column', await S("document.querySelectorAll('#trailPopover .trail-lines circle').length === 4 && new Set([...document.querySelectorAll('#trailPopover .trail-lines circle')].map(c => c.getAttribute('cx'))).size === 2"));
    await S("[...document.querySelectorAll('#trailPopover .trail-row')].find(b => b.textContent === 'Page c').click(); true");
    check('182 picking a page on another branch opens it in the tab', !!await until(() => wc.getURL() === at('c') && !wc.isLoading()) && !await S('window.epochTrail.isOpen()'));
    await S('window.epochTrail.open()'); await until(() => S('window.epochTrail.isOpen()'));
    await S("[...document.querySelectorAll('#trailPopover .trail-row')].find(b => b.textContent === 'Page a').click(); true");
    check('182 picking a page behind on the same line goes Back to it', !!await until(() => wc.getURL() === at('a') && !wc.isLoading()) && wc.navigationHistory.canGoForward());
  } finally {
    await S('window.epochTrail.close(); true').catch(() => {});
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
