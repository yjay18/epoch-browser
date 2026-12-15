// Chromium WebSocket transport: follows macOS proxy/VPN settings like §55 HTTP and Realtime WebRTC.
// A disposable, sandboxed transport document receives only an ephemeral secret, never the owner's key.
'use strict';
async function connect({ url, token, session, event, signal }) {
  const { WebContentsView, session: sessions } = require('electron');
  const view = new WebContentsView({ webPreferences: { session: sessions.fromPartition('epoch-http'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const wc = view.webContents; let timer, polling = false, closed = false;
  // Retain the owning view while connected; its collection destroys the detached WebContents.
  const close = () => { if (closed) return; closed = true; clearInterval(timer); signal?.removeEventListener('abort', close); if (!view.webContents.isDestroyed()) view.webContents.close(); };
  signal?.addEventListener('abort', close, { once: true });
  wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.on('will-navigate', e => e.preventDefault());
  const call = (op, arg) => wc.executeJavaScript(`window.epochSocket(${JSON.stringify(op)},${JSON.stringify(arg)})`);
  try {
    await wc.loadFile(require('node:path').join(__dirname, 'pages/transport/transcription-socket.html'));
    if (signal?.aborted || closed) throw Error('Stopped');
    await call('open', { url, token, session }); token = null;
    timer = setInterval(async () => { if (polling || closed) return; polling = true;
      try { for (const e of await call('poll')) event(e); } catch { event({ type: 'error' }); close(); } finally { polling = false; }
    }, 50); timer.unref?.();
    return { send: e => { if (!closed) call('send', e).catch(() => { event({ type: 'error' }); close(); }); }, close };
  } catch { close(); throw Error('Realtime unavailable'); }
}
module.exports = { connect };
