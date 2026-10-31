// Real renderer functions with deterministic timers; no Electron or owner data.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../shell/shell.js'), 'utf8');
const part = (a, b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
class Node {
  constructor(cls = '') { this.children = []; this.dataset = {}; this.style = { setProperty() {}, removeProperty() {} }; this.attrs = {}; this.classes = new Set(cls.split(' ')); this.hidden = false; this.parts = new Map(); this.textContent = ''; this.animations = []; }
  get classList() { return { contains: c => this.classes.has(c), add: c => this.classes.add(c), remove: c => this.classes.delete(c), toggle: (c, v) => v ? this.classes.add(c) : this.classes.delete(c) }; }
  get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
  get offsetLeft() { return this.parentElement ? this.parentElement.children.indexOf(this) * 112 : 0; }
  get offsetTop() { return 0; }
  get isConnected() { return !!this.parentElement; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  querySelector(q) { if (!this.parts.has(q)) this.parts.set(q, new Node()); return this.parts.get(q); }
  append(n) { this.insertBefore(n, null); }
  replaceChildren(...nodes) { for (const n of [...this.children]) n.remove(); for (const n of nodes) this.append(n); }
  insertBefore(n, next) { n.remove(); const i = next ? this.children.indexOf(next) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, n); n.parentElement = this; }
  remove() { if (this.parentElement) { const a = this.parentElement.children; a.splice(a.indexOf(this), 1); this.parentElement = null; } }
  scrollIntoView() {}
  animate(frames, timing) { this.animations.push({ frames, timing }); }
}
let token = 120, computed = '0.12s', timer = 0;
const timers = new Map(), calls = [], nodes = new Map(), $ = id => { if (!nodes.has(id)) { const n = new Node(); n.hidden = true; nodes.set(id, n); } return nodes.get(id); };
const clock = () => { const work = [...timers.values()]; timers.clear(); work.forEach(fn => fn()); };
const context = vm.createContext({ $, window: {}, document: { body: new Node(), documentElement: new Node(), activeElement: null },
  el: () => new Node(), getComputedStyle: () => ({ transitionDuration: computed, getPropertyValue: () => 'cubic-bezier(.2,0,0,1)' }),
  setTimeout: (fn, ms) => { assert.ok(ms >= 0); timers.set(++timer, fn); return timer; }, clearTimeout: id => timers.delete(id),
  call: x => x, dot: { ui: { overlay: (...args) => calls.push(args) } },
  menu: $('#menu'), panel: $('#agent'), suggest: $('#suggest'), list: $('#list'), profileMenu: $('#profileMenu'), startPanel: $('#startPanel'), shieldMenu: $('#shieldMenu'), takeOverMenu: $('#takeOverMenu'), tabSearch: $('#tabSearch'),
  overlayOn: false, overlayPage: false, drag: null, tabsEl: new Node(), tabNodes: new Map(), labelNodes: new Map(), groupList: [], tabs: [], activeId: 0, shownActive: 0,
  editing: 0, editPending: 0, reordering: false, settle: null, isRail: false, PIN_STEP: 32,
  makeTab: id => { const n = new Node('tab'); n.dataset.id = id; return n; }, makeLabel: id => { const n = new Node('glabel'); n.dataset.group = id; return n; },
  renderLabel() {}, paintGroup() {}, setIcon() {}, favOk: () => false, edges() {}, editGroup() {} });
vm.runInContext(part('let overlayClose =', '// ---------- tabs'), context);
assert.equal(vm.runInContext("motionDuration('--t-quick')", context), 120);
computed = '1.44s'; assert.equal(vm.runInContext("motionDuration('--t-quick')", context), 1440);
computed = '0s'; assert.equal(vm.runInContext("motionDuration('--t-quick')", context), 0); computed = '.12s';
const run = code => vm.runInContext(code, context);
run('menu.hidden=false;syncOverlay()'); assert.deepEqual(calls.at(-1), [true, false]);
run('menu.hidden=true;syncOverlay();syncOverlay()'); assert.equal(timers.size, 1); assert.equal(calls.at(-1)[0], true);
run('suggest.hidden=false;syncOverlay()'); clock(); assert.equal(calls.at(-1)[0], true, 'reopening cancels the pending shrink');
run('suggest.hidden=true;syncOverlay()'); clock(); assert.deepEqual(calls.at(-1), [false, false]);
computed = '0s'; run('menu.hidden=false;syncOverlay();menu.hidden=true;syncOverlay()'); assert.equal(timers.size, 0); assert.equal(calls.at(-1)[0], false, 'reduced motion closes immediately'); computed = '.12s';
context.window.dotWave2 = { sheetOpen: () => false, pageOpen: () => true };
run('syncOverlay()'); assert.deepEqual(calls.at(-1), [true, true]); run('menu.hidden=false;syncOverlay()'); assert.deepEqual(calls.at(-1), [true, false]);
context.window.dotWave2 = undefined; run('menu.hidden=true;syncOverlay()'); clock();
vm.runInContext(part('function renderTabs()', 'const PIN_STEP ='), context);
run("tabs=[{id:1,title:'Home',isHome:true},{id:2,title:'Notes'},{id:3,title:'Radio'}];activeId=2;renderTabs()");
const notes = context.tabNodes.get(2); run('renderTabs()'); assert.equal(context.tabNodes.get(2), notes);
run('tabs=[tabs[2],tabs[0],tabs[1]];renderTabs()'); assert.equal(context.tabsEl.children.map(n => n.dataset.id).join(','), '3,1,2'); assert.ok(notes.animations.length, 'moved neighbours FLIP');
run('tabs=tabs.filter(t=>t.id!==2);renderTabs()'); assert.equal(context.tabNodes.has(2), false); assert.ok(notes.isConnected && notes.inert && notes.classList.contains('leaving')); assert.equal(notes.getAttribute('aria-hidden'), 'true'); assert.equal(notes.getAttribute('aria-selected'), 'false'); clock(); assert.equal(notes.isConnected, false);
computed = '0s'; run('tabs=tabs.slice(0,1);renderTabs()'); assert.equal(context.tabsEl.children.length, 1); computed = '.12s';
context.bmEl = new Node(); context.bmEl.hidden = true; context.bmBar = true; context.bms = []; context.BAR_FOLDER = /bar/;
vm.runInContext(part('function renderBookmarks()', "bmEl.addEventListener('click'"), context);
run('renderBookmarks()'); assert.equal(context.bmEl.hidden, false);
run('bmBar=false;renderBookmarks()'); assert.ok(context.bmEl.hidden); assert.equal(calls.at(-1)[0], true, 'bookmark exit retains the native shell'); clock(); assert.equal(calls.at(-1)[0], false);
const box = new Node(), makeRow = (key, text, selected) => { const n = new Node(); n.dataset.motionKey = key; n.textContent = text; n.setAttribute('aria-selected', selected); return n; };
context.box = box; context.rows = [makeRow('a','Address',true),makeRow('b','Search',false)]; run('paintRows(box,rows)'); const row = box.children[0];
context.rows = [makeRow('a','Address',false),makeRow('b','Search',true)]; run('paintRows(box,rows)'); assert.equal(box.children[0], row); assert.equal(row.getAttribute('aria-selected'), 'false');
context.rows = [makeRow('b','Search',true)]; run('paintRows(box,rows)'); assert.equal(box.children.length, 1); assert.equal(box.children[0].dataset.motionKey, 'b');
console.log('shell motion self-check ok · computed timings, overlay close/reopen/page-only/reduced motion, keyed tabs, delayed removal, FLIP and stable selected rows');
