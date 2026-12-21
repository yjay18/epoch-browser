// Trusted chat host for the two engines. All provider exchanges and transcript persistence stay in main.
'use strict';
(() => {
  window.EpochVoiceHost = { install({ legacy, input, send, cancelSend, state, status, chatId, busy = () => false, onEngineChange = () => {}, onCaps = () => {} }) {
    const media = window.epochMedia, api = window.epochChat, $ = id => document.getElementById(id);
    let caps, preferences, engine = 'standard', current = legacy, capture, playback, speech, naturalToken, transcribeToken, epoch = 0, started = 0, clock, client, pc, remote, stream, callId, muted = false, cost = 0, connecting = false, testTransport;
    const menuButton = document.createElement('button'); menuButton.id = 'voiceEngineButton'; menuButton.className = 'icon voice-engine'; menuButton.type = 'button'; menuButton.title = 'Voice engine'; menuButton.setAttribute('aria-label', 'Choose voice engine'); menuButton.setAttribute('aria-haspopup', 'menu'); menuButton.setAttribute('aria-expanded', 'false'); menuButton.textContent = '⌄';
    $('voice').after(menuButton);
    const menu = document.createElement('div'); menu.id = 'voiceEngineMenu'; menu.className = 'voice-engine-menu epoch-floating'; menu.hidden = true; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Voice engine');
    for (const [value, title] of [['standard', 'Standard'], ['realtime', 'Realtime']]) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.engine = value; b.setAttribute('role', 'menuitemradio');
      b.textContent = title;
      b.onclick = async () => { if (value === 'realtime' && !(await refreshCaps().catch(() => caps))?.realtime) { status('Add an OpenAI or Gemini key in Settings › AI', true); return; } const saved = await api.voiceEngine(value); if (!saved.ok) return status(saved.message, true); stop(); engine = value; menu.hidden = true; menuButton.setAttribute('aria-expanded', 'false'); paintEngine(); menuButton.focus(); }; menu.append(b);
    }
    const anchor = document.createElement('span'); anchor.className = 'voice-engine-anchor'; menuButton.before(anchor); anchor.append(menuButton, menu);
    const line = document.createElement('span'); line.id = 'voicePhase'; $('voiceState').append(line);
    const controls = document.createElement('div'); controls.id = 'realtimeControls'; controls.hidden = true;
    const costLine = document.createElement('span'); costLine.id = 'realtimeCost'; costLine.className = 'mono';
    const mute = document.createElement('button'); mute.type = 'button'; mute.id = 'realtimeMute'; mute.textContent = 'Mute mic';
    const end = document.createElement('button'); end.type = 'button'; end.textContent = 'End'; end.onclick = () => stop();
    controls.append(costLine, mute, end); $('voiceState').after(controls);
    const card = document.createElement('div'); card.id = 'voiceToolCard'; card.hidden = true; const question = document.createElement('p');
    card.append(question);
    for (const [label, yes] of [['Cancel', false], ['Confirm', true]]) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (yes) b.className = 'epoch-primary'; b.onclick = e => { if (!e.isTrusted) return; card.hidden = true; client?.confirm(yes); }; card.append(b); }
    controls.after(card);
    function paintEngine() { if (engine === 'realtime' && !caps?.realtime) engine = 'standard'; for (const b of menu.querySelectorAll('button')) { b.hidden = b.dataset.engine === 'realtime' && !caps?.realtime; b.setAttribute('aria-checked', String(b.dataset.engine === engine)); } menuButton.title = 'Voice engine · ' + (engine === 'realtime' ? 'Realtime' : 'Standard'); onEngineChange(); }
    menuButton.onclick = () => { menu.hidden = !menu.hidden; menuButton.setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) menu.querySelector('button[aria-checked="true"]').focus(); };
    function closeMenu() { menu.hidden = true; menuButton.setAttribute('aria-expanded', 'false'); }
    menu.onkeydown = e => { const buttons = [...menu.querySelectorAll('button')].filter(b => !b.hidden); if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); menuButton.focus(); } else if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); const n = buttons.indexOf(document.activeElement); buttons[(n + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus(); } };
    document.addEventListener('pointerdown', e => { if (!menu.contains(e.target) && !menuButton.contains(e.target)) { menu.hidden = true; menuButton.setAttribute('aria-expanded', 'false'); } });
    function cancelSpeech() { playback?.stop(); playback = null; window.speechSynthesis?.cancel(); speech?.(); speech = null; }
    async function say(text) {
      const g = epoch;
      for (const chunk of window.EpochReadAloud.sentences(text)) {
        if (g !== epoch) return false;
        if (preferences.naturalVoice && caps.naturalVoice && !preferences.voice.startsWith('system:')) {
          const result = await media.speak({ text: chunk.text, speed: preferences.speed, feature: 'voice', confirmationToken: naturalToken });
          if (!result.ok) return { ok: false, message: result.message }; if (g !== epoch) return false;
          playback = window.EpochAudio.play(result.audio, { speed: preferences.speed }); await playback.finished;
        } else if (!await new Promise(resolve => {
          if (caps.isTest) return resolve(true);
          const locals = window.speechSynthesis?.getVoices().filter(v => v.localService) || [], voice = locals.find(v => 'system:' + v.name === preferences.voice) || locals[0];
          if (!voice) return resolve(false);
          const utterance = new SpeechSynthesisUtterance(chunk.text); utterance.voice = voice; utterance.rate = preferences.speed;
          speech = () => resolve(false); utterance.onend = () => { speech = null; resolve(true); }; utterance.onerror = () => { speech = null; resolve(false); }; window.speechSynthesis.speak(utterance);
        })) return false;
      }
      return true;
    }
    const audio = window.EpochVoice.createAudio({
      openMic: async opts => {
        const armed = await media.armMic(transcribeToken); if (!armed.ok) throw Object.assign(Error(), { voiceMessage: armed.message });
        capture = await window.EpochAudio.transcribingMic({ ...opts, confirmationToken: transcribeToken, onStatus: message => status(message), onTranscript: value => { if (!value.done) { input.value = value.text; input.dispatchEvent(new Event('input', { bubbles: true })); } opts.onTranscript?.(value); } }); $('voiceState').prepend(capture.meter); return capture;
      },
      transcribe: async blob => { const mime = blob.type || 'audio/webm', audio = new Uint8Array(await blob.arrayBuffer()); blob = null; return media.transcribe({ audio, mime, feature: 'voice', confirmationToken: transcribeToken }); },
      send: async text => { const g = epoch, until = Date.now() + 5000; while (busy() && g === epoch && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20)); if (g !== epoch || busy()) return ''; input.value = text; return send(); },
      speak: say, cancelSend, cancelSpeech: () => { epoch++; cancelSpeech(); }, stopMedia: () => window.EpochAudio.close(),
      error: message => status(message, true), state: (active, phase) => { state(active, phase); line.textContent = phase ? ' · ' + ({ listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' }[phase] || phase) : ''; }
    });
    function costPaint() { const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000)); costLine.textContent = 'Realtime · ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' · $' + cost.toFixed(2) + ' so far · est.'; }
    function stop() {
      closeMenu();
      epoch++; connecting = false; current.stop(); capture?.close(); capture = null; client?.stop(); client = null; pc?.close(); pc = null; testTransport = null;
      stream?.getTracks().forEach(t => t.stop()); stream = null; if (remote) { remote.pause(); remote.srcObject = null; remote.remove(); remote = null; }
      if (callId) media.realtimeHangup(callId); callId = null; clearInterval(clock); controls.hidden = card.hidden = true; question.textContent = ''; cancelSpeech(); media.stop(); state(false, ''); line.textContent = '';
    }
    async function realtime(expected = epoch) {
      if (!caps.realtime) { stop(); engine = 'standard'; paintEngine(); return status('Add an OpenAI or Gemini key in Settings › AI', true); }
      const confirmed = await media.confirm('transcribe'); if (expected !== epoch) return; if (!confirmed.ok) { stop(); return status(confirmed.message, true); }
      transcribeToken = confirmed.confirmationToken;
      const speaking = await media.confirm('speak'); if (expected !== epoch) return; if (!speaking.ok) { stop(); return status(speaking.message, true); } naturalToken = speaking.confirmationToken;
      const g = epoch; connecting = true; started = Date.now(); cost = 0; muted = false;
      state(true, 'listening'); line.textContent = ' · Listening'; controls.hidden = false; costPaint();
      mute.textContent = 'Mute mic'; mute.setAttribute('aria-pressed', 'false'); mute.disabled = true;
      const google = caps.realtimeModel === 'gemini-live-1';
      let transport, offer;
      try {
        if (!google) {
          const armed = await media.armMic(transcribeToken); if (g !== epoch) return; if (!armed.ok) { status(armed.message, true); stop(); return; }
        }
        if (!google && caps.isTest) {
          testTransport = { sent: [], send(event) { this.sent.push(event); }, close() {}, emit(event) { return client?.event(event); } };
          transport = testTransport; offer = 'v=0\r\ns=Epoch fixture\r\n';
        } else if (!google) {
          pc = new RTCPeerConnection();
          remote = document.createElement('audio'); remote.autoplay = true; document.body.append(remote);
          pc.ontrack = e => { if (remote && g === epoch) remote.srcObject = e.streams[0]; };
          const local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
          if (g !== epoch || document.hidden) { local.getTracks().forEach(t => t.stop()); if (g === epoch) stop(); return; } stream = local;
          for (const track of stream.getTracks()) pc.addTrack(track, stream);
          const channel = pc.createDataChannel('oai-events');
          transport = { send: event => { if (channel.readyState === 'open') channel.send(JSON.stringify(event)); }, close: () => { channel.close(); pc?.close(); } };
          channel.onmessage = e => { try { if (typeof e.data === 'string' && e.data.length <= 256000) client?.event(JSON.parse(e.data)).catch(() => stop()); } catch {} };
          channel.onclose = () => { if (g === epoch) stop(); };
          pc.onconnectionstatechange = () => { if (pc && ['failed', 'closed', 'disconnected'].includes(pc.connectionState) && g === epoch) { status('Realtime connection ended', true); stop(); } };
          await pc.setLocalDescription(await pc.createOffer()); offer = pc.localDescription.sdp;
        }
        const r = await media.realtimeConnect(offer, chatId() || undefined, transcribeToken, naturalToken);
        if (g !== epoch) { if (r.ok) media.realtimeHangup(r.callId); return; }
        if (!r.ok) { status(r.message, true); stop(); return; }
        callId = r.callId;
        const hooks = {
          confirmTool: (token, allow) => media.realtimeConfirm(r.callId, token, allow),
          end: message => { if (g === epoch) { if (message) status(message, true); queueMicrotask(() => { if (g === epoch) stop(); }); } },
          state: s => {
            if (g !== epoch) return;
            cost = Math.max(cost, s.usd); state(s.active, s.phase);
            line.textContent = s.phase ? ' · ' + ({ listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', confirm: 'Tap to confirm' }[s.phase] || '') : '';
            card.hidden = !s.pending; question.textContent = s.pending?.text || ''; costPaint();
          }
        };
        if (google) {
          client = window.EpochRealtime.gemini({ ...hooks,
            createContext: caps.isTest ? null : () => new AudioContext({ sampleRate: 24000 }),
            send: bytes => media.realtimeAudio(r.callId, bytes),
            openMic: async opts => {
              const armed = await media.armMic(transcribeToken);
              if (!armed.ok || g !== epoch || muted) throw Error();
              const mic = await window.EpochAudio.openMic(opts);
              if (g === epoch && !muted) $('voiceState').prepend(mic.meter);
              return mic;
            }
          });
          if (!muted) await client.listen();
        } else {
          client = window.EpochRealtime.create({ ...hooks, transport, redact: text => text.replace(new RegExp(r.keyPattern, 'g'), '[hidden key]'),
            transcript: p => media.realtimeTranscript({ ...p, callId: r.callId }),
            meter: p => media.realtimeUsage({ ...p, callId: r.callId }),
            tool: (name, args) => media.realtimeTool({ callId: r.callId, toolId: crypto.randomUUID(), name, args }),
            error: message => status(message, true)
          });
          if (!caps.isTest) await pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
        }
        if (g !== epoch) return;
        mute.disabled = false; connecting = false; let beats = 0;
        clock = setInterval(() => {
          costPaint();
          if (++beats % 10 === 0 && callId) media.realtimeHeartbeat(callId).then(r => {
            if (g !== epoch) return;
            if (!r.ok) { status(r.message, true); stop(); }
            else { cost = Math.max(cost, r.usd || 0); costPaint(); }
          }).catch(() => { if (g === epoch) stop(); });
        }, 1000);
      } catch { if (g === epoch) { status('Realtime could not connect', true); stop(); } }
    }
    mute.onclick = async () => {
      muted = !muted;
      if (client?.listen) {
        const g = epoch; mute.disabled = true;
        try { if (muted) client.release(); else await client.listen(); }
        catch { if (g === epoch) { status('Microphone unavailable', true); stop(); } }
        if (g !== epoch) return;
        mute.disabled = false;
      }
      if (stream?.getAudioTracks().some(t => t.readyState === 'ended') && !muted && !caps.isTest) {
        const g = epoch, armed = await media.armMic(transcribeToken); if (!armed.ok) { muted = true; return status(armed.message, true); }
        const next = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true }, video: false });
        if (g !== epoch || document.hidden) { next.getTracks().forEach(t => t.stop()); return; }
        stream = next; const sender = pc?.getSenders().find(s => s.track?.kind === 'audio'); await sender?.replaceTrack(next.getAudioTracks()[0]);
      }
      stream?.getAudioTracks().forEach(t => { t.enabled = !muted; }); if (!muted && remote) remote.play().catch(() => {}); mute.textContent = muted ? 'Unmute mic' : 'Mute mic'; mute.setAttribute('aria-pressed', String(muted));
    };
    const ready = Promise.all([media.capabilities(), api.voiceState()]).then(([c, s]) => { caps = c; preferences = s.settings; window.epochPanelPresets.addMasks(c.symbols); menuButton.innerHTML = window.epochPanelPresets.symbol('voice-menu'); $('voice').innerHTML = window.epochPanelPresets.symbol('voice-wave', 'currentColor'); $('voice').dataset.glyph = 'voice-wave'; engine = preferences.voiceEngine; if (engine === 'realtime' && !caps.realtime) engine = 'standard'; paintEngine(); });
    api.on('voice:settings', ({ settings: next }) => {
      const previous = preferences; preferences = next;
      if (previous && next.voiceEngine !== engine) { stop(); engine = next.voiceEngine; paintEngine(); }
      if (client && previous?.realtimeModel !== next.realtimeModel) { status('Start voice mode again to use the new model'); stop(); }
      else if (client && previous?.realtimeVoice !== next.realtimeVoice) client.update?.({ type: 'realtime', audio: { output: { voice: next.realtimeVoice } } });
    });
    api.on('voice:closed', stop);
    api.on('voice:realtime-output', e => { if (callId && e.callId === callId && client?.listen) client.event(e); });
    api.on('voice:realtime-ended', ({ message, callId: ended }) => { if ((!ended || ended === callId) && (client || connecting)) { status(message, true); stop(); } });
    function visibility(visible) {
      if (!visible) closeMenu();
      if (client || connecting && engine === 'realtime') { media.realtimeVisible(visible); if (!visible) { client?.hide?.(); stream?.getTracks().forEach(t => t.stop()); muted = true; mute.textContent = 'Unmute mic'; mute.setAttribute('aria-pressed', 'true'); remote?.pause(); } }
      else if (!visible) stop();
    }
    // A key added while this chat is open (Settings › AI) must not leave voice reading as unavailable.
    async function refreshCaps() { [caps, { settings: preferences }] = await Promise.all([media.capabilities(), api.voiceState()]); engine = preferences.voiceEngine; paintEngine(); onCaps(caps); return caps; }
    document.addEventListener('visibilitychange', () => { visibility(!document.hidden); if (!document.hidden && !host.active()) refreshCaps().catch(() => {}); });
    api.on('chat:update', d => { if (d?.kind === 'models' && !host.active()) refreshCaps().catch(() => {}); });
    api.on('voice:realtime-visibility', ({ visible }) => visibility(visible));
    window.addEventListener('beforeunload', stop); window.addEventListener('pagehide', stop);
    const host = { ready, async start() {
      if (host.active()) return stop(); const g = ++epoch; connecting = true; state(true, 'listening');
      await ready; if (g !== epoch) return;
      // Refresh key/settings state for every explicit owner start.
      await refreshCaps();
      if (g !== epoch) return;
      if (engine === 'realtime') return realtime(g);
      current = caps.stt ? audio : legacy;
      if (caps.stt) {
        const c = await media.confirm('transcribe'); if (g !== epoch) return; if (!c.ok) { stop(); return status(c.message, true); } transcribeToken = c.confirmationToken;
        if (preferences.naturalVoice && caps.naturalVoice) { const c = await media.confirm('speak'); if (g !== epoch) return; if (!c.ok) { stop(); return status(c.message, true); } naturalToken = c.confirmationToken; }
      }
      if (g !== epoch) return; connecting = false; return current.start();
    }, active: () => connecting || !!client?.active() || current.active(), stop, changed: composing => current.changed(composing), delta: text => { if (current === audio) audio.delta(text); }, isRealtime: () => !!client || connecting && engine === 'realtime', canStartWithoutModel: () => engine === 'realtime' && caps?.realtime === true,
      async fixtureState(phase) { await ready; if (caps.isTest) { const fake = await window.EpochAudio.openMic({}); capture = fake; $('voiceState').prepend(fake.meter); fake.push(.65); state(true, phase); line.textContent = ' · ' + (phase === 'speaking' ? 'Speaking' : 'Listening'); } },
      async fixture(events) { await ready; if (!caps.isTest) return; await refreshCaps(); stop(); engine = 'realtime'; paintEngine(); epoch++; await realtime(epoch); for (const event of events || []) await testTransport?.emit(event); },
      testEvent: event => caps?.isTest ? testTransport?.emit(event) : undefined,
      testAudio: () => caps?.isTest ? capture : null,
      engineMenu: menuButton
    };
    window.EpochVoiceHost.isRealtime = host.isRealtime;
    return host;
  } };
})();
