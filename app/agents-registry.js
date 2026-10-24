// Outside-agent registry: each MCP agent (Claude Code, other AIs, plugins) is APPROVED once in Dot and gets a per-agent
// token. Approvals + token HASHES are stored on disk; the raw token is shown once at approval and never stored in clear.
// Main process; node:crypto is required inside functions. OWNER: MCP builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node agents-registry.js
'use strict';

const path = require('node:path');
const store = require('./store');

const FILE = 'mcp-agents.json'; // { v:1, agents:[{ id, name, tokenHash, approvedAt, revoked? }] }
const MAX_AGENTS = 64;
const HASH = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{16}$/;
let dir = null;
let agents = [];

/** SHA-256 hex of a token (constant-time compare on verify). */
function hashToken(token) { return require('node:crypto').createHash('sha256').update(String(token)).digest('hex'); }

/** A fresh opaque token (base64url, 32 bytes). The raw value is returned to the approving agent once, never stored. */
function newToken() { return require('node:crypto').randomBytes(32).toString('base64url'); }

/** An agent-supplied name, safe to show and store: no control characters, one line, at most 60 characters. */
function cleanName(name) {
  return String(name == null ? '' : name).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'mcp agent';
}

const fileOf = () => path.join(dir, FILE);
function save() { if (dir) store.writePrivate(fileOf(), JSON.stringify({ v: 1, agents })); }

/** Load the registry; malformed rows are dropped. */
function init(d) {
  dir = d || null;
  agents = [];
  if (!dir) return;
  const data = store.readJson(fileOf(), 1024 * 1024);
  const rows = data && data.v === 1 && Array.isArray(data.agents) ? data.agents : [];
  agents = rows.filter(a => a && ID.test(a.id) && typeof a.name === 'string' && HASH.test(a.tokenHash) && Number.isFinite(a.approvedAt))
    .map(a => ({ id: a.id, name: cleanName(a.name), tokenHash: a.tokenHash, approvedAt: a.approvedAt, ...(a.revoked === true ? { revoked: true } : {}) }))
    .slice(-MAX_AGENTS);
}

/** Renderer/settings-safe list: never the token or its hash. */
function list() { return agents.filter(a => !a.revoked).map(a => ({ id: a.id, name: a.name, approvedAt: a.approvedAt })); }

/**
 * Record an approval (name + token hash), persist, return the agent id. Called after the owner approves the card.
 * Each approval is its own row: a name is only what the agent says it is, so a second "claude-code" (another session,
 * or another program using that name) never replaces, and so never locks out, one approved before. Settings revokes each.
 */
function approve({ name, tokenHash } = {}) {
  if (!HASH.test(String(tokenHash))) throw Object.assign(new Error('bad token hash'), { code: 'bad-input' });
  const n = cleanName(name);
  const id = require('node:crypto').randomBytes(8).toString('hex');
  agents = [...agents.filter(a => !a.revoked), { id, name: n, tokenHash, approvedAt: Date.now() }].slice(-MAX_AGENTS);
  save();
  return id;
}

/** Revoke by id, persist. @returns {boolean} false when there is no live agent with that id. */
function revoke(id) {
  const a = agents.find(x => x.id === id && !x.revoked);
  if (!a) return false;
  a.revoked = true;
  save();
  return true;
}

/** Still approved (not revoked)? Checked on every tool call, so a revoke takes effect at once. */
function isActive(id) { return agents.some(a => a.id === id && !a.revoked); }

/** Verify a presented token against a stored hash, constant-time. @returns {object|null} the agent row, else null. */
function verify(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const { timingSafeEqual } = require('node:crypto');
  const h = Buffer.from(hashToken(token));
  for (const a of agents) {
    if (a.revoked) continue;
    const stored = Buffer.from(String(a.tokenHash));
    if (stored.length === h.length && timingSafeEqual(stored, h)) return a;
  }
  return null;
}

/** Settings only: mcp:list {}, mcp:revoke {id}. New-agent approval is a ctx.prompt card from mcp-server. */
function register(ctx) {
  init(ctx.userData);
  ctx.handle('mcp:list', () => ({ ok: true, agents: list() }), 'settings');
  ctx.handle('mcp:revoke', ({ id }) => {
    if (typeof id !== 'string' || !ID.test(id)) return { ok: false, error: 'bad-input' };
    if (!revoke(id)) return { ok: false, error: 'not-found' };
    require('./mcp-server').dropAgent(id); // its live connections end and their ghost tabs close at once
    ctx.sendTo('settings', 'mcp:update', { agents: list() });
    return { ok: true, agents: list() };
  }, 'settings');
}

