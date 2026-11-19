// Hidden native AI-off acceptance; all requests use the harness fake provider and disposable profile.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke, BASE }) => {
  const store = require('../settings-store').of(P0), previous = store.get('aiFeatures');
  const savedSearch = store.searchTemplate(); tabs.setSearchTemplate(BASE + '/?q=%s');
  const shell = mainExports.windowOf(P0).shellView.webContents;
  const fake = await require('./real-keys').fakeServers();
  const agent = require('../agent'); let providerCalls = 0;
  agent.setProvider({ name: 'ai-off-fixture', available: () => true, complete: async () => { providerCalls++; throw Error('unexpected provider call'); } });
  let settingsTab, dashboardTab;
  const visible = id => S(`!!document.getElementById(${JSON.stringify(id)})?.getClientRects().length`);
  try {
    settingsTab = tabs.openSettings(); await loaded(settingsTab);
    const I = code => tabs.wcOf(settingsTab).executeJavaScript(code);
    check('AI off setting IPC succeeds', (await invoke('settings:set', tabs.wcOf(settingsTab), { key: 'aiFeatures', value: { enabled: false } })).ok);
    await until(() => S("document.documentElement.dataset.dotAi === 'off'"));
    for (const id of ['chat', 'barMode', 'voicePill', 'agent', 'aiCard']) check('AI off hides ' + id, !await visible(id));
    check('AI off commands contain no model paths', await S("!commands().some(c => c.ai || ['/ask','/do','/tldr','/talk'].includes(c.c))"));
    const before = fake.requests.length;
    for (const channel of ['agent:ask', 'chat:bar', 'media:transcribe']) check('AI off refuses ' + channel, (await invoke(channel, shell, { text: 'fixture' })).error === 'ai-off');
    check('AI off made zero provider requests', fake.requests.length === before && providerCalls === 0);
    await I("openSettingsSection('ai'); true");
    check('AI off Settings has only the switch', await I("[...document.querySelectorAll('#s-ai input,#s-ai button,#s-ai select')].filter(e=>e.getClientRects().length && !e.closest('h2')).every(e=>e.id==='aiFeatures')"));
    await S("run('ordinary fixture search'); true");
    await until(() => /ordinary.*fixture.*search/.test(tabs.list().tabs.find(t => t.id === tabs.activeId())?.url || ''));
    check('AI off typed words search without a turn', fake.requests.length === before && providerCalls === 0);
    const home = tabs.create({ url: 'dot://home' }); await loaded(home);
    await until(() => tabs.wcOf(home).executeJavaScript("document.documentElement.dataset.dotAi === 'off'"));
    check('AI off Home has no visible AI controls', await tabs.wcOf(home).executeJavaScript("[...document.querySelectorAll('[data-dot-ai-only]')].every(e=>!e.getClientRects().length)"));
    const board = require('../dashboards').of(P0).state.dashboards[0];
    dashboardTab = tabs.openInternal('dashboard', board.id); await loaded(dashboardTab);
    const gallery = await invoke('dashboards:gallery', tabs.wcOf(dashboardTab), {});
    check('AI off gallery IPC omits AI entries', gallery.ok && !gallery.entries.some(e => e.chat || ['plans','budget','routines','stat','ai'].includes(e.type)));
    store.set('aiFeatures', { enabled: true });
    await until(() => S("document.documentElement.dataset.dotAi === 'on'"));
    check('AI on restores chat and mode controls', await visible('chat') && await visible('barMode'));
    check('AI off checks ran to the end', true);
  } finally { tabs.setSearchTemplate(savedSearch); agent.setProvider(null); store.set('aiFeatures', previous); for (const id of [settingsTab, dashboardTab]) if (id && tabs.has(id)) tabs.close(id); await fake.close(); }
};
