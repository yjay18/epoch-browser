// Integrator-only hidden Electron: local fake model/pages and injected app handlers.
'use strict';
module.exports = async ({ check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const apps = require('../external-apps'), D = require('../page-document'), settings = require('../settings-store').of(P0), chat = require('../chat-store');
  const W = mainExports.windowOf(P0), shell = W.shellView.webContents, S = code => shell.executeJavaScript(code, true), fixture = await require('./w6-browse-fixture').create();
  const previous = tabs.activeId(), saved = { ai: settings.get('ai'), chat: settings.get('chat'), dock: W.dockOpen }, made = [], chats = [], opens = [];
  const file = require('node:path').join(P0.dir, 'external-apps.json'), fs = require('node:fs'), prior = fs.existsSync(file) ? fs.readFileSync(file) : null;
  // The hidden window would align a page's timers to whole seconds; a foreground tab runs them on time.
  async function page(route) { const id = tabs.create({ url: fixture.base + route }); made.push(id); tabs.wcOf(id).setBackgroundThrottling(false); await loaded(id); return { id, wc: tabs.wcOf(id) }; }
  // The hidden window drops native presses before the DOM: main still records the owner's press, and the element's
  // click carries the page's user activation (as in e2eStore).
  async function click(wc, selector) {
    const point = await wc.executeJavaScript(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()`);
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point }); wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
    await wc.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).click();true`, true);
  }
  try {
    apps._setDeps({ name: () => 'Test app', open: async (url, options) => opens.push({ url, options }) });
    if (prior) fs.rmSync(file); apps._drop(P0);
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w6-fixture', baseUrl: fixture.base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    chat._setDeps({ keys: { get: () => 'synthetic-w6-key', readyFor: async () => {} } });
    for (const [route, expected] of [['/changing', 'Mac trade in orange'], ['/redirect', 'Second document copper'], ['/routed', 'Owner declined']]) {
      const { wc } = await page(route), at = fixture.requests.length;
      if (route === '/redirect') await until(() => fixture.pages.includes('/second')); // the question arrives while the redirect is in flight
      const before = D.snapshot(wc); fixture.replies.push({ tool: true }, { text: 'Fixture read finished.' });
      const sending = chat.of(P0).send({ provider: 'custom', model: 'w6-fixture', text: 'Read the trade in details on this page' });
      if (route === '/routed') {
        const waiting = await until(() => chat.of(P0)._chats().find(c => c.messages.at(-1)?.consentCards?.some(c => !c.answer)));
        if (!W.dockOpen) await S('epoch.chat.open()'); const cw = W.dock.webContents, C = code => cw.executeJavaScript(code);
        await until(() => !cw.isLoading() && C("typeof openChat==='function'"));
        await C(`openChat(${JSON.stringify(waiting.id)});true`); await until(() => C("!!document.querySelector('.chat-consent-actions')"));
        await C("document.querySelector('.consent-yes').focus();true");
        for (const type of ['keyDown', 'keyUp']) cw.sendInputEvent({ type, keyCode: 'Escape' });
      }
      const r = await sending; if (r.chatId) chats.push(r.chatId);
      const requests = fixture.requests.slice(at), tool = requests[1]?.messages.find(m => m.role === 'tool');
      check('W6 Browse fake-provider read_page ' + route, r.ok && requests.length === 2 && tool?.content.includes(expected), { r, tool: tool?.content?.slice(0, 220) });
      if (route === '/changing') check('W6 Browse History API rewrites preserve document identity', !!await until(() => D.current(wc, before) && wc.getURL().includes('/mac')));
      if (route === '/redirect') check('W6 Browse redirect returns the committed current URL', tool?.content.includes(fixture.base + '/second'));
      if (route === '/routed') check('W6 Browse in-page login route refuses before extracting text', !tool?.content.includes('Choose a Mac'));
    }
    const { id, wc } = await page('/links');
    await until(() => S('!!window.epochExternalAppsUI'));
    await click(wc, '#app');
    check('W6 Browse gesture opens the app consent sheet', !!await until(() => S("!document.getElementById('externalAppSheet').hidden && document.getElementById('externalAppTitle').textContent==='Open “Test app”?'")) && opens.length === 0);
    check('W6 Browse sheet starts on Cancel', await S("document.activeElement.textContent==='Cancel'"));
    check('W6 Browse shows one Open control and names the exact site and link type',
      await S("document.getElementById('externalAppChip').hidden && document.getElementById('externalAppSite').textContent === " +
        JSON.stringify('From ' + fixture.base) + " && document.getElementById('externalAppRemember').parentElement.textContent.includes('epoch-test-app:')"));
    shell.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    check('W6 Browse Tab reaches Open', !!await until(() => S("document.activeElement.id==='externalAppOpen'")));
    shell.sendInputEvent({ type: 'keyDown', keyCode: 'Left' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Left' });
    check('W6 Browse arrows return to Cancel', !!await until(() => S("document.activeElement.textContent==='Cancel'")));
    shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    check('W6 Browse Escape cancels without opening an app', !!await until(() => apps.state(W).closed && S('!window.epochExternalAppsUI.open()')) && opens.length === 0);
    await click(wc, '#app'); await until(() => apps.state(W).mode === 'sheet'); await until(() => S('window.epochExternalAppsUI.open()')); // the shell's render of this sheet clears the checkbox
    const token = apps.state(W).token;
    check('W6 Browse a web page cannot reply to app consent', (await invoke('external-apps:reply', wc, { token, open: true, remember: true })).error === 'forbidden');
    check('W6 Browse a child frame cannot read app consent', (await require('electron').ipcMain._invokeHandlers.get('external-apps:state')({ sender: shell, senderFrame: { url: shell.getURL() } }, {})).error === 'forbidden');
    await S("document.getElementById('externalAppRemember').checked=true;true"); await S("document.getElementById('externalAppOpen').click();true");
    check('W6 Browse Open calls only the injected opener once', !!await until(() => opens.length === 1) && opens[0].url === 'epoch-test-app://x' && opens[0].options.activate === true);
    await wc.executeJavaScript("document.getElementById('app').click();true"); check('W6 Browse one app launch per document', opens.length === 1);
    await page('/links'); await tabs.wcOf(tabs.activeId()).executeJavaScript("document.getElementById('app').click();true");
    check('W6 Browse remembered allow opens without a sheet', !!await until(() => opens.length === 2) && !apps.state(W).token);
    const settingsId = tabs.openSettings(); made.push(settingsId); await loaded(settingsId); const swc = tabs.wcOf(settingsId);
    await until(() => swc.executeJavaScript('!!window.epochExternalAppSettings')); await swc.executeJavaScript("openSettingsSection('permissions');epochExternalAppSettings.load();true");
    check('W6 Browse Settings lists remembered app allows', !!await until(() => swc.executeJavaScript("document.getElementById('externalAppAllows').textContent.includes('Test app')")));
    const disk = require('../store'), write = disk.writePrivate;
    try {
      disk.writePrivate = (target, data) => target === file ? false : write(target, data);
      await swc.executeJavaScript("document.querySelector('#externalAppAllows button').click();true");
      check('W6 Browse an unsaved revocation is visible and retryable', !!await until(() => swc.executeJavaScript(
        "document.getElementById('externalAppAllows').textContent.includes('Blocked until restart') && document.activeElement?.textContent === 'Retry removal'")));
    } finally { disk.writePrivate = write; }
    await swc.executeJavaScript("document.querySelector('#externalAppAllows button').click();true");
    check('W6 Browse Remove revokes the remembered allow', !!await until(() => swc.executeJavaScript("document.getElementById('externalAppAllows').children.length===0")));
    const auto = await page('/auto');
    check('W6 Browse auto redirect offers only a chip', !!await until(() => apps.state(W).mode === 'chip'), { mode: apps.state(W).mode });
    const visible = await until(() => S("document.getElementById('externalAppSheet').hidden && document.getElementById('externalAppChip').checkVisibility() && !document.getElementById('externalAppChip').disabled && document.getElementById('externalAppChip').textContent.includes('Test app')"));
    check('W6 Browse auto redirect shows a chip and never launches', !!visible && apps.state(W).mode === 'chip' && opens.length === 2,
      { opens: opens.length, mode: apps.state(W).mode, visible: !!visible });
    const cancelled = apps.state(W); await invoke('external-apps:reply', shell, { token: cancelled.token, open: false, remember: false });
    tabs.activate(id); await click(wc, '#denied');
    check('W6 Browse denylisted protocols never reach consent or the opener', apps.state(W).closed && opens.length === 2);
    const blank = await page('/links'); await click(blank.wc, '#blank');
    check('W6 Browse window.open protocols use the same owner sheet', !!await until(() => apps.state(W).mode === 'sheet')); await invoke('external-apps:reply', shell, { token: apps.state(W).token, open: false, remember: false });
    await blank.wc.executeJavaScript(`(()=>{const f=document.createElement('iframe');f.id='externalFrame';f.src=${JSON.stringify(fixture.base + '/embedded')};document.body.append(f);})()`);
    await until(() => blank.wc.executeJavaScript("!!document.getElementById('externalFrame').contentDocument?.getElementById('app')"));
    blank.wc.emit('input-event', {}, { type: 'mouseDown' });
    await blank.wc.executeJavaScript("document.getElementById('externalFrame').contentDocument.getElementById('app').click();true");
    check('W6 Browse subframe app links use the owner sheet', !!await until(() => apps.state(W).mode === 'sheet'));
    await invoke('external-apps:reply', shell, { token: apps.state(W).token, open: false, remember: false });
    blank.wc.emit('input-event', {}, { type: 'mouseDown' }); tabs.pageFor(blank.id).setGate(() => true);
    await blank.wc.executeJavaScript("document.getElementById('app').click();true"); await new Promise(r => setTimeout(r, 80));
    check('W6 Browse agent-controlled tabs never offer or launch apps', apps.state(W).closed && opens.length === 2); tabs.pageFor(blank.id).setGate(null);
    tabs.activate(auto.id);
    // Two schemes for this origin and the same handler for another one.
    const handler = { origin:fixture.base, scheme:'epoch-test-app', name:'Test app' };
    const allows = [handler, { ...handler, scheme:'different', name:'Second app' }, { ...handler, origin:'https://elsewhere.test' }];
    require('../store').writePrivate(file, JSON.stringify({v:1,allows}));
    apps._drop(P0);
    await until(() => S('activeId===' + auto.id));
    await S("closeShield();document.getElementById('blocked').click();document.getElementById('siteAccessTab')?.click();true");
    check('405 Access shows only this origin’s app choices', !!await until(() => S("document.querySelectorAll('#siteAppLinks button').length===2 && document.getElementById('siteApps').checkVisibility()")));
    const edit = { tabId:auto.id, url:auto.wc.getURL(), op:'forget-app', scheme:handler.scheme, name:'Replaced app' };
    check('405 A stale app name cannot forget the new choice', !(await invoke('site:set',shell,edit)).ok && JSON.parse(fs.readFileSync(file)).allows.length===3);
    const storage = require('../store'), originalWrite = storage.writePrivate;
    try {
      storage.writePrivate = (path,...args) => path===file ? false : originalWrite(path,...args);
      await S("document.querySelector('#siteAppLinks button')?.click();true");
      check('405 Unsaved app removal stays visible and can be retried', !!await until(() => S("document.querySelector('#siteAppLinks button')?.textContent==='Retry' && !!document.querySelector('#siteMessage').textContent")));
    } finally { storage.writePrivate=originalWrite; }
    await S("document.querySelector('#siteAppLinks button')?.click();true");
    check('405 Forget keeps the other app and origin without a launch', !!await until(() => S("document.querySelectorAll('#siteAppLinks button').length===1 && document.querySelector('#siteAppLinks button').dataset.scheme==='different'")) &&
      JSON.stringify(JSON.parse(fs.readFileSync(file)).allows)===JSON.stringify(allows.slice(1)) && opens.length===2);
    await S('closeShield();true');
  } finally {
    const state = apps.state(W); if (state.token) await invoke('external-apps:reply', shell, { token: state.token, open: false, remember: false });
    for (const id of chats) await chat.of(P0).remove(id);
    chat._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat);
    if (prior) require('../store').writePrivate(file, prior); else fs.rmSync(file, { force: true }); apps._drop(P0);
    apps._setDeps({ name: () => '', open: async () => {} });
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    for (const id of made) if (tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous); await fixture.close();
  }
};
