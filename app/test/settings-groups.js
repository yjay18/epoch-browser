// Plain Node: run the actual group controller; session state never uses disk or web storage.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../pages/settings.html'), 'utf8');
const ids = [...html.matchAll(/<section id="s-([^"]+)"/g)].map(m => m[1]);
const shell = fs.readFileSync(path.join(__dirname, '../shell/shell.js'), 'utf8');
const withArgs = vm.runInNewContext(shell.match(/const WITH_ARGS = (.+);/)[1]);
assert.equal(withArgs.exec('/settings ai')?.[2], 'ai');
assert.equal(ids.length, 28);
assert.equal((html.match(/class="section-toggle"/g) || []).length, ids.length);
for (const id of ids) assert.ok(html.includes(`aria-controls="s-${id}-body"`) && html.includes(`id="s-${id}-body"`));
function node() { return { textContent: '', attributes: {}, listeners: {}, children: [], setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(k, fn) { this.listeners[k] = fn; }, append(n) { this.children.push(n); }, focus() { this.focused = true; } }; }
const groups = ids.map(id => {
  const button = node(); button.textContent = id; button.setAttribute('aria-expanded', 'false');
  return { id: 's-' + id, textContent: id, button, querySelector: s => s === '.section-toggle' || s === 'h2' ? button : null,
    toggleAttribute(k, on) { this[k] = on; }, scrollIntoView() { this.scrolled = true; } };
});
const events = {}, search = node(), form = node(), options = node(), saved = [];
let release;
const api = { settings: { sections: open => { if (open) { saved.push([...open]); return Promise.resolve({ ok: true }); } return new Promise(r => { release = r; }); } }, on: (event, fn) => { events[event] = fn; } };
const window = { dotInternal: api, addEventListener: (event, fn) => { events[event] = fn; } }, location = { hash: '' };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/settings-groups.js'), 'utf8'), { window, location, document: { querySelectorAll: () => groups, createElement: node, getElementById: id => ({ settingsSections: options, settingsSearchForm: form, settingsSearch: search })[id] } });
assert.ok(groups.every(g => g.button.attributes['aria-expanded'] === 'false'));
release({ ok: true, open: ['looks'] });
(async () => {
  await new Promise(r => setImmediate(r));
  assert.equal(groups.find(g => g.id === 's-looks').button.attributes['aria-expanded'], 'true');
  const ai = groups.find(g => g.id === 's-ai'); ai.button.listeners.click();
  assert.equal(ai['data-open'], true); assert.ok(saved.at(-1).includes('ai'));
  ai.button.listeners.click(); assert.equal(ai['data-open'], false);
  location.hash = '#ai'; events.hashchange(); assert.equal(ai['data-open'], true); assert.equal(ai.scrolled, true);
  ai.button.listeners.click(); events['settings:section']({ section: 'ai' }); assert.equal(ai['data-open'], true, 'reopening an unchanged deep link expands it');
  search.value = 'wallet'; form.listeners.submit({ preventDefault() {} });
  assert.equal(groups.find(g => g.id === 's-wallet')['data-open'], true);
  assert.equal(window.openSettingsSection('unknown'), false);
  console.log('settings groups self-check ok · default collapse, session restoration, toggles, repeated deep links and search');
})().catch(e => { console.error(e); process.exitCode = 1; });
