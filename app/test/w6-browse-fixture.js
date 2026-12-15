// Local changing-store and protocol-link fixtures; no internet or installed application is involved.
'use strict';
async function create() {
  const requests = [], replies = [], pages = [];
  const server = require('node:http').createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let raw = ''; req.on('data', b => { raw += b; }); req.on('end', () => {
        requests.push(JSON.parse(raw)); const next = replies.shift() || { text: 'Done.' };
        const delta = next.tool ? { tool_calls: [{ index: 0, id: 'w6_read', function: { name: 'read_page', arguments: '{}' } }] } : { content: next.text };
        res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: next.tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
      }); return;
    }
    const route = req.url.split('?')[0]; pages.push(route);
    const script = route === '/changing' ? "let n=0;setInterval(()=>{history.replaceState({},'',location.pathname+'?tick='+ ++n);document.getElementById('stock').textContent='Stock '+n},150);setTimeout(()=>history.pushState({},'','/mac'),220);"
      : route === '/redirect' ? "setTimeout(()=>location.replace('/second'),300)"
      : route === '/routed' ? "setTimeout(()=>history.pushState({},'','/login'),200)"
      : route === '/auto' ? "setTimeout(()=>location.href='epoch-test-app://x',100)" : '';
    // The redirect target answers late, so a read can start while that navigation is still in flight.
    setTimeout(() => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Store fixture</title><main><h1>' + (route === '/second' ? 'Second document copper' : 'Mac trade in orange') + '</h1><p id="stock">Choose a Mac and read the trade in details.</p><a id="app" href="epoch-test-app://x">Open test app</a><a id="denied" href="x-apple.systempreferences:com.apple.preferences">Denied app</a><a id="blank" href="epoch-test-app://x" target="_blank">Open in a new window</a><button id="type">Type</button><input aria-label="Search" type="search"><script>' + script + '</script></main>'); }, route === '/second' ? 500 : 0);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { requests, replies, pages, base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}
module.exports = { create };
