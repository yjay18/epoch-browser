#!/usr/bin/env node
// Epoch MCP bridge: a tiny stdio <-> Unix-socket relay that an outside agent (Claude Code, etc.) launches. It finds the
// running Epoch via the discovery file under Epoch's userData, connects to the local socket, presents its per-agent token
// (EPOCH_MCP_TOKEN env, or the token file Epoch handed it at approval), and relays MCP JSON-RPC lines between the agent's
// stdio and Epoch. Epoch itself speaks MCP (initialize, tools/list, tools/call); the bridge performs no browser actions.
// OWNER: MCP builder (pass 4). Contract: ARCHITECTURE.md 16. Plain Node >= 18, no dependencies.
// Self-check: node bin/epoch-mcp.js --selftest   (the bridge <-> Epoch round trip is tested by `node mcp-server.js`)
//
// The bridge answers initialize, ping and tools/list itself and connects to Epoch only for a tool call, so an agent that
// starts before Epoch still works once Epoch is open (a missing Epoch is a tool error, not a failed server).
// Bridge <-> Epoch wire: line-delimited JSON. First line from the bridge: {epoch:'hello', v:1, name, token|null, profile?}; Epoch
// answers {epoch:'hello', approved}. After that every line is MCP JSON-RPC, except {epoch:'token', token} from Epoch (sent
// once, when the owner approves this agent), which the bridge saves to its token file and never passes to the agent.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFS, initializeResult } = require('./mcp-tools');

const APP_DIRS = ['Epoch Browser', 'epoch-browser']; // the packaged app's userData, then `electron .` (named after package.json)

const envValue = (newKey, oldKey) => {
  const v = process.env[newKey];
  if (typeof v === 'string' && v.trim()) return v.trim();
  const old = process.env[oldKey];
  return typeof old === 'string' && old.trim() ? old.trim() : '';
};

/** Discovery files to try, in order. EPOCH_USER_DATA (or DOT_USER_DATA) overrides; tests always set it. */
function candidates() {
  const ud = envValue('EPOCH_USER_DATA', 'DOT_USER_DATA');
  if (ud) return [path.join(ud, 'mcp.json')];
  const base = path.join(os.homedir(), 'Library', 'Application Support');
  return APP_DIRS.map(d => path.join(base, d, 'mcp.json'));
}
/** Where Epoch writes its discovery file (the first candidate). */
function discoveryPath() { return candidates()[0]; }

const slug = name => String(name).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 60) || 'agent';
/** The Epoch profile to approve into (pass 4.5, 17.6.3): --profile <id|name>, else EPOCH_MCP_PROFILE, else Epoch's focused one. */
function profileOf(argv = process.argv.slice(2)) {
  const i = argv.indexOf('--profile');
  const v = i > -1 && argv[i + 1] ? argv[i + 1] : envValue('EPOCH_MCP_PROFILE', 'DOT_MCP_PROFILE');
  return String(v).trim().slice(0, 64) || null;
}
/** The token Epoch issued to this agent name (in that profile) is kept here (0600). EPOCH_MCP_TOKEN_FILE overrides. */
function tokenFile(name) {
  const p = profileOf();
  return envValue('EPOCH_MCP_TOKEN_FILE', 'DOT_MCP_TOKEN_FILE') || path.join(os.homedir(), '.config', 'epoch', 'mcp', slug(name) + (p ? '@' + slug(p) : '') + '.token');
}
function readToken(name) {
  const tok = envValue('EPOCH_MCP_TOKEN', 'DOT_MCP_TOKEN');
  if (tok) return tok;
  try { return fs.readFileSync(tokenFile(name), 'utf8').trim() || null; } catch { return null; }
}
function saveToken(name, token) {
  const f = tokenFile(name);
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = f + '.tmp';
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, token + '\n', { mode: 0o600 });
  fs.renameSync(tmp, f);
}

/** The agent's own name: --name, EPOCH_MCP_NAME (or DOT_MCP_NAME), else clientInfo.name from its MCP initialize request. */
function nameOf(argv, firstMsg) {
  const i = argv.indexOf('--name');
  if (i > -1 && argv[i + 1]) return argv[i + 1];
  const envName = envValue('EPOCH_MCP_NAME', 'DOT_MCP_NAME');
  if (envName) return envName;
  const c = firstMsg && firstMsg.method === 'initialize' && firstMsg.params && firstMsg.params.clientInfo;
  return (c && typeof c.name === 'string' && c.name) || 'mcp agent';
}

