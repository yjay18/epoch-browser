// One research strip with sleeping-tab fading off. Loopback only, in a temporary space.
'use strict';
module.exports = async ({ p, profile, tabs, S, loaded, until, shoot, sleep, settle }) => {
  const http = require('node:http'), settings = require('../settings-store').of(profile), spaces = require('../spaces').of(profile), plugins = require('../plugins').of(profile);
  const saved = { fade: settings.get('fadeSleepingTabs'), active: tabs.activeId(), space: tabs.currentSpace(), layout: { ...plugins.data.layout } };
  let space;
  const server = http.createServer((req, res) => {
    const title = req.url === '/colour' ? 'Colour systems' : req.url === '/type' ? 'Type specimens' : 'Research desk';
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>' + title + '</title><style>body{margin:0;background:#171717;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh}h1{font-size:34px;font-weight:500}</style><main><h1>' + title + '</h1></main>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  try {
    settings.set('fadeSleepingTabs', false); plugins.configure({ layout: { ...saved.layout, verticalTabs: false, position: 'top', compact: false, autoHide: false } });
    space = spaces.create('Research'); tabs.setSpace(space);
    const make = async route => { const id = tabs.create({ url: base + route }); await loaded(id); return id; };
    const front = await make('/desk'), a = await make('/colour'), b = await make('/type'); tabs.activate(front);
    const turn = require('../tab-activity').researchTurn(tabs, () => 'Design research'); turn.add(a); turn.add(b);
    await until('W8 Tabs2 preview capture', () => !tabs.wcOf(b).isBeingCaptured()); // the hover preview captures each loaded tab; a captured tab stays awake (§95)
    if (!await tabs.discard(b)) throw Error('W8 Tabs2 shot tab did not sleep');
    await until('W8 Tabs2 research strip with fading off', () => S(`!document.documentElement.classList.contains('fade-sleeping-tabs') && [...document.querySelectorAll('.tab:not(.leaving)')].some(t=>t.dataset.id==='${b}' && t.classList.contains('sleeping') && getComputedStyle(t.querySelector('.t')).opacity==='1')`));
    await sleep(settle); await shoot(p + 'w8-tabs2-research');
  } finally {
    if (space) { const mine = tabs.listAll().spaces[space]?.tabs || []; tabs.setSpace(saved.space); spaces.remove(space); for (const t of mine) if (tabs.has(t.id)) tabs.close(t.id, { quiet: true }); }
    if (tabs.has(saved.active)) tabs.activate(saved.active); settings.set('fadeSleepingTabs', saved.fade); plugins.configure({ layout: saved.layout });
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
