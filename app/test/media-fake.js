// Local-only OpenAI media fixture. Never records auth values or retains uploaded audio/image bytes.
'use strict';
const http = require('node:http');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN2kAAAAASUVORK5CYII=', 'base64');
const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(413)]);
async function create({ image = PNG, imageUsage, answer = 'Fixture image answer' } = {}) {
  const requests = []; let nextStatus = 200, failureMessage = 'Synthetic provider failure', redirectURL = null, delayMs = 0, active = 0, peak = 0, transcript = null, callSeq = 0;
  const server = http.createServer(async (req, res) => {
    active++; peak = Math.max(peak, active); res.once('close', () => active--);
    const headers = { ...req.headers }, authPresent = !!headers.authorization;
    delete headers.authorization; delete headers['x-api-key']; delete headers.cookie;
    const entry = { path: req.url, method: req.method, headers, authPresent, fields: [] }; requests.push(entry);
    const parts = []; let size = 0;
    for await (const bytes of req) { size += bytes.length; if (size > 65 * 1024 * 1024) { res.writeHead(413); res.end(); return; } parts.push(bytes); }
    let raw = Buffer.concat(parts), fields = new Map(); parts.length = 0;
    try {
      if (/multipart\/form-data/.test(headers['content-type'] || '')) {
        const data = await new Response(raw, { headers: { 'Content-Type': headers['content-type'] } }).formData();
        for (const [name, value] of data) { if (name === 'model' || name === 'store' || name === 'background') entry[name] = value; if (name === 'session' && typeof value === 'string') entry.session = JSON.parse(value); const size = typeof value === 'string' ? Buffer.byteLength(value) : value.size; fields.set(name, size); entry.fields.push({ name, size, ...(typeof value !== 'string' ? { mime: value.type, filename: value.name } : {}) }); }
      } else if (/application\/sdp/.test(headers['content-type'] || '')) entry.sdpSize = raw.length;
      else entry.json = JSON.parse(raw.toString() || '{}');
    } catch { res.writeHead(400); res.end('{}'); return; }
    finally { raw = null; }
    const status = nextStatus, message = failureMessage, location = redirectURL; nextStatus = 200; redirectURL = null;
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    if (res.destroyed) return;
    if (status !== 200) { res.writeHead(status, { 'Content-Type': 'application/json', ...(location ? { location } : {}) }); res.end(JSON.stringify({ error: { message } })); return; }
    if (req.url.endsWith('/realtime/calls')) { res.writeHead(201, { 'Content-Type': 'application/sdp', Location: '/v1/realtime/calls/call_synthetic_' + (++callSeq) }); res.end('v=0\r\ns=Epoch fake answer\r\n'); return; }
    if (/\/realtime\/calls\/[^/]+\/hangup$/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
    if (req.url.endsWith('/realtime/client_secrets')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ value: 'synthetic-ephemeral-secret' })); return; }
    if (req.url.endsWith('/audio/speech')) { res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); res.end(MP3); return; }
    if (req.url.endsWith('/chat/completions') || req.url.endsWith('/messages') || req.url.endsWith('/responses')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (req.url.endsWith('/responses')) res.end('data: '+JSON.stringify({ type: 'response.output_text.delta', output_index: 0, delta: answer })+'\n\ndata: '+JSON.stringify({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 10, output_tokens: 4 } } })+'\n\n');
      else if (req.url.endsWith('/messages')) res.end('data: '+JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answer } })+'\n\ndata: '+JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } })+'\n\n');
      else res.end('data: '+JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4 } })+'\n\ndata: [DONE]\n\n');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url.endsWith('/audio/transcriptions')) res.end(JSON.stringify({ text: transcript ?? 'Audio bytes: ' + fields.get('file'), usage: { type: 'duration', seconds: 2 }, languages: [{ code: 'en' }] }));
    else if (/\/images\/(generations|edits)$/.test(req.url)) res.end(JSON.stringify({ data: [{ b64_json: image.toString('base64') }], usage: imageUsage }));
    else { res.statusCode = 404; res.end('{}'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { base: 'http://127.0.0.1:' + server.address().port + '/v1', requests, transcript(text) { transcript = text; }, fail(status, message = 'Synthetic provider failure') { nextStatus = status; failureMessage = message; }, redirect(url) { nextStatus = 302; redirectURL = url; }, delay(ms) { delayMs = ms; }, get peak() { return peak; },
    close() { server.closeAllConnections?.(); return new Promise(resolve => server.close(resolve)); } };
}
module.exports = { create, PNG, MP3 };
