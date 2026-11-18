// Plain Node: run the actual Settings controller with a stalled scene read and profile update events.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

function element() {
  return { children: [], hidden: false, value: '', textContent: '', dataset: {}, listeners: {},
    get lastChild() { return this.children.at(-1); },
    get options() { return this.children; },
    append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
    querySelectorAll() { return []; }, querySelector() { return this.heading; },
    addEventListener(name, fn) { this.listeners[name] = fn; }, dispatchEvent(event) { this.listeners[event.type]?.(event); },
    after() {}, scrollIntoView() {}, toggleAttribute() {}, setAttribute() {} };
}
const html = fs.readFileSync(path.join(__dirname, '../pages/settings.html'), 'utf8');
const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element()]));
const groups = [...html.matchAll(/<section id="(s-[^"]+)"/g)].map(([, id]) => {
  const g = nodes.get(id); g.id = id; g.textContent = id.slice(2); g.heading = element(); g.heading.textContent = g.textContent; return g;
});
for (const id of ['lookDayNight', 'lookScheduleControls']) nodes.get(id).hidden = true;
const events = new Map(); let sceneReads = 0;
let clock = 1000, timer = null; const patches = [];
const plugins = [];
const options = { mode: 'system', colors: {}, theme: 'dot-dark', background: '', liveEditing: true, lookVersions: [], skins: {},
  layout: { position: 'top', autoHide: false, verticalTabs: false, compact: false },
  auto: { mode: 'off', day: 'dot-light', night: 'dot-dark', schedule: [] }, transitions: { default: '', random: [], pairs: {} } };
