const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/lab.html') {
  const call = (ch, p = {}) => ipcRenderer.invoke(ch, p);
  contextBridge.exposeInMainWorld('epochLab', {
    list: () => call('lab:list'),
    files: workspace => call('lab:files', { workspace }),
    read: (workspace, path) => call('lab:read', { workspace, path }),
    write: (workspace, path, text) => call('lab:write', { workspace, path, text }),
    create: (workspace, path) => call('lab:write', { workspace, path, text: '', create: true }),
    trash: (workspace, path) => call('lab:trash', { workspace, path }),
    export: (workspace, path) => call('lab:export', { workspace, path }),
    run: p => call('lab:run', p),
    widget: p => call('lab:widget', p),
    stop: id => call('lab:stop', { id }),
    tasks: () => call('takeover:list'),
    pause: (taskId, mode) => call('takeover:pause', { taskId, mode }),
    handBack: (taskId, note) => call('takeover:hand-back', { taskId, note }),
    prompts: () => call('prompt:list'),
    reply: (id, choice) => call('prompt:reply', { id, choice }),
    on: (event, cb) => {
      if (!['lab:update', 'takeover:update', 'prompt:ask', 'prompt:settled'].includes(event))
        throw Error('unknown event');
      const h = (_, d) => cb(d);
      ipcRenderer.on(event, h);
      return () => ipcRenderer.removeListener(event, h);
    }
  });
}
