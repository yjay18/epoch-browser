// Agent permissions: real settings IPC/DOM, document-bound forms, page input and redirect policy; local fixtures only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports }) => {
  const agent = require('../agent'), takeover = require('../takeover'), settings = require('../settings-store');
  const store = settings.of(P0), saved = store.get('agentSites'), active = tabs.activeId(), opened = [], asks = [], hits = [];
  const existing = new Set(Object.values(tabs.listAll().spaces).flatMap(s => s.tabs.map(t => t.id)));
  let browser, task;
  const server = http.createServer((req, res) => {
    hits.push({ host: req.headers.host, url: req.url });
    if (req.url === '/redirect') { res.writeHead(302, { location: at('plain.permission.test', '/forms') }); return res.end(); }
    if (req.url === '/ask-redirect') { res.writeHead(302, { location: at('ask.permission.test', '/forms') }); return res.end(); }
    if (req.url === '/blocked-redirect') { res.writeHead(302, { location: at('blocked.permission.test', '/forms') }); return res.end(); }
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><title>Permission fixture</title>
      <form id="signup" aria-label="the sign-up form"><label>Company <input name="company"></label><label>Email <input name="email" type="email"></label><button>Submit</button></form>
      <form aria-label="the second form"><label>Notes <textarea name="notes"></textarea></label></form>
      <form><input id="typed-search" type="search" aria-label="Type search"></form>
      <form role="search"><input name="terms" aria-label="Role search"></form>
      <form><input name="q" aria-label="Query"></form>
      <form><input aria-label="Search this site"></form>
      <script>document.addEventListener('submit', e => e.preventDefault());</script>`);
  });
  const at = (host, route = '/forms') => `http://${host}:${server.address().port}${route}`;
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const open = async url => { const id = tabs.create({ url }); opened.push(id); await loaded(id); return id; };
  try {
    store.set('agentSites', { neverOpen: [], alwaysAsk: [] });
    const settingsId = tabs.openSettings(); if (!existing.has(settingsId)) opened.push(settingsId);
    await loaded(settingsId);
    const SW = W(settingsId), I = js => SW.executeJavaScript(js, true);
    await I(`openSettingsSection('ai'); openSettingsSection('permissions'); true`);
    await until(() => I(`typeof S === 'object' && !!S.settings.agentSites && !!document.querySelector('#alwaysAskSite')`));
    const add = async (key, site) => {
      await I(`document.getElementById('${key}Site').value = ${JSON.stringify(site)}; document.getElementById('${key}Form').dispatchEvent(new Event('submit', { bubbles:true, cancelable:true })); true`);
      return until(() => store.get('agentSites')[key].includes(site.toLowerCase()));
    };
    check('permissions Settings AI adds a Never open host', !!await add('neverOpen', 'blocked.permission.test'));
    check('permissions Settings AI adds an Always ask host', !!await add('alwaysAsk', 'ask.permission.test'));
    check('permissions settings lists render Remove buttons', !!await until(() => I(`document.querySelectorAll('#neverOpenSites button').length === 1 && document.querySelectorAll('#alwaysAskSites button').length === 1`)));
    if (PB) check('permissions lists belong to this profile', settings.of(PB).get('agentSites.neverOpen').length === 0 && settings.of(PB).get('agentSites.alwaysAsk').length === 0);
    SW.reload(); await until(() => !SW.isLoading() && I(`document.querySelector('#alwaysAskSites')?.textContent.includes('ask.permission.test')`));
    check('permissions lists survive settings reload', await I(`document.querySelector('#neverOpenSites').textContent.includes('blocked.permission.test')`));
    await I(`document.querySelector('#alwaysAskSites button').click(); true`);
    check('permissions Settings AI removes a site', !!await until(() => store.get('agentSites.alwaysAsk').length === 0));
    await add('alwaysAsk', 'ask.permission.test');

    await I(`document.getElementById('neverOpenSite').value = 'https://*.BÜCHER.example/path'; document.getElementById('neverOpenForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); true`);
    check('permissions normalizes URL, wildcard and IDN entries', !!await until(() => store.get('agentSites.neverOpen').includes('xn--bcher-kva.example')));
    check('permissions displays IDN entries in Unicode', !!await until(() => I(`document.querySelector('#neverOpenSites').textContent.includes('bücher.example')`)));

    const id = await open(at('start.permission.test'));
    let yes = true;
    task = takeover.task({ profile: P0, owner: 'Epoch agent', ownerKind: 'agent', label: 'Permission fixtures', tabs: () => browser ? browser.tabs() : [] });
    browser = agent.browserTools({ profile: P0, goal: 'use this tab', tk: task, log: () => {}, confirm: async req => { asks.push(req); return yes; }, onStop: () => {} });
    const call = (name, input) => browser.call(name, input);
    await call('navigate', { url: at('fresh.permission.test') });
    check('permissions opens a plain new site without asking', asks.length === 0 && W(id).getURL() === at('fresh.permission.test'));
    for (const into of ['Type search', 'Role search', 'Query', 'Search this site']) await call('type', { into, text: 'socks' });
    check('permissions type=search, role=search, q and main search never ask', asks.length === 0);
    // A page cannot turn an approved search lookup into form entry between the two isolated-world calls.
    const pg = browser.tabs()[0], exec = pg.exec;
    pg.exec = async code => {
      const result = await exec(code);
      if (code.includes(')("field",') && result?.field === 'Type search') await W(id).executeJavaScript(`(() => {
        const field = document.getElementById('typed-search'); field.type = 'text'; field.form.append(document.createElement('input'));
      })()`);
      return result;
    };
    let changed = '';
    try { await call('type', { into: 'Type search', text: 'must not type' }); } catch (e) { changed = e.message; }
    finally { pg.exec = exec; }
    check('permissions refuses a search field changed into a form field after inspection', /field changed/.test(changed)
      && await W(id).executeJavaScript(`document.getElementById('typed-search').value === 'socks'`));

    await call('type', { into: 'Company', text: 'Acme' });
    await call('type', { into: 'Email', text: 'owner@personal.test' });
    check('permissions one Yes per form covers its fields', asks.length === 1 && asks[0].action === 'form' && asks[0].question.includes('Includes your email.'));
    check('permissions asks never include the typed personal value', !JSON.stringify(asks).includes('owner@personal.test'));
    await call('click', { text: 'Submit' });
    check('permissions risky submit still asks after form Yes', asks.length === 2 && asks[1].action === 'click');
    await call('type', { into: 'Notes', text: 'Another form' });
    check('permissions a second form asks separately', asks.length === 3 && asks[2].action === 'form');
    await call('navigate', { url: at('fresh.permission.test', '/forms?again') });
    await call('type', { into: 'Company', text: 'Acme' });
    check('permissions a new document asks for its form again', asks.length === 4);
    await W(id).executeJavaScript(`history.pushState({}, '', '/forms?spa'); true`);
    await call('type', { into: 'Company', text: 'Acme' });
    check('permissions a new SPA page cannot reuse form consent', asks.length === 5);
    await call('navigate', { url: at('out.permission.test', '/?q=owner%40personal.test') });
    check('permissions a URL carrying known personal data asks without exposing it', asks.at(-1).reason === 'sends data to out.permission.test' && asks.at(-1).question === 'Send data to out.permission.test?');
    const beforeAsk = asks.length;
    await call('navigate', { url: at('sub.ask.permission.test') });
    check('permissions Always ask includes subdomains', asks.length === beforeAsk + 1 && asks.at(-1).action === 'navigate');
    const beforeNever = asks.length;
    let refused = '';
    try { await call('navigate', { url: at('sub.blocked.permission.test') }); } catch (e) { refused = e.message; }
    check('permissions Never open is named in the live step log', takeover.list(P0).find(t => t.id === task.id)?.step === 'Never open: sub.blocked.permission.test');
    check('permissions Never open refuses without a question or request', /Never open/.test(refused) && asks.length === beforeNever && !hits.some(h => h.host.startsWith('sub.blocked.permission.test:')));
    await call('navigate', { url: at('start.permission.test', '/redirect') });
    check('permissions a plain redirect needs no site permission', asks.length === beforeNever && W(id).getURL() === at('plain.permission.test'));
    await call('navigate', { url: at('start.permission.test', '/ask-redirect') });
    check('permissions Always ask redirect resumes after Yes', asks.length === beforeNever + 1 && W(id).getURL() === at('ask.permission.test'));
    yes = false;
    const beforeNo = hits.length;
    await call('navigate', { url: at('decline.ask.permission.test', '/declined') });
    // the page before may still fetch its favicon; the declined host itself must never be reached
    check('permissions No prevents opening', !hits.slice(beforeNo).some(h => h.host.startsWith('decline.ask.permission.test:')), hits.slice(beforeNo));
    try { await call('navigate', { url: at('start.permission.test', '/blocked-redirect') }); } catch (e) { refused = e.message; }
    check('permissions Never open blocks redirects before a request', /Never open/.test(refused) && !hits.some(h => h.host.startsWith('blocked.permission.test:')));

    await W(id).executeJavaScript(`document.body.click(); document.querySelector('input').focus(); window.scrollTo(0,50); window.dispatchEvent(new Event('scroll')); document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'a',bubbles:true})); true`);
    W(id).sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaY: -60, deltaX: 0 });
    await S(`document.querySelector('#cmd').focus(); true`);
    tabs.activate(settingsId); tabs.activate(id); await sleep(120);
    check('permissions page clicks/keys, focus/scroll, wheel, shell focus and tab switches do not auto-pause', task.state() === 'running');
    tabs.activate(settingsId);
    W(id).sendInputEvent({ type: 'mouseDown', x: 600, y: 350, button: 'left', clickCount: 1 });
    W(id).sendInputEvent({ type: 'mouseUp', x: 600, y: 350, button: 'left', clickCount: 1 });
    await sleep(120);
    check('permissions input to a hidden tab does not pause', task.state() === 'running');
    tabs.activate(id);
    for (const type of ['mouseDown', 'mouseUp']) W(id).sendInputEvent({ type, x: 600, y: 350, button: 'left', clickCount: 1 });
    check('permissions native click in the visible task page pauses', !!await until(() => task.state() === 'paused'));
    await takeover.handBack(P0, { taskId: task.id });
    W(id).sendInputEvent({ type: 'keyDown', keyCode: 'A' }); W(id).sendInputEvent({ type: 'keyUp', keyCode: 'A' });
    check('permissions native key in the visible task page pauses', !!await until(() => task.state() === 'paused'));
    check('permissions in-app card buttons say Yes and No', await S(`document.querySelector('#allow').firstChild.textContent.trim() === 'Yes' && document.querySelector('#deny').firstChild.textContent.trim() === 'No'`));
  } finally {
    task?.end(); await browser?.close(); store.set('agentSites', saved);
    for (const id of new Set(opened)) if (tabs.has(id)) tabs.close(id);
    if (tabs.has(active)) tabs.activate(active);
    server.close();
  }
};
