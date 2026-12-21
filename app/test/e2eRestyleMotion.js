// Hidden /restyle with a loopback page and scripted chat provider. No animation clock required.
'use strict';
const http = require('node:http');
const review = require('./restyle-review-script');
const fixture = `<!doctype html><meta charset="utf-8"><title>Pulse</title>
<style>
  body { color: black; background: white }
  #orb { width:48px; height:48px; border-radius:50%; background:navy;
    animation:pulse 2s ease-in infinite; transition:background-color 250ms ease }
  @keyframes pulse { from { opacity:.5 } to { opacity:1 } }
</style>
<main><p>One steady pulse</p><div id="orb"></div></main>`;
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0);
  const W = mainExports.windowOf(P0), settings = require('../settings-store').of(P0), styles = require('../site-styles').of(P0);
  const saved = { ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), dock: W.dockOpen };
  const originals = new Map(chat._chats().map(c => [c.id, structuredClone(c)]));
  const skill = (action, input = {}) => ({ name: 'skill_call', input: { skill: 'site-styles', action, input } });
  const calls = [{ name: 'use_skill', input: { name: 'site-styles' } }, skill('context')], passes = [];
  let tab, motion, applied, serial = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/motion') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(fixture); }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      const body = JSON.parse(raw);
      if (review.isReview(body)) {
        const evidence = review.evidenceOf(body);
        passes.push(evidence.pass);
        return review.send(res, { done: true, critique: 'The timing matches the request.' });
      }
      let result;
      if (serial >= 2) {
        const last = body.messages.findLast(m => m.role === 'tool');
        try { result = JSON.parse(last?.content); } catch { /* Missing tool data fails the checks below. */ }
      }
      if (serial === 2) {
        motion = result?.animations?.find(a => a.name === 'pulse');
        if (motion) calls.push(skill('apply', { css: motion.selector + '{animation-duration:4s;animation-timing-function:ease-in-out;transition-duration:500ms;transition-timing-function:linear}', hide: [] }));
      }
      if (serial === 3) applied = result;
      const next = calls.shift();
      const delta = next ? { tool_calls: [{ index: 0, id: 'motion_' + ++serial, function: { name: next.name, arguments: JSON.stringify(next.input) } }] } : { content: 'Done.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port, host = new URL(base).host, url = base + '/motion';
  try {
    chatModule._setDeps({ keys: { get: () => 'synthetic-motion-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'gpt-4o-motion-fixture', baseUrl: base + '/v1', mode: 'paid' });
    settings.set('chat.readPages', true);
    tab = tabs.create({ url }); await loaded(tab);
    const computed = () => tabs.wcOf(tab).executeJavaScript(`(() => {
      const s = getComputedStyle(document.getElementById('orb'));
      return [s.animationName, s.animationDuration, s.animationTimingFunction, s.transitionProperty, s.transitionDuration, s.transitionTimingFunction].join('|');
    })()`);
    const before = await computed();
    check('Motion starts with the page timings', before === 'pulse|2s|ease-in|background-color|0.25s|ease', before);
    if (!W.dockOpen) await S('epoch.chat.open()');
    await until(() => !W.dock.webContents.isLoading() && W.dock.webContents.executeJavaScript("typeof send==='function'"));
    const result = await S("run('/restyle slow the pulse to four seconds with ease-in-out and use a half-second linear transition')");
    check('Motion context reaches the model with the live selector and CSS timing',
      motion?.selector === '#orb' && motion.duration === '2s' && motion.easing === 'ease-in', motion);
    check('Motion-only CSS survives two review passes', result.ok && passes.join() === '1,2' &&
      applied?.passes === 2 && applied.verified && !applied.dropped.length && styles.state(host).draft, passes);
    const after = await computed();
    check('Restyle changes both computed durations and easings on the existing effects',
      after === 'pulse|4s|ease-in-out|background-color|0.5s|linear', after);
    const ready = await until(() => S(`(() => { const bar = document.getElementById('siteStyleDraft');
      return !bar.hidden && bar.dataset.url === ${JSON.stringify(url)}; })()`));
    if (!ready) throw Error('Restyled bar did not bind the motion page');
    await S("document.getElementById('siteStyleUndo').click();true");
    check('One Undo restores the original computed motion', !!await until(async () =>
      !styles.state(host).draft && !styles.state(host).saved && await computed() === before));
  } finally {
    try {
      for (const c of [...chat._chats()]) { chat.stop(c.id); if (!originals.has(c.id)) await chat.remove(c.id); else Object.assign(c, originals.get(c.id)); }
      await styles.resolve(host, 'remove');
      settings.set('ai', saved.ai); settings.set('chat', saved.chat);
      if (tab && tabs.has(tab)) tabs.close(tab);
      if (tabs.has(saved.active)) tabs.activate(saved.active);
      if (W.dockOpen !== saved.dock) await S('epoch.chat.toggle()');
      await S('unecho();true');
    } finally {
      chatModule._setDeps(null);
      server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    }
  }
};
