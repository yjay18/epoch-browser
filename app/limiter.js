// Soft resource budgets. Metrics include the whole app; only this profile's safe background tabs are candidates.
'use strict';
const os = require('node:os');
const tabs = require('./tabs');
const settings = require('./settings-store');
const throttled = new Map();
let ctx, timer, running = false;
const cfg = P => settings.of(P).get('limiter');
const busy = P => new Set(require('./takeover').list(P).flatMap(t => t.tabs || []));
function eligible(t, used) {
  return !t.visible && !t.pinned && !t.split && !t.audible && !t.mediaPlaying && !t.video && !t.pip && !t.ownerTyping && !t.gated && !t.lazy && !t.sleeping && !t.isHome && !t.internal && !t.loading && !used.has(t.id);
}
function totals(metrics) {
  return { ramMB: metrics.reduce((n, x) => n + (x.memory?.workingSetSize || 0) / 1024, 0), cpu: metrics.reduce((n, x) => n + (x.cpu?.percentCPUUsage || 0), 0) };
}
function snapshot(P) {
  const metrics = ctx.app.getAppMetrics(), byPid = new Map(metrics.map(x => [x.pid, x]));
  const rows = tabs.allManagers().filter(m => m.profile?.id === P.id).flatMap(m => m.resourceTabs());
  const counts = new Map();
  for (const t of rows) { const pid = t.wc.getOSProcessId(); counts.set(pid, (counts.get(pid) || 0) + 1); }
  const top = rows.map(t => { const pid = t.wc.getOSProcessId(); return { id: t.id, title: t.title, sleeping: !!t.sleeping, canSleep: eligible(t, busy(P)),
    ramMB: (byPid.get(pid)?.memory?.workingSetSize || 0) / 1024 / counts.get(pid), shared: counts.get(pid) > 1 }; }).sort((a, b) => b.ramMB - a.ramMB).slice(0, 5);
  return { ok: true, ...totals(metrics), totalGB: os.totalmem() / 1024 ** 3, breakdown: require('./w6-memory').snapshot(P, ctx, metrics).breakdown, top, limiter: cfg(P), schedules: settings.of(P).get('schedules'), teaching: settings.of(P).get('teaching'), backgroundAgent: settings.of(P).get('backgroundAgent') };
}
/** A process shared with a visible tab, shell, panel or ghost must never be demoted. */
function throttle() {
  if (!ctx) return;
  const all = require('electron').webContents.getAllWebContents(), hidden = new Map(), levels = new Map();
  for (const m of tabs.allManagers()) for (const t of m.resourceTabs()) {
    if (cfg(m.profile).cpu && eligible(t, busy(m.profile))) { hidden.set(t.wc.id, t.wc); levels.set(t.wc.id, cfg(m.profile).cpu === true ? 2 : cfg(m.profile).cpu); }
  }
  for (const wc of all) {
    if (wc.isDestroyed()) continue;
    if (hidden.has(wc.id) && !throttled.has(wc.id)) {
      const before = { wc, background: wc.getBackgroundThrottling(), fps: wc.isOffscreen() ? wc.getFrameRate() : null };
      throttled.set(wc.id, before); wc.setBackgroundThrottling(true);
      if (before.fps != null) wc.setFrameRate([0, 15, 5, 1][levels.get(wc.id)]);
    } else if (hidden.has(wc.id) && throttled.has(wc.id)) {
      if (throttled.get(wc.id).fps != null) wc.setFrameRate([0, 15, 5, 1][levels.get(wc.id)]);
    } else if (!hidden.has(wc.id) && throttled.has(wc.id)) {
      const before = throttled.get(wc.id); wc.setBackgroundThrottling(before.background);
      if (before.fps != null) wc.setFrameRate(before.fps);
      throttled.delete(wc.id);
    }
  }
  for (const [id, s] of throttled) if (s.wc.isDestroyed()) throttled.delete(id);
  // §211: no os.setPriority demotion. An unprivileged process can raise a renderer's nice value but never lower it again
  // (macOS: EACCES), so a demoted tab stayed slow after it came back. Background throttling and frame rates are reversible.
}
async function tick() {
  if (running || !ctx) return;
  running = true;
  try {
    throttle();
    const rows = tabs.allManagers().flatMap(m => m.resourceTabs().map(t => ({ m, t, c: cfg(m.profile) }))).sort((a, b) => a.t.lastUsedAt - b.t.lastUsedAt);
    // Resample after each discard; a shared renderer or delayed release may leave the app above its soft budget.
    for (const { m, t, c } of rows) {
      const over = c.ramGB > 0 && totals(ctx.app.getAppMetrics()).ramMB > c.ramGB * 1024;
      const idle = c.sleepMinutes > 0 && Date.now() - t.lastUsedAt >= c.sleepMinutes * 60000;
      if ((over || idle) && eligible(t, busy(m.profile))) {
        await m.discard(t.id, () => eligible(m.resourceTabs().find(x => x.id === t.id) || { visible: true }, busy(m.profile)));
        // Let Chromium report the released renderer before selecting another candidate.
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  } finally { running = false; }
}
function register(c) {
  ctx = c;
  c.handle('limiter:action', async ({ id, op }, { profile: P }) => {
    if (!Number.isInteger(id) || !['sleep', 'close'].includes(op)) return { ok: false, error: 'bad-input' };
    const m = tabs.allManagers().find(m => m.profile?.id === P.id && !!m.profile.incognito === !!P.incognito && m.has(id));
    const t = m?.resourceTabs().find(t => t.id === id);
    if (!t || busy(P).has(id)) return { ok: false, error: 'busy' };
    if (op === 'close') return { ok: !!m.close(id) };
    if (!eligible(t, busy(P))) return { ok: false, error: 'busy' };
    return { ok: !!await m.discard(id, () => eligible(m.resourceTabs().find(t => t.id === id) || { visible: true }, busy(P))) };
  });
  c.handle('limiter:status', (_p, { profile }) => snapshot(profile));
  settings.onAnyChange((_P, key) => { if (key === 'limiter') throttle(); });
  timer = setInterval(() => tick().catch(() => {}), 5000); timer.unref();
  c.app.once('before-quit', () => { clearInterval(timer); });
}
module.exports = { register, tick, throttle, snapshot, totals, eligible };
