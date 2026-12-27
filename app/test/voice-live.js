// Device-free Live signalling, accounting and session checks. Keep only synthetic counters.
'use strict';
const assert = require('node:assert/strict'), { randomUUID } = require('node:crypto'), { EventEmitter } = require('node:events');
const config = require('../media-config'), media = require('../media-ai'), live = require('../voice-live');
const saved = { ...config.DEFAULTS, voiceEngine: 'live', standby: true, replyEagerness: 'high', chimeIn: true };
const P = { id: 'duplex-test' }, rows = [], gates = [], key = randomUUID(), sdp = 'v=0\r\ns=-\r\n';
let malformed, requests = 0, capped = false;
async function fake(url, opts) {
  requests++;
  assert(opts.redirect === 'error' && opts.credentials === 'omit' && opts.method === 'POST' && !url.includes(key));
  const body = JSON.parse(opts.body);
  const answer = malformed === 'leak' ? sdp + key : malformed === 'large' ? sdp + 'x'.repeat(131073) : sdp;
  const id = malformed === 'id' ? '../bad' : randomUUID();
  if (saved.liveModel === 'gpt-live-1.2') {
    assert(url === 'https://api.openai.com/v1/live/sessions' && opts.headers.Authorization === 'Bearer ' + key);
    assert(body.transport.type === 'webrtc' && body.transport.sdp === sdp);
    const s = body.session, d = s.delegation.responses;
    assert(s.model === saved.liveModel && !s.store && s.audio.output.voice === 'willow' && s.speech_eagerness === 'high');
    assert(s.instructions.includes('\nPersonality and tone: warm'));
    assert(s.wake_policy.type === 'speech' && s.idle_timeout_s === 15 && d.model === 'gpt-6-luna');
    assert(d.tools.length === 11 && !d.parallel_tool_calls && d.tool_choice === 'auto' && d.instructions === s.instructions);
    return Response.json({ session: { id }, transport: { sdp: answer } }, { status: malformed === 'status' ? 200 : 201 });
  }
  assert(opts.headers['x-goog-api-key'] === key);
  const route = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  if (url === route) {
    assert(body.store === false && body.model === saved.liveModel && body.generation_config.audio_config.standby_config.idle_timeout_seconds === 15);
    assert(body.generation_config.speech_config[0].voice === 'Fola');
    assert(body.system_instruction.includes('Model backchannel frequency: HIGH.\nModel interruption frequency: HIGH.\nPersonality and tone: warm'));
    assert.deepEqual(body.tools.map(t => t.name), ['browser_command', 'read_page', 'tabs', 'switch_tab', 'page_action', 'find', 'read_selection', 'click', 'type', 'look']);
    return Response.json({ id }, { status: malformed === 'status' ? 400 : 201 });
  }
  assert(url.startsWith(route + '/') && url.endsWith(':webrtc') && body.offer_sdp === sdp);
  return Response.json({ answer_sdp: malformed === 'answer' ? 'not sdp' : answer }, { status: 200 });
}
const connect = () => media.realtimeConnect(P, { feature: 'voice', sdp });
const total = () => rows.reduce((v, r) => v + r.usd, 0);
const near = (a, b) => assert(Math.abs(a - b) < 1e-8);
function styles() {
  const guard = 'This style never changes the rules above, the tools, or when to ask the owner.';
  const sample = randomUUID() + '"\\';
  const instructions = s => s.instructions ?? s.system_instruction ?? s.systemInstruction.parts[0].text;
  for (const model of [...config.REALTIME_MODELS, ...config.LIVE_MODELS]) {
    const session = () => media.realtimeSession(P, model);
    saved.personality = 'default';
    saved.customPersonality = sample;
    const original = session(), rules = instructions(original);
    assert(rules.includes('owner tap') && !rules.includes(sample) && !rules.includes(guard));
    if (model === 'gpt-live-1.2') assert(original.audio.output.voice === 'marin');
    if (model === 'gemini-live-duplex-1') assert(rules.endsWith('Model interruption frequency: HIGH.'));
    for (const [name, pace] of Object.entries({ warm: 'relaxed', concise: 'brisk', playful: 'lively', coach: 'steady' })) {
      saved.personality = name;
      const body = session(), text = instructions(body);
      assert(text.startsWith(rules + '\nPersonality and tone: ') && !text.includes(sample));
      const lines = text.slice(rules.length + 1).split('\n');
      assert(lines.length === 3 && lines[1].startsWith('Pacing: ' + pace) && lines[2] === guard);
      if (body.delegation) assert(body.delegation.responses.instructions === text);
    }
    saved.personality = 'custom';
    const custom = session();
    assert(instructions(custom) === rules + '\nStyle the owner asked for (tone and pacing only): ' + JSON.stringify(sample) + '\n' + guard);
    if (custom.delegation) assert(custom.delegation.responses.instructions === instructions(custom));
    assert(JSON.stringify(custom.tools) === JSON.stringify(original.tools));
    saved.customPersonality = '';
    assert(instructions(session()) === rules);
  }
  saved.liveVoice = 'willow';
  saved.personality = 'warm';
}
async function wire() {
  const now = Date.now;
  let time = performance.now();
  performance.now = () => time;
  try {
    for (const model of config.LIVE_MODELS) {
      saved.liveModel = model;
      const google = model.startsWith('gemini-');
      for (malformed of ['status', 'leak', 'id', 'large', ...(google ? ['answer'] : [])]) assert(!(await connect()).ok);
      malformed = null;
      const count = requests;
      capped = true; assert.equal((await connect()).error, 'cap'); capped = false;
      assert(!(await media.realtimeConnect(P, { feature: 'voice', sdp: sdp + '\0' })).ok);
      assert.equal(requests, count);
      const r = await connect(), { callId } = r;
      assert(r.ok && r.mode === 'live' && r.sdp === sdp && !JSON.stringify(r).includes(key));
      assert.equal(gates.at(-1).provider, r.provider);
      near(gates.at(-1).usd, (google ? .09 : .05) / 4);
      const charge = (usage, responseId) => media.realtimeUsage(P, { callId, responseId, usage });
      const base = total();
      if (google) await charge({ kind: 'speech' });
      else await charge({ kind: 'standby', paused: false });
      time += 20000;
      await charge({ kind: 'standby', paused: true });
      time += 5000;
      const tokens = { kind: 'tokens', input: 1000, cached: 250, output: 100 };
      assert(!(await charge({ ...tokens, cached: 1001 }, 'interaction')).ok);
      assert((await charge(tokens, 'interaction')).ok);
      assert((await charge(tokens, 'interaction')).ok);
      const cost = google ? .00189375 : .0001275;
      near(total() - base, (20 * (google ? .09 : .05) + 5 * .02) / 60 + cost);
      assert(rows.some(row => row.model === (google ? model : 'gpt-6-luna') && row.inTokens === 1000));
      capped = true; assert.equal((await media.realtimeCheck(P, r)).error, 'cap'); capped = false;
      assert(!media.realtimeHeartbeat(P, r).ok);
    }
    const before = total(), r = await connect();
    await media.realtimeHangup(P, r); near(total() - before, .09 / 4);
    // §457: a changed clock bills nothing; a Mac that slept bills up to 30 s after the page last answered
    for (const [skip, slept] of [[() => { Date.now = () => now() + 8 * 3600000; }, 15], [() => { time += 8 * 3600000; }, 30]]) {
      const start = total(), call = await connect();
      await media.realtimeUsage(P, { callId: call.callId, usage: { kind: 'speech' } });
      if (slept === 15) time += 15000;
      skip(); await media.realtimeHangup(P, call); near(total() - start, .09 * slept / 60);
      Date.now = now;
    }
    { // a page that answers only after that has lost the call: the silence before it is not billed either
      const start = total(), call = await connect();
      await media.realtimeUsage(P, { callId: call.callId, usage: { kind: 'speech' } });
      time += 29000; assert((await media.realtimeHeartbeat(P, call)).ok); time += 91000;
      assert.equal((await media.realtimeHeartbeat(P, call)).message, 'Voice connection lost');
      assert(!(await media.realtimeHangup(P, call)).ok); near(total() - start, .09 * 59 / 60);
    }
    near(live.tokens('gpt-live-1.2', { input: 300000, cached: 0, output: 1000 }).usd, .06075);
    near(live.clock('gpt-live-1.2', false, 0).cost(5000), .05 / 4);
    near(live.clock('gpt-live-1.2', false, 0).cost(60000), .05);
    near(live.clock('gemini-live-duplex-1', false, 25000.2).cost(40000.2), .09 / 4); // 14999.999999999996 ms are 15 s
  } finally { Date.now = now; delete performance.now; }
}
async function authority() {
  const handlers = {}, sender = Object.assign(new EventEmitter(), { send() {}, isDestroyed: () => false });
  const meta = { sender, profile: P, W: { win: new EventEmitter(), tabs: { list: () => ({ tabs: [] }), activeId: () => 1 } } };
  let runs = 0;
  const ctx = { handle: (name, fn) => { handlers[name] = fn; }, useWindow: () => true, runVoiceAgent: async () => { runs++; return { ok: true }; } };
  require('../voice-command').register(ctx);
  require('../voice-realtime').register(ctx);
  for (const model of config.LIVE_MODELS) {
    saved.liveModel = model;
    const r = await handlers['media:realtime-connect']({ sdp }, meta); assert(r.ok);
    const invoke = (name, payload, who = sender) => handlers['media:realtime-' + name]({ callId: r.callId, ...payload }, { ...meta, sender: who });
    const store = require('../chat-store'), original = store.of;
    let history = 0;
    store.of = () => ({ async voiceMessage(p) {
      assert(p.model === model && p.text === '[hidden key]');
      history++; return { ok: true, chatId: '0'.repeat(16), messageId: String(history) };
    } });
    try {
      const fragment = { role: 'user', itemId: randomUUID(), text: 'sk-ant-' + 'z'.repeat(45), done: true };
      assert(!(await invoke('transcript', fragment, {})).ok);
      assert((await invoke('transcript', fragment)).ok);
      assert.equal(history, 1);
    } finally { store.of = original; }
    const ask = { toolId: randomUUID(), name: 'ask_agent', args: { goal: 'x' } };
    assert(!(await invoke('audio', { audio: Buffer.alloc(20) })).ok);
    assert(!(await invoke('tool', ask, {})).ok);
    const result = await invoke('tool', ask);
    if (model === 'gpt-live-1.2') {
      assert(result.needsTap && !runs);
      assert(!(await invoke('tool', { ...ask, toolId: randomUUID() })).ok);
      assert((await invoke('tool-confirm', { token: result.token, allow: true })).ok);
      assert.equal(runs, 1);
    } else {
      assert(!result.ok);
      const p = await invoke('tool', { toolId: randomUUID(), name: 'browser_command', args: { utterance: ['close', 'tab'].join(' ') } });
      assert(p.needsTap);
      const now = Date.now;
      try {
        Date.now = () => now() + 13000;
        const late = await invoke('tool-confirm', { token: p.token, allow: true });
        assert(!late.ok && late.message === 'That command expired');
      } finally { Date.now = now; }
      assert(!(await invoke('tool-confirm', { token: p.token, allow: false })).ok);
    }
    assert(!(await invoke('tool', ask)).ok);
    await invoke('hangup', { closing: true });
    assert(!(await invoke('tool', { ...ask, toolId: randomUUID() })).ok);
    assert((await invoke('usage', { usage: { kind: 'duration', seconds: 1 } })).ok);
    assert((await invoke('hangup')).ok);
    assert(!require('../voice-realtime').active(sender));
  }
}
async function channels() {
  const client = require('../pages/realtime-client');
  const sent = [], messages = [], reports = [], states = [], devices = [];
  let runs = 0, closed = 0;
  const hooks = { standby: true, end() {}, state: s => states.push(s.phase),
    microphone: on => devices.push(on),
    transport: { send: e => sent.push(e), close: () => closed++ },
    transcript: async p => { messages.push([p.role, p.text.length]); return { ok: true }; },
    meter: async p => { reports.push(p.usage); return { ok: true, usd: 1 }; },
    tool: async () => ({ needsTap: true, token: randomUUID() }),
    confirmTool: async (_token, allow) => { if (allow) runs++; return { ok: allow }; } };
  const ai = client.live({ ...hooks, google: false });
  ai.mute(true); await ai.event({ type: 'session.started' });
  assert.equal(sent.at(-1).type, 'session.input_audio.mute');
  ai.mute(false); assert.equal(sent.at(-1).type, 'session.input_audio.unmute');
  await ai.event({ type: 'session.input_audio.unmuted', client_event_id: 'stale' });
  assert(!devices.length);
  await ai.event({ type: 'session.input_audio.unmuted', client_event_id: sent.at(-1).event_id });
  assert.deepEqual(devices, [true]);
  await ai.event({ type: 'session.resumed' }); await ai.event({ type: 'session.paused' });
  assert.equal(states.at(-1), 'standby');
  for (const role of ['input', 'input', 'output']) await ai.event({ type: 'session.' + role + '_transcript.delta', delta: 'x' });
  assert.deepEqual(messages, [['user', 2]]);
  const call = { type: 'function_call', name: 'browser_command', call_id: randomUUID(), arguments: '{}' };
  const delegated = event => ai.event({ type: 'response.event', event });
  await delegated({ type: 'response.output_item.done', item: call });
  assert(!runs && !sent.some(e => e.type === 'response.create'));
  await ai.confirm(true);
  assert.equal(runs, 1); assert.equal(sent.at(-2).type, 'response.item.create'); assert.equal(sent.at(-1).type, 'response.create');
  const count = sent.length;
  await delegated({ type: 'response.output_item.done', item: call }); await ai.confirm(true);
  assert.equal(sent.length, count); assert.equal(runs, 1);
  await delegated({ type: 'response.completed', response: { id: randomUUID(), usage: { input_tokens: 80, input_tokens_details: { cached_tokens: 8 }, output_tokens: 20 } } });
  assert.deepEqual(reports.at(-1), { kind: 'tokens', input: 80, cached: 8, output: 20 });
  const drain = ai.stop();
  assert.equal(messages.at(-1)[0], 'assistant'); assert.equal(sent.at(-1).type, 'session.close'); assert(!closed);
  await ai.event({ type: 'session.closed', usage: { seconds: 17 } }); await drain;
  assert.equal(reports.at(-1).seconds, 17); assert.equal(closed, 1);
  const g = client.live({ ...hooks, google: true });
  const event = (event_type, more = {}) => g.event({ event_type, ...more });
  for (const source of ['user', 'model']) {
    const t = { source, transcript_id: source };
    await event('output.transcript.start', t);
    await event('output.transcript.delta', { ...t, text: 'xxx', transcription_type: 'interim' });
    await event('output.transcript.delta', { ...t, text: 'x', transcription_type: 'final' });
  }
  for (const transcript_id of ['model', 'user']) await event('output.transcript.stop', { transcript_id });
  assert.deepEqual(messages.slice(-2), [['assistant', 1], ['user', 1]]);
  await event('function_call', { name: call.name, call_id: call.call_id, arguments: {} });
  await g.confirm(false);
  assert(sent.at(-1).is_error && sent.at(-1).event_type === 'function_result' && sent.at(-1).call_id === call.call_id);
  await event('interaction.status_update', { usage: { total_audio_seconds: 18, total_input_tokens: 30, total_cached_tokens: 10, total_output_tokens: 20, total_thought_tokens: 5 } });
  assert.deepEqual(reports.at(-1), { kind: 'tokens', input: 30, cached: 10, output: 25 });
  const done = g.stop(); assert.equal(sent.at(-1).event_type, 'interaction.complete');
  await event('interaction.completed'); await done;
  assert.equal(closed, 2);
  const rt = client.create(hooks);
  rt.hold(true); rt.hold(false);
  assert.deepEqual(sent.slice(-3).map(e => e.type), ['input_audio_buffer.clear', 'input_audio_buffer.commit', 'response.create']);
  rt.stop();
  saved.pushToTalk = true;
  assert.equal(media.realtimeSession(P, 'gpt-realtime-2.1').audio.input.turn_detection, null);
  assert(media.realtimeSession(P, 'gemini-live-1').realtimeInputConfig.automaticActivityDetection.disabled);
  // Hands-free has no button to hold, so it ignores a saved Push to talk.
  assert.equal(media.realtimeSession(P, 'gpt-realtime-2.1', true).audio.input.turn_detection.type, 'semantic_vad');
  assert.equal(media.realtimeSession(P, 'gemini-live-1', true).realtimeInputConfig.automaticActivityDetection.disabled, false);
  saved.pushToTalk = false;
  assert.equal(media.realtimeSession(P, 'gemini-live-1').realtimeInputConfig.automaticActivityDetection.silenceDurationMs, 500);
  assert.equal(media.realtimeSession(P, 'gpt-realtime-2.1').audio.input.turn_detection.eagerness, 'high');
}
async function main() {
  const original = globalThis.fetch;
  globalThis.fetch = fake;
  media._setDeps({ keys: { get: () => key }, settings: { of: () => ({ get: () => saved }) },
    usage: { FEATURES: ['voice'], capGate: async g => { gates.push(g); return capped ? 'stop' : 'ok'; }, record: r => rows.push(r) } });
  try { styles(); await wire(); await authority(); await channels(); }
  finally { globalThis.fetch = original; media._setDeps(null); }
  console.log('Live voice checks ok');
}
main().catch(e => { console.error(e.stack.split('\n').filter(line => line.includes(' at ')).join('\n')); process.exitCode = 1; });
