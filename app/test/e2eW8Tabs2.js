// Hidden tab activity and docked research, with loopback pages and a scripted provider only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const settings = require('../settings-store').of(P0), spaces = require('../spaces').of(P0), chatModule = require('../chat-store'), chat = chatModule.of(P0), W = mainExports.windowOf(P0);
  const saved = { ai: settings.get('ai'), chat: settings.get('chat'), fade: settings.get('fadeSleepingTabs'), active: tabs.activeId(), space: tabs.currentSpace(), dock: W.dockOpen, activity: tabs.sessionSnapshot() };
  const chats = [], results = [];
  let space, wc, mode = 'research', step = 0, base, listed, idleIds = [], replies = 0;
  const call = (action, input) => ({ name: 'skill_call', input: { skill: 'browsing', action, input } });
  const titles = { '/front': 'Research desk', '/sleep': 'Sleeping journal', '/source-a': 'Colour research', '/source-b': 'Type research', '/old-a': 'Old notebook', '/old-b': 'Old article', '/pinned': 'Pinned journal' };
  const server = http.createServer((req, res) => {
    if (titles[req.url]) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>' + titles[req.url] + '</title><main><h1>' + titles[req.url] + '</h1></main>'); }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      try {
        const body = JSON.parse(raw), last = body.messages.filter(m => m.role === 'tool').at(-1);
        if (last) { results.push(last.content); let value; try { value = JSON.parse(last.content); } catch {} if (value?.tabs) listed = value; }
        const sequence = mode === 'research' ? [{ name: 'use_skill', input: { name: 'browsing' } }, call('open_tab', { url: base + '/source-a' }), call('open_tab', { url: base + '/source-b' })]
          : [{ name: 'use_skill', input: { name: 'browsing' } }, call('list_tabs', { inactiveFor: 60 }), call('close_tabs', { ids: listed?.tabs.map(t => t.id) || [] })];
        const tool = sequence[step++], delta = tool ? { tool_calls: [{ index: 0, id: 'tabs2_' + ++replies, function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: 'Done.' };
        res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
      } catch { res.writeHead(500); res.end('{}'); }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  const make = async (route, activate = false) => { const id = tabs.create({ url: base + route, activate }); await loaded(id); return id; };
  const C = code => wc.executeJavaScript(code);
  const begin = async text => {
    step = 0; listed = null;
    await C(`newChat();S.provider='custom';S.model='w8-tabs2-model';$('input').value=${JSON.stringify(text)};send();true`);
    await until(() => C('!!S.chatId'), 30000); const id = await C('S.chatId'); chats.push(id); return id;
  };
  try {
    check('W8 Tabs2 runner stays hidden', !W.win.isVisible());
    chatModule._setDeps({ keys: { get: () => 'synthetic-tabs2-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w8-tabs2-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', false);
    settings.set('fadeSleepingTabs', false); space = spaces.create('Tabs2 fixture'); tabs.setSpace(space);
    const front = await make('/front', true), sleeping = await make('/sleep');
    check('W8 Tabs2 sleeping fixture discards', await tabs.discard(sleeping));
    const opacity = () => S(`(()=>{const t=document.querySelector('.tab.sleeping:not(.leaving)[data-id="${sleeping}"]');return t&&['.t','.ico'].map(s=>Number(getComputedStyle(t.querySelector(s)).opacity));})()`);
    check('W8 Tabs2 sleeping title and icon stay opaque by default', !!await until(async () => JSON.stringify(await opacity()) === '[1,1]'));
    // Settings opens once per window: one an earlier suite left in its space would take the strip away from the sleeping tab
    for (const t of Object.values(tabs.listAll().spaces).flatMap(s => s.tabs)) if (t.internal === 'settings') tabs.close(t.id, { quiet: true });
    const settingsTab = tabs.openSettings(); await loaded(settingsTab); const settingsWC = tabs.wcOf(settingsTab);
    check('W8 Tabs2 settings opens beside the sleeping tab', tabs.spaceOf(settingsTab) === space && tabs.currentSpace() === space);
    check('W8 Tabs2 a web sender cannot set fading', (await invoke('settings:set', tabs.wcOf(front), { key: 'fadeSleepingTabs', value: true })).error === 'forbidden');
    await settingsWC.executeJavaScript("openSettingsSection('browsing');true");
    await until(() => settingsWC.executeJavaScript("!!document.getElementById('fadeSleepingTabs')?.onkeydown")); // wired after settings:get, not just in the HTML
    settingsWC.focus(); await settingsWC.executeJavaScript("document.getElementById('fadeSleepingTabs').focus();true");
    for (const type of ['keyDown', 'char', 'keyUp']) settingsWC.sendInputEvent({ type, keyCode: 'Return' });
    check('W8 Tabs2 toggle restores half-opacity sleeping title and icon', !!await until(async () => settings.get('fadeSleepingTabs') && JSON.stringify(await opacity()) === '[0.5,0.5]'));
    for (const type of ['keyDown', 'keyUp']) settingsWC.sendInputEvent({ type, keyCode: 'Left' });
    check('W8 Tabs2 disabling fading restores awake appearance', !!await until(async () => !settings.get('fadeSleepingTabs') && JSON.stringify(await opacity()) === '[1,1]'));
    tabs.activate(front);
    if (!W.dockOpen) await S('epoch.chat.open()');
    await until(() => W.dock && !W.dock.webContents.isLoading() && W.dock.webContents.executeJavaScript("typeof send==='function'")); wc = W.dock.webContents;
    const researchChat = await begin('Open colour and type research sources in two tabs');
    await until(() => C('!S.busy&&!S.live'), 30000);
    const research = tabs.list().tabs.filter(t => [base + '/source-a', base + '/source-b'].includes(t.url));
    const group = research.length === 2 && tabs.groupOf(research[0].group), title = chat._chats().find(c => c.id === researchChat)?.title;
    check('W8 Tabs2 docked research opens two tabs in one named group', research.length === 2 && !!group && research.every(t => t.group === group.id) && group.name === require('../tab-activity').groupName(title), { research, group, title });
    idleIds = [await make('/old-a'), await make('/old-b')]; const pinned = await make('/pinned'); tabs.pin(pinned, true); tabs.activate(front);
    const now = Date.now(), all = Object.values(tabs.listAll().spaces).flatMap(s => s.tabs);
    tabs.restoreActivity(all.map(t => ({ id: t.id, lastActiveAt: idleIds.includes(t.id) || t.id === pinned ? now - 90 * 60000 : now })));
    const realNow = Date.now; let filtered;
    try {
      Date.now = () => now;
      filtered = await require('../tab-actions').chatTurn(P0, W.tabs).call('list_tabs', { inactiveFor: 60 }); // the window's own tab manager, as a chat turn gets it
    } finally { Date.now = realNow; }
    check('W8 Tabs2 inactive filter uses the fake clock and excludes pinned and active tabs', JSON.stringify(filtered.tabs.map(t => t.id).sort((a,b)=>a-b)) === JSON.stringify(idleIds.slice().sort((a,b)=>a-b)) && filtered.tabs.every(t => t.lastActive === 90), filtered);
    mode = 'close'; await begin('Close all my inactive tabs please');
    await until(() => C("!!document.querySelector('.chat-consent-actions')"), 30000);
    check('W8 Tabs2 close inactive tabs waits on a Yes card listing them', idleIds.every(id => tabs.has(id)) && await C("document.querySelector('.chat-consent-question').textContent==='Close 2 tabs?' && document.querySelector('.chat-consent-detail').textContent.includes('Old notebook') && document.querySelector('.chat-consent-detail').textContent.includes('Old article')"));
    await C("document.querySelector('.consent-yes').focus();true");
    for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Return' });
    await until(() => C('!S.busy&&!S.live'), 30000);
    check('W8 Tabs2 Yes closes only the selected inactive tabs', idleIds.every(id => !tabs.has(id)) && tabs.has(front) && tabs.has(pinned) && research.every(t => tabs.has(t.id)) && await C("S.messages.at(-1).consentCards[0].answer==='Yes'"));
    {
      const actions = require('../tab-actions'), nav = require('../nav-extras'), ids = tabs.groupOf(group.id).tabs.slice();
      const left = await make('/source-a'), right = await make('/source-b'); tabs.addToGroup([left, right], group.id);
      check('W8 Tabs2 research close fixture has a discarded member', await tabs.discard(ids[1]));
      check('W8 Tabs2 research close fixture has a split pair', tabs.split(left, right, { ratio: 0.6, activate: false }).ok);
      tabs.activate(ids[0]);
      const members = tabs.groupOf(group.id).tabs, before = nav.of(P0).closed.slice();
      check('W8 Tabs2 research close fixture includes the active tab and sleeping tab', members.includes(tabs.activeId()) && tabs.list().tabs.some(t => t.id === ids[1] && t.sleeping));
      const opened = await S(`epoch.groups.menu(${group.id})`), menu = actions._lastMenu(), close = menu?.find(i => i.label === 'Close group');
      check('W8 Tabs2 group menu records a Close group click', opened.ok && !!close);
      close?.click();
      check('W8 Tabs2 Close group removes every member and the group', members.every(id => !tabs.has(id)) && !tabs.groupOf(group.id));
      const entry = nav.of(P0).closed.at(-1);
      check('W8 Tabs2 Close group records one complete reopen batch', nav.of(P0).closed.filter(e => !before.includes(e)).length === 1 && entry?.batch.length === members.length && members.every(id => entry.batch.some(t => t.id === id)));
      nav.reopen(P0);
      const restored = tabs.groupOf(group.id), restoredTabs = restored?.tabs.map(id => tabs.list().tabs.find(t => t.id === id)) || [];
      check('W8 Tabs2 one reopen restores the research group name and colour', restored?.name === group.name && restored?.color === group.color && restoredTabs.length === members.length);
      check('W8 Tabs2 reopen restores the split pair', restoredTabs.filter(t => t.split?.ratio === 0.6).length === 2);
    }
  } finally {
    for (const id of chats) { await chat.stop(id); await chat.remove(id); }
    // §177: the turn's tab Keep/Undo card would hold the bar in prompting mode for 60 s and hide the / button from the next suite (R4)
    for (const p of [...(W.prompts?.values() || [])]) if (p.ask.kind === 'tab-edits') p.finish(p.ask.safe);
    if (space) { const mine = tabs.listAll().spaces[space]?.tabs || []; tabs.setSpace(saved.space); spaces.remove(space); for (const t of mine) if (tabs.has(t.id)) tabs.close(t.id, { quiet: true }); }
    if (tabs.has(saved.active)) tabs.activate(saved.active);
    tabs.restoreActivity(Object.values(saved.activity.spaces).flatMap(s => s.tabs));
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); settings.set('fadeSleepingTabs', saved.fade);
    if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()'); server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
