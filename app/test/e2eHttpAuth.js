// Hidden HTTP authentication (§187): a loopback page that asks for a user name and password shows the bar's sign-in card;
// a wrong password asks again, Cancel shows the site's own refusal, the right one opens the page. Made-up credentials only.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports }) => {
  const W = mainExports.windowOf(P0), shell = W.shellView.webContents, previous = tabs.activeId();
  const good = 'Basic ' + Buffer.from('tester:fixture-pass').toString('base64');
  let asks = 0; const given = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/two') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end("<!doctype html><title>Two</title><script>for (const u of ['/red/a', '/blue/b']) fetch(u).catch(() => {});</script>"); }
    const realm = /^\/(red|blue)\//.exec(req.url)?.[1];
    if (realm) { if (req.headers.authorization) given.push(realm); res.writeHead(req.headers.authorization ? 200 : 401, { 'www-authenticate': `Basic realm="${realm}"` }); return res.end(realm); }
    if (req.headers.authorization === good) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Inside</title><p>ok'); }
    asks++; res.writeHead(401, { 'www-authenticate': 'Basic realm="fixture"', 'content-type': 'text/html' }); res.end('<!doctype html><title>Refused</title><p>no');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/private';
  const card = () => [...W.prompts.values()].find(p => p.ask.kind === 'http-auth');
  const fill = (user, pass) => shell.executeJavaScript(`(() => { const [u, p] = document.querySelectorAll('#promptChoices .prompt-field'); if (!u || !p) return false;
    u.value = ${JSON.stringify(user)}; p.value = ${JSON.stringify(pass)}; p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
  let tab;
  try {
    tab = tabs.create({ url }); tabs.activate(tab);
    check('187 a site asking for a password shows the sign-in card with its host', !!await until(card, 8000) && card().ask.origin === '127.0.0.1:' + server.address().port && card().ask.fields === true, card()?.ask);
    check('187 the card has a user name and a password field', !!await until(() => shell.executeJavaScript(`document.querySelectorAll('#promptChoices .prompt-field').length === 2 && document.querySelector('#promptChoices input[type=password]') !== null`), 3000));
    const before = asks;
    check('187 a wrong password asks again', await fill('tester', 'wrong') && !!await until(() => asks > before && card(), 8000));
    check('187 the right one opens the page', await fill('tester', 'fixture-pass') && !!await until(() => tabs.wcOf(tab).getTitle() === 'Inside', 8000), tabs.wcOf(tab)?.getTitle());
    check('187 the card is gone and nothing is kept', !card() && ![...W.prompts.values()].some(p => JSON.stringify(p.ask).includes('fixture-pass')));
    tabs.close(tab, { quiet: true }); tab = tabs.create({ url: url.replace('127.0.0.1', 'localhost') }); tabs.activate(tab); // another origin: Chromium reuses a signed-in origin's credentials
    await until(card, 8000);
    const c = card(); c?.finish(c.ask.safe);
    check('187 Cancel shows the site\'s own refusal', !!c && !!await until(() => tabs.wcOf(tab).getTitle() === 'Refused', 8000), tabs.wcOf(tab)?.getTitle());
    // §447: two parts of one site (realms) ask at once; the password typed for one never goes to the other
    tabs.close(tab, { quiet: true }); tab = tabs.create({ url: `http://two.test:${server.address().port}/two` }); tabs.activate(tab);
    await until(card, 8000); await new Promise(r => setTimeout(r, 400));
    check('187 one card shows for two parts of a site', [...W.prompts.values()].filter(p => p.ask.kind === 'http-auth').length === 1);
    await until(() => shell.executeJavaScript("document.querySelectorAll('#promptChoices .prompt-field').length === 2"), 3000);
    check('187 a password for one part of a site stays with it', await fill('tester', 'fixture-pass') && !!await until(() => given.length, 8000) && (await new Promise(r => setTimeout(r, 400)), given.length === 1), given);
  } finally {
    for (const p of [...W.prompts.values()]) if (p.ask.kind === 'http-auth') p.finish(p.ask.safe);
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
