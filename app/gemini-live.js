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

const VOICE_TOOLS = Object.freeze(['browser_command', 'ask_agent', 'read_page', 'tabs', 'switch_tab', 'page_action', 'find', 'read_selection', 'click', 'type', 'look']);
function voiceSetup(model, voiceName, instructions, tools, settings = {}) {
  // Gemini's OpenAPI schema subset uses uppercase type names. Main still enforces the full argument bounds.
  const propSchema = spec => spec?.type === 'integer'
    ? { type: 'INTEGER' }
    : { type: 'STRING', ...(Array.isArray(spec?.enum) ? { enum: [...spec.enum] } : {}) };
  const functionDeclarations = tools.map(({ name, description, parameters: p }) => {
    const keys = Object.keys(p.properties || {});
    return {
      name, description, behavior: 'BLOCKING',
      ...(keys.length ? { parameters: { type: 'OBJECT',
        properties: Object.fromEntries(keys.map(k => [k, propSchema(p.properties[k])])),
        ...(p.required?.length ? { required: p.required } : {}) } } : {})
    };
  });
  return { model: 'models/' + model, generationConfig: { responseModalities: ['AUDIO'],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } } },
    systemInstruction: { parts: [{ text: instructions }] }, tools: [{ functionDeclarations }],
    inputAudioTranscription: {}, outputAudioTranscription: {}, contextWindowCompression: { slidingWindow: {} },
    realtimeInputConfig: { automaticActivityDetection: settings.pushToTalk ? { disabled: true }
      : { disabled: false, silenceDurationMs: { low: 800, medium: 650, high: 500 }[settings.replyEagerness] ?? 650 } } };
}

function usage(u) {
  function count(n) {
    if (!Number.isSafeInteger(n) || n < 0 || n > 10000000) throw invalid();
    return n;
  }
  function split(details = [], total) {
    if (!Array.isArray(details) || details.length > 16) throw invalid();
    let audio = 0, text = 0;
    for (const d of details) {
      // Price any other modality at the audio rate; a usage report must never end the call.
      if (d?.modality === 'TEXT') text += count(d.tokenCount);
      else audio += count(d?.tokenCount);
    }
    // Reserve unclassified tokens at the higher rate.
    const extra = count((total ?? audio + text) - audio - text);
    return { audio: audio + extra, text };
  }
  const input = split(u.promptTokensDetails, u.promptTokenCount), output = split(u.responseTokensDetails, u.responseTokenCount);
  const cache = split(u.cacheTokensDetails), tool = split(u.toolUsePromptTokensDetails, u.toolUsePromptTokenCount);
  return { audioIn: count(input.audio - cache.audio + tool.audio), textIn: count(input.text - cache.text + tool.text),
    audioOut: output.audio, textOut: count(output.text + (u.thoughtsTokenCount ?? 0)), cachedAudioIn: cache.audio, cachedTextIn: cache.text };
}

async function voice(endpoint, setup, signal, callbacks) {
  let turn = 0, socket, closed = false;
  const texts = new Map(), pending = new Map();
  function finishTurn() {
    for (const [role, text] of texts) if (text.trim()) callbacks.transcript({ role, text, itemId: String(turn), done: true });
    texts.clear(); turn++;
  }
  function close() {
    if (closed) return;
    closed = true; pending.clear(); socket?.close(); finishTurn();
  }
  function tool({ id, name, args = {} }) {
    if (typeof id !== 'string' || !id || id.length > 180 || pending.has(id) || pending.size >= 16
      || !VOICE_TOOLS.includes(name) || JSON.stringify(args).length > 12000) throw invalid();
    const active = () => !closed && pending.has(id);
    pending.set(id, name);
    const reply = response => {
      if (!active()) return;
      pending.delete(id);
      socket.send({ toolResponse: { functionResponses: [{ id, name, response }] } });
    };
    callbacks.tool({ toolId: id, name, args, userText: texts.get('user') || '' }, active, reply).catch(() => reply({ ok: false, message: 'The tool could not run' }));
  }
  function event(e) {
    if (closed) return;
    if (e.usageMetadata) callbacks.meter(String(turn), usage(e.usageMetadata));
    for (const id of e.toolCallCancellation?.ids || []) if (pending.delete(id)) callbacks.cancel(id);
    const c = e.serverContent;
    if (c) {
      for (const [role, part] of [['user', c.inputTranscription], ['assistant', c.outputTranscription]]) {
        if (!part?.text) continue;
        const text = (texts.get(role) || '') + part.text;
        if (typeof part.text !== 'string' || text.length > 64000) throw invalid();
        texts.set(role, text);
      }
      if (c.interrupted) callbacks.output({ interrupted: true });
      else for (const part of c.modelTurn?.parts || []) {
        const inline = part.inlineData;
        if (!inline) continue;
        if (inline.mimeType && !/^audio\/pcm(?:;\s*rate=24000)?$/i.test(inline.mimeType)
          || typeof inline.data !== 'string' || inline.data.length % 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(inline.data)) throw invalid();
        const pcm = Buffer.from(inline.data, 'base64');
        if (!pcm.length || pcm.length > 480000 || pcm.length % 2) throw invalid();
        callbacks.output({ audio: new Uint8Array(pcm) });
      }
      if (c.turnComplete || c.interrupted) finishTurn();
    }
    for (const call of e.toolCall?.functionCalls || []) tool(call);
  }
  socket = await connect(endpoint, setup, signal, event, callbacks.end);
  const manual = setup.realtimeInputConfig.automaticActivityDetection.disabled;
  let speaking = !manual;
  return { close,
    activity(start) {
      if (closed || !manual || typeof start !== 'boolean' || speaking === start) return false;
      speaking = start;
      return socket.send({ realtimeInput: start ? { activityStart: {} } : { activityEnd: {} } });
    },
    append: bytes => !closed && speaking && sendAudio(socket, bytes)
  };
}
Object.assign(module.exports, { voiceSetup, voice, usage });
