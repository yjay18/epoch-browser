// Real chat dispatch and real DOM hit testing, with a loopback streaming model only. Runs hidden from e2e.js.
'use strict';
const http = require('node:http');
const fixture = require('./site-style-fixture');
module.exports = async ({ S, check, until, loaded, P0, mainExports }) => {
  const W = mainExports.windowOf(P0), tabs = W.tabs, settings = require('../settings-store').of(P0), chats = require('../chat-store').of(P0);
  const savedAI = settings.get('ai'), savedChat = settings.get('chat'), active = tabs.activeId(), dockOpen = W.dockOpen;
  const replies = [], requests = [], ids = [], opened = [];
  const server = http.createServer((req, res) => {
    if (req.url !== '/v1/chat/completions') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(fixture.html); }
    let body = ''; req.on('data', b => { body += b; }); req.on('end', () => {
      const request = JSON.parse(body); requests.push(request); if (require('./restyle-review-script').respond(request, res)) return; const next = replies.shift() || { text: 'Done.' };
      const delta = next.name ? { tool_calls: [{ index: 0, id: 'restyle_' + requests.length, function: { name: next.name, arguments: JSON.stringify(next.input) } }] } : { content: next.text };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next.name ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, host = new URL(base).host;
  const styles = require('../site-styles').of(P0);
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'restyle-chat', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', true);
    const tab = tabs.create({ url: base + '/style' }); opened.push(tab); await loaded(tab);
    if (!W.dockOpen) await S('epoch.chat.open()');
    const D = js => W.dock.webContents.executeJavaScript(js, true), wc = tabs.wcOf(tab), page = js => wc.executeJavaScript(js, true);
    await until(() => !W.dock.webContents.isLoading() && D(`typeof send === 'function'`));
    const say = async text => {
      await D(`(async()=>{if(!await newChat())throw Error("New chat refused"); S.provider='custom'; S.model='restyle-chat'; document.getElementById('input').value=${JSON.stringify(text)}; send(); return true;})()`);
      await until(() => D('!S.busy && !S.live'), 15000); ids.push(await D('S.chatId'));
    };
    const tool = (action, input = {}) => ({ name: 'skill_call', input: { skill: 'site-styles', action, input } });
    const flow = () => replies.push({ name: 'use_skill', input: { name: 'site-styles' } }, tool('context'), tool('apply', { css: fixture.css, hide: fixture.hide }), { text: 'Restyled. Use Keep or Undo in the bar.' });
    const computed = () => page(`JSON.stringify([getComputedStyle(document.body).backgroundColor,getComputedStyle(document.body).fontSize,getComputedStyle(document.querySelector('.stories')).display,getComputedStyle(document.querySelector('.ad')).display])`);
    const before = await computed(); flow(); await say('Can you make this site prettier to look at?');
    check('restyle: fake model called the real skill and applied a draft', styles.state(host).draft && await computed() !== before);
    check('restyle: guarded outline includes original landmarks and classes', requests.some(r => r.messages.some(m => m.role === 'tool' && m.content.includes('masthead') && m.content.includes('structure'))));
    check('restyle: trusted bar shows Keep and Undo', !!await until(() => S(`!document.getElementById('siteStyleDraft').hidden && document.getElementById('siteStyleKeep').textContent==='Keep' && document.getElementById('siteStyleUndo').textContent==='Undo'`)));
    const click = await page(`(() => { const e=document.getElementById('save'),r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);if(hit!==window.originalButton)return false;hit.click();return e===window.originalButton&&e.dataset.count==='1'; })()`);
    check('restyle: hit-tested click lands on the original working button', click);
    await page(`document.querySelector('input[name=q]').value='river';window.originalForm.requestSubmit();true`);
    check('restyle: original form still submits through its own handler', await page(`document.querySelector('form')===window.originalForm&&document.getElementById('result').textContent==='Found river'`));
    await S(`document.getElementById('siteStyleUndo').click();true`);
    check('restyle: Undo restores exact computed styles without undoing site interactions', !!await until(async () => await computed() === before) && await page(`document.getElementById('save').dataset.count==='1'`));
    flow(); await say('Restyle this site'); await S(`document.getElementById('siteStyleKeep').click();true`);
    check('restyle: Keep saves only after the owner click', !!await until(() => styles.state(host).saved && !styles.state(host).draft));
    await wc.loadURL(base + '/next');
    check('restyle: same-host navigation reapplies saved CSS', !!await until(async () => await computed() !== before));
    await S(`document.getElementById('blocked').click();true`);
    check('restyle: saved style has On/Off and Remove in the shield', !!await until(() => S(`!document.getElementById('siteStyleSaved').hidden && !document.getElementById('shieldMenu').hidden`)));
    await S(`document.getElementById('siteStyleEnabled').value='off';document.getElementById('siteStyleEnabled').dispatchEvent(new Event('change'));true`);
    check('restyle: shield Off removes the saved CSS exactly', !!await until(async () => await computed() === before));
    await S(`document.getElementById('siteStyleEnabled').value='on';document.getElementById('siteStyleEnabled').dispatchEvent(new Event('change'));true`);
    check('restyle: shield On reapplies', !!await until(async () => await computed() !== before));
    await S(`closeShield();true`);
    replies.push({ name: 'use_skill', input: { name: 'site-styles' } }, tool('apply', { css: 'body{font-size:24px!important}', hide: [] }), { text: 'A larger text draft.' });
    await say('Make the text bigger'); await S(`document.getElementById('siteStyleUndo').click();true`);
    check('restyle: Undo of a saved-style tweak restores its saved base', !!await until(() => !styles.state(host).draft) && styles.get(host).css.includes('#f3f0e8'));
    await page(`document.body.insertAdjacentHTML('beforeend','<input type="password">');true`);
    check('restyle: a dynamically added sensitive form removes the style', !!await until(async () => await computed() === before));
    replies.push({ name: 'use_skill', input: { name: 'site-styles' } }, tool('apply', { css: fixture.css, hide: [] }), { text: 'This sign-in form cannot be restyled.' }); await say('Restyle this site');
    check('restyle: password form refuses even on an owner request', !styles.state(host).draft && requests.at(-1).messages.some(m => m.role === 'tool' && /unavailable/.test(m.content)));
    await page(`document.querySelector('input[type=password]').remove();document.body.insertAdjacentHTML('beforeend','<input autocomplete="cc-number">');true`);
    flow(); await say('Restyle this site');
    check('restyle: payment fields refuse', !styles.state(host).draft && requests.at(-1).messages.some(m => m.role === 'tool' && /unavailable/.test(m.content)));
    const sid = tabs.openSettings(); opened.push(sid); await loaded(sid); const settingsPage = js => tabs.wcOf(sid).executeJavaScript(js, true);
    await settingsPage(`loadSiteStyles();openSettingsSection('permissions');true`);
    check('restyle: Settings Sites lists the saved exact host', !!await until(() => settingsPage(`document.getElementById('siteStyles').textContent.includes(${JSON.stringify(host)})`)));
    check('restyle: website sender has no style API', await page(`typeof window.epoch==='undefined'&&typeof window.epochInternal==='undefined'`));
  } finally {
    await styles.resolve(host, 'remove'); for (const id of ids) if (id) await chats.remove(id);
    settings.set('ai', savedAI); settings.set('chat', savedChat); for (const id of opened) tabs.close(id); tabs.activate(active);
    if (!dockOpen && W.dockOpen) await S('epoch.chat.toggle()'); server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
