// Built-in owner panel routing. Definitions and execution still belong to routines.js.
'use strict';
const S = require('./skill-format');
const ID = '$schedules';
function input(p, keys) {
  if (!S.plain(p) || Object.keys(p).some(k => !keys.includes(k))) S.bad('invalid schedule input');
}
function target(P, p) {
  if (P.incognito) S.bad('Schedules are unavailable in private windows');
  if (typeof p.id !== 'string' || !/^routine-[a-f0-9-]{36}$/.test(p.id) || !Number.isSafeInteger(p.version)) S.bad('invalid schedule');
  const r = require('./routines').of(P).get(p.id);
  if (!r || r.version !== p.version) S.bad('Schedule changed · reopen it');
  return r;
}
function open(c, W, view = 'list') {
  if (W.profile.incognito) S.bad('Schedules are unavailable in private windows');
  const store = require('./settings-store').of(W.profile), config = store.get('sidebar');
  if (!config.enabled) store.set('sidebar', { ...config, enabled: true });
  if (W.panelId !== ID && !require('./sidebar').open(W, ID)) return { ok: false, error: 'refused' };
  c.layoutWindow(W);
  const wc = W.schedulesView.webContents, go = () => { if (!wc.isDestroyed()) { wc.send('schedules:view', { view }); if (!c.isTest && W.win.isFocused()) wc.focus(); } };
  if (wc.isLoading()) wc.once('did-finish-load', go); else go();
  return { ok: true };
}
function register(c) {
  c.handle('schedules:pause', (p, { profile: P }) => {
    input(p, ['id', 'version', 'paused']); target(P, p);
    if (typeof p.paused !== 'boolean') S.bad('invalid pause state');
    require('./routines').pause(P, p.id, p.paused); changed(P); return { ok: true };
  }, 'schedules');
  c.handle('schedules:run-now', (p, { profile: P }) => {
    input(p, ['id', 'version', 'confirmed']); target(P, p);
    if (p.confirmed !== true) S.bad('Confirm Run now first');
    if (c.isTest) S.bad('Schedule execution is off in test mode');
    return require('./routines').run(P, p.id, { scheduled: true });
  }, 'schedules');
  c.handle('schedules:replay', async (p, { W, profile: P }) => {
    input(p, ['run', 'id']);
    const run = require('./routines').of(P).state.runs.find(r => r.id === p.run);
    if (typeof p.id !== 'string' || !run?.replays?.includes(p.id)) S.bad('Replay unavailable');
    require('./sidebar').close(W);
    if (!W.ghostsOpen) c.toggleGhosts(W);
    const wc = W.ghostView.webContents;
    if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
    wc.send('schedules:replay', { id: p.id }); return { ok: true };
  }, 'schedules');
  c.handle('schedules:chat', async (p, { W }) => {
    input(p, []);
    require('./sidebar').close(W);
    await c.openVoiceChat(W);
    W.dock.webContents.send('chat:update', { kind: 'schedule-input' });
    return { ok: true };
  }, 'schedules');
  function changed(P) {
    const pc = c.forProfile(P); pc.send('routines:update', {}); pc.sendToAll('settings', 'routines:update', {}); pc.sendToAll('ghosts', 'routines:update', {});
  }
}
module.exports = { ID, input, target, open, register };
