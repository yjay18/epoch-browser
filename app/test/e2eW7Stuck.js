// Hidden end-to-end: a restyle turn kept mid-turn always ends, and Stop always settles a turn. Loopback site and scripted model only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), siteStyles = require('../site-styles');
  const W = mainExports.windowOf(P0), styles = siteStyles.of(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen, ownerTurn: siteStyles.ownerTurn };
  const queue = [], chatIds = [], opened = [], requests = [];
  let web, wc, replies = 0;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/site')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Stuck fixture</title><main><h1>Plain page</h1><p>Some text.</p></main>'); }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', async () => {
      const request = JSON.parse(raw); requests.push(request); if (require('./restyle-review-script').respond(request, res)) return;
      const next = queue.shift() || { text: 'Done.' };
      if (next.hold) await next.hold;
      const chunks = [];
      if (next.text) chunks.push({ choices: [{ delta: { content: next.text } }] });
      if (next.name) chunks.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'stuck_' + ++replies, function: { name: next.name, arguments: JSON.stringify(next.input) } }] } }] });
      chunks.push({ choices: [{ delta: {}, finish_reason: next.name ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } });
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, host = new URL(base).host;
  const apply = css => ({ name: 'skill_call', input: { skill: 'site-styles', action: 'apply', input: { css, hide: [] } } });
  const load = { name: 'use_skill', input: { name: 'site-styles' } };
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-stuck-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w7-stuck-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    web = tabs.create({ url: base + '/site' }); opened.push(web); await loaded(web); tabs.activate(web);
    if (!W.dockOpen) await S('epoch.chat.open()'); wc = W.dock.webContents;
    const C = js => wc.executeJavaScript(js), page = js => tabs.wcOf(web).executeJavaScript(js);
    await until(() => !wc.isLoading() && C("typeof send === 'function' && typeof stop === 'function'"));
    const begin = async (text, lab = false) => {
      await C(`(async()=>{if(!await newChat())throw Error("New chat refused");S.provider='custom';S.model='w7-stuck-model';$('lab').checked=${lab};$('input').value=${JSON.stringify(text)};send();return true;})()`);
      const id = await until(() => C('S.live && S.chatId'), 15000); chatIds.push(id); return id;
    };
    const tasksOf = () => require('../takeover').list(P0).filter(t => t.owner === 'Epoch chat');
    const color = () => page('getComputedStyle(document.body).backgroundColor');

    // Keep while the turn still runs: later model applies cannot exceed the reviewed loop or overwrite Keep.
    for (const lab of [false, true]) {
      const name = 'W7 stuck' + (lab ? ' (Lab on)' : '') + ': ';
      let release; const kept = new Promise(r => { release = r; });
      queue.push(load, apply('body{background:rgb(20,40,60);color:#fafafa}'), { hold: kept, ...apply('body{opacity:0.1}') },
        { text: 'The stylesheet validator rejected `opacity`, so let me use an allowed alternative.', ...apply('body{background:rgb(30,50,70)}h1{text-shadow:0 1px 2px rgb(0,0,0)}') },
        { text: 'Restyled.' });
      const id = await begin('Restyle this site', lab);
      check(name + 'the first draft applies while the turn runs', !!await until(async () => styles.state(host).draft && await color() === 'rgb(20, 40, 60)', 15000));
      check(name + 'the Restyled bar shows Keep', !!await until(() => S("!document.getElementById('siteStyleDraft').hidden"), 8000));
      await S("document.getElementById('siteStyleKeep').click();true");
      check(name + 'Keep saves while the turn is still answering', !!await until(() => styles.state(host).saved && !styles.state(host).draft) && await C('S.busy'));
      // Another tab on the same site stops answering (a busy script, a dialog, a load that never ends): its renderer never replies.
      // Before the fix the retry's draft waited on that tab forever and Stop could not end the turn.
      const busy = tabs.create({ url: base + '/site?busy', activate: false }); opened.push(busy); await loaded(busy);
      tabs.wcOf(busy).executeJavaScript('for (;;) {}').catch(() => {}); await new Promise(r => setTimeout(r, 300)); tabs.activate(web);
      release();
      const ended = await until(() => C('!S.busy && !S.live'), 20000);
      const reply = chat._chats().find(c => c.id === id)?.messages.at(-1);
      check(name + 'the turn ends on its own after the refusal and the retry', !!ended && !reply?.streaming && !chat.busy() && !tasksOf().length,
        { ended, streaming: reply?.streaming, busy: chat.busy(), tasks: tasksOf().length, text: reply?.text, error: reply?.error });
      check(name + 'later applies cannot overwrite the kept review', requests.some(r => r.messages.some(m => m.role === 'tool' && /already been reviewed/.test(m.content))) && await color() === 'rgb(20, 40, 60)' && styles.state(host).saved && !styles.state(host).draft);
      tabs.wcOf(busy).forcefullyCrashRenderer(); tabs.close(busy);
      await styles.resolve(host, 'remove');
    }

    // Stop while a tool call never settles: main settles within about 2 s and ignores the late result.
    let late; const stuck = new Promise(r => { late = r; });
    siteStyles.ownerTurn = (...a) => { const real = saved.ownerTurn(...a); return (op, input) => op === 'apply' ? stuck : real(op, input); };
    queue.push(load, { text: 'Working on the colours.', ...apply('body{background:rgb(1,2,3)}') }, { text: 'Should never be asked.' });
    const id = await begin('Restyle this site');
    await until(() => requests.length && C("S.messages.at(-1).text.includes('Working on the colours.')"), 15000);
    await new Promise(r => setTimeout(r, 300));
    const asked = requests.length, t0 = Date.now();
    await C("document.getElementById('stop').click();true");
    const settled = await until(() => C('!S.busy && !S.live'), 4000), ms = Date.now() - t0;
    let reply = chat._chats().find(c => c.id === id)?.messages.at(-1);
    check('W7 stuck: Stop settles a turn stuck in a tool call within 2 s', !!settled && ms < 2500 && reply?.stopped === true && !reply.streaming && !chat.busy() && !tasksOf().length, { ms, stopped: reply?.stopped, busy: chat.busy(), tasks: tasksOf().length });
    check('W7 stuck: the stopped reply keeps its partial text', /Working on the colours\./.test(reply?.text || '') && await C("!document.getElementById('stop').checkVisibility() && S.messages.at(-1).stopped===true"));
    const before = JSON.stringify(reply);
    late({ ok: true, late: true }); await new Promise(r => setTimeout(r, 800));
    reply = chat._chats().find(c => c.id === id)?.messages.at(-1);
    check('W7 stuck: a late result after Stop is ignored', JSON.stringify(reply) === before && requests.length === asked);
    siteStyles.ownerTurn = saved.ownerTurn; queue.length = 0;

    // The page says answering but main has no turn: Stop clears it and re-syncs from main; so does coming back to the page.
    await C("setBusy(true);S.messages.at(-1).streaming=true;S.live={chatId:S.chatId,messageId:S.messages.at(-1).id};renderLog();true");
    await C("document.getElementById('stop').click();true");
    check('W7 stuck: Stop with no running turn in main clears the page', !!await until(() => C("!S.busy && !S.live && !S.messages.some(m=>m.streaming) && !document.querySelector('#log').textContent.includes('answering')"), 3000));
    await C("setBusy(true);S.messages.at(-1).streaming=true;S.live={chatId:S.chatId,messageId:S.messages.at(-1).id};renderLog();resync();true");
    check('W7 stuck: becoming visible re-syncs a missed final event', !!await until(() => C('!S.busy && !S.live && !S.messages.some(m=>m.streaming)'), 3000));
  } finally {
    siteStyles.ownerTurn = saved.ownerTurn;
    for (const id of chatIds) { chat.stop(id); await chat.remove(id); }
    await styles.resolve(host, 'remove').catch(() => {});
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat);
    for (const id of opened) if (tabs.has(id)) { if (id !== web) tabs.wcOf(id)?.forcefullyCrashRenderer(); tabs.close(id); } if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()'); server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
