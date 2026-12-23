// Real renderer functions with deterministic timers; no Electron or owner data.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../shell/shell.js'), 'utf8');
const part = (a, b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
class Node {
  constructor(cls = '') { this.children = []; this.dataset = {}; const props = new Map(); this.style = { setProperty(k,v) { props.set(k,v); }, getPropertyValue(k) { return props.get(k); }, removeProperty(k) { props.delete(k); } }; this.attrs = {}; this.classes = new Set(cls.split(' ')); this.hidden = false; this.parts = new Map(); this.textContent = ''; this.animations = []; this.scrolls = []; }
  get classList() { return { contains: c => this.classes.has(c), add: c => this.classes.add(c), remove: c => this.classes.delete(c), toggle: (c, v) => v ? this.classes.add(c) : this.classes.delete(c) }; }
  get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
  get offsetLeft() { return this.parentElement ? this.parentElement.children.indexOf(this) * 112 : 0; }
  get offsetTop() { return this.parentElement?.rail ? this.parentElement.children.indexOf(this) * 39 : 0; }
  get offsetWidth() { return 112; }
  get offsetHeight() { return 34; }
  get isConnected() { return !!this.parentElement; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  hasAttribute(k) { return Object.hasOwn(this.attrs,k); }
  removeAttribute(k) { delete this.attrs[k]; }
  querySelector(q) { if (!this.parts.has(q)) this.parts.set(q, new Node()); return this.parts.get(q); }
  append(n) { this.insertBefore(n, null); }
  replaceChildren(...nodes) { for (const n of [...this.children]) n.remove(); for (const n of nodes) this.append(n); }
  insertBefore(n, next) { n.remove(); const i = next ? this.children.indexOf(next) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, n); n.parentElement = this; }
  remove() { if (this.parentElement) { const a = this.parentElement.children; a.splice(a.indexOf(this), 1); this.parentElement = null; } }
  getBoundingClientRect() { const left = this.offsetLeft, top = this.offsetTop; return { left, top, right:left + (this.parentElement ? 112 : 224), bottom:top + 34 }; }
  scrollIntoView(opts) { this.scrolls.push(opts); }
  addEventListener() {}
  checkVisibility() { return !this.hidden; }
  animate(frames, timing) { this.animations.push({ frames, timing }); }
}
let token = 120, computed = '0.12s', timer = 0;
const timers = new Map(), calls = [], nodes = new Map(), $ = id => { if (!nodes.has(id)) { const n = new Node(); n.hidden = true; nodes.set(id, n); } return nodes.get(id); };
const clock = () => { const work = [...timers.values()]; timers.clear(); work.forEach(fn => fn()); };
const context = vm.createContext({ $, sideTabs: () => false, window: {}, document: { body: new Node(), documentElement: new Node(), activeElement: null, addEventListener() {} },
  shortcutText: text => require("../shortcuts").display(text, "darwin"),
  el: () => new Node(), getComputedStyle: () => ({ transitionDuration: computed, getPropertyValue: () => 'cubic-bezier(.2,0,0,1)' }),
  setTimeout: (fn, ms) => { assert.ok(ms >= 0); timers.set(++timer, fn); return timer; }, clearTimeout: id => timers.delete(id),
  call: x => x, epoch: { ui: { overlay: (...args) => calls.push(args) } },
  menu: $('#menu'), panel: $('#agent'), suggest: $('#suggest'), list: $('#list'), profileMenu: $('#profileMenu'), startPanel: $('#startPanel'), shieldMenu: $('#shieldMenu'), takeOverMenu: $('#takeOverMenu'), tabSearch: $('#tabSearch'),
  overlayOn: false, overlayPage: false, drag: null, tabsEl: new Node(), tabNodes: new Map(), labelNodes: new Map(), groupList: [], tabs: [], activeId: 0, shownActive: 0,
  editing: 0, editPending: 0, reordering: false, settle: null, isRail: false, PIN_STEP: 32, picked: new Set(), // §190
  makeTab: id => { const n = new Node('tab'); n.dataset.id = id; return n; }, makeLabel: id => { const n = new Node('glabel'); n.dataset.group = id; return n; },
  renderLabel() {}, paintGroup() {}, setIcon() {}, favOk: () => false, edges() {}, editGroup() {} });
vm.runInContext(part('const addressFloat =', 'const norm ='), context);
vm.runInContext(part('let overlayClose =', '// ---------- tabs'), context);
assert.equal(vm.runInContext("motionDuration('--t-quick')", context), 120);
computed = '1.44s'; assert.equal(vm.runInContext("motionDuration('--t-quick')", context), 1440);
computed = '0s'; assert.equal(vm.runInContext("motionDuration('--t-quick')", context), 0); computed = '.12s';
const run = code => vm.runInContext(code, context);
run('menu.hidden=false;syncOverlay()'); assert.deepEqual(calls.at(-1), [true, false]);
assert.equal(context.document.body.classes.has('dimmed'),false,'menus do not dim the page');
run('panel.hidden=false;syncOverlay()'); assert.equal(context.document.body.classes.has('dimmed'),true); run('panel.hidden=true;syncOverlay()');
run('menu.hidden=true;syncOverlay();syncOverlay()'); assert.equal(timers.size, 1); assert.equal(calls.at(-1)[0], true);
run('suggest.hidden=false;syncOverlay()'); clock(); assert.equal(calls.at(-1)[0], true, 'reopening cancels the pending shrink');
run('suggest.hidden=true;syncOverlay()'); clock(); assert.deepEqual(calls.at(-1), [false, false]);
computed = '0s'; run('menu.hidden=false;syncOverlay();menu.hidden=true;syncOverlay()'); assert.equal(timers.size, 0); assert.equal(calls.at(-1)[0], false, 'reduced motion closes immediately'); computed = '.12s';
run("addressFloat.classList.add('open'); syncOverlay()");
assert.deepEqual(calls.at(-1), [true, false], 'an empty floating address field still covers the page');
assert.equal(context.document.body.classes.has('dimmed'), true);
run("addressFloat.classList.remove('open'); syncOverlay()"); clock();
assert.deepEqual(calls.at(-1), [false, false]);
context.window.epochWave2 = { sheetOpen: () => false, pageOpen: () => true };
run('syncOverlay()'); assert.deepEqual(calls.at(-1), [true, true]); run('menu.hidden=false;syncOverlay()'); assert.deepEqual(calls.at(-1), [true, false]);
context.window.epochWave2 = undefined; run('menu.hidden=true;syncOverlay()'); clock();
vm.runInContext(part('function renderTabs()', 'const PIN_STEP ='), context);
context.tabsEl.clientWidth = 175;
run('layoutPins(2)');
assert.equal(context.tabsEl.style.getPropertyValue('--pins'), '0px');
assert(context.tabsEl.classes.has('flow-pins'));
context.tabsEl.clientWidth = 176;
run('layoutPins(2)');
assert.equal(context.tabsEl.style.getPropertyValue('--pins'), '64px');
assert(!context.tabsEl.classes.has('flow-pins'));
run("tabs=[{id:1,title:'Home',isHome:true},{id:2,title:'Notes'},{id:3,title:'Radio'}];activeId=2;renderTabs()");
const notes = context.tabNodes.get(2); run('renderTabs()'); assert.equal(context.tabNodes.get(2), notes); assert.equal(notes.scrolls.length,0,'a fully visible tab never scrolls');
run('activeId=3;renderTabs()'); assert.equal(context.tabNodes.get(3).scrolls.at(-1).behavior,'smooth');
computed='0s'; run('activeId=1;renderTabs();activeId=3;renderTabs()'); assert.equal(context.tabNodes.get(3).scrolls.at(-1).behavior,'instant'); computed='.12s'; run('activeId=2;renderTabs()'); clock();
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
// Open stagger ignores hidden rows and gives later visible rows the capped delay, never a head start.
const motion = fs.readFileSync(require.resolve('../shell/motion.js'),'utf8'), visible = Array.from({length:10},()=>new Node()), hidden = new Node(); hidden.hidden=true;
const surface = { hidden:false, querySelectorAll:()=>[hidden,...visible] };
const stagger = vm.runInNewContext(motion.slice(motion.indexOf('function rows(n)'),motion.indexOf('  const observer'))+';rows',{pending:new Set()});
stagger(surface); assert.ok(!hidden.classes.has('motion-row')); assert.ok(visible.every(n=>n.classes.has('motion-row'))); assert.equal(visible[0].style.getPropertyValue('--row-i'),0); assert.equal(visible[9].style.getPropertyValue('--row-i'),7);
// Exercise the production pointer preview on both axes: neighbours open the slot before a drop is sent.
for (const rail of [false,true]) {
  const strip=new Node(), map=new Map(); strip.rail=rail; strip.clientLeft=strip.clientTop=strip.scrollLeft=strip.scrollTop=0; strip.querySelectorAll=()=>[];
  const model=[11,12,13].map(id=>{const n=new Node('tab');n.dataset.id=id;strip.append(n);map.set(id,n);return {id};});
  const preview=vm.createContext({tabsEl:strip,tabNodes:map,labelNodes:new Map(),tabs:model,groupList:[],isRail:rail,
    drag:{id:11,gid:0,pinned:false,from:{x:56,y:17},pane:''},autoScroll(){},paneAt:()=>'',showSplitDrop(){},cancelDrag(){assert.fail('valid preview cancelled');},getComputedStyle:()=>({rowGap:'5px',columnGap:'0px'})});
  vm.runInContext(part('const isTab =',"tabsEl.addEventListener('pointerdown'")+part('function markJoin(', '// The pane of the split'),preview);
  vm.runInContext('moveDrag({clientX:'+(rail?56:300)+',clientY:'+(rail?105:17)+'})',preview);
  assert.ok(map.get(11).classes.has('dragging')); assert.ok([12,13].every(id=>map.get(id).style.transform.includes(rail?'-39px':'-112px')),'neighbours shift along the '+(rail?'rail':'strip')); assert.equal(preview.drag.land.index,2);
  for (const t of model) { t.pinned=true; map.get(t.id).classes.add('pinned'); map.get(t.id).style.transform=''; }
  model[0].homeItem=true; map.get(11).classes.add('home-item'); map.get(11).hidden=true; // §160: the fixed Home keeps its node, hidden
  preview.drag={id:12,gid:0,pinned:true,from:{x:168,y:56},pane:''};
  vm.runInContext('moveDrag({clientX:-100,clientY:-100})',preview);
  assert.equal(preview.drag.land.index,1,'a pinned drag stays after Home on both axes');
  assert.equal(map.get(11).style.transform,'','Home never shifts out of its first slot during a preview');

}
console.log('shell motion self-check ok · overlay/dim lifecycle, keyed tabs, visible-only stagger, capped delays, scroll policy and strip/rail drag slots');

const groupCSS = fs.readFileSync(require.resolve('../shell/w6-tabs.css'), 'utf8');
const shellCSS = fs.readFileSync(require.resolve('../shell/shell.css'), 'utf8');
assert.ok(!/\.glabel[^{}]*\{[^}]*height:/.test(shellCSS), 'group geometry has one owner');
assert.match(groupCSS, /height: 32px; padding: 0 12px/);
assert.match(groupCSS, /\.glabel\.collapsed \{ height: 26px/);
assert.match(groupCSS, /left: -1px; right: -1px; bottom: -1px; height: 2px/);
assert.match(groupCSS, /top: -1px; bottom: -6px; right: auto; width: 2px/);
assert.ok(!/\.tab[^{}]*\{[^}]*border[^;]*var\(--[dg]*gc\)/.test(shellCSS + groupCSS), 'group colour belongs to the line');
