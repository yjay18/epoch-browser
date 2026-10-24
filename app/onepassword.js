// Optional 1Password bridge: when the `op` CLI is installed and the owner enables it in settings, Dot asks 1Password to
// supply a credential (the owner approves in 1Password). Same never-visible rule as the vault: the password reaches
// MAIN only, for autofill.login, and never a renderer, model or log. Main process; child_process is required inside
// functions. OWNER: VAULT builder (pass 4). Contract: ARCHITECTURE.md 16.6. In tests a fake `op` shim is injected; the
// real `op` is never run here. Self-check: node onepassword.js
'use strict';

const fs = require('node:fs');

let opPath = 'op'; // overridable for tests (a fake shim); never the real CLI in a test
const TIMEOUT_MS = 60000; // the owner may take a while to approve in 1Password
const REF_ID = /^[A-Za-z0-9]{1,64}$/; // 1Password vault/item ids: never let a title or URL shape the op:// reference

// An app started from Finder has a bare PATH, so look where Homebrew and the 1Password installer put `op`.
const bin = () => (opPath !== 'op' ? opPath : ['/opt/homebrew/bin/op', '/usr/local/bin/op'].find(p => fs.existsSync(p)) || 'op');

/** stdout of `op <args>`, or null on any failure. Its stderr is never logged (it can name items). */
function run(args) {
  return new Promise(resolve => {
    require('node:child_process').execFile(bin(), args, { timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
      (err, out) => resolve(err ? null : String(out)));
  });
}

/** Turned on in P's settings (vault.onepassword; off by default; per profile, 17.9). */
function enabled(P) { try { const ss = require('./settings-store'), v = (P ? ss.of(P) : ss).get('vault'); return !!(v && v.onepassword); } catch { return false; } }
/** Does the `op` CLI answer? */
async function installed() { return /^\d+\.\d+/.test((await run(['--version'])) || ''); }
/** Is the `op` CLI available and enabled in settings? */
async function available(P) { return enabled(P) && installed(); }

/** Build the argv for a read, so tests can assert it without running `op`. Pure. */
function readArgs(ref) { return ['read', String(ref)]; }

/**
 * Ask 1Password for the Login item of `site` (optionally one username); the owner approves in 1Password.
 * Returns { username, password } to MAIN ONLY, or null.
 */
async function fetchItem(site, username) {
  const { siteKeyOf } = require('./vault');
  const key = siteKeyOf(site);
  if (!key) return null;
  let items;
  try { items = JSON.parse((await run(['item', 'list', '--categories', 'Login', '--format', 'json'])) || 'null'); } catch { return null; }
  if (!Array.isArray(items)) return null;
  const hit = items.find(it => it && Array.isArray(it.urls) && it.urls.some(u => u && siteKeyOf(u.href) === key) &&
    (!username || it.additional_information === username) && it.vault && REF_ID.test(it.vault.id) && REF_ID.test(it.id));
  if (!hit) return null;
  const ref = field => `op://${hit.vault.id}/${hit.id}/${field}`;
  const strip = s => s.replace(/\r?\n$/, ''); // `op read` ends with a newline
  const password = await run(readArgs(ref('password')));
  if (!password || !strip(password)) return null;
  const user = await run(readArgs(ref('username')));
  return { username: strip(user || ''), password: strip(password) };
}

/** For tests only: point at a fake `op` shim. Never used with the real CLI in a test. */
function _setOpPath(p) { opPath = String(p); }

function register() { /* no IPC; autofill.login consults onepassword when enabled */ }

module.exports = { available, installed, enabled, fetchItem, readArgs, register, _setOpPath };

// node onepassword.js : argv builder + fetchItem against a fake `op` shim (never the real CLI).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const path = require('node:path');
  assert.deepEqual(readArgs('op://vault/item/password'), ['read', 'op://vault/item/password']);
  (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-op-'));
    try {
      const shim = path.join(tmp, 'op'), calls = path.join(tmp, 'calls.log');
      const items = [
        { id: 'evil1', title: 'x', vault: { id: '../../x' }, urls: [{ href: 'https://example.com' }] },  // unsafe ref: skipped
        { id: 'item1', title: 'Example', vault: { id: 'vault1' }, additional_information: 'ann', urls: [{ href: 'https://www.example.com/login' }] },
        { id: 'item2', title: 'Other', vault: { id: 'vault1' }, urls: [{ href: 'https://other.test' }] }];
      fs.writeFileSync(shim, `#!${process.execPath}
const a = process.argv.slice(2); require('fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify(a) + '\\n');
if (a[0] === '--version') console.log('2.30.0');
else if (a[0] === 'item' && a[1] === 'list') console.log(${JSON.stringify(JSON.stringify(items))});
else if (a[0] === 'read' && a[1] === 'op://vault1/item1/username') console.log('ann');
else if (a[0] === 'read' && a[1] === 'op://vault1/item1/password') console.log('s3cret pw');
else process.exit(1);
`, { mode: 0o755 });
      _setOpPath(path.join(tmp, 'missing-op'));
      assert.equal(await installed(), false);
      _setOpPath(shim);
      assert.equal(await installed(), true);
      assert.equal(enabled(), false, 'off unless turned on in settings');
      assert.equal(await available(), false);
      assert.deepEqual(await fetchItem('https://example.com/login'), { username: 'ann', password: 's3cret pw' });
      assert.equal(await fetchItem('https://accounts.example.com'), null, 'another host of the domain is not the saved site');
      assert.deepEqual(await fetchItem('example.com', 'ann'), { username: 'ann', password: 's3cret pw' });
      assert.equal(await fetchItem('example.com', 'bob'), null);
      assert.equal(await fetchItem('other.test'), null, 'no password field -> null');
      assert.equal(await fetchItem('nothing.test'), null);
      assert.equal(await fetchItem(''), null);
      const log = fs.readFileSync(calls, 'utf8');
      assert.ok(!log.includes('../'), 'an unsafe vault id never reaches op');
      console.log('onepassword self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
