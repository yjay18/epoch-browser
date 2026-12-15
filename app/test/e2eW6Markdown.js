// Real provider-to-transcript rendering in the hidden dock, using loopback SSE only.
'use strict';
const http = require('node:http'), fixture = require('./fixtures/w6-markdown.json');
module.exports = async ({ S, check, until, P0, mainExports }) => {
  const settings = require('../settings-store').of(P0), store = require('../chat-store').of(P0), wr = mainExports.windowOf(P0);
  const oldAI = settings.get('ai'), oldChat = settings.get('chat'), wasDock = wr.dockOpen;
  let finish, D, chatId, started = false, requests = 0;
  const split = fixture.owner.indexOf('\n\n');
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
    req.resume(); req.on('end', () => {
      requests++;
      const event = (content, reason = null) => 'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: reason }], usage: { prompt_tokens: 20, completion_tokens: 40 } }) + '\n\n';
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(event(fixture.owner.slice(0, split)));
      finish = () => res.end(event(fixture.owner.slice(split), 'stop') + 'data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'w6-markdown-model', baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', mode: 'paid' });
    settings.set('chat.readPages', false);
    if (!wr.dockOpen) await S('epoch.chat.open()');
    D = js => wr.dock.webContents.executeJavaScript(js);
    await until(() => !wr.dock.webContents.isLoading() && D("typeof send==='function' && !!window.EpochChatMarkdown"));
    await D("newChat();S.provider='custom';S.model='w6-markdown-model';$('input').value='Compare the two model modes';send();true");
    started = true;
    await until(() => finish && D("document.querySelector('.msg.ai .markdown-raw')?.textContent.includes('Terra @ effort max')"), 20000);
    check('W6 Markdown incomplete streaming table stays plain', await D("!document.querySelector('.msg.ai table') && document.querySelector('.msg.ai').getAttribute('aria-busy')==='true'"));
    finish(); finish = null;
    await until(() => D('!S.busy&&!S.live'), 20000); chatId = await D('S.chatId');
    check('W6 Markdown provider reply renders a three-column table', requests === 1 && await D("(()=>{const t=document.querySelector('.msg.ai table');return !!t&&t.tHead.rows[0].cells.length===3&&t.tBodies[0].rows.length===2&&[...t.rows].every(r=>r.cells.length===3)&&t.tHead.rows[0].cells[1].textContent==='Terra @ effort max'})()"));
    check('W6 Markdown owner emphasis nests em inside strong', await D("(()=>{const s=[...document.querySelectorAll('.msg.ai strong')].find(n=>n.textContent.startsWith('max effort'));return s?.querySelector('em')?.textContent==='standard-mode'&&!document.querySelector('.msg.ai .md').textContent.includes('**')})()"));
    check('W6 Markdown table scrolls inside the reply', await D("(()=>{const w=document.querySelector('.markdown-table'),t=w.querySelector('table');return w.tabIndex===0&&getComputedStyle(w).overflowX==='auto'&&getComputedStyle(t).fontFamily.includes('Geist')&&!getComputedStyle(t).fontFamily.includes('Mono')})()"));
    check('W6 Markdown original source survives rendering', (await store.getChat(chatId)).chat.messages.at(-1).text === fixture.owner);
    await D(`openChat(${JSON.stringify(chatId)})`);
    check('W6 Markdown reopening matches the completed parse', await D("document.querySelectorAll('.msg.ai th').length===3&&document.querySelector('.msg.ai strong em')?.textContent==='standard-mode'"));
    check('W6 Markdown hostile text creates no active markup or unsafe links', await D(`(()=>{const n=md(${JSON.stringify(fixture.xss)});return !n.querySelector('script,img,iframe,svg,a,[onerror],[onclick]')&&n.textContent===${JSON.stringify(fixture.xss)}})()`));
  } finally {
    finish?.();
    if (D && started) { chatId ||= await D('S.chatId').catch(() => null); await D('newChat();true').catch(() => {}); }
    if (chatId) await store.remove(chatId);
    settings.set('ai', oldAI); settings.set('chat', oldChat);
    if (!wasDock && wr.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
