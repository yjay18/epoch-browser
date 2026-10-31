// Voice lane rows live only in the foundation slot. Re-renders replace handlers and DOM together.
'use strict';
window.DotMediaSettings.register('media-voice', (container, { settings, capabilities, save }) => {
  const title = document.createElement('h3'); title.textContent = 'Voice chat';
  const group = document.createElement('div'); group.className = 'media-engine-segments'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'Voice chat engine');
  const message = document.createElement('p'); message.setAttribute('role', 'status');
  for (const [engine, label, help] of [['standard', 'Standard', 'Any model, your tools'], ['realtime', 'Realtime', 'Fastest, OpenAI only · about $0.10–0.30 a minute']]) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.engine = engine; b.className = 'btn'; b.setAttribute('aria-pressed', String((settings.voiceEngine === 'realtime' && !capabilities?.stt ? 'standard' : settings.voiceEngine) === engine));
    const name = document.createElement('strong'), line = document.createElement('small'); name.textContent = label; line.textContent = help; b.append(name, line);
    b.onclick = () => { if (engine === 'realtime' && !capabilities?.stt) { message.textContent = 'Add an OpenAI key in Settings › AI'; return; } save({ voiceEngine: engine }); }; group.append(b);
  }
  const controls = document.createElement('div'); controls.className = 'media-controls'; controls.hidden = settings.voiceEngine !== 'realtime';
  for (const [field, label, values] of [['realtimeModel', 'Realtime model', ['gpt-realtime', 'gpt-realtime-mini']], ['realtimeVoice', 'Realtime voice', ['marin', 'cedar', ...window.DotMediaConfig.VOICES]]]) {
    const row = document.createElement('label'), select = document.createElement('select'); row.textContent = label; select.className = 'field'; select.id = field;
    for (const value of values) { const o = document.createElement('option'); o.value = value; o.textContent = value; select.append(o); } select.value = settings[field]; select.onchange = () => save({ [field]: select.value }); row.append(select); controls.append(row);
  }
  const row = document.createElement('label'), limit = document.createElement('input'); row.textContent = 'Stop Realtime after'; limit.id = 'realtimeMaxMinutes'; limit.type = 'number'; limit.className = 'field'; limit.min = '1'; limit.max = '120'; limit.value = settings.realtimeMaxMinutes; limit.onchange = () => { if (limit.checkValidity()) save({ realtimeMaxMinutes: Number(limit.value) }); }; const field = document.createElement('span'); field.className = 'media-minute-field'; const suffix = document.createElement('span'); suffix.textContent = 'min'; field.append(limit, suffix); row.append(field); controls.append(row);
  container.replaceChildren(title, group, controls, message);
});
