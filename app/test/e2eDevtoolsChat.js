// Hidden end-to-end developer tools, using only a loopback site and scripted provider.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0);
  const W = mainExports.windowOf(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen };
  const requests = [], queue = [], chatIds = [], opened = [];
  let web, wc, attached = false, replies = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture-json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ token: 'fixture-body-secret', fruit: 'pear' }));
    }
    if (req.url === '/site') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(`<!doctype html><title>Fruit</title><h1>Pear</h1><input type="password"><script>console.error('fixture console error')</script>`);
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', async () => {
      const latest = JSON.parse(raw).messages.at(-1);
      if (latest.role === 'tool' && queue[0]?.name === 'devtools_network') {
        if (queue[0].input.filter) await tabs.wcOf(web).executeJavaScript("fetch('/fixture-json',{headers:{Authorization:'fixture-header-secret'}}).then(r=>r.text()).then(()=>true)");
        else queue[0].input.id = (() => { try { return JSON.parse(latest.content.split('\n').slice(1).join('\n'))[0]?.id; } catch { return 'missing'; } })();
      }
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
    const agent = require('../agent');
    try {
      for (const allow of [true, false]) {
        let reply = '';
        agent.setProvider({ name: 'fake', available: () => true, async complete({ messages }) {
          const last = messages.at(-1);
          if (!Array.isArray(last.content) || !last.content.some(b => b.type === 'tool_result'))
            return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'devread', name: 'devtools_console', input: { level: 'error' } },
              { type: 'tool_use', id: 'deveval', name: 'devtools_eval', input: { expression: '6 * 7' } }] };
          reply = JSON.stringify(last.content);
          return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] };
        } });
        const run = S("run('/do read the console on this page')");
        await until(() => S("!document.querySelector('#confirm').hidden"), 10000);
        check('/do shows developer tools card', await S("document.querySelector('#confirmWhat').textContent") === 'Let Epoch use developer tools on ' + host + '?');
        if (allow) await until(() => S('performance.now() - pendingAt >= 400'));
        await S(`document.querySelector('#${allow ? 'allow' : 'deny'}').click()`);
        await run;
        check('/do honours ' + (allow ? 'Yes' : 'No'), reply.includes(allow ? 'fixture console error' : 'The owner declined developer tools'));
        if (allow) check('/do runs code after the same Yes', reply.includes('\\"value\\":42'));
        await S('closePanel()');
      }
    } finally { agent.setProvider(null); }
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

    queue.push({ name: 'devtools_console', input: { level: 'error' } },
      { name: 'devtools_network', input: { filter: 'fixture-json' } }, { name: 'devtools_network', input: {} },
      { name: 'devtools_inspect', input: { selector: 'h1' } },
      { name: 'devtools_eval', input: { expression: "document.title + ':' + (1 + 1)" } },
      { name: 'devtools_eval', input: { expression: "throw new Error('fixture eval error')" } },
      { name: 'devtools_cdp', input: { method: 'Runtime.evaluate', params: { expression: '2 + 3', returnByValue: true } } },
      { name: 'devtools_cdp', input: { method: 'Network.getAllCookies' } },
      { name: 'devtools_cdp', input: { method: 'Emulation.setDeviceMetricsOverride', params: { width: 400, height: 300, deviceScaleFactor: 1, mobile: false } } },
      { name: 'devtools_eval', input: { expression: 'innerWidth' } });
    await begin('Inspect this page');
    check('Developer tools ask for the fixture host', await C("document.querySelector('.chat-consent-question').textContent") === 'Let Epoch use developer tools on ' + host + '?');
    await click('.consent-yes');
    await until(() => C('!S.busy&&!S.live'), 30000);
    const outputs = () => requests.at(-1).filter(m => m.role === 'tool').map(m => m.content);
    const [consoleResult, list, detail, inspected, ran, threw, sent, refused, , width] = outputs();
    check('Console replays the page error', consoleResult?.includes('fixture console error'));
    check('Network lists the fixture request', list?.includes('fixture-json'));
    check('Network masks headers and JSON secrets', /authorization/i.test(detail) && detail.includes('token') && detail.includes('[redacted]') && detail.includes('pear') && !/fixture-(header|body)-secret/.test(detail));
    check('Inspect returns the element', inspected?.includes('<h1>Pear</h1>'));
    check('Run code returns its JSON result', ran?.includes('"value":"Fruit:2"'));
    check('Run code returns a thrown error with where it stopped', threw?.includes('"exception":"Error: fixture eval error') && /at <anonymous>:1:\d+/.test(threw));
    check('Protocol commands return their result', sent?.includes('"value":5'));
    check('Protocol commands that reach beyond the page are refused', refused?.includes('Network.getAllCookies is refused'));
    check('Protocol overrides apply during the turn', /"value":400\b/.test(width || ''));
    check('Protocol overrides are undone when the turn ends', await page('innerWidth') !== 400);
    queue.push({ name: 'devtools_console', input: {} });
    await begin('Read the console'); await click('.consent-no');
    await until(() => C('!S.busy&&!S.live'), 30000);
    check('Developer tools honour No', outputs()[0]?.includes('The owner declined developer tools'));
    await page("const root=document.body.appendChild(document.createElement('div')).attachShadow({mode:'closed'});root.innerHTML='<input type=password>';root.firstChild.value='fixture';true");
    queue.push({ name: 'devtools_console', input: {} });
    await C("newChat();S.provider='custom';S.model='w7-yescards-model';$('input').value='Read this console';send();true");
    await until(() => C("!S.busy&&!S.live && S.messages.at(-1)?.text==='Done.'"), 30000);
    chatIds.push(await C('S.chatId'));
    check('Filled password refuses developer tools', outputs()[0]?.includes('password or card filled in'));
  } finally {
    if (attached && wc && !wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach();
    for (const id of chatIds) { chat.stop(id); await chat.remove(id); }
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat);
    for (const id of opened) if (tabs.has(id)) tabs.close(id);
    if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
