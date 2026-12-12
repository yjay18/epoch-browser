// One failed-sign-in scene. Loopback only; never opens Chrome or invokes an importer.
'use strict';
module.exports = async ({ p, profile, tabs, S, loaded, until, shoot, sleep, settle, compact }) => {
  const http = require('node:http'), G = require('../google-signin'), settings = require('../settings-store').of(profile);
  const previous = tabs.activeId(), saved = settings.get('googleSignIn'); let id;
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    // shaped like Google's own rejected page (light, card in the middle), so the strip is judged against what the owner sees
    res.end('<!doctype html><meta charset="utf-8"><title>Sign in - Google Accounts</title><style>body{margin:0;background:#f0f4f9;color:#1f1f1f;font:16px system-ui;display:grid;place-items:center;height:100vh}main{width:min(840px,90vw);background:#fff;border-radius:28px;padding:36px 40px}h1{font-size:36px;font-weight:400;margin:24px 0 12px}p{color:#444;line-height:1.6}a{color:#0b57d0}</style><main><h1>Couldn’t sign you in</h1><p>This browser or app may not be secure. <a href="#">Learn more</a></p><p>Try using a different browser. If you’re already using a supported browser, you can try again to sign in.</p></main>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    G._setTestHosts(['127.0.0.1']); settings.set('googleSignIn', { enabled: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    id = tabs.create({ url: base + '/v3/signin/rejected?continue=' + encodeURIComponent(base + '/mail') });
    await loaded(id);
    await until('W8 Google rejected sign-in bar', () => S("!document.getElementById('googleSignInBar').hidden"));
    await sleep(settle); await shoot(p + 'w8-google-rejected');
    await S("document.querySelector('#googleSignInBar button').click();true");
    await until('Review sign-in scope', () => S("document.getElementById('prompt').dataset.kind==='signin-import' && document.getElementById('prompt').classList.contains('consent-sheet')"));
    await sleep(Math.max(settle, 550)); await shoot(p + 'w8-google-review');
    if (compact) await compact(async () => {
      await sleep(settle); await shoot(p + 'w8-google-review-small');
      await S("document.querySelector('#prompt button[data-choice=cancel]').click();true");
      await until('Review closed', () => S("!document.querySelector('#googleSignInBar button').disabled"));
      await sleep(settle); await shoot(p + 'w8-google-rejected-small');
    });
    else await S("document.querySelector('#prompt button[data-choice=cancel]').click();true");
  } finally {
    if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    settings.set('googleSignIn', saved); G._setTestHosts([]); await new Promise(resolve => server.close(resolve));
  }
};
