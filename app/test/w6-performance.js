// The real segmented controller in a small DOM; no Electron, profiles or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const choices = require('../shell/performance-choices');
function createDom() {
  const nodes = new Map(), document = { activeElement: null, createElement: () => node() };
  function node() {
    return { ownerDocument: document, children: [], dataset: {}, attrs: {}, textContent: '', hidden: false,
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
      append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; },
      focus() { document.activeElement = this; }, click() { if (!this.disabled) this.onclick?.(); } };
  }
  const $ = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  return { $, document };
}
function selftest() {
  for (const [total, expected] of [[8, [1, 2, 4, 6]], [16, [2, 4, 8, 12]], [32, [4, 8, 16, 24]], [24, [3, 6, 12, 18]]]) {
    assert.deepEqual(choices.ramChoices(total).map(c => c[0]), expected);
    assert.ok(choices.ramChoices(total).every(c => c[0] < total));
  }
  assert.equal(choices.nearest(choices.ramChoices(16), 7), 8);
  assert.equal(choices.nearest(choices.ramChoices(16), 6), 4, 'ties prefer the smaller choice');
  assert.equal(choices.nearest(choices.ramChoices(16), 1), 2);
  assert.equal(choices.nearest(choices.ramChoices(16), 16), 12);
  const { $, document } = createDom(), writes = [];
  const controller = choices.bind($, (key, value) => writes.push([key, value]));
  const status = { totalGB: 16, ramMB: 3.3 * 1024, limiter: { ramGB: 3, cpu: true, sleepMinutes: 90 } };
  const selected = id => $(id).children.find(b => b.attrs['aria-checked'] === 'true');
  const key = (button, name) => { let prevented = false; button.onkeydown({ key: name, preventDefault() { prevented = true; } }); return prevented; };
  controller.update(status);
  assert.deepEqual($('#cpuLimit').children.map(b => b.textContent), ['Low', 'Medium', 'High']);
  assert.deepEqual($('#performanceSleep').children.map(b => b.textContent), ['5 min', '15 min', '1 hour', '4 hours', '1 day']);
  assert.equal(selected('#ramLimit').dataset.value, '2');
  assert.equal(selected('#cpuLimit').textContent, 'Medium', 'legacy true still means Medium');
  assert.equal(selected('#performanceSleep').dataset.value, '60');
  for (const id of ['ramLimit', 'cpuLimit', 'performanceSleep']) {
    assert.equal($('#' + id).children.filter(b => b.tabIndex === 0).length, 1, 'one Tab stop per enabled group');
    assert.ok($('#' + id).children.every(b => b.attrs.role === 'radio' && !b.disabled));
  }
  assert.deepEqual(writes, [], 'display mapping never saves');
  assert.deepEqual(status.limiter, { ramGB: 3, cpu: true, sleepMinutes: 90 });
  assert.equal($('#ramLimitWarning').hidden, false);
  assert.equal($('#ramLimitWarning').textContent, 'Below what Dot uses now · tabs will sleep');
  assert.equal($('#ramLimit').attrs['aria-describedby'], 'ramLimitWarning');
  assert.equal(selected('#ramLimit').title, $('#ramLimitWarning').textContent);
  assert.ok(key(selected('#ramLimit'), 'ArrowRight'));
  assert.equal(selected('#ramLimit').dataset.value, '4');
  assert.equal(document.activeElement, selected('#ramLimit'));
  assert.deepEqual(writes.at(-1), ['ramGB', 4]);
  assert.equal($('#ramLimitWarning').hidden, true);
  assert.equal($('#ramLimit').attrs['aria-describedby'], '', 'safe choices have no warning description');
  key(selected('#ramLimit'), 'ArrowUp'); assert.equal(selected('#ramLimit').dataset.value, '2');
  key(selected('#ramLimit'), 'ArrowLeft'); assert.equal(selected('#ramLimit').dataset.value, '12', 'left wraps');
  key(selected('#ramLimit'), 'ArrowDown'); assert.equal(selected('#ramLimit').dataset.value, '2', 'down wraps');
  key(selected('#ramLimit'), 'End'); assert.equal(selected('#ramLimit').dataset.value, '12');
  key(selected('#ramLimit'), 'Home'); assert.equal(selected('#ramLimit').dataset.value, '2');
  const before = writes.length;
  assert.equal(key(selected('#ramLimit'), 'Tab'), false);
  assert.equal(key(selected('#ramLimit'), 'Escape'), false);
  assert.equal(writes.length, before, 'Tab and Escape stay with the shell');
  const cpuButton = selected('#cpuLimit'); cpuButton.focus(); controller.update(status);
  assert.equal(selected('#cpuLimit'), cpuButton, 'polling keeps the focused button in place');
  controller.update({ ...status, limiter: { ramGB: 0, cpu: false, sleepMinutes: 0 } });
  for (const [id, reason] of [['ramLimit', 'Turn on Limit RAM to choose a budget'], ['cpuLimit', 'Turn on Limit background CPU to choose a strength'], ['performanceSleep', 'Turn on Sleep unused tabs to choose a time']]) {
    const group = $('#' + id);
    assert.equal(group.attrs['aria-disabled'], 'true'); assert.equal(group.title, reason);
    assert.ok(group.children.every(b => b.disabled && b.tabIndex === -1 && b.title === reason));
    for (const b of group.children) { b.click(); key(b, 'ArrowRight'); }
  }
  assert.equal(writes.length, before, 'off rows cannot save by click or arrow');
  assert.equal($('#ramLimitWarning').hidden, true);
  $('#sleepEnabled').checked = true; $('#sleepEnabled').onchange();
  assert.deepEqual(writes.at(-1), ['sleepMinutes', 90], 'switch preserves a remembered non-choice value');
  selected('#performanceSleep').click(); assert.deepEqual(writes.at(-1), ['sleepMinutes', 60]);
  $('#cpuEnabled').checked = true; $('#cpuEnabled').onchange();
  $('#cpuLimit').children[2].click(); assert.deepEqual(writes.at(-1), ['cpu', 3]);
  $('#cpuEnabled').checked = false; $('#cpuEnabled').onchange(); assert.deepEqual(writes.at(-1), ['cpu', false]);
  for (const totalGB of [8, 16, 32]) {
    const dom = createDom(), saves = [], bound = choices.bind(dom.$, (k, v) => saves.push([k, v]));
    bound.update({ ...status, totalGB, limiter: { ramGB: 0, cpu: false, sleepMinutes: 0 } });
    dom.$('#ramEnabled').checked = true; dom.$('#ramEnabled').onchange();
    assert.equal(saves[0][1], Number(dom.$('#ramLimit').children.find(b => b.attrs['aria-checked'] === 'true').dataset.value), 'first enable saves the displayed machine-sized default');
  }
  const html = fs.readFileSync(path.join(__dirname, '../shell/index.html'), 'utf8');
  for (const id of ['ramLimit', 'cpuLimit', 'performanceSleep']) assert.match(html, new RegExp('id="' + id + '"[^>]+role="radiogroup"'));
  assert.ok(!/id="(?:ramLimitValue|cpuLimitValue|sleepLimitValue)"/.test(html));
  assert.ok(!/<input[^>]+id="(?:ramLimit|cpuLimit|performanceSleep)"/.test(html));
  console.log('W6 performance self-check ok · machine choices, legacy mapping, disabled tooltips, warning and keyboard');
}
module.exports = { createDom };
if (require.main === module) selftest();
