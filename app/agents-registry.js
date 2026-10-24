// Outside-agent registry: each MCP agent (Claude Code, other AIs, plugins) is APPROVED once in Dot and gets a per-agent
// token. Approvals + token HASHES are stored on disk; the raw token is shown once at approval and never stored in clear.
// Main process; node:crypto is required inside functions. OWNER: MCP builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node agents-registry.js
'use strict';

const FILE = 'mcp-agents.json'; // { v:1, agents:[{ id, name, tokenHash, approvedAt, revoked? }] }
let dir = null;
let agents = [];

/** SHA-256 hex of a token (constant-time compare on verify). */
function hashToken(token) { return require('node:crypto').createHash('sha256').update(String(token)).digest('hex'); }

/** A fresh opaque token (base64url, 32 bytes). The raw value is returned to the approving agent once, never stored. */
function newToken() { return require('node:crypto').randomBytes(32).toString('base64url'); }

/** TODO(MCP): load the registry; drop malformed rows. */
function init(d) { dir = d; agents = []; }
/** Renderer/settings-safe list: never the token or its hash. */
function list() { return agents.filter(a => !a.revoked).map(a => ({ id: a.id, name: a.name, approvedAt: a.approvedAt })); }

/** TODO(MCP): record an approval (name + token hash), persist, return the agent id. Called after the owner approves the card. */
function approve(/* { name, tokenHash } */) {}
/** TODO(MCP): revoke by id, persist. */
function revoke(/* id */) {}

/** Verify a presented token against a stored hash, constant-time. @returns {object|null} the agent row, else null. */
function verify(token) {
  const { timingSafeEqual } = require('node:crypto');
  const h = Buffer.from(hashToken(token));
  for (const a of agents) {
    if (a.revoked) continue;
    const stored = Buffer.from(String(a.tokenHash));
    if (stored.length === h.length && timingSafeEqual(stored, h)) return a;
  }
  return null;
}

/** TODO(MCP): register (settings) mcp:list {}, mcp:revoke {id}. New-agent approval is a ctx.prompt card from mcp-server. */
function register(ctx) {
  init(ctx.userData);
  ctx.handle('mcp:list', () => ({ ok: true, agents: list() }), 'settings');
  ctx.handle('mcp:revoke', () => ({ ok: true }), 'settings');
}

module.exports = { FILE, hashToken, newToken, init, list, approve, revoke, verify, register };

// node agents-registry.js : token hashing + constant-time verify (no disk, no approval here).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const t = newToken();
  assert.ok(t.length >= 40 && !/[^A-Za-z0-9_-]/.test(t));
  assert.equal(hashToken('x').length, 64);
  agents = [{ id: '1', name: 'Claude Code', tokenHash: hashToken(t), approvedAt: 1 }];
  assert.ok(verify(t) && verify(t).id === '1');
  assert.equal(verify('wrong'), null);
  assert.deepEqual(list()[0], { id: '1', name: 'Claude Code', approvedAt: 1 });
  agents = [{ id: '1', name: 'x', tokenHash: hashToken(t), approvedAt: 1, revoked: true }];
  assert.equal(verify(t), null); // revoked never verifies
  assert.deepEqual(list(), []);
  agents = [];
  console.log('agents-registry stub self-check ok');
}
