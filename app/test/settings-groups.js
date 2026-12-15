// Exercise page selection, session IPC and result controls without Electron.
const assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs');
const { nodes, groups, globals, element, glyphs } = require('./settings-dom')();
const saved = [],
  events = {},
  window = {
    EpochSettingsGlyphs: glyphs,
    addEventListener: (k, fn) => (events[k] = fn),
    epochInternal: {
      on: (k, fn) => (events[k] = fn),
      settings: {
        sections: async (ids) => {
          if (ids) saved.push(...ids);
          return { ok: true, open: [] };
        }
      }
    }
  };
vm.runInNewContext(fs.readFileSync(require.resolve('../pages/settings-groups'), 'utf8'), { window, ...globals });
const show = window.openSettingsSection,
  nav = nodes.get('settingsSections'),
  visible = () => groups.filter((g) => !g.hidden).map((g) => g.id);
assert.deepEqual(nav.children.filter(n => n.type === 'button').map(n => n.dataset.page),
  ['general','search','looks','keyboard','ai','automation','accounts','privacy','passwords','wallet','extensions','usage','backup','lab','about']);
assert.equal(groups.length, 36);
assert.equal(nodes.get('who').dataset.page,'profiles');
assert.ok(groups.every(g=>nodes.has(g.id+'-body') && nodes.has('h-'+g.id.slice(2))));
events['settings:section']({section:'shortcuts'});
assert.deepEqual(visible(),['s-shortcuts']);
assert.equal(show('missing-page'),false);
assert.ok(show('s-vault'));
assert.deepEqual(visible(), ['s-vault']);
assert.ok(show('passwords'));
assert.equal(saved.at(-1), 'vault');
globals.location.hash = '#looks';
events.hashchange();
assert.deepEqual(visible(), ['s-looks', 's-visualizer']);
nodes.get('s-lab').dataset.unavailable = 'true';
assert.equal(show('lab'), false);
globals.document.documentElement.dataset.epochAi = 'off';
show('general');
assert.ok(nav.children.find((n) => n.dataset.page === 'usage').hidden);
const section = nodes.get('s-browsing'),
  search = nodes.get('settingsSearch');
const row = (text, selector) => {
  const el = element();
  el.textContent = text;
  el.parentElement = element();
  el.selector = selector;
  return el;
};
const a = row('test alpha', 'input[type=checkbox]'),
  b = row('test bravo', 'select'),
  c = row('other');
