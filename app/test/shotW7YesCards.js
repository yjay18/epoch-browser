// Two renderer-only consent scenes. No tool, permission or external action is run.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme, previous = tabs.activeId();
  let id, wc;
  try {
    id = tabs.openChat(); await loaded(id); wc = tabs.wcOf(id); await until('W7 yes cards renderer', () => wc.executeJavaScript("typeof renderLog==='function' && !!window.DotChatConsent"));
    await fit(wc, tabs.viewOf(id).getBounds());
    for (const [answer, mode, name] of [[null, 'dark', 'waiting'], ['Yes', 'light', 'answered']]) {
      plugins.configure({ theme: 'dot-' + mode }); await until('W7 yes card theme', () => wc.executeJavaScript(`document.documentElement.dataset.dotTheme==='dot-${mode}'`));
      const card = { id: 'dccccccc-cccc-cccc-cccc-cccccccccccc', question: 'Restyle kremlin.ru?', answer };
      await wc.executeJavaScript(`newChat();S.chatId='shot-w7-yescards';S.messages=[{id:'owner',role:'user',text:'yes',at:Date.now()},{id:'reply',role:'assistant',text:'',streaming:${answer === null},at:Date.now(),consentCards:[${JSON.stringify(card)}]}];$('title').textContent='Site style';renderLog();true`);
      await until('W7 yes card painted', () => wc.executeJavaScript("!!document.querySelector('.chat-consent')")); await sleep(settle); await shoot(p + 'w7-yescards-' + name + '-' + mode);
    }
  } finally {
    if (wc && !wc.isDestroyed()) { await wc.executeJavaScript('newChat();true').catch(() => {}); await unfit(wc).catch(() => {}); }
    if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous); plugins.configure({ theme });
  }
};
