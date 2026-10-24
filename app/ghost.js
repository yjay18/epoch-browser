// Ghost-tab manager: hidden WebContentsViews that AIs (Dot's own agent, plugins, MCP) drive instead of the owner's
// visible tabs. Ghosts are VISIBLE to the owner through a count badge + ghost panel (live thumbnail, owner, current step,
// cost, Stop / Take over / Peek). Main process; Electron is required inside functions. OWNER: GHOST builder (pass 4).
// Contract: ARCHITECTURE.md 16. Self-check: node ghost.js
'use strict';

const DOT_AGENT_CAP = 4; // Dot's own agents: at most this many ghost tabs per task (configurable). MCP/plugins: unlimited.

// A ghost: { id, owner, ownerKind:'agent'|'plugin'|'mcp', space, isolated, step, cost, view, wc, createdAt }
let seq = 0;
const ghosts = new Map(); // id -> ghost

/** Owners are capped only for Dot's own agents. @returns {boolean} */
function underCap(ownerKind, taskCount, cap = DOT_AGENT_CAP) { return ownerKind !== 'agent' || taskCount < cap; }

/** Public list for the badge/panel and for `tabs:update`-style events. No WebContents leaks out. */
function list() {
  return [...ghosts.values()].map(g => ({ id: g.id, owner: g.owner, ownerKind: g.ownerKind, space: g.space,
    isolated: !!g.isolated, step: g.step || '', cost: g.cost || 0, url: g.url || '' }));
}

/**
 * Manager API shared by Dot's agent, plugins (future) and MCP. The caller gets a ghost handle shaped like tabs.pageFor
 * (isHome/url/title/exec/navigate) plus report(step), so the panel can show what it is doing.
 * TODO(GHOST): open/get/navigate/read/click/type/screenshot/close, with the per-task cap for ownerKind 'agent', the
 * current space's session by default or an isolated throwaway session when asked, and ctx.send('ghosts:update', list()).
 */
function open(/* { owner, ownerKind, space, isolated, taskCount } */) { throw Object.assign(new Error('ghost tabs not built'), { code: 'internal' }); }
function get(id) { return ghosts.get(id) || null; }
function close(/* id */) {}
/** Take over: hand a ghost's WebContents to tabs.create({ webContents }) as a normal visible tab, then drop the ghost. */
function takeOver(/* id */) { return { ok: false, error: 'internal', message: 'ghost takeover not built yet' }; }

/**
 * TODO(GHOST): register ghosts:list {} / ghosts:open {} (open the ghost panel tab) from the shell, and
 *   ghosts:stop {id}, ghosts:take-over {id}, ghosts:peek {id,on} from the ghost panel page ('ghosts').
 * Thumbnails: capturePage() per ghost, pushed as 'ghosts:thumb' {id, dataUrl}. Peek adds the ghost view on top of the
 * active tab view (below the shell: ctx.raiseShell) and removes it on un-peek.
 */
function register(ctx) {
  ctx.handle('ghosts:list', () => ({ ok: true, ghosts: list(), cap: DOT_AGENT_CAP }), ['shell', 'ghosts']);
  ctx.handle('ghosts:open', () => ({ ok: true, id: require('./tabs').openGhosts() }));
  ctx.handle('ghosts:stop', () => ({ ok: true }), 'ghosts');
  ctx.handle('ghosts:take-over', () => takeOver(), 'ghosts');
  ctx.handle('ghosts:peek', () => ({ ok: true }), 'ghosts');
}

module.exports = { DOT_AGENT_CAP, underCap, list, open, get, close, takeOver, register };

// node ghost.js : the pure cap logic (view management is built by the GHOST builder).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(underCap('mcp', 999));           // outside agents are unlimited
  assert.ok(underCap('agent', 3));           // under the default cap of 4
  assert.ok(!underCap('agent', 4));          // at the cap
  assert.ok(underCap('agent', 4, 8));        // configurable cap
  assert.deepEqual(list(), []);
  console.log('ghost stub self-check ok');
}
