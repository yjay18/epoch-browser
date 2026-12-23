// Node renderer and shared-state checks: no Electron, network or native file actions.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const F = require('../pages/downloads-format');
async function selftest() {
  let document;
  let now = 100000, timerId = 0;
  const timers = new Map(), apiEvents = {};
  const setTimer = (fn, ms) => { const id = ++timerId; timers.set(id, { fn, at: now + ms }); return id; };
  const advance = ms => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); } };
  class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attrs = {}; this.className = ''; this._text = ''; this.hidden = false; this.style = { setProperty() {} }; this.classList = { add: name => { this.className += ' ' + name; }, toggle() {}, remove() {}, contains: name => this.className.split(' ').includes(name) }; }
    get textContent() { return this._text + this.children.map(n => n.textContent).join(''); }
    set textContent(s) { this._text = String(s); this.children = []; }
    set innerHTML(s) { this.textContent = s; }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); if (n.tag === 'script') queueMicrotask(() => n.onload()); } }
    remove() {
      if (!this.parent) return;
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    }
    insertBefore(node, anchor) {
      node.remove();
      const index = anchor ? this.children.indexOf(anchor) : this.children.length;
      assert.ok(index >= 0);
      this.children.splice(index, 0, node);
      node.parent = this;
    }
    replaceWith(node) { this.parent.insertBefore(node, this); this.remove(); }
    replaceChildren(...nodes) { this._text = ''; this.children = []; this.append(...nodes); }
    setAttribute(k, v) { this.attrs[k] = v; }
    removeAttribute(k) { delete this.attrs[k]; }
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
  const root = new Node('html'), events = {}, window = { EpochDownloadsFormat: F, epochPanelPresets: { symbol: () => '' } }, items = [], actions = [];
  document = { body, head: new Node('head'), documentElement: root, activeElement: button, createElement: tag => new Node(tag), getElementById: id => id === 'dl' ? button : id === 'spend' ? spend : body.children.find(n => n.id === id), querySelector: s => body.querySelector(s), addEventListener: (name, fn) => { events[name] = fn; } };
  let pending, listStarted;
  const initialListStarted = new Promise(resolve => { listStarted = resolve; });
  const freshAttention = () => require('../downloads-attention').create(state => apiEvents['downloads:attention']?.(state), () => now);
  let sharedAttention = freshAttention();
  const downloads = { list: async () => { listStarted(); const r = await (pending || Promise.resolve({ ok: true, isTest: true, items: items.map(d => ({ ...d })), symbols: {} })); return r.ok ? { ...r, attention: sharedAttention.replace(items) } : r; }, acknowledge: async () => ({ ok: true, attention: sharedAttention.acknowledge(items.length > 0) }), folder: async () => { actions.push('folder'); return { ok: true }; }, showAll: async () => { actions.push('showAll'); return { ok: true }; } };
  const ctx = { window, document, isRail: false, sideTabs: () => false, location: { search: '' }, URLSearchParams, innerWidth: 1280, innerHeight: 800, EpochDownloadsFormat: F, epochPanelPresets: { symbol: () => '', addMasks() {} }, epoch: { downloads, on: (ch, fn) => { apiEvents[ch] = fn; } }, call: async p => p, addEventListener() {}, syncOverlay() {}, motionDuration: () => 0, echo() {}, Date: class extends Date { static now() { return now; } }, clearTimeout: id => timers.delete(id), setTimeout: setTimer, queueMicrotask };
  for (const name of ['closeMenu', 'closeList', 'closeSuggest', 'closeProfileMenu', 'closeStartPanel', 'closeShield', 'closeTabSearch', 'closeCommands']) ctx[name] = () => {};
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '../downloads-attention.js'), 'utf8'), ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages/downloads-rows.js'), 'utf8'), ctx); ctx.EpochDownloadsRows = window.EpochDownloadsRows;
  const starting = vm.runInContext(fs.readFileSync(path.join(__dirname, '../shell/downloads-panel.js'), 'utf8'), ctx);
  // Keep the first list pending while a live event precedes restored history.
  const history = { id: 1, filename: 'old.zip', state: 'completed', received: 100, total: 100, at: 1 };
  const startupLive = { ...history, id: 9, filename: 'startup.zip', state: 'progressing', received: 0 };
  items.push(history);
  let firstList; pending = new Promise(resolve => { firstList = resolve; });
  await initialListStarted;
  items.push(startupLive); sharedAttention.update(startupLive); apiEvents['downloads:update'](startupLive);
  firstList({ ok: true, isTest: true, items: items.map(d => ({ ...d })), symbols: {} });
  await starting; pending = null;
  assert.equal(button.dataset.downloadState, 'attention', 'live activity survives the first list baseline');
  assert.deepEqual(sharedAttention.snapshot().unseen, [9], 'restored history never becomes unseen after a startup update');
  items.pop(); await window.epochDownloadsPanel.refresh(); advance(30000);
  assert.equal(button.dataset.downloadState, 'rest', 'removing the startup transfer leaves old history quiet');
  items.length = 0; await window.epochDownloadsPanel.refresh();
  const panel = document.getElementById('downloadsPanel'), rows = panel.querySelector('ol'), foot = panel.querySelector('footer');
  const state = () => button.dataset.downloadState;
  const live = { id: 2, filename: 'live.zip', state: 'progressing', received: 0, total: 100, at: now };
  const update = d => { const i = items.findIndex(x => x.id === d.id); if (i < 0) items.push(d); else items[i] = d; sharedAttention.update(d); apiEvents['downloads:update'](d); };
  assert.equal(state(), 'rest');
  update(live); assert.equal(state(), 'attention', 'a new in-progress download is unseen');
  advance(60000); assert.equal(state(), 'attention', 'unseen downloads never time out');
  const olderAttention = sharedAttention.snapshot();
  sharedAttention.acknowledge(items.length > 0); assert.equal(state(), 'recent', 'acknowledgement in another window reaches this renderer');
  apiEvents['downloads:attention'](olderAttention); assert.equal(state(), 'recent', 'late list/event snapshots cannot undo acknowledgement');
  await window.epochDownloadsPanel.show(); assert.equal(state(), 'recent', 'opening the panel acknowledges a live transfer');
  const ring = button.querySelector('.downloads-ring'), progress = rows.querySelector('progress'), active = rows.children[0];
  update({ ...live, received: 20, total: 0 });
  assert.equal(ring.attrs['aria-valuenow'], undefined, 'unknown size does not announce a percentage');
  assert.ok(button.attrs['aria-label'].includes('20 B') && !button.attrs['aria-label'].includes('100%'));
  update({ ...live, received: 31 });
  assert.equal(active, rows.children[0]); assert.equal(progress, rows.querySelector('progress'));
  assert.equal(ring.attrs['aria-valuenow'], 31); assert.equal(progress.value, 31);
  window.epochDownloadsPanel.hide(); advance(29999); assert.equal(state(), 'recent');
  advance(1); assert.equal(state(), 'rest', 'the 30-second timeout is a single scheduled repaint');
  update({ ...live, received: 50 }); assert.equal(state(), 'recent', 'progress on a seen transfer only renews recent');
  advance(20000); update({ ...live, received: 60 }); advance(10001); assert.equal(state(), 'recent', 'latest activity extends the deadline');
  update({ ...live, id: 3 }); assert.equal(state(), 'attention', 'a new download during recent takes priority');
  await window.epochDownloadsPanel.show(); window.epochDownloadsPanel.hide();
  update({ ...live, state: 'completed', received: 100 }); assert.equal(state(), 'attention', 'finishing after the panel closes needs acknowledgement');
  await window.epochDownloadsPanel.show();
  update({ ...live, id: 4 }); assert.equal(state(), 'recent', 'activity visible in the open panel is already seen');
  update({ ...live, id: 4, state: 'completed', received: 100 }); assert.equal(state(), 'recent');
  window.epochDownloadsPanel.hide(); advance(30000); assert.equal(state(), 'rest');
  await window.epochDownloadsPanel.refresh(); assert.equal(state(), 'rest', 'an unchanged list does not restart recent');
  update({ ...live, id: 5 }); assert.equal(state(), 'attention');
  items.splice(items.findIndex(d => d.id === 5), 1); await window.epochDownloadsPanel.refresh(); assert.equal(state(), 'recent', 'removed rows cannot keep unseen attention');
  window.epochDownloadsPanel.hide();
  items.length = 0; items.push({ ...live, state: 'completed', received: 100 });
  sharedAttention = freshAttention();
  await window.epochDownloadsPanel.fixture(null); assert.equal(state(), 'rest', 'restored completed history starts quiet');
  items.length = 0; items.push(live);
  sharedAttention = freshAttention();
  await window.epochDownloadsPanel.fixture(null); assert.equal(state(), 'attention', 'an existing live transfer remains unseen in a fresh profile instance');
  items.length = 0; await window.epochDownloadsPanel.fixture(null); assert.equal(state(), 'rest');
  assert.equal(timers.size, 0, 'no recent timer remains for an empty list');
  const shotData = [{ ...live, state: 'completed', received: 100 }];
  await window.epochDownloadsPanel.fixture(shotData, now + 60000);
  assert.equal(state(), 'attention', 'fixture time cannot expire unseen attention');
  await window.epochDownloadsPanel.show(); window.epochDownloadsPanel.hide();
  await window.epochDownloadsPanel.fixture(shotData, now + 60000);
  assert.equal(state(), 'rest', 'shot/e2e fixtures can deterministically paint after the recent deadline');
  apiEvents['shortcuts:update']({}); assert.equal(state(), 'rest', 'a repaint cannot revive expired recent state');
  await window.epochDownloadsPanel.fixture(null);
  assert.equal(panel.querySelector('.epoch-close'), undefined); assert.equal(panel.querySelector('header').textContent, 'Downloads');
  assert.deepEqual(foot.children.map(n => n.textContent), ['Open Downloads folder', 'Show all']); assert.ok(!panel.textContent.includes('Clear list'));
  await button.onclick(); assert.equal(panel.hidden, false); assert.equal(button.hidden, false); assert.equal(panel.style.top, '89px'); assert.equal(document.activeElement, foot.children[0]);
  button.onclick(); assert.equal(panel.hidden, true); assert.equal(document.activeElement, button); assert.equal(button.attrs['aria-expanded'], 'false');
  await button.onclick(); events.pointerdown({ target: button }); assert.equal(panel.hidden, false, 'the trigger is not an outside click');
  events.pointerdown({ target: body }); assert.equal(panel.hidden, true); assert.equal(document.activeElement, button);
  await window.epochDownloadsPanel.show(); events.keydown({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} }); assert.equal(panel.hidden, true); assert.equal(document.activeElement, button);
  root.className = 'bar-bottom'; bar.rect = { top: 719, bottom: 800 }; button.rect = spend.rect = { top: 750, bottom: 778, right: 1150 };
  await window.epochDownloadsPanel.show(); assert.equal(panel.style.bottom, '89px'); assert.equal(panel.style.top, 'auto');
  const finished = { id: 1, filename: 'report.pdf', host: 'outlook.cloud.microsoft', state: 'completed', total: 2200000, received: 2200000, at: Date.now() };
  items.push(finished); await window.epochDownloadsPanel.refresh(); const row = rows.children[0], meta = row.querySelector('.download-meta');
  assert.equal(meta.textContent, F.status(finished)); assert.equal(meta.querySelector('.download-host').textContent, finished.host); assert.equal(meta.children[0].textContent, '2.2 MB · '); assert.equal(meta.children.at(-1).textContent, ' · Just now');
  row.focus(); items.length = 0; await window.epochDownloadsPanel.refresh(); assert.equal(document.activeElement, foot.children[0], 'removing the last row retains panel focus');
  let resolve; pending = new Promise(r => { resolve = r; }); const opening = window.epochDownloadsPanel.show(); button.onclick(); resolve({ ok: true, items: [], symbols: {} }); await opening; pending = null;
  assert.equal(panel.hidden, true); assert.equal(document.activeElement, button, 'a late refresh cannot reopen or steal focus');
  const tracker = window.EpochDownloadsRows.listTracker();
  let delayed;
  const read = tracker.read(() => new Promise(resolve => { delayed = resolve; }));
  tracker.update({ id: 7, received: 90 });
  delayed({ ok: true, items: [{ id: 7, received: 10 }, { id: 8, received: 3 }] });
  assert.deepEqual((await read).items.map(x => x.received), [90, 3], 'pending icon lookup cannot roll progress back');
  const obsolete = tracker.read(() => new Promise(resolve => { delayed = resolve; }));
  const replacement = tracker.read(async () => ({ ok: true, items: [] }));
  delayed({ ok: true, items: [{ id: 9 }] });
  assert.equal(await obsolete, null); assert.equal((await replacement).items.length, 0);
  const css = fs.readFileSync(path.join(__dirname, '../shell/downloads-panel.css'), 'utf8'), rowCss = fs.readFileSync(path.join(__dirname, '../pages/downloads-rows.css'), 'utf8');
  assert.match(css, /--surface-raised:rgb\(from var\(--panel,var\(--bg\)\) r g b \/ 1\)/);
  assert.match(rowCss, /\.download-meta \{[^}]*white-space:nowrap/); assert.match(rowCss, /\.download-meta-parts > \.download-host \{[^}]*min-width:0;[^}]*text-overflow:ellipsis/);
  assert.match(fs.readFileSync(path.join(__dirname, '../pages/downloads.html'), 'utf8'), /id="downloadsClear"[^>]*>Clear list<\/button>/);
  console.log('w7-dl: all checks passed');
}
selftest().catch(e => { console.error(e); process.exitCode = 1; });
