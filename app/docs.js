// Profile-local Markdown documents; private profiles never obtain a filesystem path.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), store = require('./store'), folders = require('./docs-folders');
const syntax = require('./pages/notes-syntax'), templateStore = require('./docs-templates'), drawingStore = require('./drawings');
// 159: a listed drawing is a note of kind 'drawing' whose whole body is its one drawing reference.
const DRAWING = /^!\[\]\((?:epoch|dot)-draw:([a-f0-9]{16})\)$/;
const TRASH_AGE = 30 * 24 * 60 * 60 * 1000, hardDeleteHooks = new Set();
const MAX_DOCS = 1000, MAX_MARKDOWN = 1024 * 1024, MAX_TITLE = 200, MAX_REVISIONS = 30;
const ID = /^[a-f0-9]{16}$/, FULL = 'Docs storage is full', EDITING = 'The owner is editing this doc';
const object = p => !!p && typeof p === 'object' && !Array.isArray(p);
const keys = (p, allowed) => object(p) && Object.keys(p).every(k => allowed.includes(k));
const idOK = id => typeof id === 'string' && ID.test(id);
// One author's saves within REVISION_GAP keep the first and the latest earlier state, so MAX_REVISIONS spans hours, not minutes.
const REVISION_GAP = 10 * 60 * 1000;
function burst(r, by) { const a = r.at(-2), b = r.at(-1); return a && a.by === by && b.by === by && b.at - a.at < REVISION_GAP ? r.slice(0, -1) : r; }
function titleOK(s) { return typeof s === 'string' && !!s.trim() && s.length <= MAX_TITLE && !/[\x00-\x1f\x7f]/.test(s); }
function markdownOK(s) { return typeof s === 'string' && !s.includes('\0') && Buffer.byteLength(s) <= MAX_MARKDOWN; }
function check(p, fields) { if (!keys(p, fields)) throw Error('Invalid doc'); }
function content(p) { if (!titleOK(p.title) || !markdownOK(p.markdown) || !['owner', 'ai'].includes(p.by)) throw Error('Invalid doc'); }
function validate(d) {
  content(d);
  if (d.pinned !== undefined && typeof d.pinned !== 'boolean' || d.deletedAt !== undefined && (!Number.isSafeInteger(d.deletedAt) || d.deletedAt < 0)) throw Error('Invalid doc');
  if (d.placementVersion !== undefined && (!Number.isSafeInteger(d.placementVersion) || d.placementVersion < 0)) throw Error('Invalid doc');
  if (d.kind !== undefined && (d.kind !== 'drawing' || !DRAWING.test(d.markdown))) throw Error('Invalid doc');
  if (d.folderSuggestion !== undefined && (!folders.pathParts(d.folderSuggestion).length || d.folderId != null)) throw Error('Invalid folder suggestion');
  if (!idOK(d.id) || !Number.isSafeInteger(d.createdAt) || d.createdAt < 0 || !Number.isSafeInteger(d.updatedAt) || d.updatedAt < d.createdAt || d.chatId !== undefined && !idOK(d.chatId) || d.folderId != null && !idOK(d.folderId) || d.order !== undefined && (!Number.isSafeInteger(d.order) || d.order < 0) || !Array.isArray(d.revisions) || d.revisions.length > MAX_REVISIONS) throw Error('Invalid doc');
  const revisions = d.revisions.map(r => { content(r); if (!Number.isSafeInteger(r.at) || r.at < 0) throw Error('Invalid revision'); return { title: r.title, markdown: r.markdown, at: r.at, by: r.by }; });
  return { pinned: d.pinned ?? false, ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}), ...(d.kind ? { kind: d.kind } : {}), id: d.id, title: d.title, markdown: d.markdown, by: d.by, createdAt: d.createdAt, updatedAt: d.updatedAt, ...(d.chatId ? { chatId: d.chatId } : {}), folderId: d.folderId ?? null, placementVersion: d.placementVersion ?? 0, ...(d.folderSuggestion ? { folderSuggestion: folders.pathParts(d.folderSuggestion).join('/') } : {}), order: d.order ?? 0, revisions };
}
const link = id => 'epoch://docs/' + id;
const linkId = url => typeof url === 'string' && /^(?:epoch|dot):\/\/docs\/[a-f0-9]{16}$/.test(url) ? url.slice(-16) : null;
const clone = x => x && structuredClone(x);
function create(P) {
  const dir = !P?.incognito && P?.dir ? path.join(P.dir, 'docs') : null, docs = new Map(), locks = new Map(), listeners = new Set(), undos = new Map();
  const templates = templateStore.create(dir, { titleOK, markdownOK, idOK, onRemove: markdown => cleanupAssets([markdown]) }), index = new Map();
  const drawings = drawingStore.create(dir);
  const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir) : [], lost = templates.bad ? ['the templates'] : [];
  let tree = [], prefs = folders.defaults(), completeAssetInventory = drawings.complete() && !files.some(f => /^(?:[a-f0-9]{16}|templates)\.json\.bad/.test(f)), unreadable = 0;
  const folderFile = dir && path.join(dir, 'folders.json'), saved = folderFile && store.readJson(folderFile, 256 * 1024);
  // §457: a folder list it cannot use is moved aside and Notes opens with every note at the top; the notes keep their folder ids
  if (saved) try { [tree, prefs] = [folders.validate(saved.folders), folders.preferences(saved.preferences)]; } catch { store.setAside(folderFile); lost.push('the folder list'); }
  const writeTree = (next = tree, options = prefs) => { next = folders.validate(next); options = folders.preferences(options); options.collapsed = options.collapsed.filter(id => next.some(f => f.id === id)); if (folderFile) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); store.savePrivate(folderFile, JSON.stringify({ folders: next, preferences: options })); } tree = next; prefs = options; };
  const target = id => { if (id !== null && (!idOK(id) || !tree.some(f => f.id === id))) throw Error('Folder not found'); return id; };
  const assetMarkdown = d => [d.markdown, ...d.revisions.map(r => r.markdown)].join('\n');
  const survivingMarkdown = () => {
    const remaining = [...docs.values()].map(assetMarkdown).concat(templates.list().map(t => t.markdown), drawings.assetText()), folder = dir && path.join(dir, 'board-drafts');
    if (folder && fs.existsSync(folder)) for (const file of fs.readdirSync(folder).filter(f => f.endsWith('.json') && drawingStore.idOK(f.slice(0, -5)))) {
      const d = store.readJson(path.join(folder, file), DRAFT_BYTES), core = require('./pages/draw-core');
      if (d?.before) remaining.push(...core.assets(d.before));
      if (d?.after) remaining.push(...core.assets(d.after));
    }
    return remaining;
  };
  const cleanupAssets = (retired = []) => {
    // An unreadable note may still own images; defer sweeping until a complete reload.
    if (!completeAssetInventory) return;
    // 159: a drawing lives while a note, revision or template names it; the images of one that goes are retired with it.
    try { retired = retired.concat(drawings.sweep(new Set(survivingMarkdown().flatMap(drawingStore.refs)), new Set(retired.flatMap(drawingStore.refs)))); } catch {}
    if (P?.incognito || !P?.dir) return;
    try { require('./docs-assets').cleanup(P, survivingMarkdown(), retired); } catch {}
  };
  const remember = fn => { const token = crypto.randomBytes(8).toString('hex'); undos.set(token, fn); if (undos.size > 30) undos.delete(undos.keys().next().value); return token; };
  for (const file of files.filter(f => /^[a-f0-9]{16}\.json$/.test(f))) {
    try { const d = validate(store.readJson(path.join(dir, file), (MAX_MARKDOWN * 6 + 2000) * 31)); if (file !== d.id + '.json') throw Error('Invalid doc'); docs.set(d.id, d); } catch { completeAssetInventory = false; unreadable++; } // 155: counted, so the owner is told
  }
  const rawGet = id => { if (!idOK(id)) throw Error('Invalid doc id'); const d = docs.get(id); if (!d) throw Error('Doc not found'); return d; };
  const get = id => { const d = rawGet(id); if (d.deletedAt !== undefined) throw Error('Doc not found'); return d; };
  const active = () => [...docs.values()].filter(d => d.deletedAt === undefined);
  const derive = d => { if (d.deletedAt !== undefined) { index.delete(d.id); return; } const tokens = syntax.scan(d.markdown); index.set(d.id, { tags: [...new Set(tokens.filter(t => t.type === 'tag').map(t => t.value))], links: new Set(tokens.filter(t => t.type === 'link').map(t => t.value.toLowerCase())) }); };
  for (const d of docs.values()) derive(d);
  const changed = (id, event = {}) => { for (const fn of listeners) fn(id, event); };
  const save = (d, event, notify = true) => { if (dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); store.writePrivate(path.join(dir, d.id + '.json'), JSON.stringify(d)); } const old = docs.get(d.id); docs.set(d.id, d); if (!old || old.markdown !== d.markdown || old.deletedAt !== d.deletedAt) derive(d); if (notify) changed(d.id, event); return clone(d); };
  // Publish a batch only after every write succeeds; failed Undo keeps its token.
  const saveBatch = (records, nextTree) => {
    const previousTree = tree, previousPrefs = prefs, done = []; let treeWritten = false;
    try {
      if (nextTree) { writeTree(nextTree); treeWritten = true; }
      for (const d of records) { const old = rawGet(d.id); save(d, undefined, false); done.push(old); }
    } catch (e) {
      try { for (const d of done.reverse()) save(d, undefined, false); }
      finally { if (treeWritten) writeTree(previousTree, previousPrefs); }
      throw e;
    }
    if (records.length || treeWritten) changed(null);
  };
  const editing = id => !!locks.get(id)?.size;
  const hardDelete = id => { const d = rawGet(id); if (d.deletedAt === undefined) throw Error('Note is not in Trash'); for (const fn of hardDeleteHooks) fn(P, clone(d)); if (dir) fs.rmSync(path.join(dir, id + '.json'), { force: true }); docs.delete(id); index.delete(id); locks.delete(id); cleanupAssets([assetMarkdown(d)]); changed(id); };
  const purgeTrash = (now = Date.now()) => { for (const d of docs.values()) if (d.deletedAt !== undefined && now - d.deletedAt >= TRASH_AGE) { try { hardDelete(d.id); } catch {} } cleanupAssets(); };
  purgeTrash(); const purgeTimer = setInterval(purgeTrash, 60 * 60 * 1000); purgeTimer.unref?.();
  return {
    list(query = '', withTags = true) { if (typeof query !== 'string' || query.length > 200) throw Error('Invalid search'); const q = query.trim().toLowerCase(); return active().filter(d => withTags && q.startsWith('#') ? index.get(d.id).tags.includes(q.slice(1)) : d.title.toLowerCase().includes(q)).sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, title, updatedAt, by, folderId, order, folderSuggestion, pinned, kind, markdown }) => ({ id, title, updatedAt, by, folderId: tree.some(f => f.id === folderId) ? folderId : null, order: order ?? 0, ...(pinned ? { pinned: true } : {}), ...(kind ? { drawing: DRAWING.exec(markdown)[1] } : {}), ...(withTags && index.get(id).tags.length ? { tags: [...index.get(id).tags] } : {}), ...(folderSuggestion ? { folderSuggestion } : {}) })); },
    get: id => clone(get(id)), has: id => idOK(id) && docs.has(id) && docs.get(id).deletedAt === undefined, editing,
    tags() { const counts = new Map(); for (const row of index.values()) for (const tag of row.tags) counts.set(tag, (counts.get(tag) || 0) + 1); return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([tag, count]) => ({ tag, count })); },
    linkedFrom(id) { const d = get(id), notes = active(); return syntax.resolveTitle(notes, d.title)?.id === id ? notes.filter(row => index.get(row.id).links.has(d.title.toLowerCase())).map(({ id, title }) => ({ id, title })) : []; },
    pin(id, pinned) { if (typeof pinned !== 'boolean') throw Error('Invalid pin'); return save({ ...get(id), pinned }); },
    trash() { return [...docs.values()].filter(d => d.deletedAt !== undefined).map(({ id, title, deletedAt }) => ({ id, title, deletedAt })).sort((a, b) => b.deletedAt - a.deletedAt); },
    trashRestore(id) { if (active().length >= MAX_DOCS) throw Error(FULL); const old = rawGet(id); if (old.deletedAt === undefined) throw Error('Note is not in Trash'); const { deletedAt, ...d } = old; return save({ ...d, folderId: tree.some(f => f.id === d.folderId) ? d.folderId : null }); },
    hardDelete, purgeTrash, templates, unreadable: () => unreadable, drawings,
    /** What could not be opened at the start, in the owner's words, or ''. */
    unopened() {
      const count = (n, word) => (n ? [n + ' ' + word + (n === 1 ? '' : 's')] : []);
      return new Intl.ListFormat('en-GB').format([...count(unreadable, 'note'), ...count(drawings.unreadable(), 'drawing'), ...lost]);
    },
    /** The listed note of a drawing (not in Trash), or null: its title is the drawing's name. */
    drawingDoc: id => clone(active().find(d => d.kind && DRAWING.exec(d.markdown)[1] === id)) || null,
    /** A new drawing listed in Notes: the scene and the note that names it. */
    addDrawing(p) {
      const d = drawings.add();
      try { return { doc: this.add({ ...p, markdown: drawingStore.reference(d.id).replace(/^/, '![](') + ')' }, 'owner', undefined, 'drawing'), drawing: d.id }; }
      catch (e) { drawings.remove(d.id); throw e; }
    },

    editingOutside: (id, sources) => [...locks.get(id) || []].some(source => !sources.includes(source)),
    add(p, by = 'owner', chatId, kind) {
      check(p, ['title', 'markdown', 'folderId', 'folderSuggestion']); target(p.folderId ?? null); content({ ...p, by }); if (chatId !== undefined && !idOK(chatId)) throw Error('Invalid conversation');
      if (p.folderSuggestion !== undefined && (!p.folderSuggestion || p.folderId != null || folders.lookup(tree, p.folderSuggestion).path !== p.folderSuggestion)) throw Error('Invalid folder suggestion');
      if (active().length >= MAX_DOCS) throw Error(FULL);
      const at = Date.now(); return save({ id: crypto.randomBytes(8).toString('hex'), title: p.title.trim(), markdown: p.markdown, createdAt: at, updatedAt: at, by, ...(chatId ? { chatId } : {}), ...(kind ? { kind } : {}), folderId: p.folderId ?? null, placementVersion: 0, pinned: false, ...(p.folderSuggestion ? { folderSuggestion: p.folderSuggestion } : {}), order: docs.size, revisions: [] }, by === 'ai' && p.folderId ? { filed: p.folderId, folder: folders.folderPath(tree, p.folderId), previous: null, placementVersion: 0 } : undefined);
    },
    update(id, p, by = 'owner', expected, linkedGrants = new Set()) {
      check(p, ['title', 'markdown', 'append']); const old = get(id);
      if (!Object.keys(p).length || p.markdown !== undefined && p.append !== undefined || p.title !== undefined && !titleOK(p.title) || p.markdown !== undefined && !markdownOK(p.markdown) || p.append !== undefined && !markdownOK(p.append) || !['owner', 'ai'].includes(by)) throw Error('Invalid doc update');
      if (by === 'ai' && editing(id)) throw Error(EDITING);
      if (old.kind && (p.markdown !== undefined || p.append !== undefined)) throw Error('Invalid doc update'); // a drawing's note is renamed, never rewritten
      if (expected !== undefined && (!Number.isSafeInteger(expected) || expected !== old.updatedAt)) throw Error('Doc changed. Your edits are kept');
      const title = p.title === undefined ? old.title : p.title.trim(), markdown = p.markdown ?? (p.append !== undefined ? old.markdown + p.append : old.markdown);
      if (!markdownOK(markdown)) throw Error('Doc is too large');
      if (title === old.title && markdown === old.markdown) return clone(old);
      const revise = (d, patch) => ({ ...d, ...patch, updatedAt: Math.max(Date.now(), d.updatedAt + 1), revisions: [...burst(d.revisions, by), { title: d.title, markdown: d.markdown, at: d.updatedAt, by }].slice(-MAX_REVISIONS) });
      const renamed = title !== old.title;
      const notes = active(), referring = renamed && syntax.resolveTitle(notes, old.title)?.id === id ? notes.filter(d => d.id !== id && index.get(d.id).links.has(old.title.toLowerCase())) : [];
      // A tool rename cannot expand a turn's edit authority to other documents.
      if (by === 'ai' && referring.some(d => !linkedGrants.has(d.id))) throw Error('Linked note edit requires consent');
      if (referring.some(d => editing(d.id))) throw Error(EDITING);
      const next = revise(old, { title, markdown });
      const records = referring.map(d => revise(d, { markdown: syntax.rename(d.markdown, old.title, title) }));
      if ([next, ...records].some(d => !markdownOK(d.markdown))) throw Error('Doc is too large');
      if (records.length) { saveBatch([next, ...records]); return clone(next); }
      return save(next);
    },
    restore(id, index, expected) { const d = get(id); if (!Number.isInteger(index) || !d.revisions[index]) throw Error('Invalid revision'); const { title, markdown } = d.revisions[index]; return this.update(id, { title, markdown }, 'owner', expected); },
    remove(id) { const old = get(id); if (editing(id)) throw Error(EDITING); const tombstone = { ...old, deletedAt: Date.now() }; save(tombstone); return remember(() => { if (rawGet(id) !== tombstone) throw Error('Doc changed'); this.trashRestore(id); }); },
    workspace() { return { folders: clone(tree), preferences: clone(prefs) }; },
    preferences(p) { writeTree(tree, folders.preferences(p, prefs)); changed(null); return this.workspace(); },
    folderAdd(p) {
      check(p, ['name', 'parentId']); if (!folders.nameOK(p.name)) throw Error('Invalid folder'); target(p.parentId ?? null);
      const f = { id: crypto.randomBytes(8).toString('hex'), name: p.name.trim(), parentId: p.parentId ?? null, createdAt: Date.now(), order: tree.length, placementVersion: 0 };
      writeTree([...tree, f]); changed(null); return clone(f);
    },
    folderUpdate(id, p, expectedPlacement) {
      check(p, ['name', 'parentId', 'order']); target(id); if (!id || !Object.keys(p).length) throw Error('Invalid folder');
      const old = tree.find(f => f.id === id);
      if (expectedPlacement !== undefined && (!Number.isSafeInteger(expectedPlacement) || old.placementVersion !== expectedPlacement)) throw Error('Folder changed');
      if (p.parentId !== undefined) target(p.parentId);
      const next = tree.map(f => f.id === id ? { ...f, ...p, placementVersion: f.placementVersion + (p.parentId !== undefined ? 1 : 0) } : f); writeTree(next); changed(null); return clone(tree.find(f => f.id === id));
    },
    folderDelete(id) {
      target(id); const old = clone(tree.find(f => f.id === id)); if (!old) throw Error('Folder not found');
      const moved = active().filter(d => d.folderId === id).map(clone), children = tree.filter(f => f.parentId === id).map(clone);
      const next = tree.filter(f => f.id !== id).map(f => f.parentId === id ? { ...f, parentId: old.parentId, placementVersion: f.placementVersion + 1 } : f);
      // A same-named child can coexist after deletion without renaming or dropping either folder.
      for (const f of children) { const row = next.find(n => n.id === f.id); let name = row.name, i = 2; while (next.some(n => n.id !== row.id && n.parentId === row.parentId && n.name.toLowerCase() === name.toLowerCase())) name = row.name.slice(0, 94) + ' (' + i++ + ')'; row.name = name; }
      folders.validate(next);
      saveBatch(moved.map(d => ({ ...d, folderId: old.parentId, placementVersion: d.placementVersion + 1 })), next);
      const token = remember(() => {
        if (tree.some(f => f.id === id) || children.some(f => { const n = tree.find(n => n.id === f.id), expected = next.find(n => n.id === f.id); return !n || JSON.stringify(n) !== JSON.stringify(expected); }) || moved.some(d => !this.has(d.id) || get(d.id).folderId !== old.parentId || get(d.id).placementVersion !== d.placementVersion + 1)) throw Error('Folder changed');
        const restored = tree.filter(f => !children.some(c => c.id === f.id)).concat({ ...old, placementVersion: old.placementVersion + 1 }, children.map(f => ({ ...f, placementVersion: f.placementVersion + 2 }))); folders.validate(restored);
        saveBatch(moved.map(d => ({ ...get(d.id), folderId: id, placementVersion: get(d.id).placementVersion + 1 })), restored);
      });
      return token;
    },
    aiPlacement(folder = '', suggest = '') {
      if (!prefs.autoSort) return { folderId: null };
      const existing = folders.lookup(tree, folder);
      if (existing.id) return { folderId: existing.id };
      const suggestion = folders.lookup(tree, suggest || folder).path;
      return { folderId: null, ...(suggestion ? { folderSuggestion: suggestion } : {}) };
    },
    dismissSuggestion(id, expected) {
      const d = get(id); if (!d.folderSuggestion || d.folderSuggestion !== expected) throw Error('Doc changed');
      const { folderSuggestion, ...next } = d; return save(next);
    },
    approveSuggestion(id, expected) {
      if (!prefs.autoSort) throw Error('Auto-sort is off');
      const d = get(id); if (!d.folderSuggestion || d.folderSuggestion !== expected || d.folderId !== null) throw Error('Doc changed');
      const previous = tree, next = folders.ensure(tree, d.folderSuggestion), { folderSuggestion, ...record } = d;
      writeTree(next.folders);
      try { return save({ ...record, folderId: next.id, placementVersion: record.placementVersion + 1 }); } catch (e) { writeTree(previous); throw e; }
    },
    order(id, order) {
      const d = get(id); if (!Number.isSafeInteger(order) || order < 0) throw Error('Invalid doc order');
      return save({ ...d, order });
    },
    reorder(kind, parentId, ids) {
      if (!['doc', 'folder'].includes(kind) || !Array.isArray(ids) || !ids.length || ids.length > (kind === 'doc' ? MAX_DOCS : folders.MAX_FOLDERS) || ids.some(id => !idOK(id)) || new Set(ids).size !== ids.length) throw Error('Invalid doc order');
      target(parentId);
      const rows = kind === 'doc' ? active() : tree, field = kind === 'doc' ? 'folderId' : 'parentId', positions = new Map(ids.map((id, i) => [id, i]));
      if (ids.some(id => !rows.some(r => r.id === id)) || rows.some(r => r[field] === parentId && !positions.has(r.id))) throw Error('Doc changed');
      const updates = rows.filter(r => positions.has(r.id) && (r.order !== positions.get(r.id) || r[field] !== parentId)).map(r => {
        const moved = r[field] !== parentId, next = { ...r, [field]: parentId, order: positions.get(r.id), placementVersion: r.placementVersion + (moved ? 1 : 0) };
        if (kind === 'doc' && moved) delete next.folderSuggestion;
        return next;
      });
      if (kind === 'doc') saveBatch(updates);
      else if (updates.length) { const byId = new Map(updates.map(f => [f.id, f])); saveBatch([], tree.map(f => byId.get(f.id) || f)); }
    },
    move(id, folderId, by = 'owner', order, suggestion, expectedPlacement) {
      const { folderSuggestion, ...d } = get(id); target(folderId); if (by === 'ai' && editing(id)) throw Error(EDITING);
      if (expectedPlacement !== undefined && (!Number.isSafeInteger(expectedPlacement) || d.placementVersion !== expectedPlacement)) throw Error('Doc changed');
      if (order !== undefined && (!Number.isSafeInteger(order) || order < 0)) throw Error('Invalid doc order');
      if (suggestion !== undefined && (by !== 'ai' || folderId !== null || !suggestion || folders.lookup(tree, suggestion).path !== suggestion)) throw Error('Invalid folder suggestion');
      return save({ ...d, folderId, placementVersion: d.placementVersion + 1, order: order ?? d.order ?? 0, ...(suggestion ? { folderSuggestion: suggestion } : {}) });
    },
    undo(token) { if (!idOK(token) || !undos.has(token)) throw Error('Undo unavailable'); undos.get(token)(); undos.delete(token); },
    lock(id, source, dirty) { get(id); if (typeof dirty !== 'boolean') throw Error('Invalid edit lock'); if (!locks.has(id)) locks.set(id, new Set()); dirty ? locks.get(id).add(source) : locks.get(id).delete(source); },
    release(source) { for (const set of locks.values()) set.delete(source); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() { clearInterval(purgeTimer); templates.dispose(); drawings.dispose(); index.clear(); docs.clear(); locks.clear(); listeners.clear(); undos.clear(); tree = []; prefs = folders.defaults(); }
  };
}
const instances = new Map();
const of = P => { if (!instances.has(P)) instances.set(P, create(P)); return instances.get(P); };
of.drop = id => { for (const [P, s] of instances) if (P.id === id) { s.dispose(); instances.delete(P); } for (const k of drafts.keys()) if (k.startsWith(id + ':')) drafts.delete(k); };
function open(W, id) {
  const s = of(W.profile); if (id !== undefined && !s.has(id)) throw Error('Doc not found');
  const url = id ? link(id) : 'epoch://docs', t = W.tabs.list().tabs.find(t => t.url === url);
  return { ok: true, tabId: t ? (W.tabs.activate(t.id), t.id) : W.tabs.create({ url: require('./tabs').normalizeInput(url).url }) };
}
function workspace(W) { const t = W.tabs.list().tabs.find(t => t.url === 'epoch://docs') || W.tabs.list().tabs.find(t => t.url?.startsWith('epoch://docs/')); if (t) { W.tabs.activate(t.id); return { ok: true, tabId: t.id }; } return open(W); }
function newDoc(W) {
  try { return open(W, of(W.profile).add({ title: 'Untitled', markdown: '' }).id); } catch (e) { return { ok: false, error: 'bad-input', message: e.message === FULL ? FULL : 'Doc could not be saved' }; }
}
function openDrawing(W, id) {
  const url = 'epoch://draw/' + id, t = W.tabs.list().tabs.find(t => t.url === url);
  return { ok: true, id, tabId: t ? (W.tabs.activate(t.id), t.id) : W.tabs.create({ url: require('./tabs').normalizeInput(url).url }) };
}
// 161: /draw and the Notes menu open the profile's one canvas; a drawing listed as a note of its own (§159) still opens from its row.
function newDrawing(W) {
  try { return openDrawing(W, of(W.profile).drawings.main().id); } catch { return { ok: false, error: 'bad-input', message: 'Drawing could not be saved' }; }
}
// §178: a capture opens on the profile's canvas as a locked picture beside what is there, and the canvas moves to it.
async function annotate(W, bytes) {
  const P = W.profile;
  if (P.incognito) throw Error('Drawings are unavailable in a private window');
  const { nativeImage } = require('electron'), size = nativeImage.createFromBuffer(bytes).getSize();
  if (!size.width || !size.height) throw Error('Invalid image');
  const ref = await require('./docs-assets').add(P, bytes), s = of(P), main = s.drawings.main().id;
  await flushBoards(P, main);
  const d = s.drawings.get(main), place = placement(d.scene, size);
  const ids = new Set(d.scene.elements.map(e => e.id)); let id; do id = require('node:crypto').randomBytes(4).toString('hex'); while (ids.has(id));
  const picture = { id, type: 'image', ...place.box, stroke: 'ink', width: 2, rough: 0, seed: 1, ref, lock: true, ...(place.k !== 1 ? { k: place.k } : {}) };
  s.drawings.save(main, { ...d.scene, elements: [...d.scene.elements, picture], camera: place.camera }, d.updatedAt);
  for (const X of context?.windows?.() || []) if (X.profile === P) for (const wc of X.tabs.internalContents('draw')) if (!wc.isDestroyed()) wc.send('draw:changed', { id: main, focus: place.camera });
  return openDrawing(W, main);
}
/** Where a capture of size {width,height} px goes: right of the scene at the zoom it was last viewed, and a camera that frames it. */
function placement(scene, size) {
  const z = scene.camera?.z || 1, k = 1 / z, w = size.width * k, h = size.height * k, els = scene.elements;
  const x = els.length ? Math.max(...els.map(e => e.x + e.w)) + 80 * k : -w / 2, y = els.length ? Math.min(...els.map(e => e.y)) : -h / 2;
  const fit = Math.min(1, 1100 / size.width); // fit the width; a long page is read from its top
  return { box: { x, y, w, h }, k, camera: { x: x + w / 2, y: y + Math.min(h, 720 / (z * fit)) / 2, z: z * fit } };
}
// ---- §181: boards. Cards point at web pages, Notes pages, drawings and clipped words; they live in a canvas scene. ----
const excerpt = markdown => String(markdown || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`~|-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
/** What can go on a board now: this window's web tabs, recent Notes pages and the drawings (the canvas first). */
function cardSources(W) {
  const s = of(W.profile), docs = s.list();
  return { ok: true,
    tabs: W.tabs.list().tabs.filter(t => /^https?:\/\//i.test(t.url || '') && !t.internal).slice(0, 40).map(t => ({ ref: String(t.id), title: String(t.title || t.url).slice(0, 200), sub: new URL(t.url).host })),
    notes: docs.filter(d => !('drawing' in d)).slice(0, 40).map(d => ({ ref: d.id, title: d.title })),
    drawings: [{ ref: drawingStore.MAIN, title: 'Canvas' }, ...docs.filter(d => d.drawing).slice(0, 40).map(d => ({ ref: d.drawing, title: d.title }))] };
}
/** One card's data for kind and ref (a tab id, a Notes page id or a drawing id). A tab's snapshot is a masked capture. */
async function cardFor(W, kind, ref) {
  const P = W.profile, s = of(P);
  if (kind === 'tab') {
    const id = Number(ref), wc = Number.isSafeInteger(id) && W.tabs.wcOf(id), url = wc && wc.getURL();
    if (!wc || !/^https?:\/\//i.test(url)) throw Error('That tab is gone');
    let shot;
    if (!P.incognito) try { const img = await require('./page-capture').capture(wc), small = img.resize({ width: Math.min(480, img.getSize().width) }); shot = require('./docs-assets').put(P, small.toPNG()); } catch {}
    return { kind: 'link', url: require('./takeover').cleanUrl(url) || url, title: String(wc.getTitle() || url).slice(0, 200), sub: new URL(url).host, ...(shot ? { shot } : {}) };
  }
  if (kind === 'note') { const d = idOK(ref) && s.has(ref) && s.get(ref); if (!d || d.kind) throw Error('Doc not found'); return { kind: 'note', id: d.id, title: d.title || 'Untitled', sub: excerpt(d.markdown) }; }
  if (kind === 'draw') {
    const d = s.drawings.get(ref), doc = s.drawingDoc(ref), shot = typeof d.preview === 'string' && /^(?:epoch|dot)-asset:/.test(d.preview) ? d.preview : undefined;
    return { kind: 'draw', id: d.id, title: ref === drawingStore.MAIN ? 'Canvas' : doc?.title || 'Drawing', sub: 'Drawing', ...(shot ? { shot } : {}) };
  }
  throw Error('Invalid drawing');
}
/** Open what a card points at: a page in a new tab, a Notes page, or a drawing. */
function cardOpen(W, c) {
  if (typeof c === 'string') {
    if (!require('./pages/draw-core').validLink(c)) throw Error('Invalid link');
    const item = /^(?:epoch|dot):\/\/(docs|draw)\/([a-f0-9]{16})$/.exec(c);
    if (item) return item[1] === 'docs' ? open(W, item[2]) : openDrawing(W, item[2]);
    return { ok: true, id: W.tabs.create({ url: require('./tabs').normalizeInput(c).url, newItem: true }) };
  }
  if ((c.kind === 'link' || c.kind === 'clip') && /^https?:\/\//i.test(c.url || '')) return { ok: true, id: W.tabs.create({ url: require('./tabs').normalizeInput(c.url).url }) };
  if (c.kind === 'note' && idOK(c.id)) return open(W, c.id);
  if (c.kind === 'draw' && idOK(c.id)) return openDrawing(W, c.id);
  throw Error('Invalid drawing');
}
/** A card added from outside the board page (a page's selected words): to the right of the Boards canvas, then saved. */
async function boardAdd(P, data) {
  if (P.incognito) throw Error('Drawings are unavailable in a private window');
  const s = of(P), id = s.drawings.boards().id; await flushBoards(P, id);
  const d = s.drawings.get(id), core = require('./pages/draw-core'), els = d.scene.elements, k = 1 / (d.scene.camera?.z || 1);
  const ids = new Set(els.map(e => e.id)); let eid; do eid = require('node:crypto').randomBytes(4).toString('hex'); while (ids.has(eid));
  const x = els.length ? Math.max(...els.map(e => e.x + e.w)) + 40 * k : 0, y = els.length ? Math.min(...els.map(e => e.y)) : 0;
  const card = core.element({ id: eid, type: 'card', x, y, w: 240 * k, h: (data.shot ? 210 : 110) * k, stroke: 'ink', width: 1, rough: 0, seed: 1, ...(k !== 1 ? { k } : {}), card: data });
  s.drawings.save(id, { ...d.scene, elements: [...els, card] }, d.updatedAt); told(P, id);
  return card;
}
// ---- 161: the model's edits to a board are a draft the owner Keeps or Undoes ----
// One record per drawing: the scene before the first edit, and the scene as the model last left it. Undo puts the
// first back and re-applies whatever the owner did since the second (joined by element), so the owner's own strokes
// made while a draft is pending survive. A second edit before Keep extends the same draft. §213: each draft is also kept in
// <profile>/docs/board-drafts/<drawing>.json, so Keep and Undo still work after a quit (never written in a private window).
const drafts = new Map(), draftKey = (profile, id) => profile.id + ':' + id;
const draftDir = profile => !profile.incognito && profile.dir ? path.join(profile.dir, 'docs', 'board-drafts') : null;
const DRAFT_BYTES = require('./pages/draw-core').LIMITS.bytes * 2 + 4096;
function draftOf(profile, id) {
  const key = draftKey(profile, id);
  if (!drafts.has(key)) {
    const dir = draftDir(profile), d = dir && drawingStore.idOK(id) ? store.readJson(path.join(dir, id + '.json'), DRAFT_BYTES) : null;
    drafts.set(key, d?.before && d?.after ? d : null);
  }
  return drafts.get(key);
}
function setDraft(profile, id, d) {
  const dir = draftDir(profile), file = dir && path.join(dir, id + '.json');
  if (file && d) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); store.savePrivate(file, JSON.stringify(d)); } else if (file) fs.rmSync(file, { force: true });
  drafts.set(draftKey(profile, id), d);
}
const tellBoards = new Set(); let context = null;
function told(profile, id) { for (const fn of tellBoards) fn(profile, id); }
/** Ask every open editor of this drawing to save what it holds, so the store is what the owner sees. */
async function flushBoards(profile, id) {
  for (const W of context?.windows?.() || []) if (W.profile === profile) for (const wc of [...W.tabs.internalContents('draw'), ...W.tabs.internalContents('chat')]) {
    if (wc.isDestroyed()) continue;
    try { await require('./contents-wait').wait(wc, () => wc.executeJavaScript(`window.EpochBoards?.flush(${JSON.stringify(id)}) ?? true`)); } catch {}
  }
}
/** §214: the board as a PNG data URL for a model that takes pictures, drawn by an open editor from the stored scene; null when none is open. */
async function boardPicture(profile, id) {
  const scene = JSON.stringify(of(profile).drawings.get(id).scene);
  for (const W of context?.windows?.() || []) if (W.profile === profile) for (const wc of [...W.tabs.internalContents('draw'), ...W.tabs.internalContents('chat')]) {
    // Saving on exit is asynchronous. Once Close starts, even a queued picture
    // from that editor is stale. A resumed editor can serve a new request.
    const visit = leaving.get(wc);
    if (wc.isDestroyed() || visit?.pending) continue;
    try {
      const url = await require('./contents-wait').wait(wc, () => wc.executeJavaScript(`window.EpochBoards?.picture?.(${JSON.stringify(id)}, ${scene}) ?? null`));
      if (wc.isDestroyed() || leaving.get(wc) !== visit || W.profile !== profile) continue;
      if (typeof url === 'string' && url.length < 8e6 && PNG_URL.test(url)) return url;
    } catch {}
  }
  return null;
}
/**
 * The model changes a board: change(scene) returns the next scene. Never in a private window.
 * @returns the saved drawing
 */
function boardEdit(profile, id, change) {
  if (profile.incognito) throw Error('Drawings are unavailable in a private window');
  const s = of(profile), old = s.drawings.get(id), had = draftOf(profile, id), scene = require('./pages/draw-core').scene(change(structuredClone(old.scene)));
  // §457: the way back is on disk before the edit is. If the edit then cannot be saved, the draft that was there returns;
  // after a crash between the two, Undo finds nothing changed.
  setDraft(profile, id, { before: had ? had.before : old.scene, after: scene });
  let next;
  try { next = s.drawings.save(id, scene, old.updatedAt); }
  catch (e) { try { setDraft(profile, id, had); } catch { drafts.set(draftKey(profile, id), had); } throw e; }
  told(profile, id); return next;
}
/** what: 'keep' forgets the draft; 'undo' restores the scene before it, keeping what the owner changed since. */
function boardDraft(profile, id, what) {
  if (!['keep', 'undo'].includes(what)) throw Error('Invalid drawing');
  const d = draftOf(profile, id);
  if (!d) return false;
  if (what === 'undo') {
    const s = of(profile), now = s.drawings.get(id), core = require('./pages/draw-core'), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const scene = { ...now.scene, elements: core.merge(d.after.elements, now.scene.elements, d.before.elements), cover: same(now.scene.cover, d.after.cover) ? d.before.cover : now.scene.cover };
    if (scene.cover === undefined) delete scene.cover;
    s.drawings.save(id, scene, now.updatedAt);
  }
  setDraft(profile, id, null);
  told(profile, id); return true;
}
const hasDraft = (profile, id) => !!draftOf(profile, id);
const PNG_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
function pngBytes(data, max) {
  if (typeof data !== 'string' || data.length > max || !PNG_URL.test(data)) throw Error('Invalid drawing');
  const bytes = Buffer.from(data.slice(22), 'base64'); let type = ''; try { type = require('./docs-assets').sniff(bytes); } catch {} if (type !== 'png') throw Error('Invalid drawing'); return bytes;
}
// The page's picture becomes pixels again in main: a profile image on disk, or memory only in a private window.
function drawingPreview(profile, data) {
  if (data == null) return null;
  const bytes = pngBytes(data, 6 * 1024 * 1024);
  if (!profile.incognito) return require('./docs-assets').put(profile, bytes);
  const { nativeImage } = require('electron'), image = nativeImage.createFromBuffer(bytes); if (image.isEmpty()) throw Error('Invalid drawing');
  return 'data:image/png;base64,' + nativeImage.createFromBitmap(image.toBitmap(), image.getSize()).toPNG().toString('base64');
}
function register(c) {
  require('./docs-capture').register(c);
  const subscribed = new WeakSet(), sources = new WeakSet(), gestures = new WeakMap();
  const own = fn => async (p, m) => {
    const s = of(m.profile);
    if (!subscribed.has(s)) { subscribed.add(s);
      // 155: a note file that is present but not a valid note is never hidden without a word; said once per profile and run
      const what = s.unopened(); if (what) c.forProfile?.(m.profile)?.notify?.({ title: 'Epoch · notes', body: what[0].toUpperCase() + what.slice(1) + ' could not be opened · the files were kept' });
      s.onChange((id, event) => { if (id) require('./chat-viewer').docChanged(m.profile, id); for (const W of c.windows()) if (W.profile === m.profile) for (const wc of [...W.tabs.internalContents('docs'), ...W.tabs.internalContents('chat'), ...[W.notesView?.webContents].filter(Boolean)]) if (!wc.isDestroyed()) wc.send('docs:changed', { id, ...event }); }); }
    if (!sources.has(m.sender)) {
      sources.add(m.sender);
      const clear = () => { s.release(m.sender); gestures.delete(m.sender); };
      m.sender.once('destroyed', clear); m.sender.on('did-start-loading', clear);
      // Native input cannot be generated by DOM click()/dispatchEvent() or a chat tool.
      const input = (_e, i) => { if (i.isTrusted !== false && !(i.modifiers || []).some(v => /control|meta|command|alt/i.test(v)) && (i.type === 'mouseDown' && i.button === 'left' || ['keyDown', 'rawKeyDown'].includes(i.type) && ['Enter', 'Return', ' ', 'Space'].includes(i.key || i.keyCode))) gestures.set(m.sender, Date.now() + 1500); };
      m.sender.on('input-event', input); m.sender.on('before-input-event', input);
    }
    try { return await fn(p, m, s); } catch (e) { return { ok: false, error: ['Doc changed. Your edits are kept', drawingStore.CHANGED].includes(e.message) ? 'conflict' : 'bad-input', message: [drawingStore.CHANGED, drawingStore.LARGE, drawingStore.MISSING, 'Invalid drawing', 'Images unavailable', 'Export unavailable', 'Invalid pin', 'Invalid template', 'Invalid templates', 'Templates storage is full', 'Note is not in Trash', 'Confirmation required', 'Linked note edit requires consent', 'Invalid doc', 'Invalid doc id', 'Invalid search', 'Invalid doc update', 'Invalid revision', 'Invalid edit lock', 'Invalid folder', 'Invalid folders', 'Invalid folder path', 'Invalid workspace preferences', 'Folder depth limit', 'Folder already exists', 'Folder not found', 'Folder changed', 'Auto-sort is off', 'Undo unavailable', 'Invalid doc order', 'Doc changed', 'Doc not found', 'Doc is too large', 'Doc changed. Your edits are kept', FULL, EDITING].includes(e.message) ? e.message : 'Doc could not be saved' }; }
  };
  const H = (name, fields, fn, from = ['docs', 'chat']) => c.handle('docs:' + name, own((p, m, s) => { check(p, fields); return fn(p, m, s); }), Array.isArray(from) && from.includes('docs') ? [...from, 'notes-panel'] : from);
  H('image-add', ['id', 'bytes'], async ({ id, bytes }, { profile }, s) => { s.get(id); const reference = await require('./docs-assets').add(profile, bytes); return { ok: true, reference }; }, ['docs']);
  H('image-read', ['reference'], ({ reference }, { profile }) => ({ ok: true, url: require('./docs-assets').dataURL(profile, reference) }), ['docs']);
  H('export', ['id', 'title', 'markdown', 'format', 'folder'], (p, m, s) => {
    s.get(p.id);
    if (!titleOK(p.title) || !markdownOK(p.markdown) || !['pdf', 'markdown'].includes(p.format) || typeof p.folder !== 'boolean' || p.format === 'pdf' && p.folder) throw Error('Invalid doc');
    // 159: a PDF or bundle carries each drawing as its saved picture; a plain Markdown file keeps the reference
    const markdown = p.format === 'pdf' || p.folder ? p.markdown.replace(/!\[\]\((?:epoch|dot)-draw:([a-f0-9]{16})\)/g, (all, id) => { const preview = s.drawings.has(id) && s.drawings.get(id).preview; return /^(?:epoch|dot)-asset:/.test(preview) ? '![](' + preview + ')' : ''; }) : p.markdown;
    return require('./docs-output').run(m, { ...p, markdown }, p.format, p.folder);
  }, ['docs']);
  H('list', ['query'], (p, m, s) => ({ ok: true, docs: s.list(p.query) }));
  H('pin', ['id', 'pinned'], ({ id, pinned }, m, s) => ({ ok: true, doc: s.pin(id, pinned) }), ['docs']);
  H('tags', [], (p, m, s) => ({ ok: true, tags: s.tags() }), ['docs']);
  H('linked-from', ['id'], ({ id }, m, s) => ({ ok: true, docs: s.linkedFrom(id) }));
  H('trash', [], (p, m, s) => ({ ok: true, docs: s.trash() }), ['docs']);
  H('trash-restore', ['id'], ({ id }, m, s) => ({ ok: true, doc: s.trashRestore(id) }), ['docs']);
  H('hard-delete', ['id', 'confirmed'], ({ id, confirmed }, m, s) => { if (confirmed !== true) throw Error('Confirmation required'); s.hardDelete(id); return { ok: true }; }, ['docs']);
  H('empty-trash', ['confirmed'], ({ confirmed }, m, s) => { if (confirmed !== true) throw Error('Confirmation required'); for (const d of s.trash()) s.hardDelete(d.id); return { ok: true }; }, ['docs']);
  H('templates', [], (p, m, s) => ({ ok: true, templates: s.templates.list() }), ['docs']);
  H('template-save', ['id', 'title'], ({ id, title }, m, s) => { const d = s.get(id); return { ok: true, template: s.templates.add(title ?? d.title, d.markdown) }; }, ['docs']);
  H('template-rename', ['id', 'title'], ({ id, title }, m, s) => { s.templates.rename(id, title); return { ok: true }; }, ['docs']);
  H('template-delete', ['id', 'confirmed'], ({ id, confirmed }, m, s) => { if (confirmed !== true) throw Error('Confirmation required'); s.templates.remove(id); return { ok: true }; }, ['docs']);
  H('template-create', ['id', 'folderId'], ({ id, folderId }, m, s) => ({ ok: true, doc: s.add({ ...s.templates.fill(id), folderId }) }), ['docs']);
  H('workspace', [], (p, m, s) => ({ ok: true, ...s.workspace(), canMeetings: !m.profile.incognito }), ['docs']);
  H('preferences', ['autoSort', 'collapsed', 'sidebarHidden', 'width', 'sort'], (p, m, s) => ({ ok: true, ...s.preferences(p) }), ['docs']);
  H('folder-create', ['name', 'parentId'], (p, m, s) => ({ ok: true, folder: s.folderAdd(p) }), ['docs']);
  H('folder-update', ['id', 'name', 'parentId', 'order', 'expectedPlacement'], ({ id, expectedPlacement, ...p }, m, s) => ({ ok: true, folder: s.folderUpdate(id, p, expectedPlacement) }), ['docs']);
  H('folder-delete', ['id'], ({ id }, m, s) => ({ ok: true, undo: s.folderDelete(id) }), ['docs']);
  H('suggestion-approve', ['id', 'suggestion'], ({ id, suggestion }, m, s) => {
    const until = gestures.get(m.sender); gestures.delete(m.sender);
    if (!until || Date.now() > until) return { ok: false, error: 'forbidden', message: 'Click Create and move in Notes' };
    return { ok: true, doc: s.approveSuggestion(id, suggestion) };
  }, ['docs']);
  H('suggestion-dismiss', ['id', 'suggestion'], ({ id, suggestion }, m, s) => ({ ok: true, doc: s.dismissSuggestion(id, suggestion) }), ['docs']);
  H('move', ['id', 'folderId', 'order', 'expectedFolder', 'expectedPlacement'], ({ id, folderId, order, expectedFolder, expectedPlacement }, m, s) => { if (expectedFolder !== undefined && (!Number.isSafeInteger(expectedPlacement) || s.get(id).folderId !== expectedFolder)) throw Error('Doc changed'); return { ok: true, doc: s.move(id, folderId, 'owner', order, undefined, expectedPlacement) }; }, ['docs']);
  H('order', ['id', 'order'], ({ id, order }, m, s) => ({ ok: true, doc: s.order(id, order) }), ['docs']);
  H('reorder', ['kind', 'parentId', 'ids'], ({ kind, parentId, ids }, m, s) => { s.reorder(kind, parentId, ids); return { ok: true }; }, ['docs']);
  H('undo', ['token'], ({ token }, m, s) => { s.undo(token); return { ok: true }; }, ['docs']);
  H('meetings', [], (p, { W }) => require('./meeting-notes').open(W), ['docs']);
  H('workspace-open', [], (p, { W }) => workspace(W), ['shell']);
  H('get', ['id'], ({ id }, m, s) => ({ ok: true, doc: s.get(id), canSave: !m.profile.incognito }));
  H('create', ['title', 'markdown', 'folderId'], (p, m, s) => ({ ok: true, doc: s.add(p) }));
  H('update', ['id', 'title', 'markdown', 'expected'], ({ id, expected, ...p }, m, s) => { if (!Number.isSafeInteger(expected)) throw Error('Invalid doc update'); return { ok: true, doc: s.update(id, p, 'owner', expected) }; });
  H('lock', ['id', 'dirty'], ({ id, dirty }, { sender }, s) => { s.lock(id, sender, dirty); return { ok: true }; });
  H('restore', ['id', 'index', 'expected'], ({ id, index, expected }, m, s) => { if (!Number.isSafeInteger(expected)) throw Error('Invalid revision'); return { ok: true, doc: s.restore(id, index, expected) }; });
  H('delete', ['id'], ({ id }, m, s) => ({ ok: true, undo: s.remove(id) }));
  // Electron 45's clipboard is promise-based: ok means the write committed, and a failed write reaches the toolbar status.
  H('copy', ['id', 'markdown'], async ({ id, markdown }, m, s) => { const d = s.get(id); if (markdown !== undefined && !markdownOK(markdown)) throw Error('Invalid doc'); await require('electron').clipboard.writeText(markdown ?? d.markdown); return { ok: true }; });
  H('save', ['id', 'title', 'markdown'], async ({ id, title, markdown }, { W, profile }, s) => {
    const d = s.get(id); if (title !== undefined || markdown !== undefined) { if (!titleOK(title) || !markdownOK(markdown)) throw Error('Invalid doc'); } if (profile.incognito) return { ok: false, error: 'incognito', message: 'Save as is unavailable in private windows' };
    const { dialog } = require('electron');
    const result = await dialog.showSaveDialog(W.win, { defaultPath: (title ?? d.title).replace(/[/\\:\x00-\x1f]/g, '_') + '.md', filters: [{ name: 'Markdown', extensions: ['md'] }] });
    if (!result.canceled && result.filePath) require('./docs-output').write(result.filePath, markdown ?? s.get(id).markdown);
    return { ok: true };
  });
  H('open', ['id'], ({ id }, { W }) => open(W, id), ['shell', 'docs', 'chat']);
  // ---- 159: drawings. Notes sees them by id and preview only; the draw page is the one editor. ----
  const assets = require('./docs-assets');
  H('drawing-create', [], (p, m, s) => ({ ok: true, id: s.drawings.add().id })); // 161: the note editor inside chat shows and opens drawings too
  H('drawing-new', ['folderId'], (p, { W }) => newDrawing(W), ['docs']);
  H('drawing-open', ['id'], ({ id }, { W }, s) => { s.drawings.get(id); return openDrawing(W, id); });
  H('drawing-preview', ['id'], ({ id }, { profile }, s) => { const preview = s.drawings.get(id).preview; return { ok: true, url: !preview ? null : preview.startsWith('data:') ? preview : assets.dataURL(profile, preview) }; });
  // 161: a board is also shown in the chat's viewer, so the chat page may call these too (never `fresh`, which opens tabs)
  const D = (name, fields, fn, from = ['draw', 'chat']) => c.handle('draw:' + name, own((p, m, s) => { check(p, fields); return fn(p, m, s); }), from);
  tellBoards.clear(); tellBoards.add((profile, id) => { for (const W of c.windows()) if (W.profile === profile) {
    for (const wc of [...W.tabs.internalContents('docs'), ...W.tabs.internalContents('chat'), ...[W.notesView?.webContents].filter(Boolean)]) if (!wc.isDestroyed()) wc.send('docs:changed', { id: null, drawing: id });
    for (const wc of [...W.tabs.internalContents('draw'), ...W.tabs.internalContents('chat')]) if (!wc.isDestroyed()) wc.send('draw:changed', { id });
  } });
  context = c;
  D('new', [], (p, { W }) => newDrawing(W), 'shell');
  D('boards', [], (p, { W }, s) => openDrawing(W, s.drawings.boards().id), 'shell'); // §181
  D('card-sources', ['drawings', 'open'], (p, { W, sender }, s) => {
    if (p.open !== undefined) {
      if (!s.drawings.has(p.open)) throw Error('Invalid drawing');
      const tab = W.tabs.idOf(sender);
      if (tab == null) throw Error('Drawing unavailable');
      const url = require('./tabs').normalizeInput('epoch://draw/'+p.open).url;
      setImmediate(() => { if (!sender.isDestroyed() && W.tabs.wcOf(tab) === sender) sender.loadURL(url).catch(()=>{}); });
      return {ok:true};
    }
    if (p.drawings === true) return {ok:true, drawings:s.drawings.list().map(d=>({...d,title:s.drawingDoc(d.id)?.title || (d.id===drawingStore.MAIN?'Canvas':d.id===drawingStore.BOARDS?'Boards':'Drawing')}))};
    if (p.drawings !== undefined) throw Error('Invalid drawing');
    return cardSources(W);
  }, 'draw');
  D('ai-action', ['action','ids'], async ({ action, ids }, { W, profile, sender }, s) => {
    const prompts = {
      clean: 'Redraw the selected elements as a clean diagram with the same meaning. Replace them with tidy shapes, short labels and connected arrows.',
      expand: 'Add the missing next steps or parts beside the selection and connect them.',
      critique: "Review the selection for anything unclear, missing or inconsistent. Answer in chat and don't edit the board.",
      html: 'Write one self-contained HTML page that implements the selected sketch, and reply with the code.'
    };
    if (profile.incognito || !require('./settings-store').aiOn() || typeof action !== 'string' || !Object.hasOwn(prompts, action)) throw Error('Action unavailable');
    const id = new URL(sender.getURL()).searchParams.get('id');
    if (!idOK(id) || W.tabs.idOf(sender) == null || !Array.isArray(ids) || ids.length > 500) throw Error('Invalid drawing');
    const elements = s.drawings.get(id).scene.elements, known = new Set(elements.map(e => e.id));
    if (!known.size || !ids.every(v => typeof v === 'string' && known.has(v))) throw Error('Invalid selection');
    await c.sketchToChat(W, prompts[action] + '\nWhiteboard ' + id + '. ' + (ids.length ? 'Selected elements ' + ids.join(', ') : 'Use the whole drawing') + '.');
    return { ok: true };
  }, 'draw');
  D('sketch-dashboard', ['boxes'], async ({ boxes }, { profile }) => { // §183: rough labelled boxes become a dashboard with that layout
    if (profile.incognito) throw Error('Dashboards are unavailable in a private window');
    if (!Array.isArray(boxes) || !boxes.length || boxes.length > 8 || boxes.some(b => !b || typeof b.label !== 'string' || !b.label.trim() || b.label.length > 80 || ![b.x, b.y, b.w, b.h].every(Number.isInteger))) throw Error('Invalid drawing');
    const layout = boxes.map(({ label, x, y, w, h }) => ({ label: label.trim(), x, y, w, h }));
    return require('./widget-service').generateDashboard(profile, 'A dashboard laid out as sketched, one widget per box: ' + layout.map(b => b.label).join(', '), { layout });
  }, 'draw');
  D('card-add', ['kind', 'ref'], async ({ kind, ref }, { W }) => { if (typeof ref !== 'string' || ref.length > 40) throw Error('Invalid drawing'); return { ok: true, card: await cardFor(W, kind, ref) }; }, 'draw');
  D('card-open', ['card'], ({ card }, { W }) => cardOpen(W, typeof card === 'string' ? card : require('./pages/draw-core').element({ id: 'aaaaaaaa', type: 'card', x: 0, y: 0, w: 1, h: 1, stroke: 'ink', width: 1, rough: 0, seed: 1, card }).card), 'draw');
  D('fresh', [], (p, { W, sender }) => { const r = newDrawing(W), tab = W.tabs.idOf(sender); if (r.ok && tab != null) setImmediate(() => W.tabs.close(tab, { quiet: true })); return r;  }, 'draw');
  D('get', ['id'], ({ id }, { profile }, s) => { const d = s.drawings.get(id), doc = s.drawingDoc(id); return { ok: true, drawing: { id: d.id, updatedAt: d.updatedAt, scene: d.scene }, ...(doc ? { title: doc.title } : {}), ...(id === drawingStore.MAIN ? { main: true } : {}), ...(id === drawingStore.BOARDS ? { board: true } : {}), ...(hasDraft(profile, id) ? { draft: true } : {}), private: !!profile.incognito, symbols: require('./data/draw-symbols.json') }; });
  D('save', ['id', 'scene', 'expected', 'preview'], ({ id, scene, expected, preview }, { profile }, s) => {
    if (s.drawings.get(id).updatedAt !== expected) throw Error(drawingStore.CHANGED); // before any image is written
    const d = s.drawings.save(id, scene, expected, preview === undefined ? undefined : drawingPreview(profile, preview));
    told(profile, id); return { ok: true, updatedAt: d.updatedAt };
  });
  D('draft', ['id', 'what'], ({ id, what }, { profile }, s) => { s.drawings.get(id); return { ok: true, done: boardDraft(profile, id, what) }; });
  D('rename', ['id', 'title'], ({ id, title }, m, s) => { const doc = s.drawingDoc(id); if (!doc) throw Error('Doc not found'); s.update(doc.id, { title }); return { ok: true }; });
  D('image-add', ['id', 'bytes'], async ({ id, bytes }, { profile }, s) => { s.drawings.get(id); return { ok: true, reference: await assets.add(profile, bytes) }; });
  D('image-read', ['reference'], ({ reference }, { profile }) => ({ ok: true, url: assets.dataURL(profile, reference) }));
  D('library', [], (p, m, s) => ({ ok: true, library: s.drawings.library() }), 'draw');
  D('library-save', ['library'], ({ library }, m, s) => { s.drawings.setLibrary(library); return { ok: true }; }, 'draw');
  D('copy', ['data'], async ({ data }) => { const { clipboard, nativeImage } = require('electron'); if (require('./pages/draw-core').validLink(data) && data.startsWith('epoch://draw/') && data.includes('#')) { await clipboard.writeText(data); return { ok: true }; } await clipboard.writeImage(nativeImage.createFromBuffer(pngBytes(data, 48 * 1024 * 1024))); return { ok: true }; });
  // ids: only those elements (a selection or a frame's contents); clear: no paper behind them
  D('export', ['id', 'format', 'data', 'ids', 'clear', 'paper', 'scale', 'copy'], async ({ id, format, data, ids, clear, paper, scale, copy }, { W, profile }, s) => {
    if (!['png','svg','pdf','excalidraw','mermaid'].includes(format) || (paper !== undefined && !['dark','white'].includes(paper)) || (scale !== undefined && ![1,2,3].includes(scale)) || (copy !== undefined && (typeof copy !== 'boolean' || (copy && !['svg','mermaid'].includes(format))))) throw Error('Invalid drawing');
    if (ids !== undefined && !(Array.isArray(ids) && ids.length <= 5000 && ids.every(x => typeof x === 'string' && x.length === 8)) || clear !== undefined && typeof clear !== 'boolean') throw Error('Invalid drawing');
    const d = s.drawings.get(id); if (profile.incognito && !(copy === true && ['svg','mermaid'].includes(format))) throw Error('Export unavailable');
    let bytes;
    if (format === 'mermaid' && data === undefined) bytes = require('./pages/draw-core').toMermaid(d.scene.elements, ids);
    else if (format === 'png') bytes = pngBytes(data, 48 * 1024 * 1024);
    else if (format === 'pdf') bytes = await require('./docs-output').imagePdf(pngBytes(data, 48 * 1024 * 1024), clear === true); // §180
    else if (format === 'svg' && data === undefined) { // main draws the saved scene itself, on the drawing's own paper
      const { tokens } = require('./plugins').look(profile, new Date(), require('electron').nativeTheme.shouldUseDarkColors), core = require('./pages/draw-core'), only = ids && new Set(ids);
      bytes = core.toSVG(only ? d.scene.elements.filter(e => only.has(e.id)) : d.scene.elements, core.palette(paper ?? d.scene.paper, { fg: tokens.fg, muted: tokens.muted, accent: tokens.accent, bg: tokens.bg }), Object.fromEntries(core.assets(d.scene).map(ref => [ref, assets.dataURL(profile, ref)])), d.scene.hand ? core.HAND : 'Inter, system-ui, sans-serif', clear === true, 24, d.scene.elements);
    } else if (format === 'excalidraw' && data === undefined) { // §310: Excalidraw v2 JSON export
      const { tokens } = require('./plugins').look(profile, new Date(), require('electron').nativeTheme.shouldUseDarkColors), core = require('./pages/draw-core'), only = ids && new Set(ids);
      const pal = core.palette(paper ?? d.scene.paper, { fg: tokens.fg, muted: tokens.muted, accent: tokens.accent, bg: tokens.bg });
      if(clear) pal.paper='transparent';
      bytes = JSON.stringify(core.toExcalidraw(only ? { ...d.scene, elements: d.scene.elements.filter(e => only.has(e.id)) } : d.scene, pal, d.scene.elements), null, 2);
    } else throw Error('Invalid drawing');
    if (copy === true) { await require('electron').clipboard.writeText(bytes); return {ok:true}; }
    const extension = format === 'mermaid' ? 'mmd' : format;
    const output = require('./docs-output'), result = await require('electron').dialog.showSaveDialog(W.win, { defaultPath: output.filename(s.drawingDoc(id)?.title || (id === drawingStore.MAIN ? 'Canvas' : 'Drawing')) + '.' + extension, filters: [{ name: format.toUpperCase(), extensions: [extension] }] });
    if (!result.canceled && result.filePath) output.write(result.filePath, bytes);
    return { ok: true };
  });
  H('new', [], (p, { W }) => newDoc(W), 'shell');
  H('link', ['url'], ({ url }, { W }, s) => { const id = linkId(url); if (id && s.has(id)) return open(W, id); if (typeof url !== 'string' || url.length > 8192 || !/^https?:\/\//i.test(url)) throw Error('Invalid doc'); const u = new URL(url); if (!u.hostname || u.username || u.password) throw Error('Invalid doc'); return { ok: true, tabId: W.tabs.create({ url: u.href }) }; });
}
// Only trusted Docs/chat contents reach this handshake; an error keeps their renderer alive.
const leaving = new WeakMap();
/** Save open editors for an archive. Only visit registered, local editor
 * surfaces. A close, navigation or pending edit defers the backup. */
async function flushForBackup(windows) {
  const editors = new Set();
  for (const W of windows) {
    if (!W.tabs || W.profile?.incognito) continue;
    for (const kind of ['docs','draw','chat']) for (const wc of W.tabs.internalContents(kind)) editors.add(wc);
    if (W.notesView) editors.add(W.notesView.webContents);
  }
  const results = await Promise.all([...editors].map(async wc => {
    const visit = leaving.get(wc);
    if (visit?.pending || wc.isDestroyed() || wc.isCrashed()) return false;
    const url = wc.getURL();
    if (!url || url === 'about:blank') return true; // unopened tab
    const page = require('./internal-pages').pageOf(url);
    if (!['pages/docs.html','pages/notes-panel.html','pages/draw.html','pages/chat.html'].includes(page)) return false;
    const code = page === 'pages/draw.html' ? 'window.EpochBoards?.backup()' :
      page === 'pages/chat.html' ? 'Promise.all([window.EpochDocs?.backup(), window.EpochBoards?.backup()]).then(r => r.every(Boolean))' :
      'window.EpochDocs?.backup()';
    try {
      const saved = await require('./contents-wait').wait(wc, () => wc.executeJavaScript(code));
      return saved === true && !wc.isDestroyed() && wc.getURL() === url && leaving.get(wc) === visit;
    } catch { return false; }
  }));
  return results.every(Boolean);
}
function resume(contents) {
  return Promise.all(contents.map(wc => require('./contents-wait').wait(wc, () => wc.executeJavaScript('window.EpochDocs?.resume(); true')).catch(() => {})));
}
async function beforeLeave(contents, { signal } = {}) {
  const operation = { pending:true };
  for (const wc of contents) leaving.set(wc, operation);
  const results = await Promise.all(contents.map(async wc => { try { return await require('./contents-wait').wait(wc, () => wc.executeJavaScript('window.EpochDocs?.leave() ?? true'), { signal }); } catch { return false; } }));
  const ok = results.every(r => r === true);
  const current = contents.filter(wc => leaving.get(wc) === operation);
  operation.pending = false; // keep the identity (weakly) for replies crossing this save
  if (!ok) resume(current);
  return ok;
}
module.exports = { annotate, placement, cardSources, cardFor, cardOpen, boardAdd, excerpt, boardEdit, boardDraft, hasDraft, flushBoards, boardPicture, openDrawing, newDrawing, resume, TRASH_AGE, onHardDelete(fn) { hardDeleteHooks.add(fn); return () => hardDeleteHooks.delete(fn); }, beforeLeave, flushForBackup, create, of, register, open, workspace, newDoc, link, linkId, idOK, titleOK, markdownOK, validate, MAX_DOCS, MAX_MARKDOWN, MAX_TITLE, MAX_REVISIONS, FULL, EDITING };
