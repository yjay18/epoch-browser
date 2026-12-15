// Five renderer-only consent scenes. No tool, permission or external action is run.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme, previous = tabs.activeId();
  let id, wc;
  try {
    id = tabs.openChat(); await loaded(id); wc = tabs.wcOf(id); await until('W7 yes cards renderer', () => wc.executeJavaScript("typeof renderLog==='function' && !!window.EpochChatConsent"));
    await fit(wc, tabs.viewOf(id).getBounds());
    const icon = 'data:image/png;base64,' + require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures/ext-basic/icon.png')).toString('base64');
    const scenes = [
      [null, 'dark', 'waiting', { question: 'Restyle kremlin.ru in this private session?', origin: 'kremlin.ru' }],
      ['Yes', 'light', 'answered', { question: 'Restyle kremlin.ru in this private session?', origin: 'kremlin.ru', at: 49 }, 'Making the type larger on kremlin.ru for you now.\n\nDone. The page uses larger type and darker links in this session.'],
      [null, 'dark', 'browser', { question: 'Click "Send" on app.slack.com?', origin: 'app.slack.com', tainted: true, reason: '"Send" may make a purchase, send, publish or delete something', at: 50 }, 'Your draft to the design channel is ready to post.'],
      [null, 'light', 'code', { question: 'Use "Release list" as a reusable widget type?', tainted: true, detail: 'javascript · table · source, limit\n' + Array.from({ length: 48 }, (_, i) => '// Script line ' + (i + 1)).join('\n') }],
      [null, 'dark', 'extension', { question: 'Add "Epoch test extension" to Epoch?', origin: 'chromewebstore.google.com', reason: 'It can read and change every site, including sign-in cookies', detail: 'a'.repeat(32), icon }]
    ];
    for (const [answer, mode, name, content, text = ''] of scenes) { // §322: text around a card shows it staying where it was asked
      plugins.configure({ theme: 'dot-' + mode }); await until('W7 yes card theme', () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme==='dot-${mode}'`));
      const card = { id: 'dccccccc-cccc-cccc-cccc-cccccccccccc', ...content, answer };
      await wc.executeJavaScript(`newChat();S.chatId='shot-w7-yescards';S.messages=[{id:'owner',role:'user',text:'yes',at:Date.now()},{id:'reply',role:'assistant',text:${JSON.stringify(text)},streaming:${answer === null},at:Date.now(),consentCards:[${JSON.stringify(card)}]}];$('title').textContent='Site style';renderLog();true`);
      await until('W7 yes card painted', () => wc.executeJavaScript("!!document.querySelector('.chat-consent') && [...document.querySelectorAll('.chat-consent img')].every(i => i.complete)")); await sleep(settle); await shoot(p + 'w7-yescards-' + name + '-' + mode);
    }
  } finally {
    if (wc && !wc.isDestroyed()) { await wc.executeJavaScript('newChat();true').catch(() => {}); await unfit(wc).catch(() => {}); }
    if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous); plugins.configure({ theme });
  }
};
