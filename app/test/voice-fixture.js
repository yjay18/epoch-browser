// The same local article drives hidden e2e and shots. Sensitive controls are deliberate extraction traps.
'use strict';
const http = require('node:http');
const HTML = '<!doctype html><meta charset="utf-8"><title>The quiet coast</title><style>body{font:20px/1.8 system-ui;margin:70px auto;max-width:700px;color:#ddd;background:#151517}h1{font-size:38px}input{display:block;margin:8px}</style><main><h1>The quiet coast</h1><p>Along the western coast, a line of old lighthouses marks the way home. Each tower has a different rhythm of light.</p><p>In the morning the water is still. Boats leave the harbour before the village wakes.</p><p>Birds circle above the breakwater. The first orange light touches the stone houses.</p><input type="password" value="PASSWORD-VOICE-TRAP"><input autocomplete="cc-number" value="4111111111111111"><input autocomplete="one-time-code" value="OTP-VOICE-TRAP"><p hidden>HIDDEN-VOICE-TRAP</p></main>';
async function create() {
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(HTML); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: 'http://127.0.0.1:' + server.address().port + '/', close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }) };
}
module.exports = { create, HTML };
