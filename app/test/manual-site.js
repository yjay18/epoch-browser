// A tiny local site for hand-testing Epoch's sign-in grants and routines: node app/test/manual-site.js [port]
// Serves on 127.0.0.1 only. /login takes any username with the password "epoch-manual-test" (a throwaway test value),
// then /account; /notes is a plain page for Teach Epoch and routines. Stop it with Ctrl-C.
'use strict';
const http = require('node:http');

const PORT = Number(process.argv[2]) || 8765, PASSWORD = 'epoch-manual-test';
const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px system-ui;max-width:480px;margin:60px auto}input,button{font:inherit;padding:8px;margin:4px 0;width:100%}</style>
<h1>${title}</h1>${body}`;

http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, html) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); };
  if (url.pathname === '/login' && req.method === 'POST') {
    let data = ''; req.on('data', c => { data += c; if (data.length > 4096) req.destroy(); });
    req.on('end', () => {
      const f = new URLSearchParams(data);
      if (f.get('password') === PASSWORD) { res.writeHead(303, { location: '/account?user=' + encodeURIComponent(f.get('username') || '') }); res.end(); }
      else send(401, page('Sign in', '<p>Wrong password.</p><a href="/login">Try again</a>'));
    });
    return;
  }
  if (url.pathname === '/login') return send(200, page('Sign in', `<form method="post" action="/login">
<label>Email <input name="username" type="email" autocomplete="username" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
<button>Sign in</button></form>`));
  if (url.pathname === '/account') return send(200, page('Your account', `<p>Signed in as ${(url.searchParams.get('user') || '').replace(/[<>&"]/g, '')}.</p><a href="/login">Sign out</a>`));
  if (url.pathname === '/notes') return send(200, page('Notes', `<p>Today's number: <b id="n">${new Date().getMinutes()}</b></p>
<label>Search notes <input name="q" type="search"></label><button onclick="document.getElementById('r').textContent='Found 3 notes'">Search</button><p id="r"></p>`));
  send(200, page('Epoch manual test site', '<ul><li><a href="/login">Sign in</a></li><li><a href="/notes">Notes</a></li></ul>'));
}).listen(PORT, '127.0.0.1', () => console.log(`Epoch manual test site: http://127.0.0.1:${PORT}/`));
