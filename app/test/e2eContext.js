// Chat page context beside a real fixture, with a local streaming fake model; run by e2e.js, never a live provider.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports }) => {
  const settings = require('../settings-store').of(P0), store = require('../chat-store').of(P0);
  const savedAI = settings.get('ai'), savedChat = settings.get('chat'), active = tabs.activeId();
  const wr = mainExports.windowOf(P0), dockOpen = wr.dockOpen;
  const requests = [], replies = [], opened = [], chats = [];
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/fixture')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(req.url.includes('?other')
      ? '<!doctype html><title>Other fixture</title><main>The other code is copper-leaf. ' + 'z'.repeat(9000) + ' outside-other-limit</main>'
      : '<!doctype html><title>Context fixture</title><main>The page code is violet-cup.</main>'); }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
    let raw = '';
    req.on('data', b => { raw += b; });
    req.on('end', () => {
      const body = JSON.parse(raw); requests.push(body);
      const next = replies.shift() || { text: 'Done.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const delta = next.tool ? { tool_calls: [{ index: 0, id: 'context_call', function: { name: next.name || 'read_page', arguments: JSON.stringify(next.input || {}) } }] } : { content: next.text };
      res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next.tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'context-chat', baseUrl: base + '/v1', mode: 'paid' });
    settings.set('chat.readPages', true);
    const tab = tabs.create({ url: base + '/fixture' }); opened.push(tab); await loaded(tab);
    if (!wr.dockOpen) await S('dot.chat.open()');
    const D = js => wr.dock.webContents.executeJavaScript(js, true);
    await until(() => !wr.dock.webContents.isLoading() && D(`typeof send === 'function' && typeof dotChat === 'object'`));
    const say = async text => {
      await D(`(() => { newChat(); S.provider = 'custom'; S.model = 'context-chat'; const t = document.getElementById('input'); t.value = ${JSON.stringify(text)}; send(); return true; })()`);
      await until(() => D('!S.busy && !S.live'), 15000);
      const id = await D('S.chatId'); if (id) chats.push(id);
      return D(`({ text: document.querySelector('.msg.ai .md')?.textContent, reads: [...document.querySelectorAll('.page-read')].map(n => n.textContent) })`);
    };
    replies.push({ tool: true }, { text: 'The page code is violet-cup.' });
    let r = await say('What is the code on this page?');
    check('context: chat beside the fixture answers through read_page without @page', r.text === 'The page code is violet-cup.' && requests.length === 2, { r, calls: requests.length });
    check('context: first request has title and address, no page text', JSON.stringify(requests[0]).includes('Context fixture') && JSON.stringify(requests[0]).includes(base + '/fixture') && !JSON.stringify(requests[0]).includes('violet-cup'));
    check('context: tool result contains extracted page text', requests[1]?.messages.some(m => m.role === 'tool' && m.content.includes('violet-cup')));
    check('context: the answer shows Read this page', JSON.stringify(r.reads) === '["Read this page"]', r);
    await D(`openChat(${JSON.stringify(chats.at(-1))})`);
    check('context: the marker survives reopening the chat', !!await until(() => D(`document.querySelector('.page-read')?.textContent === 'Read this page'`)));

    const other = tabs.create({ url: base + '/fixture?other' }); opened.push(other); await loaded(other); tabs.activate(tab);
    replies.push({ tool: true, input: { tab: base + '/fixture?other' } }, { text: 'The other code is copper-leaf.' });
    r = await say('What is the code on Other fixture?');
    const otherResult = requests.at(-1).messages.find(m => m.role === 'tool');
    check('context: another listed tab is read with the 8000-character limit and its own marker', r.reads.includes('Read Other fixture') && otherResult?.content.includes('copper-leaf') && !otherResult.content.includes('outside-other-limit'), r);

    const n = requests.length;
    replies.push({ text: 'Four.' }); r = await say('What is two plus two?');
    check('context: a general question sends no page text or read marker', requests.length === n + 1 && !JSON.stringify(requests.at(-1)).includes('violet-cup') && r.reads.length === 0, r);
    settings.set('chat.readPages', false);
    replies.push({ text: 'Four.' }); await say('What is two plus two?');
    check('context: switch off removes metadata and read_page', !JSON.stringify(requests.at(-1)).includes(base + '/fixture') && !requests.at(-1).tools.some(t => t.function.name === 'read_page'));

    settings.set('chat.readPages', true);
    await tabs.pageFor(tab).exec(`(() => { const p = document.createElement('input'); p.type = 'password'; document.body.append(p); return true; })()`);
    replies.push({ tool: true }, { text: 'This page has a password field. Use @page or @tab.' });
    r = await say('What is the code on this page?');
    check('context: visible password refuses the read and has no marker', requests.at(-1).messages.some(m => m.role === 'tool' && /password field/.test(m.content)) && !JSON.stringify(requests.at(-1)).includes('violet-cup') && !r.reads.length, r);
    replies.push({ tool: true, name: 'use_skill', input: { name: 'browsing' } },
      { tool: true, name: 'skill_call', input: { skill: 'browsing', action: 'read_page', input: {} } },
      { text: 'This page has a password field. Use @page or @tab.' });
    r = await say('Read this page through the browsing skill');
    check('context: the browsing skill cannot bypass the automatic refusal', requests.at(-1).messages.some(m => m.role === 'tool' && /password field/.test(m.content)) && !JSON.stringify(requests.at(-1)).includes('violet-cup') && !r.reads.length, r);
    replies.push({ text: 'The page code is violet-cup.' }); await say('@page what is the code?');
    check('context: explicit @page still reads the password page', JSON.stringify(requests.at(-1).messages).includes('violet-cup'));
  } finally {
    for (const id of chats) await store.remove(id);
    settings.set('ai', savedAI); settings.set('chat', savedChat);
    for (const id of opened) tabs.close(id);
    tabs.activate(active);
    if (!dockOpen && wr.dockOpen) await S('dot.chat.toggle()');
    await new Promise(r => server.close(r));
  }
};
