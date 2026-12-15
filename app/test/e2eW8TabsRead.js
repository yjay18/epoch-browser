// Hidden chat round trips: loopback fixtures and a scripted provider, with no real account or network.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0);
  const D = require('../dashboards'), dashboards = D.of(P0), W = mainExports.windowOf(P0);
  const saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen, dashboard: W.dashboardId, prefs: dashboards.state.prefs };
  const queue = [], requests = [], opened = [], chatIds = [];
  const fixtures = [
    ['Dashboard | Claude', 'anthropic-credit-fixture $12.50'], ['API keys – OpenAI', 'codex-credit-fixture $8.25'],
    ['Go | OpenCode', 'opencode-limit-fixture 50%'], ['Command Code', 'commandcode-limit-fixture 70%'],
    ['Copper journal', 'unnamed-copper-fixture'], ['Violet journal', 'unnamed-violet-fixture']
  ];
  let wc, dashboard, dashboardTab, replies = 0;
  const server = http.createServer((req, res) => {
    const match = /^\/fixture\/(\d+)$/.exec(req.url);
    if (match && fixtures[+match[1]]) {
      const [title, text] = fixtures[+match[1]];
      res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>' + title + '</title><main>' + text + '</main>');
    }
    if (req.url === '/settings/billing') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><title>Account usage</title><main>billing-credit-fixture $19.50<br>Account: owner@example.test<br>Card 4242 4242 4242 4242<br>•••• 4242<br>ending in 1234<br>GB82 WEST 1234 5698 7654 32<br>Sort code 12-34-56 account number 12345678<br>code 482913<br>other@elsewhere.test</main>');
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      requests.push(JSON.parse(raw)); const next = queue.shift();
      const delta = next ? { tool_calls: [{ index: 0, id: 'tabsread_' + ++replies, function: { name: 'read_page', arguments: JSON.stringify(next) } }] } : { content: 'Done.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-tabsread-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w8-tabsread-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    for (let i = 0; i < fixtures.length; i++) { const id = tabs.create({ url: base + '/fixture/' + i }); opened.push(id); await loaded(id); }
    tabs.group(opened.slice(0, 4), { name: 'AI' });
    const billing = tabs.create({ url: base + '/settings/billing' }); opened.push(billing); await loaded(billing);
    dashboard = dashboards.create('Tab reading fixture', []); dashboardTab = D.open(P0, dashboard.id).tabId; opened.push(dashboardTab); await loaded(dashboardTab); require('../plugin-host').endTransition(P0);
    if (!W.dockOpen) await S('epoch.chat.open()'); wc = W.dock.webContents;
    const C = js => wc.executeJavaScript(js);
    await until(() => !wc.isLoading() && C("typeof send === 'function' && !!window.EpochChatConsent"));
    const number = id => {
      const policy = require('../page-context'), { AUTH_SITES, AUTH_HOSTS } = require('../blocker'), sites = [...AUTH_SITES, ...AUTH_HOSTS, ...policy.BANK_SITES];
      return tabs.list().tabs.filter(t => !t.internal && !t.isHome && !t.error && !t.incognito && /^https?:/.test(t.url) && !policy.refusal(t, sites, true, policy.BANK_SITES)).slice(0, 20).findIndex(t => t.id === id) + 1;
    };
    const begin = async (text, calls) => {
      tabs.activate(dashboardTab); queue.length = 0; requests.length = 0; queue.push(...calls);
      await C(`newChat();dashboardContext(${JSON.stringify(dashboard.id)},${JSON.stringify(dashboard.name)});S.provider='custom';S.model='w8-tabsread-model';$('input').value=${JSON.stringify(text)};send();true`);
      await until(() => C('!!S.chatId'), 30000); const id = await C('S.chatId'); chatIds.push(id); return id;
    };
    const done = () => until(() => C('!S.busy&&!S.live'), 30000);
    const card = () => until(() => C("!!document.querySelector('.chat-consent-actions')"), 30000);
    const yes = async () => {
      await C("document.querySelector('.consent-yes').focus();true");
      for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Return' });
    };
    const toolText = () => requests.at(-1)?.messages.filter(m => m.role === 'tool').map(m => m.content).join('\n') || '';
    await begin('look at the AI tab group, all these 4 open providers, i want to see remainig credit from anthropic and codex and remaining monthy limits for commandcode and opencode go', [{ tabs: opened.slice(0, 4).map(number) }]);
    await done();
    check('W8 tabsread AI group reads four providers without a card', fixtures.slice(0, 4).every(([, text]) => toolText().includes(text)) && await C('!S.messages.at(-1).consentCards?.length && S.messages.at(-1).pageReads.length===4'));
    const id = await begin('Read these tabs', [{ tabs: opened.slice(4, 6).map(number) }, { tab: number(opened[4]) }]); await card();
    check('W8 tabsread unnamed batch has one card and no content yet', await C("S.messages.at(-1).consentCards.length===1 && document.querySelector('.chat-consent-question').textContent.includes('“Copper journal”') && document.querySelector('.chat-consent-question').textContent.includes('“Violet journal”')") && !JSON.stringify(requests).includes('unnamed-copper-fixture'));
    const reply = chat._chats().find(c => c.id === id).messages.at(-1), answer = { chatId: id, messageId: reply.id, cardId: reply.consentCards[0].id, yes: true };
    check('W8 tabsread web sender cannot grant a read', (await invoke('chat:consent', tabs.wcOf(opened[4]), answer)).error === 'forbidden');
    await yes(); await done();
    {const t=toolText(),ui=await C("JSON.stringify({cards:S.messages.at(-1).consentCards.length,answer:S.messages.at(-1).consentCards[0]?.answer,reads:S.messages.at(-1).pageReads?.length})");
    check('W8 tabsread one Yes reads both and covers a repeat in the turn', t.includes('unnamed-copper-fixture') && t.includes('unnamed-violet-fixture') && ui==='{"cards":1,"answer":"Yes","reads":3}', {copper:t.includes('unnamed-copper-fixture'),violet:t.includes('unnamed-violet-fixture'),ui,tail:t.slice(-600)});}
    await begin('Read account usage', [{ tab: number(billing) }]); await card();
    check('W8 tabsread billing card gives the reason before a read', await C("document.querySelector('.chat-consent-reason').textContent==='It is an account or billing page.' && document.querySelector('.chat-consent-question').textContent.startsWith('Read “Account usage”')") && !JSON.stringify(requests).includes('billing-credit-fixture'));
    await yes(); await done();
    const body = JSON.stringify(requests.at(-1));
    {const leaks=(body.match(/4242|1234|GB82|482913|other@elsewhere/g)||[]),ctxAt=i=>body.slice(Math.max(0,i-60),i+40);check('W8 tabsread billing Yes sends redacted text to the provider', toolText().includes('billing-credit-fixture $19.50') && body.includes('owner@example.test') && !leaks.length, {hasCredit:toolText().includes('billing-credit-fixture $19.50'),owner:body.includes('owner@example.test'),leaks,around:leaks.map(l=>ctxAt(body.indexOf(l))),tool:toolText().slice(0,400)});}
    await begin('Read account usage', [{ tab: number(billing) }]); await card();
    await C("document.querySelector('.consent-yes').focus();true");
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Escape' }); await done();
    check('W8 tabsread billing No leaves the page unread', !JSON.stringify(requests).includes('billing-credit-fixture') && /Owner declined/.test(toolText()) && await C("S.messages.at(-1).consentCards[0].answer==='No' && !S.messages.at(-1).pageReads?.length"));
  } finally {
    for (const id of chatIds) { chat.stop(id); await chat.remove(id); }
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); dashboards.configure(saved.prefs); W.dashboardId = saved.dashboard;
    for (const id of opened) if (tabs.has(id)) tabs.close(id);
    if (dashboard && dashboards.get(dashboard.id)) dashboards.remove(dashboard.id, dashboards.state.revision);
    if (tabs.has(saved.active)) tabs.activate(saved.active); if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
