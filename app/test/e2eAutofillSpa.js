// Called by the fill suite. Real tab/preload/network hooks, local fixture and existing Yes/No save UI.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, sleep, P0, mainExports, invoke }) => {
  const autofill = require('../autofill'), vault = require('../vault').of(P0);
  const W = mainExports.windowOf(P0), tabs = W.tabs, previous = tabs.activeId(), opened = [], saved = [];
  const server = http.createServer(require('./fixtures/spa-signin').fixture);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const prompt = () => [...W.prompts.values()].map(p => p.ask).find(p => p.kind === 'login' && p.origin === new URL(base).host);
  const open = async query => {
    const id = tabs.create({ url: base + '/spa/signin' + query }); opened.push(id);
    const wc = tabs.wcOf(id);
    await until(() => !wc.isLoading() && wc.getURL().startsWith(base));
    await until(() => wc.executeJavaScriptInIsolatedWorld(autofill.WORLD, [{ code: 'window.__epochHooked === true' }]));
    return { id, wc };
  };
  const enter = async (wc, username) => wc.executeJavaScript(`(() => {
    const put=(name,value)=>{const e=document.querySelector('[name="'+name+'"]');e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));};
    put('email',${JSON.stringify(username)});document.querySelector('button').click();
    put('secret-key','A3-OWNER-KEY-NEVER-SAVE');put('password','spa-fixture-password');document.querySelector('button').click();return true;
  })()`);
  try {
    await vault.ready;
    check('SPA autofill fixture stays hidden', !W.win.isVisible());
    for (const query of ['', '?hide', '?history', '?hide&frame']) {
      const username = `spa${saved.length}@example.test`, { wc } = await open(query);
      await enter(wc, username);
      const ask = await until(prompt, 8000);
      check('SPA sign-in offers email/password after ' + (query || 'form replacement'), !!ask && ask.text.includes(username) && !JSON.stringify(ask).includes('spa-fixture-password') && !JSON.stringify(ask).includes('A3-OWNER'));
      if (!ask) throw Error('SPA save prompt missing');
      await sleep(600); await invoke('prompt:reply', W.shellView.webContents, { id: ask.id, choice: 'save' });
      const login = await until(() => vault.listFor(base).find(l => l.username === username));
      if (login) saved.push(login);
      check('SPA save stores the account password and never the Secret Key ' + query, !!login && await vault.secret(login.id) === 'spa-fixture-password');
    }
    for (const query of ['?reject', '?keep', '?error200']) {
      const { wc } = await open(query); await enter(wc, 'rejected@example.test'); await sleep(2300);
      check('SPA ' + query + ' never offers a save', !prompt() && !vault.listFor(base).some(l => l.username === 'rejected@example.test'));
    }
    // §447: a page can answer the capture itself, so its answer counts for its own site only
    const forge = async origin => {
      const { wc } = await open('?forge');
      await wc.executeJavaScript(`(() => { const login = { origin: ${JSON.stringify('ORIGIN')}, username: 'forged@example.test', password: 'forged-password', fieldNames: [], spa: false };
        window.MouseEvent = class { constructor(type) { return new Event(type); } }; document.createElement = () => ({ getAttribute: () => JSON.stringify({ login }) }); location = '/welcome'; return true; })()`.replace('ORIGIN', origin));
      return until(() => [...W.prompts.values()].map(p => p.ask).find(p => p.kind === 'login'), 4000);
    };
    const other = await forge('https://bank.test');
    check('a page cannot offer a password for another site', !other && !vault.listFor('https://bank.test').length, other && other.origin);
    const own = await forge(base); check('while the same answer for its own site is offered', own?.text.includes('forged@example.test'), own && own.origin);
    if (own) await invoke('prompt:reply', W.shellView.webContents, { id: own.id, choice: 'not-now' });
    const { id, wc } = await open('?keep&delay');
    const result = await autofill.login({ site: new URL(base).host, username: saved[0].username, page: tabs.pageFor(id), profile: P0 });
    check('SPA saved login fills email then the later account-password field without exposing credentials', result.ok && !JSON.stringify(result).includes('spa-fixture-password') && await wc.executeJavaScript(`document.querySelector('[name=password]').value==='spa-fixture-password' && document.querySelector('[name=secret-key]').value===''`));
  } finally {
    const ask = prompt(); if (ask) await invoke('prompt:reply', W.shellView.webContents, { id: ask.id, choice: 'not-now' });
    for (const login of saved) await vault.remove(login.id);
    for (const id of opened) { try { tabs.close(id); } catch {} }
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
