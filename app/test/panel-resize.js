// Run the production divider controller against pointer events without Electron.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../shell/phase-a.js'), 'utf8');
const handlers = {}, keys = {}, frames = new Map(), calls = [], classes = new Set();
let frameId = 0, state, captures = [];
const handle = { style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, fn) { keys[k] = fn; } };
const context = { surface: 'panelresize', innerWidth: 6, document: { documentElement: {
  classList: { add: c => classes.add(c), remove: c => classes.delete(c) }, setPointerCapture: id => captures.push(id)
} }, $: () => handle, call: x => x, epoch: { sidebar: { resize: (width, active) => calls.push({ width, active }) }, on: (_event, fn) => { state = fn; } },
  addEventListener: (event, fn) => { handlers[event] = fn; }, requestAnimationFrame: fn => { frames.set(++frameId, fn); return frameId; }, cancelAnimationFrame: id => frames.delete(id) };
vm.runInNewContext(source.slice(source.indexOf("if (surface === 'panelresize') {")), context);
state({ width: 400, max: 768 });
handlers.pointerdown({ button: 1 }); assert.equal(calls.length, 0);
handlers.pointerdown({ button: 0, pointerId: 7 });
assert.deepEqual(captures, [7]); assert.equal(calls.at(-1).active, true);
context.innerWidth = 1240; handlers.resize(); assert.equal(handle.style.left, '400px');
handlers.pointermove({ buttons: 1, clientX: 450 }); handlers.pointermove({ buttons: 1, clientX: 500 });
assert.equal(frames.size, 1, 'pointer moves are frame-aligned');
for (const [id, fn] of frames) { frames.delete(id); fn(); }
assert.equal(calls.at(-1).width, 500); assert.equal(calls.at(-1).active, undefined);
state({ width: 500, max: 768 });
handlers.pointermove({ buttons: 1, clientX: 520 }); handlers.pointerup();
assert.equal(calls.at(-1).width, 520); assert.equal(calls.at(-1).active, false);
assert.equal(frames.size, 0); assert.equal(classes.has('dragging'), false);
for (const event of ['pointercancel', 'lostpointercapture', 'blur']) {
  handlers.pointerdown({ button: 0, pointerId: 7 }); handlers[event](); assert.equal(calls.at(-1).active, false);
}
handlers.dblclick(); assert.equal(calls.at(-1).width, 0);
keys.keydown({ key: 'ArrowRight', preventDefault() {} }); assert.equal(calls.at(-1).width, 520);
keys.keydown({ key: 'Home', preventDefault() {} }); assert.equal(calls.at(-1).width, 0);
console.log('panel resize self-check ok · capture, live frames, release, cancellation, reset and keyboard');
