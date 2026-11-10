// One latest meaningful state per active hour and space, bounded by age and total bytes.
'use strict';
const path = require('node:path'), crypto = require('node:crypto');
const { readJson, writePrivate } = require('./store');
const profiles = require('./profiles'), session = require('./session');
const LIMIT = 24 * 1024 * 1024, HOUR = 3600000;
function prune(rows, days, now) {
  rows = rows.filter(r => Number.isFinite(r.at) && r.at <= now && r.at >= now - days * 86400000).sort((a, b) => b.at - a.at);
  let size = 64;
  return rows.filter(r => { size += Buffer.byteLength(JSON.stringify(r)); return size <= LIMIT; });
}
function create(c) {
  const P = c.profile, file = P.incognito ? null : path.join(c.userData, 'resume.json');
  let rows = file ? readJson(file, LIMIT)?.items || [] : [], timer;
  rows = Array.isArray(rows) ? rows.filter(r => /^[a-f0-9]{16}$/.test(r?.id) && typeof r.space === 'string' && r.state && session.cleanSpace(r.state)) : [];
  rows = rows.map(r => { const clean = session.cleanSpace(r.state); return { id: r.id, space: r.space.slice(0, 64), name: String(r.name || r.space).slice(0, 24), at: r.at, state: { tabs: clean.list, splits: clean.splits, groups: clean.groups } }; });
  const last = new Map();
  const days = () => P.incognito ? 30 : require('./settings-store').of(P).get('resume').days;
  function capture(all, now = Date.now()) {
    if (!file) return;
    let changed = false;
    for (const [space, data] of Object.entries(all.spaces || {})) {
      const kept = session.keepSpace(data);
      if (!kept.tabs.length) continue;
      const clean = session.cleanSpace(kept), state = { tabs: clean.list, ...(clean.splits.length ? { splits: clean.splits } : {}), ...(clean.groups.length ? { groups: clean.groups } : {}) }, key = JSON.stringify(state);
      if (!state.tabs.length || key === last.get(space)) continue;
      last.set(space, key); changed = true;
      const hour = Math.floor(now / HOUR);
      rows = rows.filter(r => r.space !== space || Math.floor(r.at / HOUR) !== hour);
      rows.push({ id: crypto.randomBytes(8).toString('hex'), space, name: all.names?.[space] || space, at: now, state });
    }
    const kept = prune(rows, days(), now); changed ||= kept.length !== rows.length; rows = kept;
    if (!changed) return;
    writePrivate(file, JSON.stringify({ v: 1, items: rows }));
  }
  return { capture, schedule(snapshot) { if (!file) return; clearTimeout(timer); timer = setTimeout(() => { timer = null; try { capture(snapshot()); } catch { process.stderr.write('session history not saved\n'); } }, 1500); timer.unref?.(); },
    list() { rows = prune(rows, days(), Date.now()); return rows.map(r => ({ ...r, state: { ...r.state, tabs: r.state.tabs.map(t => { const { history, ...publicTab } = t; return publicTab; }) } })); },
    get: id => { rows = prune(rows, days(), Date.now()); return rows.find(r => r.id === id); },
    clear() { clearTimeout(timer); rows = []; last.clear(); if (file) writePrivate(file, JSON.stringify({ v: 1, items: [] })); }, // 155: with Clear history
    dispose() { clearTimeout(timer); } };
}
const of = profiles.scoped(create);
function apply(m, row, { mode, selected } = {}) {
  if (!['replace', 'new', 'selected'].includes(mode)) throw new Error('Choose how to resume');
  const clean = session.cleanSpace(row.state); if (!clean) throw new Error('This state is empty');
  let name = 'Resumed ' + new Date(row.at).toLocaleDateString();
  if (mode === 'new') { let n = 2; const base = name.slice(0, 19); while (m.spaces.list().some(s => s.name.toLowerCase() === name.toLowerCase())) name = base + ' ' + n++; }
  const target = mode === 'new' ? m.spaces.create(name.slice(0, 24)) : m.currentSpace();
  const old = mode === 'replace' ? m.list().tabs.map(t => t.id) : [];
  if (mode === 'replace' && (require('./agent').isBusy(m.profile) || require('./takeover').list(m.profile).length || old.some(id => m.isOwnerTyping(id)))) throw new Error('Finish work in this space first');
  const chosen = mode === 'selected' ? new Set(Array.isArray(selected) ? selected : []) : null;
  const ids = clean.list.map((t, i) => chosen && !chosen.has(i) ? null : m.create({ url: t.url, history: t.history, activate: false, space: target, lazy: true }));
  if (!ids.some(id => id != null)) throw new Error('Choose tabs to open');
  const active = ids[clean.list.findIndex(t => t.active)] || (mode === 'selected' ? ids.find(Boolean) : m.homeTab({ create: true, space: target }));
  m.activate(active);
  old.forEach(id => m.close(id));
  clean.list.forEach((t, i) => { if (ids[i] && t.pinned) m.pin(ids[i], true); });
  clean.groups.forEach((g, i) => { const group = ids.filter((id, j) => id && clean.list[j].group === i); if (group.length) m.group(group, g); });
  clean.splits.forEach(p => { if (ids[p.a] && ids[p.b]) m.split(ids[p.a], ids[p.b], { ratio: p.ratio, activate: false }); });
  m.activate(active);
  return { ok: true };
}
function register(ctx) {
  ctx.handle('resume:open', (_, { profile }) => ({ ok: true, id: require('./tabs').of(profile).openInternal('resume') }));
  ctx.handle('resume:list', (_, { profile }) => ({ ok: true, items: of(profile).list() }), 'resume');
  ctx.handle('resume:apply', ({ id, mode, selected }, { profile }) => { const row = of(profile).get(id); if (!row) throw new Error('This state is gone'); return apply(require('./tabs').of(profile), row, { mode, selected }); }, 'resume');
}
module.exports = { of, create, prune, apply, register, LIMIT };
if (require.main === module) require('./test/phase-f').resume().catch(e => { console.error(e); process.exitCode = 1; });
