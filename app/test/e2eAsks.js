// Permission review regressions: real focus/IPC and DOM, injected notifications and local fixtures only.
'use strict';
const http = require('node:http'), { EventEmitter } = require('node:events');
module.exports = async ({ S, check, until, sleep, tabs, W, loaded, P0, mainExports }) => {
  const agent = require('../agent'), takeover = require('../takeover'), settings = require('../settings-store').of(P0);
  const wasDockOpen = mainExports.dockOpen();
  const saved = settings.get('agentSites'), active = tabs.activeId(), Wr = mainExports.windowOf(P0), notices = [];
  let id, release, run, browser, ghost;
  class FakeNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options = options; notices.push(this); }
    show() { this.shown = true; }
    close() { this.closed = true; }
  }
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><title>Ask fixture</title>
      <form aria-label="the sign-up form"><label>Email <input type="email" name="email"></label><label>Phone <input type="tel" name="phone"></label><button>Submit</button></form>
      <form role="search"><input type="search" aria-label="Search"><button>Search now</button></form>
      <form role="search" id="named"><label>Find <input type="search" name="q"></label><button>Find</button></form>
      <button type="button" onclick="window.details++">Details</button><script>window.details = 0;</script>
      <script>window.submits = 0; document.addEventListener('submit', e => { e.preventDefault(); window.submits++; });</script>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const start = async () => {
    let turn = 0; release = null;
    agent.setProvider({ name: 'permission-fixture', available: () => true, complete: async () => {
      if (!turn++) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'fill', name: 'type', input: { into: 'Email', text: 'fixture@example.test' } }] };
      await new Promise(r => { release = r; });
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] };
    } });
    await S(`window.__askEvents = []; window.__askOff = epoch.on('agent:confirm', req => {
      __askEvents.push(req);
      if (!req.settled && !req.focus) { window.__earlyAt = performance.now() - pendingAt; document.querySelector('#allow').click(); }
    }); true`);
    run = S(`epoch.agent.do('fill the email field, use this tab')`);
    await until(() => Wr.pending.size === 1 && S(`pending !== null && !document.querySelector('#confirm').hidden`));
    check('asks Yes click within 400 ms is ignored', await S(`__earlyAt < 400 && pending !== null`) && Wr.pending.size === 1);
    check('asks form card names personal kinds without values', await S(`document.querySelector('#confirmWhat').textContent.includes('Includes your email and phone.') && !document.querySelector('#confirmWhat').textContent.includes('fixture@example.test')`));
  };
  const finish = async () => { await until(() => !!release); release(); const result = await run; run = null; await S(`__askOff(); true`); return result; };
  try {
    settings.set('agentSites', { neverOpen: [], alwaysAsk: [] });
    mainExports.setTestNotification(FakeNotification);
    id = tabs.create({ url }); await loaded(id);
    // A refused read is not permission to send that page's URL, title or error.
    const refused = tabs.create({ url:url+'login/fixture-id?opaque_token=fixture-01234#fixture-hash' });
    try {
      await loaded(refused);
      const sent = [];
      agent.setProvider({ name:'privacy-check', available:()=>true, complete:async req=>{
        sent.push(JSON.stringify(req.messages));
        return {stop_reason:'end_turn',content:[{type:'text',text:'No page content.'}]};
      } });
      const answer = await S("epoch.agent.ask('What is available?')");
      check('356 /ask leaves refused addresses, query strings, titles and body out of the model request',
        answer.ok && sent.length===1 && sent[0].includes('Page 1 could not be read.') &&
        !/127\.0\.0\.1|fixture-id|opaque_token|fixture-01234|fixture-hash|Ask fixture|Show orders|Search now/.test(sent[0]));
    } finally { tabs.close(refused); tabs.activate(id); agent.setProvider(null); }
    // A focused, visible window without putting one on the owner's screen: test windows stay hidden, so focus is
    // stubbed and what main asks of the window and the bar (show, focus) is recorded instead of read back from the OS.
    const raised = [], barFocus = [], sw = Wr.shellView.webContents;
    for (const k of ['show', 'restore', 'focus']) Wr.win[k] = () => { raised.push(k); };
    sw.focus = () => { barFocus.push(Date.now()); return Object.getPrototypeOf(sw).focus.call(sw); };
    Wr.win.isFocused = () => true; Wr.win.isVisible = () => true; Wr.win.emit('focus');
    W(id).focus();
    await start();
    check('asks focused window gives the bar keyboard focus', barFocus.length > 0 && !W(id).isFocused(), barFocus.length);
    await sleep(450);
    for (const type of ['keyDown', 'keyUp']) Wr.shellView.webContents.sendInputEvent({ type, keyCode: 'Return' });
    await until(() => !!release && Wr.pending.size === 0 && S('pending === null'));
    check('asks Enter answers through main pending and shell settled without pausing the task', takeover.list(P0).some(t => t.state === 'running')
      && await W(id).executeJavaScript(`document.querySelector('input[type=email]').value === 'fixture@example.test' && window.submits === 0`)
      && await S(`__askEvents.some(req => req.settled)`));
    check('asks Enter run completes after answering', (await finish()).ok);

    await start();
    Wr.win.emit('blur'); // deterministic blur with a fake notification; no real OS notification
    await until(() => notices.some(n => n.shown && !n.closed));
    const native = notices.find(n => n.shown && !n.closed), questionId = [...Wr.pending.keys()][0];
    const focused0 = barFocus.length; raised.length = 0;
    native.emit('click');
    check('asks notification body focuses No in the bar', !!await until(() => S(`document.activeElement.id === 'deny'`)) && barFocus.length > focused0
      && ['restore', 'show', 'focus'].every(k => raised.includes(k)), raised);
    native.emit('action', { actionIndex: 0 });
    await until(() => Wr.pending.size === 0 && S('pending === null'));
    check('asks main notification answer removes pending and sends settled to the shell', native.closed && await S(`__askEvents.some(req => req.id === ${JSON.stringify(questionId)} && req.settled)`));
    check('asks notification run completes', (await finish()).ok);

    const requests = [];
    let releaseStep;
    agent.setProvider({ name: 'steer-fixture', available: () => true, complete: async req => {
      requests.push(JSON.stringify(req.messages));
      if (requests.length === 1) await new Promise(resolve => { releaseStep = resolve; });
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fixture summary' }] };
    } });
    let returned = 0;
    const other = takeover.task({profile:P0,owner:'Epoch chat',label:'Earlier background task',
      onSteer:()=>{ throw Error('A focus request cannot send a note'); }});
    other.linkComposer('chat', () => { returned++; return true; });
    try {
      await S("agent('do','Compare fixture shapes');true");
      await until(() => !!releaseStep);
      const current = takeover.list(P0).find(t => t.label==='Compare fixture shapes');
      check('341 Pause in a /do panel belongs to its task even when Chat started first',
        !!current && !!await until(() => S('!agentPauseBtn.hidden && panelTaskId === '+JSON.stringify(current.id))));
      await S('workingEl.click();true');
      check('415 two running tasks offer a specific destination', !!await until(() => S(
        "!takeOverMenu.hidden && !runningTask.hidden && document.activeElement===runningTask && " +
        "workingEl.getAttribute('aria-controls')===takeOverMenu.id && workingEl.getAttribute('aria-expanded')==='true'")));
      check('415 a choice that changes during a press cannot open the next task', await S(
        'focusTask.dispatchEvent(new PointerEvent("pointerdown"));runningTask.value=' + JSON.stringify(other.id) +
        ';runningTask.dispatchEvent(new Event("change"));focusTask.dispatchEvent(new MouseEvent("click",{detail:1}));' +
        '!takeOverMenu.hidden && focusTask.textContent==="Steer in Chat"') && returned===0);
      await S('focusTask.click();true');
      check('415 choosing another task returns only to that composer', !!await until(() => returned===1) &&
        await S("takeOverMenu.hidden && workingEl.getAttribute('aria-expanded')==='false'") &&
        requests.length===1 && takeover.list(P0).every(t=>t.state==='running'));
      takeover.pause(P0, {taskId:other.id});
      await until(() => S('handTaskId === '+JSON.stringify(other.id)));
      check('341 pausing another Epoch task leaves the panel and draft open', await S('!panel.hidden && !agentPauseBtn.hidden'));
    } finally { other.end(); }
    await until(() => S("!workingEl.disabled && !workingEl.hidden && workingEl.querySelector('.task-action').textContent==='Steer'"));
    await S("agentFollowInput.value='Keep this draft';closePanel();workingEl.click();true");
    check('415 Steer reopens the original /do field without sending', !!await until(() => S(
      "!panel.hidden && document.activeElement===agentFollowInput && agentFollowInput.value==='Keep this draft'")) && requests.length===1);
    check('322 /do field visible during work', await S("!agentFollow.hidden && agentBusy"));
    check('340 /do says Steer and keeps the full task in view', await S(
      'agentSubmit.textContent==="Steer" && agentQ.textContent.includes("Compare fixture shapes") && agentFollowInput.tagName==="TEXTAREA"'));
    check('340 IME and Shift+Enter do not steer', await S(`(() => {
      agentFollowInput.value='A draft in progress';
      for (const opts of [{isComposing:true},{shiftKey:true}]) {
        agentFollowInput.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...opts}));
      }
      return agentFollowInput.value==='A draft in progress' && !agentLog.querySelector('.owner');
    })()`));
    await S("agentFollowInput.value='Compare circles';agentFollow.requestSubmit();true");
    await until(() => S("agentLog.textContent.includes('Compare circles')"));
    releaseStep(); await until(() => S('!agentBusy'));
    check('322 /do steering reaches the model', requests[1]?.includes('Owner, while you were working: Compare circles'));
    await S("agentFollowInput.value='Compare squares';agentFollow.requestSubmit();true");
    await until(async () => requests.length >= 3 && await S('!agentBusy'));
    check('322 /do follow-up includes the earlier exchange', requests[2]?.includes('Fixture summary') && requests[2]?.includes('Compare fixture shapes') && await S("agentPast.textContent.includes('Fixture summary')"));

    for (const kind of ['ask', 'tldr']) {
      requests.length = 0; releaseStep = null;
      await S("agent(" + JSON.stringify(kind) + ",'Describe the fixture');true");
      await until(() => !!releaseStep);
      await S("agentFollowInput.value='Do not send me';agentFollow.requestSubmit();true");
      check('340 /' + kind + ' shows the queue in its own row', await S(
        'agentSubmit.textContent==="Queue" && !agentQueue.hidden && agentQueue.querySelector(".draft").textContent==="Do not send me"'));
      check('340 /' + kind + ' can remove a queued prompt', await S(
        'agentQueue.querySelector(".remove").click(); agentQueue.hidden && !pendingFollow.length'));
      await S("agentFollowInput.value='Count';agentFollow.requestSubmit();true");
      check('340 /' + kind + ' edit takes the prompt off the queue', await S(
        'agentQueue.querySelector(".edit").click(); agentQueue.hidden && agentFollowInput.value==="Count" && document.activeElement===agentFollowInput'));
      await S("agentFollowInput.value+=' the shapes';agentFollowInput.dispatchEvent(new Event('input'));agentSubmit.click();true");
      releaseStep();
      check('322 /' + kind + ' queues Enter during the answer', !!await until(async () => requests.length === 2 && await S('!agentBusy')) && requests[1]?.includes('Count the shapes') && requests[1]?.includes('Fixture summary'));
      check('340 /' + kind + ' removed prompt never sent, and no stale queue', !requests.some(s => s.includes('Do not send me')) &&
        await S('agentQueue.hidden && agentSubmit.textContent==="Send" && !document.getElementById("agentEarlier").hidden'));
    }
    let sawNote = false, calls = 0, heldSecond = false;
    agent.setProvider({ name: 'confirm-steer-fixture', available: () => true, complete: async req => {
      if (!calls++) return { stop_reason: 'tool_use', content: [
        { type: 'tool_use', id: 'submit', name: 'click', input: { text: 'Submit' } },
        { type: 'tool_use', id: 'old-details', name: 'click', input: { text: 'Details' } }
      ] };
      sawNote = JSON.stringify(req.messages.at(-1)).includes('Owner, while you were working: Leave the form alone');
      heldSecond = req.messages.at(-1).content.some(b => b.tool_use_id === 'old-details' && /not run.*correction/i.test(b.content));
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done' }] };
    } });
    await S("agent('do','Inspect the fixture form');agentFollowInput.value='Leave the form alone';agentFollowInput.focus();true");
    await until(() => Wr.pending.size === 1);
    check('340 steering spells out the effect on the pending request', !!await until(() => S('agentSubmit.textContent==="Decline & steer"')));
    check('A note for the previous panel task cannot affect this approval', (await S("epoch.agent.steer('Old correction',agentTurn-1)")).error==='not-running' && Wr.pending.size===1);
    await sleep(450);
    check('An incoming approval leaves the steering field focused', await S("document.activeElement===agentFollowInput && agentFollowInput.value==='Leave the form alone'"));
    for (const type of ['keyDown', 'char', 'keyUp']) Wr.shellView.webContents.sendInputEvent({ type, keyCode: 'Return' });
    check('322 /do note declines the pending card', !!await until(async () => sawNote && !Wr.pending.size && await S('!agentBusy')) && await W(id).executeJavaScript('window.submits') === 0);
    check('371 declining and steering skips the rest of the original /do batch', heldSecond && await W(id).executeJavaScript('window.details===0'));
    // Review must return to the exact decision without taking it.
    const savedGhost = agent.setGhost(null);
    try {
      calls = 0; heldSecond = false;
      await S("agent('do','Inspect the fixture form in the background');true");
      if (!await until(() => Wr.pending.size === 1, 12000)) throw Error('Background approval did not appear');
      const request = [...Wr.pending.keys()][0];
      await S('epoch.ghosts.open()');
      const wc = Wr.ghostView.webContents, G = code => wc.executeJavaScript(code);
      const row = () => G("document.querySelector('#list li .phase')?.textContent");
      await until(() => !wc.isLoading() && row());
      const review = "document.querySelector('#list [data-act=review]:not([hidden])')";
      const listed = await until(() => G("!!" + review), 2200);
      check('367 /do ghost counts a pending approval as waiting and offers Review', listed &&
        await G("document.querySelector('#list .attention .phase')?.textContent==='Approval' && document.querySelector('[data-act=steer]').hidden"), { phase: await row() });
      if (listed) {
        await G(review + ".click();true");
        check('367 /do Review focuses No on that request and does not answer it',
          !!await until(() => !Wr.ghostsOpen && S("document.activeElement===document.getElementById('deny') && !panel.hidden")) &&
          Wr.pending.has(request) && calls === 1);
        let other;
        try {
          if (!mainExports.newWindow(P0, () => {}).ok) throw Error('No second window for Review');
          other = mainExports.windowOf(P0); await other.shellReady;
          const bar = code => other.shellView.webContents.executeJavaScript(code);
          if (!await until(() => bar("!workingEl.disabled && workingEl.querySelector('.task-action').textContent==='Review'"))) throw Error('No toolbar review');
          await S("agentFollowInput.focus();true");
          await bar("workingEl.click();true");
          check('415 toolbar Review returns to No in the owning window without answering',
            !!await until(() => mainExports.windowOf(P0) === Wr && S("document.activeElement===document.getElementById('deny')")) &&
            Wr.pending.has(request) && !other.pending.size && calls === 1);
          await other.shellView.webContents.executeJavaScript('epoch.ghosts.open()');
          const second = other.ghostView.webContents;
          if (!await until(() => !second.isLoading() && second.executeJavaScript('!!' + review))) throw Error('Approval missing from second window');
          await second.executeJavaScript(review + '.click();true');
          check('367 Review from a second window focuses the one that owns the approval',
            !!await until(() => mainExports.windowOf(P0) === Wr && S("document.activeElement===document.getElementById('deny')")) &&
            Wr.pending.has(request) && !other.pending.size && calls === 1);
        } finally {
          if (other && other !== Wr && !other.win.isDestroyed()) other.win.close();
          await until(() => mainExports.windowOf(P0) === Wr);
        }
      }
      if (Wr.ghostsOpen) await S('epoch.ghosts.open()');
      await S("agentFollowInput.value='Leave the form alone';agentFollow.requestSubmit();true");
      check('367 declining from the original panel settles only that task', !!await until(() => !Wr.pending.size && S('!agentBusy')) &&
        await W(id).executeJavaScript('window.submits') === 0);
      check('371 a correction after Review also skips later background actions', heldSecond);
    } finally { agent.setGhost(savedGhost); }
    let questions = 0;
    browser = agent.browserTools({ profile: P0, goal: 'use this tab', confirm: async () => { questions++; return true; }, onStop() {} });
    await browser.call('type', { into: 'Search', text: 'socks' });
    await browser.call('click', { text: 'Search now' });
    check('asks search form submit needs no action question', questions === 0 && await W(id).executeJavaScript('window.submits === 1'));
    await browser.call('click', { text: 'Find' }); // the field's label shares the button's name: the button is clicked
    check('asks a button wins over a label with the same name', await W(id).executeJavaScript('window.submits === 2'));
    await browser.close(); browser = null;

    browser = agent.browserTools({ profile: P0, goal: 'use this tab', confirm: async () => true, onStop() {} });
    ghost = require('../ghost').of(P0).open({ owner: 'Permission fixture', ownerKind: 'mcp' });
    await ghost.navigate(url);
    settings.set('agentSites.neverOpen', ['127.0.0.1']);
    for (const [name, input] of [['read_page', {}], ['click', { text: 'Search now' }], ['type', { into: 'Search', text: 'socks' }]]) {
      let error = ''; try { await browser.call(name, input); } catch (e) { error = e.message; }
      check('asks Never open blocks current-page ' + name, /Never open/.test(error));
    }
    for (const [name, action] of [['navigate', () => ghost.navigate(url)], ['read', () => ghost.read()], ['type', () => ghost.type('Search', 'socks')]]) {
      let error = ''; try { await action(); } catch (e) { error = e.message; }
      check('asks Never open blocks outside-agent ghost ' + name, /Never open/.test(error));
    }
    settings.set('agentSites.neverOpen', []); await browser.close(); browser = null; ghost.close(); ghost = null;

    // Chat-origin action cards use the same safe keyboard focus and arm time.
    await S(`window.__promptOff = epoch.on('prompt:ask', p => { if (p.kind === 'action') { window.__promptEarly = performance.now() - promptAt; promptChoices.querySelector('[data-choice=yes]').click(); } }); true`);
    let choice;
    const prompt = mainExports.promptIn(P0, { kind: 'action', origin: 'Epoch chat', text: 'Fill the form?', choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], safe: 'no' }).then(x => { choice = x; });
    await until(() => S(`shownPrompt?.kind === 'action'`));
    check('asks chat card ignores an immediate Yes', await S(`__promptEarly < 400 && !shownPrompt.answered`) && choice === undefined);
    await sleep(550);
    for (const type of ['keyDown', 'char', 'keyUp']) Wr.shellView.webContents.sendInputEvent({ type, keyCode: 'Return' }); // char: Enter activates the focused button
    await Promise.race([prompt, sleep(3000)]);
    check('asks chat card Enter answers after arming', choice === 'yes');
    await S(`__promptOff(); true`);
    if (!Wr.dockOpen) await S('epoch.chat.toggle()');
    const D = code => Wr.dock.webContents.executeJavaScript(code, true);
    await until(() => !Wr.dock.webContents.isLoading() && D(`typeof api !== 'undefined'`));
    await D(`window.__cardOff = api.on('prompt:ask', p => { if (p.kind === 'action') { window.__earlyChat = true; document.querySelector('[data-prompt="' + p.id + '"] button').click(); } }); true`);
    choice = undefined;
    const mirrored = mainExports.promptIn(P0, { kind: 'action', origin: 'Epoch chat', text: 'Fill the form?\nFill a form on example.test', choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], safe: 'no' }).then(x => { choice = x; });
    await until(() => D(`window.__earlyChat === true`));
    check('asks mirrored chat card ignores an immediate Yes and retains the reason', choice === undefined && await D(`document.querySelector('[data-kind=action] p').textContent.includes('Fill a form on example.test')`));
    await sleep(550); await D(`document.querySelector('[data-kind=action] button').click(); true`);
    await mirrored;
    check('asks mirrored chat card answers after arming and settles the bar', choice === 'yes' && !!await until(() => S('shownPrompt === null')));
    await D(`__cardOff(); true`);
  } finally {
    if (run) { if (release) release(); await S('epoch.agent.stop()'); await run.catch(() => {}); }
    if (!wasDockOpen && Wr.dockOpen) await S('epoch.chat.toggle()');
    for (const k of ['isFocused', 'isVisible', 'show', 'restore', 'focus']) delete Wr.win[k];
    delete Wr.shellView.webContents.focus;
    ghost?.close(); await browser?.close(); mainExports.setTestNotification(null); agent.setProvider(null); settings.set('agentSites', saved);
    if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(active)) tabs.activate(active);
    server.close();
  }
};
