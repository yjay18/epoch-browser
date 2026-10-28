// Trust boundaries and dashboard draft integration, without Electron or the Keychain.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const profiles = require('../profiles'), D = require('../dashboards'), service = require('../widget-service'), capture = require('../page-capture');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-phase-d-'));
(async () => { const originalOpen = D.open; try {
  await profiles.init(tmp); const P = profiles.fallback(), s = D.of(P), d = s.get('work');
  D.open = (_P, id) => ({ ok: true, dashboard: s.get(id) });
  const selected = { text: '42 orders', url: 'https://shop.test/orders', space: 'home', structure: { label: 'Orders' }, locator: { css: '#orders', tag: 'span', attrs: {}, anchor: 'Orders', pattern: { kind: 'text', prefix: '42 orders', suffix: '' } } };
  const before = structuredClone(s.get(d.id));
  const w = service.fromSelection(P, selected, 'widget');
  assert.equal(w.widget.recipe.selector, '#orders'); assert.equal(w.widget.recipe.urls[0], selected.url);
  assert.equal(s.draftOf(d.id).ready, true); assert.equal(s.draftOf(d.id).tainted, true);
  assert.ok(!fs.readFileSync(path.join(P.dir, 'dashboards.json'), 'utf8').includes('#orders'), 'draft is absent on disk');
  assert.equal((await service.refresh(P, w.widget.id)).ok, false, 'no scheduled read before Accept');
  s.discard(d.id); assert.deepEqual(s.get(d.id), before);
  const watch = service.fromSelection(P, selected, 'watch'); assert.equal(watch.widget.watch.locator.css, '#orders');
  s.accept(d.id); assert.ok(fs.readFileSync(path.join(P.dir, 'dashboards.json'), 'utf8').includes('#orders'));
  s.undo(); assert.deepEqual(s.get(d.id), before);
  assert.throws(() => service.fromSelection({ incognito: true }, selected, 'watch'), /incognito/);
  // Probe a page with a safe paragraph and controls. Values must never be read, even during classification.
  const node = (tag, text, attrs = {}) => ({ localName: tag, nodeType: 1, children: [], labels: [], type: attrs.type || '', id: attrs.id || '', textContent: text,
    get value() { throw Error('field value read'); }, getAttribute: k => attrs[k] || '', getClientRects: () => [{}], getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 20 }),
    matches: q => q.split(',').some(t => t === tag || t === '[contenteditable]' && attrs.contenteditable), querySelectorAll: () => [], contains(other) { return this === other; }, closest: () => null });
  const para = node('p', 'A safe fact', { id: 'fact' }), pw = node('input', '', { type: 'password' }), cc = node('input', '', { autocomplete: 'cc-number' }), otp = node('input', '', { autocomplete: 'one-time-code' }), embed = node('iframe', ''), host = node('custom-field', '');
  const text = { parentElement: para, textContent: 'A safe fact' };
  const document = { querySelectorAll: () => [para, pw, cc, otp, embed, host], elementFromPoint: () => para,
    createTreeWalker: () => { let read = false; return { currentNode: text, nextNode() { if (read) return false; read = true; return true; } }; } };
  const env = { document, NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', webkitTextSecurity: 'none' }), innerWidth: 800, innerHeight: 600, CSS: { escape: s => s } };
  const result = vm.runInNewContext(capture.source({ x: 20, y: 20 }), env);
  assert.equal(result.selection.text, 'A safe fact'); assert.equal(result.selection.css, '#fact'); assert.equal(result.masks.length, 5);
  document.elementFromPoint = () => pw;
  assert.equal(vm.runInNewContext(capture.source({ x: 20, y: 20 }), env).selection, null);
  const picker = require('../page-selection'), Module = require('node:module'), load = Module._load, channels = {};
  let isolatedHandler, confirmations = 0;
  Module._load = function(id,...args){return id==='electron'?{ipcMain:{handle:(_name,fn)=>isolatedHandler=fn}}:load.call(this,id,...args);};
  try {
    picker.register({handle:(name,fn)=>channels[name]=fn,promptInWindow:async(_W,question)=>{confirmations++;assert.equal(question.safe,'no');return 'no';}});
    const privateWindow={win:{isDestroyed:()=>false},tabs:{}};
    assert.equal((await channels['chat:select-page']({}, {profile:{incognito:true},W:privateWindow})).error,'cancelled');
    assert.equal(confirmations,1,'incognito needs a separate explicit owner confirmation');
    assert.equal((await isolatedHandler({sender:{},senderFrame:{}},{commit:true,x:1,y:1})).ok,false,'a page cannot invoke the picker IPC');
  } finally { Module._load=load; }
  const source = fs.readFileSync(path.join(__dirname, '../pages/preload-selection.js'), 'utf8');
  assert.ok(source.includes("location.protocol === 'file:'") && source.includes('selection:pick'));
  const chat = require('../chat-store');
  const blocks = [{ role: 'user', content: [{ type: 'text', text: 'A fact' }, { type: 'image', source: { data: 'private-image' } }] }];
  assert.ok(!JSON.stringify(chat.textWire(blocks)).includes('private-image'), 'selection images never enter persisted tool history');
  console.log('Phase D self-check ok');
} finally { D.open = originalOpen;  fs.rmSync(tmp, { recursive: true, force: true }); } })().catch(e => { console.error(e); process.exit(1); });
