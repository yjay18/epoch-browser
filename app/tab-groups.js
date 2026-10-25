// Tab groups: names, colours, the order rules and the tab model's IPC (drag commits, group edits, the tab search list).
// OWNER: MODEL builder (the tab pass). Contract: ARCHITECTURE.md 27.2, 27.4, 27.8 and 27.11. The groups themselves live in
// each window's TabManager (tabs.js); this module holds the pure helpers and the handlers. No Electron at the top level.
'use strict';

const { PALETTE } = require('./profiles');

const NAMES = ['Orange', 'Blue', 'Green', 'Purple', 'Yellow', 'Red', 'Grey'];
/** The group colours: the profile palette, in its order, with the names the group menu shows. */
const COLORS = Object.freeze(PALETTE.map((hex, i) => Object.freeze({ hex, name: NAMES[i] || 'Colour ' + (i + 1) })));
const MAX_NAME = 40;
const MAX_GROUPS = 50; // per space
const CTRL = /[\u0000-\u001f\u007f-\u009f]/;
const SOON = { ok: false, error: 'internal', message: 'tab groups are coming in the tab pass' };

/** A group name: a string, trimmed, no control characters, at most 40 characters ('' = unnamed). @returns {string|null} */
function cleanName(v) {
  if (typeof v !== 'string' || CTRL.test(v)) return null;
  const s = v.trim();
  return s.length <= MAX_NAME ? s : null;
}
/** @returns {boolean} one of the palette's hex values */
const isColor = c => typeof c === 'string' && PALETTE.includes(c);
/** The first palette colour not in used, else the next one round. @returns {string} */
function nextColor(used = []) {
  const taken = new Set(Array.isArray(used) ? used : []);
  return PALETTE.find(c => !taken.has(c)) || PALETTE[taken.size % PALETTE.length];
}
/**
 * Pure (27.2): [{id, pinned, group, with, side}] in strip order -> the order invariants 1-3 give with the least movement.
 * TODO(MODEL): the stub returns a copy of its input.
 */
function order(entries) { return Array.isArray(entries) ? entries.slice() : []; }

/** IPC (27.11). TODO(MODEL): each handler acts on tabs.of(meta.profile), the sender's window inside a handler (27.3). */
function register(ctx) {
  ctx.handle('tabs:move', () => SOON);
  ctx.handle('tabs:move-group', () => SOON);
  ctx.handle('groups:update', () => SOON);
  ctx.handle('tabs:all', () => SOON);
}

module.exports = { COLORS, MAX_NAME, MAX_GROUPS, cleanName, isColor, nextColor, order, register };

// node tab-groups.js (npm run check): the helpers, and the handlers registered.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(COLORS.map(c => c.hex), PALETTE); assert.equal(COLORS[0].name, 'Orange'); assert.ok(Object.isFrozen(COLORS[0]));
  assert.equal(cleanName('  Research '), 'Research'); assert.equal(cleanName(''), ''); assert.equal(cleanName('x'.repeat(41)), null);
  for (const bad of [null, 3, 'a\nb', 'a\u0007']) assert.equal(cleanName(bad), null, String(bad));
  assert.ok(isColor(PALETTE[2]) && !isColor('#000000') && !isColor('red'));
  assert.equal(nextColor([]), PALETTE[0]); assert.equal(nextColor([PALETTE[0], PALETTE[1]]), PALETTE[2]);
  assert.equal(nextColor(PALETTE), PALETTE[0], 'every colour in use: round again');
  const h = {}; register({ handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepEqual(Object.keys(h).sort(), ['groups:update', 'tabs:all', 'tabs:move', 'tabs:move-group']);
  console.log('tab-groups self-check ok');
}
