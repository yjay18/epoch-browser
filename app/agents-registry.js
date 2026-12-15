// Outside-agent registry: each MCP agent (Claude Code, other AIs, plugins) is APPROVED once in Epoch and gets a per-agent
// token. Approvals + token HASHES are stored on disk; the raw token is shown once at approval and never stored in clear.
// Main process; node:crypto is required inside functions. OWNER: MCP builder (pass 4); PROFILES-STORES in pass 4.5.
// Contract: ARCHITECTURE.md 16 and 17.9. Approvals are per profile (<profile>/mcp-agents.json): an agent approved in one
// profile only ever reaches that profile; verifyAny(token) names the one profile a token belongs to.
// Self-check: node agents-registry.js
'use strict';

const path = require('node:path');
const store = require('./store');
const profiles = require('./profiles');

const FILE = 'mcp-agents.json'; // { v:1, agents:[{ id, name, tokenHash, approvedAt, revoked? }] }
const MAX_AGENTS = 64;
const HASH = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{16}$/;

/** SHA-256 hex of a token (constant-time compare on verify). */
function hashToken(token) { return require('node:crypto').createHash('sha256').update(String(token)).digest('hex'); }

/** A fresh opaque token (base64url, 32 bytes). The raw value is returned to the approving agent once, never stored. */
function newToken() { return require('node:crypto').randomBytes(32).toString('base64url'); }

/** An agent-supplied name, safe to show and store: no control characters, one line, at most 60 characters. */
function cleanName(name) {
  return String(name == null ? '' : name).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'mcp agent';
}

/** The rows of <dir>/mcp-agents.json; malformed rows are dropped. Pure read (verifyAny uses it for a locked profile). */
function readRows(dir) {
  if (!dir) return [];
  const data = store.readJson(path.join(dir, FILE), 1024 * 1024);
  const rows = data && data.v === 1 && Array.isArray(data.agents) ? data.agents : [];
  return rows.filter(a => a && ID.test(a.id) && typeof a.name === 'string' && HASH.test(a.tokenHash) && Number.isFinite(a.approvedAt))
    .map(a => ({ id: a.id, name: cleanName(a.name), folders: Array.isArray(a.folders) ? a.folders.filter(f => typeof f === "string" && path.isAbsolute(f)) : [], tokenHash: a.tokenHash, approvedAt: a.approvedAt, ...(a.revoked === true ? { revoked: true } : {}), ...(a.isolated === true ? { isolated: true } : {}) }))
    .slice(-MAX_AGENTS);
}

/** The live row a presented token matches, constant-time per stored hash, else null. */
function match(rows, token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const { timingSafeEqual } = require('node:crypto');
  const h = Buffer.from(hashToken(token));
  for (const a of rows) {
    if (a.revoked) continue;
    const stored = Buffer.from(String(a.tokenHash));
    if (stored.length === h.length && timingSafeEqual(stored, h)) return a;
  }
  return null;
}

/** One profile's approvals (17.2): <c.userData>/mcp-agents.json, or memory only without a folder. */
function create(c = {}) {
  const P = c.profile || null;
  const dir = c.userData || null;
  let agents = readRows(dir);
  function save() { if (dir) store.writePrivate(path.join(dir, FILE), JSON.stringify({ v: 1, agents })); }

  /** Renderer/settings-safe list: never the token or its hash. */
  function list() { return agents.filter(a => !a.revoked).map(a => ({ id: a.id, name: a.name, approvedAt: a.approvedAt, isolated: a.isolated === true, ...(a.folders?.length ? { folders:[...a.folders] } : {}) })); }
  /** §204: this agent's ghost tabs start signed out (a temporary session) instead of using the profile's sign-ins. */
  function setIsolated(id, on) { const a = agents.find(x => x.id === id && !x.revoked); if (!a || typeof on !== 'boolean') return false; if (on) a.isolated = true; else delete a.isolated; save(); return true; }
  const isIsolated = id => agents.some(a => a.id === id && !a.revoked && a.isolated === true);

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
  function verify(token) { return match(agents, token); }

  function folder(id, dir, add) {
    const row = agents.find(a => a.id === id && !a.revoked);
    if (!row) return false;
    const folders = new Set(row.folders);
    if (add) folders.add(dir); else folders.delete(dir);
    row.folders = [...folders];
    save();
    return true;
  }
  return { profile: P, folder, list, approve, revoke, setIsolated, isIsolated, isActive, verify, dispose() {} };
}

