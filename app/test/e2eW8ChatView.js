// Scripted provider + loopback pages in the existing hidden, temporary-profile harness.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), viewer = require('../chat-viewer'), ghosts = require('../ghost');
  const W = mainExports.windowOf(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen, ratio: settings.get('chatViewerRatio') };
  let tab, wc, chatId, base, phase = 0, dockPhase = false, readPhase = false, held = null; const ids = [], results = [], requests = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<!doctype html><title>Viewer ${req.url}</title><main><h1>Viewer fixture ${req.url}</h1><p>chatview-evidence-${req.url}</p><a href="/three">Next page</a>${req.url === '/framed' ? `<iframe src="http://pay.test:${server.address().port}/frame"></iframe>` : ''}</main>`); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      const body = JSON.parse(raw); requests.push(body);
      for (const m of body.messages) if (m.role === 'tool') results.push(m.content);
      const action = (name, input) => ({ name: 'skill_call', input: { skill: 'browsing', action: name, input } });
      if (readPhase && phase++) { held = res; return; } // after its top-level read_page the model keeps thinking until the test promotes the page
      if (readPhase) { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.end('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'chatview_read', function: { name: 'read_page', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }) + '\n\ndata: [DONE]\n\n'); }
      const script = dockPhase ? [ { name: 'use_skill', input: { name: 'browsing' } }, action('new_tab', { url: base + '/dock' }) ] : [
        { name: 'use_skill', input: { name: 'browsing' } }, action('new_tab', { url: base + '/one' }), action('navigate', { url: base + '/two' }),
        { name: 'read_page', input: {} }, action('new_tab', { url: base + '/three' }), action('open_tab', { url: base + '/four' })
      ];
      const tool = script[phase++], delta = tool ? { tool_calls: [{ index: 0, id: 'chatview_' + phase, function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: 'Compared the fixture pages.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-chatview-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w8-chatview-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    tab = tabs.create({ url: require('../tabs').CHAT_URL }); await loaded(tab); wc = tabs.wcOf(tab);
    const C = js => wc.executeJavaScript(js);
    await until(() => C("typeof viewer!=='undefined'&&!!viewer&&typeof send==='function'"));
    settings.set('chatViewerRatio', .5);
    const before = tabs.list().tabs.length;
    await C(`newChat();S.provider='custom';S.model='w8-chatview-model';$('input').value='Compare the three fixture pages and tell me what they say';send();true`);
    check('W8 Chatview scripted full-chat turn finishes', !!await until(() => C('!!S.chatId&&!S.busy&&!S.live'), 30000)); chatId = await C('S.chatId'); ids.push(chatId);
    const session = viewer.session(P0, chatId, W, wc), pages = session.state().pages;
    check('W8 Chatview new_tab navigate and open_tab stay in the viewer', pages.length === 3 && pages.some(p => p.url === base + '/two') && pages.some(p => p.url === base + '/four'),
      { pages, results, tabs: tabs.list().tabs, phase });
    check('W8 Chatview leaves the window tab count unchanged', tabs.list().tabs.length === before && tabs.activeId() === tab);
    check('W8 Chatview read_page reads the viewer', results.some(s => s.includes('chatview-evidence-/two')));
    const current = session.pages().find(pg => pg.tabId === session.activeId), view = ghosts.contents(current.id, P0).view;
    await until(() => view.getVisible());
    const rect = await C("(()=>{const b=$('viewerContent').getBoundingClientRect();return{x:Math.ceil(b.x),y:Math.ceil(b.y),width:Math.floor(b.right)-Math.ceil(b.x),height:Math.floor(b.bottom)-Math.ceil(b.y)}})()"), own = tabs.viewOf(tab).getBounds(), pane = viewer.paneRect(rect, own, wc.getZoomFactor()), b = view.getBounds();
    check('W8 Chatview view bounds fit the reported pane', !!pane && b.x === own.x + pane.x && b.y === own.y + pane.y && b.width === pane.width && b.height === pane.height, { rect, own, pane, b, zoom: wc.getZoomFactor(), hidden: await C('document.hidden'), vis: view.getVisible(), attached: W.win.contentView.children.includes(view), open: await C("document.body.classList.contains('viewer-open')") });
    const callsBeforeInstant = requests.length;
    await C(`$('input').value='Open ${base}/instant';send();true`);
    check('W8 Chatview instant navigation also stays constrained', !!await until(() => session.state().pages.some(p => p.url === base + '/instant')) && requests.length === callsBeforeInstant && tabs.list().tabs.length === before);
    const framed = session.open('', true); await framed.navigate(base + '/framed');
    const sawFrame = await until(() => framed.frameUrls().some(u => u.includes('pay.test')), 10000);
    const pictures = require('../page-context').session({ tabs: session.adapter(W.tabs), state: W.tabs.list(), enabled: () => true, incognito: false, currentId: framed.tabId, openedCurrent: () => session.activeId,
      chatOpened: id => session.owns(id), chatPages: () => session.state().pages, onRead() {}, readSource: require('../agent').READ_PAGE_JS });
    const refused = await pictures.view({}).then(() => 'captured', e => e.message);
    check('W8 Chatview view_page refuses a viewer page with an embedded payment frame', !!sawFrame && /embedded sign-in or payment/.test(refused), { refused, frames: framed.frameUrls() });
    await invoke('chat:viewer', wc, { chatId, action: 'select', id: current.tabId });
    await until(() => view.getVisible());
    const other = tabs.create({ url: base + '/owner' }); ids.push({ tab: other }); await loaded(other);
    check('W8 Chatview switching away detaches the view', !W.win.contentView.children.includes(view));
    tabs.activate(tab); await until(() => view.getVisible());
    check('W8 Chatview switching back reattaches the view', W.win.contentView.children.includes(view), { visible: view.getVisible(), n: W.win.contentView.children.length, state: session.state(), active: tabs.activeId(), tab });
    await C("$('viewerResize').focus();true"); wc.sendInputEvent({ type: 'keyDown', keyCode: 'Left' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Left' });
    check('W8 Chatview keyboard resizes the split', !!await until(() => C("$('viewerResize').getAttribute('aria-valuenow')==='48'")));
    // Chat's document Escape cancels a running turn; the viewer's own Escape keys must stay inside the viewer.
    const escape = () => { wc.focus(); for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Escape' }); };
    await C("window.chatEscapes=0;document.addEventListener('keydown',e=>{if(e.key==='Escape')chatEscapes++});$('viewerResize').focus();true"); escape();
    const dividerEscaped = await until(() => C("document.activeElement===$('viewerToggle')"));
    await C("$('viewerAddress').focus();true"); escape();
    const paneEscaped = await until(() => C("!document.body.classList.contains('viewer-open')"));
    check('W8 Chatview Escape in the viewer never reaches the chat cancel key', !!dividerEscaped && !!paneEscaped && await C('chatEscapes') === 0, { escapes: await C('chatEscapes') });
    await C("$('viewerToggle').click();true"); await until(() => view.getVisible());
    const promoted = await invoke('chat:viewer', wc, { chatId, action: 'promote', id: current.tabId }); ids.push({ tab: promoted.tabId });
    check('W8 Chatview Open as tab adopts the existing view', promoted.ok && tabs.viewOf(promoted.tabId) === view && tabs.list().tabs.length === before + 2);
    const withHistory = session.pages().find(pg => pg.url() === base + '/two');
    const historyView = withHistory && ghosts.contents(withHistory.id, P0).view;
    const moved = withHistory ? await invoke('chat:viewer', wc, { chatId, action: 'promote', id: withHistory.tabId }) : {}; if (moved.tabId) ids.push({ tab: moved.tabId });
    const history = tabs.wcOf(moved.tabId)?.navigationHistory;
    check('W8 Chatview promotion retains navigation history', moved.ok && tabs.viewOf(moved.tabId) === historyView && history?.canGoBack(),
      { moved, withHistory: withHistory && { id: withHistory.tabId, url: withHistory.url() }, entries: history?.getAllEntries(), index: history?.getActiveIndex(), pages: session.state().pages, results });
    phase = 0; readPhase = true;
    await C(`$('input').value='What does this page say?';send();true`);
    const thinking = await until(() => held, 20000), readPg = session.pages().find(pg => pg.tabId === session.activeId), readTask = !!readPg && require('../takeover').ghostInfo(readPg.id);
    const promotedRead = readPg ? await invoke('chat:viewer', wc, { chatId, action: 'promote', id: readPg.tabId }) : {}; if (promotedRead.tabId) ids.push({ tab: promotedRead.tabId });
    check('W8 Chatview Open as tab stops a turn that only read the page', !!thinking && !!readTask && promotedRead.ok && !!await until(() => C('!S.busy'), 10000), { readTask, promotedRead, busy: await C('S.busy') });
    readPhase = false; held?.end(); held = null;
    const forbidden = await invoke('chat:viewer', tabs.wcOf(other), { chatId, action: 'bind' });
    check('W8 Chatview rejects a web sender', forbidden.error === 'forbidden');
    tabs.activate(other);
    await S('epoch.chat.open()'); await until(() => W.dock && !W.dock.webContents.isLoading() && W.dock.webContents.executeJavaScript("typeof send==='function'"));
    phase = 0; dockPhase = true; const count = tabs.list().tabs.length;
    await W.dock.webContents.executeJavaScript("newChat();S.provider='custom';S.model='w8-chatview-model';$('input').value='Visit the fixture page and describe its content';send();true");
    await until(() => W.dock.webContents.executeJavaScript('!!S.chatId&&!S.busy&&!S.live'), 30000); ids.push(await W.dock.webContents.executeJavaScript('S.chatId'));
    // A docked new_tab returns once its navigation starts (ARCHITECTURE.md 116), so the turn can end before the page commits.
    const dockTab = await until(() => tabs.list().tabs.find(t => t.url === base + '/dock')); if (dockTab) ids.push({ tab: dockTab.id });
    check('W8 Chatview docked chat still opens real tabs', !!dockTab && tabs.list().tabs.length === count + 1, { count, tabs: tabs.list().tabs.map(t => [t.id, t.url, t.loading]) });
    await chat.remove(chatId);
    check('W8 Chatview deleting a chat closes its pages', session.pages().every(pg => pg.gone));
  } finally {
    for (const id of ids) if (typeof id === 'string') { await chat.stop(id); await chat.remove(id); }
    let closeError;
    for (const id of [tab, ...ids.filter(x => x?.tab).map(x => x.tab)]) if (tabs.has(id)) {
      tabs.close(id, { quiet: true });
      if (!await until(() => !tabs.has(id))) closeError ||= Error('Chatview tab did not finish closing: ' + id);
    }
    if (tabs.has(saved.active)) tabs.activate(saved.active);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); settings.set('chatViewerRatio', saved.ratio);
    server.closeAllConnections(); await new Promise(r => server.close(r));
    if (closeError) throw closeError;
  }
};
