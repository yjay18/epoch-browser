// Four transcript scenes. Synthetic messages only, using the real chat rendering and theme tokens.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, beforeShot }) => {
  const plugins = require('../plugins').of(profile), oldTheme = plugins.data.theme, previous = tabs.activeId();
  let id, wc;
  try {
    id = tabs.openChat(); await loaded(id); wc = tabs.wcOf(id);
    await until('W6 chat renderer', () => wc.executeJavaScript("typeof renderLog === 'function' && !!window.EpochChatContext"));
    await fit(wc, tabs.viewOf(id).getBounds());
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await until('W6 chat theme ' + mode, () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme === 'dot-${mode}'`));
      for (const kind of ['summary', 'continue']) {
        const reply = { id: 'w6-context', role: 'assistant', text: kind === 'summary' ? 'I reviewed the search results and discussions. Here are the findings, with sources and what remains unconfirmed.' : '', at: Date.now(), model: 'epoch-demo', summarized: true, stepSymbols: require('../data/chat-steps-symbols.json'), toolSteps: [{ kind: 'search', title: 'Model news' }, ...Array.from({ length: 10 }, (_, i) => ({ kind: 'read', title: 'Model news and discussion ' + (i + 1), host: 'example.test' }))], ...(kind === 'continue' ? { error: 'This chat is too long', continueChat: true } : {}) };
        await wc.executeJavaScript(`newChat();S.chatId='shot-w6';S.messages=[{id:'w6-owner',role:'user',text:'Find model news and finish the research',at:Date.now()},${JSON.stringify(reply)}];$('title').textContent='Model research';renderLog();true`);
        await until('W6 ' + kind, () => wc.executeJavaScript(kind === 'summary' ? "!!document.querySelector('.context-summary')" : "!!document.querySelector('.context-continue')"));
        if (beforeShot) await beforeShot(wc, mode, kind);
        await sleep(settle); await shoot(p + 'w6-chat-' + kind + '-' + mode);
      }
    }
  } finally {
    if (wc && !wc.isDestroyed()) { await wc.executeJavaScript('newChat();true').catch(() => {}); await unfit(wc).catch(() => {}); }
    if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    plugins.configure({ theme: oldTheme });
  }
};
