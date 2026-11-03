// One failed-sign-in scene. Loopback only; never opens Chrome or invokes an importer.
'use strict';
module.exports = async ({ p, profile, tabs, S, loaded, until, shoot, sleep, settle }) => {
  const http = require('node:http'), G = require('../google-signin'), settings = require('../settings-store').of(profile);
  const previous = tabs.activeId(), saved = settings.get('googleSignIn'); let id;
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><meta charset="utf-8"><title>Google sign-in</title><style>body{margin:0;background:#171717;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh}main{max-width:480px}h1{font-size:30px;font-weight:500}p{color:#aaa;line-height:1.6}</style><main><h1>Couldn’t sign you in</h1><p>This browser or app may not be secure.</p></main>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    G._setTestHosts(['127.0.0.1']); settings.set('googleSignIn', { enabled: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    id = tabs.create({ url: base + '/v3/signin/rejected?continue=' + encodeURIComponent(base + '/mail') });
    await loaded(id);
    await until('W8 Google rejected sign-in bar', () => S("!document.getElementById('googleSignInBar').hidden"));
    await sleep(settle); await shoot(p + 'w8-google-rejected');
  } finally {
    if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    settings.set('googleSignIn', saved); G._setTestHosts([]); await new Promise(resolve => server.close(resolve));
  }
};
