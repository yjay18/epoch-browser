// No app bridge, preload, microphone or storage in this transport document.
'use strict';
(() => {
  let ws, events = [], failed = false;
  const push = e => { if (events.length >= 256) { events = [{ type: 'error' }]; failed = true; ws.close(); } else events.push(e); };
  window.epochSocket = async (op, arg) => {
    if (op === 'poll') { const result = events; events = []; return result; }
    if (op === 'send') { if (ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > 1024 * 1024) { push({ type: 'error' }); return; } ws.send(JSON.stringify(arg)); return; }
    if (op !== 'open' || ws) throw Error('Invalid socket');
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws?.close(); reject(Error('Timeout')); }, 10000);
      ws = new WebSocket(arg.url, ['realtime', 'openai-insecure-api-key.' + arg.token]); arg.token = null;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'session.update', session: arg.session }));
      ws.onmessage = e => {
        try { if (typeof e.data !== 'string' || e.data.length > 256000) throw Error(); const value = JSON.parse(e.data);
          if (value.type === 'session.updated' || value.type === 'transcription_session.updated') { clearTimeout(timer); resolve(); }
          else if (value.type === 'error') { clearTimeout(timer); reject(Error('Session unavailable')); push({ type: 'error' }); }
          else push(value);
        } catch { push({ type: 'error' }); }
      };
      ws.onerror = ws.onclose = () => { clearTimeout(timer); reject(Error('Connection ended')); if (!failed) push({ type: 'error' }); };
    });
  };
})();
