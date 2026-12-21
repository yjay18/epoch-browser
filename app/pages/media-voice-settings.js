// Voice lane rows live only in the foundation slot. Re-renders replace handlers and DOM together.
'use strict';
window.EpochMediaSettings.register('media-voice', (container, { settings, capabilities, save }) => {
  const config = window.EpochMediaConfig, providers = capabilities?.providers || [];
  const model = config.modelFor('realtimeModel', settings.realtimeModel, providers);
  const title = document.createElement('h3'); title.textContent = 'Voice chat';
  const group = document.createElement('div'); group.className = 'media-engine-segments'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'Voice chat mode');
  const message = document.createElement('p'); message.setAttribute('role', 'status');
  for (const [engine, label] of [['standard', 'Standard'], ['realtime', 'Realtime']]) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.engine = engine; b.className = 'btn'; b.setAttribute('aria-pressed', String((settings.voiceEngine === 'realtime' && !capabilities?.realtime ? 'standard' : settings.voiceEngine) === engine));
    b.textContent = label; b.hidden = engine === 'realtime' && !capabilities?.realtime;
    b.onclick = () => { if (engine === 'realtime' && !capabilities?.realtime) { message.textContent = 'Add an OpenAI or Gemini key in Settings › AI'; return; } save({ voiceEngine: engine }); }; group.append(b);
  }
  const controls = document.createElement('div'); controls.className = 'media-controls'; controls.hidden = settings.voiceEngine !== 'realtime' || !capabilities?.realtime;
  function choice(field, label, values, current) {
    const row = document.createElement('label'), select = document.createElement('select');
    row.textContent = label; select.className = 'field'; select.id = field;
    for (const value of values) {
      const o = document.createElement('option'); o.value = value; o.textContent = value; select.append(o);
    }
    select.value = current; select.onchange = () => save({ [field]: select.value });
    row.append(select); controls.append(row);
  }
  choice('realtimeModel', 'Realtime model', config.REALTIME_MODELS.filter(m => providers.includes(config.provider(m))), model || '');
  if (model && config.provider(model) === 'openai') choice('realtimeVoice', 'Realtime voice', config.VOICES, settings.realtimeVoice);
  const row = document.createElement('label'), limit = document.createElement('input'); row.textContent = 'Stop Realtime after'; limit.id = 'realtimeMaxMinutes'; limit.type = 'number'; limit.className = 'field'; limit.min = '1'; limit.max = '120'; limit.value = settings.realtimeMaxMinutes; limit.onchange = () => { if (limit.checkValidity()) save({ realtimeMaxMinutes: Number(limit.value) }); }; const field = document.createElement('span'); field.className = 'media-minute-field'; const suffix = document.createElement('span'); suffix.textContent = 'min'; field.append(limit, suffix); row.append(field); controls.append(row);
  container.replaceChildren(title, group, controls, message);
});
