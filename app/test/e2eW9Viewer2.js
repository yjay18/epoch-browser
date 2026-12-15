// §121: the chat's tabs move between the strip and the full chat tab's viewer. Scripted provider, loopback pages, hidden test profile.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), viewer = require('../chat-viewer'), ghosts = require('../ghost');
  const W = mainExports.windowOf(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen, ratio: settings.get('chatViewerRatio') };
  const queue = [], toolResults = [], hits = new Map(), chatIds = new Set(), made = new Set();
  let base;
  const nativeTimeout = global.setTimeout, idleTimers = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') {
      hits.set(req.url, (hits.get(req.url) || 0) + 1);
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(`<!doctype html><title>Site ${req.url}</title><main><h1>Site ${req.url}</h1><p>viewer2-evidence-${req.url}</p></main>`);
    }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      const last = JSON.parse(raw).messages.at(-1); if (last?.role === 'tool') toolResults.push(String(last.content));
      const tool = queue.shift(), delta = tool ? { tool_calls: [{ index: 0, id: 'v2_' + Math.random().toString(16).slice(2, 8), function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: 'Done.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 8 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  const act = (action, input) => ({ name: 'skill_call', input: { skill: 'browsing', action, input } }), browsing = { name: 'use_skill', input: { name: 'browsing' } };
  const url = path => base + path, tabOf = path => tabs.list().tabs.find(t => t.url === url(path))?.id ?? null;
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  const dock = () => W.dock.webContents, D = js => dock().executeJavaScript(js);
  let full = null; const F = js => tabs.wcOf(full).executeJavaScript(js);
  const fullTab = () => tabs.list().tabs.find(t => t.internal === 'chat')?.id ?? null;
  const sendIn = async (run, text) => { await run(`S.provider='custom';S.model='w9-viewer2-model';$('input').value=${JSON.stringify(text)};send();true`); };
  const idle = run => until(() => run('!!S.chatId&&!S.busy&&!S.live'), 30000);
  // The chat's earlier research read pages, so a move of the owner's own tabs asks Yes (tab-actions' taint rule).
  const cardOn = id => until(() => { const m = chat._chats().find(c => c.id === id)?.messages.at(-1); return m?.streaming && m.consentCards?.some(c => !c.answer) && m; }, 15000);
  const answer = async (id, yes) => { const m = await cardOn(id); if (m) await invoke('chat:consent', tabs.wcOf(full), { chatId: id, messageId: m.id, cardId: m.consentCards.find(c => !c.answer).id, yes }); return m; };
  // An extension loaded in the tabs' session makes a moved tab reload by design (ghost.adopt); the extensions suite leaves
  // one installed for the relaunch suite, so this suite turns installed ones off while it runs and back on after.
  const ext = require('../extensions'), extOn = ext.of(P0).items.filter(it => it.enabled).map(it => it.id);
  try {
    for (const id of extOn) ext.setItem(P0, id, { enabled: false });
    chatModule._setDeps({ keys: { get: () => 'synthetic-viewer2-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w9-viewer2-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true); settings.set('chatViewerRatio', .5);
    for (const t of tabs.list().tabs.filter(t => t.internal === 'chat')) tabs.close(t.id, { quiet: true }); // one full chat tab: this suite's
    const home = tabs.create({ url: url('/home') }); made.add(home); await loaded(home);
    await S('epoch.chat.open()'); await until(() => W.dock && !dock().isLoading() && D("typeof send==='function'"));
    // 1. Docked research opens three real tabs, grouped as the chat's research.
    queue.push(browsing, act('new_tab', { url: url('/agentops') }), act('new_tab', { url: url('/braintrust') }), act('new_tab', { url: url('/opik') }), act('navigate', { url: url('/opik-pricing') }));
    await D('newChat();true'); await sendIn(D, 'Research agent observability tools');
    check('W9 Viewer2 docked research turn finishes', !!await idle(D));
    const chatId = await D('S.chatId'); chatIds.add(chatId);
    const research = ['/agentops', '/braintrust', '/opik-pricing'].map(tabOf);
    for (const id of research) if (id != null) made.add(id);
    const groupId = research[0] != null && tabs.list().tabs.find(t => t.id === research[0]).group;
    check('W9 Viewer2 docked chat groups its research tabs', research.every(id => id != null) && groupId != null && tabs.groupOf(groupId)?.tabs.length === 3, { research, tabs: tabs.list().tabs.map(t => [t.id, t.url, t.group]) });
    const opikView = tabs.viewOf(research[2]), opikHits = hits.get('/opik-pricing'), opikWC = tabs.wcOf(research[2]);
    await opikWC.executeJavaScript(`const draft=document.createElement('input');draft.id='unsaved';draft.value='owner draft';document.body.append(draft);true`);
    // 2. Expand: the full chat tab opens on the same conversation, and the research tabs move into its viewer without reloading.
    global.setTimeout = (fn, ms, ...args) => { const t = nativeTimeout(fn, ms, ...args); if (ms === viewer.SLEEP_MS && new Error().stack.includes('chat-viewer.js:')) idleTimers.push({ fn: () => fn(...args), t }); return t; };
    await D("$('expand').click();true");
    full = await until(() => fullTab(), 10000);
    check('W9 Viewer2 expanding opens the full chat tab on the same chat', !!full && !!await until(() => F(`S.chatId===${JSON.stringify(chatId)}&&S.messages.length>=2`), 10000), { full, shown: full && await F('S.chatId') });
    const fwc = tabs.wcOf(full), session = viewer.session(P0, chatId, W, fwc);
    check('W9 Viewer2 expanding moves the research group into the viewer', !!await until(() => session.state().pages.length === 3, 10000) && research.every(id => !tabs.has(id)) && !tabs.groupOf(groupId), session.state());
    const shownPage = session.state().pages.find(p => p.id === session.state().active), opikPg = session.pages().find(pg => pg.url() === url('/opik-pricing'));
    check('W9 Viewer2 moved tabs keep their page and history without a reload', !!opikPg && ghosts.contents(opikPg.id, P0).view === opikView && ghosts.contents(opikPg.id, P0).wc.navigationHistory.canGoBack() && hits.get('/opik-pricing') === opikHits,
      { same: opikPg && ghosts.contents(opikPg.id, P0).view === opikView, hits: hits.get('/opik-pricing'), opikHits });
    check('W9 Viewer2 the most recently used research page is shown', shownPage?.url === url('/opik-pricing') && !!await until(() => F("document.body.classList.contains('viewer-open')&&$('viewerTabs').querySelectorAll('[role=tab]').length===3")));
    // Advance every viewer idle deadline while hidden; an adopted Chromium page must keep owner state.
    tabs.activate(home); viewer.layout(W); global.setTimeout = nativeTimeout;
    for (const { fn, t } of idleTimers) { clearTimeout(t); fn(); }
    check('W9 Viewer2 idle adopted pages return to the strip', !!await until(() => session.state().pages.length === 0 && tabs.list().tabs.some(t => tabs.wcOf(t.id) === opikWC)));
    check('W9 Viewer2 returned idle pages keep unsaved form and history', !opikWC.isDestroyed() &&
      await opikWC.executeJavaScript("document.querySelector('#unsaved')?.value==='owner draft'") && opikWC.navigationHistory.canGoBack() && hits.get('/opik-pricing') === opikHits);
    tabs.activate(full); await viewer.expand(P0, W, chatId, full); viewer.layout(W);
    // 3. Owner asks to see their own tabs here: show_tabs, no card for an owner-asked move.
    const own = []; for (const p of ['/o1', '/o2', '/o3', '/o4']) { const id = tabs.create({ url: url(p), activate: false }); made.add(id); own.push(id); await loaded(id); }
    tabs.activate(full);
    queue.push(browsing, act('list_tabs', {}), act('show_tabs', { ids: own }));
    await sendIn(F, 'Show my o tabs here in the side panel');
    const asked = await answer(chatId, true);
    check('W9 Viewer2 show_tabs turn finishes after a Yes listing the owner tabs', !!asked && /Show 4 tabs/.test(asked.consentCards[0].question) && asked.consentCards[0].detail.includes('/o4') && !!await idle(F));
    check('W9 Viewer2 show_tabs moves owner tabs into the viewer', session.state().pages.length === 7 && own.every(id => !tabs.has(id)) && tabs.activeId() === full, session.state().pages.map(p => p.url));
    // 4. Many tabs: the strip scrolls, the shown tab stays in view, keys move and close.
    const strip = await until(() => F("(()=>{const s=$('viewerTabs'),a=s.querySelector('.viewer-tabwrap.active').getBoundingClientRect(),b=s.getBoundingClientRect();return s.querySelectorAll('[role=tab]').length===7&&s.scrollWidth>s.clientWidth&&a.left>=b.left-1&&a.right<=b.right+1?{w:s.scrollWidth,c:s.clientWidth}:null})()"));
    check('W9 Viewer2 seven viewer tabs scroll with the shown one in view', !!strip, strip);
    const key = async (keyCode, char) => { tabs.wcOf(full).focus(); for (const type of ['keyDown', ...(char ? ['char'] : []), 'keyUp']) tabs.wcOf(full).sendInputEvent({ type, keyCode }); };
    await F("$('viewerTabs').querySelector('[aria-selected=true]').focus();true"); await key('Home');
    check('W9 Viewer2 Home selects the first viewer tab', !!await until(() => F("$('viewerTabs').querySelector('[role=tab]').getAttribute('aria-selected')==='true'&&document.activeElement===$('viewerTabs').querySelector('[role=tab]')")));
    await key('Right');
    check('W9 Viewer2 arrow keys move between viewer tabs', !!await until(() => F("$('viewerTabs').querySelectorAll('[role=tab]')[1].getAttribute('aria-selected')==='true'")));
    await key('Delete');
    check('W9 Viewer2 Delete closes the focused viewer tab', !!await until(() => session.state().pages.length === 6 && F("$('viewerTabs').querySelectorAll('[role=tab]').length===6&&document.activeElement?.getAttribute('role')==='tab'")));
    // 5. An owner tab the owner did not ask for needs a Yes; No leaves it in the strip.
    const stray = tabs.create({ url: url('/stray'), activate: false }); made.add(stray); await loaded(stray); tabs.activate(full);
    queue.push(browsing, act('show_tabs', { ids: [stray] }));
    await sendIn(F, 'What do you think of these sites');
    const message = await answer(chatId, false);
    check('W9 Viewer2 an unasked owner tab waits on a Yes card and No keeps it', !!message && /show 1 tab/i.test(message.consentCards[0].question) && !!await idle(F) && tabs.has(stray) && session.state().pages.length === 6, message?.consentCards);
    // 6. An Epoch split beside a page becomes one pane: the page beside joins as a viewer tab, reads go to the viewer page.
    const beside = tabs.create({ url: url('/beside') }); made.add(beside); await loaded(beside);
    tabs.activate(full); const pair = tabs.split(full, beside);
    const o5 = tabs.create({ url: url('/o5'), activate: false }); made.add(o5); await loaded(o5); tabs.activate(full);
    queue.push(browsing, act('show_tabs', { ids: [o5] }));
    const otherTask = require('../takeover').task({ profile: P0, owner: 'split partner regression', tabs: () => [tabs.pageFor(beside)] });
    const beforeBusy = toolResults.length;
    try {
      await sendIn(F, 'Show o5 here too'); await idle(F);
      check('W9 Viewer2 a busy split partner blocks the entire move', tabs.has(beside) && tabs.has(o5) && toolResults.slice(beforeBusy).some(t => /agent is using/.test(t)));
    } finally { otherTask.end(); }
    queue.push(browsing, act('show_tabs', { ids: [o5] }));
    await sendIn(F, 'Show o5 here too'); const splitCard = await answer(chatId, true);
    check('W9 Viewer2 consent includes the implicit split partner', /Show 2 tabs/.test(splitCard?.consentCards[0].question || '') && splitCard.consentCards[0].detail.includes('/beside') && splitCard.consentCards[0].detail.includes('/o5'));
    check('W9 Viewer2 show_tabs turn beside a page finishes', !!pair?.ok && !!await idle(F));
    const rows = session.state().pages.map(p => p.url);
    check('W9 Viewer2 an Epoch split beside the chat dissolves into viewer tabs', tabs.splitOf(full) === null && !tabs.has(beside) && !tabs.has(o5) && rows.includes(url('/beside')) && rows.at(-1) === url('/o5') && tabs.activeId() === full, { rows, split: tabs.splitOf(full) });
    queue.push({ name: 'read_page', input: {} });
    const readFrom = toolResults.length;
    await sendIn(F, 'What does this page say?'); await idle(F);
    check('W9 Viewer2 the next turn reads the shown viewer page', toolResults.slice(readFrom).some(t => t.includes('viewer2-evidence-/o5')), toolResults.slice(readFrom).map(t => t.slice(0, 200)));
    // 7. Back to the dock: pages return to the strip as the chat's group, the dock opens on the same chat, the tab closes.
    const urls = session.state().pages.map(p => p.url), betaView = ghosts.contents(session.pages().find(pg => pg.url() === url('/opik-pricing')).id, P0).view;
    await F("$('dockChat').click();true");
    check('W9 Viewer2 the full chat goes back to the side panel on the same chat', !!await until(() => !tabs.has(full) && W.dockOpen && D(`S.chatId===${JSON.stringify(chatId)}`), 10000));
    const outIds = urls.map(u => tabs.list().tabs.find(t => t.url === u)?.id); for (const id of outIds) if (id != null) made.add(id);
    const g = outIds[0] != null && tabs.groupOf(tabs.list().tabs.find(t => t.id === outIds[0]).group);
    check('W9 Viewer2 collapsing returns every viewer page as one group', outIds.every(id => id != null) && !!g && g.tabs.length === urls.length && outIds.every(id => g.tabs.includes(id)) && tabs.viewOf(outIds[urls.indexOf(url('/opik-pricing'))]) === betaView,
      { urls, outIds, g });
    // 8. Expand again (they follow the chat), then close the full chat tab: nothing is lost.
    await D("$('expand').click();true"); full = await until(() => fullTab(), 10000);
    const again = viewer.session(P0, chatId, W, tabs.wcOf(full));
    check('W9 Viewer2 expanding again brings the chat\'s tabs back in', !!await until(() => again.state().pages.length === urls.length && outIds.every(id => !tabs.has(id)), 10000), again.state().pages.length);
    tabs.close(full, { quiet: true });
    const backIds = await until(() => { const ids = urls.map(u => tabs.list().tabs.find(t => t.url === u)?.id); return ids.every(id => id != null) && ids; }, 10000);
    for (const id of backIds || []) made.add(id);
    check('W9 Viewer2 closing the full chat tab returns its pages to the strip', !!backIds && new Set(backIds.map(id => tabs.list().tabs.find(t => t.id === id).group)).size === 1);
    // 9. A brand-new chat expands as a new chat, keeping the draft.
    await S('epoch.chat.open()'); await until(() => W.dockOpen);
    await D("newChat();$('input').value='draft for later';$('expand').click();true");
    full = await until(() => fullTab(), 10000);
    check('W9 Viewer2 expanding a new chat opens a new chat with the draft', !!full && !!await until(() => F("S.chatId===null&&$('input').value==='draft for later'"), 10000));
    // A second window becomes current while this viewer still belongs to the first.
    const adoptedId = tabs.create({ url: url('/window-owner'), activate: false }); made.add(adoptedId); await loaded(adoptedId);
    const originalView = tabs.viewOf(adoptedId), windowChat = 'cccccccccccccccc';
    viewer.showTabs(P0, windowChat, W, tabs.wcOf(full), [adoptedId]);
    let second;
    try {
      mainExports.newWindow(P0, () => {}); second = mainExports.windowOf(P0);
      check('W9 Viewer2 another window is current before hand-back', second !== W);
      await viewer.closeChat(P0, windowChat);
      const restored = tabs.list().tabs.find(t => t.url === url('/window-owner'));
      if (restored) made.add(restored.id);
      // bindTabs passes a spread facade; ownership is keyed by the actual window's manager.
      const returned = !!restored && tabs.viewOf(restored.id) === originalView &&
        !second.tabs.list().tabs.some(t => t.url === url('/window-owner')) && viewer.ownerOf(W.tabs, restored.id) === windowChat;
      check('W9 Viewer2 deletion returns adopted pages to their original window', returned, returned ? undefined : {
        adoptedId, expectedWindowId: W.win.id, chatId: windowChat,
        windows: [W, second].map(w => ({ windowId: w.win.id, original: w === W, activeTabId: w.tabs.activeId(),
          tabs: Object.values(w.tabs.listAll().spaces).flatMap(s => s.tabs).map(t => ({ id: t.id, url: t.url,
            originalView: w.tabs.viewOf(t.id) === originalView, owner: viewer.ownerOf(w.tabs, t.id) })) }))
      });
    } finally {
      if (second && second !== W) second.win.close();
      require('../tabs').setCurrent(W.tabs);
    }
    check('W9 Viewer2 a web sender cannot move the chat', (await invoke('chat:collapse', tabs.wcOf(home), { chatId })).error === 'forbidden');
  } finally {
    for (const id of extOn) ext.setItem(P0, id, { enabled: true });
    global.setTimeout = nativeTimeout; for (const { t } of idleTimers) clearTimeout(t);
    for (const id of chatIds) { await chat.stop(id); await chat.remove(id); }
    for (const t of tabs.list().tabs.filter(t => t.internal === 'chat')) tabs.close(t.id, { quiet: true });
    for (const id of made) if (tabs.has(id)) tabs.close(id, { quiet: true });
    for (const t of tabs.list().tabs.filter(t => base && t.url.startsWith(base))) tabs.close(t.id, { quiet: true });
    if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); settings.set('chatViewerRatio', saved.ratio);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
