// Display and start-page editing for the existing routine shape; main owns validation.
'use strict';
(() => {
  function start(r) {
    const value = /^Open (https?:\/\/\S+)$/.exec(r.steps?.[0] || '')?.[1];
    try { const u = new URL(value); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? value : ''; } catch { return ''; }
  }
  function value(base, fields) {
    const oldStart = start(base), steps = [...(base.steps || [])], sites = [...(base.sites || [])];
    if (oldStart) steps.shift();
    if (!steps.length) steps.push(fields.goal.slice(0, 2000));
    else if (steps.length === 1 && steps[0] === base.goal?.slice(0, 2000)) steps[0] = fields.goal.slice(0, 2000);
    if (oldStart) { const origin = new URL(oldStart).origin, i = sites.indexOf(origin); if (i >= 0) sites.splice(i, 1); }
    if (fields.startUrl.trim()) { steps.unshift('Open ' + fields.startUrl.trim()); sites.unshift(fields.startUrl.trim()); }
    return { name: fields.name, goal: fields.goal, steps, sites, checks: base.checks || [], parameters: base.parameters || [], budgets: fields.budgets, triggers: fields.triggers, ...(fields.runMode && fields.runMode !== 'ask' ? { runMode: fields.runMode } : {}), paused: fields.paused };
  }
  const cost = n => '$' + (Number.isFinite(n) ? n : 0).toFixed(4);
  const status = s => ({ done: 'Done', failed: 'Failed', skipped: 'Skipped', interrupted: 'Interrupted', stopped: 'Stopped', waiting: 'Waiting', running: 'Running', 'Needs you': 'Needs you' })[s] || 'Unknown';
  function next(r, paused, now = Date.now()) {
    if (r.paused || paused) return 'Paused';
    const times = (r.clocks || []).map(c => c.next).filter(Number.isFinite), at = times.length ? Math.min(...times) : null;
    if (at !== null) { const minutes = Math.ceil((at - now) / 60000); return minutes <= 0 ? 'Due now' : minutes < 60 ? 'in ' + minutes + ' min' : minutes < 1440 ? 'in ' + Math.ceil(minutes / 60) + ' h' : 'in ' + Math.ceil(minutes / 1440) + ' d'; }
    return r.triggers?.some(t => t.kind === 'open') ? 'When Epoch opens' : r.triggers?.some(t => t.kind === 'change') ? 'Watching for changes' : 'No trigger';
  }
  // A name derived from the goal when the owner leaves Name empty; unique among the other schedules.
  function name(goal, taken = []) {
    let base = String(goal).replace(/\s+/g, ' ').trim().replace(/^\/+/, '').split(/(?<=[.!?])\s/)[0];
    if (base.length > 40) base = base.slice(0, 41).replace(/\s+\S*$/, '') || base.slice(0, 40);
    base = base.replace(/[\s.,;:!?]+$/, '') || 'Schedule';
    const used = new Set(taken.map(n => String(n).toLowerCase()));
    let out = base; for (let i = 2; used.has(out.toLowerCase()); i++) out = base + ' ' + i;
    return out;
  }
  // Short text for the set caps; empty when every cap is empty (no limit).
  const money = n => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
  const limits = b => [b?.spend != null && money(b.spend) + ' a run', b?.daily != null && money(b.daily) + ' a day', b?.steps != null && b.steps + ' steps', b?.minutes != null && b.minutes + ' min'].filter(Boolean).join(' · ');
  function when(at, now = Date.now()) {
    const d = new Date(at), today = new Date(now).toDateString(), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === today) return time;
    if (d.toDateString() === new Date(now - 86400e3).toDateString()) return 'Yesterday ' + time;
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + time;
  }
  const api = { start, value, cost, status, next, name, limits, when };
  if (typeof module === 'object') module.exports = api; else window.EpochScheduleFields = api;
})();
