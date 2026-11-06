// Plain Node: run the actual Settings controller with a stalled scene read and profile update events.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

function element() {
  return { children: [], hidden: false, value: '', textContent: '',
    get options() { return this.children; },
    append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
    querySelectorAll() { return []; }, addEventListener() {}, setAttribute() {} };
}
const html = fs.readFileSync(path.join(__dirname, '../pages/settings.html'), 'utf8');
const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element()]));
for (const id of ['lookDayNight', 'lookScheduleControls']) nodes.get(id).hidden = true;
const events = new Map(); let sceneReads = 0;
const options = { theme: 'dot-dark', background: '', liveEditing: true, lookVersions: [], skins: {},
  layout: { position: 'top', autoHide: false, verticalTabs: false, compact: false },
  auto: { mode: 'off', day: 'dot-light', night: 'dot-dark', schedule: [] }, transitions: { default: '', random: [], pairs: {} } };
let homeTheme = { ok: true, theme: 'dotted', shuffle: true, pinned: null, bundles: [{ id: 'dotted', name: 'Dotted' }, { id: 'city', name: 'City' }], designs: [{ id: 'kinetic', name: 'Kinetic' }, { id: 'nebula', name: 'Nebula' }] };
const themeView = () => structuredClone({ ...homeTheme, designs: homeTheme.theme === 'city' ? [] : homeTheme.designs });
const api = {
  themes: { get: async () => themeView(), set: async patch => { Object.assign(homeTheme, patch); return themeView(); } },
  plugins: {
    list: async () => ({ ok: true, options: structuredClone(options), plugins: [] }),
    configure: async patch => { Object.assign(options, structuredClone(patch)); events.get('plugins:update')({ kind: 'look' }); return { ok: true }; }
  },
  startPage: { get: () => { sceneReads++; return sceneReads === 1 ? Promise.resolve({ showInBar: false }) : new Promise(() => {}); } },
  on: (event, fn) => events.set(event, fn)
};
const document = { getElementById: id => nodes.get(id), createElement: element, querySelectorAll: () => [], addEventListener() {} };
const state = () => ({ mode: nodes.get('lookAuto').value, dayNightHidden: nodes.get('lookDayNight').hidden, scheduleHidden: nodes.get('lookScheduleControls').hidden });
const flush = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/plugins-settings.js'), 'utf8'), { window: { dotInternal: api }, document, structuredClone });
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
  assert.equal(nodes.get('s-startpage').hidden, true);
  await nodes.get('homeTheme').onchange({ target: { value: 'city' } }); await flush();
  assert.equal(nodes.get('dottedControls').hidden, true);
  assert.equal(nodes.get('s-startpage').hidden, false);
  assert.equal(sceneReads, 0, 'plugin Settings must not wait for a background renderer');
  console.log('plugins-settings self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
