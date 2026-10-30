// Owner-only process inventory. End resolves an opaque row again; a shell never supplies an OS PID.
'use strict';
function measurements(rows, metrics, contents) {
  const byPid = new Map(metrics.map(m => [m.pid, m])), count = new Map();
  for (const wc of contents) { if (wc.isDestroyed()) continue; const pid = wc.getOSProcessId(); if (pid > 0) count.set(pid, (count.get(pid) || 0) + 1); }
  for (const row of rows) if (!row.wc && row.pid > 0) count.set(row.pid, (count.get(row.pid) || 0) + 1);
  return rows.map(({ wc, end, ...row }) => {
    const pid = wc && !wc.isDestroyed() ? wc.getOSProcessId() : row.pid || 0, metric = byPid.get(pid), shared = (count.get(pid) || 0) > 1;
    return { ...row, pid, shared, memory: metric ? metric.memory.workingSetSize / 1024 : null, cpu: metric ? metric.cpu.percentCPUUsage : null, canEnd: !!end };
  });
}
function inventory(P, { windows, managers, contents, ghosts, extensions }) {
  const rows = [], seen = new Set();
  const add = row => { if (row.wc?.isDestroyed() || (row.wc && seen.has(row.wc.id))) return; if (row.wc) seen.add(row.wc.id); rows.push(row); };
  for (const m of managers.filter(m => m.profile === P)) for (const t of m.resourceTabs()) add({ id: 'tab:' + t.id, kind: 'Tab', title: String(t.title).slice(0, 500), wc: t.wc,
    end: () => m.close(t.id) });
  for (const W of windows.filter(W => W.profile === P)) for (const [id, v] of W.panels || []) { if (v.webContents.isDestroyed()) continue; add({ id: 'panel:' + W.win.id + ':' + id, kind: 'Panel', title: v.webContents.getTitle().slice(0, 500), wc: v.webContents,
    end: () => { if (W.panelId === id) require('./sidebar').close(W); W.win.contentView.removeChildView(v); W.panels.delete(id); v.webContents.close(); return true; } }); }
  for (const g of ghosts) { if (g.view.webContents.isDestroyed()) continue; add({ id: 'ghost:' + g.id, kind: 'Ghost', title: g.view.webContents.getTitle().slice(0, 500), wc: g.view.webContents,
    end: () => require('./ghost').close(g.id, 'Ended in task manager', P) }); }
  for (const [ses, state] of extensions) {
    if (state.P !== P) continue;
    const endExtension = id => { if (!ses.extensions.getExtension(id)) return false; state.waiting?.delete(id); state.loaded.delete(id); try { ses.extensions.removeExtension(id); } catch {} return true; }; // as extensions.js unloadFrom
    for (const wc of contents) {
      if (wc.isDestroyed() || wc.session !== ses) continue;
      const id = /^chrome-extension:\/\/([a-p]{32})\//.exec(wc.getURL())?.[1], ext = id && ses.extensions.getExtension(id);
      if (ext) add({ id: 'extension:' + wc.id, kind: 'Extension', title: ext.name.slice(0, 500), wc, end: () => endExtension(id) });
    }
    for (const [version, worker] of Object.entries(ses.serviceWorkers.getAllRunning())) {
      const id = /^chrome-extension:\/\/([a-p]{32})\//.exec(worker.scriptUrl)?.[1], ext = id && ses.extensions.getExtension(id);
      if (!ext) continue;
      const wc = contents.find(w => !w.isDestroyed() && w.session === ses && w.getProcessId() === worker.renderProcessId);
      // Electron exposes a worker's Chromium id, but no OS PID when it has no WebContents.
      add({ id: 'worker:' + state.P.id + ':' + state.space + ':' + version, kind: 'Extension', title: ext.name.slice(0, 500) + ' · worker', pid: wc?.getOSProcessId() || 0, end: () => endExtension(id) });
    }
  }
  return rows;
}
function register(ctx) {
  const data = P => {
    const contents = require('electron').webContents.getAllWebContents();
    const rows = inventory(P, { windows: ctx.windows(), managers: require('./tabs').allManagers(), contents, ghosts: require('./ghost')._views(P), extensions: require('./extensions')._sessions() });
    return { rows, contents };
  };
  ctx.handle('tasks:open', (_p, { W }) => { require('./sidebar').close(W); return { ok: true, id: W.tabs.openInternal('tasks') }; });
  ctx.handle('tasks:list', (_p, { profile: P, W }) => {
    if (!W.tabs.list().tabs.some(t => t.id === W.tabs.activeId() && t.internal === 'tasks')) return { ok: false, error: 'not-open' };
    const { rows, contents } = data(P);
    return { ok: true, items: measurements(rows, ctx.app.getAppMetrics(), contents) };
  });
  ctx.handle('tasks:end', ({ id }, { profile: P, W }) => {
    if (typeof id !== 'string' || id.length > 160 || !W.tabs.list().tabs.some(t => t.id === W.tabs.activeId() && t.internal === 'tasks')) return { ok: false, error: 'bad-input' };
    const row = data(P).rows.find(r => r.id === id);
    return row?.end ? { ok: !!row.end() } : { ok: false, error: 'not-found' };
  });
}
module.exports = { inventory, measurements, register };
