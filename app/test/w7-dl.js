// Renderer-only checks: no Electron, network, filesystem fixtures or native file actions.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const F = require('../pages/downloads-format');
async function selftest() {
  let document;
  class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attrs = {}; this.className = ''; this._text = ''; this.hidden = false; this.style = { setProperty() {} }; this.classList = { add: name => { this.className += ' ' + name; }, toggle() {}, remove() {}, contains: name => this.className.split(' ').includes(name) }; }
    get textContent() { return this._text + this.children.map(n => n.textContent).join(''); }
    set textContent(s) { this._text = String(s); this.children = []; }
    set innerHTML(s) { this.textContent = s; }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); if (n.tag === 'script') queueMicrotask(() => n.onload()); } }
    replaceChildren(...nodes) { this._text = ''; this.children = []; this.append(...nodes); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(type, fn) { (this.listeners ||= {})[type] = fn; }
    contains(n) { return this === n || this.children.some(c => c.contains(n)); }
    matches(s) { return s[0] === '.' ? this.className.split(' ').includes(s.slice(1)) : this.tag === s; }
    closest(s) { return this.matches(s) ? this : this.parent?.closest(s); }
    querySelectorAll(s) { if (s === 'footer button') return this.querySelector('footer')?.querySelectorAll('button') || []; return this.children.flatMap(n => [...(n.matches(s) ? [n] : []), ...n.querySelectorAll(s)]); }
    querySelector(s) { return this.querySelectorAll(s)[0]; }
    focus() { document.activeElement = this; }
    getBoundingClientRect() { return this.rect || { top: 42, bottom: 70, right: 1150 }; }
  }
  const button = new Node('button'), spend = new Node('button'), bar = new Node('div'), body = new Node('body'); bar.className = 'bar'; bar.rect = { top: 0, bottom: 81 }; bar.append(button, spend); body.append(bar);
  const root = new Node('html'), events = {}, window = { DotDownloadsFormat: F, dotPanelPresets: { symbol: () => '' } }, items = [], actions = [];
  document = { body, head: new Node('head'), documentElement: root, activeElement: button, createElement: tag => new Node(tag), getElementById: id => id === 'dl' ? button : id === 'spend' ? spend : body.children.find(n => n.id === id), querySelector: s => body.querySelector(s), addEventListener: (name, fn) => { events[name] = fn; } };
  let pending;
  const downloads = { list: () => pending || Promise.resolve({ ok: true, isTest: true, items, symbols: {} }), folder: async () => { actions.push('folder'); return { ok: true }; }, showAll: async () => { actions.push('showAll'); return { ok: true }; } };
  const ctx = { window, document, location: { search: '' }, URLSearchParams, innerWidth: 1280, innerHeight: 800, DotDownloadsFormat: F, dotPanelPresets: { symbol: () => '', addMasks() {} }, dot: { downloads, on() {} }, call: async p => p, addEventListener() {}, syncOverlay() {}, motionDuration: () => 0, echo() {}, clearTimeout, setTimeout, queueMicrotask };
  for (const name of ['closeMenu', 'closeList', 'closeSuggest', 'closeProfileMenu', 'closeStartPanel', 'closeShield', 'closeTabSearch', 'closeCommands']) ctx[name] = () => {};
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages/downloads-rows.js'), 'utf8'), ctx); ctx.DotDownloadsRows = window.DotDownloadsRows;
  await vm.runInContext(fs.readFileSync(path.join(__dirname, '../shell/downloads-panel.js'), 'utf8'), ctx);
  const panel = document.getElementById('downloadsPanel'), rows = panel.querySelector('ol'), foot = panel.querySelector('footer');
  assert.equal(panel.querySelector('.dot-close'), undefined); assert.equal(panel.querySelector('header').textContent, 'Downloads');
  assert.deepEqual(foot.children.map(n => n.textContent), ['Open Downloads folder', 'Show all']); assert.ok(!panel.textContent.includes('Clear list'));
  await button.onclick(); assert.equal(panel.hidden, false); assert.equal(button.hidden, false); assert.equal(panel.style.top, '89px'); assert.equal(document.activeElement, foot.children[0]);
  button.onclick(); assert.equal(panel.hidden, true); assert.equal(document.activeElement, button); assert.equal(button.attrs['aria-expanded'], 'false');
  await button.onclick(); events.pointerdown({ target: button }); assert.equal(panel.hidden, false, 'the trigger is not an outside click');
  events.pointerdown({ target: body }); assert.equal(panel.hidden, true); assert.equal(document.activeElement, button);
  await window.dotDownloadsPanel.show(); events.keydown({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} }); assert.equal(panel.hidden, true); assert.equal(document.activeElement, button);
  root.className = 'bar-bottom'; bar.rect = { top: 719, bottom: 800 }; button.rect = spend.rect = { top: 750, bottom: 778, right: 1150 };
  await window.dotDownloadsPanel.show(); assert.equal(panel.style.bottom, '89px'); assert.equal(panel.style.top, 'auto');
  const finished = { id: 1, filename: 'report.pdf', host: 'outlook.cloud.microsoft', state: 'completed', total: 2200000, received: 2200000, at: Date.now() };
  items.push(finished); await window.dotDownloadsPanel.refresh(); const row = rows.children[0], meta = row.querySelector('.download-meta');
  assert.equal(meta.textContent, F.status(finished)); assert.equal(meta.querySelector('.download-host').textContent, finished.host); assert.equal(meta.children[0].textContent, '2.2 MB · '); assert.equal(meta.children.at(-1).textContent, ' · Just now');
  row.focus(); items.length = 0; await window.dotDownloadsPanel.refresh(); assert.equal(document.activeElement, foot.children[0], 'removing the last row retains panel focus');
  let resolve; pending = new Promise(r => { resolve = r; }); const opening = window.dotDownloadsPanel.show(); button.onclick(); resolve({ ok: true, items: [], symbols: {} }); await opening; pending = null;
  assert.equal(panel.hidden, true); assert.equal(document.activeElement, button, 'a late refresh cannot reopen or steal focus');
  const css = fs.readFileSync(path.join(__dirname, '../shell/downloads-panel.css'), 'utf8'), rowCss = fs.readFileSync(path.join(__dirname, '../pages/downloads-rows.css'), 'utf8');
  assert.match(css, /--surface-raised:rgb\(from var\(--panel,var\(--bg\)\) r g b \/ 1\)/);
  assert.match(rowCss, /\.download-meta \{[^}]*white-space:nowrap/); assert.match(rowCss, /\.download-meta-parts > \.download-host \{[^}]*min-width:0;[^}]*text-overflow:ellipsis/);
  assert.match(fs.readFileSync(path.join(__dirname, '../pages/downloads.html'), 'utf8'), /id="downloadsClear"[^>]*>Clear list<\/button>/);
  console.log('w7-dl: all checks passed');
}
selftest().catch(e => { console.error(e); process.exitCode = 1; });
