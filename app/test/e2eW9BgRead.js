// Docked chat research (ARCHITECTURE.md 116): tabs the chat opens (new_tab, open_tab, background ghosts) on loopback sites
// that redirect, load slowly, never stop loading or change route, read by every path (read_page by number, in parallel
// and in a batch, view_page, the browsing skill's read_page), early and again later. A scripted provider only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), W = mainExports.windowOf(P0);
  const saved = { ai: settings.get('ai'), chat: settings.get('chat'), bg: settings.get('backgroundAgent'), active: tabs.activeId(), dock: W.dockOpen };
  const chatIds = [], sleep = ms => new Promise(r => setTimeout(r, ms));
  let port, plan = [], step = 0, replies = 0, calls = [];
  const page = (title, body, head = '') => `<!doctype html><html><head><title>${title}</title>${head}</head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
  const at = host => `http://${host}:${port}/`;
  const server = http.createServer((req, res) => {
    const host = String(req.headers.host || '').replace(/:\d+$/, ''), html = s => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(s); };
    if (req.url === '/opener') return html(page('Research opener', '<button style="position:fixed;left:10px;top:10px;width:200px;height:50px" onclick="window.popupOpened=!!window.open(\'/popup\')">Open popup</button>'));
    if (req.url === '/popup') return html(page('Owner popup', `<button style="position:fixed;left:10px;top:10px;width:200px;height:50px" onclick='window.opener.location=${JSON.stringify(at('elsewhere.test'))}'>Move opener</button>`));
    if (req.url === '/owner-loading') return html(page('Owner loading', 'replacement resources') + '<script src="/late.js"></script>');
    if (req.url === '/late.js') { const timer = setTimeout(() => { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('document.body.dataset.finished="yes"'); }, 9500); res.on('close', () => clearTimeout(timer)); return; }
    if (req.url === '/hang') return; // never answers: its page keeps loading
    if (host === 'apex.test') { res.writeHead(301, { location: at('www.apex.test') }); return res.end(); }
    if (host === 'www.apex.test') return html(page('Apex observability', 'apex-feature-fixture tracing'));
    if (host === 'jsr.test') return html(page('Loading', 'jsr-start-fixture', `<script>setTimeout(() => location.replace(${JSON.stringify(at('www.jsr.test'))}), 700)</script>`));
    if (host === 'www.jsr.test') return html(page('Script redirect', 'jsr-feature-fixture analytics'));
    if (host === 'meta.test') return html(page('Moving', 'meta-start-fixture', `<meta http-equiv="refresh" content="1;url=${at('www.meta.test')}">`));
    if (host === 'www.meta.test') return html(page('Meta redirect', 'meta-feature-fixture dashboards'));
    if (host === 'slow.test') return setTimeout(() => html(page('Slow site', 'slow-feature-fixture scale')), 3000);
    if (host === 'poll.test') return html(page('Polling site', 'poll-feature-fixture realtime') + '<img src="/hang"><script>fetch("/hang").catch(() => {})</script>');
    if (host === 'spa.test') return html(page('Single page app', 'spa-feature-fixture', `<script>setTimeout(() => { history.pushState({}, '', '/features'); document.querySelector('p').textContent = 'spa-feature-fixture features'; }, 500)</script>`));
    if (host === 'owner.test' || host === 'elsewhere.test') return html(page(host === 'owner.test' ? 'Owner page' : 'Elsewhere', host.split('.')[0] + '-page-fixture'));
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', async () => {
      try {
        const body = JSON.parse(raw);
        for (const m of body.messages) if (m.role === 'tool') {
          const c = calls.find(c => c.id === m.tool_call_id);
          if (c && c.result === undefined) c.result = typeof m.content === 'string' ? m.content : (m.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
        }
        const next = plan[step++], batch = next ? [].concat(await (typeof next === 'function' ? next() : next)).filter(Boolean) : [];
        const tool_calls = batch.map((t, index) => { const id = 'bgread_' + ++replies; calls.push({ id, ...t }); return { index, id, function: { name: t.name, arguments: JSON.stringify(t.input) } }; });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: ' + JSON.stringify({ choices: [{ delta: tool_calls.length ? { tool_calls } : { content: 'Done.' }, finish_reason: tool_calls.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
      } catch { res.writeHead(500); res.end('{}'); }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  const skill = (action, input = {}) => ({ name: 'skill_call', input: { skill: 'browsing', action, input } });
  const json = s => { try { return JSON.parse(s); } catch { return null; } };
  const opened = () => Object.fromEntries(calls.filter(c => c.name === 'skill_call' && ['new_tab', 'open_tab'].includes(c.input.action)).map(c => [new URL(c.input.input.url).hostname, json(c.result)]));
  const n = site => opened()[site]?.tab;
  const read = (...sites) => sites.length > 1 ? { name: 'read_page', input: { tabs: sites.map(n) } } : { name: 'read_page', input: { tab: n(sites[0]) } };
  const reads = () => calls.filter(c => ['read_page', 'view_page'].includes(c.name) || c.input.action === 'read_page');
  const failed = () => reads().filter(c => /^error|"ok":false/.test(c.result || '')).map(c => [c.name, c.input, (c.result || '').slice(0, 120)]);
  const has = (c, ...texts) => !!c && texts.every(t => (c.result || '').includes(t));
  let wc, owner;
  const C = code => wc.executeJavaScript(code);
  const finishCards = () => { for (const p of [...W.prompts.values()]) if (['background', 'ghosts', 'tab-edits'].includes(p.ask.kind)) p.finish(p.ask.safe); };
  const run = async (text, steps, { background = false } = {}) => {
    for (const t of Object.values(tabs.listAll().spaces).flatMap(s => s.tabs)) if (t.id !== owner && /\.test:/.test(t.url || '')) tabs.close(t.id);
    plan = steps; step = 0; calls = []; tabs.activate(owner);
    await C(`newChat();S.provider='custom';S.model='claude-w9-bgread';$('bg').checked=${background};$('input').value=${JSON.stringify(text)};send();true`);
    await until(() => C('!!S.chatId'), 30000); chatIds.push(await C('S.chatId'));
    await until(() => C('!S.busy&&!S.live'), 120000); finishCards();
  };
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-bgread-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'claude-w9-bgread', baseUrl: `http://127.0.0.1:${port}/v1`, mode: 'paid' }); // claude-*: view_page is offered
    settings.set('chat.readPages', true); settings.set('backgroundAgent', { ...(saved.bg || {}), enabled: true });
    owner = tabs.create({ url: at('owner.test') }); await loaded(owner);
    if (!W.dockOpen) await S('epoch.chat.open()');
    await until(() => W.dock && !W.dock.webContents.isLoading() && W.dock.webContents.executeJavaScript("typeof send==='function'")); wc = W.dock.webContents;
    const ask = 'check their websites etc, do a research on features they offer, scale, different analysis types they provide etc';
    const browsing = { name: 'use_skill', input: { name: 'browsing' } };

    // Visible tabs (new_tab): read at once in parallel, then again once the script and meta redirects have run.
    // meta.test opens last: the visible tab view_page pictures (a tab never shown has no picture to take).
    await run(ask, [browsing, ...['apex.test', 'jsr.test', 'poll.test', 'meta.test'].map(s => skill('new_tab', { url: at(s) })),
      () => ['apex.test', 'jsr.test', 'poll.test', 'meta.test'].map(s => read(s)), async () => { await sleep(1500); return [read('jsr.test'), { name: 'view_page', input: { tab: n('meta.test') } }]; }, skill('read_page')]);
    const visible = reads();
    check('W9 bgread new_tab identifies every page before load end', ['apex.test', 'jsr.test', 'poll.test', 'meta.test'].every(s => Number.isInteger(opened()[s]?.id) && Number.isInteger(n(s)) && opened()[s]?.loading === true), opened());
    check('W9 bgread visible tabs read early and late without a failure', !failed().length, failed());
    check('W9 bgread a script or meta redirect after load is read on its new site', has(visible[4], 'jsr-feature-fixture') && has(visible[5], '"viewport"', 'www.meta.test') && has(visible[6], 'meta-feature-fixture'), visible.slice(4).map(c => c.result?.slice(0, 400)));
    check('W9 bgread a page that never stops loading is read', has(visible[2], 'poll-feature-fixture'), visible[2]?.result?.slice(0, 400));
    check('W9 bgread the owner tab stays where the owner left it', tabs.wcOf(owner)?.getURL() === at('owner.test'));

    // A hung response still returns its tab identity. No-number reads must refuse that page, never read the owner.
    await run(ask, [browsing, skill('new_tab', { url: at('poll.test') + 'hang' }), () => {
      tabs.activate(owner); return { name: 'read_page', input: {} };
    }, { name: 'view_page', input: {} }, skill('read_page')]);
    const hung = opened()['poll.test'], hungReads = reads();
    check('W9 bgread a never-ending response returns its id and read number', Number.isInteger(hung?.id) && Number.isInteger(hung?.tab) && hung?.loading === true, hung);
    check('W9 bgread implicit reads of a still-loading tab never fall back to the owner', hungReads.length === 3 && hungReads.every(c => /^error/.test(c.result || '') && /loading|reloading|not available|cannot be read|did not respond/.test(c.result || '') && !has(c, 'owner-page-fixture')), hungReads.map(c => c.result));

    await run(ask, [browsing, skill('new_tab', { url: at('poll.test') }), () => {
      tabs.activate(owner); return { name: 'read_page', input: {} };
    }, skill('read_page')]);
    check('W9 bgread implicit top-level and skill reads follow the turn despite an owner tab switch', reads().every(c => has(c, 'poll-feature-fixture') && !has(c, 'owner-page-fixture')) && !failed().length, reads().map(c => c.result?.slice(0, 400)));

    // Background tabs in the window (open_tab), the owner's page staying in front.
    await run('Open these sites and ' + ask, [browsing, ...['slow.test', 'spa.test', 'jsr.test', 'meta.test'].map(s => skill('open_tab', { url: at(s) })),
      () => ['slow.test', 'spa.test', 'jsr.test', 'meta.test'].map(s => read(s)), async () => { await sleep(1500); return read('jsr.test', 'meta.test'); }]);
    const inWindow = reads();
    check('W9 bgread open_tab pages are read without a failure, the owner page staying in front', !failed().length && tabs.activeId() === owner, failed());
    check('W9 bgread open_tab reads reach each site, slow, single-page and redirected ones too', has(inWindow[0], 'slow-feature-fixture') && has(inWindow[1], 'spa-feature-fixture') && has(inWindow[4], 'jsr-feature-fixture', 'meta-feature-fixture'), inWindow.map(c => c.result?.slice(0, 400)));

    // Background (ghost) pages: each one has its own read number; an earlier page is read by it, never an owner tab.
    await run(ask, [browsing, ...['apex.test', 'jsr.test', 'meta.test', 'spa.test'].map(s => skill('new_tab', { url: at(s) })),
      () => ['apex.test', 'jsr.test', 'meta.test', 'spa.test'].map(s => read(s)), async () => { await sleep(1500); return [read('jsr.test', 'meta.test'), { name: 'view_page', input: { tab: n('apex.test') } }]; }, skill('read_page')], { background: true });
    const ghosts = reads();
    check('W9 bgread all four background research pages fit and carry their own read numbers', ['apex.test', 'jsr.test', 'meta.test', 'spa.test'].every(s => opened()[s]?.background && Number.isInteger(n(s))) && new Set(['apex.test', 'jsr.test', 'meta.test', 'spa.test'].map(n)).size === 4, opened());
    const unpainted = c => c?.name === 'view_page' && has(c, 'No painted frame', 'read_page');
    check('W9 bgread background pages read by number; an unpainted tab suggests read_page', !failed().some(([name]) => name !== 'view_page' || !unpainted(ghosts[5])) && has(ghosts[0], 'apex-feature-fixture') && has(ghosts[4], 'jsr-feature-fixture', 'meta-feature-fixture') && (has(ghosts[5], '"viewport"') || unpainted(ghosts[5])) && has(ghosts.at(-1), 'spa-feature-fixture'), [failed(), ghosts.map(c => c.result?.slice(0, 400))]);
    check('W9 bgread background reads never touch the owner page', !ghosts.some(c => has(c, 'owner-page-fixture')) && tabs.wcOf(owner)?.getURL() === at('owner.test'));

    // A tab the chat opened that the owner then moved to another site is refused.
    let moved;
    await run('Open jsr.test and ' + ask, [browsing, skill('open_tab', { url: at('jsr.test') }), async () => {
      await sleep(1500); const id = opened()['jsr.test']?.id; tabs.activate(id); tabs.navigate(id, at('elsewhere.test')); await loaded(id); moved = id;
      return read('jsr.test');
    }]);
    check('W9 bgread a tab the owner moved elsewhere needs a new question', !!moved && /The page changed\. Send your question again\./.test(reads()[0]?.result || '') && !reads().some(c => has(c, 'elsewhere-page-fixture')), reads().map(c => c.result));

    // Real renderer initiators and load cancellation cannot be proved with synthetic contents.
    const agent = require('../agent'), { session } = require('../page-context');
    const direct = () => {
      const controller = new AbortController(); let reader;
      const browser = agent.browserTools({ profile: P0, goal: 'Research sites', startTabId: owner, signal: controller.signal,
        confirm: async () => true, onStop: () => controller.abort(), pageSession: () => reader });
      reader = session({ tabs: browser.adapter(tabs), enabled: () => true, signal: controller.signal, readSource: agent.READ_PAGE_JS, onRead() {} });
      return { browser, reader };
    };
    const refused = async action => { try { await action(); return false; } catch (e) { return /The page changed/.test(e.message); } };
    const pressButton = async contents => {
      // The hidden window drops native presses before the DOM (e2ePanels, e2eW6Browse): main still records the owner's press, and the click carries its user activation.
      for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({ type, x: 30, y: 30, button: 'left', clickCount: 1 });
      await contents.executeJavaScript('document.querySelector("button").click();true', true);
    };
    {
      const { browser, reader } = direct();
      try {
        const opened = await browser.call('new_tab', { url: at('owner.test') + 'opener' });
        await until(() => tabs.wcOf(opened.id)?.getURL().endsWith('/opener') && !tabs.wcOf(opened.id).isLoading());
        tabs.activate(opened.id); const research = tabs.wcOf(opened.id), ids = new Set(tabs.list().tabs.map(t => t.id));
        const inputs = [], input = (_e, i) => inputs.push(i.type); research.on('input-event', input);
        await pressButton(research);
        const popup = await until(() => tabs.list().tabs.find(t => !ids.has(t.id) && t.url.includes('/popup')));
        research.removeListener('input-event', input);
        const retainedOpener = popup && await tabs.wcOf(popup.id).executeJavaScript('!!window.opener');
        check('W9 bgread owner can open a popup that retains its research opener', !!retainedOpener && tabs.openerOf(popup.id) === opened.id,
          { opened, popup, retainedOpener, inputs, url: research.getURL(), popupOpened: await research.executeJavaScript('window.popupOpened ?? null'), tabs: tabs.list().tabs, ownerMoves: tabs.pageFor(opened.id).ownerMoves() });
        if (popup) {
          await loaded(popup.id); browser.settle({ text: 'owner handed back the research page' });
          check('W9 bgread hand-back re-attests the research page before popup input', !!(await reader.call({ tab: opened.tab })).page);
          tabs.activate(popup.id); await pressButton(tabs.wcOf(popup.id));
          await until(() => research.getURL() === at('elsewhere.test') && !research.isLoading());
          check('W9 bgread popup-driven opener navigation refuses both reads and pictures', research.getURL() === at('elsewhere.test') &&
            await refused(() => reader.call({ tab: opened.tab })) && await refused(() => reader.view({ tab: opened.tab })),
            { url: research.getURL(), ownerMoves: tabs.pageFor(opened.id).ownerMoves(), popup: tabs.wcOf(popup.id)?.getURL() });
        }
      } finally { await browser.close(); }
    }
    {
      const { browser, reader } = direct();
      try {
        const opened = await browser.call('new_tab', { url: at('poll.test') });
        const research = tabs.wcOf(opened.id);
        await until(() => research.getURL() === at('poll.test'));
        // The original settle is still waiting on /hang; replace it with a committed page whose script outlasts that budget.
        tabs.navigate(opened.id, at('owner.test') + 'owner-loading');
        await until(() => research.getURL().endsWith('/owner-loading'));
        await sleep(10000);
        check('W9 bgread obsolete settle leaves replacement resources running to completion', !research.isLoading() &&
          await research.executeJavaScript('document.body.dataset.finished === "yes"'));
        check('W9 bgread initial settling cannot authorize the owner replacement', await refused(() => reader.call({ tab: opened.tab })));
      } finally { await browser.close(); }
    }
  } finally {
    finishCards();
    for (const id of chatIds) { await chat.stop(id); await chat.remove(id); }
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); settings.set('backgroundAgent', saved.bg);
    for (const t of Object.values(tabs.listAll().spaces).flatMap(s => s.tabs)) if (/\.test:/.test(t.url || '') && tabs.has(t.id)) tabs.close(t.id);
    if (tabs.has(saved.active)) tabs.activate(saved.active); if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
