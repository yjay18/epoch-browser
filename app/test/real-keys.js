// Real-key test harness — BUILT IN PASS 4, NOT RUN IN THIS WORKFLOW. The main session runs it later, by hand.
// It reads ~/.config/dot/test-keys.env (ANTHROPIC_API_KEY, OPENCODE_API_KEY, COMMANDCODE_API_KEY) WITHOUT ever printing
// a value, takes a hard --budget <USD> and --models <list>, runs /ask, /chat and long /do tasks in a throwaway test-mode
// profile, and prints a results table (success, steps, time, tokens, cost). OWNER: AI builder (pass 4). Contract: ARCHITECTURE.md 16.
//
// HARD RULES (do not relax):
//   - Never print, log or echo a key value; only "set" / "not set" per slot.
//   - Never touch the owner's real Dot profile: always a throwaway userData (fs.mkdtempSync) + fake notifications.
//   - Honour --budget as a hard stop: when the measured spend would exceed it, stop before the next call.
//   - Do NOT run this during the build workflow. It makes real paid API calls.
//
// Usage (later, by the main session):  electron app/test/real-keys.js --budget 2.00 --models anthropic:claude-haiku-5-5,opencode:...
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ENV_FILE = path.join(os.homedir(), '.config', 'dot', 'test-keys.env');

/** Parse --budget and --models from argv. */
function args(argv = process.argv.slice(2)) {
  const out = { budget: 0, models: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--budget') out.budget = Number(argv[++i]) || 0;
    else if (argv[i] === '--models') out.models = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
  }
  return out;
}

/**
 * Load the key env file WITHOUT exposing values. Returns only which slots are present (booleans) plus a private getter
 * the harness uses internally; the booleans are all that may ever be printed.
 * @returns {{ present:Object<string,boolean>, _get:(name:string)=>string|undefined }}
 */
function loadKeys(file = ENV_FILE) {
  const env = Object.create(null);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* missing: no keys */ }
  for (const line of text.split('\n')) {
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line.trim());
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const names = ['ANTHROPIC_API_KEY', 'OPENCODE_API_KEY', 'COMMANDCODE_API_KEY'];
  const present = {};
  for (const n of names) present[n] = !!env[n];
  return { present, _get: n => env[n] };
}

/** TODO(AI): boot the app in test mode with a throwaway profile, install the provided keys, run /ask, /chat and long /do
 *  tasks within --budget, and print one results table (success, steps, time, tokens, cost). Never prints a key. */
async function run(/* { budget, models } */) { throw new Error('real-keys harness: run() not built yet'); }

module.exports = { args, loadKeys, run, ENV_FILE };

// node test/real-keys.js --selftest : argument + env parsing only (no keys, no network, nothing printed from values).
if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('node:assert/strict');
  assert.deepEqual(args(['--budget', '1.5', '--models', 'a:b, c:d']), { budget: 1.5, models: ['a:b', 'c:d'] });
  const tmp = path.join(os.tmpdir(), 'dot-rk-' + Date.now() + '.env');
  fs.writeFileSync(tmp, 'ANTHROPIC_API_KEY="sk-ant-xxx"\nOPENCODE_API_KEY=oc\n# comment\n');
  try {
    const k = loadKeys(tmp);
    assert.deepEqual(k.present, { ANTHROPIC_API_KEY: true, OPENCODE_API_KEY: true, COMMANDCODE_API_KEY: false });
    assert.equal(k._get('ANTHROPIC_API_KEY'), 'sk-ant-xxx'); // internal only; never printed
  } finally { fs.rmSync(tmp, { force: true }); }
  console.log('real-keys stub self-check ok');
}
