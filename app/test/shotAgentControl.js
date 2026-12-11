// Renderer fixtures for the same task in the shell, chat and Ghost tabs. Only loopback pages.
// No model call, no accepted action and no capture of anything outside the disposable window.
'use strict';
module.exports = async ({ p, profile, tabs, web, url, shell, S, until, overlay, setDock, dockView, setGhosts, ghostView,
  loaded, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme;
  const ghost = require('../ghost').of(profile), takeover = require('../takeover');
  const ghosts = [], tasks = [], snaps = async (label, views) => { await sleep(settle + 130); await shoot(p + 'control-' + label, views); };
  const draft = 'Focus on the morning departures and leave the booking open.';
  const goal = 'Compare the first three trains from Lisbon to Porto tomorrow';
  const chat = async (wc, form, mode) => {
    const run = script => wc.executeJavaScript(script);
    await until('chat controls', () => !wc.isLoading() && run("typeof renderLog === 'function' && typeof newChat === 'function'"));
    await run('newChat().then(() => true)');
    await sleep(settle);
    const reply = { id: 'r1', role: 'assistant', text: 'I found three services. The earliest leaves at 07:30 and needs one change.',
      at: Date.now(), streaming: true, model: 'dot-demo', toolSteps: [{ kind: 'read', title: 'Journey planner', host: 'rail.example', state: 'running' }],
      stepSymbols: require('../data/chat-steps-symbols.json'), steers: [{ text: 'Direct trains only, please.', at: 23, order: 0 }] };
    if (form === 'approval') reply.consentCards = [{ id: 'dccccccc-cccc-cccc-cccc-cccccccccccc', origin: 'rail.example',
      question: 'Click “Reserve” on rail.example?', reason: 'This will hold the selected seats.', tainted: true, at: reply.text.length, order: 1, answer: null }];
    else reply.steers.push({ text: 'Include the fare for two.', order: 1 });
    await run('S.chatId="cccccccccccccccc"; S.messages=[{id:"u1",role:"user",text:' + JSON.stringify(goal) +
      ',at:Date.now()},' + JSON.stringify(reply) + ']; S.live={chatId:S.chatId,messageId:"r1"}; $("title").textContent="Lisbon to Porto";' +
      'setBusy(true); renderLog(); $("input").value=' + JSON.stringify(form === 'approval' ? draft : '') + '; autosize(); $("input").focus(); true');
    await snaps(mode + '-' + form, form === 'approval' ? [dockView()] : []);
    await run('newChat().then(() => true)');
  };
  let tab, dwc, gwc;
  try {
    tabs.activate(web);
    await S('closePanel(); closeList(); true');
    for (const mode of ['dark','light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await sleep(settle);
      await S('panel.dataset.kind="do"; agentQ.textContent=' + JSON.stringify(goal) +
        '; agentLog.replaceChildren(); agentOut.replaceChildren(); agentFollow.hidden=false; setBusy(true); showPanel(); true');
      await overlay(true);
      for (const text of ['Reading rail.example', 'Comparing departures', 'Checking fares']) shell.send('agent:log', {kind:'tool', text});
      await S('agentFollowInput.value=' + JSON.stringify(draft) + ';agentFollowInput.dispatchEvent(new Event("input")); agentFollowInput.focus();true');
      await snaps(mode + '-steer');
      shell.send('agent:confirm', {id:'control-1', action:'click',target:'Reserve',reason:'This will hold the selected seats on rail.example.'});
      await until('action', () => S('!!pending && !confirmEl.hidden'));
      await snaps(mode + '-confirm');
      shell.send('agent:confirm', {id:'control-1',settled:true});
      await until('settled', () => S('!pending'));
      await S('panel.dataset.kind="ask"; agentQ.textContent="What is the first direct service?"; agentLog.replaceChildren(); setBusy(true);' +
        'agentFollowInput.value="What about the last train home?";agentFollow.requestSubmit();true');
      await snaps(mode + '-queue');
      await S('pendingFollow.length=0; showFollowQueue();setBusy(false);closePanel();true');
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
    for (const [i, owner] of ['Dot chat','Rail planner','Dot agent'].entries()) {
      const g = ghost.open({ owner, ownerKind: i===1 ? 'mcp' : 'agent', isolated:i===1, taskCount:0 });
      ghosts.push(g);
      await g.navigate(url + '?service=' + i);
      const task = takeover.task({profile,owner,label:[goal,'Check the last train back','Read the refund conditions'][i],tabs:()=>[g]});
      tasks.push(task);
      const message = ['Comparing direct trains', 'Reading return times', 'Checking fares'][i];
      task.step(message); g.report(message); g.setCost(.0042*(i+1));
    }
    setGhosts(true); const gv=ghostView(); gwc=gv.webContents;
    await until('ghost previews', () => !gwc.isLoading() && gwc.executeJavaScript("document.querySelectorAll('#list li.has-thumb').length===3"),15000);
    await fit(gwc,gv.getBounds());
    // Stage both kinds of pause without handing a site or any input to an agent.
    const states=takeover.list(profile).map(t=>t.id===tasks[1].id?{...t,state:'paused',why:'verification',reason:'Complete verification'}:
      t.id===tasks[2].id?{...t,state:'paused',mode:'pause'}:t);
    await gwc.executeJavaScript('ghosts[2].shownAs=7; setTasks('+JSON.stringify(states)+'); true');
    await snaps('ghosts',[gv]);
    await unfit(gwc); setGhosts(false);
  } finally {
    if (tab && tabs.has(tab)) tabs.close(tab);
    for(const t of tasks)t.end();
    for(const g of ghosts)g.close();
    setGhosts(false); setDock(false);
    await S('clearConfirm();setBusy(false);closePanel();true');
    plugins.configure({theme});
  }
};