const of = profiles.scoped(create);

/**
 * Which profile an outside agent's token belongs to (17.6.3): every profile's registry is checked (hashes only). A
 * locked profile's registry is only read from disk, never opened as a store: mcp-server refuses its agents upstream.
 * @returns {{profile:object, agent:object}|null}
 */
function verifyAny(token) {
  for (const P of profiles.list()) {
    const shut = typeof profiles.isUnlocked === 'function' ? !profiles.isUnlocked(P) : !!P.locked;
    const agent = shut ? match(readRows(P.dir), token) : of(P).verify(token); // a locked profile's store is never read, cached or not
    if (agent) return { profile: P, agent };
  }
  return null;
}

// ---- deprecated (pass 4.5): the fallback profile's registry; plain-Node callers without a profile get one loose
// instance (memory only, or the folder init(dir) named). No new call site uses these.
let loose = null;
const legacy = () => { const P = profiles.fallback(); return P ? of(P) : (loose || (loose = create({}))); };
function init(d) { if (profiles.fallback()) return void legacy(); loose = create({ userData: d || null }); } // deprecated (pass 4.5)
const list = () => legacy().list();             // deprecated (pass 4.5)
const approve = o => legacy().approve(o);       // deprecated (pass 4.5)
const revoke = id => legacy().revoke(id);       // deprecated (pass 4.5)
const isActive = id => legacy().isActive(id);   // deprecated (pass 4.5)
const verify = t => legacy().verify(t);         // deprecated (pass 4.5)

/** Settings only: mcp:list {}, mcp:revoke {id}, on the sender's profile. New-agent approval is a ctx.prompt card from mcp-server. */
function register(ctx) {
  ctx.handle('mcp:list', (_p, { profile } = {}) => ({ ok: true, agents: of(profile).list() }), 'settings');
  ctx.handle('mcp:set', ({ id, isolated, removeFolder }, { profile, ctx: pc } = {}) => { // §204
    if (typeof removeFolder === 'string' && ID.test(id)) {
      const reg = of(profile);
      if (!reg.folder(id, removeFolder, false)) return { ok:false, error:'not-found' };
      (pc || ctx).sendTo('settings','mcp:update',{agents:reg.list()});
      return { ok:true };
    }
    if (typeof id !== 'string' || !ID.test(id) || typeof isolated !== 'boolean') return { ok: false, error: 'bad-input' };
    const reg = of(profile);
    if (!reg.setIsolated(id, isolated)) return { ok: false, error: 'not-found' };
    (pc || ctx).sendTo('settings', 'mcp:update', { agents: reg.list() });
    return { ok: true, agents: reg.list() };
  }, 'settings');
  ctx.handle('mcp:revoke', ({ id }, { profile, ctx: pc } = {}) => {
    if (typeof id !== 'string' || !ID.test(id)) return { ok: false, error: 'bad-input' };
    const reg = of(profile);
    if (!reg.revoke(id)) return { ok: false, error: 'not-found' };
    require('./mcp-server').dropAgent(id); // its live connections end and their ghost tabs close at once
    (pc || ctx).sendTo('settings', 'mcp:update', { agents: reg.list() });
    return { ok: true, agents: reg.list() };
  }, 'settings');
}

