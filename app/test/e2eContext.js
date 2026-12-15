// Chat page context beside a real fixture, with a local streaming fake model; run by e2e.js, never a live provider.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, loaded, P0, mainExports }) => {
  const settings = require('../settings-store').of(P0), store = require('../chat-store').of(P0);
  const wr = mainExports.windowOf(P0), tabs = wr.tabs, dockOpen = wr.dockOpen;
  const savedAI = settings.get('ai'), savedChat = settings.get('chat'), savedSidebar = settings.get('sidebar'), active = tabs.activeId();
  const requests = [], replies = [], opened = [], chats = [];
  let secondWindow;
  const embed = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Embed</title><p>frame-only-secret</p>'); });
  await new Promise(r => embed.listen(0, '127.0.0.1', r));
  const embedURL = `http://127.0.0.1:${embed.address().port}/`;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/dom')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      const extra = req.url === '/dom-cross' ? `<iframe src="${embedURL}"></iframe><iframe style="width:0;height:0" src="${embedURL}"></iframe>`
        : req.url === '/dom-same' ? '<iframe src="/dom-password"></iframe>'
        : req.url === '/dom-password' ? '<input type="password">'
        : req.url.startsWith('/dom-mask-') ? `<input style="-webkit-text-security:${req.url.slice(10)}">`
        : req.url === '/dom-card' ? '<input placeholder="Card number">'
        : req.url === '/dom-autocomplete' ? '<input autocomplete="cc-number">'
        : req.url === '/dom-hidden' ? '<input type="password" style="display:none">'
        : req.url === '/dom-shadow' ? '<div id="host"></div><script>document.getElementById("host").attachShadow({mode:"open"}).innerHTML=\'<input type="password">\';</script>' : '';
      return res.end('<!doctype html><title>DOM fixture</title><main>visible-parent-text</main>' + extra);
    }
    if (req.url.startsWith('/panel')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>WhatsApp fixture</title><main>panel-only-kiwi ' + 'z'.repeat(9000) + ' outside-panel-limit</main>'); }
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
    if (!wr.dockOpen) await S('epoch.chat.open()');
    const D = js => wr.dock.webContents.executeJavaScript(js, true);
    await until(() => !wr.dock.webContents.isLoading() && D(`typeof send === 'function' && typeof epochChat === 'object'`));
    const say = async (text, declineRead = false) => {
      await D(`(() => { newChat(); S.provider = 'custom'; S.model = 'context-chat'; const t = document.getElementById('input'); t.value = ${JSON.stringify(text)}; send(); return true; })()`);
      if (declineRead) {
        await until(() => D("!!document.querySelector('.chat-consent-actions')"));
        await D("document.querySelector('.consent-yes').focus();true");
        for (const type of ['keyDown', 'keyUp']) wr.dock.webContents.sendInputEvent({ type, keyCode: 'Escape' });
      }
      await until(() => D('!S.busy && !S.live'), 15000);
      const id = await D('S.chatId'); if (id) chats.push(id);
      return D(`({ text: document.querySelector('.msg.ai .md')?.textContent, reads: [...document.querySelectorAll('.tool-step[data-state=done]')].map(n => n.textContent) })`);
    };
    replies.push({ tool: true }, { text: 'The page code is violet-cup.' });
    let r = await say('What is the code on this page?');
    check('context: chat beside the fixture answers through read_page without @page', r.text === 'The page code is violet-cup.' && requests.length === 2, { r, calls: requests.length });
    check('context: first request has title and address, no page text', JSON.stringify(requests[0]).includes('Context fixture') && JSON.stringify(requests[0]).includes(base + '/fixture') && !JSON.stringify(requests[0]).includes('violet-cup'));
    check('context: tool result contains extracted page text', requests[1]?.messages.some(m => m.role === 'tool' && m.content.includes('violet-cup')));
    check('context: the answer shows the labelled page step', JSON.stringify(r.reads) === '["Read Context fixture · 127.0.0.1"]', r);
    await D(`openChat(${JSON.stringify(chats.at(-1))})`);
    check('context: the marker survives reopening the chat', !!await until(() => D(`document.querySelector('.tool-step[data-kind=read]')?.textContent === 'Read Context fixture · 127.0.0.1'`)));

    settings.set('sidebar', { enabled: true, width: 400, panels: [{ id: 'contextfixture', name: 'WhatsApp', url: base + '/panel' }] });
    const oldPrefs = wr.phasePrefs; wr.phasePrefs = { ...oldPrefs, offscreen: true };
    try { await S(`epoch.sidebar.open('contextfixture')`); } finally { wr.phasePrefs = oldPrefs; }
    const panelWC = wr.panels.get('contextfixture').webContents;
    await until(() => !panelWC.isLoading() && panelWC.getURL() === base + '/panel');
    await D(`newChat(); true`);
    check('panel context: New chat beside an open panel has no attachment', await D(`$('input').value === '' && $('attach').hidden`));
    await D(`document.getElementById('addAttachment').click(); document.getElementById('attachPanel').click(); true`);
    check('panel context: the composer menu attaches a removable service chip', !!await until(() => D(`document.getElementById('attach').textContent.includes('WhatsApp · side panel') && !!document.querySelector('[aria-label="Remove side panel"]')`)));
    await D(`document.querySelector('[aria-label="Remove side panel"]').click(); true`);
    check('panel context: Remove clears the mention', !await D(`document.getElementById('input').value.includes('@panel')`));
    await D(`$('input').value='@panel old draft'; previewContext(); newChat(); true`);
    check('panel context: New chat clears an old owner attachment', await D(`$('input').value === '' && $('attach').hidden`));
    settings.set('chat.readPages', false);
    replies.push({ text: 'The panel code is kiwi.' }); await say('@panel what is the code?');
    check('panel context: only the owner mention sends bounded untrusted panel text, even with automatic pages off', JSON.stringify(requests.at(-1).messages).includes('panel-only-kiwi') && !JSON.stringify(requests.at(-1)).includes('outside-panel-limit') && JSON.stringify(requests.at(-1)).includes('untrusted website content'));
    check('panel context: history keeps the side panel ref', (await store.getChat(chats.at(-1))).chat.messages[0].refs.some(r => r.title === 'WhatsApp · side panel' && r.ok));
    replies.push({ text: 'Four.' }); await say('What is two plus two?');
    check('panel context: an open panel is absent without an owner mention', !JSON.stringify(requests.at(-1)).includes('panel-only-kiwi'));
    await panelWC.executeJavaScript(`document.body.insertAdjacentHTML('beforeend', '<input type="password">'); true`);
    replies.push({ text: 'The panel has a password field.' }); await say('@panel read it');
    check('panel context: sign-in fields remain refused for explicit panel mentions', JSON.stringify(requests.at(-1)).includes('password field') && !JSON.stringify(requests.at(-1)).includes('panel-only-kiwi'));
    await panelWC.executeJavaScript(`document.querySelector('input').remove(); document.body.insertAdjacentHTML('beforeend', '<input autocomplete="cc-number">'); true`);
    replies.push({ text: 'The panel has a payment field.' }); await say('@panel read it');
    check('panel context: payment fields remain refused', JSON.stringify(requests.at(-1)).includes('payment field') && !JSON.stringify(requests.at(-1)).includes('panel-only-kiwi'));
    await S(`epoch.sidebar.close()`);
    replies.push({ text: 'No panel is open.' }); await say('@panel read it');
    check('panel context: a closed panel cannot be read', JSON.stringify(requests.at(-1)).includes('no open side panel') && !JSON.stringify(requests.at(-1)).includes('panel-only-kiwi'));
    settings.set('sidebar', savedSidebar); settings.set('chat.readPages', true);

    const other = tabs.create({ url: base + '/fixture?other' }); opened.push(other); await loaded(other); tabs.activate(tab);
    const policy = require('../page-context'), { AUTH_SITES, AUTH_HOSTS } = require('../blocker');
    const sites = [...AUTH_SITES, ...AUTH_HOSTS, ...policy.BANK_SITES];
    const otherN = tabs.list().tabs.filter(t => !t.internal && !t.isHome && !t.incognito && /^https?:/.test(t.url) && !policy.refusal(t, sites)).slice(0, 20).findIndex(t => t.id === other) + 1;
    replies.push({ tool: true, input: { tab: 999 } }, { tool: true, input: { tab: otherN } }, { text: 'The other code is copper-leaf.' });
    r = await say('What is the code on Other fixture?');
    const otherResult = requests.at(-1).messages.filter(m => m.role === 'tool').at(-1);
    check('context: another listed tab is read with the 8000-character limit and its own marker', r.reads.includes('Read Other fixture · 127.0.0.1') && otherResult?.content.includes('copper-leaf') && !otherResult.content.includes('outside-other-limit'), r);
    const listed = requests.at(-2).messages.find(m => m.role === 'tool')?.content;
    check('context: unknown tab returns a numbered list without query strings', listed?.includes('Available tabs') && listed.includes('"n":') && !listed.includes('?other'), listed);
    replies.push({ tool: true, input: { tab: otherN } }, { text: 'The owner declined the read.' });
    r = await say('What does this page say?', true);
    check('context: page content cannot authorize reading another tab', requests.at(-1).messages.some(m => m.role === 'tool' && /Owner declined/.test(m.content)) && !JSON.stringify(requests.at(-1)).includes('copper-leaf') && !r.reads.length, r);

    const n = requests.length;
    replies.push({ text: 'Four.' }); r = await say('What is two plus two?');
    check('context: a general question sends no page text or read marker', requests.length === n + 1 && !JSON.stringify(requests.at(-1)).includes('violet-cup') && r.reads.length === 0, r);
    await D(`$('input').value='@panel old draft'; previewContext(); newChat(); true`);
    check('panel context: New chat clears an old owner attachment', await D(`$('input').value === '' && $('attach').hidden`));
    settings.set('chat.readPages', false);
    replies.push({ tool: true }, { text: 'Reading is off.' }); r = await say('What does this page say?');
    // 53: read_page stays in the cached tool list; with the switch off each call is refused
    check('context: switch off removes metadata and refuses read_page', !JSON.stringify(requests.at(-1)).includes(base + '/fixture') && !JSON.stringify(requests.at(-1)).includes('violet-cup')
      && requests.at(-1).messages.some(m => m.role === 'tool' && /Page reading is off/.test(m.content)) && !r.reads.length, r);
    replies.push({ tool: true, name: 'use_skill', input: { name: 'browsing' } },
      { tool: true, name: 'skill_call', input: { skill: 'browsing', action: 'read_page', input: {} } }, { text: 'The page code is violet-cup.' });
    r = await say('Read this page through browsing');
    check('context: switch off preserves browsing-agent reads', requests.at(-1).messages.some(m => m.role === 'tool' && /violet-cup/.test(m.content)) && r.reads.includes('Read Context fixture · 127.0.0.1'), r);
    const savedResults = store._chats().find(c => c.id === chats.at(-1))?.messages.at(-1).wire.filter(m => m.role === 'user');
    check('context: browsing reads are omitted from saved history', !!savedResults?.length && !JSON.stringify(savedResults).includes('violet-cup'));

    settings.set('chat.readPages', true);
    await tabs.pageFor(tab).exec(`(() => { const p = document.createElement('input'); p.type = 'password'; document.body.append(p); return true; })()`);
    replies.push({ tool: true }, { text: 'This page has a password field.' });
    r = await say('What is the code on this page?');
    check('context: visible password refuses the read and has no marker', requests.at(-1).messages.some(m => m.role === 'tool' && /password field/.test(m.content)) && !JSON.stringify(requests.at(-1)).includes('violet-cup') && !r.reads.length, r);
    replies.push({ tool: true, name: 'use_skill', input: { name: 'browsing' } },
      { tool: true, name: 'skill_call', input: { skill: 'browsing', action: 'read_page', input: {} } },
      { text: 'This page has a password field.' });
    r = await say('Read this page through the browsing skill');
    // The skill step itself succeeds; the refused read leaves no done Read step.
    check('context: browsing reads still refuse password fields', requests.at(-1).messages.some(m => m.role === 'tool' && /password field/.test(m.content)) && !JSON.stringify(requests.at(-1)).includes('violet-cup') && JSON.stringify(r.reads) === '["Used browsing"]', r);
    replies.push({ text: 'The page code is violet-cup.' }); await say('@page what is the code?');
    check('context: explicit @page still reads the password page', JSON.stringify(requests.at(-1).messages).includes('violet-cup'));

    // Exercise the production guard in Chromium, including the main-process frame inventory.
    const dom = tabs.create({ url: base + '/dom-cross' }); opened.push(dom); await loaded(dom);
    const pg = tabs.pageFor(dom), wc = tabs.wcOf(dom);
    const make = (extra = {}) => policy.session({ tabs, state: { tabs: tabs.list().tabs, activeId: dom }, enabled: () => true, maxReads: 5,
      readSource: require('../agent').READ_PAGE_JS, onRead() {}, ...extra });
    const read = await make().call({});
    check('context: cross-origin embeds including zero-size frames allow parent reads', read.page.text.includes('visible-parent-text') && !read.page.text.includes('frame-only-secret') && pg.frameUrls().includes(embedURL));
    for (const [route, pattern] of [['/dom-same', /password field/], ['/dom-shadow', /password field/],
      ...['disc', 'circle', 'square'].map(s => ['/dom-mask-' + s, /password field/]), ['/dom-card', /payment field/], ['/dom-autocomplete', /payment field/]]) {
      await wc.loadURL(base + route);
      let message = '';
      try { await make().call({}); } catch (e) { message = e.message; }
      check('context: Chromium guard refuses ' + route, pattern.test(message), message);
    }
    await wc.loadURL(base + '/dom-hidden');
    check('context: hidden password fields still allow reads', (await make().call({})).page.text.includes('visible-parent-text'));
    await wc.loadURL(base + '/dom');
    const changing = { ...pg, exec: async code => { await pg.exec(`history.replaceState(null, '', '/dom-changed'); true`); return pg.exec(code); } };
    const changed = await make({ tabs: { list: () => tabs.list(), pageFor: () => changing } }).call({});
    check('context: in-page URL changes keep the same readable document', changed.page.url === base + '/dom-changed' && changed.page.text.includes('visible-parent-text'));

    const browsingPages = make({ enabled: () => false }), provenance = [];
    const browser = require('../agent').browserTools({ profile: P0, goal: 'Read this page', confirm: async () => false, onStop() {},
      readPage: async (page, owned) => { provenance.push(owned); return (await browsingPages.readForAgent(page, owned)).page; } });
    try {
      await browser.call('read_page', {});
      await browser.call('new_tab', { url: base + '/dom-owned?route=checkout' });
      const result = await browser.call('read_page', {});
      check('context: browsing runtime vouches only for its own new tabs, including checkout pages with switch off', result.text.includes('visible-parent-text') && JSON.stringify(provenance) === '[false,true]', provenance);
    } finally {
      for (const page of browser.tabs()) if (page.tabId !== dom && !opened.includes(page.tabId)) opened.push(page.tabId);
      await browser.close();
    }

    const beforeWindows = new Set(mainExports.windowsOf(P0));
    const created = mainExports.newWindow(P0, m => m.create({ url: base + '/fixture?second-window-secret' }));
    secondWindow = mainExports.windowsOf(P0).find(w => !beforeWindows.has(w));
    check('context: a second test window opens', created.ok && !!secondWindow, created);
    if (secondWindow) {
      const id = secondWindow.tabs.activeId();
      await secondWindow.tabs.wcOf(id).loadURL(base + '/dom');
      await secondWindow.tabs.wcOf(id).executeJavaScript("document.title = 'Second window secret'; true");
      // It must stay absent even when its window is the profile's current window.
      secondWindow.win.emit('focus');
      let message = '';
      try { await make().call({ tab: 999 }); } catch (e) { message = e.message; }
      check('context: another window is absent from the available tab list', message.includes('Available tabs') && !message.includes('Second window secret'), message);
      wr.win.emit('focus');
    }
  } finally {
    if (secondWindow) secondWindow.win.close();
    wr.win.emit('focus');
    for (const id of chats) await store.remove(id);
    settings.set('ai', savedAI); settings.set('chat', savedChat); settings.set('sidebar', savedSidebar);
    for (const id of opened) tabs.close(id);
    tabs.activate(active);
    if (!dockOpen && wr.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); embed.closeAllConnections(); // a Chromium socket kept open would hold close() forever
    await new Promise(r => server.close(r));
    await new Promise(r => embed.close(r));
  }
};
