// Pass 6 (ARCHITECTURE.md 26): front screen first. Chat, Ask and /do act on the visible browser; simple commands are one
// direct action; the owner's own click, scroll or typing pauses the agent with Hand back in the chat and the bar; one Take
// over with its menu; Watch for background tasks; ghost thumbnails painted under the panel; ghosts only with Background on
// or after the owner's Yes. A local fake streaming server stands in for the model; nothing real is called.
'use strict';
const http = require('node:http');
module.exports = async h => {
  const { S, check, until, sleep, tabs, agent, W, loaded, P0, mainExports, BASE, visible } = h;
  const ghost = require('../ghost'), takeover = require('../takeover'), settings = require('../settings-store').of(P0);
  const savedAI = settings.get('ai'), savedSearch = settings.get('search'), savedGhosts = agent.setGhost(null);
  const wire = [], script = [];
  let hold = null; // release() for a reply the server is holding back
  const release = () => { const r = hold; hold = null; if (r) r(); };
  const sse = x => 'data: ' + JSON.stringify(x) + '\n\ndata: [DONE]\n\n';
  const tool = (name, input) => ({ name, input });
  let obsoleteVisits = 0;
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') {
      if (req.url === '/outdated') obsoleteVisits++;
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><title>Fixture form</title><form><button>Send</button></form><script>window.sent=0;document.onsubmit=e=>{e.preventDefault();window.sent++}</script>');
      return;
    }
    let text = '';
    req.on('data', b => (text += b));
    req.on('end', async () => {
      const request = JSON.parse(text);
      wire.push(request);
      const next = script.shift() || { text: 'Done.' };
      if (next.hold) await new Promise(r => { hold = r; });
      if (!request.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ choices: [{ message: { role:'assistant', content:next.text }, finish_reason:'stop' }],
          usage: { prompt_tokens:20, completion_tokens:10 } }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(next.name
        ? { choices: [{ delta: { tool_calls: [next, ...(next.more || [])].map((t, index) => ({
          index, id: 'f' + wire.length + '_' + index, function: { name: t.name, arguments: JSON.stringify(t.input) }
        })) }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }
        : { choices: [{ delta: { content: next.text }, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const Wr = mainExports.windowOf(P0);
  const opened = [];
  const ids = () => Object.values(tabs.listAll().spaces).flatMap(x => x.tabs.map(t => t.id));
  const had = new Set(ids()), wasActive = tabs.activeId(); // every tab this suite opens goes at the end
  const active = () => tabs.list().tabs.find(t => t.id === tabs.activeId());
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'front-chat', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, mode: 'paid' });
    settings.set('search', { engine: 'custom', custom: 'https://search.test/?q=%s' }); // a *.test name: never a real search engine
    if (!Wr.dockOpen) await S('epoch.chat.toggle()');
    const dwc = () => mainExports.windowOf(P0).dock.webContents, D = js => dwc().executeJavaScript(js, true);
    await until(() => !dwc().isLoading() && D(`typeof send === 'function' && typeof epochChat === 'object'`));
    // the composer as the owner uses it: type, then send (simple commands need no model)
    const say = async (text, { background = false } = {}) => {
      await D(`(() => { newChat(); S.provider = 'custom'; S.model = 'front-chat'; setBg(${background}); const t = document.getElementById('input'); t.value = ${JSON.stringify(text)}; send(); return true; })()`);
    };
    const lastReply = () => D(`(n => n ? { text: n.querySelector('.md').textContent, meta: n.querySelector('.meta').textContent, note: n.querySelector('.note')?.textContent || '' } : null)([...document.querySelectorAll('.msg.ai')].at(-1))`);
    const idle = async ({ keepEdits = true } = {}) => { await until(() => D('!S.busy && !S.live'), 15000); if (keepEdits) for (const p of [...mainExports.windowOf(P0).prompts.values()]) if (p.ask.kind === 'tab-edits') p.finish('keep'); };

    // ---- 1. simple commands: one direct action on the visible browser, no model call, no ghost, no extra tab ----
    const home = tabs.create(); // Reuse the space's fixed Home.
    opened.push(home);
    await until(() => active() && active().id === home && active().isHome);
    let n0 = wire.length, count = tabs.list().tabs.length;
    await say('open youtube');
    await idle();
    let a = await until(() => { const t = active(); return t && t.id !== home && /^https:\/\/youtube\.com\/$/.test(t.url) && t; }, 8000);
    let rep = await lastReply();
    check('6 "open youtube" in chat: one new active website tab from Home, no model call', !!a && wire.length === n0 && rep && rep.text === 'Opened youtube.com', { a, rep, calls: wire.length - n0 });
    check('6 …Home stays Home and no ghost tab is created', tabs.list().tabs.find(t => t.id === home).isHome && tabs.list().tabs.length === count + 1 && ghost.list().length === 0, { tabs: tabs.list().tabs.length, count });
    check('6 …the reply says it took no model call', /^instant · no model call$/.test(rep && rep.meta), rep);
    if (a) opened.push(a.id); count = tabs.list().tabs.length;
    await say('open youtube');
    await idle();
    rep = await lastReply();
    check('6 never the same page twice: "Already on youtube.com"', rep && rep.text === 'Already on youtube.com' && tabs.list().tabs.length === count, rep);
    const web = tabs.create({ url: BASE + '/next' }); opened.push(web);
    await loaded(web); count = tabs.list().tabs.length;
    await say('open youtube');
    await idle();
    a = await until(() => { const t = active(); return t && t.id !== web && /youtube\.com/.test(t.url) && t; });
    check('6 tab rule: from a web page a new visible tab opens and comes to the front; the page stays', !!a && tabs.list().tabs.length === count + 1
      && W(web).getURL() === BASE + '/next', { a, url: W(web).getURL() });
    if (a) opened.push(a.id);
    const fresh = tabs.create(); opened.push(fresh); count = tabs.list().tabs.length;
    await say('open github in a new tab');
    await idle();
    a = await until(() => { const t = active(); return t && t.id !== fresh && /github\.com/.test(t.url) && t; });
    check('6 "in a new tab" opens one even from the start page', !!a && tabs.list().tabs.length === count + 1 && tabs.list().tabs.find(t => t.id === fresh).isHome, a);
    if (a) opened.push(a.id);
    tabs.activate(web); await sleep(100);
    await say('search for niche documentaries');
    await idle();
    a = await until(() => { const t = active(); return t && t.url === 'https://search.test/?q=niche%20documentaries' && t; });
    check('6 "search for X" is one search with the profile\'s engine', !!a && a.id !== web, a || active());
    if (a) opened.push(a.id);
    n0 = wire.length;
    const d0 = await S(`epoch.agent.do('open github')`);
    check('6 /do "open github" is instant too', d0.ok && d0.instant === true && d0.summary === 'Opened github.com' && wire.length === n0, d0);
    if (d0.tabId) opened.push(d0.tabId);
    tabs.activate(web);
    const editOrder = ids();
    await say('open github in a new tab'); await idle({ keepEdits: false });
    const editCard = await until(() => [...mainExports.windowOf(P0).prompts.values()].find(p => p.ask.kind === 'tab-edits'));
    check('6 an instant tab open ends with one Keep/Undo card, safe Keep, in chat and the bar', !!editCard && editCard.ask.safe === 'keep' && editCard.ask.text === 'Opened 1 tab'
      && await until(() => D(`!!document.querySelector('[data-kind="tab-edits"]')`)) && await S(`document.getElementById('prompt').dataset.kind === 'tab-edits'`));
    if (editCard) { await sleep(550); await D(`document.querySelector('[data-kind="tab-edits"] button:last-child').click(); true`); }
    check('6 Undo on the mirrored chat card removes the opened tab and restores order', !!await until(() => JSON.stringify(ids()) === JSON.stringify(editOrder)));

    agent.setProvider(null);

    // ---- 2. the model's own loop on the front screen: live steps, Take over, the owner's hand pauses it ----
    tabs.activate(web); await sleep(100);
    script.push(tool('use_skill', { name: 'browsing' }), tool('skill_call', { skill: 'browsing', action: 'read_page', input: {} }),
      { ...tool('skill_call', { skill: 'browsing', action: 'read_page', input: {} }), hold: true,
        more: [tool('skill_call', { skill: 'browsing', action: 'read_page', input: {} })] }, { text: 'It is a short page.' });
    n0 = wire.length;
    await say('what does this page say about the next page?');
    await until(() => hold, 10000);
    const step = await until(() => D(`document.querySelector('.msg.ai .tool-step-current')?.textContent || null`));
    check('6 chat shows live steps above the answer', /^Read .* · 127\.0\.0\.1$/.test(step), step || await D(`({ live: S.live, tasks: S.tasks, last: S.messages.at(-1), html: [...document.querySelectorAll('.msg.ai')].at(-1)?.outerHTML.slice(0, 400) })`));
    check('6 the bar shows the same step, quietly', await until(async () => (await S(`document.querySelector('#working .wt').textContent`)) === 'Reading 127.0.0.1' && visible('#working')));
    check('6 front screen: no ghost tab, the visible tab is the one read', ghost.list().length === 0 && active().id === web && JSON.stringify(wire.at(-1)).includes(BASE + '/next'));
    const focusReply = await D("activeReply().id");
    await D("$('input').value='Leave the first draft here';newChat().then(()=>{ $('input').value='New draft'; return true; })");
    await S("epoch.chat.toggle()");
    await until(() => !Wr.dockOpen);
    await S("workingEl.click();true");
    check('415 Steer preserves a new unsent draft before changing conversations', !!await until(() => Wr.dockOpen && D(
      "!S.chatId && $('input').value==='New draft' && $('status').textContent.includes('current draft')")));
    await D("$('input').value='';true");
    await S("workingEl.click();true");
    check('415 Steer returns to the exact active chat and restores its own draft',
      !!await until(() => D("document.activeElement===$('input') && S.busy && activeReply()?.id===" + JSON.stringify(focusReply) +
        " && $('input').value==='Leave the first draft here'")) && !!hold && active().id===web);
    await D("$('input').value='';autosize();true");
    check('6 one Take over in the bar (no separate Pause / See)', await visible('#takeOver') && !await visible('#pause') && !await visible('#see')
      && await S(`document.querySelector('#takeOver').textContent`) === 'Take over');
    await S(`document.querySelector('#takeOver').click(); true`);
    const menu = await until(async () => (await visible('#takeOverMenu')) && S(`[...document.querySelectorAll('#takeOverMenu [role=menuitem] .n')].map(n => n.textContent)`));
    check('6 its menu: "Pause the agent" and "Show the agent what I do"', JSON.stringify(menu) === '["Pause the agent","Show the agent what I do"]', menu);
    const over = await until(() => Wr.overlayOpen && Wr.shellView.getBounds().height > Wr.barH);
    h.esc();
    check('6 the menu hangs over the page (overlay), Esc closes it', !!over && !!await until(async () => !await visible('#takeOverMenu') && !Wr.overlayOpen));
    // Page scripts, wheel, focus and tab switching are not the owner taking over.
    await W(web).executeJavaScript(`document.body.click(); window.scrollTo(0, 20); window.focus(); document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'a', bubbles:true})); true`);
    W(web).sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: -60 });
    await sleep(150);
    check('6 page events and a wheel do not pause the agent', takeover.list(P0).every(t => t.state === 'running'));
    W(web).sendInputEvent({ type: 'mouseDown', x: 200, y: 200, button: 'left', clickCount: 1 });
    W(web).sendInputEvent({ type: 'mouseUp', x: 200, y: 200, button: 'left', clickCount: 1 });
    const tv = await until(() => takeover.list(P0).find(t => t.state === 'paused' && t.auto), 6000);
    check('6 the owner\'s click in its tab pauses the agent (no tab switch)', !!tv && tv.owner === 'Epoch chat' && active().id === web, tv);
    release(); // the reply in flight arrives; its tool call is held
    const held = await until(() => D(`(n => n && { text: n.querySelector('p').textContent, button: n.querySelector('button').textContent })(document.querySelector('.msg.ai .held'))`));
    check('6 chat: "Paused · you’re driving" with Hand back right there', !!held && held.text === 'Paused · you’re driving' && held.button === 'Hand back', held);
    check('6 bar: the paused strip with Hand back', await until(async () => await visible('#takeover') && await visible('#handBack')
      && /^Paused · you’re driving · Epoch chat/.test(await S(`document.querySelector('#takeoverText').textContent`))));
    const before = wire.length;
    await sleep(600);
    check('6 nothing reaches the model while the owner drives', wire.length === before);
    await D(`document.querySelector('.msg.ai .held button').click(); true`);
    await idle();
    const resumed = JSON.stringify(wire.at(-1));
    check('6 Hand back from the chat: the agent gets the before/after summary and goes on', wire.length === before + 1 && resumed.includes('[hand-back]')
      && resumed.includes(takeover.NOT_RUN.slice(0, 20)) && (await lastReply()).text.includes('It is a short page.'), { calls: wire.length - before });
    const skipped = wire.at(-1).messages.filter(m => m.role === 'tool' && m.content.includes(takeover.NOT_RUN));
    check('371 taking over holds every action from the old reply', skipped.length === 2 && skipped[0].tool_call_id !== skipped[1].tool_call_id);
    // a mouse move or a ⌘ shortcut is never the owner taking over
    check('6 a mouse move or a ⌘ key is not a takeover', !takeover.onOwnerInput(web, { type: 'mouseMove' }, P0) && !takeover.onOwnerInput(web, { type: 'keyDown', modifiers: ['meta'] }, P0));

    // ---- 3. Background on: a ghost tab, Watch without pausing, a live thumbnail under the panel ----
    tabs.activate(web); await sleep(100);
    script.push(tool('use_skill', { name: 'browsing' }), tool('skill_call', { skill: 'browsing', action: 'read_page', input: {} }), { text: 'Read it in the background.', hold: true });
    await say('read this page', { background: true });
    await until(() => hold, 10000);
    const gl = ghost.list();
    const recordings = require('../replays'), store = recordings.of(P0);
    const chatRecording = await ghost.of(P0).get(gl[0].id).replayId();
    check('6 Background on: the chat works in a ghost tab; the visible tab is left alone', gl.length === 1 && gl[0].owner === 'Epoch chat' && gl[0].url === BASE + '/next'
      && active().id === web && W(web).getURL() === BASE + '/next', gl);
    check('6 the bar offers Watch for a background task', await until(() => visible('#watch')) && await S(`document.querySelector('#watch').textContent`) === 'Watch');
    await S(`document.querySelector('#watch').click(); true`);
    const peeked = await until(async () => (await S(`epoch.ghosts.list()`)).peek === gl[0].id);
    check('6 Watch shows the ghost live, without pausing it', peeked && takeover.list(P0).some(t => t.state === 'running' && t.ghosts.includes(gl[0].id))
      && await until(async () => (await S(`document.querySelector('#watch').textContent`)) === 'Stop watching'));
    await S(`document.querySelector('#watch').click(); true`);
    check('6 Stop watching hides it again', !!await until(async () => (await S(`epoch.ghosts.list()`)).peek === null &&
      await S("watchBtn.textContent==='Watch' && watchBtn.getAttribute('aria-pressed')==='false'")));
    // Two stored runs belong to an earlier result. A third, unrelated task
    // is live. A cold link must never request the default live frame.
    const previousReceipt = Wr.panelReplay, example = { runId:900001 }, related = [], reads = [];
    const originalFrame = store.frame;
    try {
      if (!await until(() => store.recorded(chatRecording))) throw Error('Missing live comparison frame');
      const live = (await store.list()).find(row => row.id === chatRecording);
      const jpeg = (await store.frame(live.id, live.frames[0].n)).split(',')[1];
      for (const step of ['First comparison', 'Return journey']) {
        const id = await store.start('Epoch agent');
        await store.append(id, jpeg, step); await store.end(id);
        await recordings.associate(P0, example, { replayId:() => id });
        related.push(id);
      }
      Wr.panelReplay = example;
      await S(`document.querySelector('#watch').click();true`);
      const watching = await until(async () => (await S('epoch.ghosts.list()')).peek === gl[0].id);
      store.frame = (id, n) => { reads.push(id); return originalFrame(id, n); };
      const opened = await S(`epoch.agent.replay(${example.runId})`);
      const wc = Wr.ghostView.webContents;
      await until(() => !wc.isLoading());
      const before = wc.getBackgroundThrottling();
      wc.setBackgroundThrottling(false);
      try {
        const scoped = await until(() => wc.executeJavaScript(`taskRecordings?.size === 2 &&
          !!players.get(selectedReplay)?.shown && document.querySelectorAll('#replayIndex button:not([hidden])').length === 2`));
        check('387 a cold replay opens only the linked tabs and never fetches the unrelated live task',
          opened.ok && !!scoped && reads.length === 1 && related.includes(reads[0]), { opened, count:reads.length, scoped });
        const afterWatch = (await S('epoch.ghosts.list()')).peek;
        const stillRunning = takeover.list(P0).some(t => t.state === 'running' && t.ghosts.includes(gl[0].id));
        check('387 entering a recording ends this window’s Watch without pausing its live task',
          watching && afterWatch === null && stillRunning, { watching, afterWatch, stillRunning });
        check('387 the snapshot shows the recorded step, with live controls and the empty timeline out of the way',
          await wc.executeJavaScript(`((p) => p?.controls.hidden && p.position.textContent === '1 frame' &&
            !document.getElementById('list').getClientRects().length && ['First comparison','Return journey'].includes(p.title.textContent) &&
            !document.getElementById('backToGhosts').hidden)(players.get(selectedReplay))`));
        check('387 the recording view needs no thumbnails for unrelated live tasks', Wr.ghostReplayOnly &&
          await wc.executeJavaScript("!!document.querySelector('#list li') && !document.querySelector('#list .has-thumb')"));
        check('387 return to live activity restarts previews and preserves its task and the last replay',
          await wc.executeJavaScript(`(() => {const prior=selectedReplay; document.getElementById('backToGhosts').click();
            return !taskRecordings && prior===selectedReplay && !!document.getElementById('list').getClientRects().length;})()`) &&
          !!await until(() => !Wr.ghostReplayOnly && wc.executeJavaScript("!!document.querySelector('#list .has-thumb')")));
      } finally { wc.setBackgroundThrottling(before); }
    } finally {
      store.frame = originalFrame; Wr.panelReplay = previousReceipt;
      if (Wr.ghostsOpen) await S('epoch.ghosts.open()');
    }
    await S('epoch.ghosts.open()');
    const GP = mainExports.windowOf(P0).ghostView.webContents; await until(() => !GP.isLoading());
    const G = js => GP.executeJavaScript(js, true);
    const thumb = await until(() => G(`(li => li && li.classList.contains('has-thumb') && li.querySelector('img').src.startsWith('data:image/jpeg'))(document.querySelector('#list li'))`), 10000);
    const view = () => ghost._views(P0).find(v => v.id === gl[0].id);
    check('6 the ghost card has a live thumbnail (never "No preview" while a page is loaded)', !!thumb && await G(`document.querySelector('#list li .nothumb').textContent`) !== 'No preview');
    const task = takeover.list(P0).find(t => t.ghosts.includes(gl[0].id));
    const steering = { taskId: task.id, ghostId: gl[0].id, text:'Only the direct trains' };
    check('341 live Epoch task has a title and an available Steer action', !!await until(() => G("document.querySelector('.goal')?.textContent==='read this page' && !document.querySelector('[data-act=steer]').hidden")));
    check('341 web and shell content cannot send notes through the ghost panel',
      (await h.invoke('ghosts:steer', W(web), steering)).error==='forbidden' && (await h.invoke('ghosts:steer', Wr.shellView.webContents, steering)).error==='forbidden');
    check('341 ghost steering refuses a stale task, an empty note and guessed pages',
      (await h.invoke('ghosts:steer', GP, { ...steering, taskId:'t99999' })).error==='not-found' &&
      (await h.invoke('ghosts:steer', GP, { ...steering, text:'   ' })).error==='bad-input' &&
      (await h.invoke('ghosts:steer', GP, { ...steering, ghostId:gl[0].id+1 })).error==='not-found');
    await G("document.querySelector('[data-act=options]').click();true");
    check('341 takeover opens with Pause as the default', await G("!document.querySelector('.seg').hidden && document.activeElement.matches('[data-mode=pause][aria-pressed=true]')"));
    GP.sendInputEvent({type:'keyDown', keyCode:'Down'}); GP.sendInputEvent({type:'keyUp', keyCode:'Down'});
    check('341 arrows only move focus until a takeover mode is chosen', !!await until(() => G("document.activeElement.matches('[data-mode=see][aria-pressed=false]')")));
    GP.sendInputEvent({type:'keyDown', keyCode:'Escape'}); GP.sendInputEvent({type:'keyUp', keyCode:'Escape'});
    check('341 Escape leaves the task running and closes just its options', !!await until(() => G("document.querySelector('.seg').hidden && document.activeElement.matches('[data-act=options]')")) && Wr.ghostsOpen);
    await G(`(() => { document.querySelector('[data-act=steer]').click(); const f=document.querySelector('.steer textarea');
      f.value=${JSON.stringify(steering.text)}; f.dispatchEvent(new Event('input'));
      for (const props of [{isComposing:true},{shiftKey:true}]) f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...props}));
      draw();return true; })()`);
    check('341 live refresh, composition and Shift+Enter keep the draft unsent', await G("document.activeElement===document.querySelector('.steer textarea') && document.activeElement.value==='Only the direct trains'") && !await D("S.messages.at(-1)?.steers?.length"));
    GP.sendInputEvent({type:'keyDown',keyCode:'Escape'}); GP.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    check('341 Escape keeps an editable unsent note on its own card', !!await until(() => G("document.querySelector('.steer').hidden && document.activeElement.textContent==='Edit note'")));
    await G("document.querySelector('[data-act=steer]').click();true");
    GP.sendInputEvent({type:'keyDown',keyCode:'Return'}); GP.sendInputEvent({type:'keyUp',keyCode:'Return'});
    check('341 Enter sends the correction once without taking over', !!await until(() => D("S.messages.at(-1)?.steers?.length===1 && S.messages.at(-1).steers[0].text==='Only the direct trains'")) &&
      takeover.list(P0).find(t=>t.id===task.id)?.state==='running' && await G("document.querySelector('.steer').hidden"));
    check('6 while the panel is on screen the ghost paints under it (shown, at the bottom of the window)', !!await until(() => { const v = view(); return v && v.revealed && v.view.getVisible() && Wr.win.contentView.children[0] === v.view; }));
    tabs.activate(web);
    check('6 recording keeps the ghost below an opaque native cover when the panel closes', !!await until(() => { const v = view(), children=Wr.win.contentView.children; return v && v.revealed && v.view.getVisible() && v.shield?.getVisible() && children.indexOf(v.shield)>children.indexOf(v.view) && children.indexOf(Wr.tabs.viewOf(Wr.tabs.activeId()))>children.indexOf(v.shield); }, 4000));
    // §423: on macOS only another web view can cover a web view; a plain View paints beneath all of them
    const shieldWc = view()?.shield?.webContents;
    check('423 the cover is a blank web view without scripts', !!shieldWc && !shieldWc.isDestroyed() && !!await until(() => shieldWc.getURL() === 'about:blank') && shieldWc.getLastWebPreferences?.().javascript === false);

    release();
    await idle();
    rep = await lastReply();
    check('6 the task ends: its one background tab closes with a one-line note', !!await until(() => ghost.list().length === 0) && rep.note === 'Closed 1 background tab', rep);
    check('423 the cover closes with its ghost', !!shieldWc && !!await until(() => shieldWc.isDestroyed()));
    check('341 matching chat receives the direction on its next model step', JSON.stringify(wire.at(-1).messages).includes('Owner, while you were working: Only the direct trains'));
    check('341 a closed ghost can no longer steer', (await h.invoke('ghosts:steer', GP, steering)).error==='not-found');

    // The result is the reference. The viewer alone can see recording IDs.
    const chatLink = await D(`({chatId:S.chatId, messageId:S.messages.at(-1).id})`);
    const saved = require('../chat-store').of(P0)._chats().find(c => c.id === chatLink.chatId).messages.at(-1);
    const oldThrottle = GP.getBackgroundThrottling();
    GP.setBackgroundThrottling(false);
    try {
      check('387 the completed reply offers its own recorded task without storing an id in the chat',
        !!chatRecording && store.recorded(chatRecording) && !JSON.stringify(saved).includes(chatRecording) && !('recordedTabs' in saved) &&
        await D(`!JSON.stringify(S.messages).includes(${JSON.stringify(chatRecording)}) && S.messages.at(-1).recordedTabs === 1 &&
          document.querySelector('.msg.ai .replay-result')?.textContent === 'Replay task'`));
      check('387 replay refuses pages, other surfaces and stale replies',
        (await h.invoke('chat:replay', W(web), chatLink)).error === 'forbidden' &&
        (await h.invoke('chat:replay', Wr.shellView.webContents, chatLink)).error === 'forbidden' &&
        (await h.invoke('chat:replay', dwc(), { ...chatLink, messageId:'missing' })).error === 'unavailable' && !Wr.ghostsOpen);
      await D(`document.querySelector('.msg.ai .replay-result')?.click();true`);
      check('387 the Chat link opens the exact recording and keeps the conversation beside it', !!await until(() =>
        Wr.ghostsOpen && Wr.dockOpen && G(`taskRecordings?.size === 1 && selectedReplay === ${JSON.stringify(chatRecording)} &&
          !!players.get(selectedReplay)?.shown && !document.getElementById('allReplays').hidden`)));
      if (Wr.ghostsOpen) await S('epoch.ghosts.open()');

      script.push({ text:'Reviewed the timetable.', hold:true });
      const read = S(`epoch.agent.do('Read the timetable and report its title', false, true)`);
      if (!await until(() => hold && ghost.list().length, 10000)) throw Error('Missing receipt task');
      const commandRecording = await ghost.of(P0).get(ghost.list()[0].id).replayId();
      await until(() => store.recorded(commandRecording));
      release();
      const result = await read;
      check('387 a successful /do receipt exposes a count, never a recording id', result.ok && result.receipt?.recordedTabs === 1 &&
        !JSON.stringify(result).includes(commandRecording) && !JSON.stringify(wire).includes(chatRecording), result);
      check('387 web, Chat and stale bar receipts cannot open a command replay',
        (await h.invoke('agent:replay', W(web), {runId:result.runId})).error === 'forbidden' &&
        (await h.invoke('agent:replay', dwc(), {runId:result.runId})).error === 'forbidden' &&
        (await S(`epoch.agent.replay(${result.runId - 1})`)).error === 'unavailable' && !Wr.ghostsOpen);
      await S(`agentOut.replaceChildren(receiptOf(${JSON.stringify(result.receipt)}));offerReplay(${JSON.stringify(result)});showPanel();
        agentOut.querySelector('.replay-result')?.click();true`);
      check('387 the receipt selects its own task, separate from the Chat recording', !!await until(() =>
        Wr.ghostsOpen && G(`taskRecordings?.size === 1 && selectedReplay === ${JSON.stringify(commandRecording)} &&
          !!players.get(selectedReplay)?.shown && replayRows.get(${JSON.stringify(chatRecording)})?.b.hidden`)) && await S('panel.hidden'));
      await G(`document.getElementById('allReplays').click();true`);
      check('387 All replays restores other recordings without losing the selected step', await G(
        `!taskRecordings && selectedReplay === ${JSON.stringify(commandRecording)} && !replayRows.get(${JSON.stringify(chatRecording)}).b.hidden`));
      await S('epoch.ghosts.open()');
      const standalone = tabs.openGhosts();
      opened.push(standalone); await loaded(standalone);
      const independent = js => W(standalone).executeJavaScript(js, true);
      try {
        const initial = await independent('({open:panelOpen, hidden:document.hidden, polling:!!replayTimer})');
        // The entire app is hidden for e2e. Simulate foreground visibility
        // for this tab alone and require its real visibilitychange to resume.
        if (initial.hidden) W(standalone).setBackgroundThrottling(false);
        check('387 epoch://ghosts opened as a tab can load recordings without a drawer event',
          !!await until(() => independent('panelOpen && !!players.get(selectedReplay)?.shown && !taskRecordings'), 4800),
          { initial, after:await independent('({open:panelOpen, hidden:document.hidden, polling:!!replayTimer, runs:replayRuns.length, players:players.size})') });
        await independent("window.drawerEvents=[]; api.on('ghosts:view', e=>window.drawerEvents.push(e));true");
        await S(`epoch.agent.replay(${result.runId})`);
        const selected = await until(() => G(`taskRecordings?.size === 1 && selectedReplay === ${JSON.stringify(commandRecording)}`));
        if (Wr.ghostsOpen) await S('epoch.ghosts.open()');
        check('387 opening and closing a linked result does not redirect or suspend a separate Ghost tab',
          selected && await independent('panelOpen && !taskRecordings && window.drawerEvents.length===0'));
        await independent("setTimeout(()=>document.getElementById('closeGhosts').click(),0);true");
        check('387 Close on a standalone Ghost tab closes just that tab',
          !!await until(() => !tabs.has(standalone), 1800) && !Wr.ghostsOpen && !GP.isDestroyed() && tabs.has(web));
      } finally { if (tabs.has(standalone)) tabs.close(standalone); }
    } finally {
      release();
      if (Wr.ghostsOpen) await S('epoch.ghosts.open()');
      GP.setBackgroundThrottling(oldThrottle);
      await S('closePanel();true');
    }

    const formTab = tabs.create({ url: 'http://127.0.0.1:' + server.address().port + '/approval' });
    opened.push(formTab); await loaded(formTab);
    // A tool-only reply arrives after the owner has already changed direction.
    script.push(tool('use_skill', { name: 'browsing' }), tool('skill_call', { skill: 'browsing', action: 'read_page', input: {} }),
      { ...tool('skill_call', { skill: 'browsing', action: 'navigate', input: { url: 'http://127.0.0.1:' + server.address().port + '/outdated' } }), hold: true },
      { text: 'Staying on the first page.' });
    await say('Read the sample page in the background', { background:true });
    if (!await until(() => hold && ghost.list().length, 10000)) throw Error('Missing first page');
    await S('epoch.ghosts.open()');
    const waitingModel = takeover.list(P0).find(t => t.ghosts.length);
    const steeredWhileLoading = await h.invoke('ghosts:steer', GP, { taskId:waitingModel.id, ghostId:waitingModel.ghosts[0], text:'Stay on this page' });
    await S('epoch.ghosts.open()');
    release(); await idle(); await until(() => !ghost.list().length);
    const newRequest = JSON.stringify(wire.at(-1).messages);
    check('371 a Ghost tab correction invalidates tool-only replies in flight', steeredWhileLoading.ok && !obsoleteVisits &&
      newRequest.includes('Owner, while you were working: Stay on this page') && !newRequest.includes('/outdated'), { obsoleteVisits });

    // A real, pending consent in the dock. The owner was typing a note
    // about the task in Ghost tabs when the provider requested an action.
    script.push(tool('use_skill', { name: 'browsing' }), tool('skill_call', { skill: 'browsing', action: 'read_page', input: {} }),
      { ...tool('skill_call', { skill: 'browsing', action: 'click', input: { text: 'Send' } }), hold: true },
      { text: 'Left the form alone.', hold: true });
    await say('Check the sample form in the background.\n' + 'Long form description. '.repeat(60), { background:true });
    if (!await until(() => hold && ghost.list().length, 10000)) throw Error('No background form');
    await S('epoch.ghosts.open()');
    if (!await until(() => G("!!document.querySelector('#list [data-act=steer]:not([hidden])')"))) throw Error('No Steer action');
    await G("document.querySelector('[data-act=steer]').click();const draft=document.querySelector('.steer textarea'); draft.value='Do not send'; draft.dispatchEvent(new Event('input'));true");
    release();
    const openCard = "document.querySelector('.chat-consent[data-answer=\"\"]')";
    if (!await until(() => D("!!" + openCard), 10000)) throw Error('No dock decision for Send');
    const approvalBounds = await D("(()=>{const log=$('log'),input=$('input'),card=" + openCard + ";" +
      "log.scrollTop=log.scrollHeight;input.value='Details. '.repeat(1800);autosize();" +
      "const visible = card.querySelector('.consent-no').getBoundingClientRect().bottom<=log.getBoundingClientRect().bottom+1;" +
      "const disabled=$('send').disabled && !$('stop').hidden && !$('reviewRequest').hidden;" +
      "log.scrollTop=0;input.value='Shorter';autosize();const stayed=log.scrollTop===0 && log.scrollHeight>log.clientHeight;" +
      "input.value='';autosize();log.scrollTop=log.scrollHeight;return {visible,disabled,stayed}})()");
    check('372 growing the docked composer preserves a visible approval or the earlier reading position', Object.values(approvalBounds).every(Boolean), approvalBounds);
    const waitingTask = takeover.list(P0).find(t => t.ghosts.length);
    const review = { taskId: waitingTask.id, ghostId: waitingTask.ghosts[0], review: waitingTask.review };
    const action = "document.querySelector('#list [data-act=review]:not([hidden])')";
    const shown = await until(() => G("!!" + action), 2200);
    check('367 Chat approval switches the card from Steer to Review without interrupting the draft', shown && !waitingTask.canSteer &&
      await G("document.querySelector('#list .attention .phase')?.textContent==='Approval' && document.querySelector('.steer [type=submit]').hidden && document.activeElement===draft && draft.value==='Do not send'"), {phase:await G("document.querySelector('#list .phase')?.textContent")});
    if (shown) {
      await G("draft.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));true");
      check('367 Enter neither sends the note nor follows the review link', Wr.ghostsOpen && !hold &&
        await G("document.activeElement===draft && draft.value==='Do not send'") &&
        !(await h.invoke('ghosts:steer', GP, { taskId:review.taskId, ghostId:review.ghostId, text:'Do not send' })).ok);
      check('367 a page, the bar, a stale request or an added answer cannot review', (await h.invoke('ghosts:review', W(formTab), review)).error==='forbidden' &&
        (await h.invoke('ghosts:review', Wr.shellView.webContents, review)).error==='forbidden' &&
        !(await h.invoke('ghosts:review', GP, {...review, review:review.review+1})).ok &&
        !(await h.invoke('ghosts:review', GP, {...review, yes:true})).ok && Wr.ghostsOpen);
      await G(action + ".click();true");
      check('367 Review returns to the original dock and focuses No without answering', !!await until(() =>
        !Wr.ghostsOpen && Wr.dockOpen && D("document.activeElement===" + openCard + "?.querySelector('.consent-no')")) && !hold);
    }
    if (Wr.ghostsOpen) await S('epoch.ghosts.open()');
    await D(openCard + ".querySelector('.consent-no').focus();true");
    await sleep(500);
    for (const type of ['keyDown', 'char', 'keyUp']) dwc().sendInputEvent({ type, keyCode: 'Return' });
    if (!await until(() => hold, 10000)) throw Error('Chat did not resume after the decline');
    await S('epoch.ghosts.open()');
    if (shown) {
      check('367 old requests expire while the task continues, without losing the note', !!await until(() =>
        G("!document.querySelector('.steer').hidden && !document.querySelector('.steer [type=submit]').hidden && document.querySelector('.steer textarea').value==='Do not send'")) &&
        !(await h.invoke('ghosts:review', GP, review)).ok && Wr.ghostsOpen);
    }
    await S('epoch.ghosts.open()');
    release(); await idle(); await until(() => !ghost.list().length);

    // The correction is still waiting for its first model step. Switch chats
    // with an otherwise empty composer, then stop the task from outside it.
    script.push({ text: 'Old plan', hold: true });
    await say('Start the sample task');
    if (!await until(() => hold && D('!!S.live'))) throw Error('Missing reply for the draft test');
    const original = await D('S.chatId');
    await D("$('input').value='Keep my direction';send()");
    if (!await until(() => D("document.querySelector('.steer-state')?.textContent==='Next step'"))) throw Error('Correction never queued');
    await D("newChat();$('input').value='Different topic';autosize();true");
    const stopped = await h.invoke('chat:stop', dwc(), { chatId:original });
    release();
    const returned = await until(() => D('drafts.has(' + JSON.stringify(original) + ')'), 2200);
    check('372 stopping another chat leaves the current draft alone', stopped.stopped && await D("!S.chatId && $('input').value==='Different topic'"));
    await D('openChat(' + JSON.stringify(original) + ')');
    check('372 unread correction returns to an empty composer after switching chats', !!returned &&
      await D("!S.busy && $('input').value==='Keep my direction' && !document.querySelector('.steer-state')"));
    const callsBefore = wire.length;
    await D("returnText(S.chatId, 'x'.repeat(16000));newChat();true");
    await D('openChat(' + JSON.stringify(original) + ')');
    await D('send()');
    check('372 an oversized combined draft survives switching intact and cannot be sent by mistake', wire.length === callsBefore &&
      await D("$('input').value==='x'.repeat(16000)+'\\nKeep my direction' && $('send').disabled && !$('messageLimit').hidden && $('messageLimit').textContent.includes('Shorten by')"));
    check('372 shortening the draft restores Send and clears the warning', await D(
      "$('input').value='x'.repeat(16001);autosize();const oneOver=$('messageLimit').textContent==='Shorten by 1 character to send';" +
      "$('input').value='Keep my direction';autosize();oneOver && $('messageLimit').hidden && !$('send').disabled"));

    // ---- 4. the agent asks first: ghosts only after the owner's Yes; then "Keep these tabs" ----
    tabs.activate(web); await sleep(100);
    script.push(tool('use_skill', { name: 'browsing' }), tool('skill_call', { skill: 'browsing', action: 'use_background', input: { reason: 'compare two lists at once' } }),
      tool('skill_call', { skill: 'browsing', action: 'new_tab', input: { url: BASE + '/next?a' } }), tool('skill_call', { skill: 'browsing', action: 'new_tab', input: { url: BASE + '/next?b' } }),
      { text: 'Both lists are open.' });
    count = tabs.list().tabs.length;
    await say('compare the two documentary lists');
    // Chat permission asks are Yes cards inside the reply (§104); only a trusted key press or click answers them.
    const askCard = await until(() => D(`(c => c && { q: c.querySelector('.chat-consent-question').textContent, r: c.querySelector('.chat-consent-reason')?.textContent })(document.querySelector('.chat-consent:not([data-answer="Yes"]):not([data-answer="No"])'))`), 10000);
    check('6 the agent asks first: "Work in background tabs?" as a Yes card in the reply', !!askCard && askCard.q === 'Work in background tabs?' && askCard.r === 'compare two lists at once', askCard);
    check('6 no ghost before the owner answers', ghost.list().length === 0);
    await D(`document.querySelector('.chat-consent:not([data-answer="Yes"]):not([data-answer="No"]) .consent-yes').focus(); true`);
    for (const type of ['keyDown', 'char', 'keyUp']) dwc().sendInputEvent({ type, keyCode: 'Return' });
    const keep = await until(() => D(`(c => c && c.dataset.kind === 'ghosts' && c.querySelector('p').textContent)(document.querySelector('.prompt-card'))`), 10000);
    check('6 after Yes the agent works in background tabs (two ghosts, no new visible tab)', !!keep && ghost.list().length === 2 && ghost.list().every(g => g.owner === 'Epoch chat')
      && tabs.list().tabs.length === count, { keep, ghosts: ghost.list().length });
    check('6 when it ends with several pages open it offers "Keep these tabs"', /^2 background tabs · 127\.0\.0\.1$/.test(keep) && await D(`[...document.querySelectorAll('.prompt-card button')].map(b => b.textContent).join('|')`) === 'Keep these tabs|Close them', keep);
    await sleep(550);
    await D(`[...document.querySelectorAll('.prompt-card button')].find(b => b.textContent === 'Keep these tabs').click(); true`);
    const kept = await until(() => ghost.list().length === 0 && tabs.list().tabs.filter(t => /\/next\?(a|b)$/.test(t.url)));
    check('6 Keep these tabs: they become normal tabs', !!kept && kept.length === 2, kept);
    for (const t of kept || []) opened.push(t.id);

    // ---- 6. with pass D1's split view: the chat tab focused beside a page; the agent acts on that page and the pair stays ----
    const beside = tabs.create({ url: BASE + '/next?beside' }); opened.push(beside); await loaded(beside);
    const chatTab = tabs.openChat(); opened.push(chatTab);
    const cwc = tabs.wcOf(chatTab); await until(() => !cwc.isLoading() && cwc.executeJavaScript(`typeof send === 'function' && typeof setBg === 'function'`, true));
    tabs.split(chatTab, beside, { focus: 'left' }); count = tabs.list().tabs.length; n0 = wire.length;
    await cwc.executeJavaScript(`(() => { newChat(); S.provider = 'custom'; S.model = 'front-chat'; setBg(false); const t = document.getElementById('input'); t.value = ${JSON.stringify(`go to ${BASE.replace(/^https?:\/\//, '')}/next?moved here`)}; send(); return true; })()`, true);
    const moved = await until(() => tabs.list().tabs.find(t => t.id === beside && t.url === BASE + '/next?moved'), 8000);
    const pair = tabs.splitOf(chatTab);
    check('6 split view: from the chat tab beside a page, an instant command acts on that page, the split stays', !!moved && wire.length === n0
      && tabs.list().tabs.length === count && !!pair && pair.left === chatTab && pair.right === beside && tabs.activeId() === chatTab,
      { url: moved && moved.url, pair, active: tabs.activeId(), tabs: tabs.list().tabs.length - count });
    tabs.unsplit(chatTab);

    // Two tasks can coexist in one profile. The owner chooses a single
    // recipient in the bar even if another task pauses or ends mid-edit.
    const first = takeover.task({profile:P0,owner:'Epoch chat',label:'Compare trains'});
    const second = takeover.task({profile:P0,owner:'Rail planner',ownerKind:'mcp',label:'Read terms'});
    try {
      await until(() => S("!runningTask.hidden && runningTask.options.length===2"));
      await S("takeOverBtn.click();runningTask.value=" + JSON.stringify(second.id) + ";pauseBtn.click();true");
      check('341 the bar pauses only the selected task', !!await until(() => second.state()==='paused') && first.state()==='running');
      await until(() => S('handTaskId===' + JSON.stringify(second.id)));
      await S("handNote.value='Check return fares';true");
      takeover.pause(P0, {taskId:first.id});
      const a = first.checkpoint(), b = second.checkpoint();
      check('341 a new pause cannot replace an active hand-back draft', !!await until(() => S("!pausedTask.hidden && pausedTask.value===" + JSON.stringify(second.id) + " && handNote.value==='Check return fares'")));
      check('341 an untargeted note cannot go to both agents', (await S("epoch.takeover.handBack({note:'No recipient'})")).error==='ambiguous' && second.state()==='paused' && first.state()==='paused');
      const select = id => S("pausedTask.value=" + JSON.stringify(id) + ";pausedTask.dispatchEvent(new Event('change'));handNote.value");
      check('341 switching targets keeps the other note out of the box', await select(first.id)==='');
      await S("handNote.value='Only direct services';true");
      check('341 returning restores the correct note', await select(second.id)==='Check return fares');
      await S("handBackBtn.click();true");
      const answer = await Promise.race([b,sleep(3000)]);
      check('341 the outside task sees only its own note', answer?.text.includes('Check return fares') && !answer.text.includes('Only direct services') && first.state()==='paused');
      check('341 the remaining note stays put across the async reply', !!await until(()=>S("pausedTask.hidden && !handBackBtn.disabled && handNote.value==='Only direct services'")));
      await S("handBackBtn.click();true");
      const last = await Promise.race([a,sleep(3000)]);
      check('341 the first task gets only its own note', last?.text.includes('Only direct services') && !last.text.includes('Check return fares'));
    } finally { first.end(); second.end(); }

    // ---- 5. nothing defaults to swarm mode (it is not built); ghosts stay for plugins, widgets, /watch, MCP, price lookups ----
    check('6 no setting defaults to a swarm', !/swarm/i.test(JSON.stringify(settings.all())));
    const outside = ghost.open({ owner: 'outside', ownerKind: 'mcp' }), plugin = ghost.open({ owner: 'Dashboard widgets', ownerKind: 'agent' });
    check('6 outside agents and widgets still open ghost tabs directly', ghost.list().length === 2);
    outside.close(); plugin.close();
  } catch (e) { check('pass 6 checks ran to the end', false, e.stack); }
  finally {
    release();
    for (const t of takeover.list(P0)) takeover.stop(P0, t.id);
    for (const p of [...mainExports.windowOf(P0).prompts.values()]) if (['background', 'ghosts', 'tab-edits'].includes(p.ask.kind)) p.finish(p.ask.safe);
    agent.setGhost(savedGhosts);
    settings.set('ai', savedAI); settings.set('search', savedSearch);
    for (const id of new Set([...opened, ...ids()])) if (!had.has(id)) { try { tabs.close(id); } catch {} }
    if (wasActive != null) tabs.activate(wasActive);
    if (mainExports.windowOf(P0).dockOpen) await S('epoch.chat.toggle()');
    await new Promise(r => server.close(r));
  }
};
