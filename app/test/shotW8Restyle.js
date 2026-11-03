// One local Compare scene with the original on the left and the trusted draft bar.
'use strict';
module.exports = async ({ p, profile, tabs, S, setDock, loaded, until, shoot, sleep, settle }) => {
  const http = require('node:http'), fixture = require('./site-style-fixture'), styles = require('../site-styles').of(profile), compare = require('../site-style-compare');
  const previous = tabs.activeId(), server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fixture.html); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const url = 'http://127.0.0.1:' + server.address().port + '/story', host = new URL(url).host;
  let id;
  try {
    setDock(false); id = tabs.create({ url }); await loaded(id); tabs.activate(id);
    await styles.draft(host, fixture.css + '@media(max-width:900px){body{padding:24px}h1{font-size:36px}.stories{grid-template-columns:1fr}}');
    await until('W8 Restyled bar', () => S("!document.getElementById('siteStyleDraft').hidden && !!document.getElementById('siteStyleCompare')"));
    await S("document.getElementById('siteStyleCompare').click();true");
    await until('W8 Compare split', () => tabs.list().tabs.find(t => t.id === id)?.split?.side === 'right');
    await loaded(tabs.list().tabs.find(t => t.id === id).split.with);
    await sleep(settle); await shoot(p + 'w8-restyle-compare');
  } finally {
    if (id) compare.close(tabs, id); await styles.resolve(host, 'remove');
    if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
