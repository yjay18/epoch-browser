// Foundation controls and the three lane-owned settings slots. Register callbacks receive checked settings, never keys.
'use strict';
(() => {
  const api = window.dotInternal, media = window.dotMedia, config = window.DotMediaConfig;
  const slots = new Map(), $ = id => document.getElementById(id);
  let value, capabilities, generation = 0, player, speaking = false;
  function renderSlots() { if (value) for (const [id, render] of slots) render($(id), { settings: { ...value }, capabilities, save }); }
  window.DotMediaSettings = { register(id, render) {
    if (!['media-voice', 'media-listen', 'media-image'].includes(id) || typeof render !== 'function') throw Error('Unknown media settings slot');
    slots.set(id, render); if (value) renderSlots();
  } };
  if (!api || !media || !config) return;
  const status = text => { $('mediaStatus').textContent = text || ''; };
  async function save(patch) {
    if (!value) return { ok: false };
    const result = await api.settings.set('media', { ...value, ...patch });
    if (result.ok) { value = result.value; render(); status('Saved'); } else status(result.message || 'Settings could not save');
    return result;
  }
  function voices() {
    const select = $('mediaVoice'), current = value?.voice || config.DEFAULTS.voice;
    const option = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; return o; };
    select.replaceChildren(...config.VOICES.map(v => option(v, v[0].toUpperCase() + v.slice(1))));
    const locals = window.speechSynthesis?.getVoices().filter(v => v.localService) || [];
    for (const voice of locals) select.append(option('system:' + voice.name, voice.name + ' · Mac'));
    if (![...select.options].some(o => o.value === current)) select.append(option(current, current.replace(/^system:/, '') + ' · unavailable'));
    select.value = current;
  }
  function render() {
    if (!value) return;
    $('mediaNaturalVoice').checked = value.naturalVoice; $('mediaSpeed').value = value.speed; $('mediaSpeed').style.setProperty('--range-fill', ((value.speed - .75) / 1.25 * 100) + '%'); $('mediaSpeedValue').textContent = value.speed + '×';
    voices(); for (const key of Object.keys(config.MODELS)) $(key).value = value[key];
    renderSlots();
  }
  async function refresh() {
    const [s, c] = await Promise.all([api.settings.get(), media.capabilities()]);
    if (s.ok) value = s.settings.media;
    if (c.ok) { capabilities = c; window.dotPanelPresets.addMasks(c.symbols); for (const node of document.querySelectorAll('.media-section-icon')) node.innerHTML = window.dotPanelPresets.symbol('media'); }
    $('mediaProvider').textContent = capabilities?.stt ? 'Uses your OpenAI key' : 'Add an OpenAI key in Settings › AI';
    $('mediaAddKey').hidden = !!capabilities?.stt;
    const estimate = sample.length / 1000 * (capabilities?.prices.ttsPer1kChars || 0);
    $('mediaSampleCost').textContent = 'Natural voice · est. $' + estimate.toFixed(4) + ' per sample. Mac voices are free.';
    render();
  }
  const sample = 'Hello. I’m Dot. This is how I sound.';
  function stop() { generation++; player?.stop(); if (speaking) window.speechSynthesis?.cancel(); speaking = false; $('mediaSample').disabled = false; media.stop(); }
  $('mediaSample').onclick = async () => {
    stop(); const turn = generation; $('mediaSample').disabled = true; status('');
    try {
      if (!capabilities || capabilities.isTest) { status('Sample ready · muted in test mode'); return; }
      if (!value.naturalVoice || !capabilities.naturalVoice || value.voice.startsWith('system:')) {
        const locals = window.speechSynthesis?.getVoices().filter(v => v.localService) || [], voice = locals.find(v => 'system:' + v.name === value.voice) || locals[0];
        if (!voice) { status('No local Mac voice is available'); return; }
        const utterance = new SpeechSynthesisUtterance(sample); utterance.voice = voice; utterance.rate = value.speed; speaking = true;
        utterance.onend = utterance.onerror = () => { speaking = false; }; window.speechSynthesis.speak(utterance); return;
      }
      const r = await media.speak({ text: sample, voice: value.voice, speed: value.speed, feature: 'voice' });
      if (turn !== generation) return;
      if (!r.ok) { status(r.message); return; }
      player = window.DotAudio.play(r.audio); await player.finished;
    } catch { status('The sample could not play'); }
    finally { if (turn === generation) $('mediaSample').disabled = false; }
  };
  $('mediaAddKey').onclick = () => window.openSettingsSection('ai');
  $('mediaNaturalVoice').onchange = () => save({ naturalVoice: $('mediaNaturalVoice').checked });
  $('mediaVoice').onchange = () => { stop(); save({ voice: $('mediaVoice').value }); };
  $('mediaSpeed').oninput = () => { $('mediaSpeed').style.setProperty('--range-fill', ((Number($('mediaSpeed').value) - .75) / 1.25 * 100) + '%'); $('mediaSpeedValue').textContent = $('mediaSpeed').value + '×'; };
  $('mediaSpeed').onchange = () => save({ speed: Number($('mediaSpeed').value) });
  for (const [key, models] of Object.entries(config.MODELS)) {
    for (const model of models) { const o = document.createElement('option'); o.value = model; o.textContent = model; $(key).append(o); }
    $(key).onchange = () => save({ [key]: $(key).value });
  }
  api.on('keys:update', refresh);
  api.on('settings:changed', ({ key, value: next }) => { if (key === 'media') { value = next; render(); } });
  window.speechSynthesis?.addEventListener('voiceschanged', voices);
  window.addEventListener('focus', refresh); window.addEventListener('pagehide', stop); window.addEventListener('beforeunload', stop);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  refresh();
})();
