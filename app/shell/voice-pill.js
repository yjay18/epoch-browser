// The owner sees every understood utterance before a command runs; a close plan needs a real button press.
'use strict';
(() => {
  if (new URLSearchParams(location.search).has('rail')) return;
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'voice-pill.css'; document.head.append(css);
  const pill = document.createElement('section'); pill.id = 'voicePill'; pill.hidden = true; pill.setAttribute('role', 'dialog'); pill.setAttribute('aria-label', 'Talk to Dot');
  const head = document.createElement('div'); head.className = 'voice-top'; const title = document.createElement('strong'); title.textContent = 'Talk to Dot';
  const close = document.createElement('button'); close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Cancel voice command');
  head.append(title, close);
  const words = document.createElement('p'); words.setAttribute('aria-live', 'polite');
  const hint = document.createElement('small'), meter = document.createElement('div'), actions = document.createElement('div'); actions.className = 'voice-actions';
  pill.append(head, meter, words, hint, actions); document.body.append(pill);
  let capture, recording = false, push = false, generation = 0, pending = false, token, elapsed, timeout;
  const show = (text, help = 'Esc to cancel') => { pill.hidden = false; words.textContent = text; hint.textContent = help; syncOverlay(); };
  function stop(hide = true) {
    generation++; recording = pending = false; capture?.close(); capture = null; clearTimeout(timeout); meter.replaceChildren(); actions.replaceChildren();
    window.dotMedia.stop(); if (hide) { pill.hidden = true; syncOverlay(); }
  }
  function action(text, run, primary = false) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = text; if (primary) b.className = 'voice-confirm';
    b.onclick = e => { if (e.isTrusted) run(); }; actions.append(b); return b;
  }
  async function understood(text) {
    const turn = generation; actions.replaceChildren(); show(text, 'Understood');
    const plan = await dot.voice.prepare(text); if (turn !== generation) return;
    if (!plan.ok) return show(plan.message || 'Say it again');
    if (plan.route.kind === 'ignore') return show('No words heard · try again');
    const execute = async tapped => {
      actions.replaceChildren(); show(text, 'Working');
      const r = await dot.voice.execute(plan.token, tapped); if (turn !== generation) return;
      show(text, r.summary || r.answer || r.message || (r.ok ? 'Done' : 'Stopped'));
    };
    if (plan.route.needsConfirmation) {
      hint.textContent = plan.route.kind === 'close-tabs' ? 'Close ' + plan.route.ids.length + ' matching tabs?' : 'Close this tab?';
      action('Cancel', () => stop()); action('Confirm', () => execute(true), true);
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
      let audio = new Uint8Array(await blob.arrayBuffer()); blob = null;
      const r = await window.dotMedia.transcribe({ audio, mime: 'audio/webm', feature: 'voice', confirmationToken: token }); audio = null;
      if (turn !== generation) return;
      pending = false; if (!r.ok) { show(r.message); window.dotMedia.stop(); return; }
      await understood(r.text);
    } catch { if (turn === generation) { pending = false; show('Could not hear that · try again'); } }
  }
  async function start(held = false) {
    stop(); const turn = generation; pending = true; push = held; elapsed = performance.now();
    show('Listening', held ? 'Release to send' : 'Esc to cancel');
    try {
      const [caps, state] = await Promise.all([window.dotMedia.capabilities(), dot.voice.state()]);
      if (turn !== generation) return;
      if (!caps.ok || !caps.stt) {
        pending = false; show('Add an OpenAI key in Settings › AI to talk to Dot');
        action('Open AI settings', () => dot.settings.open('ai'));
        if (state.dictation) action('Use dictation', async () => { stop(); await dot.voice.dictation(); });
        return;
      }
      const confirmed = await window.dotMedia.confirm('transcribe'); if (turn !== generation) return;
      if (!confirmed.ok) { pending = false; return show(confirmed.message); } token = confirmed.confirmationToken;
      const armed = await window.dotMedia.armMic(token); if (turn !== generation) return;
      if (!armed.ok) { pending = false; return show(armed.message); }
      const controller = await window.DotAudio.openMic({ pushToTalk: held, capture: true, vad: { silenceMs: 850, minSpeechMs: 150 },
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
    const controller = capture; capture = null;
    const blob = await controller.finish();
    if (!blob?.size) { pending = false; show('No words heard · try again'); return; }
    await transcribe(blob, turn);
  }
  function toggle() { if (recording) { release(); } else if (pending) stop(); else start(); }
  close.onclick = () => stop();
  dot.on('voice:push', data => { if (data.cancel) stop(); else if (data.toggle) toggle(); else if (data.start) start(true); else release(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pill.hidden) { e.preventDefault(); stop(); } });
  window.addEventListener('blur', () => { if (push && (recording || pending)) stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', () => stop()); window.addEventListener('beforeunload', () => stop());
  window.dotVoicePill = { toggle, start, release, stop, open: () => !pill.hidden, understood,
    fixture: async (phase, text) => { const c = await window.dotMedia.capabilities(); if (!c.isTest) return; stop(); show(text || 'Listening', phase === 'listening' ? 'Release to send' : 'Close 3 matching tabs?'); if (phase === 'listening') { const fake = await window.DotAudio.openMic({}); capture = fake; meter.append(fake.meter); } else { action('Cancel', () => stop()); action('Confirm', () => stop(), true); } } };
  const quick = document.createElement('button'); quick.type = 'button'; quick.textContent = 'Read aloud'; quick.id = 'quickReadAloud'; quick.onclick = () => { document.getElementById('quickSettings').hidden = true; syncOverlay(); dot.readAloud.start(); }; document.getElementById('readerPreferences')?.before(quick);
})();
