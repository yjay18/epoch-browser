// Hidden end-to-end consent and live CSS, using only a loopback site and scripted provider.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), D = require('../dashboards'), dashboards = D.of(P0);
  const W = mainExports.windowOf(P0), styles = require('../site-styles').of(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen, dashboard: W.dashboardId, prefs: dashboards.state.prefs };
  const requests = [], queue = [], chatIds = [], opened = [];
  let web, dashboard, wc, attached = false, replies = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/site') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(`<!doctype html><title>Changing story</title><style>body{background:rgb(240,240,240)!important;color:rgb(20,20,20)}h1{color:rgb(30,30,30)!important}</style><main><h1>Changing story</h1></main><button onclick="window.sends++">Send</button><script>window.sends=0;window.rewrites=0;setInterval(()=>{document.querySelector('main').innerHTML='<h1>Changing story '+(++window.rewrites)+'</h1>';document.querySelector('style').textContent='body{background:rgb(240,240,240)!important;color:rgb(20,20,20)}h1{color:rgb(30,30,30)!important}'},150)</script>`);
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      if (require('./restyle-review-script').respond(JSON.parse(raw), res)) return;
      requests.push(JSON.parse(raw).messages);
      const next = queue.shift(), delta = next ? { tool_calls: [{ index: 0, id: 'yescard_' + ++replies, function: { name: next.name, arguments: JSON.stringify(next.input) } }] } : { content: 'Done.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, host = new URL(base).host;
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-yescards-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w7-yescards-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    web = tabs.create({ url: base + '/site' }); opened.push(web); await loaded(web);
    if (!W.dockOpen) await S('epoch.chat.open()'); wc = W.dock.webContents;
    const C = js => wc.executeJavaScript(js), page = js => tabs.wcOf(web).executeJavaScript(js);
    await until(() => !wc.isLoading() && C("typeof send === 'function' && !!window.EpochChatConsent"));
    const begin = async text => {
      await C(`newChat();S.provider='custom';S.model='w7-yescards-model';$('input').value=${JSON.stringify(text)};send();true`);
      await until(() => C("!!document.querySelector('.chat-consent-actions button')"), 30000);
      const id = await C('S.chatId'); chatIds.push(id); return id;
    };
    const click = async selector => {
      const point = await C(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});if(!b)throw Error('Missing card');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      if (!wc.debugger.isAttached()) { wc.debugger.attach(); attached = true; }
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    };
    const flow = (color = 'rgb(16,32,48)') => queue.push({ name: 'use_skill', input: { name: 'site-styles' } }, { name: 'skill_call', input: { skill: 'site-styles', action: 'context', input: {} } }, { name: 'skill_call', input: { skill: 'site-styles', action: 'apply', input: { css: `body{background:${color}}h1{color:rgb(220,130,80)}`, hide: [] } } });
    const color = () => page('getComputedStyle(document.body).backgroundColor'), initial = await color();
    const draft = async text => {
      await C(`newChat();S.provider='custom';S.model='w7-yescards-model';$('input').value=${JSON.stringify(text)};send();true`);
      await until(() => C('!S.busy&&!S.live'), 30000); chatIds.push(await C('S.chatId'));
    };
    flow(); await draft('yes');
    check('W8 Restyle vague owner turn applies a draft without a card', styles.state(host).draft && await color() === 'rgb(16, 32, 48)' && await C('!S.messages.at(-1).consentCards?.length'));
    const rewrites = await page('window.rewrites'); await until(() => page('window.rewrites>' + rewrites));
    check('W7 Yes cards restyle survives DOM and stylesheet rewrites', await color() === 'rgb(16, 32, 48)' && await page("getComputedStyle(document.querySelector('h1')).color") === 'rgb(220, 130, 80)');
    check('W7 Yes cards Restyled bar appears', !!await until(() => S("!document.getElementById('siteStyleDraft').hidden")));
    await S("document.getElementById('siteStyleUndo').click();true"); check('W7 Yes cards Undo restores the original page', !!await until(async () => await color() === initial));
    flow();
    await C("newChat();S.provider='custom';S.model='w7-yescards-model';$('input').value='/restyle bigger text';send();true");
    await until(() => C('!!S.chatId&&!S.busy&&!S.live'), 30000); chatIds.push(await C('S.chatId'));
    check('W7 Yes cards /restyle bigger text applies without a card', styles.state(host).draft && await color() === 'rgb(16, 32, 48)' && await C("S.messages.find(m=>m.role==='user').text==='/restyle bigger text' && !S.messages.at(-1).consentCards?.length && !document.querySelector('.chat-consent')"));
    check('W7 Yes cards /restyle shows Restyled Keep and Undo', !!await until(() => S("!document.getElementById('siteStyleDraft').hidden && document.getElementById('siteStyleDraft').textContent.includes('Restyled') && document.getElementById('siteStyleKeep').textContent==='Keep' && document.getElementById('siteStyleUndo').textContent==='Undo'")));
    await S("document.getElementById('siteStyleUndo').click();true"); await until(async () => await color() === initial);
    flow(); await draft('yes');
    await until(() => S("!document.getElementById('siteStyleDraft').hidden")); await S("document.getElementById('siteStyleKeep').click();true");
    await until(() => styles.state(host).saved && !styles.state(host).draft); tabs.wcOf(web).reload(); await loaded(web);
    check('W7 Yes cards Keep survives a page reload', !!await until(async () => await color() === 'rgb(16, 32, 48)'));
    wc.reload(); await until(() => !wc.isLoading() && C("typeof openChat==='function'")); await C(`openChat(${JSON.stringify(chatIds.at(-1))});true`);
    check('W8 Restyle chat reload keeps no synthetic approval', !!await until(() => C("S.messages.length>0 && !document.querySelector('.chat-consent')")));
    flow('rgb(60,40,20)'); await draft('yes'); await until(() => S("!document.getElementById('siteStyleDraft').hidden"));
    await S("document.getElementById('siteStyleUndo').click();true"); check('W7 Yes cards Undo restores the kept base', !!await until(async () => await color() === 'rgb(16, 32, 48)'));
    tabs.activate(web);
    queue.push({ name: 'use_skill', input: { name: 'browsing' } },
      { name: 'skill_call', input: { skill: 'browsing', action: 'read_page', input: {} } },
      { name: 'skill_call', input: { skill: 'browsing', action: 'click', input: { text: 'Send' } } },
      { name: 'skill_call', input: { skill: 'browsing', action: 'click', input: { text: 'Send' } } });
    await begin('Read and click Send twice on this tab');
    check('W7 Yes cards browser reason and trusted origin frame', await C(`!document.querySelector('.chat-consent-header') && document.querySelector('.chat-consent-meta .mono').textContent===${JSON.stringify(new URL(base).hostname)} && document.querySelector('.chat-consent-chip').textContent==='Web content' && document.querySelector('.chat-consent-reason').textContent.includes('may make a purchase, send, publish or delete')`) && await page('window.sends') === 0);
    const id = chatIds.at(-1), message = chat._chats().find(c => c.id === id).messages.at(-1);
    const answer = { chatId: id, messageId: message.id, cardId: message.consentCards[0].id, yes: true };
    check('W7 Yes cards web and shell senders cannot answer', (await invoke('chat:consent', tabs.wcOf(web), answer)).error === 'forbidden' && (await invoke('chat:consent', W.shellView.webContents, answer)).error === 'forbidden');
    for (const extra of [{ chatId: '0'.repeat(16) }, { messageId: 'other' }, { cardId: 'forged' }]) check('W7 Yes cards forged ' + Object.keys(extra)[0] + ' is ignored', !(await invoke('chat:consent', wc, { ...answer, ...extra })).ok);
    await C("document.querySelector('.consent-yes').click();true"); check('W7 Yes cards scripted clicks do not consent', await page('window.sends') === 0);
    await C("document.querySelector('.consent-yes').focus();true");
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Left' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Left' });
    check('W7 Yes cards arrow reaches No', !!await until(() => C("document.activeElement.textContent==='No'")));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Left' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Left' });
    check('W7 Yes cards arrows return to Yes', !!await until(() => C("document.activeElement.textContent==='Yes'")));
    for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Return' });
    await until(async () => await page('window.sends') === 1 && await C("S.messages.at(-1).consentCards.length===2 && !!document.querySelector('.chat-consent-actions')"), 30000);
    check('W7 Yes cards two Send clicks require two cards in one turn', await C("S.messages.at(-1).consentCards[0].answer==='Yes' && S.messages.at(-1).consentCards[1].answer===null") && await page('window.sends') === 1);
    await click('.consent-yes'); await until(() => C('!S.busy&&!S.live'), 30000);
    check('W7 Yes cards second Send runs only after its own Yes', await page('window.sends') === 2 && await C("S.messages.at(-1).consentCards.length===2 && S.messages.at(-1).consentCards.every(c=>c.answer==='Yes')"));
    dashboard = dashboards.create('Personal yes cards', []); const dashTab = D.open(P0, dashboard.id).tabId; opened.push(dashTab); await loaded(dashTab); require('../plugin-host').endTransition(P0);
    await C(`newChat();dashboardContext(${JSON.stringify(dashboard.id)},${JSON.stringify(dashboard.name)});true`);
    const before = JSON.stringify(dashboards.get(dashboard.id));
    queue.push({ name: 'create_widget', input: { request: 'A clock' } });
    await C(`S.provider='custom';S.model='w7-yescards-model';$('input').value='Something here';send();true`);
    await until(() => C("!!document.querySelector('.chat-consent-actions')"), 30000); chatIds.push(await C('S.chatId'));
    check('W7 Yes cards vague widget request shows a card', await C("document.querySelector('.chat-consent-question').textContent.startsWith('Create a widget on “Personal')"));
    check('Review takes focus to No without answering', await C("!$('reviewRequest').hidden && ($('reviewRequest').click(), document.activeElement.matches('.consent-no')) && !S.messages.at(-1).consentCards[0].answer"));
    check('A note for a stale reply cannot decline a new request', await C("(async()=> (await epochChat.steer(S.chatId, 'Stale direction', 'old-id')).error==='not-running' && !S.messages.at(-1).consentCards[0].answer && !S.messages.at(-1).steers?.length)()"));
    await C("S.live=null;$('input').value='Leave the dashboard alone';renderAction();true");
    check('Dock distinguishes declining and steering from Stop', await C("$('sendLabel').textContent==='Decline & steer' && $('stop').getBoundingClientRect().right <= $('send').getBoundingClientRect().left && !$('stop').hidden"));
    check('322 docked composer allows a send without its live pointer', await C("!$('send').hidden"));
    await C("send();true"); await until(() => C('!S.busy&&!S.live'), 30000);
    check('322 owner note declines the card and reaches the next request', JSON.stringify(dashboards.get(dashboard.id)) === before && await C("document.querySelector('.chat-consent-answer').textContent==='No'") && requests.some(messages => JSON.stringify(messages).includes('Owner, while you were working: Leave the dashboard alone')));
    check('Only the note for this reply was delivered', await C("document.querySelector('.steer-state')?.textContent==='Steered' && $('reviewRequest').hidden && !$('input').value") && !JSON.stringify(requests).includes('Stale direction'));
    check('322 reply continues below the anchored card', await C("Array.from(document.querySelector('.chat-consent').parentElement.children).some(e => (document.querySelector('.chat-consent').compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) && e.textContent.includes('Done.'))"));
    const deliver = wc.send;
    let late;
    try {
      wc.send = function(channel, d, ...args) {
        if (!late && channel === 'chat:update' && d?.kind === 'lab') late = chat.send({ chatId: d.chatId, text: 'Late fixture message' });
        return deliver.call(this, channel, d, ...args);
      };
      await draft('Finish the fixture turn');
      check('322 late send starts a second visible turn', !!await until(() => C("S.messages.filter(m=>m.role==='user').at(-1)?.text==='Late fixture message' && S.messages.at(-1)?.text==='Done.'"), 10000) && (await late)?.ok);
    } finally { wc.send = deliver; }
  } finally {
    if (attached && wc && !wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach();
    for (const id of chatIds) { chat.stop(id); await chat.remove(id); }
    await styles.resolve(host, 'remove'); if (dashboard && dashboards.get(dashboard.id)) dashboards.remove(dashboard.id, dashboards.state.revision);
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); dashboards.configure(saved.prefs); W.dashboardId = saved.dashboard;
    for (const id of opened) if (tabs.has(id)) tabs.close(id); if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()'); server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
