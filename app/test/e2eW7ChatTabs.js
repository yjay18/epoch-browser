// Hidden dashboard research round trip, with loopback pages and a scripted streaming provider.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const D = require('../dashboards'), store = D.of(P0), settings = require('../settings-store').of(P0), chatModule = require('../chat-store'), chat = chatModule.of(P0), wr = mainExports.windowOf(P0);
  const saved = { ai: settings.get('ai'), chat: settings.get('chat'), prefs: store.state.prefs, active: tabs.activeId(), dashboard: wr.dashboardId, dock: wr.dockOpen };
  const results = [], tests = [], inspections = [];
  let base, dashboard, dashboardTab, opened, chatId, start, phase = 0, readText = '', listed;
  const server = http.createServer((req, res) => {
    if (req.url === '/releases') {
      res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Moonbound release</title><main><h1>Moonbound releases on Friday</h1><p>Local research fixture.</p></main>');
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', chunk => raw += chunk);
    req.on('end', () => {
      try {
        const body = JSON.parse(raw);
        const last = body.messages.filter(m => m.role === 'tool').at(-1);
        let result; try { result = JSON.parse(last?.content); } catch {}
        if (last) results.push(last.content);
        if (result?.tabs) { listed = result; start = result.tabs.find(t => t.start)?.id; }
        if (result?.ok && Number.isInteger(result.tab) && Number.isInteger(result.id)) opened = result;
        if (last?.content?.includes('Moonbound releases on Friday')) readText = last.content;
        if (result?.widget && result.status) tests.push({ ...result, active: tabs.activeId() });
        if (result?.report) inspections.push({ ...result.report, active: tabs.activeId() });
        const sequence = [
          { name: 'use_skill', input: { name: 'browsing' } },
          { name: 'skill_call', input: { skill: 'browsing', action: 'list_tabs', input: {} } },
          { name: 'skill_call', input: { skill: 'browsing', action: 'open_tab', input: { url: base + '/releases' } } },
          { name: 'read_page', input: { tab: opened?.tab || 999 } },
          { name: 'skill_call', input: { skill: 'browsing', action: 'switch_tab', input: { id: opened?.id || -1 } } },
          { name: 'test_widget', input: { widget: 'Research clock' } },
          { name: 'use_skill', input: { name: 'dashboards' } },
          { name: 'skill_call', input: { skill: 'dashboards', action: 'inspect', input: { id: dashboard.id } } },
          { name: 'skill_call', input: { skill: 'browsing', action: 'switch_tab', input: { id: start || -1 } } },
          { name: 'test_widget', input: { widget: 'Research clock' } }
        ];
        const tool = sequence[phase++], delta = tool ? { tool_calls: [{ index: 0, id: 'chattabs_' + phase, function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: 'Moonbound releases on Friday. The clock works.' };
        res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
      } catch { res.writeHead(500); res.end('{}'); }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = 'http://127.0.0.1:' + server.address().port;
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-w7-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w7-chattabs-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true); store.configure({ model: 'chat', paused: false });
    dashboard = store.create('Chat tabs research', [{ id: 'w7-chattabs-clock', type: 'clock', title: 'Research clock', data: { zones: ['Europe/Lisbon'] }, source: { kind: 'live', data: 'clock' }, grid: { x: 0, y: 0, w: 6, h: 1 } }]);
    dashboardTab = D.open(P0, dashboard.id).tabId; await loaded(dashboardTab); require('../plugin-host').endTransition(P0);
    const B = code => tabs.wcOf(dashboardTab).executeJavaScript(code);
    await until(() => B("typeof load === 'function'")); await B("$('changeChat').click();true");
    await until(() => wr.dock && !wr.dock.webContents.isLoading() && wr.dock.webContents.executeJavaScript(`S.dashboardId===${JSON.stringify(dashboard.id)}`));
    const C = code => wr.dock.webContents.executeJavaScript(code);
    await C(`S.provider='custom';S.model='w7-chattabs-model';$('input').value=${JSON.stringify('Find the Moonbound release in a new tab at ' + base + '/releases, return here, and test the Research clock')};send();true`);
    check('W7 Chat tabs research turn finishes', !!await until(() => C('!S.busy&&!S.live'), 60000)); chatId = await C('S.chatId');
    check('W7 Chat tabs list marks the starting dashboard active', start === dashboardTab && listed?.tabs.some(t => t.id === dashboardTab && t.start && t.active));
    check('W7 Chat tabs opened tab returns a readable page number', !!opened && Number.isInteger(opened.tab) && readText.includes('Moonbound releases on Friday') && !results.some(r => r.includes('The page changed')));
    check('W7 Chat tabs attached widget works while research is in front', tests.some(r => r.status === 'ok' && r.active === opened?.id), { tests, opened, results: results.slice(-6).map(r => String(r).slice(0, 200)) });
    check('W7 Chat tabs attached dashboard inspection works during research', inspections.some(r => r.id === dashboard.id && r.active === opened?.id && r.widgets?.some(w => w.title === 'Research clock')));
    check('W7 Chat tabs switch returns to the dashboard', tabs.activeId() === dashboardTab);
    check('W7 Chat tabs attached widget works after returning', tests.some(r => r.status === 'ok' && r.active === dashboardTab));
    check('W7 Chat tabs steps show the tab switches', await C("$('log').textContent.includes('Switched tab')"));
    if (opened && tabs.has(opened.id)) {
      const forbidden = await invoke('chat:send', tabs.wcOf(opened.id), { text: 'Switch tabs', dashboardId: dashboard.id });
      check('W7 Chat tabs web sender cannot reach chat tools', forbidden.error === 'forbidden' && !require('electron').ipcMain._invokeHandlers.has('switch_tab'));
    } else check('W7 Chat tabs web sender cannot reach chat tools', false);
  } finally {
    if (chatId) { await chat.stop(chatId); await chat.remove(chatId); }
    // The turn's opened-tab Keep/Undo card would otherwise hold the bar in prompting mode for its 60 s timeout.
    for (const p of [...wr.prompts.values()]) if (p.ask.kind === 'tab-edits') p.finish(p.ask.safe);
    if (dashboardTab) await require('./home-harness').closeDashboard(tabs, dashboardTab);
    if (dashboard && store.get(dashboard.id)) store.remove(dashboard.id, store.state.revision);
    chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); store.configure(saved.prefs); wr.dashboardId = saved.dashboard;
    for (const id of [opened?.id, dashboardTab]) if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(saved.active)) tabs.activate(saved.active); if (!saved.dock && wr.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
