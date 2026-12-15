// Hidden address-bar routing against a loopback site and a scripted provider.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), styles = require('../site-styles').of(P0);
  const W = mainExports.windowOf(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen };
  const originals = new Map(chat._chats().map(c => [c.id, structuredClone(c)])), opened = [], queue = [];
  let requests = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/story' || req.url === '/login' || req.url === '/checkout') {
      res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Story</title><main><h1>Story</h1><p>Local fixture.</p></main>');
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      if (require('./restyle-review-script').respond(JSON.parse(raw), res)) return;
      requests++;
      const next = queue.shift(), delta = next ? { tool_calls: [{ index: 0, id: 'restyle_' + requests, function: { name: next.name, arguments: JSON.stringify(next.input) } }] } : { content: 'Done.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, host = new URL(base).host;
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-restyle-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w7-restyle-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    const web = tabs.create({ url: base + '/story' }); opened.push(web); await loaded(web);
    await S('epoch.chat.open()'); const C = js => W.dock.webContents.executeJavaScript(js);
    await until(() => !W.dock.webContents.isLoading() && C("typeof send==='function'"));
    await S('epoch.chat.toggle()'); await until(() => !W.dockOpen);
    check('W7 Restyle catalogue includes the owner command', await S("BROWSER.at(-1).c==='/restyle' && BROWSER.at(-1).d==='Restyle this page'"));
    for (const [text, size] of [['/restyle', 22], ['/restyle bigger text without the video poster', 24]]) {
      queue.push({ name: 'use_skill', input: { name: 'site-styles' } }, { name: 'skill_call', input: { skill: 'site-styles', action: 'context', input: {} } }, { name: 'skill_call', input: { skill: 'site-styles', action: 'apply', input: { css: 'body{font-size:' + size + 'px}', hide: [] } } });
      const result = await S(`run(${JSON.stringify(text)})`);
      check('W7 Restyle bar sends ' + text, result.ok && W.dockOpen && tabs.activeId() === web && await C(`S.messages.filter(m=>m.role==='user').at(-1).text===${JSON.stringify(text)} && !S.messages.at(-1).consentCards?.length`));
      check('W7 Restyle bar applies ' + size + 'px on the front page', styles.state(host).draft && await tabs.wcOf(web).executeJavaScript('getComputedStyle(document.body).fontSize') === size + 'px');
      await S("document.getElementById('siteStyleUndo').click();true"); await until(() => !styles.state(host).draft);
    }
    check('W7 Restyle web pages cannot send bar commands', (await invoke('chat:bar', tabs.wcOf(web), { text: '/restyle' })).error === 'forbidden');
    for (const suffix of ['/login', '/checkout']) {
      await tabs.wcOf(web).loadURL(base + suffix); await loaded(web); const before = requests;
      const r = await S("run('/restyle bigger text')");
      {const echo=await S('echoEl.textContent');check('W7 Restyle bar refuses ' + suffix, !r.ok && /unavailable/.test(r.message) && requests === before && echo.includes('Site styles unavailable'), {r, requests, before, echo});}
    }
    const internal = tabs.openSettings(); opened.push(internal); await loaded(internal); const before = requests;
    const r = await S("run('/restyle')");
    check('W7 Restyle bar refuses internal pages', !r.ok && /Open a web page/.test(r.message) && requests === before);
  } finally {
    await styles.resolve(host, 'remove');
    for (const c of [...chat._chats()]) {
      chat.stop(c.id);
      if (!originals.has(c.id)) await chat.remove(c.id);
      else Object.assign(c, originals.get(c.id));
    }
    settings.set('ai', saved.ai); settings.set('chat', saved.chat); chatModule._setDeps(null);
    for (const id of opened) if (tabs.has(id)) tabs.close(id); if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (W.dockOpen !== saved.dock) await S('epoch.chat.toggle()'); await S('unecho();true');
    await new Promise(r => server.close(r));
  }
};
