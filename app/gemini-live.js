// Main-only Gemini Live transport. Mint one constrained credential per socket and expose neither to a page.
'use strict';
const RATE = 16000, STT_MODEL = 'gemini-transcribe-live-1';
const invalid = () => Error('Gemini Live unavailable');

async function connect(endpoint, setup, signal, event, ended) {
  const now = Date.now();
  const response = await fetch(endpoint.base + '/auth_tokens', {
    method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': endpoint.key },
    body: JSON.stringify({ uses: 1, expireTime: new Date(now + 1800000).toISOString(),
      newSessionExpireTime: new Date(now + 60000).toISOString(), bidiGenerateContentSetup: setup })
  });
  if (!response.ok) throw Object.assign(invalid(), { mediaError: response.status === 401 ? 'no-key' : response.status === 429 ? 'quota' : 'api' });
  const body = await response.text();
  if (body.length > 64000) throw invalid();
  const { name } = JSON.parse(body);
  if (typeof name !== 'string' || !name.trim() || name.length > 8192 || name.includes(endpoint.key)) throw invalid();
  const url = new URL('/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained', endpoint.base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('access_token', name);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url.href);
    ws.binaryType = 'arraybuffer';
    let ready = false, closed = false;
    const timer = setTimeout(fail, 10000);
    function close() {
      if (closed) return;
      closed = true; clearTimeout(timer); signal.removeEventListener('abort', close);
      if (!ready) reject(invalid());
      try { ws.close(); } catch {}
    }
    function fail() {
      if (closed) return;
      close();
      if (ready) ended();
    }
    function send(message) {
      if (closed) return false;
      try {
        if (ws.bufferedAmount > 512000) throw invalid();
        ws.send(JSON.stringify(message)); return true;
      } catch { fail(); return false; }
    }
    signal.addEventListener('abort', close, { once: true });
    ws.onerror = ws.onclose = fail;
    ws.onopen = () => send({ setup });
    ws.onmessage = ({ data }) => {
      if (closed) return;
      try {
        if (data instanceof ArrayBuffer && data.byteLength <= 1024 * 1024) data = Buffer.from(data).toString('utf8');
        if (typeof data !== 'string' || data.length > 1024 * 1024 || data.includes(endpoint.key) || data.includes(name)) return fail();
        const value = JSON.parse(data);
        if (!value || value.error) return fail();
        if (!ready) {
          if (!value.setupComplete) return fail();
          ready = true; clearTimeout(timer); resolve({ send, close }); return;
        }
        event(value);
        if (value.goAway) fail();
      } catch { fail(); }
    };
  });
}
function sendAudio(socket, bytes) {
  return socket.send({ realtimeInput: { audio: { data: bytes.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } });
}
module.exports = { RATE, STT_MODEL, connect, sendAudio };
