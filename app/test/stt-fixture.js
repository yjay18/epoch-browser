// Local RFC6455 fake; no dependency, keys, microphone, files or external network.
'use strict';
const http = require('node:http'), crypto = require('node:crypto');
function send(socket, event) {
  const data = Buffer.from(JSON.stringify(event)), header = Buffer.alloc(data.length < 126 ? 2 : 4); header[0] = 129;
  if (data.length < 126) header[1] = data.length; else { header[1] = 126; header.writeUInt16BE(data.length, 2); }
  socket.write(Buffer.concat([header, data]));
}
function attachSocket(server, sockets, accepts, connected) {
  server.on('upgrade', (req, socket) => {
    if (!accepts(req)) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\nSec-WebSocket-Protocol: realtime\r\n\r\n');
    sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
    const receive = connected(e => send(socket, e));
    let buffer = Buffer.alloc(0);
    socket.on('data', data => {
      buffer = Buffer.concat([buffer, data]);
      while (buffer.length >= 2) {
        const opcode = buffer[0] & 15, masked = !!(buffer[1] & 128); let length = buffer[1] & 127, offset = 2;
        if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
        else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
        if (length > 1024 * 1024 || !masked) { socket.destroy(); return; }
        if (buffer.length < offset + 4 + length) return;
        const mask = buffer.subarray(offset, offset + 4), body = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length)); buffer = buffer.subarray(offset + 4 + length);
        for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
        if (opcode === 8) { socket.end(Buffer.from([136, 0])); return; }
        if (opcode !== 1) continue;
        let e; try { e = JSON.parse(body); } catch { socket.destroy(); return; }
        receive(e);
      }
    });
  });
}
async function create() {
  const sockets = new Set(), events = [], requests = [], connections = [], sessions = []; let serial = 0, reject = false;
  const server = http.createServer((req, res) => {
    requests.push(req.url); req.resume(); res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/realtime/client_secrets' && !reject) res.end(JSON.stringify({ value: 'ephemeral-local-fixture' }));
    else { res.statusCode = 403; res.end('{}'); }
  });
  attachSocket(server, sockets, req => {
    connections.push({ host: req.headers.host, path: req.url });
    return req.url === '/v1/realtime?intent=transcription' && !reject;
  }, send => {
    let id = 'turn-' + ++serial, appended = false;
    return e => {
      events.push(e.type); // Never retain PCM or auth values.
      if (e.type === 'session.update') { sessions.push(e.session); send({ type: 'session.updated', session: { type: 'transcription' } }); }
      if (e.type === 'input_audio_buffer.append' && !appended) { appended = true; send({ type: 'conversation.item.input_audio_transcription.delta', item_id: id, content_index: 0, delta: 'Words as you speak ' }); }
      if (e.type === 'input_audio_buffer.commit' && appended) {
        send({ type: 'input_audio_buffer.committed', item_id: id });
        send({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, content_index: 0, transcript: 'Words as you speak.' });
        id = 'turn-' + ++serial; appended = false;
      }
    };
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { base: 'http://127.0.0.1:' + server.address().port + '/v1', events, requests, connections, sessions, reject: value => reject = value,
    error: () => { for (const s of sockets) send(s, { type: 'error', error: { message: 'synthetic failure' } }); },
    drop: () => { for (const s of sockets) s.destroy(); },
    close: async () => { for (const s of sockets) s.destroy(); await new Promise(r => server.close(r)); }
  };
}
// Node-only injected transport tests the same protocol against the same local WS fixture.
const nodeTransport = { async connect({ url, token, session, event, signal }) {
  if (!/^ws:\/\/127\.0\.0\.1:/.test(url)) throw Error('Loopback only');
  const ws = new WebSocket(url, ['realtime', 'openai-insecure-api-key.' + token]);
  const close = () => { ws.close(); signal?.removeEventListener('abort', close); }; signal?.addEventListener('abort', close, { once: true });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { close(); reject(Error('Timeout')); }, 2000);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'session.update', session }));
    ws.onmessage = e => { const value = JSON.parse(e.data); if (value.type === 'session.updated') { clearTimeout(timer); resolve(); } else event(value); };
    ws.onerror = ws.onclose = () => { clearTimeout(timer); reject(Error('Closed')); event({ type: 'error' }); };
  });
  return { send: e => ws.send(JSON.stringify(e)), close };
} };
module.exports = { create, nodeTransport, attachSocket };
