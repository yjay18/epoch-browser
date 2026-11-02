// The real stepper controller in a small DOM; no Electron, profiles or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const choices = require('../shell/performance-choices'), presets = require('../pages/panel-presets');
function createDom() {
  const nodes = new Map(), document = { activeElement: null, createElement: () => node() };
  function node() {
    return { ownerDocument: document, children: [], dataset: {}, attrs: {}, textContent: '', value: '', hidden: false, classList: { add() {} },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
      append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; }, remove() { this.removed = true; },
      focus() { document.activeElement = this; }, click() { if (!this.disabled) this.onclick?.(); } };
  }
  const $ = id => { if (!nodes.has(id)) { const n = node(); n.previousElementSibling = node(); nodes.set(id, n); } return nodes.get(id); };
  for (const [id, label] of [['ramLimit', 'RAM budget'], ['cpuLimit', 'Background CPU strength'], ['performanceSleep', 'Sleep unused tabs after']]) $('#' + id).setAttribute('aria-label', label);
  return { $, document };
}
function selftest() {
  for (const total of [8, 16, 24, 32, 128]) {
    assert.deepEqual(choices.ramChoices(total).map(c => c[0]), Array.from({ length: total - 1 }, (_, i) => i + 1));
    assert.ok(choices.ramChoices(total).every(c => c[0] <= total - 1));
  }
  assert.equal(choices.ramChoices(15.9).at(-1)[0], 14);
  assert.equal(choices.nearest(choices.ramChoices(16), 7.5), 7, 'ties prefer the smaller choice');
  const { $, document } = createDom(), writes = [];
  const controller = choices.bind($, (key, value) => writes.push([key, value]), presets);
  const masks = require('../data/performance-symbols.json');
  assert.ok(Object.values(masks).every(rows => rows.length === 7 && rows.every(row => /^[.#]{7}$/.test(row))));
  controller.icons(masks);
  const status = { totalGB: 16, ramMB: 3.3 * 1024, limiter: { ramGB: 3, cpu: true, sleepMinutes: 90 } };
  const value = id => $(id).children[0], up = id => $(id).children.at(-1).children[0], down = id => $(id).children.at(-1).children[1];
  const key = (id, name) => { let prevented = false; $(id).onkeydown({ key: name, preventDefault() { prevented = true; } }); return prevented; };
  const type = raw => { value('#ramLimit').value = raw; value('#ramLimit').onchange(); };
  controller.update(status);
  assert.equal(value('#ramLimit').value, '3'); assert.equal(value('#ramLimit').type, 'number');
  assert.equal(value('#cpuLimit').textContent, 'Medium', 'legacy true still means Medium');
  assert.equal(value('#performanceSleep').textContent, '1 hour', 'legacy 90 minutes maps down without rewriting');
  assert.deepEqual(writes, []); assert.deepEqual(status.limiter, { ramGB: 3, cpu: true, sleepMinutes: 90 });
  for (const id of ['ramLimit', 'cpuLimit', 'performanceSleep']) {
    assert.equal($('#' + id).hidden, false); assert.equal($('#' + id).previousElementSibling.hidden, false);
    const n = value('#' + id); assert.equal(n.attrs.role, 'spinbutton'); assert.equal(n.tabIndex, 0);
    for (const attr of ['aria-valuenow', 'aria-valuetext', 'aria-valuemin', 'aria-valuemax']) assert.ok(n.attrs[attr]);
    for (const b of [up('#' + id), down('#' + id)]) { assert.equal(b.tabIndex, 0); assert.ok(/<circle/.test(b.innerHTML)); assert.ok(!/<path|<use/.test(b.innerHTML)); }
  }
  assert.equal($('#ramLimitWarning').removed, true);
  up('#ramLimit').click(); assert.deepEqual(writes.at(-1), ['ramGB', 4]);
  down('#ramLimit').click(); assert.deepEqual(writes.at(-1), ['ramGB', 3]);
  value('#ramLimit').focus(); key('#ramLimit', 'ArrowUp'); assert.equal(value('#ramLimit').value, '4');
  key('#ramLimit', 'ArrowDown'); assert.equal(value('#ramLimit').value, '3');
  key('#ramLimit', 'PageUp'); assert.equal(value('#ramLimit').value, '8');
  key('#ramLimit', 'PageDown'); assert.equal(value('#ramLimit').value, '3');
  key('#ramLimit', 'End'); assert.equal(value('#ramLimit').value, '15');
  let count = writes.length; key('#ramLimit', 'ArrowUp'); up('#ramLimit').click(); assert.equal(writes.length, count, 'maximum does not wrap or save');
  key('#ramLimit', 'Home'); assert.equal(value('#ramLimit').value, '1');
  count = writes.length; key('#ramLimit', 'ArrowDown'); down('#ramLimit').click(); assert.equal(writes.length, count, 'minimum does not wrap or save');
  for (const [raw, expected] of [['4', 4], ['999', 15], ['0', 1], ['-5', 1], ['4.7', 5]]) { type(raw); assert.equal(value('#ramLimit').value, String(expected)); assert.equal(writes.at(-1)[1], expected); }
  count = writes.length;
  for (const raw of ['', 'NaN', 'Infinity', 'invalid']) { type(raw); assert.equal(value('#ramLimit').value, '5'); }
  assert.equal(writes.length, count, 'invalid edits never save');
  value('#ramLimit').value = '6'; value('#ramLimit').onkeydown({ key: 'Enter', preventDefault() {} });
  assert.deepEqual(writes.at(-1), ['ramGB', 6]); value('#ramLimit').onblur(); assert.equal(writes.length, count + 1, 'Enter then blur saves once');
  value('#ramLimit').value = '12'; controller.update(status); assert.equal(value('#ramLimit').value, '12', 'polling does not erase an uncommitted edit');
  key('#ramLimit', 'ArrowUp'); assert.deepEqual(writes.at(-1), ['ramGB', 13], 'arrows adjust the typed draft');
  key('#ramLimit', 'ArrowDown'); assert.deepEqual(writes.at(-1), ['ramGB', 12]);
  value('#ramLimit').onchange(); assert.deepEqual(writes.at(-1), ['ramGB', 12]);
  key('#cpuLimit', 'PageUp'); assert.equal(value('#cpuLimit').textContent, 'High');
  key('#cpuLimit', 'PageDown'); assert.equal(value('#cpuLimit').textContent, 'Low');
  key('#cpuLimit', 'ArrowUp'); assert.deepEqual(writes.at(-1), ['cpu', 2]);
  key('#performanceSleep', 'Home');
  for (const [minutes, label] of [[5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [480, '8 hours'], [1440, '1 day']]) {
    assert.equal(value('#performanceSleep').attrs['aria-valuenow'], String(minutes)); assert.equal(value('#performanceSleep').textContent, label); up('#performanceSleep').click();
  }
  key('#performanceSleep', 'Home'); key('#performanceSleep', 'PageUp'); assert.equal(value('#performanceSleep').textContent, '1 hour');
  key('#performanceSleep', 'PageDown'); assert.equal(value('#performanceSleep').textContent, '5 min');
  for (const name of ['Tab', 'Escape', 'ArrowRight', 'Enter']) assert.equal(key('#cpuLimit', name), false, 'unhandled keys stay with the shell');
  const cpuValue = value('#cpuLimit'); cpuValue.focus(); controller.update(status); assert.equal(document.activeElement, cpuValue, 'polling retains focus');
  controller.update({ ...status, limiter: { ramGB: 0, cpu: false, sleepMinutes: 0 } }); count = writes.length;
  for (const id of ['ramLimit', 'cpuLimit', 'performanceSleep']) {
    const group = $('#' + id); assert.equal(group.hidden, true); assert.equal(group.previousElementSibling.hidden, true);
    assert.equal(value('#' + id).tabIndex, -1);
    for (const b of [up('#' + id), down('#' + id)]) { assert.equal(b.disabled, true); assert.equal(b.tabIndex, -1); b.click(); }
    key('#' + id, 'ArrowUp');
  }
  type('4'); assert.equal(writes.length, count, 'hidden rows cannot save');
  $('#sleepEnabled').checked = true; $('#sleepEnabled').onchange(); assert.deepEqual(writes.at(-1), ['sleepMinutes', 90], 'switch preserves the remembered legacy value');
  up('#performanceSleep').click(); assert.deepEqual(writes.at(-1), ['sleepMinutes', 120]);
  $('#sleepEnabled').checked = false; $('#sleepEnabled').onchange(); assert.deepEqual(writes.at(-1), ['sleepMinutes', 0]);
  $('#cpuEnabled').checked = true; $('#cpuEnabled').onchange(); assert.deepEqual(writes.at(-1), ['cpu', 2]);
  $('#cpuEnabled').checked = false; $('#cpuEnabled').onchange(); assert.deepEqual(writes.at(-1), ['cpu', false]);
  for (const totalGB of [8, 16, 32]) {
    const dom = createDom(), saves = [], bound = choices.bind(dom.$, (k, v) => saves.push([k, v]));
    bound.update({ ...status, totalGB, limiter: { ramGB: 0, cpu: false, sleepMinutes: 0 } });
    dom.$('#ramEnabled').checked = true; dom.$('#ramEnabled').onchange();
    assert.equal(saves[0][1], Number(dom.$('#ramLimit').children[0].value), 'first enable saves the displayed default');
  }
  const legacy = createDom(), legacyWrites = [], legacyControl = choices.bind(legacy.$, (k, v) => legacyWrites.push([k, v]));
  legacyControl.update({ ...status, limiter: { ...status.limiter, ramGB: 16 } });
  const legacyRam = legacy.$('#ramLimit').children[0];
  assert.equal(legacyRam.value, '15'); legacyRam.focus(); legacyRam.onblur();
  assert.deepEqual(legacyWrites, [], 'focusing and leaving a mapped legacy RAM value never rewrites it');
  const css = fs.readFileSync(path.join(__dirname, '../shell/performance-choices.css'), 'utf8');
  assert.match(css, /height:32px/); assert.match(css, /var\(--t-quick\)/); assert.match(css, /performance-value-label\[hidden\]/);
  console.log('W6 performance self-check ok · bounded steppers, dot arrows, keyboard, typed GB, legacy mapping and hidden rows');
}
module.exports = { createDom };
if (require.main === module) selftest();
