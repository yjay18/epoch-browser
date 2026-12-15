// Hidden composer keys and attachment requests, using loopback fixtures and a fake provider only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const module = require('../chat-store'), chat = module.of(P0), settings = require('../settings-store').of(P0), spaces = require('../spaces').of(P0);
  const W = mainExports.windowOf(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), space: tabs.currentSpace(), dock: W.dockOpen };
  const requests = [], chats = [], opened = []; let space, wc, C;
  const server = http.createServer((req, res) => {
    const pages = { '/claude': ['Claude Platform', 'Claude fixture evidence'], '/models': ['Model library', 'Model fixture evidence'], '/notes': ['Notes', 'Notes fixture evidence'] };
    if (pages[req.url]) { const [title, text] = pages[req.url]; res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<!doctype html><title>${title}</title><main><h1>${title}</h1><p>${text}</p></main>`); }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      requests.push(JSON.parse(raw)); res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Read the attached fixture.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 6 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const base = 'http://127.0.0.1:' + server.address().port;
  const key = async keyCode => {
    wc.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode });
    await C('true');
  };
  const type = async text => {
    await C("mention.reset();$('input').value='';$('input').focus();autosize();true");
    for (const c of text) { wc.sendInputEvent({ type: 'keyDown', keyCode: c }); wc.sendInputEvent({ type: 'char', keyCode: c }); wc.sendInputEvent({ type: 'keyUp', keyCode: c }); }
    await until(() => C(`$('input').value===${JSON.stringify(text)}`));
  };
  const send = async () => {
    const before = requests.length;
    await C("S.provider='custom';S.model='w8-mention-model';send();true");
    const done = await until(() => C('!!S.chatId&&!S.busy&&!S.live'), 30000);
    const id = await C('S.chatId'); if (id) chats.push(id);
    return !!done && requests.length > before;
  };
  try {
    module._setDeps({ keys: { get: () => 'synthetic-mention-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w8-mention-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', false);
    space = spaces.create('Mention fixture'); tabs.setSpace(space); require('../plugin-host').endTransition(P0);
    for (const page of ['claude', 'models', 'notes']) { const id = tabs.create({ url: base + '/' + page }); opened.push(id); await loaded(id); }
    const group = tabs.group(opened.slice(0, 2), { name: 'AI' }); tabs.activate(opened[2]);
    if (!W.dockOpen) await S('epoch.chat.open()');
    await until(() => W.dock && !W.dock.webContents.isLoading() && W.dock.webContents.executeJavaScript("typeof mention!=='undefined'&&!!mention"));
    wc = W.dock.webContents; C = code => wc.executeJavaScript(code);
    await C("newChat();true"); await type('@cl');
    check('W8 Mention @cl lists Claude Platform first', !!await until(() => C("!$('mentionPicker').hidden&&$('mentionPicker').querySelector('[role=option] .mention-name')?.textContent==='Claude Platform'")));
    await key('Return');
    check('W8 Mention Enter inserts the readable token', await C("$('input').value==='@Claude Platform '&&mention.payload().mentions[0]?.kind==='tab'"));
    check('W8 Mention send attaches the picked tab to the provider', await send() && JSON.stringify(requests.at(-1).messages).includes('Claude fixture evidence'));
    await C('newChat();true'); await type('@AI');
    await until(() => C(`!$('mentionPicker').hidden&&!!$('mentionPicker').querySelector('[data-kind=group][data-id="${group}"]')`));
    const index = await C(`Array.from($('mentionPicker').querySelectorAll('[role=option]')).findIndex(r=>r.dataset.kind==='group'&&r.dataset.id==='${group}')`);
    for (let i = 0; i < index; i++) await key('Down'); await key('Return');
    check('W8 Mention @AI picks a group', await C(`$('input').value==='@AI group '&&mention.payload().mentions[0]?.id===${group}`));
    check('W8 Mention group attaches its tabs', await send() && ['Claude fixture evidence', 'Model fixture evidence'].every(s => JSON.stringify(requests.at(-1).messages).includes(s)));
    const sent = requests.length;
    await type('@cl'); await until(() => C("!$('mentionPicker').hidden")); await key('Return');
    await C('openChat(' + JSON.stringify(chats[0]) + ')');
    check('Changing chats leaves the draft and page token behind', await C("!$('input').value && $('attach').hidden && !mention.payload().mentions.length && $('chats').textContent.includes('Draft · ')"));
    await C("$('input').value='Do not send this in the other chat';autosize();true");
    await C('openChat(' + JSON.stringify(chats[1]) + ')');
    check('Returning restores that conversation’s exact tab, with no request sent', await C("$('input').value==='@Claude Platform ' && mention.payload().mentions[0]?.id===" + opened[0]) && requests.length===sent);
    check('Restored attachment only sends on request', await send() && !JSON.stringify(requests.at(-1).messages).includes('Do not send this in the other chat'));
    await C('openChat(' + JSON.stringify(chats[0]) + ')');
    check('The second draft returns on its own', await C("$('input').value==='Do not send this in the other chat' && !mention.payload().mentions.length"));
    await C('newChat();true'); await type('@cl'); await until(() => C("!$('mentionPicker').hidden")); await key('Escape');
    check('W8 Mention Escape closes without inserting', await C("$('mentionPicker').hidden&&$('input').value==='@cl'&&mention.payload().mentions.length===0"));
    await type('@tab 2');
    check('W8 Mention typed @tab 2 still attaches its page', tabs.list().tabs[1]?.id === opened[0] && await send() && JSON.stringify(requests.at(-1).messages).includes('Claude fixture evidence'));
    const forbidden = await invoke('chat:mentions', tabs.wcOf(opened[0]), {});
    check('W8 Mention refuses a web sender', forbidden.error === 'forbidden');
  } finally {
    if (C) await C('mention.reset();true').catch(() => {});
    for (const id of new Set(chats)) { await chat.stop(id); await chat.remove(id); }
    if (space) {
      const mine = tabs.listAll().spaces[space]?.tabs || []; tabs.setSpace(saved.space); spaces.remove(space); require('../plugin-host').endTransition(P0); // hidden windows never finish the space transition, which would hold the next suite's Escape
      for (const t of mine) if (tabs.has(t.id)) tabs.close(t.id, { quiet: true });
    }
    if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    module._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
