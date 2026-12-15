// Exercise production Import controls without Electron, real profiles or a browser dependency.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
module.exports = async ({ verify } = {}) => {
  class Element {
    constructor(tag) { this.tagName = tag; this.style = {}; this.children = []; this.dataset = {}; this.events = {}; this.hidden = false; this.checked = false; this.disabled = false; this.value = ''; this.className = ''; this.text = ''; this.classList = { toggle() {}, add() {}, remove() {} }; }
    get textContent() { return this.text + this.children.map(n => n.textContent || '').join(''); }
    set textContent(v) { this.text = String(v); this.children = []; }
    append(...rows) { for (const n of rows) { this.children.push(n); n.parent = this; if (this.tagName === 'select' && !this.value) this.value = n.value; } }
    replaceChildren(...rows) { this.children = []; this.append(...rows); }
    remove() { this.parent.children = this.parent.children.filter(n => n !== this); }
    setAttribute() {}
    addEventListener(name, fn) { this.events[name] = fn; }
    async click() { if (this.disabled) return; if (this.type === 'checkbox') { this.checked = !this.checked; await this.events.change?.(); } return (this.onclick || this.events.click)?.(); }
    querySelectorAll(selector) {
      const out = [], walk = n => { for (const c of n.children) { out.push(c); walk(c); } }; walk(this);
      return out.filter(n => selector[0] === '#' ? n.id === selector.slice(1) : selector[0] === '.' ? n.className.split(' ').includes(selector.slice(1))
        : selector === '[data-extension]:checked' ? !!n.dataset.extension && n.checked
        : selector.startsWith('[data-category=') ? n.dataset.category === selector.split('"')[1]
        : selector === 'input' ? n.tagName === 'input' : selector === 'button' ? n.tagName === 'button' : false);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    focus() {}
    scrollIntoView() {}
  }
  const root = new Element('main'), ids = new Map();
  for (const [, id] of fs.readFileSync(path.join(__dirname, '../pages/import.html'), 'utf8').matchAll(/id="([^"]+)"/g)) { const n = new Element(id === 'intoProfile' ? 'select' : 'div'); n.id = id; ids.set(id, n); root.append(n); }
  const $ = id => ids.get(id), events = {}, requests = [], applied = [], copied = [], trashed = [];
  const categories = require('../importers/chromium').CATEGORIES, count = Object.fromEntries(categories.map(c => [c, 1]));
  const report = { ok: true, backup: '/tmp/synthetic/import-backups/1', imported: count, updated: {}, skipped: {}, failed: {}, trashFileId: 7 };
  const b = { id: 'brave', name: 'Brave', profiles: ['Default'], profileNames: { Default: 'Personal display name' } };
  const api = { detect: async () => ({ ok: true, browsers: [b], profiles: [{ id: 'target', name: 'Epoch profile', current: true }], files: [] }),
    preview: async arg => { requests.push(arg); return { ok: true, source: { name: 'Brave', profile: arg.sourceProfile }, counts: count, samples: { cards: arg.includeCardLast4 ? [{ last4: '4242', expMonth: 12, expYear: 2030 }] : [], extensions: [{ id: 'a'.repeat(32), name: '<script>inert</script>', enabled: false }, { id: 'c'.repeat(32), name: 'On fixture', enabled: true }], searchEngines: [{ keyword: 'docs', template: 'https://docs.test/%s' }], bookmarks: [{ title: 'Docs', url: 'https://docs.test/private/path', folder: 'Bookmarks bar' }], history: [{ title: 'News', url: 'https://news.test/' }, { title: 'News', url: 'https://news.test/page' }, { title: 'Other', url: 'https://other.test/' }] } }; },
    apply: async p => {
      applied.push(p);
      events['import:progress']({ category:'cookies', done:500, total:11000 });
      assert.ok($('stBrowser').textContent.includes('500 / 11,000'));
      return report;
    }, copyReport: async r => { copied.push(r); return { ok: true }; }, trashCsv: async id => { trashed.push(id); return { ok: true }; }, safariAccess: async () => ({ ok: true }) };
  const window = {}, context = vm.createContext({ window, URL, document: { createElement: tag => new Element(tag) } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages/import-samples.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages/import.js'), 'utf8'), context);
  let finished = false;
  const view = window.EpochImportMount(root, api, (name, fn) => { events[name] = fn; }, () => { finished = true; }); await view.refresh();
  assert.match($('browsers').children[0].style.animation,/page-row/);await view.refresh();assert.equal($('browsers').children[0].style.animation,undefined,'metadata refresh does not replay the initial row entry');
  await $('browsers').querySelector('button').click();
  assert.equal(requests[0].sourceProfile, 'Default', 'single profile uses its folder, never its display name');
  const cats = $('pCats').children, cat = name => cats.find(n => n.dataset.category === name);
  assert.equal(cats.length, 8); assert.equal(cat('cookies').querySelector('input').checked, false); assert.equal(cat('cards').querySelector('input').checked, false);
  assert.equal(cat('addresses').querySelector('input').checked, true);
  assert.ok(cat('cookies').textContent.includes('Keeps you signed in. Some sites may still ask you to sign in again.'));
  assert.ok(cat('extensions').textContent.includes('<script>inert</script>'), 'extension strings are text');
  verify?.({ cat });
  await cat('cards').querySelector('input').click(); assert.equal(requests.at(-1).includeCardLast4, true); assert.ok(cat('cards').textContent.includes('4242'));
  await cat('cookies').querySelector('input').click(); await cat('extensions').querySelector('input').click();
  cat('extensions').querySelectorAll('input')[1].checked = true;
  await $('pGo').click(); assert.equal(applied[0].want.cookies, true); assert.equal(applied[0].want.cards, true); assert.equal(applied[0].target, 'target'); assert.equal(applied[0].extensionIds[0], 'a'.repeat(32));
  assert.equal($('s-summary').hidden, false); assert.ok($('backupPath').textContent.includes('import-backups')); assert.ok($('reportRows').textContent.includes('Updated'));
  assert.ok(!$('reportRows').textContent.includes('One-time codes'), 'summary hides one-time codes when none were present');
  report.failed.history = 2;
  await $('browsers').querySelector('button').click(); await $('pGo').click();
  assert.match($('importResult').textContent, /history entries failed/i, 'a partial report identifies the category');
  assert.doesNotMatch($('importResult').textContent, /import complete/i);
  delete report.failed.history;
  report.limited = { history:50000 };
  await $('browsers').querySelector('button').click(); await $('pGo').click();
  assert.match($('importResult').textContent, /Partial import .*50,000 history entries/);
  delete report.limited;
  report.imported.totp = 2; report.skipped.totp = 1;
  await $('browsers').querySelector('button').click(); await $('pGo').click();
  assert.ok($('reportRows').textContent.includes('One-time codes'), 'summary shows one-time codes when present');
  delete report.imported.totp; delete report.skipped.totp;
  await $('copyReport').click(); assert.equal(copied.length, 1); await $('trashCsv').click(); assert.deepEqual(trashed, [7]);
  const picked = [{ name: 'empty.html' }], submitted = [];
  api.files = async files => { submitted.push(files); return { ok:true, files:[], issues:[{ name:'empty.html', reason:'too-large' }] }; };
  $('importFiles').files = picked; $('importFiles').value = 'synthetic';
  await $('importFiles').events.change();
  assert.equal(submitted[0][0], picked[0], 'the chooser passes the same File object to the existing preload');
  assert.equal($('importFiles').value, '', 'the same file can be retried');
  assert.match($('fileIssues').textContent, /empty\.html.*20 MB/i);
  await $('drop').events.drop({stopPropagation(){},preventDefault(){},dataTransfer:{files:picked}});
  assert.equal(submitted[1][0], picked[0], 'drop and chooser share the import preview');
  assert.equal(applied.length, 4, 'neither selecting nor dropping imports a file');
  await $('importDone').click(); assert.equal(finished, true);
  events['import:progress']({ category: 'cookies', done: 500, total: 11000 });
  assert.equal($('stBrowser').textContent, '', 'late progress cannot overwrite a result');
  let finish;
  api.apply = () => new Promise(resolve => { finish = resolve; });
  await $('browsers').querySelector('button').click();
  const outstanding = $('pGo').click();
  view.reset();
  finish(report); await outstanding;
  assert.ok($('s-summary').hidden && !$('fileIssues').textContent && !$('pGo').disabled, 'a new tab does not inherit results or old warnings');
  // The shell controller must not detect browser metadata before the owner opens Import.
  const controllerEvents = {}, body = new Element('body'), head = new Element('head'); let current = { internal: '' }, mounts = 0, refreshes = 0;
  Element.prototype.attachShadow = function () { const n = new Element('shadow'); this.shadow = n; return n; };
  const controllerWindow = { EpochImportSamples: {}, EpochImportMount: shadow => {
    mounts++; const template = fs.readFileSync(path.join(__dirname, '../pages/import.html'), 'utf8');
    assert.equal(shadow.children[1].innerHTML, template.slice(template.indexOf('<main id="import">'), template.indexOf('</main>') + 7), 'shell template matches Import markup');
    return { refresh: () => { refreshes++; } };
  } };
  const controller = vm.createContext({ window: controllerWindow, document: { body, head, createElement: t => new Element(t) }, el: t => new Element(t),
    location: { search: '' }, URLSearchParams, isRail: false, isSplit: false, active: () => current, syncOverlay() {}, epoch: { import: api, on: (ch, fn) => { controllerEvents[ch] = fn; } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../shell/import-view.js'), 'utf8'), controller);
  assert.equal(mounts, 0); assert.equal(refreshes, 0);
  current = { internal: 'import' }; controllerEvents['tabs:update'](); assert.equal(mounts, 1); assert.equal(refreshes, 1);
  controllerEvents['tabs:update'](); assert.equal(refreshes, 1);
  current = { internal: 'tasks' }; controllerEvents['tab:active'](); assert.equal(body.children[0].hidden, true);
  current = { internal: 'import' }; controllerEvents['tab:active'](); assert.equal(mounts, 1); assert.equal(refreshes, 2);
};

// Supply real Chromium File objects to the hidden shell without opening the OS picker.
// Both files live under the synthetic browser fixture and are removed with it.
module.exports.selectFixtureFiles = async (shell, fx) => {
  const large = path.join(fx.root, 'large-export.html');
  fs.writeFileSync(large, ''); fs.truncateSync(large, 20 * 1024 * 1024 + 1);
  const debug = shell.debugger, attached = debug.isAttached();
  if (!attached) debug.attach();
  try {
    const { result } = await debug.sendCommand('Runtime.evaluate', {expression:"epochWave3Import.query('#importFiles')",objectGroup:'import-fixture'});
    assert.ok(result?.objectId);
    await debug.sendCommand('DOM.setFileInputFiles', {objectId:result.objectId,files:[fx.htmlPath, large]});
  } finally {
    await debug.sendCommand('Runtime.releaseObjectGroup', {objectGroup:'import-fixture'}).catch(()=>{});
    if (!attached && debug.isAttached()) debug.detach();
  }
};
