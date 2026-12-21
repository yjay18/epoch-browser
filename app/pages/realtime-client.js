// Realtime and Live voice clients. Chat supplies the transport, devices, tool checks and history.
'use strict';
(function (root) {
  const VOICE_TOOLS = ['browser_command', 'read_page', 'ask_agent', 'tabs', 'switch_tab', 'page_action', 'find', 'read_selection', 'click', 'type', 'look'];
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
      if (result?.needsTap) { pending = { callId, token: result.token, text: result.text }; update('confirm'); return; }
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
        if (typeof e.call_id !== 'string' || e.call_id.length > 180 || tools.has(e.call_id) || tools.size > 1000 || !VOICE_TOOLS.includes(e.name) || typeof e.arguments !== 'string' || e.arguments.length > 12000) return;
        tools.add(e.call_id); let args; try { args = JSON.parse(e.arguments); } catch { return finishTool(e.call_id, { ok: false, message: 'Invalid tool input' }); }
        let result; try { result = await tool(e.name, args, e.call_id); } catch { result = { ok: false, message: 'The tool could not run' }; }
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
      hold(down) {
        if (down) {
          if (responding) send({ type: 'response.cancel' });
          if (responding || phase === 'speaking') send({ type: 'output_audio_buffer.clear' });
          responding = false;
          send({ type: 'input_audio_buffer.clear' }); update('listening');
        } else {
          send({ type: 'input_audio_buffer.commit' });
          send({ type: 'response.create' }); update('thinking');
        }
      },
      resolveTool(callId, result) {
        if (!active || !pending || pending.callId !== callId) return;
        pending = null;
        return finishTool(callId, result);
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
  // The two Live protocols use independent transcript streams, never Realtime turn events.
  function live({ google, standby, transport, transcript, meter, tool, confirmTool, state, end, microphone }) {
    let active = true, closing = false, finishClose, deadline, gap, sequence = 0, pending, usd = 0;
    let paused = !google && standby, phase = 'listening', muteId, muted = false, started = false, speech = false;
    const lines = new Map(), calls = new Set(), running = new Set();
    const idOk = id => typeof id === 'string' && id.length > 0 && id.length <= 180;
    function paint() {
      if (active) state({ active, usd, pending, phase: pending ? 'confirm' : paused ? 'standby' : phase });
    }
    function finish(message) {
      if (!active && !closing) return;
      const notify = active;
      active = closing = false;
      clearTimeout(gap); clearTimeout(deadline);
      for (const task of running) clearTimeout(task.timer);
      running.clear(); pending = null; lines.clear();
      transport.close(); finishClose?.();
      if (notify) end(message);
    }
    const fail = () => finish('Live connection ended');
    function bill(usage, responseId) {
      meter({ usage, responseId }).then(r => {
        if (!r.ok) return finish(r.message || 'Live usage could not be checked');
        usd = Math.max(usd, r.usd || 0); paint();
      }).catch(fail);
    }
    function flush(key) {
      const row = lines.get(key);
      lines.delete(key);
      if (row?.text.trim()) transcript({ ...row, done: true }).then(r => { if (r?.ok === false) fail(); }).catch(fail);
    }
    function flushAll() { for (const id of lines.keys()) flush(id); }
    function append(key, role, delta) {
      if (typeof delta !== 'string' || !delta) return;
      const row = lines.get(key) || { role, text: '', itemId: String(++sequence) };
      if (row.text.length + delta.length > 64000 || sequence > 2000) return fail();
      row.text += delta; lines.set(key, row);
      phase = role === 'user' ? 'listening' : 'speaking'; paint();
    }
    function reply(task, result) {
      if (!active || !running.has(task)) return;
      if (result?.needsTap) {
        clearTimeout(task.timer);
        if (google) task.timer = setTimeout(() => reply(task, { ok: false, message: 'The result was unavailable in time' }), 14000);
        pending = { task, token: result.token, text: result.text }; paint(); return;
      }
      if (!running.delete(task)) return;
      clearTimeout(task.timer);
      if (pending?.task === task) pending = null;
      const { name, call_id } = task;
      if (google) transport.send({ event_type: 'function_result', call_id, name, is_error: !result.ok, result });
      else {
        transport.send({ type: 'response.item.create', item: { type: 'function_call_output', call_id, output: JSON.stringify(result) } });
        transport.send({ type: 'response.create' });
      }
      phase = 'thinking'; paint();
    }
    async function request(item) {
      const { call_id, name } = item;
      if (!idOk(call_id) || !idOk(name) || calls.has(call_id)) return;
      if (calls.size >= 1000 || running.size >= 16) return fail();
      calls.add(call_id);
      const task = { name, call_id }; running.add(task);
      const invalid = { ok: false, message: 'Invalid voice tool' };
      if (!VOICE_TOOLS.includes(name) || google && name === 'ask_agent') return reply(task, invalid);
      if (pending || running.size > 1) return reply(task, { ok: false, message: 'Wait for the current tool' });
      if (google) task.timer = setTimeout(() => reply(task, { ok: false, message: 'The result was unavailable in time' }), 14000);
      try {
        const input = item.arguments ?? (google ? {} : '');
        if (!google && typeof input !== 'string' || (google ? JSON.stringify(input) : input).length > 12000) return reply(task, invalid);
        const args = google ? input : JSON.parse(input);
        if (!args || typeof args !== 'object' || Array.isArray(args)) return reply(task, invalid);
        const result = await tool(name, args, call_id);
        if (!active || !running.has(task)) return;
        if (result.needsTap) { pending = { task, token: result.token, text: result.text }; paint(); }
        else reply(task, result);
      } catch { reply(task, invalid); }
    }
    function providerUsage(e) {
      const u = e.usage || e.interaction?.usage;
      if (!u) return;
      const seconds = google ? u.total_audio_seconds : u.seconds;
      if (seconds !== undefined) bill({ kind: 'duration', seconds });
      if (google && (u.total_input_tokens != null || u.total_output_tokens != null || u.total_thought_tokens != null)) {
        bill({ kind: 'tokens', input: u.total_input_tokens ?? 0, cached: u.total_cached_tokens ?? 0,
          output: (u.total_output_tokens ?? 0) + (u.total_thought_tokens ?? 0) }, 'interaction');
      }
    }
    function mute(value) {
      muted = value;
      if (google || !started || !active) return;
      muteId = 'mic_' + (++command);
      transport.send({ type: value ? 'session.input_audio.mute' : 'session.input_audio.unmute', event_id: muteId });
      return true;
    }
    let command = 0;
    async function event(e) {
      if (!e || !active && !closing) return;
      const type = google ? e.event_type : e.type;
      if (type === 'error') return fail();
      if (!google && type === 'response.event') {
        const nested = e.event;
        if (nested?.type === 'response.completed') {
          const { id, usage } = nested.response || {};
          if (!idOk(id) || !usage) return fail();
          bill({ kind: 'tokens', input: usage.input_tokens, cached: usage.input_tokens_details?.cached_tokens ?? 0, output: usage.output_tokens }, id);
        } else if (active && nested?.type === 'response.output_item.done' && nested.item?.type === 'function_call') return request(nested.item);
        return;
      }
      const terminal = google ? ['interaction.completed', 'interaction.cancelled', 'interaction.failed'].includes(type) : type === 'session.closed';
      if (terminal || type === (google ? 'interaction.status_update' : 'session.usage.updated')) {
        if (terminal) flushAll();
        providerUsage(e);
        if (terminal) finish('Live session ended');
        return;
      }
      if (!active) return;
      if (type === (google ? 'media.standby' : 'session.paused') || type === (google ? 'media.active' : 'session.resumed')) {
        paused = type === 'media.standby' || type === 'session.paused';
        if (standby) bill({ kind: 'standby', paused });
        phase = 'listening'; paint(); return;
      }
      if (google) {
        if (type === 'interaction.requires_reconnection') return finish('Live session ended');
        if (type === 'function_call') return request(e);
        const id = e.transcript_id;
        if (!idOk(id)) return;
        if (type === 'output.transcript.start' && ['user', 'model'].includes(e.source) && !lines.has(id)) {
          if (lines.size >= 16 || sequence >= 2000) return fail();
          lines.set(id, { role: e.source === 'user' ? 'user' : 'assistant', text: '', itemId: String(++sequence) });
        } else if (type === 'output.transcript.delta' && lines.has(id) && e.transcription_type !== 'interim') {
          if (!speech && e.text) { speech = true; bill({ kind: 'speech' }); }
          append(id, lines.get(id).role, e.text);
        } else if (type === 'output.transcript.stop') { flush(id); phase = 'listening'; paint(); }
        return;
      }
      if (type === 'session.started') { started = true; if (muted) mute(true); paint(); }
      if (muteId && e.client_event_id === muteId && type === (muted ? 'session.input_audio.muted' : 'session.input_audio.unmuted')) {
        muteId = null; microphone?.(!muted);
      }
      if (type === 'session.input_transcript.delta' || type === 'session.output_transcript.delta') {
        const role = type === 'session.input_transcript.delta' ? 'user' : 'assistant';
        flush(role === 'user' ? 'assistant' : 'user');
        append(role, role, e.delta); clearTimeout(gap);
        gap = setTimeout(() => { flushAll(); phase = 'listening'; paint(); }, 900);
      }
    }
    return { active: () => active, event, mute, disconnected: fail,
      resolveTool(callId, result) {
        if (!active || !pending || pending.task.call_id !== callId) return;
        const { task } = pending; pending = null;
        reply(task, result);
      },
      async confirm(allow) {
        if (!active || !pending) return;
        const { task, token } = pending; pending = null; paint();
        try { reply(task, await confirmTool(token, allow === true)); }
        catch { reply(task, { ok: false, message: 'Command could not run' }); }
      },
      stop() {
        if (!active) return;
        flushAll(); clearTimeout(gap); active = false; closing = true;
        const done = new Promise(resolve => { finishClose = resolve; });
        deadline = setTimeout(() => finish(), 1800);
        transport.send(google ? { event_type: 'interaction.complete' } : { type: 'session.close' });
        return done;
      }
    };
  }
  const api = { create, usageTokens, gemini, live };
  if (typeof module === 'object') module.exports = api; else root.EpochRealtime = api;
})(typeof window === 'undefined' ? globalThis : window);
