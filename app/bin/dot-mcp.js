#!/usr/bin/env node
// Dot MCP bridge: a tiny stdio <-> Unix-socket relay that an outside agent (Claude Code, etc.) launches. It finds the
// running Dot via the discovery file under Dot's userData, connects to the local socket, presents its per-agent token
// (DOT_MCP_TOKEN env, or asks Dot to approve on first run), and relays JSON-RPC between the agent's stdio and Dot.
// It holds NO secrets of its own and performs no browser actions itself — Dot does. OWNER: MCP builder (pass 4).
// Contract: ARCHITECTURE.md 16. See the README for adding it to Claude Code. Self-check: node bin/dot-mcp.js --selftest
'use strict';

const os = require('node:os');
const path = require('node:path');

// Where Dot writes its discovery file (userData). macOS default; override with DOT_USER_DATA.
function discoveryPath() {
  if (process.env.DOT_USER_DATA) return path.join(process.env.DOT_USER_DATA, 'mcp.json');
  return path.join(os.homedir(), 'Library', 'Application Support', 'Dot', 'mcp.json');
}

/** TODO(MCP): read the discovery file, connect to the socket, do the token handshake, relay stdio <-> socket as JSON-RPC. */
async function main() { throw new Error('dot-mcp bridge not built yet'); }

module.exports = { discoveryPath, main };

if (require.main === module) {
  if (process.argv.includes('--selftest')) {
    const assert = require('node:assert/strict');
    const p = discoveryPath();
    assert.ok(p.endsWith(path.join('Dot', 'mcp.json')) || p.endsWith(path.join(process.env.DOT_USER_DATA || 'Dot', 'mcp.json')));
    console.log('dot-mcp stub self-check ok');
  } else {
    main().catch(e => { process.stderr.write(String(e && e.message || e) + '\n'); process.exit(1); });
  }
}
