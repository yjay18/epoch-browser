// Login vault: Dot's own encrypted store of site logins (safeStorage, like keys.bin). Passwords are NEVER shown to any
// AI and NEVER returned to a renderer; reveal in settings needs Touch ID. Main process; Electron is required inside
// functions. OWNER: VAULT builder (pass 4). Contract: ARCHITECTURE.md 16. Self-check: node vault.js
'use strict';

const FILE = 'vault.bin'; // safeStorage-encrypted JSON: { v:1, logins:[Login] }
/** @typedef {{ id:string, site:string, origin:string, username:string, password:string, at:number }} Login  (password never leaves main) */

let dir = null;

/** The vault site key: registrable site of an origin (reuse agent.siteOf), lower-cased. */
function siteKeyOf(origin) { try { return require('./agent').siteOf(origin); } catch { return ''; } }

/** A renderer/AI-safe view of a login: no password, ever. */
const publicView = l => ({ id: l.id, site: l.site, origin: l.origin, username: l.username, at: l.at });

/** TODO(VAULT): decrypt the vault, drop malformed entries. Never caches a password where a renderer can read it. */
async function load() {}
/** TODO(VAULT): logins for an origin/site, password excluded. */
function listFor() { return []; }
/** TODO(VAULT): save / update / delete a login (encrypted write). Called by autofill's save-offer and by settings. */
function save(/* { site, origin, username, password } */) {}
/**
 * TODO(VAULT): return a login's password to MAIN ONLY, for autofill.fill. Requires Touch ID
 * (systemPreferences.promptTouchID) for the settings "reveal"; autofill.fill uses it without revealing to any renderer.
 */
async function secret(/* id */) { return null; }

/**
 * TODO(VAULT): register (settings page only) vault:list {}, vault:delete {id}, vault:reveal {id} (Touch ID, then the
 * value goes ONLY to the settings page that asked, never to a web tab, chat, agent or log), vault:save {...} for a
 * manual add. AI sign-in goes through autofill.login(site), which never returns the password.
 */
function register(ctx) {
  dir = ctx.userData;
  ctx.handle('vault:list', () => ({ ok: true, logins: listFor().map(publicView) }), 'settings');
  ctx.handle('vault:delete', () => ({ ok: true }), 'settings');
  ctx.handle('vault:reveal', () => ({ ok: false, error: 'internal', message: 'reveal not built yet' }), 'settings');
  ctx.handle('vault:save', () => ({ ok: false, error: 'internal', message: 'vault not built yet' }), 'settings');
}

module.exports = { siteKeyOf, publicView, load, listFor, save, secret, register };

// node vault.js : the pure helpers (no password ever appears in a public view).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(siteKeyOf('https://www.example.com/login'), 'example.com');
  const v = publicView({ id: '1', site: 'example.com', origin: 'https://example.com', username: 'ann', password: 'hunter2', at: 5 });
  assert.ok(!('password' in v), 'public view must never carry the password');
  assert.deepEqual(v, { id: '1', site: 'example.com', origin: 'https://example.com', username: 'ann', at: 5 });
  console.log('vault stub self-check ok');
}
