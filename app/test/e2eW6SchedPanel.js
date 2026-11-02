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
    await until(() => D("!!window.DotSchedules && document.getElementById('scheduleList').textContent.includes('W6 panel fixture')"));
    check('W6 Schedules panel opens with the saved schedule and dot pin', W.panelId === '$schedules' && !!await until(() => W.sidebarView.webContents.executeJavaScript("document.querySelector('#schedulesOpen svg circle') !== null")));
    await open();
    await D("document.querySelector('#routineTriggers select').value='daily';document.querySelector('#routineTriggers select').dispatchEvent(new Event('change'));document.querySelector('#routineTriggers [data-key=time]').value='10:30';true");
    check('W6 Schedules panel refuses an untested save', await D("document.getElementById('routineSave').disabled") && !(await invoke('routines:save', wc, { value: { ...fixture, name: 'Untested panel' } })).ok);
    await D("document.getElementById('routineTest').click();true"); await until(() => D("!document.getElementById('routineSave').disabled"), 30000);
    await D("document.getElementById('routineSave').click();true"); await until(() => store.get(r.id).triggers[0].time === '10:30' && D("document.getElementById('scheduleStatus').textContent === 'Schedule saved'"));
    check('W6 Schedules panel edits and saves the shared trigger', store.get(r.id).triggers[0].kind === 'daily');
    await D("document.getElementById('scheduleBack').click();true");
    await D(`document.querySelector(${JSON.stringify(row + ' input')}).click();true`); await until(() => store.get(r.id).paused);
    check('W6 Schedules panel switches a schedule off', !!await until(() => D(`!document.querySelector(${JSON.stringify(row + ' input')}).checked && document.getElementById('scheduleList').textContent.includes('Paused')`)));
    await open(); await D("document.getElementById('scheduleRunNow').click();true");
    const count = store.state.runs.length;
    check('W6 Schedules panel Run now asks first', await D("!document.getElementById('scheduleConfirm').hidden && document.getElementById('scheduleQuestion').textContent.startsWith('Run') && document.activeElement.id === 'scheduleCancel'") && store.state.runs.length === count);
    await D("document.getElementById('scheduleAccept').click();true"); await until(() => D("document.getElementById('scheduleStatus').textContent.includes('test mode')"));
    check('W6 Schedules panel test mode cannot run or notify', store.state.runs.length === count);
    await D("document.getElementById('scheduleDelete').click();true");
    check('W6 Schedules panel Delete asks first', !!store.get(r.id) && await D("!document.getElementById('scheduleConfirm').hidden && document.getElementById('scheduleQuestion').textContent.startsWith('Delete')"));
    await D("document.getElementById('scheduleCancel').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    check('W6 Schedules panel Escape cancels Delete and restores its trigger', !!store.get(r.id) && await D("document.getElementById('scheduleConfirm').hidden && document.activeElement.id === 'scheduleDelete'"));
    await D("document.getElementById('scheduleNew').click();document.getElementById('routineName').value='W6 panel created';document.getElementById('routineGoal').value='Review the fixture';document.getElementById('routineMaxSpend').value='0';document.getElementById('routineDailySpend').value='0';document.getElementById('routineName').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('routineTest').click();true");
    await until(() => D("!document.getElementById('routineSave').disabled"), 30000);
    await D("document.getElementById('routineSave').click();true"); await until(() => store.state.routines.some(r => r.name === 'W6 panel created'));
    const made = store.state.routines.find(r => r.name === 'W6 panel created'); ids.push(made.id);
    settingsId = tabs.openSettings(); await loaded(settingsId); const sw = tabs.wcOf(settingsId);
    await sw.executeJavaScript("openSettingsSection('routines');true");
    check('W6 Schedules panel creation appears in Settings Routines', !!await until(() => sw.executeJavaScript("document.getElementById('routineList').textContent.includes('W6 panel created')")));
    await D("document.getElementById('scheduleRunsTab').click();true");
    check('W6 Schedules panel Runs shows shared results', await D("!document.getElementById('scheduleRunsView').hidden && document.getElementById('scheduleRuns').textContent.includes('Fixture reviewed')"));
    check('W6 Schedules panel channels refuse shell and Settings callers', (await invoke('schedules:pause', W.shellView.webContents, { id: r.id, version: store.get(r.id).version, paused: false })).error === 'forbidden' && (await invoke('schedules:run-now', sw, { id: r.id, version: store.get(r.id).version, confirmed: true })).error === 'forbidden');
    check('W6 Schedules panel cannot use ordinary shell channels', (await invoke('routines:run', wc, { id: r.id })).error === 'forbidden' && (await invoke('nav:go', wc, { text: 'https://example.test' })).error === 'forbidden');
    await D("DotSchedules.edit();document.getElementById('scheduleChat').click();true");
    await until(() => W.dock && !W.dock.webContents.isLoading());
    check('W6 Schedules panel chat hint prefills the composer', !!await until(() => W.dock.webContents.executeJavaScript("document.getElementById('input').value.startsWith('Schedule: ')")));
  } finally {
    require('../sidebar').close(W); for (const id of ids) if (store.get(id)) store.remove(id);
    agent.setProvider(null); agent.setGhost(ghosts);
    if (!wasGhosts && W.ghostsOpen) await S('dot.ghosts.open()'); if (!wasDock && W.dockOpen) await S('dot.chat.toggle()');
    if (settingsId && tabs.has(settingsId)) tabs.close(settingsId); if (tabs.has(active)) tabs.activate(active);
    settings.set('sidebar', saved.sidebar); settings.set('ai', saved.ai); settings.set('backgroundAgent', saved.background);
  }
};
