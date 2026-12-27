// Offline copies belong to the profile; neither pages nor agents receive this store.
'use strict';
const path = require('node:path');
const { readJson, savePrivate } = require('./store');
const ITEM_BYTES = 256 * 1024, TOTAL_BYTES = 10 * 1024 * 1024, MAX_ITEMS = 200;
function clean(row) {
  if (!row || typeof row.url !== 'string' || row.url.length > 2048 || typeof row.title !== 'string' || row.title.length > 500 || typeof row.text !== 'string' || !row.text.trim()) throw new Error('No article found');
  const u = new URL(row.url);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('Choose a web page');
  if (Buffer.byteLength(JSON.stringify({ url: row.url, title: row.title, text: row.text }), 'utf8') > ITEM_BYTES) throw new Error('This article is too large');
  return { url: u.href, title: row.title.trim() || u.hostname, text: row.text };
}
function create({ dir, userData, profile: P } = {}) {
  const file = !P?.incognito && (dir || userData) ? path.join(dir || userData, 'reading-list.json') : null;
  let items = [], seq = 0;
  const raw = file ? readJson(file, TOTAL_BYTES) : null;
  if (raw?.v === 1 && Array.isArray(raw.items)) for (const row of raw.items.slice(0, MAX_ITEMS)) {
    try {
      const data = clean(row);
      if (!Number.isSafeInteger(row.id) || row.id < 1 || row.id > 2147483647 || items.some(x => x.id === row.id || x.url === data.url)) continue;
      items.push({ ...data, id: row.id, at: Number.isFinite(row.at) ? row.at : 0, read: row.read === true, scroll: Number.isFinite(row.scroll) && row.scroll >= 0 && row.scroll <= 1e7 ? row.scroll : 0 });
      seq = Math.max(seq, row.id);
    } catch {}
  }
  function save(next) {
    if (P?.incognito) return { ok: false, error: 'incognito' };
    const json = JSON.stringify({ v: 1, items: next });
    if (next.length > MAX_ITEMS || Buffer.byteLength(json, 'utf8') > TOTAL_BYTES) return { ok: false, error: 'full', message: 'Reading list is full' };
    try { if (file) savePrivate(file, json); } catch { return { ok: false, error: 'write-failed', message: 'Reading list could not be saved' }; }
    items = next; return { ok: true };
  }
  return {
    list: () => items.map(({ text, ...row }) => ({ ...row, excerpt: text.slice(0, 180) })).sort((a, b) => b.at - a.at),
    get: id => { const row = items.find(x => x.id === id); return row ? { ...row } : null; },
    add(data) {
      if (P?.incognito) return { ok: false, error: 'incognito' };
      const copy = clean(data), old = items.find(x => x.url === copy.url);
      const row = { ...copy, id: old?.id || seq + 1, at: Date.now(), read: old?.read || false, scroll: old?.scroll || 0 };
      const r = save([row, ...items.filter(x => x.id !== row.id)]);
      if (r.ok) seq = Math.max(seq, row.id); return { ...r, ...(r.ok ? { id: row.id } : {}) };
    },
    update(id, patch) {
      if (!Number.isSafeInteger(id) || id < 1 || !items.some(x => x.id === id) || !patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(k => !['read', 'scroll'].includes(k)) || (patch.read !== undefined && typeof patch.read !== 'boolean') || (patch.scroll !== undefined && (!Number.isFinite(patch.scroll) || patch.scroll < 0 || patch.scroll > 1e7))) return { ok: false, error: 'bad-input' };
      return save(items.map(x => x.id === id ? { ...x, ...patch } : x));
    },
    remove(id) { return Number.isSafeInteger(id) && id > 0 ? save(items.filter(x => x.id !== id)) : { ok: false, error: 'bad-input' }; }
  };
}
const of = require('./profiles').scoped(create);
async function capture(P, p, manager) {
  if (P.incognito) return { ok: false, error: 'incognito' };
  const article = await require('./reading').snapshot(P, p, manager);
  if (!article) return { ok: false, error: 'bad-input', message: 'No article found' };
  return of(P).add(fit(article));
}
/** A long article keeps its beginning instead of failing the per-item cap (escaped newlines and non-Latin text count more). */
function fit(article) {
  const title = String(article.title || '').slice(0, 500), size = text => Buffer.byteLength(JSON.stringify({ url: article.url, title, text }), 'utf8');
  let text = String(article.text || '');
  while (text && size(text) > ITEM_BYTES) text = text.slice(0, Math.floor(text.length * Math.min(0.98, ITEM_BYTES / size(text))));
  return { ...article, title, text };
}
function register(ctx) {
  ctx.handle('reading-list:open', (_p, { W, profile: P }) => P.incognito ? { ok: false, error: 'incognito' } : { ok: true, id: W.tabs.openInternal('reading-list') });
  ctx.handle('reading-list:save', (p, { W, profile: P }) => capture(P, p, W.tabs));
  ctx.handle('reading-list:list', (_p, { profile: P }) => ({ ok: true, items: of(P).list() }));
  ctx.handle('reading-list:get', ({ id }, { profile: P }) => {
    if (!Number.isSafeInteger(id) || id < 1) return { ok: false, error: 'bad-input' };
    const item = of(P).get(id); return item ? { ok: true, item } : { ok: false, error: 'not-found' };
  });
  ctx.handle('reading-list:update', ({ id, patch }, { profile: P }) => of(P).update(id, patch));
  ctx.handle('reading-list:remove', ({ id }, { profile: P }) => of(P).remove(id));
}
module.exports = { of, create, capture, fit, clean, register, ITEM_BYTES, TOTAL_BYTES, MAX_ITEMS };
