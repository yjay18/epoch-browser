// Voice lane rows live only in the foundation slot. Re-renders replace handlers and DOM together.
'use strict';
window.EpochMediaSettings.register('media-voice', (container, { settings, capabilities, save }) => {
  const config = window.EpochMediaConfig, providers = capabilities?.providers || [];
  const live = settings.voiceEngine === 'live', role = live ? 'liveModel' : 'realtimeModel';
  const model = config.modelFor(role, settings[role], providers);
  const duplex = model === 'gemini-live-duplex-1';
  const title = document.createElement('h3'); title.textContent = 'Voice chat';
  const group = document.createElement('div'); group.className = 'media-engine-segments'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'Voice chat mode');
  const message = document.createElement('p'); message.setAttribute('role', 'status');
  for (const [engine, label] of [['standard', 'Standard'], ['realtime', 'Realtime'], ['live', 'Live']]) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.engine = engine; b.className = 'btn'; b.setAttribute('aria-pressed', String((settings.voiceEngine !== 'standard' && !capabilities?.realtime ? 'standard' : settings.voiceEngine) === engine));
    b.textContent = label; b.hidden = engine !== 'standard' && !capabilities?.realtime;
    b.onclick = () => { if (engine !== 'standard' && !capabilities?.realtime) { message.textContent = 'Add an OpenAI or Gemini key in Settings › AI'; return; } save({ voiceEngine: engine }); }; group.append(b);
  }
  const controls = document.createElement('div'); controls.className = 'media-controls'; controls.hidden = settings.voiceEngine === 'standard' || !capabilities?.realtime;
  function choice(field, label, values, current, labelFor = value => value) {
    const row = document.createElement('label'), select = document.createElement('select');
    row.textContent = label; select.className = 'field'; select.id = field;
    for (const value of values) {
      const o = document.createElement('option'); o.value = value; o.textContent = labelFor(value);
      if (field === 'liveVoice' && config.LIVE_VOICE_INFO[value][2]) o.title = config.LIVE_VOICE_INFO[value][2];
      select.append(o);
    }
    select.value = current; select.onchange = () => save({ [field]: select.value });
    row.append(select); controls.append(row);
  }
  function toggle(field, label) {
    const row = document.createElement('label'), box = document.createElement('input');
    row.textContent = label; row.className = 'switch-row';
    box.id = field; box.type = 'checkbox'; box.className = 'switch'; box.setAttribute('role', 'switch');
    box.checked = settings[field]; box.onchange = () => save({ [field]: box.checked });
    row.append(box); controls.append(row);
  }
  choice(role, live ? 'Live model' : 'Realtime model',
    (live ? config.LIVE_MODELS : config.REALTIME_MODELS).filter(m => providers.includes(config.provider(m))),
    model || '', value => value === 'gemini-live-duplex-1' ? value + ' (beta)' : value);
  if (model && !duplex) {
    if (live) choice('liveVoice', 'Live voice', config.LIVE_VOICES, settings.liveVoice, v => config.LIVE_VOICE_INFO[v].slice(0, 2).join(' · '));
    else if (config.provider(model) === 'gemini') choice('geminiVoice', 'Realtime voice', config.GEMINI_VOICES, settings.geminiVoice);
    else choice('realtimeVoice', 'Realtime voice', config.VOICES, settings.realtimeVoice, v => v[0].toUpperCase() + v.slice(1));
    if (live || !settings.pushToTalk) choice('replyEagerness', 'Reply eagerness', ['low', 'medium', 'high'], settings.replyEagerness, v => v[0].toUpperCase() + v.slice(1));
    toggle('pushToTalk', 'Push to talk');
  }
  if (duplex) toggle('chimeIn', 'Chime in');
  if (live && model) toggle('standby', 'Standby');
  const row = document.createElement('label'), limit = document.createElement('input'); row.textContent = live ? 'Stop Live after' : 'Stop Realtime after'; limit.id = 'realtimeMaxMinutes'; limit.type = 'number'; limit.className = 'field'; limit.min = '1'; limit.max = '120'; limit.value = settings.realtimeMaxMinutes; limit.onchange = () => { if (limit.checkValidity()) save({ realtimeMaxMinutes: Number(limit.value) }); }; const field = document.createElement('span'); field.className = 'media-minute-field'; const suffix = document.createElement('span'); suffix.textContent = 'min'; field.append(limit, suffix); row.append(field); controls.append(row);
  container.replaceChildren(title, group, controls, message);
});
