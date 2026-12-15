// Wave 1: run the actual replay player against delayed/missing frames and check all built-in tool names.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const copy = require('../pages/ui-copy'), icons = require('../pages/panel-presets');
for (const entry of fs.readdirSync(path.join(__dirname, '../plugin-starters')).filter(n => n.startsWith('skill-'))) {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../plugin-starters', entry, 'epoch-plugin.json')));
  for (const action of manifest.entries.skill.actions) assert.ok(copy.toolWords[action.name], `Human wording for ${action.name}`);
}
assert.equal(copy.toolStatus('read_page'), 'Reading the page');
assert.equal(copy.toolStatus('ghost_read'), 'Reading the page');
assert.equal(copy.toolStatus('click · Next'), 'Clicking · Next');
assert.equal(copy.toolStatus('some_new_external_tool'), 'Working on your task');
assert.equal(copy.toolStatus('Looking for an order'), 'Looking for an order');
for (const value of ['⭐', '👩🏽‍💻', '🇮🇪', '1️⃣']) assert.ok(icons.validIcon({ kind: 'emoji', value }));
for (const icon of [{ kind: 'emoji', value: 'two words' }, { kind: 'emoji', value: '⭐⭐' }, { kind: 'glyph', value: '<svg>' }, { kind: 'favicon', value: 'https://example.test/icon.png' }, { kind: 'favicon', value: 'data:image/svg+xml;base64,PHN2Zz4=' }, { kind: 'glyph', value: 'star', url: 'https://bad.test' }]) assert.equal(icons.validIcon(icon), false);
for (const value of Object.keys(icons.glyphs)) assert.ok(icons.validIcon({ kind: 'glyph', value }));
// Check the real preload payloads and literal DOM references, not a second hand-written API.
const index = fs.readFileSync(path.join(__dirname, '../shell/index.html'), 'utf8');
for (const file of ['phase-a.js', 'reading.js']) {
  const js = fs.readFileSync(path.join(__dirname, '../shell', file), 'utf8');
  for (const [, id] of js.matchAll(/\$\('(#[-a-zA-Z0-9]+)'\)/g)) assert.ok(index.includes(`id="${id.slice(1)}"`), `${file} refers to ${id}`);
}
let bridge; const ipc = [];
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../preload-shell.js'), 'utf8'), { process: { platform: 'darwin' }, require: () => ({ contextBridge: { exposeInMainWorld: (name, api) => { if (name === 'epoch') bridge = api; } }, ipcRenderer: { sendSync: () => 'shell/index.html', invoke: (...args) => { ipc.push(args); } } }) });
bridge.sidebar.quick(); bridge.sidebar.edit({ tabId: 7, url: 'https://a.test/' }); bridge.sidebar.save({ name: 'A' }); bridge.limiter.action(7, 'sleep');
assert.equal(JSON.stringify(ipc), JSON.stringify([['sidebar:quick', {}], ['sidebar:edit', { tabId: 7, url: 'https://a.test/' }], ['sidebar:save', { name: 'A' }], ['limiter:action', { id: 7, op: 'sleep' }]]));
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.style = {}; this.attrs = {}; this.listeners = {}; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this[k]; delete this.attrs[k]; }
  get childElementCount() { return this.children.length; }
  addEventListener(k, f) { this.listeners[k] = f; }
  querySelectorAll(tag) { return this.children.flatMap(n => [...(n.tag === tag ? [n] : []), ...n.querySelectorAll(tag)]); }
}
const priorDocument = global.document;
global.document = { createElement(tag) {
  const n = new Node(tag);
  if (tag === 'canvas') { n.getContext = () => ({ fillText(text) { assert.equal(text, '⭐'); } }); n.toDataURL = () => 'data:image/png;base64,bG9jYWw='; }
  return n;
} };
try {
  const container = new Node('button');
  icons.paintIcon(container, { url: 'https://x.com/', icon: { kind: 'glyph', value: 'heart' }, color: '#ff6a2b' });
  assert.ok(container.innerHTML.includes('fill="#ff6a2b"')); assert.ok(!container.innerHTML.includes('<path'));
  icons.paintIcon(container, { icon: { kind: 'favicon', value: 'data:image/png;base64,aWNvbg==' } });
  assert.equal(container.children[0].tag, 'img'); assert.equal(container.children[0].src, 'data:image/png;base64,aWNvbg==');
  icons.paintIcon(container, { icon: { kind: 'favicon', value: 'data:image/png;base64,aWNvbg==' }, color: '#112233' });
  assert.equal(container.children[0].style.maskImage, 'url("data:image/png;base64,aWNvbg==")');
  assert.equal(container.children[0].style.backgroundColor, '#112233');
  icons.paintIcon(container, { icon: { kind: 'emoji', value: '⭐' } }); assert.equal(container.children[0].textContent, '⭐');
  icons.paintIcon(container, { icon: { kind: 'emoji', value: '⭐' }, color: '#ff6a2b' }); assert.equal(container.children[0].style.maskImage, 'url("data:image/png;base64,bG9jYWw=")');
} finally { if (priorDocument === undefined) delete global.document; else global.document = priorDocument; }
const source = fs.readFileSync(path.join(__dirname, '../pages/ghost.js'), 'utf8');
const list = new Node('div'), calls = [], decodes = [];
const context = vm.createContext({ window: { EpochCopy: copy }, document: { createElement: tag => new Node(tag) }, $: () => list,
  ghosts: [], taskRecordings: null,
  api: { replayFrame: (id, n) => new Promise(resolve => calls.push({ id, n, resolve })) },
  Image: class { decode() { return new Promise((resolve, reject) => decodes.push({ resolve, reject })); } }, setTimeout, clearTimeout });
