// Pure Realtime event reducer. Transport, tools, history, metering and clocks are injected; no WebRTC or microphone here.
'use strict';
(function (root) {
  function usageTokens(u) {
    const valid = n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000;
    if (!u || !valid(u.input_tokens) || !valid(u.output_tokens)) return null;
    const i = u.input_token_details || {}, o = u.output_token_details || {}, cache = i.cached_tokens_details || {};
    const nums = [i.audio_tokens ?? 0, i.text_tokens ?? u.input_tokens - (i.audio_tokens ?? 0), o.audio_tokens ?? 0, o.text_tokens ?? u.output_tokens - (o.audio_tokens ?? 0), i.cached_tokens ?? 0, cache.audio_tokens ?? 0, cache.text_tokens ?? 0];
    if (!nums.every(valid) || nums[0] + nums[1] > u.input_tokens || nums[2] + nums[3] > u.output_tokens || nums[4] > u.input_tokens || nums[5] > nums[0] || nums[6] > nums[1] || nums[5] + nums[6] > nums[4]) return null;
    return { audioIn: nums[0] - nums[5], audioOut: nums[2], textIn: nums[1] - nums[6], textOut: nums[3], cachedAudioIn: nums[5], cachedTextIn: nums[6] };
  }
  function create({ transport, redact = text => text, transcript = async () => {}, meter = async () => ({ ok: true, usd: 0 }), tool = async () => ({ ok: false }), confirmTool, state = () => {}, error = () => {}, end = () => {} }) {
    let active = true, responding = false, phase = 'listening', pending = null, cost = 0;
    const texts = new Map(), tools = new Set(), billed = new Set();
    let work = Promise.resolve();
    const update = next => { phase = next; state({ active, phase, usd: cost, pending }); };
    const send = event => { if (active) transport.send(event); };
    const stop = message => { if (!active) return; active = false; pending = null; transport.close(); end(message || ''); update(''); };
    async function finishTool(callId, result) {
      if (!active) return;
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(result) } });
      send({ type: 'response.create' }); update('thinking');
    }
    async function event(e) {
      if (!active || !e || typeof e.type !== 'string') return;
      if (e.type === 'input_audio_buffer.speech_started') {
        if (responding) { send({ type: 'output_audio_buffer.clear' }); send({ type: 'response.cancel' }); }
        responding = false; update('listening'); return;
      }
      if (e.type === 'input_audio_buffer.speech_stopped') { update('thinking'); return; }
      if (e.type === 'response.created') { responding = true; update('thinking'); return; }
      if (e.type === 'output_audio_buffer.started') { update('speaking'); return; }
      if (e.type === 'output_audio_buffer.stopped') { update('listening'); return; }
      if (e.type === 'conversation.item.input_audio_transcription.completed') {
        if (typeof e.transcript === 'string' && e.transcript.trim() && e.transcript.length <= 64000) work = work.then(() => transcript({ role: 'user', text: redact(e.transcript), itemId: String(e.item_id || '').slice(0, 180), done: true }));
        return work;
      }
      if (/^response\.(?:output_audio_transcript|audio_transcript|output_text)\.(?:delta|done)$/.test(e.type)) {
        const id = String(e.item_id || e.response_id || 'reply').slice(0, 180), done = e.type.endsWith('.done');
        const text = done ? (typeof e.transcript === 'string' ? e.transcript : typeof e.text === 'string' ? e.text : texts.get(id) || '') : (texts.get(id) || '') + (typeof e.delta === 'string' ? e.delta : '');
        if (!text || text.length > 64000) return;
        texts.set(id, text); if (texts.size > 1000) return stop('Voice transcript limit reached');
        update('speaking');
        // Hold the unfinished token so a credential split across deltas is never exposed.
        const clean = redact(done ? text : text.replace(/[A-Za-z0-9_-]+$/, ''));
        if (clean) work = work.then(() => transcript({ role: 'assistant', text: clean, itemId: id, done })); return work;
      }
      if (e.type === 'response.function_call_arguments.done') {
        if (pending) return finishTool(e.call_id, { ok: false, message: 'Wait for the owner’s tap' });
        if (typeof e.call_id !== 'string' || e.call_id.length > 180 || tools.has(e.call_id) || tools.size > 1000 || !['browser_command', 'read_page', 'ask_agent'].includes(e.name) || typeof e.arguments !== 'string' || e.arguments.length > 12000) return;
        tools.add(e.call_id); let args; try { args = JSON.parse(e.arguments); } catch { return finishTool(e.call_id, { ok: false, message: 'Invalid tool input' }); }
        let result; try { result = await tool(e.name, args); } catch { result = { ok: false, message: 'The tool could not run' }; }
        if (!active) return;
        if (result.needsTap) { pending = { callId: e.call_id, token: result.token, text: result.text }; update('confirm'); return; }
        return finishTool(e.call_id, result);
      }
      if (e.type === 'response.done') {
        responding = false;
        const response = e.response, id = response?.id, tokens = usageTokens(response?.usage);
        if (typeof id !== 'string' || id.length > 180 || billed.has(id)) return;
        if (!tokens) return stop('Realtime usage was unavailable');
        billed.add(id);
        await work;
        let result; try { result = await meter({ responseId: id, usage: tokens }); } catch { return stop('Realtime usage could not be checked'); }
        if (!active) return;
        cost = result.usd || 0;
        if (!result.ok) return stop(result.message || 'Stopped at your spending cap');
        update(pending ? 'confirm' : 'listening'); return;
      }
      if (e.type === 'error') {
        const message = 'Realtime could not continue'; error(message);
        if (!['response_cancel_not_active', 'output_audio_buffer_empty'].includes(e.error?.code)) stop(message);
      }
    }
    return { event, stop, active: () => active, phase: () => phase, flush: () => work,
      update(session) {
        // Main owns instructions and tools. The renderer can change only the offered voice.
        const voice = session?.audio?.output?.voice;
        if (Object.keys(session || {}).some(k => !['type', 'audio'].includes(k)) || typeof voice !== 'string' || !/^[a-z]{1,24}$/.test(voice)) return;
        send({ type: 'session.update', session: { type: 'realtime', audio: { output: { voice } } } });
      },
      async confirm(allow) {
        if (!active || !pending) return;
        const p = pending; pending = null; update('thinking');
        let result; try { result = confirmTool ? await confirmTool(p.token, allow === true) : { ok: false, message: 'Owner declined' }; } catch { result = { ok: false, message: 'Command could not run' }; }
        return finishTool(p.callId, result);
      }
    };
  }
  // The Gemini socket and tool authority stay in main. Only bounded PCM and UI events cross the bridge.
  function gemini({ openMic, createContext, send, confirmTool, state, end }) {
    let active = true, mic, context, cursor = 0, pending, usd = 0, queued = 0, generation = 0;
    const playing = new Set();
    function paint() {
      if (active) state({ active, usd, pending, phase: pending ? 'confirm' : playing.size ? 'speaking' : 'listening' });
    }
    function clear() {
      for (const source of playing) { source.onended = null; source.stop(); source.disconnect(); }
      playing.clear(); cursor = 0;
    }
    function release() { generation++; mic?.close(); mic = null; }
    function stop() {
      if (!active) return;
      active = false; release(); clear(); context?.close().catch(() => {});
    }
    function fail() { if (active) { stop(); end('Realtime connection ended'); } }
    async function listen() {
      const current = ++generation;
      const next = await openMic({ sampleRate: 16000,
        onClose() { if (current === generation && !root.document?.hidden) fail(); },
        onPCM(audio) {
          if (!active || current !== generation) return;
          if (++queued > 16) return fail();
          send(audio).then(r => { if (!r.ok && current === generation) fail(); }).catch(fail).finally(() => queued--);
        }
      });
      if (!active || current !== generation) { next.close(); return; }
      mic = next; paint();
    }
    function play(bytes) {
      if (!createContext) return; // Hidden tests never construct an audio device.
      context ||= createContext();
      if (context.state === 'suspended') context.resume().catch(fail);
      if (cursor - context.currentTime > 30 || playing.size >= 1024) return fail();
      const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const buffer = context.createBuffer(1, bytes.byteLength / 2, 24000), channel = buffer.getChannelData(0);
      for (let i = 0; i < channel.length; i++) channel[i] = pcm.getInt16(i * 2, true) / 32768;
      const source = context.createBufferSource();
      source.buffer = buffer; source.connect(context.destination); playing.add(source);
      source.onended = () => { source.disconnect(); playing.delete(source); paint(); };
      cursor = Math.max(cursor, context.currentTime);
      source.start(cursor); cursor += buffer.duration;
    }
    return { active: () => active, stop, listen, release, hide() { release(); clear(); paint(); },
      event(e) {
        if (!active) return;
        try {
          if (e.interrupted) clear();
          else if (e.audio) play(e.audio);
          if ('pending' in e) pending = e.pending;
          if (Number.isFinite(e.usd)) usd = e.usd;
          paint();
        } catch { fail(); }
      },
      confirm(allow) {
        if (!active || !pending) return;
        const { token } = pending; pending = null; paint();
        confirmTool(token, allow === true).catch(fail);
      }
    };
  }
  const api = { create, usageTokens, gemini };
  if (typeof module === 'object') module.exports = api; else root.EpochRealtime = api;
})(typeof window === 'undefined' ? globalThis : window);
