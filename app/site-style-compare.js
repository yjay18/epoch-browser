// Compare belongs to a live tab manager, never to a profile or saved style.
'use strict';
const managers = new WeakMap();
function state(m) {
  if (!managers.has(m)) managers.set(m, { bypass: new Map(), pairs: new Map(), cleanup: new Map() });
  return managers.get(m);
}
const bypassed = (m, id, host) => state(m).bypass.get(id) === host;
const source = (m, id) => [...state(m).pairs].find(([, other]) => other === id)?.[0] ?? id;
function close(m, id) {
  const s = state(m), owner = source(m, id), other = s.pairs.get(owner);
  if (other === undefined) return false;
  s.pairs.delete(owner); s.bypass.delete(other); s.cleanup.get(owner)?.();
  m.unsplit(owner);
  if (m.has(other)) m.close(other, { quiet: true });
  if (m.has(owner)) m.activate(owner);
  return true;
}
function toggle(m, t, host) {
  if (close(m, t.id)) return { ok: true, compare: false };
  // Defer loading until the bypass exists, including the first document's watcher.
  const other = m.create({ url: t.url, space: t.space, activate: false, lazy: true });
  const s = state(m); s.bypass.set(other, host); s.pairs.set(t.id, other);
  watch(m, t.id);
  if (t.pinned) m.pin(other, true);
  if (t.group != null) m.addToGroup([other], t.group);
  const r = m.split(other, t.id, { focus: 'right' });
  if (!r.ok) { close(m, t.id); return r; }
  return { ok: true, compare: true, tabId: other };
}
function watch(m, id) {
  const s = state(m), owner = source(m, id), other = s.pairs.get(owner);
  if (other === undefined) return;
  s.cleanup.get(owner)?.();
  const a = m.wcOf(owner), b = m.wcOf(other);
  const ended = () => { if (!m.has(owner)) close(m, owner); };
  const gone = () => {
    if (m.has(other)) return; // Renderer replacement keeps this tab's bypass.
    s.bypass.delete(other); s.pairs.delete(owner); s.cleanup.get(owner)?.();
  };
  a.once('destroyed', ended); b.once('destroyed', gone);
  s.cleanup.set(owner, () => { a.removeListener('destroyed', ended); b.removeListener('destroyed', gone); s.cleanup.delete(owner); });
}
const active = (m, id) => state(m).pairs.has(source(m, id));
module.exports = { watch, active, bypassed, source, close, toggle };
