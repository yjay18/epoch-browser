// Hidden owner panel checks with the same local fake agent used by the routines suite.
'use strict';
module.exports = async ({ S, check, until, loaded, P0, mainExports, invoke }) => {
  const W = mainExports.windowOf(P0), tabs = W.tabs, R = require('../routines'), store = R.of(P0), settings = require('../settings-store').of(P0), agent = require('../agent');
  const saved = { sidebar: settings.get('sidebar'), ai: settings.get('ai'), background: settings.get('backgroundAgent') }, active = tabs.activeId(), wasGhosts = W.ghostsOpen, wasDock = W.dockOpen;
  const ghosts = agent.setGhost(null), ids = []; let settingsId;
  const fixture = require('../schedules-chat').draft({ name: 'W6 panel fixture', goal: 'Summarize the fixture', trigger: { kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' }, caps: { spend: 0, daily: 0 } });
  try {
    settings.set('backgroundAgent', { enabled: true }); settings.set('ai', { ...saved.ai, mode: 'free' });
    const r = store.save(fixture); ids.push(r.id);
    agent.setProvider({ name: 'w6-panel-fixture', available: () => true, complete: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fixture reviewed' }], usage: { inTokens: 10, outTokens: 10 } }) });
    await S("run('/schedules')");
    await until(() => W.schedulesView && !W.schedulesView.webContents.isLoading());
    const wc = W.schedulesView.webContents, D = js => wc.executeJavaScript(js), row = '#scheduleList [data-id="' + r.id + '"]';
    const open = () => D(`document.querySelector(${JSON.stringify(row + ' button')}).click();true`);
    await until(() => D("!!window.EpochSchedules && document.getElementById('scheduleList').textContent.includes('W6 panel fixture')"));
    check('W6 Schedules panel opens with the saved schedule and dot pin', W.panelId === '$schedules' && !!await until(() => W.sidebarView.webContents.executeJavaScript("document.querySelector('#schedulesOpen svg circle') !== null")));
    await open();
    await D("document.querySelector('#routineTriggers select').value='daily';document.querySelector('#routineTriggers select').dispatchEvent(new Event('change'));document.querySelector('#routineTriggers [data-key=time]').value='10:30';true");
    check('W6 Schedules panel refuses an untested save', await D("document.getElementById('routineSave').disabled") && !(await invoke('routines:save', wc, { value: { ...fixture, name: 'Untested panel' } })).ok);
    await D("document.getElementById('routineTest').click();true"); await until(() => D("!document.getElementById('routineSave').disabled"), 30000);
    await D("document.getElementById('routineSave').click();true"); await until(() => store.get(r.id).triggers[0].time === '10:30' && D("document.getElementById('scheduleStatus').textContent === 'Schedule saved'"));
    check('W6 Schedules panel edits and saves the shared trigger', store.get(r.id).triggers[0].kind === 'daily');
    const scroller = "document.getElementById('scheduleLimits').open=true;[...document.querySelectorAll('body *:not(textarea)')].every(n => !['auto','scroll'].includes(getComputedStyle(n).overflowY)) && document.documentElement.scrollWidth <= document.documentElement.clientWidth";
    check('W6 Schedules panel has one scroller and nothing wider than the panel (§164)', await D(scroller), await D("({scrollers:[...document.querySelectorAll('body *:not(textarea)')].filter(n => ['auto','scroll'].includes(getComputedStyle(n).overflowY)).map(n => n.tagName+'#'+n.id+'.'+n.className).slice(0,8), sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth})"));
    await D("document.getElementById('scheduleBack').click();true");
    await D(`document.querySelector(${JSON.stringify(row + ' input')}).click();true`); await until(() => store.get(r.id).paused);
    check('W6 Schedules panel switches a schedule off', !!await until(() => D(`!document.querySelector(${JSON.stringify(row + ' input')}).checked && document.getElementById('scheduleList').textContent.includes('Paused')`)));
    const menu = () => D(`document.querySelector(${JSON.stringify(row + ' .schedule-more')}).click();!document.getElementById('scheduleMenu').hidden`);
    check('W6 Schedules row menu opens on its first item (§164)', await menu() && await D("document.activeElement.id === 'scheduleRunNow'"));
    await D("document.getElementById('scheduleRunNow').click();true");
    const count = store.state.runs.length;
    check('W6 Schedules panel Run now asks first', await D("!document.getElementById('scheduleConfirm').hidden && document.getElementById('scheduleQuestion').textContent.startsWith('Run') && document.activeElement.id === 'scheduleCancel'") && store.state.runs.length === count);
    await D("document.getElementById('scheduleAccept').click();true"); await until(() => D("document.getElementById('scheduleStatus').textContent.includes('test mode')"));
    check('W6 Schedules panel test mode cannot run or notify', store.state.runs.length === count);
    await menu(); await D("document.getElementById('scheduleDelete').click();true");
    check('W6 Schedules panel Delete asks first', !!store.get(r.id) && await D("!document.getElementById('scheduleConfirm').hidden && document.getElementById('scheduleQuestion').textContent.startsWith('Delete')"));
    await D("document.getElementById('scheduleCancel').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    check('W6 Schedules panel Escape cancels Delete and restores its trigger', !!store.get(r.id) && await D("document.getElementById('scheduleConfirm').hidden && document.activeElement.classList.contains('schedule-more')"));
    await D("document.getElementById('scheduleNew').click();document.getElementById('routineName').value='W6 panel created';document.getElementById('routineGoal').value='Review the fixture';document.getElementById('routineName').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('routineTest').click();true");
    await until(() => D("!document.getElementById('routineSave').disabled"), 30000);
    await D("document.getElementById('routineSave').click();true"); await until(() => store.state.routines.some(r => r.name === 'W6 panel created'));
    const made = store.state.routines.find(r => r.name === 'W6 panel created'); ids.push(made.id);
    check('W6 Schedules panel saves empty caps as no limit (§164)', Object.values(made.budgets).every(v => v === null) && made.paused === false && made.triggers[0]?.kind === 'daily');
    check('Schedules ask first by default', !made.runMode && await D("!document.getElementById('routineBackground').checked && document.getElementById('routineScopeRow').hidden"));
    await D(`(() => {
      const kind = document.querySelector('#routineTriggers select');
      kind.value = 'minutes'; kind.dispatchEvent(new Event('change', { bubbles:true }));
      document.querySelector('#routineTriggers [data-key=minutes]').value = '2';
      document.getElementById('routineBackground').click();
      document.getElementById('routineTest').click();
    })()`);
    await until(() => D("!document.getElementById('routineSave').disabled"), 30000);
    await D("document.getElementById('routineScope').value='background';document.getElementById('routineScope').dispatchEvent(new Event('change',{bubbles:true}));true");
    check('Changing the background mode requires a new test', await D("document.getElementById('routineSave').disabled && !document.getElementById('routineScopeRow').hidden") &&
      !(await invoke('routines:save', wc, { value: { ...made, triggers: [{ kind:'minutes', minutes:2 }], runMode:'background' }, id:made.id, version:made.version })).ok);
    await D("document.getElementById('routineTest').click();true");
    await until(() => D("!document.getElementById('routineSave').disabled"), 30000);
    await D("document.getElementById('routineSave').click();true");
    await until(() => store.get(made.id).runMode === 'background');
    check('Minute schedules save the tested space and cadence', store.get(made.id).space === tabs.currentSpace() && store.get(made.id).triggers[0].minutes === 2 && await D(scroller));
    settingsId = tabs.openSettings(); await loaded(settingsId); const sw = tabs.wcOf(settingsId);
    await sw.executeJavaScript("openSettingsSection('routines');true");
    check('W6 Schedules panel creation appears in Settings Routines', !!await until(() => sw.executeJavaScript("document.getElementById('routineList').textContent.includes('W6 panel created')")));
    check('Settings shares the automatic interval', await sw.executeJavaScript("document.getElementById('routineList').textContent.includes('Every 2 minutes')"));
    await D("document.getElementById('scheduleRunsTab').click();true");
    check('W6 Schedules panel Runs shows shared results', await D("!document.getElementById('scheduleRunsView').hidden && document.getElementById('scheduleRuns').textContent.includes('Fixture reviewed')"));
    check('W6 Schedules panel channels refuse shell and Settings callers', (await invoke('schedules:pause', W.shellView.webContents, { id: r.id, version: store.get(r.id).version, paused: false })).error === 'forbidden' && (await invoke('schedules:run-now', sw, { id: r.id, version: store.get(r.id).version, confirmed: true })).error === 'forbidden');
    check('W6 Schedules panel cannot use ordinary shell channels', (await invoke('routines:run', wc, { id: r.id })).error === 'forbidden' && (await invoke('nav:go', wc, { text: 'https://example.test' })).error === 'forbidden');
    await D("EpochSchedules.edit();document.getElementById('scheduleChat').click();true");
    await until(() => W.dock && !W.dock.webContents.isLoading());
    check('W6 Schedules panel chat hint prefills the composer', !!await until(() => W.dock.webContents.executeJavaScript("document.getElementById('input').value.startsWith('Schedule: ')")));
    // A brand new throwaway profile has no tab manager or browser window.
    const profiles = require('../profiles'), created = await profiles.create({ name: 'Windowless schedule' }), P = profiles.get(created.id);
    const server = require('node:http').createServer((_req, res) => res.end('Scheduled fixture page'));
    let g;
    try {
      const prefs = require('../settings-store').of(P);
      prefs.set('backgroundAgent', { enabled:true }); prefs.set('ai', { ...prefs.get('ai'), mode:'free' });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      g = require('../ghost').of(P).open({ owner:'Schedule test', ownerKind:'agent', scheduled:true, space:'home' });
      const visit = await g.navigate('http://127.0.0.1:' + server.address().port + '/');
      check('Scheduled ghost reads a local fixture without a window', visit.ok && (await g.read()).text.includes('Scheduled fixture page') && !profiles.windowOf(P));
      g.close(); g = null;
      const hidden = R.of(P), saved = hidden.save({ ...fixture, runMode:'wake', triggers:[{ kind:'minutes', minutes:1 }] }, undefined, undefined, 'home');
      hidden.get(saved.id).clocks[0].next = Date.now() - 1;
      const runtime = R.runtime();
      await runtime.tick(P); await until(() => runtime.active.size === 0, 30000);
      check('An opted-in cold start completes a fake-provider run without restoring tabs',
        hidden.state.runs[0]?.status === 'done' && !profiles.windowOf(P), hidden.state.runs[0]?.summary);
    } finally { g?.close(); server.close(); if (P) await profiles.remove(P.id); }
  } finally {
    require('../sidebar').close(W); for (const id of ids) if (store.get(id)) store.remove(id);
    agent.setProvider(null); agent.setGhost(ghosts);
    if (!wasGhosts && W.ghostsOpen) await S('epoch.ghosts.open()'); if (!wasDock && W.dockOpen) await S('epoch.chat.toggle()');
    if (settingsId && tabs.has(settingsId)) tabs.close(settingsId); if (tabs.has(active)) tabs.activate(active);
    settings.set('sidebar', saved.sidebar); settings.set('ai', saved.ai); settings.set('backgroundAgent', saved.background);
  }
};
