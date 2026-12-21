// Original pixels stay in memory; Epoch style uses the current look palette and no model call.
'use strict';
(() => {
  const api = window.epochImage, $ = id => document.getElementById(id), T = window.EpochImageTools;
  let config, busy = false, items = [], shown = 0, generation = 0, request = 0;
  const say = text => { $('status').textContent = text || ''; };
  const element = (tag, text) => { const n = document.createElement(tag); if (text) n.textContent = text; return n; };
  function palette() { const style = getComputedStyle(document.documentElement), sample = document.createElement('canvas'); sample.width = sample.height = 1; const ctx = sample.getContext('2d'); return ['accent', 'fg', 'muted'].map((key, i) => { ctx.fillStyle = config.palette[i]; ctx.fillStyle = style.getPropertyValue('--' + key).trim() || config.palette[i]; ctx.fillRect(0, 0, 1, 1); return '#' + [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(n => n.toString(16).padStart(2, '0')).join(''); }); }
  function estimate() { if (config) $('generate').textContent = `Make 2 · est. $${(2 * config.prices.imagePerSize[$('size').value]).toFixed(2)}`; }
  const bytes = canvas => { const raw = atob(canvas.toDataURL('image/png').split(',')[1]); return Uint8Array.from(raw, c => c.charCodeAt(0)); };
  function lock(value) { busy = value; $('generate').disabled = value || !config?.imageGen; $('stop').hidden = !value; $('artProgress').hidden = !value; }
  async function result(row, turn) {
    const card = element('article'); card.className = 'art-result'; card.dataset.id = row.id; card.dataset.state = 'loading'; card.setAttribute('aria-busy','true');
    const loader = element('span'); loader.className = 'dot-loader'; loader.setAttribute('aria-label','Loading image'); for (let i=0;i<3;i++) loader.append(element('i')); card.append(loader); $('results').append(card);
    try {
      const loaded = await api.read(row.id); if (turn !== generation) return; if (!loaded.ok) throw Error();
      const image = new Image(); await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = loaded.image; }); if (turn !== generation) return;
      T.dimensions(image.naturalWidth, image.naturalHeight);
      const canvas = element('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      canvas.setAttribute('aria-label', row.title); const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
      const original = ctx.getImageData(0, 0, canvas.width, canvas.height), controls = element('div'); controls.className = 'controls';
      const mode = element('select'), density = element('select'), target = element('select');
      mode.setAttribute('aria-label', 'Image style'); density.setAttribute('aria-label', 'Dot density'); target.setAttribute('aria-label', 'Use image as');
      for (const name of ['Original', 'Epoch style']) { const o = element('option', name); mode.append(o); }
      for (const name of ['S', 'M', 'L']) { const o = element('option', name); density.append(o); } density.value = 'M'; density.hidden = true;
      const accent = element('option', 'Look accent image'); accent.value = 'accent'; target.append(accent);
      for (const d of config.dashboards) { const o = element('option', d.name + ' background'); o.value = d.id; target.append(o); }
      if (config.dashboards.length) target.value = config.dashboards[0].id;
      const save = element('button', 'Save Epoch style'), use = element('button', 'Use as'); save.type = use.type = 'button'; save.hidden = true;
      let derivative;
      const paint = () => { const dot = mode.value === 'Epoch style'; density.hidden = save.hidden = !dot; derivative = null;
        if (!dot) ctx.putImageData(original, 0, 0);
        else ctx.putImageData(new ImageData(T.dotStyle(original.data, canvas.width, canvas.height, density.value, palette()), canvas.width, canvas.height), 0, 0);
      };
      mode.onchange = density.onchange = paint;
      async function savedId() { if (mode.value === 'Original') return row.id; if (derivative) return derivative; const r = await api.saveLibrary(bytes(canvas), row.title + ' · Epoch style'); if (!r.ok) { say(r.message); return null; } derivative = r.item.id; say('Saved to art library'); return derivative; }
      save.onclick = () => savedId().catch(() => say('Art could not save'));
      use.onclick = async () => { use.disabled = true; try { const id = await savedId(); if (!id) return; const r = await api.use(id, target.value === 'accent' ? 'accent' : 'dashboard', target.value); say(r.ok ? 'Applied' : r.message); } finally { use.disabled = false; } };
      controls.append(mode, density, save); const actions = element('div'); actions.className = 'controls'; actions.append(target, use);
      card.replaceChildren(canvas, element('h2', row.title), controls, actions); card.dataset.state = 'ready';
    } catch { if (turn === generation) { card.dataset.state = 'error'; card.replaceChildren(element('h2',row.title),element('p','Image could not load')); } }
    finally { card.setAttribute('aria-busy','false'); }
  }
  async function render() {
    const turn = ++generation; $('results').replaceChildren(); shown = 0; $('empty').hidden = !!items.length;
    await more(turn);
  }
  async function more(turn = generation) { const batch = items.slice(shown, shown + 12); shown += batch.length; for (const row of batch) { if (turn !== generation) break; await result(row, turn); } $('more').hidden = shown >= items.length; }
  async function refresh() { const r = await api.library(); if (r.ok) { items = [...r.items].reverse(); await render(); } else say(r.message); }
  $('make').onsubmit = async e => {
    e.preventDefault(); if (busy || !config?.imageGen) return; lock(true); const turn = ++request; say('Making two variations…');
    try { const r = await api.generate($('prompt').value, $('size').value, config.transparent && $('transparent').checked ? 'transparent' : 'opaque'); if (turn !== request) return; await refresh(); $('results').firstElementChild?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}); say(r.ok ? 'Two variations saved to your art library' : r.message); }
    catch { if (turn === request) say('Art could not be made'); } finally { if (turn === request) lock(false); }
  };
  function stop() { request++; api.stop(); lock(false); }
  $('stop').onclick = () => { stop(); say('Stopped'); }; $('size').onchange = estimate; $('more').onclick = () => more();
  document.addEventListener('keydown', e => { if (e.key === 'Escape') stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); }); window.addEventListener('pagehide', stop);
  async function configure() {
    const r = await api.config();
    if (!r.ok) throw Error();
    config = r;
    $('transparentOption').hidden = !r.transparent;
    if (!r.transparent) $('transparent').checked = false;
    $('make').hidden = r.private || !r.imageGen;
    estimate(); lock(busy);
    return r;
  }
  window.addEventListener('focus', () => { if (config) configure().catch(() => say('Art settings unavailable')); });
  configure().then(async r => { window.epochPanelPresets.addMasks(r.glyphs); $('glyph').innerHTML = window.epochPanelPresets.symbol('art'); if (r.private) return; await refresh(); }).catch(() => say('Art could not open'));
})();
