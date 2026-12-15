// Run the production editor with delayed IPC, without Electron or real timers.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.value = ''; this.classList = { add() {} }; }
  append(...kids) { this.children.push(...kids); } replaceChildren(...kids) { this.children = kids; }
  setAttribute() {} addEventListener() {} focus() {} remove() {}
}
module.exports = async (source = fs.readFileSync(require.resolve('../pages/docs'), 'utf8')) => {
  async function fixture() {
    const store = require('../docs').create({ incognito: true }), d = store.add({ title: 'Original', markdown: 'Original' }), events = {}, timers = new Map();
    let update, restore, copied, saved;
    const api = {
      get: async id => ({ ok: true, doc: store.get(id) }), list: async () => ({ ok: true, docs: store.list() }), lock: async () => {}, onChange: () => () => {},
      update: async p => { if (update) await update; try { return { ok: true, doc: store.update(p.id, { title: p.title, markdown: p.markdown }, 'owner', p.expected) }; } catch (e) { return { ok: false, error: 'conflict', message: e.message }; } },
      restore: async (id, index, expected) => { if (restore) await restore; return { ok: true, doc: store.restore(id, index, expected) }; },
      copy: async (id, markdown) => { copied = markdown; return { ok: true }; }, save: async (id, title, markdown) => { saved = { title, markdown }; return { ok: true }; }
    };
    const window = { addEventListener: (key, fn) => events[key] = fn };
    const document = { createElement: tag => new Node(tag), getElementById: () => null };
    require('./docs-editor-fixture')(window);
  vm.runInNewContext(source, { window, document, setTimeout: fn => { const id = {}; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id) });
    const root = new Node('main'), host = window.EpochDocs.mount(root, api), [bar, title, editor, history] = root.children;
    await host.load(d.id);
    const type = text => { if (editor.contentEditable !== 'false') { editor.textContent = text; editor.oninput(); } };
    const click = label => { const b = bar.children.find(b => b.textContent === label && !b.hidden); a.ok(b, label + ' is offered'); return b.onclick(); };
    return { store, d, host, title, editor, history, type, click, window, events, timers, copied: () => copied, saved: () => saved, api, delayUpdate: p => update = p, delayRestore: p => restore = p };
  }
  const tests = {
    async historyVersion() {
      const f = await fixture(); let release;
      f.api.get = () => new Promise(r => release = r);
      const history = f.click('Version history'); await Promise.resolve(); await Promise.resolve();
      const newer = f.store.update(f.d.id, { markdown: 'Other host' });
      release({ ok: true, doc: newer }); await history;
      f.type('Local based on original');
      a.equal(await f.host.flush(), false, 'history must not advance the editor version');
      a.equal(f.store.get(f.d.id).markdown, 'Other host'); a.equal(f.editor.textContent, 'Local based on original');
    },
    async leave() {
      const f = await fixture(); f.type('Before the timer');
      let prevented = false; f.events.beforeunload?.({ preventDefault() { prevented = true; } }); a.ok(prevented, 'native teardown is vetoed while dirty');
      let release; f.delayUpdate(new Promise(r => release = r));
      const leaving = f.window.EpochDocs.leave(); a.equal((f.editor.contentEditable === 'false'), true, 'typing is held across the leave handshake');
      f.type('Too late'); release(); a.equal(await leaving, true); a.equal(f.store.get(f.d.id).markdown, 'Before the timer'); a.equal(f.store.get(f.d.id).revisions.at(-1).markdown, 'Original');
    },
    async failedLeave() {
      const f = await fixture(); f.store.update(f.d.id, { markdown: 'Other host' }); f.type('Local');
      a.equal(await f.window.EpochDocs.leave(), false, 'a failed save blocks teardown'); a.equal((f.editor.contentEditable === 'false'), false); a.equal(f.editor.textContent, 'Local');
    },
    async rejectedSave() {
      const f = await fixture(); f.type('Local after IPC failure');
      let reject; f.delayUpdate(new Promise((_r, no) => reject = no));
      const leaving = f.window.EpochDocs.leave(); reject(Error('IPC failed'));
      a.equal(await leaving, false); a.equal((f.editor.contentEditable === 'false'), false); a.equal(f.editor.textContent, 'Local after IPC failure');
      f.delayUpdate(null); a.equal(await f.host.flush(), true); a.equal(f.store.get(f.d.id).markdown, 'Local after IPC failure');
    },
    async restore() {
      const f = await fixture(); f.type('Saved'); await f.host.flush(); await f.click('Version history');
      let release; f.delayRestore(new Promise(r => release = r));
      const restoring = f.history.children[0].children[1].onclick(); await Promise.resolve(); await Promise.resolve();
      a.equal((f.editor.contentEditable === 'false'), true, 'restore holds body input'); a.equal(f.title.readOnly, true, 'restore holds title input');
      a.equal(await f.window.EpochDocs.leave(), false, 'leaving during restore keeps the editor alive'); a.equal((f.editor.contentEditable === 'false'), true, 'a cancelled leave cannot unlock an active restore');
      f.type('Intervening input'); release(); await restoring; a.equal((f.editor.contentEditable === 'false'), false); a.equal(f.store.get(f.d.id).markdown, 'Original');
    },
    async conflict() {
      const f = await fixture(); f.store.update(f.d.id, { markdown: 'Other host' }); f.type('Local'); f.title.value = 'Local title'; f.title.oninput();
      a.equal(await f.host.flush(), false); await f.click('Copy markdown'); a.equal(f.copied(), 'Local', 'copy works despite a stale save');
      await f.click('Save as…'); a.deepEqual(f.saved(), { title: 'Local title', markdown: 'Local' });
      a.equal(f.store.get(f.d.id).markdown, 'Other host', 'exports never overwrite the store');
      await f.click('Keep my edits'); a.equal(f.store.get(f.d.id).markdown, 'Local'); a.equal(f.store.get(f.d.id).revisions.at(-1).markdown, 'Other host');
      f.store.update(f.d.id, { markdown: 'Newest host' }); f.type('Discard me'); a.equal(await f.host.flush(), false);
      await f.click('Use saved version'); a.equal(f.editor.textContent, 'Newest host'); a.equal(await f.host.flush(), true);
    }
  };
  const errors = [];
  for (const [name, test] of Object.entries(tests)) try { await test(); } catch (e) { errors.push(Error(name + ': ' + e.message)); }
  const calls = [];
  const wc = result => ({ executeJavaScript: async code => { calls.push(code); return result; } });
  a.equal(await require('../docs').beforeLeave([wc(true), wc(false)]), false); a.equal(calls.filter(s => s.includes('resume')).length, 2);
  a.equal(await require('../docs').beforeLeave([{ executeJavaScript() { throw Error('IPC failed'); } }]), false);
  const { mock } = require('node:test'), { EventEmitter } = require('node:events');
  const silent = Object.assign(new EventEmitter(), { executeJavaScript: () => new Promise(() => {}) });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let result;
    const leaving = require('../docs').beforeLeave([silent]).then(ok => { result = ok; });
    mock.timers.tick(15001); await new Promise(resolve => setImmediate(resolve));
    a.equal(result, false, '2: neither a silent leave nor a silent resume can hang beforeLeave'); await leaving;
    mock.timers.tick(15001); await new Promise(resolve => setImmediate(resolve));
    a.equal(silent.listenerCount('destroyed'), 0, '2: failed save and resume remove lifecycle listeners');
  } finally { mock.timers.reset(); }
  if (errors.length) throw new AggregateError(errors, errors.map(e => e.message).join('\n'));
};
