// Local MCP endpoint inside Dot: a Unix-domain socket that the stdio bridge (bin/dot-mcp.js) connects to. Each agent
// presents a per-agent token (agents-registry.js); an unknown agent triggers a one-time approval card in Dot. Approved
// agents drive GHOST tabs (unlimited) and may call login(site) (vault fill, never revealing a password); never payment
// actions, never keys/vault contents/history dumps. Main process; node:net is required inside functions.
// OWNER: MCP builder (pass 4). Contract: ARCHITECTURE.md 16. Never listens in test mode. Self-check: node mcp-server.js
'use strict';

const path = require('node:path');

// Socket + a discovery file so bin/dot-mcp.js can find a running Dot. Both live under userData, 0o600.
const SOCK = 'mcp.sock';
const DISCOVERY = 'mcp.json'; // { socket:'<abs path>', pid, startedAt }

/** The tools an approved outside agent may call. No payment actions; no key/vault/history access. */
const TOOLS = Object.freeze(['ghost.open', 'ghost.list', 'ghost.navigate', 'ghost.read', 'ghost.click', 'ghost.type',
  'ghost.screenshot', 'ghost.close', 'login']);

function socketPath(dir) { return path.join(dir, SOCK); }

/**
 * TODO(MCP): on register (unless ctx.isTest), create the socket (unlink a stale one first, 0o600), write the discovery
 * file, and accept line-delimited JSON-RPC. Per connection: require a token (agents-registry.verify); an unknown token
 * -> ctx.prompt approval card -> agents-registry.approve + hand back the token once. Route TOOLS to ghost.js / autofill
 * (login). Refuse anything not in TOOLS. Close the socket on app quit. In test mode do nothing (no socket, no approvals).
 */
function register(ctx) {
  register.ctx = ctx;
  if (ctx.isTest) return; // tests never open the socket or prompt for approvals
  // TODO(MCP): start the socket server here.
}

module.exports = { SOCK, DISCOVERY, TOOLS, socketPath, register };

// node mcp-server.js : the pure bits (tool allow-list, socket path). No socket is opened here.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(TOOLS.includes('login') && TOOLS.includes('ghost.open'));
  assert.ok(!TOOLS.some(t => /pay|card|key|vault|history/.test(t)), 'no payment/key/vault/history tools');
  assert.equal(socketPath('/tmp/x'), '/tmp/x/mcp.sock');
  // test mode never starts the socket
  let started = false;
  register({ isTest: true, handle: () => { started = true; } });
  assert.ok(!started);
  console.log('mcp-server stub self-check ok');
}
