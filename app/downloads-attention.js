// In-memory button state, owned by one profile's download service (also used by UI fixtures).
'use strict';
((root) => {
  const running = d => d.state === 'progressing' || d.state === 'paused';
  function create(notify = () => {}, now = () => Date.now()) {
    const known = new Map(), unseen = new Set();
    let initialized = false, recentUntil = 0, revision = 0;
    const snapshot = () => ({ unseen: [...unseen], recentUntil, revision });
    const publish = () => { revision++; const state = snapshot(); notify(state); return state; };
    function activity(d, baseline = false) {
      const old = known.get(d.id);
      const changed = !old || old.state !== d.state || old.received !== d.received || old.total !== d.total;
      if (baseline ? !old && running(d) : changed) {
        if (!old || old.state !== d.state && !running(d)) unseen.add(d.id);
        recentUntil = now() + 30000;
      }
      known.set(d.id, { ...d });
    }
    function prune(items) {
      const ids = new Set(items.map(d => d.id));
      let changed = false;
      for (const id of known.keys()) if (!ids.has(id)) { known.delete(id); unseen.delete(id); changed = true; }
      if (!items.length && recentUntil) { recentUntil = 0; changed = true; }
      return changed;
    }
    return {
      snapshot,
      update(d) { activity(d); return publish(); },
      // Only a successful list establishes history; live updates never complete this baseline.
      replace(items) {
        const previous = snapshot();
        for (const d of items) activity(d, !initialized);
        initialized = true; prune(items);
        if (recentUntil === previous.recentUntil && unseen.size === previous.unseen.length && previous.unseen.every(id => unseen.has(id))) return previous;
        return publish();
      },
      prune(items) { if (prune(items)) publish(); },
      acknowledge(hasItems) { unseen.clear(); recentUntil = hasItems ? now() + 30000 : 0; return publish(); }
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { create };
  else root.EpochDownloadsAttention = { create };
})(typeof window === 'object' ? window : globalThis);
