// The owner sees every understood utterance before a command runs; a close plan needs a real button press.
'use strict';
(() => {
  if (new URLSearchParams(location.search).has('rail')) return;
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'voice-pill.css'; document.head.append(css);
  const pill = document.createElement('section'); pill.id = 'voicePill'; pill.className = 'epoch-floating'; pill.hidden = true; pill.setAttribute('role', 'dialog'); pill.setAttribute('aria-label', 'Talk to Epoch');
  const head = document.createElement('div'); head.className = 'voice-top epoch-card-header'; const title = document.createElement('strong'); title.textContent = 'Talk to Epoch';
  const close = document.createElement('button'); close.type = 'button'; close.id = 'voiceClose'; close.className = 'epoch-close'; close.textContent = '×'; close.setAttribute('aria-label', 'Cancel voice command');
  const glyph = document.createElement('i'); glyph.className = 'epoch-card-glyph'; head.append(glyph, title, close);
  const words = document.createElement('p'); words.setAttribute('aria-live', 'polite');
  const status = document.createElement('p'), meter = document.createElement('div'), actions = document.createElement('div'); actions.className = 'voice-actions';
  status.setAttribute('role', 'status'); pill.append(head, meter, words, status, actions); document.body.append(pill);
  let heldText = '';
  let capture, recording = false, push = false, generation = 0, pending = false, token, elapsed, timeout;
  const show = (text, result = '') => { pill.hidden = false; pill.dataset.phase = text === 'Listening' ? 'listening' : 'card'; words.textContent = text; status.textContent = result; status.hidden = !result; syncOverlay(); };
  function stop(hide = true) {
    generation++; recording = pending = false; capture?.close(); capture = null; clearTimeout(timeout); meter.replaceChildren(); actions.replaceChildren();
    window.EpochAudio.close(); if (hide) { pill.hidden = true; syncOverlay(); }
  }
  function action(text, run, primary = false) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = text; if (primary) b.className = 'epoch-primary';
    b.onclick = e => { if (e.isTrusted) run(); }; actions.append(b); return b;
  }
  async function understood(text) {
    const turn = generation; actions.replaceChildren(); show(text);
    const plan = await epoch.voice.prepare(text); if (turn !== generation) return;
    if (!plan.ok) return show(plan.message || 'Say it again');
    if (plan.route.kind === 'ignore') return show('No words heard · try again');
    const execute = async tapped => {
      actions.replaceChildren(); show(text, 'Working');
      const r = await epoch.voice.execute(plan.token, tapped); if (turn !== generation) return;
      show(text, r.summary || r.answer || r.message || (r.ok ? 'Done' : 'Stopped'));
    };
    if (plan.route.needsConfirmation) {
      words.textContent = plan.route.kind === 'close-tabs' ? text.replace(/^close all /i, 'Close ' + plan.route.ids.length + ' ').replace(/[.!?]+$/, '') + '?' : 'Close this tab?';
      action('Cancel', () => stop()); action(plan.route.kind === 'close-tabs' ? 'Close tabs' : 'Close tab', () => execute(true), true);
    } else {
      // A short beat lets the owner see the interpretation before the existing command path runs (a timer: hidden windows draw no frames).
      await new Promise(resolve => setTimeout(resolve, 160));
      if (turn === generation) await execute(false);
    }
  }
  async function transcribe(blob, turn) {
    if (turn !== generation || !blob?.size || blob.size > 25 * 1024 * 1024) return;
    recording = false; pending = true; capture?.close(); capture = null; clearTimeout(timeout); meter.replaceChildren(); show('Thinking');
    try {
      const mime = blob.type || 'audio/webm';
      let audio = new Uint8Array(await blob.arrayBuffer()); blob = null;
      const r = await window.epochMedia.transcribe({ audio, mime, feature: 'voice', confirmationToken: token }); audio = null;
      if (turn !== generation) return;
      pending = false; if (!r.ok) { show(r.message); window.epochMedia.stop(); return; }
      const text = (heldText ? heldText + ' ' : '') + r.text; heldText = ''; await understood(text);
    } catch { if (turn === generation) { pending = false; show('Could not hear that · try again'); } }
  }
  if (typeof MutationObserver !== 'undefined') new MutationObserver(() => { if (document.documentElement.dataset.epochAi === 'off') stop(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-epoch-ai'] });
  async function start(held = false) {
    if (document.documentElement.dataset.epochAi === 'off') return;
    stop(); heldText = ''; const turn = generation; pending = true; push = held; elapsed = performance.now();
    show('Listening');
    try {
      const [caps, state] = await Promise.all([window.epochMedia.capabilities(), epoch.voice.state()]);
      if (turn !== generation) return;
      window.epochPanelPresets.addMasks(caps.symbols); glyph.innerHTML = window.epochPanelPresets.symbol('media');
      if (!caps.ok || !caps.stt) {
        pending = false; show('Add an OpenAI or Gemini key in Settings › AI to talk to Epoch');
        action('Open AI settings', () => epoch.settings.open('ai'));
        if (state.dictation) action('Use dictation', async () => { stop(); await epoch.voice.dictation(); });
        return;
      }
      const confirmed = await window.epochMedia.confirm('transcribe'); if (turn !== generation) return;
      if (!confirmed.ok) { pending = false; return show(confirmed.message); } token = confirmed.confirmationToken;
      const armed = await window.epochMedia.armMic(token); if (turn !== generation) return;
      if (!armed.ok) { pending = false; return show(armed.message); }
      const controller = await window.EpochAudio.transcribingMic({ confirmationToken: token, onStatus: message => { status.textContent = message; status.hidden = false; }, onTranscript: value => {
        if (turn !== generation) return; words.textContent = (heldText ? heldText + ' ' : '') + value.text; if (value.done) heldText += (heldText ? ' ' : '') + value.text;
      }, pushToTalk: held, capture: true, vad: { silenceMs: 850, minSpeechMs: 150 },
        onRealtimeSpeechEnd: () => { if (!held && recording) release(); },
        onSpeechEnd: blob => { if (!held && recording) transcribe(blob, turn); },
        onClose: () => { if (recording && turn === generation && !pending) stop(); } });
      if (turn !== generation) { controller.close(); return; }
      capture = controller; meter.append(controller.meter); pending = false; recording = true;
      timeout = setTimeout(() => stop(), 60000);
    } catch { if (turn === generation) { pending = false; show('Microphone could not start'); } }
  }
  async function release() {
    if (pending || !recording) { stop(); return; }
    const turn = generation; pending = true; recording = false;
    const controller = capture;
    if (controller.streaming?.()) {
      clearTimeout(timeout); timeout = setTimeout(() => stop(), 5000);
      let result;
      try { result = await controller.finishTranscription(); } catch { result = { ok: false }; }
      if (turn !== generation) return;
      controller.close(); capture = null; pending = false; clearTimeout(timeout); meter.replaceChildren();
      if (!result?.ok) { show(result?.message || 'Could not finish hearing that · try again'); return; }
      const text = heldText; heldText = '';
      if (!text.trim()) { show('No words heard · try again'); return; }
      await understood(text); return;
    }
    capture = null;
    const blob = await controller.finish();
    if (turn !== generation) return;
    if (!blob?.size) { pending = false; clearTimeout(timeout); meter.replaceChildren(); const text = heldText; heldText = ''; if (text.trim()) await understood(text); else show('No words heard · try again'); return; }
    await transcribe(blob, turn);
  }
  function toggle() { if (recording) { release(); } else if (pending) stop(); else start(); }
  close.onclick = () => stop();
  epoch.on('voice:push', data => { if (data.cancel) stop(); else if (data.toggle) toggle(); else if (data.start) start(true); else release(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pill.hidden) { e.preventDefault(); stop(); } });
  window.addEventListener('blur', () => { if (push && (recording || pending)) stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', () => stop()); window.addEventListener('beforeunload', () => stop());
  window.epochVoicePill = { toggle, start, release, stop, open: () => !pill.hidden, understood,
    fixture: async (phase, text) => { const c = await window.epochMedia.capabilities(); if (!c.isTest) return; stop(); window.epochPanelPresets.addMasks(c.symbols); glyph.innerHTML = window.epochPanelPresets.symbol('media'); show(phase === 'listening' ? 'Listening' : 'Close 3 YouTube tabs?'); if (phase === 'listening') { const fake = await window.EpochAudio.openMic({}); capture = fake; meter.append(fake.meter); fake.push(.65); } else { action('Cancel', () => stop()); action('Close tabs', () => stop(), true); } } };
  const quick = document.createElement('button'); quick.type = 'button'; quick.textContent = 'Read aloud'; quick.id = 'quickReadAloud'; quick.onclick = () => { document.getElementById('quickSettings').hidden = true; syncOverlay(); epoch.readAloud.start(); }; document.getElementById('readerPreferences')?.before(quick);
})();
