// Real streaming and reopening in the hidden dock, against a loopback provider only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, loaded, P0, mainExports, invoke }) => {
  const chat = require('../chat-store').of(P0), settings = require('../settings-store').of(P0), wr = mainExports.windowOf(P0), tabs = wr.tabs;
  const oldAI = settings.get('ai'), oldChat = settings.get('chat'), previous = tabs.activeId(), wasDock = wr.dockOpen;
  let round = 0, finish, tab, chatId, D;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/fixture')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Tool fixture</title><main>Local evidence.</main>'); }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
    req.resume(); req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (delta, reason = null) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: reason }], usage: { prompt_tokens: 30, completion_tokens: 10 } }) + '\n\n';
      if (round++ < 5) res.end(event({ tool_calls: [{ index: 0, id: 'steps_' + round, function: { name: 'read_page', arguments: '{}' } }] }, 'tool_calls') + 'data: [DONE]\n\n');
      else {
        res.write(event({ content: 'The local fixture contains the answer. ' }));
        finish = () => res.end(event({ content: 'Research complete.' }, 'stop') + 'data: [DONE]\n\n');
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'w6-steps-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    tab = tabs.create({ url: base + '/fixture?secret=hidden#private' }); await loaded(tab);
    if (!wr.dockOpen) await S('epoch.chat.open()');
    D = js => wr.dock.webContents.executeJavaScript(js);
    await until(() => !wr.dock.webContents.isLoading() && D("typeof send === 'function' && !!window.EpochChatSteps"));
    await D("newChat();S.provider='custom';S.model='w6-steps-model';$('input').value='Read the current page five times and finish';send();true");
    await until(() => finish && D("document.querySelector('.tool-steps-earlier')?.textContent === '+1 earlier'"), 20000);
    check('W6 Steps streaming block is open above the reply', await D("(()=>{const n=document.querySelector('.msg.ai'),b=n.querySelector('.tool-steps');return n.firstElementChild===b&&b.nextElementSibling.classList.contains('md')&&b.dataset.open==='true'&&b.querySelectorAll('.tool-step').length===4&&!!b.querySelector('.tool-step-current .dots')})()"));
    finish(); finish = null; await until(() => D('!S.busy&&!S.live'), 20000); chatId = await D('S.chatId');
    check('W6 Steps completed block has one collapsed count summary', await D("document.querySelectorAll('.tool-steps-toggle').length===1&&document.querySelector('.tool-steps-toggle').textContent==='Read 5 pages'&&document.querySelector('.tool-steps-toggle').getAttribute('aria-expanded')==='false'&&document.querySelector('.msg.ai').lastElementChild.classList.contains('meta')"));
    await D("document.querySelector('.tool-steps-toggle').focus();document.querySelector('.tool-steps-toggle').click();true");
    check('W6 Steps expansion shows ordered titles and hosts without URLs', await D("(()=>{const b=document.querySelector('.tool-steps');return b.dataset.open==='true'&&b.querySelectorAll('.tool-step').length===5&&[...b.querySelectorAll('.tool-step')].every(n=>n.textContent==='Read Tool fixture · 127.0.0.1')&&!/https?:|secret=|#private/.test(b.textContent)})()"));
    check('W6 Steps Tab Enter and Space retain native button behavior', await D("(()=>{const b=document.querySelector('.tool-steps-toggle');return ['Tab','Enter',' '].every(key=>{const e=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});b.dispatchEvent(e);return !e.defaultPrevented})&&b.tagName==='BUTTON'&&b.tabIndex===0})()"));
    await D("document.querySelector('.tool-steps-toggle').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));true");
    check('W6 Steps arrows enter the ordered list', await D("document.activeElement.classList.contains('tool-step')"));
    await D("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    check('W6 Steps Escape collapses and returns focus', await D("document.activeElement.classList.contains('tool-steps-toggle')&&document.activeElement.getAttribute('aria-expanded')==='false'"));
    const saved = (await chat.getChat(chatId)).chat.messages.at(-1).toolSteps;
    await chat.queue; await chat.load(); await D(`openChat(${JSON.stringify(chatId)})`);
    check('W6 Steps persisted reload keeps labels and defaults to collapsed', JSON.stringify((await chat.getChat(chatId)).chat.messages.at(-1).toolSteps) === JSON.stringify(saved) && await D("document.querySelector('.tool-steps').dataset.open==='false'&&document.querySelectorAll('.tool-step').length===5"));
    await D("S.messages=[{id:'old-steps',role:'assistant',text:'Older answer',pageReads:[{title:'Older page',current:true}]}];renderLog();true");
    check('W6 Steps older pageReads use the same collapsed block', await D("document.querySelector('.tool-steps').dataset.open==='false'&&document.querySelector('.tool-step').textContent==='Read Older page'&&!$('log').textContent.includes('Read this page')"));
    check('W6 Steps web pages cannot send chat tools', (await invoke('chat:send', tabs.wcOf(tab), { text: 'Read this page', toolSteps: [{ kind: 'read', title: 'Forged' }] })).error === 'forbidden');
  } finally {
    finish?.(); if (chatId) await chat.remove(chatId);
    if (D) await D('newChat();true').catch(() => {});
    settings.set('ai', oldAI); settings.set('chat', oldChat);
    if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
    if (!wasDock && wr.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