module.exports = { of, create, verifyAny, FILE, hashToken, newToken, cleanName, register,
  init, list, approve, revoke, isActive, verify }; // the last six: deprecated (pass 4.5)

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

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-agents-'));
  let R = null; // a fresh read of tmp's registry each init
  const init = d => { R = create({ userData: d }); };
  const list = () => R.list(), approve = o => R.approve(o), revoke = id => R.revoke(id), isActive = id => R.isActive(id), verify = t => R.verify(t);
  try {
    init(tmp);
    assert.deepEqual(list(), []);
    const id = approve({ name: 'Claude Code', tokenHash: hashToken(t) });
    assert.ok(ID.test(id));
    assert.equal(verify(t).id, id);
    assert.equal(verify('wrong-token-wrong-token'), null);
    assert.equal(verify(42), null);
    assert.deepEqual(Object.keys(list()[0]), ['id', 'name', 'approvedAt', 'isolated'], 'list never carries the token or its hash');
    { // §204: one agent can work signed out; the setting survives a restart and a revoked agent has none
      const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'epoch-agents-'));
      try {
        const r = create({ userData: dir }), id = r.approve({ name: 'outside', tokenHash: hashToken('x'.repeat(40)) });
        assert.ok(r.setIsolated(id, true) && create({ userData: dir }).isIsolated(id) && create({ userData: dir }).list()[0].isolated === true);
        assert.ok(r.setIsolated(id, false) && !create({ userData: dir }).isIsolated(id));
        assert.ok(!r.setIsolated(id, 'yes') && !r.setIsolated('0'.repeat(16), true));
        r.setIsolated(id, true); r.revoke(id); assert.ok(!r.isIsolated(id));
      } finally { require('node:fs').rmSync(dir, { recursive: true, force: true }); }
    }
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
    assert.equal(list().length, 1);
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

    // IPC: settings-only, payload checked, on the sender's profile
    const PA = { id: 'a', dir: tmp, locked: false }, PB = { id: 'b', dir: path.join(tmp, 'B'), locked: false };
    fs.mkdirSync(PB.dir);
    const handlers = {}, told = [];
    register({ userData: tmp, handle: (ch, fn, from) => { handlers[ch] = { fn, from }; }, sendTo() {} });
    require('./mcp-server').dropAgent = id => told.push(id);
    const A = { profile: PA, ctx: { sendTo: () => {} } }, B = { profile: PB, ctx: { sendTo: () => {} } };
    assert.equal(handlers['mcp:list'].from, 'settings');
    assert.equal(handlers['mcp:revoke'].from, 'settings');
    assert.deepEqual(handlers['mcp:revoke'].fn({ id: '../x' }, A), { ok: false, error: 'bad-input' });
    assert.deepEqual(handlers['mcp:revoke'].fn({ id: id2 }, A), { ok: false, error: 'not-found' });
    const id3 = of(PA).approve({ name: 'Codex', tokenHash: hashToken(newToken()) });
    assert.deepEqual(handlers['mcp:revoke'].fn({ id: id3 }, B), { ok: false, error: 'not-found' }, 'B cannot revoke A\'s agent');
    assert.deepEqual(handlers['mcp:revoke'].fn({ id: id3 }, A), { ok: true, agents: [] });
    assert.deepEqual(told, [id3]);

    // two profiles: an approval in A reaches A only; verifyAny names the token's own profile, also a locked one
    const profilesMod = require('./profiles');
    const realList = profilesMod.list;
    profilesMod.list = () => [PA, PB];
    try {
      const tA = newToken(), tB = newToken();
      of(PA).approve({ name: 'claude-code', tokenHash: hashToken(tA) });
      of(PB).approve({ name: 'claude-code', tokenHash: hashToken(tB) });
      assert.equal(handlers['mcp:list'].fn({}, B).agents.length, 1);
      assert.equal(of(PB).verify(tA), null, 'A\'s token never opens B');
      assert.equal(verifyAny(tA).profile, PA); assert.equal(verifyAny(tB).profile, PB);
      assert.equal(verifyAny('x'.repeat(43)), null);
      of.drop(PB.id); PB.locked = true; // locked: read from disk for the lookup only, never opened as a store
      assert.equal(verifyAny(tB).profile, PB); assert.ok(!of.has(PB.id));
      assert.equal(verifyAny(tB).agent.name, 'claude-code');
    } finally { profilesMod.list = realList; }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log('agents-registry self-check ok');
}
