// Tab actions: the tab and group menus (native, built here, shown by main), duplicate, close others / to the right, move
// to a new window, mute, and the bar's tab commands. OWNER: ACTIONS builder (the tab pass). Contract: ARCHITECTURE.md 27.3,
// 27.7, 27.10 and 27.11. The model (order, groups, pins, mute state) is tabs.js; a new window comes from ctx.newWindow.
// Electron is required inside functions only.
'use strict';

const OPS = Object.freeze(['pin', 'unpin', 'reload', 'mute', 'unmute', 'duplicate', 'close-others', 'close-right',
  'move-window', 'group', 'ungroup', 'split-left', 'split-right']);
const SOON = { ok: false, error: 'internal', message: 'tab actions are coming in the tab pass' };

let popup = null;   // (template, win) => void; tests record the menu instead of showing a real one
let lastMenu = null;

/**
 * One op on the sender's window (m = its TabManager, P its profile). args: {id?, text?, ctx?} (id omitted = the active tab).
 * TODO(ACTIONS): every op of 27.11.
 */
async function act(_P, _m, _op, _args = {}) { return SOON; }

/**
 * The tab's menu (27.7). split: split.js's splitItems for this tab. TODO(ACTIONS): the full menu; the stub keeps
 * pass D1's (Split with…, Swap sides, Leave split, Close tab).
 */
function menuItems(m, id, _P, { split = [] } = {}) {
  const live = fn => () => { if (m.has(id)) fn(); };
  return [...split, { type: 'separator' }, { label: 'Close tab', click: live(() => m.close(id)) }];
}

/** The group label's menu (27.7). TODO(ACTIONS). */
function groupMenuItems(_m, _gid, _P) { return []; }

/** IPC (27.11): tabs:act and groups:menu (shell). TODO(ACTIONS). */
function register(ctx) {
  if (ctx.isTest && !popup) popup = t => { lastMenu = t; }; // never a real menu in a test
  ctx.handle('tabs:act', p => (OPS.includes(p.op) ? SOON : { ok: false, error: 'bad-input' }));
  ctx.handle('groups:menu', () => SOON);
}

/** Tests: fn(template, win) instead of the real menu (null: back to the real one; under ctx.isTest the default records). */
function _setPopup(fn) { popup = typeof fn === 'function' ? fn : null; }

module.exports = { OPS, act, menuItems, groupMenuItems, register, _setPopup, _lastMenu: () => lastMenu, _popup: () => popup };

// node tab-actions.js (npm run check): the stub keeps pass D1's tab menu; the handlers are registered.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const closed = [], m = { has: id => id === 1, close: id => closed.push(id) };
  const t = menuItems(m, 1, null, { split: [{ label: 'Split with…' }] });
  assert.deepEqual(t.map(i => i.label || i.type), ['Split with…', 'separator', 'Close tab']);
  t[2].click(); assert.deepEqual(closed, [1]);
  assert.deepEqual(menuItems({ has: () => false, close: id => closed.push(id) }, 2).map(i => i.label || i.type), ['separator', 'Close tab']);
  const h = {}; register({ isTest: true, handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepEqual(Object.keys(h).sort(), ['groups:menu', 'tabs:act']);
  assert.equal(h['tabs:act']({ op: 'nope' }).error, 'bad-input');
  console.log('tab-actions self-check ok');
}
