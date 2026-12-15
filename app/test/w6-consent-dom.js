// Run the production sheet with a tiny DOM; no animation frames or Electron are needed.
'use strict';
module.exports = () => {
  const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
  let document;
  class Node {
    constructor(tag = 'div', cls = '', text = '') { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.dataset = {}; this.style = {}; this.events = {}; this.hidden = false; this.text = text; this.classes = new Set((cls || '').split(' ')); }
    get classList() { return { add: (...xs) => xs.forEach(x => this.classes.add(x)), remove: (...xs) => xs.forEach(x => this.classes.delete(x)), contains: x => this.classes.has(x) }; }
    get textContent() { return this.text + this.children.map(n => n.textContent).join(''); }
    set textContent(value) { this.text = value; this.children = []; }
    get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }
    append(...nodes) { for (const n of nodes) this.insertBefore(n, null); }
    prepend(n) { this.insertBefore(n, this.children[0]); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    insertBefore(n, next) { n.remove(); const i = this.children.indexOf(next); this.children.splice(i < 0 ? this.children.length : i, 0, n); n.parentNode = this; }
    remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
    setAttribute(k, v) { this.attrs[k] = v; }
    removeAttribute(k) { delete this.attrs[k]; }
    contains(n) { return n === this || this.children.some(c => c.contains(n)); }
    focus() { document.activeElement = this; }
    querySelectorAll(selector) { return this.children.flatMap(n => [...(selector.split(', ').some(t => n.tagName.toLowerCase() === t) || selector.startsWith('[data-choice=') && n.dataset.choice === selector.match(/"(.*?)"/)[1] ? [n] : []), ...n.querySelectorAll(selector)]); }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; }
    addEventListener(k, fn) { this.events[k] = fn; }
    getBoundingClientRect() { return { left: 42 }; }
  }
  const el = (tag, cls, text) => new Node(tag, cls, text), term = el('div'), promptEl = el('div'), promptText = el('span'), promptChoices = el('div'), end = el('span');
  document = { body: el('body'), head: el('head'), activeElement: null }; document.body.append(term); term.append(promptEl, end); promptEl.append(promptText, promptChoices);
  promptText.scrollWidth = 100; promptText.clientWidth = 400;
  const timers = new Map(), events = {}, window = { epochPanelPresets: require('../pages/panel-presets') }; let seq = 0, overlays = 0;
  const context = vm.createContext({ window, document, el, term, promptEl, promptText, promptChoices, shownPrompt: null,
    location: { search: '' }, URLSearchParams, isRail: false, isSplit: false, innerWidth: 800,
    epoch: { on: (name, fn) => { events[name] = fn; } }, addEventListener: (name, fn) => { events[name] = fn; },
    syncOverlay: () => { overlays++; }, motionDuration: () => 120,
    setTimeout: fn => { timers.set(++seq, fn); return seq; }, clearTimeout: id => timers.delete(id) });
  vm.runInContext(fs.readFileSync(require.resolve('../shell/consent-sheet'), 'utf8'), context);
  const sync = window.epochConsent.sync, short = { kind: 'permission', choices: [{ id: 'allow' }, { id: 'cancel' }], safe: 'cancel' };
  sync(short); assert.equal(window.epochConsent.open(), false); assert.equal(promptEl.parentNode, term);
  const add = el('button'), cancel = el('button'); add.dataset.choice = 'add'; cancel.dataset.choice = 'cancel'; promptChoices.append(add, cancel);
  promptText.scrollWidth = 500; sync(short); assert.equal(promptEl.parentNode, document.body); assert.equal(window.epochConsent.open(), true);
  promptText.scrollWidth = 100; sync(short); assert.equal(promptEl.parentNode, term, 'a resized card returns to the bar when its text fits');
  const extension = { kind: 'extension', choices: [{ id: 'add' }, { id: 'cancel' }], origin: '<script>inert</script>', text: 'add to Epoch? It can read and change everything on every site, including your sign-in cookies', safe: 'cancel', symbols: require('../data/consent-symbols.json') };
  sync(extension); assert.equal(promptEl.parentNode, document.body); assert.equal(promptEl.attrs['aria-describedby'], 'promptText');
  assert.ok(promptEl.textContent.includes('<script>inert</script>')); assert.ok(promptEl.textContent.includes('Read your sign-in cookies'));
  assert.equal(promptChoices.children[0], add, 'the original guarded reply buttons are reused');
  add.focus(); let prevented = 0;
  promptEl.events.keydown({ key: 'Tab', target: add, preventDefault: () => prevented++ }); assert.equal(document.activeElement, cancel);
  promptEl.events.keydown({ key: 'ArrowRight', target: cancel, preventDefault: () => prevented++ }); assert.equal(document.activeElement, add); assert.equal(prevented, 2);
  promptEl.events.keydown({ key: 'Enter', target: add, preventDefault() { throw Error('Enter must remain a native focused-button action'); } });
  sync(extension); assert.equal(document.activeElement, add, 'resizing preserves action focus');
  promptEl.hidden = true; sync(null); assert.equal(window.epochConsent.open(), false); assert.equal(timers.size, 1, 'closing uses a timer, never an animation frame');
  promptEl.hidden = false; sync(extension); assert.equal(timers.size, 0, 'a new prompt cancels the old exit');
  promptEl.hidden = true; sync(null); for (const fn of timers.values()) fn(); timers.clear();
  assert.equal(promptEl.parentNode, term); assert.ok(!promptEl.classList.contains('consent-sheet')); assert.ok(overlays > 0);
};
