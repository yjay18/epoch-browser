// Plain Node: run the actual group controller; session state never uses disk or web storage.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../pages/settings.html'), 'utf8');
const ids = [...html.matchAll(/<section id="s-([^"]+)"/g)].map(m => m[1]);
const shell = fs.readFileSync(path.join(__dirname, '../shell/shell.js'), 'utf8');
const withArgs = vm.runInNewContext(shell.match(/const WITH_ARGS = (.+);/)[1]);
assert.equal(withArgs.exec('/settings ai')?.[2], 'ai');
assert.equal(ids.length, 36);
assert.equal(ids[ids.indexOf('ai')+1],'media','Voice and images follows AI in navigation and search');
assert.deepEqual([...html.matchAll(/<span class="n">(\d+)<\/span>/g)].map(m=>Number(m[1])), ids.map((_,i)=>i+1), 'section numbers follow navigation order');
assert.equal((html.match(/class="section-toggle"/g) || []).length, ids.length);
for (const id of ids) assert.ok(html.includes(`aria-controls="s-${id}-body"`) && html.includes(`id="s-${id}-body"`));
function node() { return { textContent: '', attributes: {}, value: '', listeners: {}, children: [], after(n) { this.summary = n; }, setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(k, fn) { this.listeners[k] = fn; }, append(n) { this.children.push(n); }, focus() { this.focused = true; } }; }
const groups = ids.map(id => {
  const button = node(); button.textContent = id; button.setAttribute('aria-expanded', 'false');
  return { id: 's-' + id, textContent: id, dataset: id === 'looks' ? { keywords: 'home design wallpaper wall screen pin shuffle' } : {}, button, querySelectorAll: () => [], querySelector: s => s === '.section-toggle' || s === 'h2' ? button : null,
    toggleAttribute(k, on) { this[k] = on; }, scrollIntoView() { this.scrolled = true; } };
});
const events = {}, search = node(), form = node(), options = node(), noResults = node(), saved = [];
let release;
const api = { settings: { sections: open => { if (open) { saved.push([...open]); return Promise.resolve({ ok: true }); } return new Promise(r => { release = r; }); } }, on: (event, fn) => { events[event] = fn; } };
const window = { dotInternal: api, addEventListener: (event, fn) => { events[event] = fn; } }, location = { hash: '' };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/settings-groups.js'), 'utf8'), { window, location, document: { querySelectorAll: () => groups, createElement: node, getElementById: id => ({ settingsSections: options, settingsSearchForm: form, settingsSearch: search, settingsNoResults: noResults })[id] } });
assert.equal(groups.filter(g => !g.hidden).length, 1); assert.equal(groups[0].hidden, false); assert.equal(options.children.filter(n => n.type === 'button').length, ids.length);
assert.deepEqual(options.children.filter(n => n.className === 'nav-group').map(n => n.textContent), ['General', 'Appearance', 'AI', 'Usage', 'Privacy', 'System'], 'navigation is grouped');
assert.equal(options.children.length, ids.length + 6, 'every section sits in one group');
release({ ok: true, open: ['looks'] });
(async () => {
  await new Promise(r => setImmediate(r));
  assert.equal(groups.find(g => g.id === 's-looks').button.attributes['aria-expanded'], 'true');
  search.value = 'wallpaper'; search.listeners.input();
  assert.equal(groups.filter(g => !g.hidden).length, 1); assert.equal(groups.find(g => g.id === 's-looks').hidden, false);
  search.value = ''; search.listeners.input();
  const ai = groups.find(g => g.id === 's-ai'); ai.button.listeners.click();
  assert.equal(ai['data-open'], true); assert.ok(saved.at(-1).includes('ai'));
  ai.button.listeners.click(); assert.equal(ai['data-open'], true, 'selected section stays open');
  location.hash = '#ai'; events.hashchange(); assert.equal(ai['data-open'], true); assert.equal(ai.scrolled, true);
  ai.button.listeners.click(); events['settings:section']({ section: 'ai' }); assert.equal(ai['data-open'], true, 'reopening an unchanged deep link expands it');
  search.value = 'wallet'; search.listeners.input();
  assert.equal(groups.find(g => g.id === 's-wallet')['data-open'], true);
  assert.deepEqual(groups.filter(g => !g.hidden).map(g => g.id), ['s-wallet']);
  search.value = 'impossible-match'; search.listeners.input(); assert.ok(groups.every(g => g.hidden)); assert.equal(noResults.hidden, false);
  search.value = ''; search.listeners.input(); assert.equal(ai.hidden, false); assert.equal(noResults.hidden, true);
  groups[0].textContent += ' shared control'; groups[1].textContent += ' shared control';
  search.value = 'shared control'; search.listeners.input(); assert.equal(groups.filter(g => !g.hidden).length, 2, 'typing reveals every matching section');
  events['settings:section']({ section: 'looks' }); assert.equal(search.value, ''); assert.equal(groups.find(g => g.id === 's-looks').hidden, false);
  assert.ok(groups.every(g => g.button.summary === undefined), 'sections show no helper description (163)');
  search.value = 'colours layout'; search.listeners.input(); assert.deepEqual(groups.filter(g => !g.hidden).map(g => g.id), ['s-looks'], 'descriptions still find their section');
  search.value = ''; search.listeners.input();
  search.value = 'wallet'; search.listeners.input(); assert.equal(options.children.find(n => n.textContent === 'Privacy').hidden, false); assert.equal(options.children.find(n => n.textContent === 'AI').hidden, true, 'a group without matches hides');
  search.value = ''; search.listeners.input();
  const lab = groups.find(g => g.id === 's-lab'); lab.dataset = { unavailable: 'true' };
  search.listeners.input(); assert.ok(lab.hidden); assert.equal(window.openSettingsSection('lab'), false);
  assert.equal(window.openSettingsSection('unknown'), false);
  console.log('settings groups self-check ok · fixed navigation, session selection, repeated deep links, instant multi-match search and no results');
})().catch(e => { console.error(e); process.exitCode = 1; });
