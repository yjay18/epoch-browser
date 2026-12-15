// One capture of the trail map (§182) under Back: a tab that went back and took another way.
'use strict';
const http = require('node:http');
module.exports = async ({ p, tabs, loaded, until, shoot, sleep, settle, S }) => {
  const titles = { search: 'lisbon trams - Search', guide: 'Tram 28: a rider\'s guide', map: 'Tram network map', times: 'Timetables · Carris', fares: 'Fares and passes' };
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>' + (titles[req.url.slice(1)] || 'Page') + '</title><body style="font:16px sans-serif;padding:40px"><h1>' + (titles[req.url.slice(1)] || '') + '</h1>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = x => 'http://127.0.0.1:' + server.address().port + '/' + x, previous = tabs.activeId();
  let tab;
  try {
    tab = tabs.create({ url: at('search') }); await loaded(tab); const wc = tabs.wcOf(tab);
    const go = async x => { await wc.loadURL(at(x)); await until('trail page', () => !wc.isLoading() && wc.getURL() === at(x)); await sleep(200); };
    await go('guide'); await go('map');
    wc.navigationHistory.goBack(); await until('trail back', () => wc.getURL() === at('guide') && !wc.isLoading());
    await go('times'); await go('fares');
    tabs.activate(tab); await until('trail back button', () => S('!document.getElementById("back").disabled'));
    await S('window.epochTrail.open()'); await until('trail open', () => S('window.epochTrail.isOpen()'));
    await sleep(settle); await shoot(p + 'trail-map-dark');
  } finally {
    await S('window.epochTrail.close(); true').catch(() => {});
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
