// Playback belongs to a trusted Epoch document, never to the website. Nothing persists beyond this view.
'use strict';
(async () => {
  const api = window.epochRead, media = window.epochMedia, $ = id => document.getElementById(id), core = window.EpochReadAloud;
  const data = await api.data(); if (!data.ok) return api.close();
  window.epochPanelPresets.addMasks(data.symbols);
  const icon = (id, name) => { $(id).innerHTML = window.epochPanelPresets.symbol(name); };
  for (const [id, name] of [['readGlyph', 'voice-mic'], ['readBack', 'voice-back'], ['readNext', 'voice-next']]) icon(id, name);
  $('readTitle').textContent = 'Read aloud'; $('readTitle').title = data.title;
  $('readSpeed').value = data.settings.speed;
  $('readVoice').value = data.naturalVoice && data.settings.naturalVoice && !data.settings.voice.startsWith('system:') ? 'natural' : 'mac';
  $('readVoice').options[0].hidden = $('readVoice').options[0].disabled = !data.naturalVoice;
  const natural = data.provider === 'gemini' ? data.settings.geminiVoice : data.settings.voice.startsWith('system:') ? 'alloy' : data.settings.voice;
  $('readVoice').options[0].textContent = natural[0].toUpperCase() + natural.slice(1);
  function localVoiceName() { const voices = window.speechSynthesis?.getVoices().filter(v => v.localService) || []; const voice = voices.find(v => 'system:' + v.name === data.settings.voice) || voices[0]; $('readVoice').options[1].textContent = voice?.name || (data.settings.voice.startsWith('system:') ? data.settings.voice.slice(7) : 'System voice'); }
  localVoiceName(); window.speechSynthesis?.addEventListener('voiceschanged', localVoiceName);
  const chunks = core.sentences(data.text); let at = core.position(chunks, data.start), generation = 0, playing = false, paused = false, speechResolve, player, utterance, next, confirmationToken, confirmed = false, closed = false;
  const status = text => { $('readStatus').textContent = text; };
  const paint = () => { icon('readPlay', playing ? 'voice-pause' : 'voice-play'); $('readPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play'); $('readPlay').title = playing ? 'Pause' : 'Play'; };
  function pause() { playing = paused = false; speechResolve?.(false); speechResolve = null; generation++; player?.stop(); window.speechSynthesis?.cancel(); next = null; paint(); }
  let beforeAI = $('readVoice').value;
  new MutationObserver(async () => {
    if (document.documentElement.dataset.epochAi === 'off') {
      beforeAI = $('readVoice').value; if (beforeAI === 'natural') pause();
      data.naturalVoice = false; $('readVoice').value = 'mac';
      $('readVoice').options[0].hidden = $('readVoice').options[0].disabled = true;
    } else {
      const caps = await media.capabilities(); if (document.documentElement.dataset.epochAi === 'off') return;
      data.naturalVoice = !!caps.naturalVoice;
      $('readVoice').options[0].hidden = $('readVoice').options[0].disabled = !data.naturalVoice;
      $('readVoice').value = data.naturalVoice ? beforeAI : 'mac';
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-epoch-ai'] });
  async function stop() { if (closed) return; closed = true; pause(); await media.stop(); api.close(); }
  const request = i => media.speak({ text: chunks[i].text, voice: natural, speed: Number($('readSpeed').value), feature: 'voice', confirmationToken });
  async function play() {
    if (!chunks.length || closed) return;
    if (data.privateConfirmed && !confirmed) { const c = await media.confirm('speak'); if (!c.ok) return status(c.message); confirmationToken = c.confirmationToken; confirmed = true; }
    playing = true; const turn = ++generation; paint();
    while (playing && turn === generation && at < chunks.length) {
      const chunk = chunks[at], h = await api.highlight({ start: chunk.start, end: chunk.end });
      if (!h.ok || turn !== generation) { if (turn === generation) { pause(); status('The page changed'); } return; }
      status(chunk.text);
      if ($('readVoice').value === 'natural') {
        const r = await (next?.at === at ? next.promise : request(at)); next = null;
        if (turn !== generation) return;
        if (!r.ok) { pause(); status(r.message); await media.stop(); return; }
        if (at + 1 < chunks.length) next = { at: at + 1, promise: request(at + 1) };
        player = window.EpochAudio.play(r.audio, { speed: Number($('readSpeed').value) }); if (paused) player.pause(); await player.finished;
      } else {
        const ok = await new Promise(resolve => {
          speechResolve = resolve;
          if (data.isTest) return resolve(true);
          const synth = window.speechSynthesis, locals = synth?.getVoices().filter(v => v.localService) || [], voice = locals.find(v => 'system:' + v.name === data.settings.voice) || locals[0];
          if (!voice) return resolve(false);
          utterance = new SpeechSynthesisUtterance(chunk.text); utterance.voice = voice; utterance.rate = Number($('readSpeed').value);
          utterance.onend = () => resolve(true); utterance.onerror = () => resolve(false); synth.speak(utterance);
        });
        if (!ok && turn === generation) { pause(); status('No local Mac voice is available'); return; }
      }
      if (turn !== generation) return;
      // Test mode never plays sound and advances only through the controls, keeping fixture positions observable.
      if (data.isTest) return;
      at++;
    }
    if (turn === generation) { pause(); at = 0; status('Finished'); if (data.listen) api.finished(); } // §197: the next article
  }
  $('readPlay').onclick = () => {
    if (playing) { playing = false; paused = true; player?.pause(); window.speechSynthesis?.pause(); paint(); }
    else if (paused) { paused = false; playing = true; player?.resume(); window.speechSynthesis?.resume(); paint(); }
    else play();
  };
  const jump = offset => { pause(); at = Math.max(0, Math.min(chunks.length - 1, offset)); play(); };
  $('readBack').onclick = () => jump(at - 1); $('readNext').onclick = () => jump(at + 1);
  $('readVoice').onchange = () => { pause(); play(); };
  $('readSpeed').onchange = () => {
    if ($('readVoice').value === 'natural') player?.setSpeed(Number($('readSpeed').value));
    else { pause(); play(); }
  };
  $('readClose').onclick = stop;
  api.onJump(({ offset }) => jump(core.position(chunks, offset)));
  api.onLook(look => { const bg = look.tokens?.bg; if (bg) document.documentElement.style.setProperty('--bg', bg); for (const key of ['fg', 'muted', 'line', 'accent']) if (look.tokens?.[key]) document.documentElement.style.setProperty('--' + key, look.tokens[key]); document.body.classList.toggle('light', look.tokens?.['color-scheme'] === 'light'); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') stop(); });
  window.addEventListener('pagehide', () => { closed = true; pause(); media.stop(); });
  // Switching tabs hides only the player; playback continues until navigation or explicit Stop.
  paint(); if (!data.listen && data.text.length > 5000 && $('readVoice').value === 'natural') status(''); else play(); // §197: a queue plays at once
})();
