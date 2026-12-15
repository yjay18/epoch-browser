// Hidden live DOM, loopback chat model and an in-memory translation provider only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), styles = require('../site-styles').of(P0), reading = require('../reading');
  const W = mainExports.windowOf(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen, requestText: chat.requestText };
  const originals = new Map(chat._chats().map(c => [c.id, structuredClone(c)])), opened = [], queue = [], requests = [];
  let translationCalls = 0, reviewCalls = 0, sawProgress = false, caughtContrast = false;
  const finalCSS = '*{font-family:Georgia}body{background:#171717;color:#fafafa;padding:24px}h1{font-size:42px}button{color:#111;background:#eee}';
  const fixture = '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Le journal</title><style>body{background:white;color:black;font:16px Arial}h1{font-size:30px}main{padding:20px}</style><main class="story"><h1 id="title">Bonjour le monde</h1><p id="intro">Une histoire dans la ville.</p><button id="more">Lire la suite</button></main><div style="height:1600px"></div><script>window.heading=document.getElementById("title");window.marker=17;</script></html>';
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/story')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(fixture); }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', async () => {
      const body = JSON.parse(raw); requests.push(body);
      if (require('./restyle-review-script').isReview(body)) {
        reviewCalls++;
        const evidence = require('./restyle-review-script').evidenceOf(body);
        if (evidence.pass === 2) {
          caughtContrast ||= evidence.audit.findings.some(f => /contrast|invisible/.test(f.issue));
          sawProgress ||= !!await until(() => W.dock.webContents.executeJavaScript("document.querySelector('.restyle-progress')?.textContent==='Restyling · pass 2 of 3'"));
        }
        return require('./restyle-review-script').send(res, { critique: evidence.pass === 1 ? 'Try a lighter palette.' : 'Low contrast detected; restore readable text and coherent spacing.', done: false, css: evidence.pass === 1 ? '*{color:#fff;background:#fff}h1{font-size:39px}' : finalCSS });
      }
      const next = queue.shift(), delta = next ? { tool_calls: [{ index: 0, id: 'restyle2_' + requests.length, function: { name: next.name, arguments: JSON.stringify(next.input) } }] } : { content: 'Restyled.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, host = new URL(base).host;
  const tool = (action, input = {}) => ({ name: 'skill_call', input: { skill: 'site-styles', action, input } });
  const flow = () => queue.push({ name: 'use_skill', input: { name: 'site-styles' } }, tool('context'), tool('apply', { css: 'body{background:#111;color:#eee;position:fixed}h1{font-size:38px}', hide: [] }));
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-restyle2-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'gpt-4o-restyle-fixture', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    const web = tabs.create({ url: base + '/story' }); opened.push(web); await loaded(web);
    const page = js => tabs.wcOf(web).executeJavaScript(js);
    await S('epoch.chat.open()'); const C = js => W.dock.webContents.executeJavaScript(js);
    await until(() => !W.dock.webContents.isLoading() && C("typeof send==='function'"));
    flow(); const r = await S("run('/restyle make this whole page cleaner')");
    check('W8 Restyle chat drafts have no card', r.ok && await C('!S.messages.at(-1).consentCards?.length'));
    check('W11 Restyle final pass replaces earlier CSS', styles.get(host).css.includes('42px') && !styles.get(host).css.includes('38px') && await page("getComputedStyle(document.querySelector('h1')).fontSize") === '42px');
    check('W8 Restyle model receives a dropped declaration list', requests.some(r => r.messages.some(m => m.role === 'tool' && /"dropped"/.test(m.content) && /position/.test(m.content))));
    check('W11 Restyle runs all three passes with one compact progress row', reviewCalls === 2 && sawProgress && await C("document.querySelectorAll('.restyle-progress').length===0 && document.querySelectorAll('.restyle-actions').length===1"));
    check('W11 Restyle audit catches unreadable CSS and the next pass corrects it', caughtContrast && await page("getComputedStyle(document.body).color==='rgb(250, 250, 250)'"));
    check('W11 Restyle vision review receives original and current images', requests.filter(require('./restyle-review-script').isReview).every(r => r.messages.at(-1).content.filter(b => b.type === 'image_url').length === 4));
    const reviewIds = await C('({chatId:S.chatId,messageId:S.messages.at(-1).id})');
    check('W11 Restyle webpage cannot invoke review controls', (await invoke('chat:restyle', tabs.wcOf(web), { ...reviewIds, op: 'before' })).error === 'forbidden');
    await C("document.querySelector('.restyle-actions button:nth-child(1)').click();true");
    check('W11 Restyle Before restores the original look', !!await until(() => page("getComputedStyle(document.querySelector('h1')).fontSize==='30px'")));
    await C("document.querySelector('.restyle-actions button:nth-child(2)').click();true");
    check('W11 Restyle After restores the final pass', !!await until(() => page("getComputedStyle(document.querySelector('h1')).fontSize==='42px'")));
    await C("document.querySelector('.restyle-actions button:nth-child(3)').click();true");
    check('W11 Restyle chat Undo restores the original in one step', !!await until(() => !styles.state(host).draft) && await page("getComputedStyle(document.querySelector('h1')).fontSize==='30px'"));
    check('W11 Restyle stale review controls refuse after Undo', !(await chat.restyle({ ...reviewIds, op: 'after' })).ok);
    flow(); await S("run('/restyle')");
    await S("document.getElementById('siteStyleCompare').click();true");
    await until(() => tabs.list().tabs.find(t => t.id === web)?.split?.side === 'right');
    const original = tabs.list().tabs.find(t => t.id === web).split.with; opened.push(original); await loaded(original);
    const originalPage = js => tabs.wcOf(original).executeJavaScript(js);
    check('W8 Compare original is left with no draft CSS', tabs.list().tabs.find(t => t.id === original).split.side === 'left' && await originalPage("getComputedStyle(document.querySelector('h1')).fontSize") === '30px' && await page("getComputedStyle(document.querySelector('h1')).fontSize") === '42px');
    tabs.wcOf(original).reload(); await loaded(original);
    check('W8 Compare bypass survives reload', await originalPage("getComputedStyle(document.querySelector('h1')).fontSize") === '30px');
    tabs.activate(original);
    const ready = !!await until(() => S(`activeId === ${original} && !document.getElementById('siteStyleDraft').hidden && document.getElementById('siteStyleCompare').getAttribute('aria-pressed') === 'true'`));
    check('W8 the original side shows the active Compare controls', ready, { active: tabs.activeId(), original });
    await S("document.getElementById('siteStyleUndo').click();true");
    const undone = !!await until(() => !tabs.has(original) && !tabs.list().tabs.find(t => t.id === web)?.split && !styles.state(host).draft);
    check('W8 Undo from original closes Compare and split', undone && tabs.activeId() === web,
      { original: tabs.has(original), split: !!tabs.list().tabs.find(t => t.id === web)?.split, draft: styles.state(host).draft, active: tabs.activeId(), web });
    flow(); await S("run('/restyle')");
    const shell = W.shellView.webContents, key = code => { for (const type of code === 'Return' ? ['keyDown', 'char', 'keyUp'] : ['keyDown', 'keyUp']) shell.sendInputEvent({ type, keyCode: code }); };
    await until(() => S("!document.getElementById('siteStyleDraft').hidden")); // the new draft's bar is up before keys go to it
    await S("document.getElementById('siteStyleKeep').focus();true"); key('Tab');
    check('W8 Restyle Tab reaches Undo', !!await until(() => S("document.activeElement.id==='siteStyleUndo'")));
    key('Right'); check('W8 Restyle arrows reach Compare', !!await until(() => S("document.activeElement.id==='siteStyleCompare'")));
    key('Return'); await until(() => tabs.list().tabs.find(t => t.id === web)?.split?.side === 'right');
    const keyboardOriginal = tabs.list().tabs.find(t => t.id === web).split.with; opened.push(keyboardOriginal); await loaded(keyboardOriginal);
    // Escape during a tab transition skips the transition. Start testing Compare
    // once the bar has received the split and is accepting keyboard input again.
    const armed = !!await until(() => S(`!transitionActive && !document.getElementById('siteStyleDraft').hidden && document.getElementById('siteStyleCompare').getAttribute('aria-pressed') === 'true'`));
    check('W8 the active Compare button can receive Escape', armed && await S("document.getElementById('siteStyleCompare').focus();document.activeElement.id === 'siteStyleCompare'"));
    key('Escape');
    const unsplit = !!await until(() => !tabs.has(keyboardOriginal) && !tabs.list().tabs.find(t => t.id === web)?.split);
    check('W8 Restyle Escape closes Compare and retains the draft', unsplit && styles.state(host).draft,
      { unsplit, draft: styles.state(host).draft, active: tabs.activeId() });
    await S("document.getElementById('siteStyleUndo').click();true"); await until(() => !styles.state(host).draft);
    check('W8 Restyle web sender cannot resolve or compare', (await invoke('site-styles:resolve', tabs.wcOf(web), { tabId: web, url: base + '/story', op: 'compare', draftId: 'forged' })).error === 'forbidden');
    // Exercise the real reading pump and world 1009, with no provider transport or credentials.
    chat.requestText = async ({ text }) => {
      translationCalls++;
      return JSON.stringify(JSON.parse(text).untrusted_page_data.map(r => ({ id: r.id, text: ({ 'Bonjour le monde': 'Hello world', 'Une histoire dans la ville.': 'A story in the city.', 'Lire la suite': 'Read more' })[r.text.trim()] || 'Translated text' })));
    };
    check('W8 Translation starts on the fixture', (await reading.translate(P0, { tabId: web, url: base + '/story', language: 'en', start: true }, tabs)).ok);
    await until(() => page("document.getElementById('title').textContent==='Hello world'"));
    const calls = translationCalls;
    flow(); await S("run('/restyle make it cleaner')");
    check('W8 Restyle keeps translated nodes and applies CSS', await page("window.marker===17 && window.heading===document.getElementById('title') && window.heading.textContent==='Hello world' && getComputedStyle(window.heading).fontSize==='42px' && !document.querySelector('[data-epoch-dissolve]')"));
    check('W8 Translated context describes the current structure', requests.some(r => r.messages.some(m => m.role === 'tool' && /Hello world/.test(m.content) && /structure/.test(m.content) && /story/.test(m.content))));
    // Translation mutates the same DOM after insertion; the author-origin sheet must survive it.
    await page("const p=document.createElement('p');p.id='later';p.textContent='Encore une histoire';document.querySelector('main').append(p);true");
    await until(() => page("document.getElementById('later').textContent==='Translated text'"));
    check('W8 Translation rewrites preserve the inserted CSS', await page("getComputedStyle(window.heading).fontSize==='42px' && window.heading.textContent==='Hello world'"));
    check('W8 Restyle does not retranslate existing text', translationCalls === calls + 1);
    await page("history.pushState({},'', '/story#translated');true");
    await until(() => styles.state(host).draft && page("getComputedStyle(window.heading).fontSize==='42px'"));
    // Wait for trusted chrome to bind the new URL, then verify exactly one Undo click.
    await until(() => S("document.getElementById('siteStyleDraft').dataset.url===" + JSON.stringify(base + '/story#translated')));
    await S("document.getElementById('siteStyleUndo').click();true");
    check('W8 Undo keeps translation through in-page navigation', !!await until(async () => !styles.state(host).draft && await page("window.heading.textContent==='Hello world' && document.getElementById('later').textContent==='Translated text' && getComputedStyle(window.heading).fontSize==='30px'")));
    await reading.translate(P0, { tabId: web, original: true }, tabs);
  } finally {
    chat.requestText = saved.requestText;
    for (const c of [...chat._chats()]) { chat.stop(c.id); if (!originals.has(c.id)) await chat.remove(c.id); else Object.assign(c, originals.get(c.id)); }
    await styles.resolve(host, 'remove');
    settings.set('ai', saved.ai); settings.set('chat', saved.chat); chatModule._setDeps(null);
    for (const id of opened) if (tabs.has(id)) tabs.close(id); if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (W.dockOpen !== saved.dock) await S('epoch.chat.toggle()'); await S('unecho();true');
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