/** Splits a stream into lines; calls onLine for each non-empty one. Over `max` bytes without a newline: onOverflow. */
function lines(stream, onLine, max, onOverflow) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onLine(l); }
    if (buf.length > max) { buf = ''; onOverflow(); }
  });
}

function connect(socket) {
  return new Promise((resolve, reject) => {
    const s = require('node:net').createConnection(socket);
    s.once('connect', () => { s.off('error', reject); resolve(s); });
    s.once('error', reject);
  });
}

/** The first discovery file whose socket answers. Rejects with a plain message when Epoch is not running. */
async function connectEpoch() {
  for (const f of candidates()) {
    let d;
    try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    if (!d || typeof d.socket !== 'string') continue;
    try { return await connect(d.socket); } catch {}
  }
  throw new Error('Epoch is not running · open Epoch, then try again');
}

async function main(argv = process.argv.slice(2)) {
  const out = obj => process.stdout.write((typeof obj === 'string' ? obj : JSON.stringify(obj)) + '\n');
  const note = s => process.stderr.write('epoch-mcp: ' + s + '\n');
  let name = null;
  let link = null;              // Promise<socket> while connected or connecting
  const waiting = new Set();    // ids of agent requests Epoch has not answered yet
  const failAll = message => { for (const id of waiting) out({ jsonrpc: '2.0', id, error: { code: -32000, message } }); waiting.clear(); };

  function up() {
    if (link) return link;
    link = connectEpoch().then(s => {
      s.write(JSON.stringify({ epoch: 'hello', v: 1, name, token: readToken(name), ...(profileOf(argv) ? { profile: profileOf(argv) } : {}) }) + '\n');
      lines(s, l => {
        let m; try { m = JSON.parse(l); } catch { return; }
        const kind = m && (m.epoch || m.dot);
        if (kind === 'token' && typeof m.token === 'string') {
          try {
            saveToken(name, m.token);
            const envTok = process.env.EPOCH_MCP_TOKEN ? 'EPOCH_MCP_TOKEN' : process.env.DOT_MCP_TOKEN ? 'DOT_MCP_TOKEN' : '';
            note(`approved in Epoch · token saved to ${tokenFile(name)}${envTok ? ` (unset ${envTok} to use it)` : ''}`);
          }
          catch (e) { note(`approved in Epoch, but the token could not be saved: ${e.code || e.message}`); }
          return;
        }
        if (kind === 'hello') { if (!m.approved) note('Epoch will ask its owner to approve this agent on the first tool call'); return; }
        if (m && m.id !== undefined) waiting.delete(m.id);
        out(l); // MCP JSON-RPC from Epoch, verbatim
      }, 64 * 1024 * 1024, () => s.destroy());
      s.on('close', () => { link = null; failAll('Epoch closed the connection · try again'); });
      s.on('error', () => {});
      return s;
    }, e => { link = null; throw e; });
    return link;
  }

  let chain = Promise.resolve(); // agent lines reach Epoch in order
  lines(process.stdin, l => {
    chain = chain.then(async () => {
      let m = null;
      try { m = JSON.parse(l); } catch {}
      if (name == null) name = nameOf(argv, m);
      const isRequest = m && typeof m.method === 'string' && m.id !== undefined && m.id !== null;
      const local = m && typeof m.method === 'string' && ({ initialize: () => initializeResult(m.params, version()), ping: () => ({}), 'tools/list': () => ({ tools: DEFS }) })[m.method];
      if (local) { if (isRequest) out({ jsonrpc: '2.0', id: m.id, result: local() }); return; }
      if (m && typeof m.method === 'string' && m.method.startsWith('notifications/') && !link) return; // nothing for Epoch to hear yet
      try {
        const s = await up();
        if (isRequest) waiting.add(m.id);
        s.write(l + '\n');
      } catch (e) {
        if (!isRequest) return;
        // a tool call while Epoch is closed is the tool's error (the agent can tell its user), not a broken server
        if (m.method === 'tools/call') out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: e.message }], isError: true } });
        else out({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: e.message } });
      }
    });
  }, 4 * 1024 * 1024, () => note('dropped an oversized line'));
  process.stdin.on('end', () => chain.then(() => link && link.then(s => s.end(), () => {})).then(() => process.exit(0)));
}

