// Hidden Electron integration: semantic recording, exact-draft save, owner-only channels and run surfaces.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, loaded, P0, mainExports, invoke }) => {
  let replayThrottling;
  const W = mainExports.windowOf(P0), T = W.tabs, settings = require('../settings-store').of(P0), routines = require('../routines'), teach = require('../teach'), agent = require('../agent');
  const old = { teaching: settings.get('teaching'), background: settings.get('backgroundAgent'), ai: settings.get('ai') }, active = T.activeId();
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); if (req.url === '/checkout') return res.end('<!doctype html><title>Checkout</title><input autocomplete=cc-number>'); res.end('<!doctype html><title>Orders fixture</title><button aria-label="Show orders">Show orders</button><label>Query<input id="query" type="text"></label><input id="password" type="password" value="private-password"><table><tr><td>2 orders</td></tr></table>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const url = `http://127.0.0.1:${server.address().port}/`;
  const id = T.create({ url }); let saved, settingsId, teachingPrompt;
  const savedGhosts = agent.setGhost(null); // the harness turns ghosts off; routines run only in ghost tabs
  const draft = { name: 'Phase E fixture', goal: 'Review orders', steps: ['Open ' + url, 'Review the table'], parameters: [], sites: [url], checks: ['A table is visible'], budgets: { steps: 10, minutes: 1, spend: 0, daily: 0 }, triggers: [] };
  try {
    settings.set('teaching', { recording: true }); settings.set('backgroundAgent', { enabled: true }); settings.set('ai', { ...old.ai, mode: 'free' });
    await loaded(id, url); const wc = T.wcOf(id);
    await until(() => S(`!document.querySelector('#teachRecord').hidden`));
    check('E: Teach toggle reveals a dot-art Record button', await S(`document.querySelector('#teachRecord use').getAttribute('href')==='#g-record'`));
    check('E: a web page cannot start recording or configure routines', (await invoke('teach:toggle', wc, {})).error === 'forbidden' && (await invoke('routines:save', wc, { value: draft })).error === 'forbidden');
    await wc.loadURL(url + 'checkout');
    const refused = await S('epoch.teach.toggle()');
    check('E: Teach explains payment refusals without starting a recording', !refused.ok && /payment pages/.test(refused.message) && !teach.records.has(P0.id));
    await wc.loadURL(url);
    check('E: /teach starts a recording of the current tab', (await S('epoch.teach.toggle()')).recording === true && teach.records.has(P0.id));
    await wc.executeJavaScript(`document.querySelector('#query').value='scripted private';document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));true`);
    await teach.records.get(P0.id).drain();
    check('E: scripted input cannot enter a recording', !teach.records.get(P0.id).steps.some(x => x.value));
    await wc.executeJavaScript(`document.querySelector('#query').value='';document.querySelector('#query').focus();true`);
    wc.insertText('orders'); // native, trusted input like e2e45's; bare char events never reach a field in the hidden window
    await until(async () => { await teach.records.get(P0.id).drain(); return teach.records.get(P0.id).steps.some(x => x.value === 'orders'); });
    check('E: native plain-text typing is semantic, with no password value', !JSON.stringify(teach.records.get(P0.id).steps).includes('private-password'));
    let prompt;
    agent.setProvider({ name: 'phase-e-fixture', available: () => true, complete: async req => {
      prompt = req.messages;
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ...draft, parameters: [{ name: 'query', default: 'orders' }] }) }], usage: { inTokens: 10, outTokens: 10 } };
    } });
    const stopped = await S('epoch.teach.toggle()');
    check('E: stopping sends only semantic events to the draft model', stopped.ok && JSON.stringify(prompt).includes('navigate') && !JSON.stringify(prompt).includes('private-password') && !JSON.stringify(prompt).includes('<table>'));
    check('E: stop removes raw recording and opens the routine draft', !teach.records.has(P0.id) && teach.drafts.get(P0.id)?.value.name === draft.name);
    settingsId = T.openSettings(); await loaded(settingsId); const sw = T.wcOf(settingsId), I = code => sw.executeJavaScript(code);
    await I(`openSettingsSection('routines'); true`);
    await until(() => I(`!!document.querySelector('#routineName')?.value`));
    check('E: editor exposes steps, parameters, triggers, budgets and version history', await I(`['routineSteps','routineParameters','routineTriggers','routineMaxSpend','routineHistory'].every(id=>document.getElementById(id))`));
    const value = { ...draft, parameters: [{ name: 'query', default: 'orders' }] };
    check('E: save refuses an untested draft', !(await invoke('routines:save', sw, { value })).ok);
    agent.setProvider({ name: 'phase-e-fixture', available: () => true, complete: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Reviewed orders' }], usage: { inTokens: 10, outTokens: 10 } }) });
    check('E: watched ghost test run completes', (await invoke('routines:test', sw, { value })).ok);
    check('E: changed draft cannot reuse an earlier test', !(await invoke('routines:save', sw, { value: { ...value, steps: ['Different action'] } })).ok);
    const answer = await invoke('routines:save', sw, { value }); saved = answer.routine;
    check('E: exact tested version saves and clears the teach draft', answer.ok && saved.version === 1 && !teach.drafts.has(P0.id));
    check('E: skill and command indexes expose the saved routine', require('../skills').catalog(P0).some(r => r.id === saved.id) && (await require('../command-sources').index(P0)).some(c => c.c === '/run ' + draft.name));
    check('E: shell cannot edit stored routines', (await invoke('routines:save', W.shellView.webContents, { value })).error === 'forbidden');
    T.activate(id); check('E: routine starts through the bar entry point', (await S(`epoch.routines.run(${JSON.stringify(saved.id)})`)).ok);
    await S('epoch.ghosts.open()'); await until(() => W.ghostView && !W.ghostView.webContents.isLoading());
    replayThrottling = W.ghostView.webContents.getBackgroundThrottling();
    W.ghostView.webContents.setBackgroundThrottling(false); // allow the hidden panel to poll while exercising this fixture
    check('E: ghost view shows run status, summary, cost and replay affordance', await until(() => W.ghostView.webContents.executeJavaScript(`document.querySelector('#routineRunList').textContent.includes('Phase E fixture') && document.querySelector('#routineRunList').textContent.includes('Reviewed orders') && document.querySelector('#routineRunList').textContent.includes('$')`)));
    if (W.ghostsOpen) await S('epoch.ghosts.open()');
    const Pi = require('../profiles').ephemeral(P0); check('E: incognito refuses recording and every routine channel', ['teach:toggle', 'teach:state', 'routines:run', 'routines:list'].every(ch => require('../incognito').refuse(ch, Pi)?.error === 'incognito')); require('../profiles').dropEphemeral(Pi);
  } finally {
    if (replayThrottling !== undefined && !W.ghostView.webContents.isDestroyed()) W.ghostView.webContents.setBackgroundThrottling(replayThrottling);
    teach.discard(P0); agent.setProvider(null); agent.setGhost(savedGhosts); if (saved) routines.of(P0).remove(saved.id);
    if (W.ghostsOpen) await S('epoch.ghosts.open()');
    settings.set('teaching', old.teaching); settings.set('backgroundAgent', old.background); settings.set('ai', old.ai);
    if (T.wcOf(id)) T.close(id); if (T.wcOf(active)) T.activate(active); server.close();
  }
};
