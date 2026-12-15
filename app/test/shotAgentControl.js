// Renderer fixtures for the same task in the shell, chat and Ghost tabs. Only loopback pages.
// No model call, no accepted action and no capture of anything outside the disposable window.
'use strict';
module.exports = async ({ p, profile, tabs, web, url, shell, S, until, overlay, setDock, dockView, setGhosts, ghostView,
  loaded, fit, unfit, shoot, sleep, settle, dir, files }) => {
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme;
  const ghost = require('../ghost').of(profile), takeover = require('../takeover');
  const ghosts = [], tasks = [], snaps = async (label, views) => { await sleep(settle + 130); await shoot(p + 'control-' + label, views); };
  const draft = 'Focus on the morning departures and leave the booking open.';
  const goal = 'Compare the first three trains from Lisbon to Porto tomorrow';
  const capture = async (wc, label, width, height, y = 0) => {
    const { data } = await wc.debugger.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y,width,height,scale:1}});
    const file = require('node:path').join(dir,p+'control-'+label+'.png');
    require('node:fs').writeFileSync(file, Buffer.from(data,'base64')); files.push(file);
  };
  const chat = async (wc, form, mode) => {
    const run = script => wc.executeJavaScript(script);
    await until('chat controls', () => !wc.isLoading() && run("typeof renderLog === 'function' && typeof newChat === 'function'"));
    await run('newChat().then(() => true)');
    await sleep(settle);
    const reply = { id: 'r1', role: 'assistant', text: 'I found three services. The first direct train leaves at 07:30.',
      at: Date.now(), streaming: true, model: 'epoch-demo', toolSteps: [{ kind: 'read', title: 'Journey planner', host: 'rail.example', state: 'running' }],
      stepSymbols: require('../data/chat-steps-symbols.json'), steers: [{ text: 'Direct trains only, please.', at: 23, order: 0 }] };
    if (form === 'approval') reply.consentCards = [{ id: 'dccccccc-cccc-cccc-cccc-cccccccccccc', origin: 'rail.example',
      question: 'Click “Reserve” on rail.example?', reason: 'This will hold the selected seats.', tainted: true, at: reply.text.length, order: 1, answer: null }];
    else reply.steers.push({ text: 'Include the fare for two.', order: 1 });
    await run('S.chatId="cccccccccccccccc"; S.messages=[{id:"u1",role:"user",text:' + JSON.stringify(goal) +
      ',at:Date.now()},' + JSON.stringify(reply) + ']; S.live={chatId:S.chatId,messageId:"r1"}; $("title").textContent="Lisbon to Porto";' +
      'S.chats=[{id:S.chatId,title:$("title").textContent,at:Date.now(),usd:0,streaming:true}]; renderList();' +
      'setBusy(true); renderLog(); $("input").value=' + JSON.stringify(form === 'approval' ? draft : '') + '; autosize(); $("input").focus(); true');
    await snaps(mode + '-' + form, form === 'approval' ? [dockView()] : []);
    if (form === 'approval') {
      const sample = 'Compare these fares for two. Leave the reservation open.\n' +
        Array.from({length:400}, (_, i) => 'Service ' + (i + 1) + ' · Porto · Standard · €' + (21 + i % 8) + ' · Direct').join('\n');
      await run('$("input").value=' + JSON.stringify(sample.slice(0, 16042)) + '; autosize(); $("input").scrollTop=0; true');
      await snaps(mode + '-limit', [dockView()]);
    }
    await run(`(() => {
      S.live = null; S.chats[0].streaming = false;
      const m = S.messages.at(-1);
      Object.assign(m, { streaming:false, steers:[m.steers[0]], consentCards:[], recordedTabs:2,
        text:'I found three services. The first direct train leaves at 07:30. Two tickets cost €48.', note:'Closed 2 background tabs' });
      m.toolSteps[0].state='done'; $("input").value=''; setBusy(false); autosize(); renderList(); renderLog(); return true;
    })()`);
    await snaps(mode + (form === 'approval' ? '-dock-result' : '-result'), form === 'approval' ? [dockView()] : []);
    if (form === 'approval') {
      await run(`$('input').value = 'Compare these with the return fares'; autosize();
        startAttachment('picker', 'Preparing selection…'); $('input').focus(); true`);
      await snaps(mode + '-preparing', [dockView()]);
      if (!await run(`$('cancelAttachment').click(); $('attachmentWait').hidden && document.activeElement === $('input') &&
        $('input').value === 'Compare these with the return fares'`)) throw Error('Cancel lost the draft');
      await run(`attachFile(new File(['SUNDAY · Porto → Lisbon\\n\\nTwo adults, returning after 17:00.\\nDirect service preferred.\\n\\n17:15   €52\\n18:05   €49\\n19:20   €44'], 'Return fares.txt', { type:'text/plain' })).then(() => true)`);
      await snaps(mode + '-file', [dockView()]);
      await run(`$('selectionChip').querySelector('.attachment-open').click(); true`);
      await until('local file preview', () => run(`$('attachmentPreview').open && !$('previewWords').hidden`));
      await snaps(mode + '-file-preview', [dockView()]);
      await run(`$('previewDone').click(); true`);
    }
    await run('newChat().then(() => true)');
  };
  const original = web;
  let tab, dwc, gwc;
  try {
    web = tabs.create({url:url+'d1/rail'});
    await loaded(web, url+'d1/rail');
    tabs.activate(web);
    await S('closePanel(); closeList(); true');
    for (const mode of ['dark','light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await sleep(settle);
      await S('panel.dataset.kind="do"; agentQ.textContent=' + JSON.stringify(goal) +
        '; agentLog.replaceChildren(); agentOut.replaceChildren(); agentFollow.hidden=false; setBusy(true); showPanel(); true');
      const sample = {id:'t4000',ownerKind:'agent',owner:'Epoch agent',label:goal,state:'running',step:'Checking fares',returnTo:'bar'};
      await S('panelTaskId="t4000";setTasks(['+JSON.stringify(sample)+']);true');
      await overlay(true);
      for (const text of ['Reading rail.example', 'Comparing departures', 'Checking fares']) shell.send('agent:log', {kind:'tool', text});
      await S('agentFollowInput.value=' + JSON.stringify(draft) + ';agentFollowInput.dispatchEvent(new Event("input")); agentFollowInput.focus();true');
      await snaps(mode + '-steer');
      shell.send('agent:confirm', {id:'control-1', action:'click',target:'Reserve',reason:'This will hold the selected seats on rail.example.'});
      await until('action', () => S('!!pending && !confirmEl.hidden'));
      await S('setTasks(['+JSON.stringify({...sample,review:1,reviewIn:'bar'})+']);true');
      await snaps(mode + '-confirm');
      shell.send('agent:confirm', {id:'control-1',settled:true});
      await until('settled', () => S('!pending'));
      await S('panelTaskId=null;setTasks([]);panel.dataset.kind="ask"; agentQ.textContent="What is the first direct service?"; agentLog.replaceChildren(); setBusy(true);' +
        'agentFollowInput.value="What about the last train home?";agentFollow.requestSubmit();true');
      await snaps(mode + '-queue');
      await S(`(() => {
        pendingFollow.length=0; showFollowQueue(); panel.dataset.kind='do'; setBusy(false); agentFollowInput.value='';
        agentQ.textContent='Compare two direct trains to Porto'; agentLog.replaceChildren();
        const receipt={recordedTabs:2,sites:['rail.example'],typed:0,allowed:1,declined:0};
        agentOut.replaceChildren(el('div','answer','The 07:30 is €3 cheaper per person than the 09:45.'),receiptOf(receipt));
        offerReplay({runId:81,receipt}); showPanel(); return true;
      })()`);
      await snaps(mode + '-receipt');
      await S('closePanel();true');
      shell.send('prompt:ask', { id: 'rail', kind: 'permission', origin:'rail.example', text:'Allow notifications?\nTrain and platform updates can appear when this tab is closed.',
        choices:[{id:'allow',label:'Allow'},{id:'block',label:'Block'},{id:'later',label:'Not now'}],safe:'later' });
      shell.send('prompt:ask', { id: 'other', kind: 'permission', origin: 'news.example', text: 'Allow notifications?',
        choices:[{id:'allow',label:'Allow'},{id:'later',label:'Not now'}],safe:'later' });
      await until('request', () => S('shownPrompt?.id==="rail" && prompts.length===2'));
      await snaps(mode+'-request');
      for (const id of ['other','rail']) shell.send('prompt:settled', {id});
      await until('dismissed', () => S('!shownPrompt'));
      await overlay(false);
      tab = tabs.openChat(); await loaded(tab);
      const full = tabs.wcOf(tab);
      await fit(full, tabs.viewOf(tab).getBounds()); await chat(full,'chat',mode); await unfit(full);
      tabs.close(tab); tab = null; tabs.activate(web);
      setDock(true); dwc = dockView().webContents;
      await until('dock', () => !dwc.isLoading() && dwc.executeJavaScript("typeof newChat === 'function'"));
      await fit(dwc, dockView().getBounds()); await chat(dwc,'approval',mode); await unfit(dwc);
      setDock(false);
    }
    plugins.configure({theme:'dot-dark'});
    for (const [i, owner] of ['Epoch chat','Rail planner','Epoch agent'].entries()) {
      const g = ghost.open({ owner, ownerKind: i===1 ? 'mcp' : 'agent', isolated:i===1, taskCount:0 });
      ghosts.push(g);
      await g.navigate(url + 'd1/' + ['rail','return','refunds'][i]);
      if (i === 0) g.report('Read the timetable');
      const task = takeover.task({profile,owner,ownerKind:i===1?'mcp':'agent',label:[goal,'Check the last train back','Read the refund conditions'][i],
        tabs:()=>[g],onSteer:()=>({ok:true})});
      if (i !== 1) task.linkComposer(i === 0 ? 'chat' : 'bar', () => false);
      tasks.push(task);
      const message = ['Comparing direct trains', 'Reading return times', 'Checking fares'][i];
      task.step(message); g.report(message); g.setCost(.0042*(i+1));
    }
    // Stage both kinds of pause without handing a site or any input to an agent.
    const active=takeover.list(profile), states=active.map(t=>t.id===tasks[1].id?{...t,state:'paused',why:'verification',reason:'Complete verification'}:
      t.id===tasks[2].id?{...t,state:'paused',mode:'pause'}:t);
    await S('setTasks('+JSON.stringify(active)+');workingEl.click();true');
    await overlay(true);
    await snaps('choose-task');
    await S('closeTakeOverMenu();true');
    await fit(shell,{width:410,height:520});
    try {
      await S('setTasks('+JSON.stringify([active[0]])+');true');
      await sleep(settle);
      await capture(shell,'return-compact',410,80);
      await S('setBusy(true);setTasks('+JSON.stringify(active.map((t,i) => i === 2 ? {...t,review:2,reviewIn:'bar'} : t))+');workingEl.click();true');
      await sleep(settle);
      await capture(shell,'choose-compact',410,300);
      const bounds = await S(`[cmd, workingEl, watchBtn, takeOverBtn, stopBtn, takeOverMenu, runningTask, focusTask].map(el=>{
        const r=el.getBoundingClientRect();return [el.id,Math.round(r.left),Math.round(r.right),Math.round(r.width)];
      })`);
      if (bounds[0][3]<60 || bounds.some(([,left,right,width])=>left<0 || right>410 || !width))
        throw Error('Clipped task controls '+JSON.stringify(bounds));
    } finally {
      await S('setBusy(false);true');
      await shell.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    }
    await S('closeTakeOverMenu();setTasks('+JSON.stringify(states)+');handNote.value="Check the change fee too.";handNote.focus();true');
    await overlay(false);
    await snaps('hand-back');
    // At the minimum supported window size, also check a surfaced task
    // with an explicit cap increase and both tab ownership choices.
    const capped=states.map(t=>t.id===tasks[2].id?{...t,surfaced:true,why:'steps'}:t);
    await fit(shell,{width:760,height:480});
    try {
      await S('setTasks('+JSON.stringify(capped)+');true');
      await sleep(settle);
      const fits=await S(`[pausedTask, handNote, keepTabBtn, handBackBtn, stopBtn].every(e=>!e.hidden &&
        e.getBoundingClientRect().right<=innerWidth && e.getBoundingClientRect().width>36)`);
      if (!fits || !await S('handNote.offsetWidth>=150 && handBackBtn.scrollHeight<=handBackBtn.offsetHeight'))
        throw Error('Clipped task actions on a 760px window');
      await capture(shell,'hand-compact',760,80);
      await S('setTasks('+JSON.stringify(capped.map(t=>t.why==='steps'?{...t,mode:'see'}:t))+');true');
      await sleep(settle);
      if (!await S('tkText.scrollWidth<=tkText.offsetWidth && pausedTask.offsetWidth>=120 && handBackBtn.getBoundingClientRect().right<stopBtn.getBoundingClientRect().left'))
        throw Error('Clipped task picker or recording status');
      await capture(shell,'hand-showing',760,80);
    } finally { await shell.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); }
    await S('setTasks('+JSON.stringify(active)+');true');
    setGhosts(true); const gv=ghostView(); gwc=gv.webContents;
    await until('ghost previews', () => !gwc.isLoading() && gwc.executeJavaScript("document.querySelectorAll('#list li.has-thumb').length===3"),15000);
    await fit(gwc,gv.getBounds());
    const replayId = await ghosts[0].replayId();
    await gwc.executeJavaScript(`showReplay(${JSON.stringify(replayId)})`);
    await gwc.executeJavaScript('document.activeElement?.blur(); window.scrollTo(0,0); true');
    const stage = 'ghosts[2].shownAs=7; setTasks('+JSON.stringify(states)+'); true';
    await gwc.executeJavaScript(stage);
    await snaps('ghosts',[gv]);
    await gwc.executeJavaScript('(()=>{const form=document.querySelector(".steer"); document.querySelector("[data-act=steer]").click(); '+
      'const input=form.querySelector("textarea");input.value="Only show direct trains before midday.";input.dispatchEvent(new Event("input"));return true})()');
    await snaps('ghost-steer',[gv]);
    const approval = 'setTasks(' + JSON.stringify(states.map((t,i) => i ? t : {...t,canSteer:false,review:1,reviewIn:'chat'})) + ');true';
    await gwc.executeJavaScript(approval);
    await snaps('ghost-review-draft',[gv]);
    await gwc.executeJavaScript(stage);
    await gwc.executeJavaScript('document.querySelector("[data-act=cancel-steer]").click();document.querySelector("[data-act=options]").click();true');
    await snaps('ghost-options',[gv]);
    plugins.configure({theme:'dot-light'}); await sleep(settle);
    await gwc.executeJavaScript('document.querySelector("[data-act=options]").click();'+stage);
    await snaps('ghost-light',[gv]);
    await gwc.executeJavaScript('document.getElementById("waiting").click();true');
    await snaps('ghost-waiting',[gv]);
    await gwc.executeJavaScript(approval);
    await snaps('ghost-review',[gv]);
    await gwc.executeJavaScript('document.getElementById("waiting").click();'+stage);
    for (const width of [720,490,390]) {
      await fit(gwc,{width,height:750});
      const clipped = await gwc.executeJavaScript(`document.documentElement.scrollWidth>innerWidth ||
        [...document.querySelectorAll('button, textarea, input')].some(b=>b.getClientRects().length && b.getBoundingClientRect().right>innerWidth+1)`);
      if (clipped) throw Error('Clipped Ghost tab controls at ' + width);
    }
    await capture(gwc,'ghost-narrow',390,750);
    await gwc.executeJavaScript(approval);
    await capture(gwc,'ghost-review-narrow',390,750);
    ghosts[0].report('Compare three direct departures');
    await until('recorded train steps', async () => (await require('../replays').of(profile).list())
      .some(r => r.id === replayId && r.frames.some(f => f.step === 'Compare three direct departures')));
    const stored = require('../replays').of(profile), ids = [];
    for (const [i, name] of ['Compare direct trains to Porto', 'Check the last train back'].entries()) {
      const live = await ghosts[i].replayId();
      const row = (await stored.list()).find(r=>r.id===live);
      const data = (await stored.frame(live,row.frames.at(-1).n)).split(',')[1];
      const archived = await stored.start('Epoch chat');
      await stored.append(archived,data,name);
      await stored.end(archived); ids.push(archived);
    }
    for (const [mode, width, height] of [['light',390,750], ['light',1080,732], ['dark',1280,800], ['dark',720,760]]) {
      plugins.configure({ theme: 'dot-' + mode }); await sleep(settle);
      await fit(gwc, { width, height });
      await gwc.executeJavaScript(stage);
      await gwc.executeJavaScript(`showReplay(${JSON.stringify(replayId)})`);
      await until('the selected train replay', () => gwc.executeJavaScript(`
        players.size === 1 && !!players.get(${JSON.stringify(replayId)})?.shown &&
        document.querySelectorAll('#replayIndex .live').length >= 3 && !!document.querySelector('.replay-steps button')`));
      await gwc.executeJavaScript("document.activeElement?.blur();document.getElementById('replays').scrollIntoView({block:'start'});true");
      await sleep(settle);
      if (await gwc.executeJavaScript("document.documentElement.scrollWidth>innerWidth || [...document.querySelectorAll('button,input,select,img')].some(el=>el.getClientRects().length && el.getBoundingClientRect().right>innerWidth+1)")) throw Error('Clipped replay controls at ' + width);
      await capture(gwc, 'replay-' + mode + '-' + width, width, height, await gwc.executeJavaScript('scrollY'));
      if (width === 390 || width === 1280) {
        await until('inspect current frame', () => gwc.executeJavaScript(`!players.get(${JSON.stringify(replayId)}).inspect.disabled`));
        await gwc.executeJavaScript(`players.get(${JSON.stringify(replayId)}).inspect.click();true`);
        await sleep(settle);
        const fitFrame = await gwc.executeJavaScript(`({open: viewer.open, image: viewer.querySelector('img')?.naturalWidth,
          width: viewer.clientWidth, content: viewer.scrollWidth, height: viewer.clientHeight,
          right: document.getElementById('inspectClose').getBoundingClientRect().right})`);
        if (!fitFrame.open || !fitFrame.image || fitFrame.content > fitFrame.width || fitFrame.right > width || fitFrame.height > height)
          throw Error('Frame did not fit at ' + width + ' ' + JSON.stringify(fitFrame));
        await capture(gwc, 'inspect-' + mode + '-' + width, width, height, await gwc.executeJavaScript('scrollY'));
        if (width === 390) {
          await gwc.executeJavaScript("document.getElementById('inspectZoom').click();true");
          await sleep(settle);
          await capture(gwc, 'detail-' + mode + '-' + width, width, height, await gwc.executeJavaScript('scrollY'));
        }
        await gwc.executeJavaScript("document.getElementById('inspectClose').click();true");
        await gwc.executeJavaScript(`refreshReplays(true,{ids:new Set(${JSON.stringify(ids)})})`);
        await until('two linked recordings',()=>gwc.executeJavaScript(`
          document.querySelectorAll('#replayIndex button:not([hidden])').length===2 &&
          !document.getElementById('allReplays').hidden && !!players.get(selectedReplay)?.shown`));
        await gwc.executeJavaScript("document.activeElement?.blur();document.getElementById('replays').scrollIntoView({block:'start'});true");
        await sleep(settle);
        if (await gwc.executeJavaScript(`document.documentElement.scrollWidth>innerWidth ||
          document.getElementById('list').getClientRects().length || document.querySelector('.replay-controls').getClientRects().length ||
          [...document.querySelectorAll('button,input,select,img')].some(el=>el.getClientRects().length && el.getBoundingClientRect().right>innerWidth+1)`))
          throw Error('Clipped or distracting task controls at '+width);
        await capture(gwc,'linked-'+mode+'-'+width,width,height,await gwc.executeJavaScript('scrollY'));
      }
    }
    const listReplays = stored.list;
    try {
      stored.list = async () => { throw Error('Fixture list unavailable'); };
      await fit(gwc, { width: 390, height: 600 });
      await gwc.executeJavaScript('refreshReplays(true)');
      await gwc.executeJavaScript("document.getElementById('retryReplays').focus(); true");
      await sleep(settle);
      await capture(gwc,'replay-retry',390,600,await gwc.executeJavaScript('scrollY'));
    } finally { stored.list = listReplays; }
    await unfit(gwc); setGhosts(false);
  } finally {
    if (tab && tabs.has(tab)) tabs.close(tab);
    for(const t of tasks)t.end();
    for(const g of ghosts)g.close();
    setGhosts(false); setDock(false);
    if (web !== original && tabs.has(web)) tabs.close(web);
    if (tabs.has(original)) tabs.activate(original);
    await S('clearConfirm();setBusy(false);closePanel();true');
    plugins.configure({theme});
  }
};

