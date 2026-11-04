// Node checks the served fixture contract and bisection/network policy; actual APIs run in Electron.
'use strict';
const assert = require('node:assert/strict'), http = require('node:http'), vm = require('node:vm');
const { CSP, parseOff, loopback, fixture, capabilities } = require('./probe-1password');
(async () => {
  assert.deepEqual([...parseOff(' identity,noise,blocker,scriptlets ')], ['identity', 'noise', 'blocker', 'scriptlets']);
  assert.throws(() => parseOff('typo'));
  for (const u of ['http://127.0.0.1:12/', 'http://localhost/', 'ws://[::1]:12/']) assert.ok(loopback(u));
  for (const u of ['https://my.1password.com/', 'http://127.0.0.1.evil.test/', 'file:///tmp/x']) assert.ok(!loopback(u));
  // The inline WASM must be a working exported function, not an empty module that only compiles.
  const bytes = /new Uint8Array\((\[[\d,]+\])\)/.exec(capabilities.toString())[1];
  const { instance } = await WebAssembly.instantiate(new Uint8Array(JSON.parse(bytes)));
  assert.equal(instance.exports.answer(), 42);
  const server = http.createServer(fixture);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    for (const name of ['', 'page.js', 'dependency.js', 'classic.js', 'module.js', 'shared-classic.js', 'shared-module.js']) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/${name}`), text = await res.text();
      assert.equal(res.status, 200); assert.equal(res.headers.get('content-security-policy'), CSP);
      assert.ok(!/blob:|unsafe-inline|[^-]unsafe-eval/.test(CSP));
      if (!name) { assert.match(text, /src="\/page.js"/); assert.ok(!/<script>/.test(text)); }
      else if (!name.includes('module')) new vm.Script(text);
      if (name.includes('module')) { assert.match(text, /^import '\.\/dependency.js';/); assert.match(text, /import\.meta\.url/); }
      if (name.startsWith('shared-')) assert.match(text, /onconnect = e =>/);
    }
  } finally { server.closeAllConnections(); server.close(); }
  console.log('onepassword-workers self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
