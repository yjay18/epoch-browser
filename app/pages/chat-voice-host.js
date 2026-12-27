// Trusted voice host. Provider credentials and transcript persistence stay in main.
'use strict';
(() => {
  window.EpochVoiceHost = { install({ legacy, input, send, cancelSend, state, status, chatId, busy = () => false, onEngineChange = () => {}, onCaps = () => {} }) {
    const media = window.epochMedia, api = window.epochChat, $ = id => document.getElementById(id);
    let caps, preferences, engine = 'standard', sessionEngine = 'standard', handsFree = false, current = legacy, capture, playback, speech, naturalToken, transcribeToken, epoch = 0, started = 0, clock, client, pc, remote, stream, callId, muted = false, cost = 0, connecting = false, testTransport;
    let push = false, held = false, turn = 0, hidden = false, notice = '';
    const show = status; status = (text, bad) => { notice = text || ''; show(text, bad); };
    // Hidden Electron fixtures use a mock device. Explicit hide events still revoke it.
    // Hands-free sessions follow window visibility instead of the hidden dock view's visibility.
    const unavailable = () => hidden || !handsFree && document.hidden && !caps?.isTest;
    const reportState = phase => { if (handsFree && callId) media.realtimeState(callId, { phase: phase || client?.phase?.() || 'working', micOn: !indicator.hidden }).catch(() => {}); };
    const menuButton = document.createElement('button'); menuButton.id = 'voiceEngineButton'; menuButton.className = 'icon voice-engine'; menuButton.type = 'button'; menuButton.title = 'Voice engine'; menuButton.setAttribute('aria-label', 'Choose voice engine'); menuButton.setAttribute('aria-haspopup', 'menu'); menuButton.setAttribute('aria-expanded', 'false'); menuButton.textContent = '⌄';
    $('voice').after(menuButton);
    const menu = document.createElement('div'); menu.id = 'voiceEngineMenu'; menu.className = 'voice-engine-menu epoch-floating'; menu.hidden = true; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Voice engine');
    for (const [value, title] of [['standard', 'Standard'], ['realtime', 'Realtime'], ['live', 'Live']]) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.engine = value; b.setAttribute('role', 'menuitemradio');
      b.textContent = title;
      b.onclick = async () => { if (value !== 'standard' && !(await refreshCaps().catch(() => caps))?.realtime) { status('Add an OpenAI or Gemini key in Settings › AI', true); return; } const saved = await api.voiceEngine(value); if (!saved.ok) return status(saved.message, true); stop(); engine = value; menu.hidden = true; menuButton.setAttribute('aria-expanded', 'false'); paintEngine(); menuButton.focus(); }; menu.append(b);
    }
    const anchor = document.createElement('span'); anchor.className = 'voice-engine-anchor'; menuButton.before(anchor); anchor.append(menuButton, menu);
    const indicator = document.createElement('span'); indicator.id = 'voiceMic'; indicator.textContent = 'Mic on'; indicator.hidden = true;
    $('voiceState').append(indicator);
    const line = document.createElement('span'); line.id = 'voicePhase'; $('voiceState').append(line);
    const controls = document.createElement('div'); controls.id = 'realtimeControls'; controls.hidden = true;
    const costLine = document.createElement('span'); costLine.id = 'realtimeCost'; costLine.className = 'mono';
    const mute = document.createElement('button'); mute.type = 'button'; mute.id = 'realtimeMute'; mute.textContent = 'Mute mic';
    const hold = document.createElement('button'); hold.type = 'button'; hold.id = 'realtimeHold'; hold.textContent = 'Hold to speak'; hold.hidden = true;
    const end = document.createElement('button'); end.type = 'button'; end.textContent = 'End'; end.onclick = () => stop();
    controls.append(costLine, mute, hold, end); $('voiceState').after(controls);
    const card = document.createElement('div'); card.id = 'voiceToolCard'; card.hidden = true; const question = document.createElement('p');
    card.append(question);
    for (const [label, yes] of [['Cancel', false], ['Confirm', true]]) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (yes) b.className = 'epoch-primary'; b.onclick = e => { if (!e.isTrusted) return; card.hidden = true; client?.confirm(yes); }; card.append(b); }
    controls.after(card);
    function paintEngine() { if (engine !== 'standard' && !caps?.realtime) engine = 'standard'; for (const b of menu.querySelectorAll('button')) { b.hidden = b.dataset.engine !== 'standard' && !caps?.realtime; b.setAttribute('aria-checked', String(b.dataset.engine === engine)); } menuButton.title = 'Voice engine · ' + (engine === 'live' ? 'Live' : engine === 'realtime' ? 'Realtime' : 'Standard'); onEngineChange(); }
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
          const result = await media.speak({ text: chunk.text, speed: preferences.speed, feature: 'voice', standardVoice: true, confirmationToken: naturalToken });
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
        capture = await window.EpochAudio.transcribingMic({ ...opts, confirmationToken: transcribeToken, onStatus: message => status(message), onTranscript: value => { if (!value.done) { input.value = value.text; input.dispatchEvent(new Event('input', { bubbles: true })); } opts.onTranscript?.(value); } }); $('voiceState').prepend(capture.meter); indicator.hidden = !audio.active(); return capture;
      },
      transcribe: async blob => { const mime = blob.type || 'audio/webm', audio = new Uint8Array(await blob.arrayBuffer()); blob = null; return media.transcribe({ audio, mime, feature: 'voice', confirmationToken: transcribeToken }); },
      send: async text => { const g = epoch, until = Date.now() + 5000; while (busy() && g === epoch && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20)); if (g !== epoch || busy()) return ''; input.value = text; return send(); },
      speak: say, cancelSend, cancelSpeech: () => { epoch++; cancelSpeech(); }, stopMedia: () => window.EpochAudio.close(),
      error: message => status(message, true), state: (active, phase) => { if (!active) indicator.hidden = true; state(active, phase); line.textContent = phase ? ' · ' + ({ listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' }[phase] || phase) : ''; }
    });
    function costPaint() { const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000)); costLine.textContent = (engine === 'live' ? 'Live · ' : 'Realtime · ') + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' · $' + cost.toFixed(2) + ' so far · est.'; }
    function stop() {
      closeMenu();
      epoch++; const id = callId, ended = handsFree;
      turn++; held = push = connecting = handsFree = false; sessionEngine = engine; indicator.hidden = true;
      current.stop(); capture?.close(); capture = null;
      const generation = epoch, drain = client?.stop(); client = null;
      if (!drain) pc?.close();
      pc = null; testTransport = null;
      stream?.getTracks().forEach(t => t.stop()); stream = null; if (remote) { remote.pause(); remote.srcObject = null; remote.remove(); remote = null; }
      if (id) media.realtimeHangup(id, !!drain);
      callId = null; clearInterval(clock); controls.hidden = card.hidden = true; question.textContent = ''; cancelSpeech();
      if (drain) drain.then(() => {
        media.realtimeHangup(id);
        if (generation === epoch) media.stop();
      });
      else media.stop();
      state(false, ''); line.textContent = '';
      // Main still shows its floating control, and this page's status line is usually out of sight. Runs after the caller's own message.
      if (ended) queueMicrotask(() => { api.handsFreeEnded(notice).catch(() => {}); });
    }
    async function realtime(expected = epoch, isHandsFree = false) {
      if (!caps.realtime) { stop(); engine = 'standard'; paintEngine(); return status('Add an OpenAI or Gemini key in Settings › AI', true); }
      const confirmed = await media.confirm('transcribe'); if (expected !== epoch) return; if (!confirmed.ok) { stop(); return status(confirmed.message, true); }
      transcribeToken = confirmed.confirmationToken;
      const speaking = await media.confirm('speak'); if (expected !== epoch) return; if (!speaking.ok) { stop(); return status(speaking.message, true); } naturalToken = speaking.confirmationToken;
      const g = epoch;
      handsFree = isHandsFree === true;
      sessionEngine = handsFree ? (engine === 'live' ? 'live' : 'realtime') : engine;
      const live = sessionEngine === 'live', model = live ? caps.liveModel : caps.realtimeModel;
      const google = model === 'gemini-live-1', duplex = model === 'gemini-live-duplex-1';
      connecting = true; started = Date.now(); cost = 0;
      muted = push = !duplex && !handsFree && preferences.pushToTalk; // hands-free has no button to hold
      state(true, 'listening'); line.textContent = ' · Connecting'; controls.hidden = false; costPaint();
      mute.textContent = 'Mute mic'; mute.setAttribute('aria-pressed', 'false'); mute.hidden = push;
      hold.hidden = !push; hold.setAttribute('aria-pressed', 'false'); mute.disabled = hold.disabled = true;
      let transport, offer, channel, sessionClient;
      const enable = on => {
        if (g !== epoch) return;
        const enabled = on && !muted && !unavailable();
        stream?.getAudioTracks().forEach(t => { t.enabled = enabled; });
        indicator.hidden = !enabled;
        reportState();
      };
      try {
        if (!google) {
          const armed = await media.armMic(transcribeToken); if (g !== epoch) return; if (!armed.ok) { status(armed.message, true); stop(); return; }
        }
        if (!google && caps.isTest) {
          testTransport = { sent: [], send(event) { this.sent.push(event); }, close() {}, emit(event) { return sessionClient?.event(event); } };
          transport = testTransport; offer = 'v=0\r\ns=Epoch fixture\r\n';
        } else if (!google) {
          pc = new RTCPeerConnection();
          remote = document.createElement('audio'); remote.autoplay = true; document.body.append(remote);
          pc.ontrack = e => { if (remote && g === epoch) remote.srcObject = e.streams[0]; };
          const local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
          if (g !== epoch || unavailable()) { local.getTracks().forEach(t => t.stop()); if (g === epoch) stop(); return; } stream = local;
          enable(true);
          for (const track of stream.getTracks()) {
            pc.addTrack(track, stream);
            track.onended = () => { if (g === epoch && stream === local) stop(); };
          }
          const peer = pc;
          channel = peer.createDataChannel(duplex ? 'events' : 'oai-events');
          transport = { send: event => { if (channel.readyState === 'open') channel.send(JSON.stringify(event)); }, close: () => { channel.close(); peer.close(); } };
          channel.onmessage = e => {
            try { if (typeof e.data === 'string' && e.data.length <= 256000) sessionClient?.event(JSON.parse(e.data)).catch(() => { if (g === epoch) stop(); }); }
            catch { if (g === epoch) stop(); }
          };
          channel.onopen = () => { if (g === epoch) mute.disabled = hold.disabled = false; };
          channel.onclose = () => { sessionClient?.disconnected?.(); if (g === epoch) stop(); };
          pc.onconnectionstatechange = () => { if (pc && ['failed', 'closed', 'disconnected'].includes(pc.connectionState) && g === epoch) { status('Realtime connection ended', true); stop(); } };
          await peer.setLocalDescription(await peer.createOffer()); if (g !== epoch) return; offer = peer.localDescription.sdp;
        }
        const r = await media.realtimeConnect(offer, handsFree ? undefined : (chatId() || undefined), transcribeToken, naturalToken, model, handsFree);
        if (g !== epoch) { if (r.ok) media.realtimeHangup(r.callId); return; }
        if (!r.ok) { status(r.message, true); stop(); return; }
        callId = r.callId;
        const hooks = {
          confirmTool: (token, allow) => media.realtimeConfirm(r.callId, token, allow),
          end: message => { if (g === epoch) { if (message) status(message, true); queueMicrotask(() => { if (g === epoch) stop(); }); } },
          state: s => {
            if (g !== epoch) return;
            cost = Math.max(cost, s.usd); state(s.active, s.phase);
            line.textContent = s.phase ? ' · ' + ({ listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', confirm: 'Tap to confirm', standby: 'Standby' }[s.phase] || '') : '';
            card.hidden = !s.pending; question.textContent = s.pending?.text || ''; costPaint();
            reportState(s.phase);
          }
        };
        if (google) {
          client = window.EpochRealtime.gemini({ ...hooks,
            createContext: caps.isTest ? null : () => new AudioContext({ sampleRate: 24000 }),
            send: bytes => media.realtimeAudio(r.callId, bytes),
            openMic: async opts => {
              const armed = await media.armMic(transcribeToken);
              if (!armed.ok || g !== epoch || muted || hidden) throw Error();
              const mic = await window.EpochAudio.openMic(opts);
              if (g === epoch && !muted && !hidden) $('voiceState').prepend(mic.meter);
              return mic;
            }
          });
          if (!muted) { await client.listen(); enable(true); }
        } else {
          const create = live ? window.EpochRealtime.live : window.EpochRealtime.create;
          sessionClient = client = create({ ...hooks, transport, google: duplex, standby: preferences.standby, microphone: enable,
            redact: text => text.replace(new RegExp(r.keyPattern, 'g'), '[hidden key]'),
            transcript: p => media.realtimeTranscript({ ...p, callId: r.callId }),
            meter: p => media.realtimeUsage({ ...p, callId: r.callId }),
            tool: (name, args, toolId) => media.realtimeTool({ callId: r.callId, toolId, name, args }),
            error: message => status(message, true)
          });
          if (push) client.mute?.(true);
          enable(true);
          if (!caps.isTest) await pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
        }
        if (g !== epoch) return;
        mute.disabled = hold.disabled = !!channel && channel.readyState !== 'open';
        const initialPhase = push ? 'listening' : live && !duplex && preferences.standby ? 'standby' : 'listening';
        line.textContent = push ? '' : live && !duplex && preferences.standby ? ' · Standby' : ' · Listening';
        connecting = false; let beats = 0;
        reportState(initialPhase);
        clock = setInterval(() => {
          costPaint();
          if (++beats % 10 === 0 && callId) media.realtimeHeartbeat(callId).then(r => {
            if (g !== epoch) return;
            if (!r.ok) { status(r.message, true); stop(); }
            else { cost = Math.max(cost, r.usd || 0); costPaint(); }
          }).catch(() => { if (g === epoch) stop(); });
        }, 1000);
      } catch (e) { // §457: a microphone the system refuses is not a connection fault
        if (g !== epoch) return;
        status(e?.name === 'NotAllowedError' ? 'Microphone unavailable · check system privacy settings' : ['NotFoundError', 'NotReadableError'].includes(e?.name) ? 'Microphone unavailable' : 'Realtime could not connect', true); stop();
      }
    }
    async function setMic(on) {
      if (!client || connecting || on && unavailable()) return;
      const g = epoch, attempt = ++turn, id = callId;
      muted = !on;
      if (!on) {
        indicator.hidden = true;
        stream?.getAudioTracks().forEach(t => { t.enabled = false; });
      }
      mute.textContent = muted ? 'Unmute mic' : 'Mute mic';
      mute.setAttribute('aria-pressed', String(muted)); hold.setAttribute('aria-pressed', String(on));
      try {
        if (client.listen) {
          if (!on) client.release();
          if (push && !(await media.realtimeAudio(id, undefined, on)).ok) throw Error();
          if (attempt !== turn || !on) return;
          await client.listen();
          if (attempt === turn) indicator.hidden = false;
          return;
        }
        if (on && stream?.getAudioTracks().some(t => t.readyState === 'ended')) {
          const armed = await media.armMic(transcribeToken);
          if (!armed.ok || attempt !== turn) throw Error();
          const next = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
          if (attempt !== turn || unavailable()) { next.getTracks().forEach(t => t.stop()); return; }
          const sender = pc.getSenders().find(s => s.track?.kind === 'audio'), track = next.getAudioTracks()[0];
          track.enabled = false; stream = next;
          track.onended = () => { if (g === epoch && stream === next) stop(); };
          await sender.replaceTrack(track);
          if (attempt !== turn) return;
        }
        if (push) client.hold?.(on);
        const waiting = client.mute?.(!on);
        if (on) {
          if (!waiting || caps.isTest) {
            stream?.getAudioTracks().forEach(t => { t.enabled = true; });
            indicator.hidden = false;
          }
          remote?.play().catch(() => {});
        }
      } catch { if (g === epoch && attempt === turn) { status('Microphone unavailable', true); stop(); } }
    }
    mute.onclick = () => { if (!push) void setMic(muted); };
    function press() {
      if (!push || held || hold.disabled || unavailable()) return;
      held = true; void setMic(true);
    }
    function release() { if (held) { held = false; void setMic(false); } }
    hold.onpointerdown = e => {
      if (!e.isTrusted || e.button !== 0 || !e.isPrimary) return;
      hold.setPointerCapture(e.pointerId); press();
    };
    hold.onpointerup = hold.onpointercancel = hold.onlostpointercapture = hold.onblur = release;
    hold.onkeydown = e => { if (e.isTrusted && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); if (!e.repeat) press(); } };
    hold.onkeyup = e => { if ([' ', 'Enter'].includes(e.key)) { e.preventDefault(); release(); } };
    window.addEventListener('blur', release);
    const ready = Promise.all([media.capabilities(), api.voiceState()]).then(([c, s]) => { caps = c; preferences = s.settings; window.epochPanelPresets.addMasks(c.symbols); menuButton.innerHTML = window.epochPanelPresets.symbol('voice-menu'); $('voice').innerHTML = window.epochPanelPresets.symbol('voice-wave', 'currentColor'); $('voice').dataset.glyph = 'voice-wave'; engine = preferences.voiceEngine; if (engine !== 'standard' && !caps.realtime) engine = 'standard'; paintEngine(); });
    api.on('voice:settings', ({ settings: next }) => {
      const previous = preferences; preferences = next;
      if (previous && next.voiceEngine !== engine) { stop(); engine = next.voiceEngine; paintEngine(); }
      if ((client || connecting) && ['realtimeModel', 'liveModel', 'pushToTalk', 'replyEagerness', 'standby', 'chimeIn'].some(k => previous?.[k] !== next[k])) { status('Start voice mode again to use the new settings'); stop(); }
    });
    api.on('voice:closed', () => { if (!handsFree) stop(); });
    api.on('voice:handsfree', ({ action }) => {
      if (action === 'start') void startHandsFree();
      else if (action === 'stop' && handsFree) { handsFree = false; stop(); } // main asked, so nothing to report
    });
    api.on('voice:realtime-output', e => {
      if (!callId || e.callId !== callId) return;
      if (client?.listen) { client.event(e); return; }
      if (e.toolDone) client?.resolveTool?.(e.toolDone.toolId, e.toolDone.result);
      else if ('pending' in e) { card.hidden = !e.pending; question.textContent = e.pending?.text || ''; }
    });
    api.on('voice:realtime-ended', ({ message, callId: ended }) => { if ((!ended || ended === callId) && (client || connecting)) { status(message, true); stop(); } });
    function visibility(visible) {
      hidden = !visible;
      if (!visible) closeMenu();
      if (client && !connecting && (handsFree || engine !== 'standard')) {
        media.realtimeVisible(visible);
        if (!visible) {
          release();
          if (!muted) void setMic(false);
          client.hide?.(); stream?.getTracks().forEach(t => t.stop()); remote?.pause();
          indicator.hidden = true;
          reportState();
        } else if (handsFree) void setMic(true).then(() => reportState()); // its floating control has no unmute button
        else if (push) remote?.play().catch(() => {});
      } else if (!visible) stop();
    }
    // A key added while this chat is open (Settings › AI) must not leave voice reading as unavailable.
    async function refreshCaps() { [caps, { settings: preferences }] = await Promise.all([media.capabilities(), api.voiceState()]); engine = preferences.voiceEngine; paintEngine(); onCaps(caps); return caps; }
    // Hands-free follows the window, not this panel: main reports the window hiding and showing.
    async function startHandsFree() {
      stop();
      const g = ++epoch; connecting = handsFree = true; hidden = false; notice = ''; state(true, 'listening');
      try {
        await ready; if (g !== epoch) return;
        await refreshCaps(); if (g !== epoch) return;
        await realtime(g, true);
      } catch { if (g === epoch) { status('Realtime could not connect', true); stop(); } }
    }
    document.addEventListener('visibilitychange', () => {
      if (handsFree) return;
      visibility(!document.hidden);
      if (!document.hidden && !host.active()) refreshCaps().catch(() => {});
    });
    api.on('chat:update', d => { if (d?.kind === 'models' && !host.active()) refreshCaps().catch(() => {}); });
    api.on('voice:realtime-visibility', ({ visible }) => visibility(visible));
    window.addEventListener('beforeunload', stop); window.addEventListener('pagehide', stop);
    const host = { ready, async start() {
      if (host.active()) return stop(); const g = ++epoch; connecting = true; state(true, 'listening');
      await ready; if (g !== epoch) return;
      // Refresh key/settings state for every explicit owner start.
      await refreshCaps();
      if (g !== epoch) return;
      if (unavailable()) return stop();
      if (engine !== 'standard') return realtime(g);
      current = caps.stt ? audio : legacy;
      if (caps.stt) {
        const c = await media.confirm('transcribe'); if (g !== epoch) return; if (!c.ok) { stop(); return status(c.message, true); } transcribeToken = c.confirmationToken;
        if (preferences.naturalVoice && caps.naturalVoice) { const c = await media.confirm('speak'); if (g !== epoch) return; if (!c.ok) { stop(); return status(c.message, true); } naturalToken = c.confirmationToken; }
      }
      if (g !== epoch) return; connecting = false; return current.start();
    }, active: () => connecting || !!client?.active() || current.active(), stop, changed: composing => current.changed(composing), delta: text => { if (current === audio) audio.delta(text); }, isRealtime: () => !!client || connecting && (handsFree || engine !== 'standard'), canStartWithoutModel: () => engine !== 'standard' && caps?.realtime === true,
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
