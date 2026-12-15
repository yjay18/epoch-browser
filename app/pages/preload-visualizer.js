// Each visualizer document receives only its own fixed channels.
const { contextBridge, ipcRenderer } = require('electron');
const receive = (name, fn) => ipcRenderer.on('viz:' + name, (_event, value) => fn(value));
const page = ipcRenderer.sendSync('epoch:internal-page');
if (page === 'pages/visualizer/listener.html') {
  contextBridge.exposeInMainWorld('epochViz', {
    captureId: () => ipcRenderer.invoke('viz:capture-id'),
    onAnalysis: fn => receive('analysis', fn),
    onConfig: fn => receive('config', fn),
    onLyricsPolicy: fn => receive('lyrics-policy', fn),
    clip: value => ipcRenderer.send('viz:lyrics-clip', value),
    onMute: fn => receive('mute', fn),
    onPCM: fn => receive('pcm', fn),
    frame: value => ipcRenderer.send('viz:frame', value),
    latency: value => ipcRenderer.send('viz:latency', value),
    status: value => ipcRenderer.send('viz:status', value)
  });
} else if (page === 'pages/visualizer.html') {
  contextBridge.exposeInMainWorld('epochViz', {
    look: value => ipcRenderer.send('viz:look', value),
    lyrics: value => ipcRenderer.invoke('viz:lyrics', value),
    onPolicy: fn => receive('policy', fn),
    pip: () => ipcRenderer.send('viz:pip'),
    restore: () => ipcRenderer.send('viz:restore'),
    onFrame: fn => receive('screen-frame', fn),
    subscribe: rate => ipcRenderer.send('viz:subscribe', rate),
    close: () => ipcRenderer.send('viz:close')
  });
}
