// Turn-local provenance for research tabs; it never reaches a profile store or renderer.
'use strict';
const documents = require('./page-document');
function openedPages(tabs, available, signal) {
  const opened = new Map();
  const tab = id => (tabs.listAll ? Object.values(tabs.listAll().spaces).flatMap(s => s.tabs) : tabs.list().tabs).find(t => t.id === id);
  const number = id => { const i = available.findIndex(t => t.id === id); return i < 0 ? undefined : i + 1; };
  function settling(entry, pg) {
    if (!entry.wait) {
      const gen = ++entry.gen, moves = entry.moves;
      const valid = () => entry.gen === gen && !signal?.aborted && pg.ownerMoves?.() === moves;
      const wait = Promise.resolve().then(async () => {
        if (!valid()) return;
        await pg.settle?.({ signal, valid });
        if (!valid()) return;
        if (pg.navigating?.() || !documents.origin(pg.url())) throw Error('Page still loading. Try again.');
        entry.document = documents.snapshot(pg);
      }).catch(() => {}).finally(() => { if (entry.wait === wait) entry.wait = null; });
      entry.wait = wait;
    }
    return entry.wait;
  }
  function register(id) {
    if (opened.has(id)) {
      const entry = opened.get(id), pg = tabs.pageFor(id);
      if (!entry.document && pg) settling(entry, pg);
      return number(id);
    }
    const t = tab(id), pg = tabs.pageFor(id);
    if (!t || !pg) return;
    const entry = { document: null, wait: null, gen: 0, moves: pg.ownerMoves?.() };
    opened.set(id, entry);
    if (!number(id)) available.push({ ...t });
    // Start waiting at creation, so a later owner navigation cannot become the initial document at first read.
    settling(entry, pg);
    return number(id);
  }
  // The chat itself moved this tab (navigate, a link click): its new page is the chat's own, like a tab it opened.
  function renew(id) {
    const entry = opened.get(id), pg = tabs.pageFor(id);
    if (!entry) return register(id);
    if (!pg) return number(id);
    entry.document = null; entry.wait = null; entry.moves = pg.ownerMoves?.();
    settling(entry, pg);
    return number(id);
  }
  async function check(id) {
    const entry = opened.get(id);
    if (!entry) return false;
    if (signal?.aborted) throw Error('stopped');
    const pg = tabs.pageFor(id);
    if (!pg) throw Error('The page changed. Send your question again.');
    const owned = () => { if (pg.ownerMoves?.() !== entry.moves) throw Error('The page changed. Send your question again.'); };
    owned();
    if (!entry.document) await settling(entry, pg);
    if (signal?.aborted) throw Error('stopped');
    owned();
    if (!entry.document) throw Error('Page still loading. Try again.');
    const same = () => entry.document.document ? documents.origin(pg.url()) === documents.origin(entry.document.url) : documents.current(pg, entry.document);
    if (same()) return true;
    // The page moved itself (a script or meta redirect after its load settled): the chat's own page on the site it settles
    // on now. A click, key or bar navigation of the owner's since then (ownerMoves) means another site needs a new question.
    if (typeof pg.ownerMoves !== 'function') throw Error('The page changed. Send your question again.');
    entry.document = null; entry.wait = null;
    await settling(entry, pg);
    if (signal?.aborted) throw Error('stopped');
    owned();
    if (!entry.document) throw Error('Page still loading. Try again.');
    if (!same()) throw Error('The page changed. Send your question again.');
    return true;
  }
  return { register, renew, number, check, tab, has: id => opened.has(id) };
}
function switchTab(m, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'id') || !Number.isInteger(input.id) || !m.has(input.id)) throw Error('pick a tab in this window');
  if (Object.values(m.listAll().spaces).some(s=>s.tabs.some(t=>t.id===input.id && t.tour))) throw Error('pick a tab from list_tabs');
  if (m.isOwnerTyping?.(input.id) || m.isOwnerTyping?.(m.activeId())) throw Error('the owner is typing in this tab');
  if (!m.activate(input.id)) throw Error('pick a tab in this window');
  return { ok: true, id: input.id };
}
module.exports = { openedPages, switchTab };