vm.runInContext(source.slice(source.indexOf('const players ='), source.indexOf('let replayLoading =')), context);
const run = { id: 'run', owner: 'Agent', live: true, at: 0, frames: [] };
const player = vm.runInContext(`replayPlayer(${JSON.stringify(run)})`, context);
const flush = () => new Promise(setImmediate);
(async () => {
  assert.equal(player.img.hidden, true); assert.equal(player.img.src, undefined); assert.match(player.placeholder.textContent, /Waiting/);
  run.frames = [{ n: 0, at: 0, step: 'read_page' }, { n: 1, at: 500, step: 'click' }];
  player.run = run;
  const old = player.seek(0), fresh = player.seek(1);
  calls[1].resolve({ image: 'data:image/jpeg;base64,bmV3' }); await flush();
  assert.equal(player.img.hidden, true, 'a frame stays hidden until decoded');
  decodes[0].resolve(); await fresh;
  assert.equal(player.img.src, 'data:image/jpeg;base64,bmV3'); assert.equal(player.img.hidden, false); assert.equal(player.placeholder.hidden, true);
  calls[0].resolve({ image: 'data:image/jpeg;base64,b2xk' }); await old;
  assert.equal(player.img.src, 'data:image/jpeg;base64,bmV3', 'late scrub responses never overwrite the newest frame');
  const missing = player.seek(0); calls[2].resolve({ image: null }); await missing;
  assert.equal(player.img.hidden, true); assert.equal(player.img.src, undefined); assert.match(player.placeholder.textContent, /unavailable/);
  const retry = () => {
    const b = player.placeholder.children.at(-1);
    assert.equal(b.tag, 'button'); assert.equal(b.textContent, 'Retry'); b.onclick();
  };
  await player.seek(0); assert.equal(calls.length, 3, 'an index poll does not keep requesting a missing picture');
  retry(); calls[3].resolve({ image: 'data:image/jpeg;base64,bm90LWEtanBlZw==' }); await flush(); decodes[1].reject(Error('bad JPEG')); await flush();
  assert.equal(player.img.hidden, true); assert.equal(player.img.src, undefined);
  await player.seek(0); assert.equal(calls.length, 4, 'a corrupt picture also waits for an explicit retry');
  retry(); calls[4].resolve({ image: 'data:image/jpeg;base64,cmV0cnk=' }); await flush(); decodes[2].resolve(); await flush();
  assert.equal(player.img.hidden, false, 'Retry can recover a previously corrupt picture');
  assert.equal(player.img.src, 'data:image/jpeg;base64,cmV0cnk=');
  player.run = { ...run, frames: [] }; await player.seek(0); assert.equal(player.img.hidden, true); assert.equal(player.img.src, undefined);
  console.log('wave 1 self-check ok · every tool label, icon validation, empty/missing/corrupt replay and scrub races');
})().catch(e => { console.error(e); process.exitCode = 1; });
