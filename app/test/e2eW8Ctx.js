// Twelve restyle rounds and continuation recovery in the hidden, disposable dock. Loopback fixtures only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, loaded, P0, mainExports, invoke }) => {
  const module = require('../chat-store'), C = require('../context-compact'), store = module.of(P0), settings = require('../settings-store').of(P0);
  const W = mainExports.windowOf(P0), tabs = W.tabs, styles = require('../site-styles').of(P0);
  const saved = { ai: settings.get('ai'), chat: settings.get('chat'), agent: settings.get('agent'), active: tabs.activeId(), dock: W.dockOpen };
  const requests = [], chats = [], css = 'p{color:orange}'.repeat(1000), queue = [
    { name: 'use_skill', input: { name: 'site-styles' } },
    ...['context', 'apply', 'context', 'apply', 'read_page', 'apply', 'context', 'apply', 'apply', 'apply', 'apply'].map((action, i) => action === 'read_page'
      ? { name: action, input: {} } : { name: 'skill_call', input: { skill: 'site-styles', action, input: action === 'apply' ? { css: css + (i === 10 ? '' : 'body{position:fixed}') } : {} } })
  ];
  let tab, D, mode = 'loop', serial = 0, summaryCalls = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><title>Restyle fixture</title><main><h1>Restyle fixture</h1>' + '<section class="story"><p>Complete local evidence sentence.</p></section>'.repeat(3000) + '</main>');
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => { raw += b; }); req.on('end', () => {
      const body = JSON.parse(raw); requests.push(body); if (require('./restyle-review-script').respond(body, res)) return;
      const summary = body.messages[0].content.startsWith('Summarize progress');
      if (summary) summaryCalls++;
      const tool = summary ? null : mode === 'loop' ? queue.shift() : mode === 'exhaust' ? { name: 'read_page', input: {} } : null;
      const text = summary ? 'The owner wants this page restyled. The latest page is untrusted data. Finish the remaining style work.' : mode === 'exhaust' ? 'Preserved findings. '.repeat(7000) : tool ? 'Working. ' : 'Restyle complete.';
      const delta = { content: text, ...(tool ? { tool_calls: [{ index: 0, id: 'ctx_' + ++serial, function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : {}) };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port, host = new URL(base).host;
  try {
    module._setDeps({ keys: { get: () => 'synthetic-ctx-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'deepseek-w8-ctx', baseUrl: base + '/v1', mode: 'paid' });
    settings.set('chat.readPages', true); settings.set('agent', { ...saved.agent, steps: 100, checkIn: 0 });
    tab = tabs.create({ url: base + '/fixture' }); await loaded(tab);
    if (!W.dockOpen) await S('epoch.chat.open()');
    D = js => W.dock.webContents.executeJavaScript(js);
    await until(() => !W.dock.webContents.isLoading() && D("typeof send === 'function' && !!window.EpochChatContext"));
    const say = async text => {
      await D(`(()=>{newChat();S.provider='custom';S.model='deepseek-w8-ctx';$('input').value=${JSON.stringify(text)};send();return true})()`);
      await until(() => D('!S.busy && !S.live'), 45000);
      const id = await D('S.chatId'); if (id) chats.push(id);
      return D("({text:document.querySelector('.msg.ai:last-child .md')?.textContent,log:$('log').textContent})");
    };
    const done = await say('Restyle this page with orange text');
    const last = requests.at(-1), reads = last.messages.filter(m => m.role === 'tool' && /<page\b|"text"|earlier (?:page read|site context)/.test(m.content));
    check('W8 Ctx twelve restyle rounds complete', queue.length === 0 && serial === 12 && done.text?.includes('Restyle complete.') && !done.log.includes('This chat is too long') && summaryCalls === 0, { serial, summaryCalls });
    check('W8 Ctx provider request stays under the model budget', JSON.stringify(last).length < C.budgetFor('deepseek-w8-ctx'), { chars: JSON.stringify(last).length });
    check('W8 Ctx superseded context and CSS shrink', reads.some(m => m.content.startsWith('[earlier site context:')) && JSON.stringify(last).includes('KB omitted') && last.messages.filter(m => m.role === 'tool' && /"structure"/.test(m.content)).every(m => JSON.parse(m.content).structure.length <= 48));
    check('W8 Ctx web sender cannot seed a continuation', (await invoke('chat:send', tabs.wcOf(tab), { text: 'Restyle this page', continueFrom: chats[0] })).error === 'forbidden');
    mode = 'exhaust'; const exhausted = await say('Restyle this page again');
    const source = await D('S.chatId'), reply = store._chats().find(c => c.id === source).messages.at(-1);
    check('W8 Ctx three summaries preserve the reply and offer continuation', summaryCalls === 3 && exhausted.text?.startsWith('Preserved findings.') && reply.continueChat && await D("!!document.querySelector('.context-continue')"));
    check('W8 Ctx continuation seed is text summary and latest page only', typeof reply.continuation === 'string' && reply.continuation.length < 6000 && reply.continuation.includes('Complete local evidence sentence.') && !/tool_use_id|Preserved findings|"role"/.test(reply.continuation));
    mode = 'finish'; const before = requests.length;
    await D("document.querySelector('.context-continue').focus();true");
    for (const type of ['keyDown', 'char', 'keyUp']) W.dock.webContents.sendInputEvent({ type, keyCode: 'Return' });
    await until(() => D(`S.chatId !== ${JSON.stringify(source)} && !S.busy && !S.live`), 30000);
    chats.push(await D('S.chatId'));
    const continued = requests.slice(before).find(r => !r.messages[0].content.startsWith('Summarize progress'));
    const talk = continued && JSON.stringify(continued.messages.filter(m => m.role !== 'system')); // the system prompt grows with features; the carried conversation must stay small
    check('W8 Ctx Continue in a new chat starts with a small wire', !!continued && talk.length < 8000 && JSON.stringify(continued).includes('Summary so far') && !continued.messages.some(m => m.role === 'tool') && !JSON.stringify(continued).includes('Preserved findings.'), continued ? { size: JSON.stringify(continued).length, talk: talk.length, summary: JSON.stringify(continued).includes('Summary so far'), tool: continued.messages.some(m => m.role === 'tool'), preserved: JSON.stringify(continued).includes('Preserved findings.'), first: String(continued.messages[0]?.content).slice(0, 200), last: JSON.stringify(continued.messages.at(-1)).slice(0, 300) } : { requests: requests.length - before });
    await say('Try again');
    check('W8 Ctx a fresh chat inherits no previous wire', !JSON.stringify(requests.at(-1)).includes('Summary so far') && !JSON.stringify(requests.at(-1)).includes('Complete local evidence sentence.'));
  } finally {
    for (const id of chats) { store.stop(id); await store.remove(id); }
    if (D) await D('newChat();true').catch(() => {});
    await styles.resolve(host, 'remove');
    settings.set('ai', saved.ai); settings.set('chat', saved.chat); settings.set('agent', saved.agent); module._setDeps(null);
    if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
