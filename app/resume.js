// Hourly snapshots and explicitly deferred sessions, bounded by age and total bytes.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { readJson, writePrivate } = require('./store');
const profiles = require('./profiles'), session = require('./session');
const LIMIT = 24 * 1024 * 1024, HOUR = 3600000;
function prune(rows, days, now) {
  rows = rows.filter(r => Number.isFinite(r.at) && r.at <= now && r.at >= now - days * 86400000).sort((a, b) => b.at - a.at);
  // An automatic capture in the same hour must not evict the interrupted
  // windows that the owner just put aside. The normal retention period applies.
  const protectedAt = rows.find(r => r.interrupted)?.at;
  let left = LIMIT - 64;
  const kept = new Set(), keep = r => {
    const size = Buffer.byteLength(JSON.stringify(r)) + 1;
    if (size <= left) { kept.add(r); left -= size; }
  };
  if (protectedAt !== undefined) for (const r of rows) if (r.interrupted && r.at === protectedAt) keep(r);
  for (const r of rows) if (!kept.has(r)) keep(r);
  return rows.filter(r => kept.has(r));
}
// Resume is an unsigned library. Do not copy a session's local-folder grants.
function cleanState(state) {
  const clean = state && session.cleanSpace(state);
  if (!clean) return null;
  for (const t of clean.list) delete t.fileRoots;
  return { tabs:clean.list, ...(clean.splits.length ? { splits:clean.splits } : {}), ...(clean.groups.length ? { groups:clean.groups } : {}) };
}
function create(c) {
  const P = c.profile, file = P.incognito ? null : path.join(c.userData, 'resume.json');
  const raw = file && readJson(file, LIMIT);
  const data = file && require('./data-format').readable(file, raw) && raw;
  let rows = [], timer, pending = null;
  for (const r of (Array.isArray(data?.items) ? data.items : [])) {
    if (!/^[a-f0-9]{16}$/.test(r?.id) || typeof r.space !== 'string') continue;
    const state = cleanState(r.state);
    if (!state) continue;
    rows.push({ id:r.id, space:r.space.slice(0,64), name:String(r.name || r.space).slice(0,24), at:r.at, state,
      ...(r.interrupted === true ? {interrupted:true} : {}),
      ...(r.interrupted && Number.isInteger(r.window) && r.window >= 1 && r.window <= 8 ? {window:r.window} : {}) });
  }
  const last = new Map();
  const days = () => P.incognito ? 30 : require('./settings-store').of(P).get('resume').days;

  // A missed write must not release the session file for replacement. Keep
  // the old snapshot on disk and retry on the next save, even across windows.
  function flushDeferred() {
    if (!pending) return true;
    try {
      const kept = prune([...pending, ...rows], days(), Date.now());
      if (pending.some(r => !kept.includes(r))) return false;
      const json = JSON.stringify({v:1,items:kept});
      if (writePrivate(file, json) === false) return false;
      // A store left alone after a failed read refuses writes without throwing.
      if (fs.readFileSync(file, 'utf8') !== json) return false;
      rows = kept; pending = null; return true;
    } catch { return false; }
  }
  function defer(saved, names) {
    if (!file) return false;
    const bodies = [saved, ...(saved.windows || [])], at = Date.now();
    const batch = [];
    for (const [i, body] of bodies.entries()) {
      for (const [space,tabs] of Object.entries(body.spaces)) {
        const state = cleanState({tabs,groups:body.groups?.[space],splits:body.splits?.[space]});
        if (!state) continue;
        batch.push({id:crypto.randomBytes(8).toString('hex'), space, name:names[space] || space, at, state,
          interrupted:true, ...(bodies.length > 1 ? {window:i+1} : {})});
      }
    }
    if (!batch.length) return true;
    pending = batch;
    try {
      // Only older writers can exceed the normal session budget. Keep
      // destinations and the current entry of each history before artwork.
      session.encodeSession(batch, batch.flatMap(r => r.state.tabs), LIMIT - 128);
    } catch { return false; }
    return flushDeferred();
  }
  function capture(all, now = Date.now()) {
    if (!file || !flushDeferred()) return;
    let changed = false;
    for (const [space, data] of Object.entries(all.spaces || {})) {
      const state = cleanState(session.keepSpace(data));
      if (!state) continue;
      const key = JSON.stringify(state);
      if (key === last.get(space)) continue;
      last.set(space, key); changed = true;
      const hour = Math.floor(now / HOUR);
      rows = rows.filter(r => r.interrupted || r.space !== space || Math.floor(r.at / HOUR) !== hour);
      rows.push({ id: crypto.randomBytes(8).toString('hex'), space, name: all.names?.[space] || space, at: now, state });
    }
    const kept = prune(rows, days(), now); changed ||= kept.length !== rows.length; rows = kept;
    if (!changed) return;
    writePrivate(file, JSON.stringify({ v: 1, items: rows }));
  }
  const available = () => {
    rows = prune(rows, days(), Date.now());
    return pending ? [...pending,...rows] : rows;
  };
  return { capture, defer, flushDeferred,
    schedule(snapshot) { if (!file) return; clearTimeout(timer); timer = setTimeout(() => { timer = null; try { capture(snapshot()); } catch { process.stderr.write('session history not saved\n'); } }, 1500); timer.unref?.(); },
    list() { return available().map(r => ({ ...r, state: { ...r.state, tabs: r.state.tabs.map(t => { const { history, ...publicTab } = t; return publicTab; }) } })); },
    get: id => available().find(r => r.id === id),
    clear() {
      if (file && writePrivate(file, JSON.stringify({ v: 1, items: [] })) === false) return false;
      clearTimeout(timer); rows = []; pending = null; last.clear(); return true;
    },
    dispose() { clearTimeout(timer); } };
}
const of = profiles.scoped(create);
function apply(m, row, { mode, selected } = {}) {
  if (!['replace', 'new', 'selected'].includes(mode)) throw new Error('Choose how to resume');
  const clean = session.cleanSpace(row.state); if (!clean) throw new Error('This state is empty');
  let name = 'Resumed ' + new Date(row.at).toLocaleDateString();
  if (mode === 'new') { let n = 2; const base = name.slice(0, 19); while (m.spaces.list().some(s => s.name.toLowerCase() === name.toLowerCase())) name = base + ' ' + n++; }
  const local = t => t.url.startsWith('file:');
  if (mode !== 'selected' && clean.list.some(local)) throw new Error('Reopen local files from disk');
  const target = mode === 'new' ? m.spaces.create(name.slice(0, 24)) : m.currentSpace();
  const old = mode === 'replace' ? m.list().tabs.map(t => t.id) : [];
  if (mode === 'replace' && (require('./agent').isBusy(m.profile) || require('./takeover').list(m.profile).length || old.some(id => m.isOwnerTyping(id)))) throw new Error('Finish work in this space first');
  const chosen = mode === 'selected' ? new Set(Array.isArray(selected) ? selected : []) : null;
  const ids = clean.list.map((t, i) => local(t) || (chosen && !chosen.has(i)) ? null : m.create({ url: t.url, owner: false, history: t.history, activate: false, space: target, lazy: true }));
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
  const reviews = new WeakMap();
  ctx.handle('resume:open', (_, { W }) => ({ ok: true, id: W.tabs.openInternal('resume') }));
  ctx.handle('resume:list', (_, { profile }) => ({ ok: true, items: of(profile).list() }), 'resume');
  ctx.handle('resume:apply', ({ id, mode, selected, review }, { profile, W, sender }) => {
    const m = W.tabs, row = of(profile).get(id);
    if (!row) return {ok:false, error:'not-found', message:'This session is no longer available'};
    if (m.wcOf(m.activeId()) !== sender) return {ok:false, message:'Return to Resume to open tabs'};
    if (mode === 'review' || mode === 'replace') {
      // Bind the destructive action to the pages the owner reviewed in this
      // specific window. Never close tabs opened or navigated in the meantime.
      const {tabs, space, spaceLabel} = m.list();
      const stamp = crypto.createHash('sha256').update(JSON.stringify([id,space,spaceLabel,
        tabs.map(t=>[t.id,t.url,t.pinned,t.group,t.split?.with])])).digest('hex');
      if (mode === 'review') {
        const key = crypto.randomBytes(12).toString('hex');
        reviews.set(sender, {key,stamp});
        return {ok:true, key, name:spaceLabel, count:tabs.filter(t=>!t.homeItem && t.id!==m.activeId()).length};
      }
      const prev = reviews.get(sender);
      reviews.delete(sender);
      if (!prev || prev.key !== review || prev.stamp !== stamp)
        return {ok:false, message:'Tabs changed. Review them again.'};
    }
    return apply(m, row, { mode, selected });
  }, 'resume');
}
module.exports = { of, create, prune, apply, register, LIMIT };
if (require.main === module) require('./test/phase-f').resume().catch(e => { console.error(e); process.exitCode = 1; });
