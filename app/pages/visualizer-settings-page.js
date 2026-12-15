'use strict';
(() => {
  const api = window.epochInternal;
  if (!api) return;
  const pane = document.getElementById('visualizerControls');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let saved, renders = 0, pending = 0;
  let controls = null, ai = null, versions;
  let updates = Promise.resolve();
  function write(patch) {
    pending++;
    updates = updates.then(async () => {
      try {
        const result = await api.settings.set('visualizer', patch);
        if (result.ok) saved = result.value;
        else await render();
      } finally {
        pending--;
      }
    });
  }
  function control(spec, change, parent = pane) {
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
    } else {
      input.type = spec.type;
      if (spec.type === 'range') Object.assign(input, { min: spec.min, max: spec.max, step: spec.step });
      if (spec.type === 'text') input.maxLength = spec.maxLength || 40;
    }
    input.onchange = () => change(spec.type === 'toggle' ? input.checked
      : spec.type === 'range' ? input.valueAsNumber : input.value);
    label.append(name, input);
    parent.append(label);
    return input;
  }
  function field(key, label, type, extra = {}) {
    return control({ key, label, type, ...extra }, next => write({ [key]: next }));
  }
  function buildControls() {
    pane.replaceChildren();
    const choices = items => items.map(item => [item.id, item.name[0].toUpperCase() + item.name.slice(1).toLowerCase()]);
    controls = {
      design: field('design', 'Design', 'select', { options: choices(EpochViz.designs) }),
      palette: field('palette', 'Palette', 'select', { options: choices(EpochViz.PALETTES) }),
      intensity: field('intensity', 'Intensity (Calm to Wild)', 'range', { min: 0.3, max: 1.7, step: 0.05 }),
      bar: field('bar', 'Bar pulse', 'toggle'),
      home: field('home', 'Home background', 'toggle'),
      mini: field('mini', 'Mini window', 'toggle')
    };
    versions = document.createElement('div');
    versions.className = 'switch-row';
    versions.id = 'visualizer-recordings';
    versions.hidden = true;
    pane.append(versions);
  }
  function showVersions(count) {
    if (versions.dataset.count === String(count)) return;
    versions.dataset.count = String(count);
    versions.hidden = !count;
    versions.replaceChildren();
    if (!count) return;
    const name = document.createElement('span');
    name.className = 'label';
    name.textContent = 'Saved lyric versions · ' + count;
    const status = document.createElement('output');
    status.setAttribute('role', 'status');
    const clear = confirmButton('Forget all', 'Forget all saved lyric versions', async () => {
      if (clear.disabled) return;
      clear.disabled = true;
      const result = await api.settings.set('visualizer', { lyricRecordings: {} }).catch(() => null);
      if (result?.ok) {
        saved = result.value;
        if (document.activeElement === clear) controls.mini.focus();
        void render();
      } else {
        clear.classList.remove('armed');
        clear.textContent = 'Forget all';
        clear.disabled = false;
        status.textContent = 'Couldn’t forget saved versions';
      }
    });
    versions.append(name, status, clear);
  }
  function ensureAi(show) {
    if (!show) {
      if (ai) { ai.remove(); ai = null; }
      return;
    }
    if (ai) return;
    const section = document.createElement('div');
    section.className = 'visualizer-ai';
    const lookup = control({ key: 'songLookup', label: 'Song lookup', type: 'select',
      options: ['off', 'cheapest'] }, next => write({ songLookup: next }), section);
    const refreshModels = async () => {
      const result = await api.ai.providers();
      if (!result.ok || ai !== section) return;
      lookup.length = 2;
      for (const provider of result.presets.filter(p => p.keySet)) {
        for (const { id } of provider.models) lookup.add(new Option(provider.label + ' · ' + id, provider.id + ':' + id));
      }
      section.updateLookup();
    };
    section.updateLookup = () => {
      lookup.value = saved.songLookup;
      if (lookup.selectedIndex < 0) lookup.selectedIndex = 0;
    };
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
    section.append(form);
    async function refreshKey() {
      const state = await api.visualizer.lyricsStatus();
      if (!state.ok) return;
      key.placeholder = state.saved ? 'Key saved' : 'No key saved';
      clear.hidden = !state.saved;
      status.textContent = state.rejected ? 'Key not accepted' : '';
    }
    async function saveKey(value) {
      const state = await api.visualizer.saveKey(value);
      if (state.ok) { key.value = ''; await refreshKey(); }
      else status.textContent = 'Key could not be saved';
    }
    form.onsubmit = event => {
      event.preventDefault();
      const value = key.value.trim();
      if (value) void saveKey(value);
    };
    clear.onclick = () => { key.value = ''; void saveKey(''); };
    section.refreshKey = refreshKey;
    section.refreshModels = refreshModels;
    pane.append(section);
    ai = section;
    void refreshModels();
    void refreshKey();
  }
  async function render() {
    if (!saved) return;
    const id = ++renders;
    const result = await api.visualizer.placements(motion.matches);
    if (!result.ok || id !== renders) return;
    if (!controls) buildControls();
    if (controls.design.value !== saved.design) controls.design.value = saved.design;
    if (controls.palette.value !== saved.palette) controls.palette.value = saved.palette;
    if (Number(controls.intensity.value) !== saved.intensity && (document.activeElement !== controls.intensity || !pending)) {
      controls.intensity.value = String(saved.intensity);
    }
    for (const key of ['bar', 'home', 'mini']) {
      const next = !!result.placements[key];
      if (controls[key].checked !== next) controls[key].checked = next;
    }
    showVersions(result.private ? 0 : Object.keys(saved.lyricRecordings || {}).length);
    ensureAi(!result.private && document.documentElement.dataset.epochAi !== 'off');
    ai?.updateLookup();
  }
  api.on('settings:changed', ({ key, value }) => {
    if (key === 'visualizer') { saved = value; void render(); }
    if (key === 'ai') void ai?.refreshModels();
  });
  api.on('keys:update', () => { void ai?.refreshKey(); void ai?.refreshModels(); });
  new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-epoch-ai'] });
  motion.addEventListener('change', render);
  api.settings.get().then(result => {
    if (result.ok && !saved) { saved = result.settings.visualizer; void render(); }
  });
})();
