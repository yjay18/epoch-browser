// Preload for the ghost-panel internal page (pages/ghost.html) only. Web tabs never get a preload. OWNER: GHOST builder
// (pass 4). Contract: ARCHITECTURE.md 16 and 17.6.4 (pass 4.5). Main checks every call's sender too (tabs.isInternalSender(e, 'ghosts')).
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');

if (trustedPage === 'pages/ghost.html') {
  // ghost list changes, per-ghost live thumbnails, and (pass 4.5) which tasks are paused
  const EVENTS = ['routines:update', 'ghosts:view', 'ghosts:update', 'ghosts:thumb', 'takeover:update', 'schedules:replay'];
  const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
  contextBridge.exposeInMainWorld('epochGhost', {
    schedules: () => call('schedules:open', { view: 'settings' }),
    runs: () => call('routines:runs', {}),
    replays: () => call('replays:list', {}),
    replayFrame: (id, n) => call('replays:frame', { id, n }),
    list: previews => call('ghosts:list', previews === true ? { previews:true } : {}),
    close: () => call('ghosts:open', { close: true }),
    stop: id => call('ghosts:stop', { id }),
    steer: (ghostId, taskId, text) => call('ghosts:steer', { ghostId, taskId, text }),
    review: (ghostId, taskId, review) => call('ghosts:review', { ghostId, taskId, review }),
    takeOver: id => call('ghosts:take-over', { id }),   // pass 4.5: shown as "keep this tab, end task" (17.6.4)
    // pass 4.5 (ARCHITECTURE.md 17.6.4): "take over" pauses the ghost's task (mode 'pause' | 'see'); hand back resumes it
    pause: (id, mode) => call('ghosts:pause', { id, mode: mode === 'see' ? 'see' : 'pause' }),
    handBack: (id, note, taskId) => call('takeover:hand-back', { ghostId: id, taskId, note: typeof note === 'string' ? note : '' }),
    peek: (id, on) => call('ghosts:peek', { id, on: on === true }),
    tasks: () => call('takeover:list', {}),   // pass 4.5: this profile's paused/pausing tasks, for a panel opened mid-pause
    show: taskId => call('takeover:show', { taskId: typeof taskId === 'string' ? taskId : '' }), // a paused task's tab to the front
    on(event, cb) {
      if (!EVENTS.includes(event)) throw new Error('epochGhost.on: unknown event ' + event);
      const handler = (_e, data) => cb(data);
      ipcRenderer.on(event, handler);
      return () => ipcRenderer.removeListener(event, handler);
    }
  });
}