section.units = [a, b, c];
section.textContent += ' test alpha bravo other';
a.click = () => (a.clicked = true);
b.showPicker = () => (b.picked = true);
search.value = 'test';
search.dispatchEvent(new Event('input'));
assert.equal(nodes.get('settingsTitle').textContent, '2 settings');
assert.ok('data-search-miss' in c.attributes);
assert.ok('data-search-match' in a.attributes);
assert.equal(a.attributes['aria-selected'],'true');
assert.equal(nav.children.find(n=>n.dataset.page==='general').dataset.hits,2);
assert.ok('data-dim' in nav.children.find(n=>n.dataset.page==='wallet').attributes);
assert.equal(nodes.get('settingsKeysAct').textContent,'Toggle');
const press = (key, metaKey = false) => search.listeners.keydown({ key, metaKey, preventDefault() {} });
press('Enter');
assert.ok(a.clicked);
press('ArrowDown');
press('Enter');
assert.ok(b.picked);
assert.equal(nodes.get('settingsKeysAct').textContent,'Choose');
assert.equal(nodes.get('settingsKeysOpen').textContent,'Open General');
press('ArrowUp'); assert.equal(nodes.get('settingsKeysAct').textContent,'Toggle');
press('ArrowDown');
press('Enter', true);
assert.equal(search.value, '');
assert.ok(b.scrolled);
search.value='impossible fixture query'; search.dispatchEvent(new Event('input'));
assert.equal(nodes.get('settingsTitle').textContent,'No matching settings');
assert.equal(nodes.get('settingsNoResults').hidden,false);
press('Escape'); assert.equal(search.value,'');
assert.equal(nodes.get('settingsKeys').hidden,true);
// A section's caption or search-only description is a destination, never a request to
// toggle its first unrelated checkbox. Composing a query does not operate a result.
a.clicked = false;
for (const term of ['browsing', 'gesture video preferences']) {
  search.value=term; search.dispatchEvent(new Event('input'));
  assert.equal(nav.children.find(n=>n.dataset.page==='general').dataset.hits,1,term);
  assert.equal(nodes.get('settingsKeysAct').textContent,'Open');
  press('Enter');
  assert.equal(search.value,'');
  assert.equal(a.clicked,false);
}
search.value='browsing alpha'; search.dispatchEvent(new Event('input'));
assert.equal(nodes.get('settingsKeysAct').textContent,'Toggle');
search.listeners.keydown({ key:'Enter', isComposing:true, preventDefault(){} });
assert.equal(a.clicked,false);
press('Enter');
assert.equal(a.clicked,true);
search.value='absent-test-row'; search.dispatchEvent(new Event('input'));
assert.equal(nodes.get('settingsKeys').hidden,true);
press('Escape');
// A slow reply about the last page must not reopen that URL over a live query.
{
  const fresh = require('./settings-dom')();
  fresh.globals.location.hash = '#looks';
  let restore;
  const settings = { sections: ids => ids ? Promise.resolve() : { then: fn => { restore = fn; } } };
  const page = { EpochSettingsGlyphs: fresh.glyphs, addEventListener() {}, epochInternal: { on() {}, settings } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/settings-groups'), 'utf8'), { window: page, ...fresh.globals });
  const box = fresh.nodes.get('settingsSearch');
  box.value = 'browsing'; box.dispatchEvent(new Event('input'));
  restore({ ok: true, open: ['looks'] });
  assert.equal(box.value, 'browsing');
  assert.equal(fresh.nodes.get('settingsKeysAct').textContent, 'Open');
}
console.log('settings pages and keyboard search ok');

// A later direct append joins the last island. Segment buttons and the native value
// setter share the same selection, including updates from the plugin renderer.
{
  const body = element(),
    wrapObservers = [];
  const child = (selector = '') => {
    const el = element();
    el.matches = (s) => s.split(',').includes(selector);
    return el;
  };
  const first = child(),
    heading = child('h3'),
    second = child();
  body.children = [first, heading, second];
  function prepare(el) {
    el.before = (n) => body.children.splice(body.children.indexOf(el), 0, n);
  }
  body.children.forEach(prepare);
  class Select {
    get value() {
      return this.current;
    }
    set value(v) {
      this.current = v;
    }
  }
  const select = new Select();
  const native = element();
  delete native.value;
  Object.assign(select, native);
  select.options = [
    { textContent: 'Light', value: 'light' },
    { textContent: 'Dark', value: 'dark' }
  ];
  select.value = 'light';
  let segment;
  select.after = (n) => (segment = n);
  select.labels = [{ textContent: 'Mode' }];
  select.classList = { add() {} };
  const doc = {
    querySelectorAll: (s) => (s.includes('.section-body') ? [body] : s.includes('data-segmented') ? [select] : []),
    addEventListener() {},
    createElement(tag) {
      const n = element(tag);
      n.matches = (s) => s === '.island' && n.className === 'island';
      n.append = (...items) => {
        for (const item of items) {
          const i = body.children.indexOf(item);
          if (i >= 0) body.children.splice(i, 1);
          n.children.push(item);
        }
      };
      return n;
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/settings-controls'), 'utf8'), {
    window: {},
    document: doc,
    HTMLSelectElement: Select,
    Event,
    MutationObserver: class {
      constructor(fn) {
        wrapObservers.push(fn);
      }
      observe() {}
    }
  });
  assert.equal(body.children.length, 3);
  assert.equal(body.children[1], heading);
  const added = child();
  prepare(added);
  body.append(added);
  wrapObservers[0]();
  assert.deepEqual(body.children.at(-1).children, [second, added]);
  select.value = 'dark';
  assert.equal(segment.children[1].attributes['aria-checked'], 'true');
  segment.children[0].onclick();
  assert.equal(select.value, 'light');
  select.hidden = true;
  wrapObservers[1]();
  assert.equal(segment.hidden, true);
}
console.log('islands and segmented sync ok');