let ver = null;
/** Epoch's version when the bridge runs from the source tree; '0' in the packaged app (package.json stays in the archive). */
function version() { if (ver == null) { try { ver = String(require('../package.json').version); } catch { ver = '0'; } } return ver; }

module.exports = { candidates, discoveryPath, tokenFile, nameOf, main };

if (require.main === module) {
  if (process.argv.includes('--selftest')) {
    const assert = require('node:assert/strict');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-mcp-bin-'));
    try {
      // never the real profile: an override folder, and the token file in a temp dir
      delete process.env.DOT_USER_DATA;
      process.env.EPOCH_USER_DATA = tmp;
      assert.deepEqual(candidates(), [path.join(tmp, 'mcp.json')]);
      assert.equal(discoveryPath(), path.join(tmp, 'mcp.json'));
      // EPOCH_X takes precedence, DOT_X stays readable as fallback
      process.env.DOT_USER_DATA = path.join(tmp, 'old-ud');
      assert.deepEqual(candidates(), [path.join(tmp, 'mcp.json')]);
      delete process.env.EPOCH_USER_DATA;
      assert.deepEqual(candidates(), [path.join(tmp, 'old-ud', 'mcp.json')]);
      delete process.env.DOT_USER_DATA;
      process.env.EPOCH_USER_DATA = tmp;

      delete process.env.EPOCH_MCP_TOKEN_FILE;
      delete process.env.DOT_MCP_TOKEN_FILE;
      delete process.env.EPOCH_MCP_PROFILE;
      delete process.env.DOT_MCP_PROFILE;
      assert.ok(tokenFile('Claude Code').endsWith(path.join('.config', 'epoch', 'mcp', 'claude-code.token')));
      process.env.DOT_MCP_PROFILE = 'work';
      assert.ok(tokenFile('Claude Code').endsWith(path.join('.config', 'epoch', 'mcp', 'claude-code@work.token')));
      process.env.EPOCH_MCP_PROFILE = 'play';
      assert.ok(tokenFile('Claude Code').endsWith(path.join('.config', 'epoch', 'mcp', 'claude-code@play.token')));
      delete process.env.EPOCH_MCP_PROFILE;
      delete process.env.DOT_MCP_PROFILE;
      assert.ok(tokenFile('../../etc').endsWith(path.join('mcp', 'etc.token')), 'a name never escapes the token folder');
      process.env.DOT_MCP_TOKEN_FILE = path.join(tmp, 'legacy', 't.token');
      assert.equal(tokenFile('x'), path.join(tmp, 'legacy', 't.token'));
      process.env.EPOCH_MCP_TOKEN_FILE = path.join(tmp, 'sub', 't.token');
      assert.equal(tokenFile('x'), path.join(tmp, 'sub', 't.token'));
      delete process.env.DOT_MCP_TOKEN_FILE;
      delete process.env.EPOCH_MCP_TOKEN;
      delete process.env.DOT_MCP_TOKEN;
      assert.equal(readToken('x'), null);
      saveToken('x', 'tok-123');
      assert.equal(readToken('x'), 'tok-123');
      assert.equal(fs.statSync(tokenFile('x')).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.dirname(tokenFile('x'))).mode & 0o777, 0o700);
      process.env.DOT_MCP_TOKEN = 'from-dot-env';
      assert.equal(readToken('x'), 'from-dot-env');
      process.env.EPOCH_MCP_TOKEN = 'from-env';
      assert.equal(readToken('x'), 'from-env');
      delete process.env.EPOCH_MCP_TOKEN;
      delete process.env.DOT_MCP_TOKEN;
      delete process.env.EPOCH_MCP_NAME;
      delete process.env.DOT_MCP_NAME;
      const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code', version: '2' } } };
      assert.equal(nameOf([], init), 'claude-code');
      process.env.DOT_MCP_NAME = 'legacy-agent';
      assert.equal(nameOf([], init), 'legacy-agent');
      process.env.EPOCH_MCP_NAME = 'epoch-agent';
      assert.equal(nameOf([], init), 'epoch-agent');
      delete process.env.EPOCH_MCP_NAME;
      delete process.env.DOT_MCP_NAME;
      assert.equal(nameOf(['--name', 'mine'], init), 'mine');
      assert.equal(nameOf([], { method: 'ping' }), 'mcp agent');
      assert.equal(nameOf([], null), 'mcp agent');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    console.log('epoch-mcp self-check ok');
  } else {
    main().catch(e => { process.stderr.write(String(e && e.message || e) + '\n'); process.exit(1); });
  }
}
