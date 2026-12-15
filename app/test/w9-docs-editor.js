// The real shared editor against a tiny DOM and the real memory store, including in-flight save races.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.hidden = false; this.className = ''; this.value = ''; this.handlers = {}; this.attrs = {}; this.classList = { add: x => this.className += ' ' + x }; }
  append(...kids) { this.children.push(...kids); } replaceChildren(...kids) { this.children = kids; } setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(k, fn) { this.handlers[k] = fn; } remove() { this.removed = true; } focus() { this.focused = true; }
  showModal() { this.open = true; } close() { this.open = false; this.onclose?.(); }
}
module.exports = async () => {
  const timers = new Map(), listeners = new Set(), s = require('../docs').create({ incognito: true }); let seq = 0, pause, pending, writes = 0, locks = [];
  const d = s.add({ title: 'Original', markdown: '# Original' });
  const api = {
    list: async () => ({ ok: true, docs: s.list() }), get: async id => ({ ok: true, doc: s.get(id) }),
    lock: async (id, dirty) => { locks.push(dirty); s.lock(id, 'editor', dirty); return { ok: true }; },
    update: async p => { writes++; if (pause) await new Promise(r => pending = r); try { return { ok: true, doc: s.update(p.id, { title: p.title, markdown: p.markdown }, 'owner', p.expected) }; } catch (e) { return { ok: false, message: e.message }; } },
    restore: async (id, i, expected) => { try { return { ok: true, doc: s.restore(id, i, expected) }; } catch (e) { return { ok: false, message: e.message }; } }, remove: async id => { s.remove(id); return { ok: true }; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }, open() {}, link() {}, copy: async () => ({ ok: true }), save: async () => ({ ok: true })
  };
  const events = {};
  const document = { createElement: tag => new Node(tag), getElementById: () => null, title: '' }, window = { addEventListener(key, fn) { events[key] = fn; } };
  require('./docs-editor-fixture')(window);
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/docs'), 'utf8'), { window, document, URL, setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => timers.delete(id) });
  const root = new Node('main'); root.closest = selector => selector === '#docsPage' ? root : null;
  const host = window.EpochDocs.mount(root, api), [bar, title, editor, history, status] = root.children;
  await host.load(d.id); a.equal(title.value, d.title); a.equal(editor.hidden, false); a.equal(editor.textContent, d.markdown);
  a.equal(document.title, d.title, 'a document tab keeps its document title');
  const pane = window.EpochDocs.mount(new Node('aside'), api); document.title = 'Chat'; await pane.load(d.id);
  a.equal(document.title, 'Chat', 'the compact chat pane leaves its host title alone'); await pane.dispose();
  a.equal(editor.hidden, false);
  editor.textContent = '# Owner'; editor.oninput(); a.equal(s.editing(d.id), true); a.equal([...timers.values()][0].ms, 600);
  await [...timers.values()][0].fn(); a.equal(s.get(d.id).markdown, '# Owner'); a.equal(s.editing(d.id), false);
  document.activeElement = editor; root.handlers.focusin(); editor.textContent = '# Focused owner'; editor.oninput(); await host.flush();
  a.equal(s.editing(d.id), true, 'clean focused editors retain the owner lock'); a.throws(() => s.update(d.id, { append: 'AI' }, 'ai'), /owner is editing/);
  document.activeElement = null; root.handlers.focusout(); await Promise.resolve(); a.equal(s.editing(d.id), false, 'clean blur releases the owner lock');
  for (const fn of listeners) await fn({ id: d.id });
  root.handlers.keydown({ key: 'z', metaKey: true, preventDefault() {}, stopPropagation() {} });
  a.equal(editor.textContent, '# Owner', 'focus relocation ends typing groups without own save notifications resetting undo');
  root.handlers.keydown({ key: 'z', metaKey: true, shiftKey: true, preventDefault() {}, stopPropagation() {} });
  a.equal(editor.textContent, '# Focused owner'); await host.flush();
  title.value = 'Owner title'; title.oninput(); await title.onblur(); a.equal(s.get(d.id).title, 'Owner title');
  s.update(d.id, { markdown: '# AI live' }, 'ai'); for (const fn of listeners) await fn({ id: d.id }); a.equal(editor.textContent, '# AI live');
  await bar.children.find(b => b.textContent === 'Version history').onclick();
  const oldRestore = history.children[0].children[1]; s.update(d.id, { markdown: '# Later revision' }, 'ai'); for (const fn of listeners) await fn({ id: d.id }); await oldRestore.onclick();
  a.equal(s.get(d.id).markdown, '# Later revision', 'a history row never restores a different revision after indices shift'); a.match(status.textContent, /Doc changed/);
  // Input arriving during an earlier save must be saved in a second write, with the new version token.
  pause = true; editor.textContent = '# First'; editor.oninput(); const first = host.flush(); await Promise.resolve();
  editor.textContent = '# Second'; editor.oninput(); pause = false; pending(); await first; a.equal(s.get(d.id).markdown, '# Second'); a.equal(s.editing(d.id), false); a.ok(writes >= 4);
  // An out-of-date owner save fails without throwing away the local buffer or its lock.
  s.update(d.id, { markdown: '# External' }, 'ai'); editor.textContent = '# Unsaved'; editor.oninput(); a.equal(await host.flush(), false); a.equal(editor.textContent, '# Unsaved'); a.equal(s.editing(d.id), true); a.match(status.textContent, /Your edits are kept/);
  // Retry/flush cannot spin forever on an error. A caller observing an in-flight failed save gets false too.
  const failed = host.flush(), again = host.flush(); a.equal(await failed, false); a.equal(await again, false);
  a.equal(await host.dispose(), false); a.equal(root.removed, undefined);
  await host.load(d.id); await host.flush();
  let prevented = false; await root.handlers.keydown({ key: 's', metaKey: true, preventDefault() { prevented = true; }, stopPropagation() {} }); a.equal(prevented, true);
  // Clear the local conflict by reloading in this test; dispose releases the main-process lock.
  await host.dispose(); a.equal(root.removed, true); a.equal(s.editing(d.id), false);
  a.ok(locks.includes(true) && locks.includes(false));
  const missingRoot = new Node('main'), missing = window.EpochDocs.mount(missingRoot, { ...api, get: async () => ({ ok: false, message: 'Doc not found' }) }); await missing.load('missing'); a.equal(missingRoot.children[0].hidden, true); await missing.dispose();
};
