// Auto-archived URLs belong to their profile. No page content, images or private-window history is saved.
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('./store');
const { webUrl } = require('./pages/link-rules');
const MAX = 500, MAX_FILE = 2 * 1024 * 1024;
function clean(v) {
  if (!v || typeof v.id !== 'string' || typeof v.space !== 'string' || !/^[a-f0-9]{16}$/.test(v.id) || !webUrl(v.url) || !/^[a-z0-9]{1,16}$/.test(v.space) ||
      typeof v.title !== 'string' || v.title.length > 300 || !Number.isSafeInteger(v.at) || v.at < 0) return null;
  return { id: v.id, url: webUrl(v.url), title: v.title.replace(/[\u0000-\u001f\u007f]/g, ' '), space: v.space, at: v.at };
}
function create(c) {
  const privateWindow = !!c.profile?.incognito, file = !privateWindow && c.userData ? path.join(c.userData, 'archived-tabs.json') : null;
  const data = file ? store.readJson(file, MAX_FILE) : null;
  let entries = data?.v === 1 && Array.isArray(data.entries) ? data.entries.slice(0, MAX).map(clean).filter((e, i, all) => e && all.findIndex(x => x?.id === e.id) === i) : [];
  function commit(next) {
    let room = MAX_FILE - 100; // §457: the oldest go, as at MAX; a bigger file would not be read again
    next = next.filter(e => (room -= Buffer.byteLength(JSON.stringify(e)) + 1) >= 0);
    if (file && store.writePrivate(file, JSON.stringify({ v: 1, entries: next })) === false) return false;
    entries = next;
    require('./resume').recentChanged(c.profile);
    return true;
  }
  function search(text = '', limit = 50) {
    if (privateWindow || typeof text !== 'string' || text.length > 200 || !Number.isInteger(limit) || limit < 1 || limit > MAX) return [];
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter(e => words.every(w => `${e.title} ${e.url} ${e.space}`.toLowerCase().includes(w))).slice(0, limit).map(e => ({ ...e }));
  }
  function remove(id) {
    const next = entries.filter(e => e.id !== id);
    return next.length !== entries.length && commit(next);
  }
  return { search, remove, has: id => entries.some(e => e.id === id), clear: () => commit([]), // 155: with Clear history
    add(tab, at = Date.now()) {
      if (privateWindow) return null;
      const entry = clean({ ...tab, title: String(tab?.title || '').slice(0, 300), id: crypto.randomBytes(8).toString('hex'), at });
      if (!entry) return null;
      return commit([entry, ...entries].slice(0, MAX)) ? { ...entry } : null;
    },
    reopen(m, id = entries[0]?.id) {
      const e = entries.find(e => e.id === id);
      if (!e || privateWindow) return null;
      const tab = m.create({ url: e.url, space: m.spaces.has(e.space) ? e.space : m.spaces.defaultId() });
      if (tab != null) remove(id);
      return tab;
    }, dispose() {} };
}
const of = require('./profiles').scoped(create);
function eligible(t, hours, now, busy = new Set()) {
  return [12, 24, 168].includes(hours) && Number.isFinite(t.lastUsedAt) && now - t.lastUsedAt >= hours * 3600000 &&
    !t.visible && !t.pinned && !t.audible && !t.split && !t.panel && !t.internal && !t.isHome && !t.mediaPlaying && !t.pip && !t.loading && !t.gated && !t.ownerTyping && !t.temporary && !t.tour && !busy.has(t.id) && !!webUrl(t.url);
}
function tick(m, now = Date.now(), busy = new Set()) {
  const P = m.profile;
  if (!P || P.incognito) return 0;
  const hours = require('./settings-store').of(P).get('navigation').archiveHours;
  let count = 0;
  for (const t of m.resourceTabs()) {
    if (!eligible(t, hours, now, busy)) continue;
    const entry = of(P).add(t, now);
    if (!entry) continue;
    const snapshot = require('./nav-extras').snapshotTab(m, t.id);
    if (m.close(t.id, { quiet: true })) {
      require('./nav-extras').onClosed({ ...snapshot, archivedId: entry.id }, P); count++;
    } else of(P).remove(entry.id);
  }
  return count;
}
module.exports = { create, of, eligible, tick, clean, MAX };
