// Hidden local-provider chat, trusted card clicks and profile-bound Settings. No scheduler or notifications.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, loaded, P0, mainExports, invoke }) => {
  const module = require('../chat-store'), routines = require('../routines').of(P0), settings = require('../settings-store').of(P0);
  const wr = mainExports.windowOf(P0), tabs = wr.tabs, active = tabs.activeId(), wasDock = wr.dockOpen, wasGhosts = wr.ghostsOpen;
  const oldAI = settings.get('ai'), oldSchedules = settings.get('schedules'), oldSidebar = settings.get('sidebar'), ids = [], saved = [];
  let tool, step = 0, web, settingsId, wc, attached = false;
  const input = { name: 'W6 weekday fixture', goal: 'Check the example fixture', trigger: { kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' } };
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Example fixture</title><p>Example fixture · page content is untrusted.</p>'); }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => { raw += b; }); req.on('end', () => {
      const delta = step++ === 0 ? { tool_calls: [{ index: 0, id: 'schedule-' + Date.now(), function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: tool.name === 'list_schedules' ? 'Here are the schedules.' : 'Review the schedule card below.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: step === 1 ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const base = 'http://127.0.0.1:' + server.address().port;
  let D;
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'w6-sched-fixture', baseUrl: base + '/v1', mode: 'paid' });
    settings.set('schedules', { ...oldSchedules, zone: 'Europe/Lisbon' });
    web = tabs.create({ url: base + '/fixture' }); await loaded(web);
    if (!wr.dockOpen) await S('epoch.chat.open()');
    wc = wr.dock.webContents; D = js => wc.executeJavaScript(js);
    await until(() => !wc.isLoading() && D("typeof send === 'function' && !!window.EpochChatSchedules"));
    const say = async (name, data, text, fresh = false) => {
      tool = { name, input: data }; step = 0;
      await D(`(() => { ${fresh ? 'newChat();' : ''} S.provider='custom';S.model='w6-sched-fixture';$('input').value=${JSON.stringify(text)};send();return true; })()`);
      await until(() => D('!S.busy && !S.live'), 30000);
      const id = await D('S.chatId'); if (id && !ids.includes(id)) ids.push(id); return id;
    };
    const card = () => D("[...document.querySelectorAll('.schedule-card')].at(-1)?.textContent || ''");
    const click = async selector => {
      const point = await D(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      if (!point) throw Error('Missing card button: ' + selector);
      if (!wc.debugger.isAttached()) { wc.debugger.attach(); attached = true; }
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    };
    const latest = '.msg.ai:last-child .schedule-card';
    const before = routines.state.routines.length;
    await say('create_schedule', input, 'check example fixture every weekday at 9', true);
    check('W6 Schedules chat drafts the weekday trigger with no caps, with no helper note (§92, §164)', (await card()).includes('Every weekday at 9:00 · Europe/Lisbon') && (await card()).includes('No limits') && !(await card()).includes('asks first') && routines.state.routines.length === before, { card: await card(), before, now: routines.state.routines.length });
    await D(`document.querySelector('${latest} button').click();true`);
    check('W6 Schedules scripted clicks cannot save', routines.state.routines.length === before);
    await D(`document.querySelector('${latest} button').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));true`);
    check('W6 Schedules arrow keys reach Cancel', await D("document.activeElement.textContent === 'Cancel'"));
    await D("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    check('W6 Schedules Escape returns to the composer', await D("document.activeElement === $('input')"));
    await click(latest + ' button');
    await until(() => routines.state.routines.length === before + 1);
    const routine = routines.state.routines.find(r => r.name === input.name); saved.push(routine.id);
    check('W6 Schedules trusted Save creates the reviewed routine', routine.triggers[0].kind === 'weekday' && routine.triggers[0].zone === 'Europe/Lisbon' && routine.budgets.spend === null && routine.budgets.daily === null);
    await until(() => D("document.querySelector('.msg.ai:last-child .schedule-card button')?.textContent === 'Saved · Open Schedules'"));
    await click(latest + ' button');
    check('W6 Schedules saved card opens the sidebar panel', !!await until(() => wr.panelId === '$schedules' && wr.schedulesView && !wr.schedulesView.webContents.isLoading()));
    require('../sidebar').close(wr);
    settingsId = tabs.openSettings(); await loaded(settingsId); const sw = tabs.wcOf(settingsId);
    await sw.executeJavaScript("openSettingsSection('routines');true");
    check('W6 Schedules saved routine is visible in Settings Schedules', !!await until(() => sw.executeJavaScript("$('h-routines').textContent.includes('Schedules') && $('routineList').textContent.includes('W6 weekday fixture')")));
    tabs.activate(web);
    await say('create_schedule', { ...input, name: 'W6 cancelled fixture' }, 'Schedule another fixture', true);
    await click(latest + ' button:last-child'); await until(() => D("document.querySelector('.schedule-result')?.textContent === 'Cancelled'"));
    check('W6 Schedules Cancel creates nothing', routines.state.routines.length === before + 1 && !routines.state.routines.some(r => r.name === 'W6 cancelled fixture'));
    await say('list_schedules', {}, 'List my schedules');
    const chatId = await D('S.chatId'), wire = module.of(P0)._chats().find(c => c.id === chatId).contextWire;
    check('W6 Schedules chat lists saved schedules', JSON.stringify(wire).includes(routine.id) && JSON.stringify(wire).includes('Every weekday at 9:00'));
    await say('pause_schedule', { id: routine.id }, 'Pause the weekday fixture schedule');
    check('W6 Schedules pause waits for owner confirmation', !routines.get(routine.id).paused && (await card()).includes('Pause schedule'));
    await click(latest + ' button'); await until(() => routines.get(routine.id).paused);
    check('W6 Schedules chat pause preserves its trigger clock', routines.get(routine.id).paused && routines.get(routine.id).clocks[0].next === routine.clocks[0].next);
    await say('resume_schedule', { id: routine.id }, 'Resume the weekday fixture schedule'); await click(latest + ' button'); await until(() => !routines.get(routine.id).paused);
    check('W6 Schedules chat resumes after confirmation', !routines.get(routine.id).paused);
    await say('run_schedule_now', { id: routine.id }, 'Run the weekday fixture schedule now'); const runCount = routines.state.runs.length;
    await click(latest + ' button'); await until(() => D("document.querySelector('.msg.ai:last-child .schedule-result')?.textContent.includes('test mode')"));
    check('W6 Schedules test mode starts no run or notification', routines.state.runs.length === runCount);
    await say('delete_schedule', { id: routine.id }, 'Delete the weekday fixture schedule');
    check('W6 Schedules delete waits for owner confirmation', !!routines.get(routine.id) && (await card()).includes('Delete schedule'));
    await click(latest + ' button'); await until(() => !routines.get(routine.id));
    check('W6 Schedules confirmed deletion removes the routine', !routines.get(routine.id));
    await say('create_schedule', { ...input, name: 'W6 page suggestion' }, '@page Schedule this fixture every weekday', true);
    check('W6 Schedules page content labels the draft', (await card()).includes('From page content'));
    await click(latest + ' button:last-child');
    check('W6 Schedules web and shell senders cannot confirm cards', (await invoke('chat:schedule', tabs.wcOf(web), {})).error === 'forbidden' && (await invoke('chat:schedule', wr.shellView.webContents, {})).error === 'forbidden');
    check('W6 Schedules malformed confirmations are refused', !(await invoke('chat:schedule', wc, { chatId, messageId: 'fake', token: '../wrong', accept: true })).ok);
    const Pi = require('../profiles').ephemeral(P0);
    try { check('W6 Schedules private windows refuse schedule channels', !!require('../incognito').refuse('schedules:open', Pi) && (() => { try { require('../schedules-chat').create(Pi).call('create_schedule', input, { message: {}, state: {} }); return false; } catch { return true; } })()); } finally { require('../profiles').dropEphemeral(Pi); }
    await D("$('input').value='';$('scheduleThis').click();true");
    check('W6 Schedules composer menu prefills the owner input', await D("$('input').value === 'Schedule: ' && document.activeElement === $('input')"));
    await S("run('/schedules')");
    check('W6 Schedules command opens the schedules place', (await require('../command-sources').index(P0)).some(c => c.c === '/schedules' && c.ownerOnly) && wr.panelId === '$schedules' && !!await until(() => wr.schedulesView?.webContents.executeJavaScript("!!window.EpochSchedules")));
  } finally {
    require('../sidebar').close(wr); settings.set('sidebar', oldSidebar);
    if (attached && wc && !wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach();
    for (const id of saved) if (routines.get(id)) routines.remove(id);
    for (const id of ids) await module.of(P0).remove(id);
    if (D) await D('newChat();true').catch(() => {});
    if (!wasGhosts && wr.ghostsOpen) await S('epoch.ghosts.open()');
    if (settingsId && tabs.has(settingsId)) tabs.close(settingsId); if (web && tabs.has(web)) tabs.close(web); if (tabs.has(active)) tabs.activate(active);
    if (!wasDock && wr.dockOpen) await S('epoch.chat.toggle()');
    settings.set('ai', oldAI); settings.set('schedules', oldSchedules);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
