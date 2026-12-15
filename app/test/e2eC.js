// Hidden Electron fixtures only. Native sheets and notifications are faked; the integrator runs this file via e2e.js.
'use strict';
module.exports = async ({ S, check, until, sleep, tabs, W, loaded, P0, PB }) => {
  const http = require('node:http'), vault = require('../vault'), autofill = require('../autofill'), signin = require('../trusted-signin'), takeover = require('../takeover');
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url.split('?')[0] === '/done') return res.end('<title>Signed in</title><h1>Welcome</h1>');
    if (req.url === '/code') return res.end('<title>Code</title><form action="/done"><input name="otp" autocomplete="one-time-code"><button>Continue</button></form>');
    if (req.url === '/challenge') return res.end('<title>Verification</title><div class="cf-turnstile">Owner verification fixture</div><form><button disabled>Continue</button></form>');
    res.end(`<title>Sign in</title><form action="${req.url === '/foreign' ? 'https://evil.test/login' : '/done'}"><input name="email" autocomplete="username"><input name="password" type="password"><button>Sign in</button></form>${req.url === '/payment' ? '<input autocomplete="cc-number">' : ''}`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, host = new URL(base).host;
  const opened = [], saved = [], V = vault.of(P0), active = tabs.activeId();
  let tk, browser;
  const open = async route => { const id = tabs.create({ url: base + route }); opened.push(id); await loaded(id); return id; };
  const prompt = () => S(`shownPrompt ? { id: shownPrompt.id, text: shownPrompt.text } : null`);
  const answer = async choice => { const q = await until(prompt, 20000); await sleep(600); await S(`epoch.prompt.reply(${JSON.stringify(q.id)}, ${JSON.stringify(choice)})`); };
  vault._setTouchId(async () => true);
  try {
    await V.ready;
    const id = await open('/login'), wc = W(id);
    saved.push(await V.save({ origin: base, username: 'phase-c-owner', password: 'fixture-only-password' }));
    // The main native-input hook attests to the owner's submit. A page cannot call this hook.
    autofill.onOwnerInput(id, { type: 'keyDown', trusted: true, visible: true }, P0);
    await until(() => wc.executeJavaScriptInIsolatedWorld(autofill.WORLD, [{ code: 'window.__epochOwnerUntil > Date.now()' }]));
    // a plain username field: "phase-c-owner" in a type=email field fails validation and never submits
    await wc.executeJavaScript(`document.querySelector('[name=email]').value='phase-c-owner';document.querySelector('[name=password]').value='fixture-only-password';document.querySelector('form').requestSubmit();true`);
    const q = await until(prompt, 20000); // after the site's answer (formBack) and the save check
    check('C owner sign-in offers an exact-host grant', q.text === `Let the agent sign in to ${host} for you?`, q);
    await answer('allow'); await until(() => signin.granted(P0, base));
    check('C grant is off for unattended runs by default', !await signin.granted(P0, base, { unattended: true }));
    check('C exact port and profile isolation', !await signin.granted(P0, 'http://127.0.0.1:1') && (!PB || !await signin.granted(PB, base)));
    await wc.loadURL(base + '/login');
    const agent = require('../agent'), asks = [];
    tk = takeover.task({ profile: P0, tabs: () => browser ? browser.tabs() : [] });
    browser = agent.browserTools({ profile: P0, goal: 'use this tab', tk, log() {}, confirm: async r => { asks.push(r); return false; }, onStop() {} });
    const signed = await browser.call('login', { site: host });
    check('C granted agent login has no Yes question and no password result', /signed in as phase-c-owner/.test(String(signed)) && asks.length === 0 && !JSON.stringify(signed).includes('fixture-only-password'), signed);
    browser.close?.(); tk.end(); tk = null; browser = null;
    await until(() => !wc.isLoading() && wc.getURL().includes('/done')); // the sign-in's own navigation ends before the next load
    for (const route of ['/foreign', '/payment']) {
      await wc.loadURL(base + route);
      const r = await autofill.login({ site: host, page: tabs.pageFor(id), profile: P0, requireGrant: true });
      check(`C refuses ${route} before filling a secret`, !r.ok && await wc.executeJavaScript(`document.querySelector('[name=password]').value === ''`));
    }
    await V.setTotp(saved[0].id, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    await wc.loadURL(base + '/code');
    const probe = await signin.inspect(tabs.pageFor(id));
    check('C detects an OTP without reading its value', probe.kind === 'one-time code' && !('code' in probe));
    const code = await autofill.fillCode({ page: tabs.pageFor(id), profile: P0, agent: true });
    check('C fills a granted TOTP without returning it', code.ok && !('code' in code));
    await until(() => !wc.isLoading() && wc.getURL().includes('/done?otp='));
    await wc.loadURL(base + '/challenge');
    const page = { ...tabs.pageFor(id), tabId: id };
    tk = takeover.task({ profile: P0, tabs: () => [page] });
    const held = signin.check({ page, tk, profile: P0 });
    await until(() => takeover.list(P0).some(t => t.id === tk.id && t.needs === 'Needs you'));
    check('C challenge pauses as Needs you', tk.state() === 'paused');
    await wc.executeJavaScript(`document.querySelector('.cf-turnstile').remove();document.querySelector('button').disabled=false;true`);
    await held; check('C challenge removal resumes on its own', tk.state() === 'running');
    tk.end(); tk = null;
    const set = tabs.openSettings(); if (!opened.includes(set)) opened.push(set); await loaded(set);
    // an already open Settings tab refreshes on becoming visible, which never happens in the hidden test window
    W(set).reload(); await until(() => W(set).isLoading()); await loaded(set);
    await W(set).executeJavaScript(`openSettingsSection('vault'); true`);
    await until(() => W(set).executeJavaScript(`document.querySelector('#agentGrants')?.textContent.includes(${JSON.stringify(host)})`));
    check('C Settings lists the grant and TOTP controls', await W(set).executeJavaScript(`!!document.querySelector('#agentGrants input[type=checkbox]') && [...document.querySelectorAll('#logins button')].some(b=>b.textContent==='Show code')`));
    await signin.revoke(P0, base); check('C revocation takes effect', !await signin.granted(P0, base));
  } finally {
    browser?.close?.(); tk?.end(); vault._setTouchId(null);
    for (const l of saved) await V.remove(l.id);
    for (const id of opened) { try { tabs.close(id); } catch {} }
    tabs.activate(active); await new Promise(r => server.close(r));
  }
};
