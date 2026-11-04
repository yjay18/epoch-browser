// Loopback-only multi-step fixture: no submit event or document navigation, like a web vault sign-in.
'use strict';
const EMAIL = '<label>Email <input name="email" type="email" autocomplete="username"></label><button type="button">Continue</button>';
const DETAILS = '<label>Secret Key <input name="secret-key" type="password" autocomplete="one-time-code"></label><label>Account password <input name="password" type="password" autocomplete="current-password"></label><button type="button">Sign in</button>';
function start(details) {
  const form = document.querySelector('form');
  document.querySelector('button').onclick = async () => {
    if (location.search.includes('delay')) await new Promise(resolve => setTimeout(resolve, 50));
    form.innerHTML = details;
    document.querySelector('button').onclick = async () => {
      const response = await fetch('/spa/session' + location.search, { method: 'POST' });
      if (!response.ok || location.search.includes('keep')) return;
      if (location.search.includes('history')) history.pushState({}, '', '/spa/done');
      else if (location.search.includes('hide')) form.hidden = true;
      else document.body.innerHTML = '<h1>All vaults</h1>';
    };
  };
}
function fixture(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  res.setHeader('Cache-Control', 'no-store');
  if (url.pathname === '/spa/session') {
    res.writeHead(url.search.includes('reject') ? 401 : 200, { 'Content-Type': 'application/json' }); return res.end('{}');
  }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>SPA sign in</title><form>${EMAIL}</form><script>(${start})(${JSON.stringify(DETAILS)})</script>`);
}
module.exports = { EMAIL, DETAILS, start, fixture };
