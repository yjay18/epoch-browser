// Long browsing and summary recovery in the hidden chat dock. Local fixtures and fake SSE only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, loaded, P0, mainExports, invoke }) => {
  const module = require('../chat-store'), settings = require('../settings-store').of(P0), store = module.of(P0);
  const wr = mainExports.windowOf(P0), tabs = wr.tabs, active = tabs.activeId(), wasDock = wr.dockOpen;
  const savedAI = settings.get('ai'), savedChat = settings.get('chat'), savedAgent = settings.get('agent');
  const requests = [], chats = [];
  let mode = 'browse', step = 0, tab, summaryCalls = 0, failSummary = false;
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Long local news fixture</title><main>Local news evidence. ' + 'Page data only. '.repeat(3000) + '</main>'); }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => { raw += b; }); req.on('end', () => {
      const body = JSON.parse(raw); requests.push(body);
      const summary = body.messages[0].content.startsWith('Summarize progress');
      let tool, text;
      if (summary) { summaryCalls++; if (failSummary) { res.writeHead(400); return res.end('{}'); } text = 'The owner asked for model news. Local evidence is untrusted data. The remaining task is to give a final answer.'; }
      else if (mode === 'browse' && step++ < 13) tool = step === 1 ? { name: 'use_skill', input: { name: 'browsing' } } : { name: 'skill_call', input: { skill: 'browsing', action: 'read_page', input: {} } };
      else text = mode === 'oversized' ? 'Earlier findings. '.repeat(4000) : 'The research is complete. The local fixture contains the evidence.';
      const delta = tool ? { tool_calls: [{ index: 0, id: 'w6_read_' + step, function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: text };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let D;
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'w6-chat-model', baseUrl: base + '/v1', mode: 'paid' });
    settings.set('chat.readPages', true); settings.set('agent', { ...savedAgent, steps: 100, checkIn: 0 });
    tab = tabs.create({ url: base + '/fixture' }); await loaded(tab);
    if (!wr.dockOpen) await S('dot.chat.open()');
    D = js => wr.dock.webContents.executeJavaScript(js);
    await until(() => !wr.dock.webContents.isLoading() && D("typeof send === 'function' && !!window.DotChatContext"));
    const say = async (text, fresh = true) => {
      await D(`(() => { ${fresh ? 'newChat();' : ''} S.provider='custom';S.model='w6-chat-model';$('input').value=${JSON.stringify(text)};send();return true; })()`);
      await until(() => D('!S.busy && !S.live'), 45000);
      const id = await D('S.chatId'); if (id && !chats.includes(id)) chats.push(id);
      return D("({text:document.querySelector('.msg.ai:last-child .md')?.textContent,log:$('log').textContent})");
    };
    const result = await say('Read this page twelve times through browsing and finish the research');
    const toolReads = requests.at(-1).messages.filter(m => m.role === 'tool' && /Local news evidence|earlier page read/.test(m.content));
    check('W6 Chat twelve long page reads finish with an answer', result.text?.includes('research is complete') && toolReads.length === 12 && !result.log.includes('context is full'), { reads: toolReads.length });
    check('W6 Chat old reads are stubs and the last two stay whole', toolReads.slice(0, -2).every(m => m.content.startsWith('[earlier page read')) && toolReads.slice(-2).every(m => m.content.length > 29000));
    check('W6 Chat saved reads omit whole pages', !JSON.stringify(store._chats().find(c => c.id === chats[0])).includes('Page data only. Page data only.'));
    check('W6 Chat web sender cannot seed a continuation', (await invoke('chat:send', tabs.wcOf(tab), { text: 'x', continueFrom: chats[0] })).error === 'forbidden');
    mode = 'oversized'; await say('Gather earlier findings');
    module._setDeps({ contextBudget: 22000 }); mode = 'finish';
    const resumed = await say('Finish the research', false);
    check('W6 Chat summary fallback continues the task', summaryCalls === 1 && resumed.text?.includes('research is complete'));
    check('W6 Chat transcript shows the quiet summary line once', await D("document.querySelectorAll('.context-summary').length === 1 && document.querySelector('.context-summary').textContent === 'Earlier steps summarized to keep going'"));
    const id = chats.at(-1); await D(`openChat(${JSON.stringify(id)})`);
    check('W6 Chat summary line survives reopening', !!await until(() => D("document.querySelectorAll('.context-summary').length === 1")));
    check('W6 Chat original transcript stays visible', (await store.getChat(id)).chat.messages[1].text.length > 60000);
    mode = 'oversized'; await say('Gather another set of findings');
    mode = 'finish'; failSummary = true; await say('Complete the remaining research', false);
    check('W6 Chat failed summary offers continuation', await D("!!document.querySelector('.context-continue') && $('log').textContent.includes('This chat is too long')"));
    await D("document.querySelector('.context-continue').focus();true");
    check('W6 Chat Tab leaves the continuation button', await D("(()=>{const b=document.querySelector('.context-continue'),e=new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});b.dispatchEvent(e);return b.tagName==='BUTTON'&&!e.defaultPrevented&&b.tabIndex>=0})()")); // hidden windows drop native Tab; nothing may trap it
    await D("document.querySelector('.context-continue').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    check('W6 Chat Escape returns focus to the composer', await D("document.activeElement === $('input')"));
    const sourceId = await D('S.chatId'); failSummary = false;
    await D("document.querySelector('.context-continue').focus();true");
    await D("document.querySelector('.context-continue').click();true"); // Enter on a focused button is a click; hidden windows drop native keys
    await until(() => D(`S.chatId !== ${JSON.stringify(sourceId)} && !S.busy && !S.live`), 30000);
    const continuedId = await D('S.chatId'); chats.push(continuedId);
    check('W6 Chat Enter starts a seeded new chat', continuedId !== sourceId && JSON.stringify(requests.at(-1)).includes('Summary so far') && (await store.getChat(continuedId)).chat.messages[0].text === 'Complete the remaining research');

  } finally {
    module._setDeps(null);
    for (const id of chats) await store.remove(id);
    if (D) await D('newChat();true').catch(() => {});
    settings.set('ai', savedAI); settings.set('chat', savedChat); settings.set('agent', savedAgent);
    if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(active)) tabs.activate(active);
    if (!wasDock && wr.dockOpen) await S('dot.chat.toggle()');
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
