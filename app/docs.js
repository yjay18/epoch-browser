// Profile-local Markdown documents; private profiles never obtain a filesystem path.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), store = require('./store');
const MAX_DOCS = 1000, MAX_MARKDOWN = 1024 * 1024, MAX_TITLE = 200, MAX_REVISIONS = 30;
const ID = /^[a-f0-9]{16}$/, FULL = 'Docs storage is full', EDITING = 'The owner is editing this doc';
const object = p => !!p && typeof p === 'object' && !Array.isArray(p);
const keys = (p, allowed) => object(p) && Object.keys(p).every(k => allowed.includes(k));
const idOK = id => typeof id === 'string' && ID.test(id);
function titleOK(s) { return typeof s === 'string' && !!s.trim() && s.length <= MAX_TITLE && !/[\x00-\x1f\x7f]/.test(s); }
function markdownOK(s) { return typeof s === 'string' && !s.includes('\0') && Buffer.byteLength(s) <= MAX_MARKDOWN; }
function check(p, fields) { if (!keys(p, fields)) throw Error('Invalid doc'); }
function content(p) { if (!titleOK(p.title) || !markdownOK(p.markdown) || !['owner', 'ai'].includes(p.by)) throw Error('Invalid doc'); }
function validate(d) {
  content(d);
  if (!idOK(d.id) || !Number.isSafeInteger(d.createdAt) || d.createdAt < 0 || !Number.isSafeInteger(d.updatedAt) || d.updatedAt < d.createdAt || d.chatId !== undefined && !idOK(d.chatId) || !Array.isArray(d.revisions) || d.revisions.length > MAX_REVISIONS) throw Error('Invalid doc');
  const revisions = d.revisions.map(r => { content(r); if (!Number.isSafeInteger(r.at) || r.at < 0) throw Error('Invalid revision'); return { title: r.title, markdown: r.markdown, at: r.at, by: r.by }; });
  return { id: d.id, title: d.title, markdown: d.markdown, by: d.by, createdAt: d.createdAt, updatedAt: d.updatedAt, ...(d.chatId ? { chatId: d.chatId } : {}), revisions };
}
const link = id => 'dot://docs/' + id;
const linkId = url => typeof url === 'string' && /^dot:\/\/docs\/[a-f0-9]{16}$/.test(url) ? url.slice(11) : null;
const clone = x => x && structuredClone(x);
function create(P) {
  const dir = !P?.incognito && P?.dir ? path.join(P.dir, 'docs') : null, docs = new Map(), locks = new Map(), listeners = new Set();
  if (dir && fs.existsSync(dir)) for (const file of fs.readdirSync(dir).filter(f => /^[a-f0-9]{16}\.json$/.test(f))) {
    try { const d = validate(store.readJson(path.join(dir, file), (MAX_MARKDOWN * 6 + 2000) * 31)); if (file === d.id + '.json') docs.set(d.id, d); } catch {}
  }
  const get = id => { if (!idOK(id)) throw Error('Invalid doc id'); const d = docs.get(id); if (!d) throw Error('Doc not found'); return d; };
  const changed = id => { for (const fn of listeners) fn(id); };
  const save = d => { if (dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); store.writePrivate(path.join(dir, d.id + '.json'), JSON.stringify(d)); } docs.set(d.id, d); changed(d.id); return clone(d); };
  const editing = id => !!locks.get(id)?.size;
  return {
    list(query = '') { if (typeof query !== 'string' || query.length > 200) throw Error('Invalid search'); return [...docs.values()].filter(d => d.title.toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, title, updatedAt, by }) => ({ id, title, updatedAt, by })); },
    get: id => clone(get(id)), has: id => idOK(id) && docs.has(id), editing,
    add(p, by = 'owner', chatId) {
      check(p, ['title', 'markdown']); content({ ...p, by }); if (chatId !== undefined && !idOK(chatId)) throw Error('Invalid conversation');
      if (docs.size >= MAX_DOCS) throw Error(FULL);
      const at = Date.now(); return save({ id: crypto.randomBytes(8).toString('hex'), title: p.title.trim(), markdown: p.markdown, createdAt: at, updatedAt: at, by, ...(chatId ? { chatId } : {}), revisions: [] });
    },
    update(id, p, by = 'owner', expected) {
      check(p, ['title', 'markdown', 'append']); const old = get(id);
      if (!Object.keys(p).length || p.markdown !== undefined && p.append !== undefined || p.title !== undefined && !titleOK(p.title) || p.markdown !== undefined && !markdownOK(p.markdown) || p.append !== undefined && !markdownOK(p.append) || !['owner', 'ai'].includes(by)) throw Error('Invalid doc update');
      if (by === 'ai' && editing(id)) throw Error(EDITING);
      if (expected !== undefined && (!Number.isSafeInteger(expected) || expected !== old.updatedAt)) throw Error('Doc changed. Your edits are kept');
      const title = p.title === undefined ? old.title : p.title.trim(), markdown = p.markdown ?? (p.append !== undefined ? old.markdown + p.append : old.markdown);
      if (!markdownOK(markdown)) throw Error('Doc is too large');
      if (title === old.title && markdown === old.markdown) return clone(old);
      return save({ ...old, title, markdown, updatedAt: Math.max(Date.now(), old.updatedAt + 1), revisions: [...old.revisions, { title: old.title, markdown: old.markdown, at: old.updatedAt, by }].slice(-MAX_REVISIONS) });
    },
    restore(id, index, expected) { const d = get(id); if (!Number.isInteger(index) || !d.revisions[index]) throw Error('Invalid revision'); const { title, markdown } = d.revisions[index]; return this.update(id, { title, markdown }, 'owner', expected); },
    remove(id) { get(id); if (editing(id)) throw Error(EDITING); if (dir) fs.rmSync(path.join(dir, id + '.json')); docs.delete(id); locks.delete(id); changed(id); },
    lock(id, source, dirty) { get(id); if (typeof dirty !== 'boolean') throw Error('Invalid edit lock'); if (!locks.has(id)) locks.set(id, new Set()); dirty ? locks.get(id).add(source) : locks.get(id).delete(source); },
    release(source) { for (const set of locks.values()) set.delete(source); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() { docs.clear(); locks.clear(); listeners.clear(); }
  };
}
const instances = new Map();
const of = P => { if (!instances.has(P)) instances.set(P, create(P)); return instances.get(P); };
of.drop = id => { for (const [P, s] of instances) if (P.id === id) { s.dispose(); instances.delete(P); } };
function open(W, id) {
  const s = of(W.profile); if (id !== undefined && !s.has(id)) throw Error('Doc not found');
  const url = id ? link(id) : 'dot://docs', t = W.tabs.list().tabs.find(t => t.url === url);
  return { ok: true, tabId: t ? (W.tabs.activate(t.id), t.id) : W.tabs.create({ url: require('./tabs').normalizeInput(url).url }) };
}
function newDoc(W) {
  try { return open(W, of(W.profile).add({ title: 'Untitled', markdown: '' }).id); } catch (e) { return { ok: false, error: 'bad-input', message: e.message === FULL ? FULL : 'Doc could not be saved' }; }
}
function register(c) {
  const subscribed = new WeakSet(), sources = new WeakSet();
  const own = fn => async (p, m) => {
    const s = of(m.profile);
    if (!subscribed.has(s)) { subscribed.add(s); s.onChange(id => { require('./chat-viewer').docChanged(m.profile, id); for (const W of c.windows()) if (W.profile === m.profile) for (const kind of ['docs', 'chat']) for (const wc of W.tabs.internalContents(kind)) if (!wc.isDestroyed()) wc.send('docs:changed', { id }); }); }
    if (!sources.has(m.sender)) { sources.add(m.sender); const clear = () => s.release(m.sender); m.sender.once('destroyed', clear); m.sender.on('did-start-loading', clear); }
    try { return await fn(p, m, s); } catch (e) { return { ok: false, error: e.message === 'Doc changed. Your edits are kept' ? 'conflict' : 'bad-input', message: ['Invalid doc', 'Invalid doc id', 'Invalid search', 'Invalid doc update', 'Invalid revision', 'Invalid edit lock', 'Doc not found', 'Doc is too large', 'Doc changed. Your edits are kept', FULL, EDITING].includes(e.message) ? e.message : 'Doc could not be saved' }; }
  };
  const H = (name, fields, fn, from = ['docs', 'chat']) => c.handle('docs:' + name, own((p, m, s) => { check(p, fields); return fn(p, m, s); }), from);
  H('list', ['query'], (p, m, s) => ({ ok: true, docs: s.list(p.query) }));
  H('get', ['id'], ({ id }, m, s) => ({ ok: true, doc: s.get(id), canSave: !m.profile.incognito }));
  H('create', ['title', 'markdown'], (p, m, s) => ({ ok: true, doc: s.add(p) }));
  H('update', ['id', 'title', 'markdown', 'expected'], ({ id, expected, ...p }, m, s) => { if (!Number.isSafeInteger(expected)) throw Error('Invalid doc update'); return { ok: true, doc: s.update(id, p, 'owner', expected) }; });
  H('lock', ['id', 'dirty'], ({ id, dirty }, { sender }, s) => { s.lock(id, sender, dirty); return { ok: true }; });
  H('restore', ['id', 'index', 'expected'], ({ id, index, expected }, m, s) => { if (!Number.isSafeInteger(expected)) throw Error('Invalid revision'); return { ok: true, doc: s.restore(id, index, expected) }; });
  H('delete', ['id'], ({ id }, m, s) => { s.remove(id); return { ok: true }; });
  H('copy', ['id', 'markdown'], ({ id, markdown }, m, s) => { const d = s.get(id); if (markdown !== undefined && !markdownOK(markdown)) throw Error('Invalid doc'); require('electron').clipboard.writeText(markdown ?? d.markdown); return { ok: true }; });
  H('save', ['id', 'title', 'markdown'], async ({ id, title, markdown }, { W, profile }, s) => {
    const d = s.get(id); if (title !== undefined || markdown !== undefined) { if (!titleOK(title) || !markdownOK(markdown)) throw Error('Invalid doc'); } if (profile.incognito) return { ok: false, error: 'incognito', message: 'Save as is unavailable in private windows' };
    const { dialog } = require('electron');
    const result = await dialog.showSaveDialog(W.win, { defaultPath: (title ?? d.title).replace(/[/\\:\x00-\x1f]/g, '_') + '.md', filters: [{ name: 'Markdown', extensions: ['md'] }] });
    if (!result.canceled && result.filePath) { fs.writeFileSync(result.filePath, markdown ?? s.get(id).markdown, { mode: 0o600 }); }
    return { ok: true };
  });
  H('open', ['id'], ({ id }, { W }) => open(W, id), ['shell', 'docs', 'chat']);
  H('new', [], (p, { W }) => newDoc(W), 'shell');
  H('link', ['url'], ({ url }, { W }, s) => { const id = linkId(url); if (id && s.has(id)) return open(W, id); if (typeof url !== 'string' || url.length > 8192 || !/^https?:\/\//i.test(url)) throw Error('Invalid doc'); const u = new URL(url); if (!u.hostname || u.username || u.password) throw Error('Invalid doc'); return { ok: true, tabId: W.tabs.create({ url: u.href }) }; });
}
// Only trusted Docs/chat contents reach this handshake; an error keeps their renderer alive.
const leaving = new WeakMap();
function resume(contents) {
  for (const wc of contents) require('./contents-wait').wait(wc, () => wc.executeJavaScript('window.DotDocs?.resume(); true')).catch(() => {});
}
async function beforeLeave(contents, { signal } = {}) {
  const operation = {};
  for (const wc of contents) leaving.set(wc, operation);
  const results = await Promise.all(contents.map(async wc => { try { return await require('./contents-wait').wait(wc, () => wc.executeJavaScript('window.DotDocs?.leave() ?? true'), { signal }); } catch { return false; } }));
  const ok = results.every(r => r === true);
  const current = contents.filter(wc => leaving.get(wc) === operation);
  for (const wc of current) leaving.delete(wc);
  if (!ok) resume(current);
  return ok;
}
module.exports = { beforeLeave, create, of, register, open, newDoc, link, linkId, idOK, titleOK, markdownOK, validate, MAX_DOCS, MAX_MARKDOWN, MAX_TITLE, MAX_REVISIONS, FULL, EDITING };
