// Pure home-theme preferences and arrival-only shuffle. No Electron, clocks, timers or storage authority.
'use strict';
const { designs, bundles } = require('./theme-registry');
const IDS = designs.map(d => d.id), idsFor = theme => (bundles.find(b => b.id === theme)?.designs || designs).map(d => d.id), GATE = 30 * 60 * 1000;
function normalize(raw = {}) {
  const theme = bundles.some(b => b.id === raw.theme) ? raw.theme : 'dotted', ids = idsFor(theme);
  return { v: 1, theme, current: ids.includes(raw.current) ? raw.current : null,
    chosenAt: Number.isSafeInteger(raw.chosenAt) && raw.chosenAt >= 0 ? raw.chosenAt : 0,
    pinned: ids.includes(raw.pinned) ? raw.pinned : null, shuffle: raw.shuffle !== false,
    shape: Number.isInteger(raw.shape) && raw.shape >= 1 && raw.shape <= 5 ? raw.shape : 1 };
}
function choose(ids, random) { return ids[Math.min(ids.length - 1, Math.max(0, Math.floor(random() * ids.length)))]; }
function arrive(raw, event, now, random = Math.random) {
  const s = normalize(raw);
  if (!['home', 'window', 'surface', 'newtab'].includes(event) || !bundles.find(b => b.id === s.theme)?.designs?.length) return s;
  const ids = idsFor(s.theme);
  const pick = s.pinned || (!s.current ? choose(ids, random) : s.current);
  // A new tab (§160) always moves Shuffle on; Home arrivals and new windows wait for the 30-minute gate.
  const due = event !== 'surface' && !s.pinned && s.shuffle && s.current && (event === 'newtab' || now - s.chosenAt >= GATE);
  const next = due && ids.length > 1 ? choose(ids.filter(id => id !== s.current), random) : pick;
  if (next !== s.current) return { ...s, current: next, chosenAt: now, shape: next === 'kinetic' ? choose([1, 2, 3, 4, 5], random) : s.shape };
  return s;
}
function configure(raw, patch, now, random = Math.random) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(k => !['theme', 'pinned', 'shuffle'].includes(k))) throw Error('Invalid theme choice');
  if ('theme' in patch && !bundles.some(b => b.id === patch.theme) || 'pinned' in patch && patch.pinned !== null && !idsFor(patch.theme || raw.theme).includes(patch.pinned) || 'shuffle' in patch && typeof patch.shuffle !== 'boolean') throw Error('Invalid theme choice');
  const s = normalize({ ...raw, ...patch });
  // An explicit pin is an immediate owner choice; toggling shuffle never consumes an arrival.
  if (s.pinned && s.current !== s.pinned) return { ...s, current: s.pinned, chosenAt: now, shape: s.pinned === 'kinetic' ? choose([1, 2, 3, 4, 5], random) : s.shape };
  return s;
}
module.exports = { IDS, GATE, normalize, arrive, configure };
