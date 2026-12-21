// Foundation controls and the three lane-owned settings slots. Register callbacks receive checked settings, never keys.
'use strict';
(() => {
  const api = window.epochInternal, media = window.epochMedia, config = window.EpochMediaConfig;
  const slots = new Map(), $ = id => document.getElementById(id);
  let value, capabilities, generation = 0, player, speaking = false;
  function renderSlots() { if (value) for (const [id, render] of slots) render($(id), { settings: { ...value }, capabilities, save }); }
  window.EpochMediaSettings = { register(id, render) {
    if (!['media-voice', 'media-listen', 'media-image'].includes(id) || typeof render !== 'function') throw Error('Unknown media settings slot');
    slots.set(id, render); if (value) renderSlots();
  } };
  if (!api || !media || !config) return;
  const status = text => { $('mediaStatus').textContent = text || ''; };
  function apply(next) {
    // Saving on blur must not replace the button or picker the owner just clicked.
    const textOnly = value && Object.keys(next).every(k => k === 'customPersonality' || next[k] === value[k]);
    value = next;
    if (textOnly) personality(); else render();
  }
  async function save(patch) {
    if (!value) return { ok: false };
    const fields = Object.keys(patch);
    const result = fields.length === 1 ? await api.settings.set('media.' + fields[0], patch[fields[0]])
      : await api.settings.set('media', { ...value, ...patch });
    if (result.ok) { apply(result.value); status('Saved'); } else status(result.message || 'Settings could not save');
    return result;
  }
  const option = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; return o; };
  const custom = $('customPersonality');
  custom.maxLength = config.STYLE_LIMIT;
  $('personality').replaceChildren(...config.PERSONALITIES.map(v => option(v, v[0].toUpperCase() + v.slice(1))));
  $('personality').onchange = () => save({ personality: $('personality').value });
  custom.onblur = async () => {
    if (custom.value === value.customPersonality) return;
    const result = await save({ customPersonality: custom.value });
    if (!result.ok && document.activeElement !== custom) custom.value = value.customPersonality;
  };
  function personality() {
    $('mediaPersonality').hidden = !capabilities?.realtime;
    $('personality').value = value.personality;
    custom.closest('label').hidden = value.personality !== 'custom';
    if (document.activeElement !== custom) custom.value = value.customPersonality;
  }
  function models() {
    const available = capabilities?.providers || [];
    $('mediaModelsTitle').hidden = $('mediaModels').hidden = !available.length;
    $('mediaNaturalVoice').closest('label').hidden = !available.length;
    for (const [key, choices] of Object.entries(config.MODELS)) {
      const select = $(key);
      select.replaceChildren();
      for (const provider of available) {
        const group = document.createElement('optgroup');
        group.label = provider === 'gemini' ? 'Google Gemini' : 'OpenAI';
        for (const model of choices) if (config.provider(model) === provider) group.append(option(model, model));
        select.append(group);
      }
      select.value = config.modelFor(key, value[key], available) || '';
    }
  }
  function voices() {
    if (!value) return;
    const select = $('mediaVoice'), model = $('ttsModel').value;
    const google = model && config.provider(model) === 'gemini';
    const current = google && !value.voice.startsWith('system:') ? value.geminiVoice : value.voice;
    const names = !model ? [] : google ? config.GEMINI_VOICES : config.VOICES;
    select.replaceChildren(...names.map(v => option(v, v[0].toUpperCase() + v.slice(1))));
    const locals = window.speechSynthesis?.getVoices().filter(v => v.localService) || [];
    for (const voice of locals) select.append(option('system:' + voice.name, voice.name + ' · Mac'));
    if (model || current.startsWith('system:')) select.value = current;
    select.closest('label').hidden = !select.options.length;
  }
  function render() {
    if (!value) return;
    $('mediaNaturalVoice').checked = value.naturalVoice; $('mediaSpeed').value = value.speed; $('mediaSpeed').style.setProperty('--range-fill', ((value.speed - .75) / 1.25 * 100) + '%'); $('mediaSpeedValue').textContent = value.speed + '×';
    personality(); models(); voices();
    renderSlots();
  }
  async function refresh() {
    const [s, c] = await Promise.all([api.settings.get(), media.capabilities()]);
    if (s.ok) value = s.settings.media;
    if (c.ok) { capabilities = c; window.epochPanelPresets.addMasks(c.symbols); for (const node of document.querySelectorAll('.media-section-icon')) node.innerHTML = window.epochPanelPresets.symbol('media'); }
    $('mediaAddKey').hidden = !!capabilities?.stt;
    render();
  }
  const sample = 'Hello. I’m Epoch. This is how I sound.';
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
      const r = await media.speak({ text: sample, speed: value.speed, feature: 'voice' });
      if (turn !== generation) return;
      if (!r.ok) { status(r.message); return; }
      player = window.EpochAudio.play(r.audio, { speed: value.speed }); await player.finished;
    } catch { status('The sample could not play'); }
    finally { if (turn === generation) $('mediaSample').disabled = false; }
  };
  $('mediaAddKey').onclick = () => window.openSettingsSection('ai');
  $('mediaNaturalVoice').onchange = () => save({ naturalVoice: $('mediaNaturalVoice').checked });
  $('mediaVoice').onchange = () => {
    stop();
    const voice = $('mediaVoice').value;
    if (config.GEMINI_VOICES.includes(voice)) {
      save({ geminiVoice: voice, ...(value.voice.startsWith('system:') ? { voice: config.DEFAULTS.voice } : {}) });
    } else save({ voice });
  };
  $('mediaSpeed').oninput = () => { $('mediaSpeed').style.setProperty('--range-fill', ((Number($('mediaSpeed').value) - .75) / 1.25 * 100) + '%'); $('mediaSpeedValue').textContent = $('mediaSpeed').value + '×'; };
  $('mediaSpeed').onchange = () => save({ speed: Number($('mediaSpeed').value) });
  for (const key of Object.keys(config.MODELS)) {
    $(key).onchange = () => { if (key === 'ttsModel') stop(); save({ [key]: $(key).value }); };
  }
  api.on('keys:update', refresh);
  api.on('settings:changed', ({ key, value: next }) => { if (key === 'media') apply(next); });
  window.speechSynthesis?.addEventListener('voiceschanged', voices);
  window.addEventListener('focus', refresh); window.addEventListener('pagehide', stop); window.addEventListener('beforeunload', stop);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  refresh();
})();