/**
 * pass 4.5 (architect first version, ARCHITECTURE.md 17.6.3): which profile an outside agent's token belongs to.
 * One profile today; PROFILES-STORES checks every profile's registry (hashes only) and returns the one that matches.
 * @returns {{profile:object, agent:object}|null}
 */
function verifyAny(token) {
  const agent = verify(token);
  if (!agent) return null;
  let profile = null;
  try { profile = require('./profiles').fallback(); } catch {}
  return profile ? { profile, agent } : null;
}

/** pass 4.5 shim (architect, ARCHITECTURE.md 17.2): this store for profile P. One profile today, so the module itself;
 * PROFILES-STORES makes it a per-profile instance (profiles.scoped) with the same method names. */
function of(_P) { return module.exports; }

module.exports = { of, verifyAny, FILE, hashToken, newToken, cleanName, init, list, approve, revoke, isActive, verify, register };

// node agents-registry.js : token hashing, constant-time verify, approve/revoke on a temp dir (hashes only on disk).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const os = require('node:os');
  const t = newToken();
  assert.ok(t.length >= 40 && !/[^A-Za-z0-9_-]/.test(t));
  assert.equal(hashToken('x').length, 64);
  assert.equal(cleanName('  Claude\nCode\u0007 '), 'Claude Code');
  assert.equal(cleanName(''), 'mcp agent');
  assert.equal(cleanName('x'.repeat(99)).length, 60);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-agents-'));
  try {
    init(tmp);
    assert.deepEqual(list(), []);
    const id = approve({ name: 'Claude Code', tokenHash: hashToken(t) });
    assert.ok(ID.test(id));
    assert.equal(verify(t).id, id);
    assert.equal(verify('wrong-token-wrong-token'), null);
    assert.equal(verify(42), null);
    assert.deepEqual(Object.keys(list()[0]), ['id', 'name', 'approvedAt'], 'list never carries the token or its hash');
    const raw = fs.readFileSync(path.join(tmp, FILE), 'utf8');
    assert.ok(!raw.includes(t) && raw.includes(hashToken(t)), 'only the hash is on disk');
    assert.equal(fs.statSync(path.join(tmp, FILE)).mode & 0o777, 0o600);
    assert.throws(() => approve({ name: 'x', tokenHash: 'nope' }), /bad token hash/);

    // a second approval under the same name is its own row: the first agent keeps working (no lock-out, no spoof revoke)
    const t2 = newToken();
    const id2 = approve({ name: 'Claude Code', tokenHash: hashToken(t2) });
    assert.equal(verify(t).id, id);
    assert.equal(verify(t2).id, id2);
    assert.equal(list().length, 2);
    assert.ok(revoke(id) && verify(t) === null && verify(t2).id === id2, 'each one is revoked on its own');

    // persists; malformed rows are dropped on load
    const data = JSON.parse(fs.readFileSync(path.join(tmp, FILE), 'utf8'));
    data.agents.push({ id: 'bad', name: 'x', tokenHash: 'zz', approvedAt: 1 }, null);
    fs.writeFileSync(path.join(tmp, FILE), JSON.stringify(data));
    init(tmp);
    assert.equal(agents.filter(a => !a.revoked).length, 1);
    assert.equal(verify(t2).id, id2);

    // revoke: never verifies again, hidden from the list, survives a reload
    assert.ok(isActive(id2));
    assert.ok(revoke(id2));
    assert.ok(!revoke(id2));
    assert.ok(!isActive(id2));
    assert.equal(verify(t2), null);
    assert.deepEqual(list(), []);
    init(tmp);
    assert.equal(verify(t2), null);

    // IPC: settings-only, payload checked
    const handlers = {};
    register({ userData: tmp, handle: (ch, fn, from) => { handlers[ch] = { fn, from }; }, sendTo() {} });
    assert.equal(handlers['mcp:list'].from, 'settings');
    assert.equal(handlers['mcp:revoke'].from, 'settings');
    assert.deepEqual(handlers['mcp:revoke'].fn({ id: '../x' }), { ok: false, error: 'bad-input' });
    assert.deepEqual(handlers['mcp:revoke'].fn({ id: id2 }), { ok: false, error: 'not-found' });
    const id3 = approve({ name: 'Codex', tokenHash: hashToken(newToken()) });
    assert.deepEqual(handlers['mcp:revoke'].fn({ id: id3 }), { ok: true, agents: [] });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); dir = null; agents = []; }
  console.log('agents-registry self-check ok');
}
