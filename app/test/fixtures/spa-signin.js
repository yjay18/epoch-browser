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
      if (location.search.includes('error200')) { document.body.innerHTML = '<div role="alert">Invalid credentials. Try again.</div>'; return; }
      if (location.search.includes('history')) history.pushState({}, '', '/spa/done');
      if (location.search.includes('hide') || location.pathname === '/spa/done') {
        form.hidden = true;
        form.insertAdjacentHTML('afterend', '<h1>All vaults</h1>');
      } else document.body.innerHTML = '<h1>All vaults</h1>';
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
  // ?frame: another site's visible frame beside the form (an advert, a chat bubble), which Epoch cannot read
  const frame = url.search.includes('frame') ? `<iframe src="http://frame.test:${String(req.headers.host).split(':')[1]}/other" width="300" height="120"></iframe>` : '';
  res.end(`<!doctype html><title>SPA sign in</title><form>${EMAIL}</form>${frame}<script>(${start})(${JSON.stringify(DETAILS)})</script>`);
}
module.exports = { EMAIL, DETAILS, start, fixture };
