// Phase 58: real renderer controller in a minimal DOM; no Electron, real profiles or timers.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const gauges = require('../pages/performance-gauges'), presets = require('../pages/panel-presets');
const source = fs.readFileSync(path.join(__dirname, '../shell/phase-a.js'), 'utf8');
const nodes = new Map(), intervals = new Map();
let pending, polls = 0, timer = 0;
const $ = id => {
  if (!nodes.has(id)) nodes.set(id, { value: '0', children: [], append(...n) { this.children.push(...n); }, textContent: '', innerHTML: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, replaceChildren(...items) { this.children = items; }, querySelector() { return true; } });
  return nodes.get(id);
};
const status = { ok: true, totalGB: 16, ramMB: 3174, cpu: 24, limiter: { ramGB: 6, cpu: 2, sleepMinutes: 15 }, top: [{ title: '<private page title>', ramMB: 100, shared: true }] };
const context = vm.createContext({ $, document: { activeElement: null }, addPanel() {}, surface: 'performance', dotPanelPresets: { render() {} }, dotPerformance: gauges,
  call: x => x, dot: { limiter: { status() { polls++; return new Promise(resolve => { pending = resolve; }); } } },
  el: (_tag, _class, textContent) => ({ textContent, children: [], append(...n) { this.children.push(...n); }, setAttribute() {} }), refusal: r => r.error,
  setInterval(fn, ms) { assert.equal(ms, 1500); intervals.set(++timer, fn); return timer; }, clearInterval(id) { intervals.delete(id); } });
const state = showing => ({ enabled: true, active: '$performance', pinned: false, showing, panels: [] });
vm.runInContext('let sidebarState, resourceState, performanceTimer, performanceRequest = 0;\n' + source.slice(source.indexOf('function renderSidebar('), source.indexOf('async function configure('))
  + source.slice(source.indexOf('async function refreshPerformance('), source.indexOf("for (const [id, key] of [['ramLimit'")), context);
(async () => {
  vm.runInContext(`renderSidebar(${JSON.stringify(state(false))})`, context); assert.equal(polls, 0);
  vm.runInContext(`renderSidebar(${JSON.stringify(state(true))})`, context); assert.equal(polls, 1); assert.equal(intervals.size, 1);
  pending(status); await new Promise(setImmediate);
  assert.equal($('#ramUsage').textContent, 'Dot uses 3.1 of 16 GB'); assert.equal($('#cpuUsage').textContent, '24.0%');
  assert.equal($('#ramEnabled').checked, true); assert.equal($('#cpuEnabled').checked, true); assert.equal($('#ramLimit').disabled, false);
  assert.equal($('#performanceTabs').children[0].children[1].textContent, 'Sleep'); assert.equal($('#performanceTabs').children[0].children[2].textContent, 'Close');
  assert.equal($('#ramLimit').max, 16); assert.equal($('#ramLimitValue').textContent, '6 GB'); assert.equal($('#cpuLimitValue').textContent, 'Medium');
  assert.equal($('#performanceTabs').children[0].children[0].textContent, '<private page title> · 100 MB shared', 'titles are text, never HTML');
  vm.runInContext(`renderSidebar(${JSON.stringify(state(true))})`, context); assert.equal(intervals.size, 1, 'layout does not multiply polling');
  context.document.activeElement = $('#cpuLimit'); $('#cpuLimit').value = '1';
  [...intervals.values()][0](); assert.equal(polls, 2);
  pending(status); await new Promise(setImmediate);
  assert.equal($('#cpuLimit').value, '1', 'polling never moves a slider being edited');
  context.document.activeElement = null;
  [...intervals.values()][0](); assert.equal(polls, 3);
  vm.runInContext(`renderSidebar(${JSON.stringify(state(false))})`, context); assert.equal(intervals.size, 0);
  pending({ ...status, ramMB: 9999 }); await new Promise(setImmediate);
  assert.equal($('#ramUsage').textContent, 'Dot uses 3.1 of 16 GB', 'a closed panel ignores late metrics');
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
