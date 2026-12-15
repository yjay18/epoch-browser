// Normal chat IPC and renderer in the hidden harness; only a localhost fake provider.
'use strict';
module.exports = async ({ check, until, P0, mainExports }) => {
  const providers = require('../providers'), keys = require('../keys'), settings = require('../settings-store').of(P0);
  const chats = require('../chat-store').of(P0), dashboards = require('../dashboards').of(P0);
  const W = mainExports.windowOf(P0), tabs = W.tabs, original = tabs.activeId(), savedAI = settings.get('ai'), savedKey = keys.get('anthropic');
  const fake = await require('./real-keys').fakeServers(), ids = [];
  const titleFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => new URL(String(url?.url || url)).hostname === '127.0.0.1'
    ? titleFetch(url, options) : Promise.reject(new Error('titles test: no live network'));
  let cid, dashboard;
  try {
    providers._setBase('anthropic', { baseUrl: fake.base + '/anthropic/v1' });
    await keys.set('sk-ant-test-titles-' + 'x'.repeat(30), 'anthropic');
    settings.set('ai.mode', 'paid');
    cid = tabs.openChat(); const wc = tabs.wcOf(cid), C = js => wc.executeJavaScript(js);
    await until(() => !wc.isLoading() && C(`typeof newChat === 'function' && !!window.epochChat`));
    await C(`newChat(); window.titleDeltas=[]; epochChat.on('chat:delta',d=>titleDeltas.push(d.text)); true`);
    const send = () => C(`epochChat.send('Reply PONG about this project',{chatId:S.chatId||undefined,provider:'anthropic',model:'claude-haiku-5-5',nonce:S.nonce='title-e2e'})`);
    fake.title = 'A PROJECT TITLE!';
    const first = await send(); ids.push(first.chatId);
    check('titles: first reply uses a single request', first.ok && fake.requests.length === 1);
    check('titles: first title updates the active header and chat list live', !!await until(() => C(`$('title').textContent==='A project title' && S.chats.some(c=>c.id===S.chatId&&c.title==='A project title')`)));
    fake.title = 'A REFINED TITLE.';
    await send(); await send();
    check('titles: third reply refines the live title', !!await until(() => C(`$('title').textContent==='A refined title' && S.chats.some(c=>c.id===S.chatId&&c.title==='A refined title')`)));
    await send();
    const T = require('../chat-title');
    check('titles: only replies one and three request titles', fake.requests.length === 4 && JSON.stringify(fake.requests.map(q => JSON.stringify(q.body).includes(T.INSTRUCTION))) === '[true,false,true,false]');
    check('titles: no tag reaches the renderer or stored history', await C(`!titleDeltas.join('').includes('<epoch') && !JSON.stringify(S.messages).includes('epoch-title') && !document.querySelector('#log').textContent.includes('epoch-title')`) && !JSON.stringify(chats._chats().find(c => c.id === first.chatId)).includes('epoch-title'));
    await C(`newChat(); true`); fake.title = 'Automatic title';
    const renamed = await send(); ids.push(renamed.chatId);
    await C(`epochChat.rename(S.chatId,'Owner project')`);
    await send(); await send();
    check('titles: manual rename protects reply three', (await chats.getChat(renamed.chatId)).chat.title === 'Owner project' && !JSON.stringify(fake.requests.at(-1).body).includes(T.INSTRUCTION));
    check('titles: no Retitle action exists', await C(`![...document.querySelectorAll('button')].some(b=>/^retitle$/i.test(b.textContent.trim()))`));
    dashboard = dashboards.create('Title fixture', [], {draft:{}});
    await C(`newChat(); dashboardContext(${JSON.stringify(dashboard.id)},'Title fixture'); true`);
    fake.title = 'Dashboard project title';
    const dash = await C(`epochChat.send('Reply PONG about my dashboard',{provider:'anthropic',model:'claude-haiku-5-5',dashboardId:${JSON.stringify(dashboard.id)},nonce:S.nonce='title-e2e'})`);
    ids.push(dash.chatId);
    check('titles: dashboard chat shares the same title rule', dash.ok && (await chats.getChat(dash.chatId)).chat.title === 'Dashboard project title' && (await chats.getChat(dash.chatId)).chat.dashboardId === dashboard.id);
  } finally {
    for (const id of ids) if (id) await chats.remove(id);
    if (dashboard) dashboards.discard(dashboard.id);
    if (cid && tabs.has(cid)) tabs.close(cid);
    if (tabs.has(original)) tabs.activate(original);
    settings.set('ai', savedAI);
    if (savedKey) await keys.set(savedKey, 'anthropic'); else await keys.clear('anthropic');
    providers._setBase('anthropic', null);
    await fake.close();
    globalThis.fetch = titleFetch;
  }
};
