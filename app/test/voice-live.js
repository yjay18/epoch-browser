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
    assert(s.model === saved.liveModel && !s.store && s.audio.output.voice === 'marin' && s.speech_eagerness === 'high');
    assert(s.wake_policy.type === 'speech' && s.idle_timeout_s === 15 && d.model === 'gpt-6-luna');
    assert(d.tools.length === 3 && !d.parallel_tool_calls && d.tool_choice === 'auto' && d.instructions === s.instructions);
    return Response.json({ session: { id }, transport: { sdp: answer } }, { status: malformed === 'status' ? 200 : 201 });
  }
  assert(opts.headers['x-goog-api-key'] === key);
  const route = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  if (url === route) {
    assert(body.store === false && body.model === saved.liveModel && body.generation_config.audio_config.standby_config.idle_timeout_seconds === 15);
    assert(body.system_instruction.endsWith('Model backchannel frequency: HIGH.\nModel interruption frequency: HIGH.'));
    assert.deepEqual(body.tools.map(t => t.name), ['browser_command', 'read_page']);
    return Response.json({ id }, { status: malformed === 'status' ? 201 : 200 });
  }
  assert(url.startsWith(route + '/') && url.endsWith(':webrtc') && body.offer_sdp === sdp);
  return Response.json({ answer_sdp: answer }, { status: malformed === 'answer' ? 201 : 200 });
}
const connect = () => media.realtimeConnect(P, { feature: 'voice', sdp });
const total = () => rows.reduce((v, r) => v + r.usd, 0);
const near = (a, b) => assert(Math.abs(a - b) < 1e-8);
async function wire() {
  const now = Date.now;
  let time = now();
  Date.now = () => time;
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
    near(live.tokens('gpt-live-1.2', { input: 300000, cached: 0, output: 1000 }).usd, .06075);
    near(live.clock('gpt-live-1.2', false, 0).cost(5000), .05 / 4);
    near(live.clock('gpt-live-1.2', false, 0).cost(60000), .05);
  } finally { Date.now = now; }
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
async function main() {
  const original = globalThis.fetch;
  globalThis.fetch = fake;
  media._setDeps({ keys: { get: () => key }, settings: { of: () => ({ get: () => saved }) },
    usage: { FEATURES: ['voice'], capGate: async g => { gates.push(g); return capped ? 'stop' : 'ok'; }, record: r => rows.push(r) } });
  try { await wire(); await authority(); }
  finally { globalThis.fetch = original; media._setDeps(null); }
  console.log('Live voice checks ok');
}
main().catch(e => { console.error(e.stack.split('\n').filter(line => line.includes(' at ')).join('\n')); process.exitCode = 1; });