// Three views of the same fictitious journey. Distinct content makes a swapped
// or stale thumbnail apparent without sending any requests to a real website.
function trains(title, label, colour, rows) {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><style>
    html{background:#f9f8f2;color:#182f2e;font:16px/1.5 -apple-system,sans-serif}
    body{margin:0} header{background:${colour};color:white;padding:2.6vw 10vw 4vw}
    b{letter-spacing:.13em;font-size:13px}h1{font:4.7vw/1.1 Georgia;margin:.75em 0 .28em}
    main{width:80%;margin:1.75vw auto}article{display:flex;align-items:center;gap:4vw;border-bottom:1px solid #ccd3ce;padding:1.6vw 0}
    strong{font-size:clamp(16px,2.1vw,30px);font-variant-numeric:tabular-nums}span{margin-left:auto;font-weight:600}
    </style><header><b>WESTBOUND &nbsp; / &nbsp; RAIL</b><h1>${title}</h1>${label}</header>
    <main>${rows.map(([a,b,c])=>`<article><strong>${a}</strong>${b}<span>${c}</span></article>`).join('')}</main>`;
}
module.exports.pages={
  '/d1/rail':trains('Lisbon → Porto','Tomorrow morning · Outbound','#195448',
    [['07:30 – 09:55','Direct · 2h 25m','€24'],['08:00 – 10:50','1 change · 2h 50m','€21'],['09:45 – 12:10','Direct · 2h 25m','€27']]),
  '/d1/return':trains('Porto → Lisbon','Tomorrow evening · Return','#344764',
    [['17:15 – 19:45','Direct · 2h 30m','€19'],['18:30 – 21:05','Direct · 2h 35m','€24'],['19:10 – 21:50','1 change · 2h 40m','€17']]),
  '/d1/refunds':trains('Fares and refunds','Before departure · Fare conditions','#743725',
    [['Standard','Changes up to 24 hours before travel','€5 fee'],['Flex','Change or cancel up to 1 hour before travel','No fee']])
};
