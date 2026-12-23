// Hidden phase 7 (§201–§206) and §209's storage rows: collect tabs into a note, Compare tabs, answers whose citations find their words, the
// outside agent's signed-out switch, /rehearse. Loopback pages and a fake model only; the model is put back afterwards.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports }) => {
  const W = mainExports.windowOf(P0), S = js => W.shellView.webContents.executeJavaScript(js), agent = require('../agent');
  const page = n => `<!doctype html><title>Page ${n}</title><meta name="description" content="About page ${n} and its harbour."><body style="font:16px sans-serif"><p>The harbour was quiet at dawn and the boats waited for page ${n}.</p><div style="height:3000px"></div><p id="far">Far below the tide turned over the stones.</p></body>`;
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(page(req.url.slice(1) || 'x')); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port, previous = tabs.activeId(), open = [];
  const chat = require('../chat-store').of(P0), realBar = chat.barSend, docked = W.dockOpen;
  try {
    for (const n of ['one', 'two']) { const id = tabs.create({ url: base + '/' + n, activate: false }); open.push(id); await loaded(id); tabs.wcOf(id).setBackgroundThrottling(false); }

    // §201: /collect makes one note with a link and a line for each page
    const c = await require('../tab-collect').collect(W), note = c.ok ? require('../docs').of(P0).get(c.id) : null;
    if (c.tabId != null) open.push(c.tabId);
    check('201 /collect makes one note with each page\'s link and line', c.ok && !!note && note.markdown.includes(`[Page one](${base}/one)`) && note.markdown.includes('About page two and its harbour.'), note?.markdown?.slice(0, 300));
    let sent = null; chat.barSend = async (text, pageTabs, extra) => { sent = { text, extra }; return { ok: true }; };
    const menu = require('../tab-actions').selectionItems(W.tabs, open.slice(0, 2), P0), cmp = menu.find(i => i.label === 'Compare 2 tabs');
    check('201 picked tabs offer Compare', !!cmp, menu.map(i => i.label || '-'));
    cmp?.click(); await until(() => sent, 5000);
    check('201 Compare asks chat for one table with both tabs attached', sent?.text === require('../tab-collect').COMPARE && JSON.stringify(sent?.extra?.mentions) === JSON.stringify(open.slice(0, 2).map(id => ({ kind: 'tab', id }))), sent);
    chat.barSend = realBar;

    // §205: an answer's citation keeps its quote only when it is on the page, and finds those words there
    tabs.activate(open[0]); await until(() => tabs.activeId() === open[0], 2000);
    agent.setProvider({ name: 'fake', available: () => true, async complete() { return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'It was calm [1 "boats waited for page one"]. It rained [1 "it rained all night"].' }] }; } });
    const r = await S(`run('/ask what happened at dawn')`);
    check('205 /ask keeps the quote it finds and drops the one it does not', r?.ok && r.answer === 'It was calm [1 "boats waited for page one"]. It rained [1].' && r.sources?.[1] === base + '/one', r);
    check('205 the bar draws the kept one as a link', await S(`document.querySelectorAll('#agentOut button.cite').length === 1 && document.querySelector('#agentOut button.cite').title === '“boats waited for page one”'`));
    const ow = tabs.wcOf(open[0]);
    await ow.executeJavaScript('scrollTo(0, 3000); getSelection().removeAllRanges(); true');
    tabs.activate(open[1]);
    await S(`document.querySelector('#agentOut button.cite').click(); true`);
    check('205 the link shows that tab, selects the words and scrolls to them', !!await until(async () => tabs.activeId() === open[0] && await ow.executeJavaScript('getSelection().toString()') === 'boats waited for page one' && await ow.executeJavaScript('scrollY') < 500, 5000), { sel: await ow.executeJavaScript('getSelection().toString()'), y: await ow.executeJavaScript('scrollY'), active: tabs.activeId() === open[0] });
    await S('closePanel()');

    // §206: /rehearse shows the plan to edit; Run sends the goal with the edited steps to /do
    const seen = [];
    agent.setProvider({ name: 'fake', available: () => true, async complete(req) {
      seen.push(JSON.parse(JSON.stringify(req)));
      return /plan a browser task/i.test(String(req.system || '')) ? { stop_reason: 'end_turn', content: [{ type: 'text', text: '1. Open the shop\n2. Search for socks\n3. Stop before paying' }] }
        : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'done as planned' }] };
    } });
    await S(`run('/rehearse buy socks')`);
    check('206 /rehearse shows the steps to edit, and does nothing yet', !!await until(() => S(`[...document.querySelectorAll('#agentOut .storyboard li')].map(n => n.textContent).join('|') === 'Open the shop|Search for socks|Stop before paying'`), 5000) && seen.length === 1);
    await S(`(li => { li.textContent = 'Search for wool socks'; return true; })(document.querySelectorAll('#agentOut .storyboard li')[1])`);
    await S(`document.querySelector('#agentOut .storyboard-actions .lead').click(); true`);
    await until(() => seen.length >= 2, 8000);
    const goal = JSON.stringify(seen[1]?.messages || '');
    check('206 Run sends the goal with the edited plan to /do', goal.includes('buy socks') && goal.includes('2. Search for wool socks') && goal.includes('Follow this plan'), goal.slice(0, 400));
    await until(() => S(`!document.querySelector('.thinking')`), 8000); await S('closePanel()');

    // §209: Settings › Privacy shows what the capped stores use
    const SET = tabs.openSettings(); open.push(SET); await loaded(SET);
    const I = js => tabs.wcOf(SET).executeJavaScript(js);
    check('209 Settings shows replays, the Recall index and space snapshots beside their caps', !!await until(() => I(`(rows => rows.length === 3 && rows[0].includes('Agent replays') && / of 200 MB$/.test(rows[0]) && rows[2].includes('Space snapshots'))([...document.querySelectorAll('#storageSizes li')].map(li => li.textContent))`), 5000),
      await I(`[...document.querySelectorAll('#storageSizes li')].map(li => li.textContent)`));

    // §204: an approved outside agent can work signed out
    const reg = require('../agents-registry').of(P0), aid = reg.approve({ name: 'phase seven', tokenHash: require('../agents-registry').hashToken('p'.repeat(40)) });
    try { check('204 an outside agent can be switched to signed out and back', reg.setIsolated(aid, true) && reg.isIsolated(aid) && reg.list().find(a => a.id === aid)?.isolated === true && reg.setIsolated(aid, false) && !reg.isIsolated(aid)); }
    finally { reg.revoke(aid); }
  } finally {
    chat.barSend = realBar; agent.setProvider(null);
    if (!docked && W.dockOpen) await S('epoch.chat.toggle()'); // Compare opened the panel; later suites measure the page without it
    for (const id of open) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
