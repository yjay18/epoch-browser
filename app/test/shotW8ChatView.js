// Two scenes: a real embedded fixture with six page tabs (the strip scrolls, §121), then the collapsed viewer in light mode.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const http = require('node:http'), plugins = require('../plugins').of(profile), settings = require('../settings-store').of(profile), chat = require('../chat-store').of(profile);
  const saved = { theme: plugins.data.theme, active: tabs.activeId(), ratio: settings.get('chatViewerRatio') }, chatId = 'c8c8c8c8c8c8c8c8';
  let tab, wc, pageWC;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${{ '/guide': 'A quieter web', '/sources': 'Reading sources', '/agentops': 'AgentOps · Agent observability', '/braintrust': 'Braintrust · Evals', '/opik': 'Opik · Open-source tracing', '/langfuse': 'Langfuse · LLM engineering' }[req.url] || 'Field notes'}</title><style>*{box-sizing:border-box}body{margin:0;background:#141414;color:#ecebe6;font:15px/1.6 system-ui;padding:36px}header{font-size:11px;letter-spacing:.15em;color:#ff6a2b;border-bottom:1px solid #343434;padding-bottom:16px}h1{font-size:42px;line-height:1.08;letter-spacing:-.04em;max-width:400px;margin:42px 0 24px}.art{height:130px;margin:26px 0;background:radial-gradient(circle,#ff6a2b 2px,transparent 2.4px) 0 0/14px 14px;border:1px solid #343434}p{max-width:420px;color:#b7b6b0}h2{font-size:17px;margin-top:32px}</style><header>FIELD NOTES · 08</header><h1>A quieter web starts with focus.</h1><div class="art"></div><h2>Keep the source close</h2><p>Reading and thinking work best together. Keep the page beside your notes and follow an idea without losing your place.</p>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  try {
    settings.set('chatViewerRatio', .5);
    await chat.ready;
    chat._chats().unshift({ id: chatId, title: 'A quieter web', at: Date.now(), createdAt: Date.now(), provider: '', model: '', messages: [
      { id: 'chatview-user', role: 'user', text: 'Compare these pages and find the ideas they share.', at: Date.now() },
      { id: 'chatview-reply', role: 'assistant', text: 'Both put focus first: keep the source close, make room for thought, and return to the page when a detail matters.', at: Date.now(), toolSteps: [{ kind: 'read', title: 'A quieter web', host: 'fieldnotes.test', state: 'done' }, { kind: 'read', title: 'Reading sources', host: 'fieldnotes.test', state: 'done' }] }
    ] });
    tab = tabs.create({ url: require('../tabs').CHAT_URL }); await loaded(tab); wc = tabs.wcOf(tab);
    await until('W8 chatview renderer', () => wc.executeJavaScript("typeof viewer!=='undefined'&&!!viewer"));
    plugins.configure({ theme: 'dot-dark' }); await until('W8 chatview dark', () => wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-dark'"));
    await fit(wc, tabs.viewOf(tab).getBounds()); await wc.executeJavaScript(`openChat('${chatId}').then(()=>true)`);
    const W = require('../profiles').windowOf(profile), viewer = require('../chat-viewer').session(profile, chatId, W, wc);
    const first = viewer.open(base + '/guide'); await first.navigate(base + '/guide');
    for (const path of ['/sources', '/agentops', '/braintrust', '/opik', '/langfuse']) await viewer.open(base + path, true).navigate(base + path);
    await wc.executeJavaScript(`epochChat.viewer({chatId:'${chatId}',action:'select',id:${first.tabId}})`);
    const page = require('../ghost').contents(first.id, profile); pageWC = page.wc;
    await until('W8 chatview six tabs and pane', () => page.view.getVisible() && wc.executeJavaScript("$('viewerTabs').querySelectorAll('[role=tab]').length===6&&document.body.classList.contains('viewer-open')"));
    await fit(pageWC, page.view.getBounds()); await sleep(settle); await shoot(p + 'w8-chatview-open-dark', [page.view]);
    await wc.executeJavaScript("$('viewerToggle').click();true");
    await until('W8 chatview collapsed', () => !page.view.getVisible());
    plugins.configure({ theme: 'dot-light' }); await until('W8 chatview light', () => wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-light'"));
    await sleep(settle); await shoot(p + 'w8-chatview-collapsed-light');
  } finally {
    for (const content of [pageWC, wc]) if (content && !content.isDestroyed()) await unfit(content).catch(() => {});
    await chat.remove(chatId); if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(saved.active)) tabs.activate(saved.active);
    plugins.configure({ theme: saved.theme }); settings.set('chatViewerRatio', saved.ratio);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
