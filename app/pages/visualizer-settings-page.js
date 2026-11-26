'use strict';
(() => {
  const api = window.dotInternal;
  if (!api) return;
  const pane = document.getElementById('visualizerControls');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let saved, renders = 0;
  let updates = Promise.resolve();
  function write(patch) {
    updates = updates.then(async () => {
      const result = await api.settings.set('visualizer', { ...saved, ...patch(saved) });
      if (result.ok) saved = result.value;
      await render();
    });
  }
  function control(spec, value, change, parent = pane) {
    const label = document.createElement('label');
    label.className = 'switch-row';
    const name = document.createElement('span');
    name.className = 'label';
    name.textContent = spec.label;
    const input = document.createElement(spec.type === 'select' ? 'select' : 'input');
    input.id = 'visualizer-' + spec.key;
    if (spec.type === 'select') {
      input.className = 'field';
      for (const option of spec.options) {
        const [id, title] = Array.isArray(option) ? option : [option, option[0].toUpperCase() + option.slice(1)];
        input.add(new Option(title, id));
      }
    } else if (spec.type === 'toggle') {
      input.type = 'checkbox';
      input.className = 'switch';
      input.setAttribute('role', 'switch');
      input.checked = value;
    } else {
      input.type = spec.type;
      if (spec.type === 'range') Object.assign(input, { min: spec.min, max: spec.max, step: spec.step });
      if (spec.type === 'text') input.maxLength = spec.maxLength || 40;
    }
    if (spec.type !== 'toggle') input.value = value;
    input.onchange = () => change(spec.type === 'toggle' ? input.checked
      : spec.type === 'range' ? input.valueAsNumber : input.value);
    label.append(name, input);
    parent.append(label);
  }
  function field(key, label, type, extra = {}, value = saved[key]) {
    control({ key, label, type, ...extra }, value, next => write(() => ({ [key]: next })));
  }
  async function render() {
    if (!saved) return;
    const id = ++renders;
    const result = await api.visualizer.placements(motion.matches);
    if (!result.ok || id !== renders) return;
    pane.replaceChildren();
    const choices = items => items.map(item => [item.id, item.name[0].toUpperCase() + item.name.slice(1).toLowerCase()]);
    field('design', 'Design', 'select', { options: choices(DotViz.designs) });
    field('palette', 'Palette', 'select', { options: choices(DotViz.PALETTES) });
    field('intensity', 'Intensity (Calm to Wild)', 'range', { min: 0.3, max: 1.7, step: 0.05 });
    for (const [key, label] of [['bar', 'Bar pulse'], ['home', 'Home background'], ['mini', 'Mini window']]) {
      field(key, label, 'toggle', {}, result.placements[key]);
    }
    const design = DotViz.getDesign(saved.design);
    for (const spec of design.settings) {
      control(spec, saved.options[design.id]?.[spec.key] ?? spec.default, value => write(current => ({
        options: { ...current.options, [design.id]: { ...current.options[design.id], [spec.key]: value } }
      })));
    }
    if (design.id !== 'glyph-rain' || result.private || document.documentElement.dataset.dotAi === 'off') return;
    const ai = document.createElement('div');
    ai.className = 'visualizer-ai';
    pane.append(ai);
    control({ key: 'lyrics', label: 'Lyrics from the song', type: 'toggle' }, saved.lyrics, value => write(() => ({ lyrics: value })), ai);
    const form = document.createElement('form');
    const label = document.createElement('label');
    label.textContent = 'ElevenLabs key';
    const key = document.createElement('input');
    Object.assign(key, { id: 'visualizer-elevenlabs-key', type: 'password', className: 'field', autocomplete: 'off', maxLength: 512 });
    label.append(key);
    const save = document.createElement('button');
    Object.assign(save, { type: 'submit', className: 'btn', textContent: 'Save' });
    const clear = document.createElement('button');
    Object.assign(clear, { type: 'button', className: 'btn quiet', textContent: 'Remove key', hidden: true });
    const status = document.createElement('output');
    status.setAttribute('role', 'status');
    form.append(label, save, clear, status);
    ai.append(form);
    async function refreshKey() {
      const state = await api.visualizer.lyricsStatus();
      if (!state.ok) return;
      key.placeholder = state.saved ? 'Key saved' : 'No key saved';
      clear.hidden = !state.saved;
      status.textContent = state.rejected ? 'Key not accepted' : '';
    }
    async function saveKey(value) {
      const state = await api.visualizer.saveKey(value);
      if (state.ok) await refreshKey();
      else status.textContent = 'Key could not be saved';
    }
    form.onsubmit = event => {
      event.preventDefault();
      const value = key.value.trim();
      key.value = '';
      if (value) void saveKey(value);
    };
    clear.onclick = () => { key.value = ''; void saveKey(''); };
    ai.refreshKey = refreshKey;
    void refreshKey();
  }
  api.on('settings:changed', ({ key, value }) => {
    if (key === 'visualizer') { saved = value; void render(); }
  });
  api.on('keys:update', () => pane.querySelector('.visualizer-ai')?.refreshKey());
  new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-dot-ai'] });
  motion.addEventListener('change', render);
  api.settings.get().then(result => {
    if (result.ok && !saved) { saved = result.settings.visualizer; void render(); }
  });
})();
