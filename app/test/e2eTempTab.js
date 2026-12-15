// Hidden temporary tab (§189): its own cookies, shared with its pop-ups, apart from the profile's; the profile's hooks
// run on it; it is never saved; closing its last page wipes the session. Loopback server, made-up cookie.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded }) => {
  const temp = require('../temp-tabs'), seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ path: req.url, cookie: req.headers.cookie || '', gpc: req.headers['sec-gpc'] || '' });
    const head = { 'content-type': 'text/html' };
    if (req.url === '/set') head['set-cookie'] = 'fixture=temp; Path=/';
    res.writeHead(200, head); res.end('<!doctype html><title>' + (req.headers.cookie || 'none') + '</title><button id="b" onclick="window.open(\'/read\', \'_blank\')" style="position:fixed;left:0;top:0;width:200px;height:100px">Open</button>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port, previous = tabs.activeId(), open = [];
  const title = id => tabs.wcOf(id).getTitle();
  try {
    const t = tabs.create({ url: base + '/set', temporary: true }); open.push(t); await loaded(t);
    const ses = tabs.wcOf(t).session;
    check('189 a temporary tab has its own in-memory session, marked in the strip', temp.isTemporary(ses) && tabs.list().tabs.find(x => x.id === t)?.temporary === true);
    check('189 the profile\'s request hooks run on it', seen.at(-1)?.gpc === '1', seen.at(-1));
    tabs.wcOf(t).loadURL(base + '/read').catch(() => {}); await until(() => !tabs.wcOf(t).isLoading() && title(t) === 'fixture=temp', 5000);
    check('189 it keeps its own cookies', title(t) === 'fixture=temp', title(t));
    const n = tabs.create({ url: base + '/read' }); open.push(n); await loaded(n);
    check('189 an ordinary tab does not see them', title(n) === 'none' && !temp.isTemporary(tabs.wcOf(n).session), title(n));
    const before = new Set(tabs.list().tabs.map(x => x.id));
    tabs.activate(t); const wt = tabs.wcOf(t); // a real click in the page: Epoch opens a pop-up only for one
    wt.sendInputEvent({ type: 'mouseDown', x: 50, y: 50, button: 'left', clickCount: 1 }); wt.sendInputEvent({ type: 'mouseUp', x: 50, y: 50, button: 'left', clickCount: 1 });
    const pop = await until(() => tabs.list().tabs.find(x => !before.has(x.id))?.id, 5000);
    if (pop) { open.push(pop); await until(() => !tabs.wcOf(pop).isLoading() && title(pop) === 'fixture=temp', 5000); }
    check('189 a pop-up it opens shares its session and is temporary too', !!pop && tabs.wcOf(pop).session === ses && tabs.list().tabs.find(x => x.id === pop)?.temporary === true && title(pop) === 'fixture=temp', pop && title(pop));
    const kept = require('../session').keepSpace({ tabs: tabs.list().tabs, activeId: t }).tabs.map(x => x.url);
    check('189 temporary tabs are never saved for the next start', kept.includes(base + '/read') && kept.filter(u => u === base + '/read').length === 1, kept);
    tabs.close(t, { quiet: true }); await new Promise(r => setTimeout(r, 300));
    check('189 the session stays while its pop-up is open', temp.isTemporary(ses));
    tabs.close(pop, { quiet: true });
    check('189 closing its last page wipes it', !!await until(() => !temp.isTemporary(ses), 8000) && !!await until(async () => (await ses.cookies.get({})).length === 0, 3000));
  } finally {
    for (const id of open) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
