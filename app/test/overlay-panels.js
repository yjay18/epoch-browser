// Phase 58: real renderer controller in a minimal DOM; no Electron, real profiles or timers.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const gauges = require('../pages/performance-gauges'), presets = require('../pages/panel-presets');
const source = fs.readFileSync(path.join(__dirname, '../shell/phase-a.js'), 'utf8');
const { $, document } = require('./w6-performance').createDom();
const performanceLimits = require('../shell/performance-choices').bind($, () => {}), intervals = new Map();
let pending, polls = 0, timer = 0;
const status = { ok: true, totalGB: 16, ramMB: 3174, cpu: 24, limiter: { ramGB: 6, cpu: 2, sleepMinutes: 15 }, top: [
  { title: '<private page title>', ramMB: 0, shared: true, canSleep: false },
  { title: 'Background tab', ramMB: 100, shared: false, canSleep: true },
  { title: 'Sleeping tab', ramMB: 0, shared: false, canSleep: false, sleeping: true }
] };
const context = vm.createContext({ $, document, performanceLimits, addPanel() {}, surface: 'performance', epochPanelPresets: { render() {} }, epochPerformance: gauges,
  call: x => x, epoch: { limiter: { status() { polls++; return new Promise(resolve => { pending = resolve; }); } } },
  el: (_tag, _class, textContent) => ({ textContent, children: [], append(...n) { this.children.push(...n); }, setAttribute() {} }), refusal: r => r.error,
  setInterval(fn, ms) { assert.equal(ms, 1500); intervals.set(++timer, fn); return timer; }, clearInterval(id) { intervals.delete(id); } });
const state = showing => ({ enabled: true, active: '$performance', pinned: false, showing, panels: [] });
vm.runInContext('let sidebarState, resourceState, performanceTimer, performanceRequest = 0;\n' + source.slice(source.indexOf('function renderSidebar('), source.indexOf('async function configure('))
  + source.slice(source.indexOf('async function refreshPerformance('), source.indexOf('const performanceLimits =')), context);
(async () => {
  vm.runInContext(`renderSidebar(${JSON.stringify(state(false))})`, context); assert.equal(polls, 0);
  vm.runInContext(`renderSidebar(${JSON.stringify(state(true))})`, context); assert.equal(polls, 1); assert.equal(intervals.size, 1);
  pending(status); await new Promise(setImmediate);
  assert.equal($('#ramUsage').textContent, 'Epoch uses 3.1 of 16 GB'); assert.equal($('#cpuUsage').textContent, '24.0%');
  assert.equal($('#ramEnabled').checked, true); assert.equal($('#cpuEnabled').checked, true); assert.equal($('#ramLimit').attrs['aria-disabled'], 'false');
  const top = $('#performanceTabs').children;
  assert.deepEqual(top[0].children.map(n => n.textContent), ['<private page title>', 'Close'], 'shared memory and unavailable Sleep are omitted; titles stay text');
  assert.deepEqual(top[1].children.map(n => n.textContent), ['Background tab · 100 MB', 'Sleep', 'Close']);
  assert.deepEqual(top[2].children.map(n => n.textContent), ['Sleeping tab · 0 MB · sleeping', 'Close']);
  assert.ok(top.every(row => row.children.slice(1).every(b => !b.disabled)), 'there are no disabled Sleep buttons');
  assert.equal($('#ramLimit').children[0].value, '6');
  assert.equal($('#cpuLimit').children[0].textContent, 'Medium');
  vm.runInContext(`renderSidebar(${JSON.stringify(state(true))})`, context); assert.equal(intervals.size, 1, 'layout does not multiply polling');
  const cpuValue = $('#cpuLimit').children[0]; cpuValue.focus();
  [...intervals.values()][0](); assert.equal(polls, 2);
  pending(status); await new Promise(setImmediate);
  assert.equal(context.document.activeElement, cpuValue, 'polling retains keyboard focus');
  assert.equal($('#cpuLimit').children[0], cpuValue, 'polling reuses the stepper');
  context.document.activeElement = null;
  [...intervals.values()][0](); assert.equal(polls, 3);
  vm.runInContext(`renderSidebar(${JSON.stringify(state(false))})`, context); assert.equal(intervals.size, 0);
  pending({ ...status, ramMB: 9999 }); await new Promise(setImmediate);
  assert.equal($('#ramUsage').textContent, 'Epoch uses 3.1 of 16 GB', 'a closed panel ignores late metrics');
  vm.runInContext(`renderSidebar(${JSON.stringify(state(true))})`, context); assert.equal(polls, 4);
  pending(status); await new Promise(setImmediate);
  vm.runInContext(`renderSidebar(${JSON.stringify({ ...state(true), active: 'another' })})`, context); assert.equal(intervals.size, 0);
  for (const v of [NaN, -1, 0, .25, 1, 2]) {
    const svg = gauges.dial('check', v);
    assert.ok(svg.includes('<svg id="check" viewBox="0 0 28 16"'));
    const circles = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="[\d.]+"/g)];
    assert.equal(circles.length, gauges.DOTS + 4); assert.ok(circles.every(c => Number(c[1]) <= 28 && Number(c[2]) <= 16));
    assert.ok(!/<path|<image|<rect|<use/.test(svg));
  }
  assert.equal((gauges.dial('check', 0).match(/class="lit"/g) || []).length, 0);
  assert.equal((gauges.dial('check', .5).match(/class="lit"/g) || []).length, 10);
  assert.equal((gauges.dial('check', 1).match(/class="lit"/g) || []).length, gauges.DOTS);
  assert.equal(presets.presetFor('https://web.whatsapp.com/'), 'whatsapp');
  assert.equal(presets.presetFor('https://web.whatsapp.com.evil.test/'), undefined);
  console.log('overlay panels self-check ok · dot dials, live polling, stop/reopen and late response isolation');
})().catch(e => { console.error(e); process.exitCode = 1; });
