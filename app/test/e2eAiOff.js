// Hidden native AI-off acceptance; all requests use the harness fake provider and disposable profile.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke, BASE, card, answerCard, esc }) => {
  const store = require('../settings-store').of(P0), previous = store.get('aiFeatures');
  const savedSearch = store.searchTemplate(), savedSpace = tabs.currentSpace(), savedActive = tabs.activeId();
  const owner = mainExports.windowOf(P0), shell = owner.shellView.webContents;
  const savedDashboard = { dashboardId: owner.dashboardId, dashboardName: owner.dashboardName };
  const fake = await require('./real-keys').fakeServers();
  const agent = require('../agent'); let providerCalls = 0;
  const savedProvider = agent.setProvider({ name: 'ai-off-fixture', available: () => true, complete: async () => { providerCalls++; throw Error('unexpected provider call'); } });
  const themes = require('../home-themes'), savedTheme = themes.of(P0).state;
  const boards = require('../dashboards').of(P0);
  let settingsTab, dashboardTab, fixture, space;
  const visible = id => S(`!!document.getElementById(${JSON.stringify(id)})?.getClientRects().length`);
  try {
    store.set('aiFeatures', { enabled: true });
    // New fixtures get Dotted without refreshing the harness's existing Home renderers.
    themes.of(P0).configure({ theme: 'dotted' });
    space = tabs.spaces.create('AI off fixture'); tabs.setSpace(space);
    const fixedHome = tabs.homeTab({ create: true });
    tabs.setSearchTemplate(BASE + '/?q=%s');
    settingsTab = tabs.openSettings(); await loaded(settingsTab);
    const I = code => tabs.wcOf(settingsTab).executeJavaScript(code);
    check('AI off setting IPC succeeds', (await invoke('settings:set', tabs.wcOf(settingsTab), { key: 'aiFeatures', value: { enabled: false } })).ok);
    await until(() => S("document.documentElement.dataset.epochAi === 'off'"));
    for (const id of ['chat', 'barMode', 'voicePill', 'agent', 'aiCard']) check('AI off hides ' + id, !await visible(id));
    check('AI off commands contain no model paths', await S("!commands().some(c => c.ai || ['/ask','/do','/tldr','/talk'].includes(c.c))"));
    await S("$('#commandButton').click();true");
    check('350: AI off hides task destinations and keeps music and ordinary tabs', !!await until(() => S("!commandPop.hidden && !commandPlaces.hidden && ['/tabs','/visualize','/bookmarks'].every(c=>[...commandPlaces.children].some(b=>b.title===c)) && ![...commandPlaces.children].some(b=>['/chat','/do','/ghosts'].includes(b.title))")));
    await S("closeCommands();true");
    const before = fake.requests.length;
    for (const channel of ['agent:ask', 'chat:bar', 'media:transcribe']) check('AI off refuses ' + channel, (await invoke(channel, shell, { text: 'fixture' })).error === 'ai-off');
    check('AI off made zero provider requests', fake.requests.length === before && providerCalls === 0);
    await I("openSettingsSection('ai'); true");
    check('AI off Settings has only the switch', await I("[...document.querySelectorAll('#s-ai input,#s-ai button,#s-ai select')].filter(e=>e.getClientRects().length && !e.closest('h2')).every(e=>e.id==='aiFeatures')"));
    const searchTab = tabs.create({ url: BASE + '/' }); await loaded(searchTab);
    await S("run('ordinary fixture search'); true");
    await until(() => /ordinary.*fixture.*search/.test(tabs.list().tabs.find(t => t.id === tabs.activeId())?.url || ''));
    check('AI off typed words search without a turn', fake.requests.length === before && providerCalls === 0);
    await I("openSettingsSection('looks'); true");
    check('AI off hides Change live and its heading', await I("!document.getElementById('lookEdit').getClientRects().length && !document.querySelector('#s-looks h3[data-epoch-ai-only]').getClientRects().length"));
    check('AI off refuses Looks changes', (await invoke('looks:change', tabs.wcOf(settingsTab), { request: 'fixture' })).error === 'ai-off');
    check('AI off keeps local Recall suggestions', (await invoke('recall:suggest', shell, { text: 'what did I read' })).ok);
    const recall = await invoke('recall:open-page', shell, { text: 'fixture' });
    check('AI off opens local Recall', recall.ok && tabs.has(recall.id));
    await loaded(recall.id);
    check('AI off searches local Recall', (await invoke('recall:search', tabs.wcOf(recall.id), { text: 'fixture' })).ok);
    tabs.close(recall.id);
    const home = tabs.create({ homeDefault: false }); await loaded(home);
    check('AI off uses the fixed Home', home === fixedHome && tabs.homeTab() === home);
    await until(() => require('./home-harness').homeReady(tabs.wcOf(home), P0));
    await until(() => tabs.wcOf(home).executeJavaScript("document.documentElement.dataset.epochAi === 'off'"));
    check('AI off Home has no visible AI controls', await tabs.wcOf(home).executeJavaScript("[...document.querySelectorAll('[data-epoch-ai-only]')].every(e=>!e.getClientRects().length)"));
    check('AI off fixed Home attribute is off', await tabs.wcOf(home).executeJavaScript("document.documentElement.dataset.epochAi === 'off'"));
    fixture = boards.create('AI off fixture', [{ id: 'ai-off-plan', type: 'table', title: 'Plan usage', source: { kind: 'epoch', data: 'plans' } }]);
    dashboardTab = require('../dashboards').open(P0, fixture.id).tabId; await loaded(dashboardTab);
    check('AI off dashboard uses the fixed Home', dashboardTab === home);
    const D = code => tabs.wcOf(dashboardTab).executeJavaScript(code);
    await until(() => D("document.documentElement.dataset.epochAi === 'off' && !!document.querySelector('[data-widget-id=\"ai-off-plan\"]')"));
    check('AI off hides seeded Plan usage', await D("!document.querySelector('[data-widget-id=\"ai-off-plan\"]').getClientRects().length"));
    const dockBefore = mainExports.windowOf(P0).dock;
    check('AI off refuses dashboard chat before creating a dock', (await invoke('dashboard:chat', tabs.wcOf(dashboardTab), { id: fixture.id })).error === 'ai-off' && mainExports.windowOf(P0).dock === dockBefore);
    const gallery = await invoke('dashboards:gallery', tabs.wcOf(dashboardTab), {});
    check('AI off gallery IPC omits AI entries', gallery.ok && !gallery.entries.some(e => e.chat || ['plans','budget','routines','stat','ai'].includes(e.type)));
    store.set('aiFeatures', { enabled: true });
    await until(() => S("document.documentElement.dataset.epochAi === 'on'"));
    await until(() => D("document.documentElement.dataset.epochAi === 'on' && !!document.querySelector('[data-widget-id=\"ai-off-plan\"]').getClientRects().length"));
    await until(() => I("document.documentElement.dataset.epochAi === 'on' && !!document.getElementById('lookEdit').getClientRects().length"));
    check('AI on restores Change live', await I("!!document.getElementById('lookEdit').getClientRects().length"));
    check('AI on restores chat and mode controls', await visible('chat') && await visible('barMode'));
    check('AI off checks ran to the end', true);
  } finally {
    try {
      agent.setProvider(savedProvider); store.set('aiFeatures', previous); tabs.setSearchTemplate(savedSearch);
      themes.of(P0).remember(savedTheme);
      tabs.setSpace(savedSpace); if (tabs.has(savedActive)) tabs.activate(savedActive);
      if (space) require('./home-harness').removeSpace(tabs, space);
      if (fixture) boards.remove(fixture.id, boards.state.revision);
      Object.assign(owner, savedDashboard);
    } finally { themes.of(P0).remember(savedTheme); await fake.close(); }
  }
};
