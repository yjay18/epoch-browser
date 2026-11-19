// Owner activity and turn-local research groups. No Electron, timers, storage or page content.
'use strict';
const { MAX_NAME, cleanName, nextColor } = require('./tab-groups');
const validTime = (value, now = Date.now()) => Number.isSafeInteger(value) && value >= 0 && value <= now;
const metadata = (tab, now = Date.now()) => validTime(tab.lastActiveAt, now) ? { lastActiveAt: tab.lastActiveAt } : {};
const minutesAgo = (tab, now = Date.now()) => validTime(tab.lastActiveAt, now) ? Math.max(0, (now - tab.lastActiveAt) / 60000) : 0;
const touch = (tab, now = Date.now()) => { tab.lastActiveAt = now; };
// §237: freeze recency while the owner walks it; seenAt breaks same-millisecond ties.
function mruSnapshot(rows, active) {
  const ids = [...rows].sort((a, b) => b.lastActiveAt - a.lastActiveAt || (b.seenAt || 0) - (a.seenAt || 0)).map(t => t.id);
  return { ids: [active, ...ids.filter(id => id !== active)].filter(id => ids.includes(id)), index: 0 };
}
function mruStep(cycle, direction, exists) {
  for (let n = 0; n < cycle.ids.length; n++) {
    cycle.index = (cycle.index + direction + cycle.ids.length) % cycle.ids.length;
    const id = cycle.ids[cycle.index];
    if (exists(id)) return id;
  }
  return null;
}
const protectedTab = (m, tab) => tab.id === m.activeId() || !!tab.pinned || !!tab.audible || !!m.isOwnerTyping?.(tab.id);
function inactive(m, tab, minutes, now = Date.now()) {
  return !protectedTab(m, tab) && validTime(tab.lastActiveAt, now) && minutesAgo(tab, now) >= minutes;
}
function filter(m, rows, input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'inactiveFor')) throw Error('invalid tab filter');
  if (input.inactiveFor === undefined) return rows;
  if (typeof input.inactiveFor !== 'number' || !Number.isFinite(input.inactiveFor) || input.inactiveFor < 0) throw Error('inactiveFor must be minutes, zero or more');
  return rows.filter(tab => inactive(m, tab, input.inactiveFor, now));
}
function selectionUnchanged(m, ids, selected) {
  const rows = Object.values(m.listAll().spaces).flatMap(s => s.tabs);
  return ids.every(id => {
    const t = rows.find(t => t.id === id), was = selected.get(id);
    return t && was && t.lastActiveAt === was.at && inactive(m, t, was.minutes);
  });
}
function closeDetails(m, ids) {
  const rows = Object.values(m.listAll().spaces).flatMap(s => s.tabs);
  return ids.map(id => {
    const t = rows.find(t => t.id === id); let host = '';
    try { host = new URL(t.url).host.slice(0, 60); } catch {}
    return require('./chat-consent').quote(String(t.title || '').slice(0, 60)) + (host ? ' · ' + host : '');
  }).join('\n');
}
const groupName = value => {
  const text = String(value || '').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  const name = cleanName(text) || 'Research';
  return name[0].toUpperCase() + name.slice(1).toLowerCase();
};
function researchTurn(m, title) {
  const opened = new Map(), seen = new Set(), moves = new Map();
  let group = null, name = '';
  function sync() {
    const rows = Object.values(m.listAll().spaces).flatMap(s => s.tabs), eligible = [];
    for (const t of rows) {
      if (!opened.has(t.id)) continue;
      const expected = opened.get(t.id);
      // A pin, split with an owner's tab, a changed group or a move belongs to the owner now.
      if (t.pinned || (t.split && !opened.has(t.split.with)) || t.group != expected || (m.movesOf?.(t.id) || 0) !== moves.get(t.id)) { opened.delete(t.id); continue; }
      if (!t.internal && !t.isHome && /^https?:/i.test(t.url)) eligible.push(t);
    }
    const existing = group == null ? null : m.groupOf(group);
    if (group != null && !existing) return;
    const space = existing?.space || eligible[0]?.space, mine = eligible.filter(t => t.space === space);
    if (group == null) {
      if (mine.length < 2) return;
      name = groupName(title());
      group = m.group(mine.map(t => t.id), { name, color: nextColor((m.listAll().spaces[space]?.groups || []).map(g => g.color)) });
      if (group == null) return;
      for (const t of mine) opened.set(t.id, group);
    } else {
      const fresh = mine.filter(t => t.group == null).map(t => t.id);
      if (fresh.length && m.addToGroup(fresh, group)) for (const id of fresh) opened.set(id, group);
      const next = groupName(title());
      if (existing.name === name && next !== name) { m.updateGroup(group, { name: next }); name = next; }
    }
  }
  return { add(id) { if (!seen.has(id)) { seen.add(id); opened.set(id, undefined); moves.set(id, m.movesOf?.(id) || 0); } sync(); }, sync };
}
module.exports = { validTime, metadata, minutesAgo, touch, mruSnapshot, mruStep, inactive, filter, selectionUnchanged, closeDetails, groupName, researchTurn };
