// Native page selection capture; all Notes surfaces flush before a version-checked append.
'use strict';
const docs = require('./docs');
let context;
const queues = new WeakMap();
const escape = text => text.replace(/[\\`*_{}\[\]<>~|!=#:]/g, '\\$&').replace(/^(\s*)([-+]|\d+[.)])/gm, (_all, space, marker) => space + (/^\d/.test(marker) ? marker.slice(0, -1) + '\\' + marker.at(-1) : '\\' + marker));
function quote(text, title, url) {
  if (typeof text !== 'string' || !text.trim() || !docs.markdownOK(text) || typeof title !== 'string' || title.length > 8192 || /[\x00-\x1f\x7f]/.test(title)) throw Error('Invalid clip');
  const u = new URL(url); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.href.length > 8192) throw Error('Invalid clip');
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => '> ' + escape(line)).join('\n') + '\n\n[' + escape(title || u.hostname) + '](<' + u.href.replace(/[<>]/g, c => encodeURIComponent(c)).replace(/[\\()]/g, '\\$&') + '>)';
}
function surfaces(P) {
  return context.windows().filter(W => W.profile === P).flatMap(W => [...W.tabs.internalContents('docs'), ...W.tabs.internalContents('chat'), ...[W.dock?.webContents, W.notesView?.webContents].filter(Boolean)]).filter(wc => !wc.isDestroyed());
}
async function capture(P, id, clip) {
  if (P.incognito) throw Error('Capture unavailable');
  // Serialize capture handshakes so one completion cannot unfreeze another append.
  const previous = queues.get(P) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    const contents = surfaces(P);
    try {
      if (!await docs.beforeLeave(contents)) throw Error('Note could not be saved');
      const s = docs.of(P);
      if (!id) return s.add({ title: 'Untitled', markdown: clip });
      if (s.editingOutside(id, contents)) throw Error('Note is being edited');
      const d = s.get(id);
      return s.update(id, { append: (d.markdown ? '\n\n' : '') + clip }, 'owner', d.updatedAt);
    } finally { await docs.resume(contents); }
  });
  queues.set(P, next); return next;
}
function menuItems(tabId, params, P, manager) {
  const wc = manager?.wcOf(tabId), url = wc?.getURL();
  if (P?.incognito || !wc || !/^https?:\/\//i.test(url || '') || !params.selectionText?.trim()) return [];
  let clip; try { clip = quote(params.selectionText, wc.getTitle(), url); } catch { return []; }
  const choose = id => async () => {
    try {
      const d = await capture(P, id, clip);
      context.forProfile(P).send('docs:clipped', { id: d.id });
    } catch { context.forProfile(P).send('docs:clipped', { error: true }); }
  };
  const board = () => docs.boardAdd(P, { kind: 'clip', url, title: String(wc.getTitle() || url).slice(0, 200), sub: String(params.selectionText).replace(/\s+/g, ' ').trim().slice(0, 400) }).catch(() => {}); // §181
  return [{ label: 'Add to note', submenu: [{ label: 'New note', click: choose() }, ...docs.of(P).list().filter(d => !('drawing' in d)).slice(0, 5).map(d => ({ label: d.title.replace(/&/g, '&&'), click: choose(d.id) }))] }, { label: 'Add to board', click: board }];
}
function register(c) { context = c; }
module.exports = { register, quote, capture, menuItems };