let homeTheme = { ok: true, theme: 'dotted', shuffle: true, pinned: null, bundles: [{ id: 'dotted', name: 'Dotted' }, { id: 'city', name: 'City' }], designs: [{ id: 'kinetic', name: 'Kinetic' }, { id: 'nebula', name: 'Nebula' }] };
const themeView = () => structuredClone({ ...homeTheme, designs: homeTheme.theme === 'city' ? [] : homeTheme.designs });
const api = {
  themes: { get: async () => themeView(), set: async patch => { Object.assign(homeTheme, patch); return themeView(); } },
  plugins: {
    list: async () => ({ ok: true, options: structuredClone(options), plugins: structuredClone(plugins) }),
    configure: async patch => { patches.push(structuredClone(patch)); Object.assign(options, structuredClone(patch)); events.get('plugins:update')({ kind: 'look' }); return { ok: true }; }
  },
  startPage: { get: () => { sceneReads++; return sceneReads === 1 ? Promise.resolve({ showInBar: false }) : new Promise(() => {}); } },
  settings: { sections: async () => ({ ok: true, open: [] }) },
  on: (event, fn) => events.set(event, fn)
};
const document = { getElementById: id => nodes.get(id), createElement: element, querySelectorAll: selector => selector.startsWith('main > section') ? groups : [], addEventListener() {} };
const window = { dotInternal: api, addEventListener() {} };
const state = () => ({ mode: nodes.get('lookAuto').value, dayNightHidden: nodes.get('lookDayNight').hidden, scheduleHidden: nodes.get('lookScheduleControls').hidden });
const flush = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/settings-groups.js'), 'utf8'), { window, document, location: { hash: '' } });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/plugins-settings.js'), 'utf8'), { window, document, structuredClone, Event, Date: { now: () => clock }, setTimeout: (fn, ms) => { assert.ok(ms >= 0 && ms <= 100); timer = { fn, at: clock + ms }; return timer; }, clearTimeout: () => { timer = null; } });
  await flush();
  assert.deepEqual(state(), { mode: 'off', dayNightHidden: true, scheduleHidden: true });
  for (const [mode, dayNightHidden, scheduleHidden] of [['time', false, true], ['system', false, true], ['schedule', true, false], ['off', true, true]]) {
    options.auto.mode = mode;
    events.get('plugins:update')({ kind: 'look' });
    await flush();
    assert.deepEqual(state(), { mode, dayNightHidden, scheduleHidden });
  }
  // Multiple events during a refresh must finish on the most recent configuration.
  options.auto.mode = 'time'; events.get('plugins:update')({ kind: 'look' });
  options.auto.mode = 'schedule'; events.get('plugins:update')({ kind: 'look' });
  await flush();
  assert.deepEqual(state(), { mode: 'schedule', dayNightHidden: true, scheduleHidden: false });
  await nodes.get('lookAuto').onchange({ target: { value: 'system' } });
  await flush();
  assert.deepEqual(state(), { mode: 'system', dayNightHidden: false, scheduleHidden: true });
  assert.equal(nodes.get('dottedControls').hidden, false);
  assert.deepEqual(nodes.get('homeDesign').options.map(o => o.textContent), ['Shuffle', 'Kinetic', 'Nebula']);
  assert.equal(nodes.get('homeDesign').value, '');
  await nodes.get('homeDesign').onchange({ target: { value: 'nebula' } }); await flush();
  assert.equal(homeTheme.pinned, 'nebula'); assert.equal(nodes.get('homeDesign').value, 'nebula');
  await nodes.get('homeDesign').onchange({ target: { value: '' } }); await flush();
  assert.equal(homeTheme.pinned, null); assert.equal(homeTheme.shuffle, true);
  homeTheme.shuffle = false; homeTheme.current = 'kinetic'; events.get('themes:update')(); await flush();
  assert.equal(nodes.get('homeDesign').value, 'kinetic', 'legacy shuffle-off preference displays its current design');
  await nodes.get('homeDesign').onchange({ target: { value: '' } }); await flush();
  assert.equal(homeTheme.shuffle, true);

  assert.equal(nodes.get('s-startpage').hidden, true);
  const start = nodes.get('s-startpage'), search = nodes.get('settingsSearch');
  const link = nodes.get('settingsSections').children.find(n => n.textContent === 'startpage');
  link.onclick(); assert.equal(start.hidden, true, 'navigation cannot reveal City controls under Dotted');
  search.value = 'startpage'; search.dispatchEvent(new Event('input'));
  assert.equal(start.hidden, true, 'search cannot reveal City controls under Dotted');
  assert.equal(link.hidden, true, 'the unavailable City section has no navigation entry');
  await nodes.get('homeTheme').onchange({ target: { value: 'city' } }); await flush();
  assert.equal(nodes.get('dottedControls').hidden, true);
  assert.equal(nodes.get('s-startpage').hidden, false);
  assert.equal(link.hidden, false, 'City restores the section to the current search');
  assert.equal(window.openSettingsSection('startpage'), true);
  await nodes.get('homeTheme').onchange({ target: { value: 'dotted' } }); await flush();
  assert.equal(start.hidden, true, 'changing theme refilters even the selected City section');
  assert.equal(window.openSettingsSection('startpage'), false);
  assert.equal(nodes.get('lookMode').hidden, true, 'Classic hides mode and colour controls');
  plugins.push({ id: 'dot-smoked', name: 'Smoked', provides: ['theme'], capabilities: [], settings: {}, versions: [], colours: { main: '#ff6a2b', second: '#09090a' } });
  await nodes.get('lookTheme').onchange({ target: { value: 'dot-smoked' } }); await flush();
  for (const id of ['lookMode','lookMain','lookSecond']) assert.equal(nodes.get(id).hidden, false);
  assert.equal(nodes.get('lookMain').value, '#ff6a2b'); assert.equal(nodes.get('lookSecond').value, '#09090a');
  assert.equal(nodes.get('lookReset').hidden, true);
  await nodes.get('lookMode').onchange({ target: { value: 'light' } }); await flush(); assert.equal(options.mode, 'light');
  const count = patches.length;
  nodes.get('lookMain').oninput({ target: { value: '#123456' } });
  nodes.get('lookMain').oninput({ target: { value: '#2f6fed' } });
  nodes.get('lookSecond').oninput({ target: { value: '#3b5bdb' } });
  assert.equal(patches.length, count, 'picker events coalesce before configuring');
  timer.fn(); await flush();
  assert.deepEqual(options.colors, { 'dot-smoked': { main: '#2f6fed', second: '#3b5bdb' } });
  assert.equal(patches.length, count + 1); assert.equal(nodes.get('lookReset').hidden, false);
  nodes.get('lookMain').onchange({ target: { value: '#2f6fed' } }); assert.equal(timer, null, 'change after input does not repeat the same save');
  clock += 20; nodes.get('lookMain').oninput({ target: { value: '#112233' } });
  assert.equal(timer.at, 1100, 'next configure waits until at least 100 ms');
  // Reset must also cancel a queued picker value, while preserving another theme's colours.
  options.colors['dot-ink'] = { second: '#eeeeee' }; events.get('plugins:update')({ kind: 'look' }); await flush();
  await nodes.get('lookReset').onclick(); await flush(); if (timer) { timer.fn(); await flush(); }
  assert.deepEqual(options.colors, { 'dot-ink': { second: '#eeeeee' } }); assert.equal(nodes.get('lookReset').hidden, true);
  await nodes.get('lookTheme').onchange({ target: { value: 'dot-dark' } }); await flush();
  for (const id of ['lookMode','lookMain','lookSecond','lookReset']) assert.equal(nodes.get(id).hidden, true);
  assert.equal(sceneReads, 0, 'plugin Settings must not wait for a background renderer');
  console.log('plugins-settings self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
