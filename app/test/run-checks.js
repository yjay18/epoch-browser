// §222: `npm run check`. Runs test/checks.json one command at a time (stops at the first failure, like `&&`). A check
// must end its output with a line saying ok or passed (or a node:test summary with `ℹ fail 0`): a self-test whose
// await never settled once let Node exit 0 silently, and the gate passed while half the test never ran.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const APP = path.resolve(__dirname, '..'), OK = /\b(ok|passed|pass)\b/i, NODE_TEST = /^(?:ℹ|#) fail 0$/m; // `#`: Node 22 prints TAP when nobody is watching

/** -> {ok} or {ok: false, message} for one finished command. */
function decide(cmd, code, signal, stdout) {
  if (signal || code !== 0) return { ok: false, message: `check failed (${signal ? 'signal ' + signal : 'exit ' + code}): ${cmd}` };
  const text = String(stdout || ''), last = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).at(-1) || '';
  return OK.test(last) && !/\bnot ok\b/i.test(last) || NODE_TEST.test(text) ? { ok: true } : { ok: false, message: `${cmd}: ended without saying ok, so it may have stopped early` };
}
function selfTest() {
  assert.equal(decide('node a.js', 0, null, 'setup\na self-check ok\n').ok, true);
  assert.match(decide('node b.js', 0, null, 'b self-check ok\ntrailing line\n').message, /node b\.js.*ended without saying ok/);
  assert.match(decide('node c.js', 0, null, '  \n').message, /node c\.js.*ended without saying ok/);
  assert.equal(decide('node h.js', 0, null, 'not ok 3 - totals\n').ok, false);
  assert.equal(decide('node d.js', 0, null, 'ℹ pass 12\nℹ fail 0\nℹ duration_ms 433.1\n').ok, true);
  assert.equal(decide('node i.js', 0, null, '# pass 12\n# fail 0\n# duration_ms 433.1\n').ok, true);
  assert.equal(decide('node j.js', 0, null, '# pass 11\n# fail 10\n').ok, false);
  assert.equal(decide('node e.js', 1, null, 'ℹ pass 11\nℹ fail 1\n').ok, false);
  assert.equal(decide('node f.js', 1, null, 'f self-check ok\n').ok, false);
  assert.equal(decide('node g.js', null, 'SIGKILL', 'g self-check ok\n').ok, false);
  console.log('run-checks self-check ok');
}
const run = cmd => new Promise((resolve, reject) => {
  const child = spawn(cmd, { shell: true, cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }), out = [];
  child.stdout.on('data', c => { out.push(c); process.stdout.write(c); });
  child.stderr.on('data', c => process.stderr.write(c));
  child.on('error', reject);
  child.on('close', (code, signal) => resolve(decide(cmd, code, signal, Buffer.concat(out).toString('utf8'))));
});
async function main() {
  if (process.argv.includes('--self-test')) return selfTest();
  const commands = JSON.parse(fs.readFileSync(path.join(__dirname, 'checks.json'), 'utf8'));
  for (const cmd of commands) { const r = await run(cmd); if (!r.ok) { console.error(r.message); process.exitCode = 1; return; } }
  console.log(`checks ok (${commands.length} commands)`);
}
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = { decide };
