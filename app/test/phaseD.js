// Trust boundaries and dashboard draft integration, without Electron or the Keychain.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const profiles = require('../profiles'), D = require('../dashboards'), service = require('../widget-service'), capture = require('../page-capture');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-phase-d-'));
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
  const search = node('input', '', { type: 'search', id: 'q' }), video = node('video', ''), canvas = node('canvas', ''), plugin = node('embed', '');
  const text = { parentElement: para, textContent: 'A safe fact' };
  const document = { querySelectorAll: () => [para, pw, cc, otp, embed, host, search, video, canvas, plugin], elementFromPoint: () => para,
    createTreeWalker: () => { let read = false; return { currentNode: text, nextNode() { if (read) return false; read = true; return true; } }; } };
  const env = { document, NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', webkitTextSecurity: 'none' }), innerWidth: 800, innerHeight: 600, CSS: { escape: s => s } };
  const result = vm.runInNewContext(capture.source({ x: 20, y: 20 }), env);
  // Password, card and OTP fields and the uninspectable plugin embed are painted over; ordinary controls, media, frames
  // without sensitive fields and custom elements are not, so replays stay readable.
  assert.equal(result.selection.text, 'A safe fact'); assert.equal(result.selection.css, '#fact'); assert.equal(result.masks.length, 4);
  assert.equal(vm.runInNewContext(capture.source({ frames: true }), env).masks.length, 5, 'a sensitive subframe masks every frame');
  for (const el of [pw, search, embed]) { document.elementFromPoint = () => el; assert.equal(vm.runInNewContext(capture.source({ x: 20, y: 20 }), env).selection, null, 'controls and frames are never picked'); }
  // Closed shadow roots: the DOM search finds fields everywhere; only painted sensitive ones inside a closed root are
  // masked here (the probe sees the rest), and one in a frame document or an unreadable hit masks every frame.
  const field = (closed, top, desc, painted = true) => ({ closed, top, painted, rect: { x: 1, y: 2, width: 3, height: 4 }, desc: { type: '', autocomplete: '', names: [], ...desc } });
  const fake = (found, fields, unreadable = []) => ({ isDestroyed: () => false, debugger: { isAttached: () => true, sendCommand: async (m, p) => {
    if (m === 'DOM.performSearch') return { searchId: p.query, resultCount: (found[p.query] || []).length };
    if (m === 'DOM.getSearchResults') return { nodeIds: found[p.searchId] };
    if (m === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
    if (m === 'Page.createIsolatedWorld') return { executionContextId: 9 };
    if (m === 'DOM.resolveNode') { if (unreadable.includes(p.nodeId)) throw Error('cross-origin'); assert.equal(p.executionContextId, 9, 'never the page world'); return { object: { objectId: 'o' + p.nodeId } }; }
    if (m === 'Runtime.callFunctionOn') return { result: { value: [p.objectId, ...p.arguments.map(a => a.objectId)].map(o => fields[o]) } };
    return {}; } } });
  const pwClosed = field(true, true, { type: 'password' }), pwOpen = field(false, true, { type: 'password' }), plain = field(true, true, { type: 'search', names: ['q'] });
  const hiddenOtp = field(true, true, { autocomplete: 'one-time-code' }, false), frameOtp = field(true, false, { autocomplete: 'one-time-code' });
  let closed = await capture.closedMasks(fake({ '<input': [1, 2, 3, 4, 7] }, { o1: pwClosed, o2: pwOpen, o3: plain, o4: hiddenOtp, o7: null }));
  assert.deepEqual(closed, { masks: [pwClosed.rect], frames: false }, 'only the painted closed password field');
  assert.equal((await capture.closedMasks(fake({ '<input': [5] }, { o5: frameOtp }))).frames, true);
  assert.equal((await capture.closedMasks(fake({ '<textarea': [6] }, {}, [6]))).frames, true, 'an unreadable hit fails closed');
  assert.deepEqual(await capture.closedMasks(fake({}, {})), { masks: [], frames: false });
  const frame = answer => ({ detached: false, executeJavaScript: async () => answer() });
  const withFrames = (...f) => { const main = {}; main.framesInSubtree = [main, ...f]; return { mainFrame: main }; };
  assert.equal(await capture.framesSensitive(withFrames(frame(() => ({ masks: [] })))), true, 'unverified frames are masked even when main-world enumeration claims no fields');
  assert.equal(await capture.framesSensitive(withFrames(frame(() => ({ masks: [] })), frame(() => ({ masks: [{}] })))), true);
  assert.equal(await capture.framesSensitive(withFrames(frame(() => { throw Error('gone'); }))), true, 'an unreadable frame fails closed');
  const picker = require('../page-selection'), Module = require('node:module'), load = Module._load, channels = {};
  let isolatedHandler, confirmations = 0;
  Module._load = function(id,...args){return id==='electron'?{ipcMain:{handle:(_name,fn)=>isolatedHandler=fn}}:load.call(this,id,...args);};
  try {
    let url = 'https://local.invalid/one', respond = () => 'no';
    const wc = { getURL:() => url, getZoomFactor:() => 1 };
    picker.register({handle:(name,fn)=>channels[name]=fn,promptInWindow:async(_W,question,opts)=>{confirmations++;assert.equal(question.safe,'no');return respond(opts.signal);}});
    const privateWindow={win:{isDestroyed:()=>false},tabs:{list:()=>({tabs:[{id:7}]}),activeId:()=>7,wcOf:()=>wc,viewOf:()=>({getBounds:()=>({width:444,height:333})})}};
    assert.equal((await channels['chat:select-page']({}, {profile:{incognito:true},W:privateWindow})).error,'cancelled');
    assert.equal(confirmations,1,'incognito needs a separate explicit owner confirmation');
    const sender = new (require('node:events').EventEmitter)(), meta = {profile:{incognito:true},W:privateWindow,sender};
    respond = () => { url = 'https://local.invalid/another'; return 'yes'; };
    await assert.rejects(channels['chat:select-page']({request:4}, meta), /Page changed/);
    let waiting;
    respond = signal => new Promise(resolve => {
      waiting = signal; signal.addEventListener('abort', () => resolve('no'), {once:true});
    });
    const pending = channels['chat:select-page']({request:5}, meta);
    assert.equal(channels['chat:cancel-selection']({request:5}, {...meta,sender:{}}).ok, false);
    assert.equal(waiting.aborted, false);
    sender.emit('epoch-chat-closed');
    assert.equal((await pending).error,'cancelled');
    assert.ok(waiting.aborted);
    assert.equal(sender.eventNames().length,0);
    const stop = new AbortController();
    const queued = capture.capture(wc, undefined, stop.signal);
    stop.abort();
    await assert.rejects(queued, {name:'AbortError'});
    assert.equal(channels['chat:cancel-selection']({request:5}, meta).ok, false);
    assert.equal((await isolatedHandler({sender:{},senderFrame:{}},{commit:true,x:1,y:1})).ok,false,'a page cannot invoke the picker IPC');
  } finally { Module._load=load; }
  const source = fs.readFileSync(path.join(__dirname, '../pages/preload-selection.js'), 'utf8');
  assert.ok(source.includes("trustedPage === 'pages/selection.html'") && source.includes('selection:pick'));
  const chat = require('../chat-store');
  const blocks = [{ role: 'user', content: [{ type: 'text', text: 'A fact' }, { type: 'image', source: { data: 'private-image' } }] }];
  assert.ok(!JSON.stringify(chat.textWire(blocks)).includes('private-image'), 'selection images never enter persisted tool history');
  console.log('Phase D self-check ok');
} finally { D.open = originalOpen;  fs.rmSync(tmp, { recursive: true, force: true }); } })().catch(e => { console.error(e); process.exit(1); });
