// Settings-only controls. Package/model text always becomes text nodes, never HTML.
(() => {
  'use strict';
 const sentence=window.EpochCopy?.sentence||(text=>text);
  const api = window.epochInternal; if (!api?.plugins) return;
  const $ = id => document.getElementById(id), node = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  let state, homeTheme, updating = false, queued = false;
  const status = (r, id = 'pluginStatus') => { $(id).textContent = r?.ok ? 'Saved' : sentence(r?.message || r?.error || 'Could not save'); };
  async function run(promise, id) { try { const r = await promise; status(r, id); if (r.ok) await load(); return r; } catch { status({ message: 'Could not save' }, id); } }
  function pick(id, items, value, blank = false) { const e = $(id); e.replaceChildren(); if (blank) { const o = node('option', 'None'); o.value = ''; e.append(o); } for (const p of items) { const o = node('option', p.name); o.value = p.id; e.append(o); } e.value = value; }
  function check(label, value, fn) { const row = node('label', undefined, 'switch-row'), name = node('span', label), input = node('input'); input.type = 'checkbox'; input.className = 'switch'; input.setAttribute('role', 'switch'); input.checked = value; input.addEventListener('change', () => fn(input.checked)); row.append(name, input); return row; }
  function button(label, fn) { const b = node('button', label, 'btn quiet'); b.type = 'button'; b.addEventListener('click', fn); return b; }
  const configure = patch => run(api.plugins.configure(patch), 'lookStatus');
  let colourTimer, colourLast = 0;
  const colourPending = {};
  function flushColours() {
    clearTimeout(colourTimer); colourTimer = null;
    if (!Object.keys(colourPending).length) return;
    const colors = { ...state.options.colors };
    for (const [id, patch] of Object.entries(colourPending)) { colors[id] = { ...colors[id], ...patch }; delete colourPending[id]; }
    state.options.colors = colors; colourLast = Date.now();
    return configure({ colors });
  }
  function queueColour(key, value) {
    const id = state.options.theme;
    if ((colourPending[id]?.[key] || state.options.colors?.[id]?.[key]) === value) return;
    colourPending[id] = { ...colourPending[id], [key]: value };
    if (!colourTimer) colourTimer = setTimeout(flushColours, Math.max(0, 100 - (Date.now() - colourLast)));
  }
  function settingsControl(p, key, def) {
    const label = node('label', sentence(def.label), 'k'); let field;
    if (p.id === 'road' && ['time', 'weather', 'car', 'pull', 'speed', 'depth', 'dot', 'force', 'accent'].includes(key)) {
      // The Road plugin reuses the protected page's own validated controls through start-page.js.
      label.title = 'Also available under Start page';
    }
    if (def.type !== 'boolean' && Array.isArray(def.enum)) { field = node('select'); for (const val of def.enum) { const opt = node('option', sentence(String(val))); opt.value = String(val); field.append(opt); } field.value = String(p.settings[key]); }
    else { field = node('input'); field.type = def.type === 'boolean' ? 'checkbox' : def.type === 'number' ? 'number' : 'text'; if (def.type === 'boolean') { field.checked = p.settings[key]; field.className = 'switch'; field.setAttribute('role', 'switch'); } else field.value = p.settings[key]; if (def.type === 'number') for (const a of ['min', 'max', 'step']) field[a] = def[a]; }
    field.id = 'plugin-' + p.id + '-' + key; label.htmlFor = field.id; if (def.type !== 'boolean') field.classList.add('field');
    field.addEventListener('change', () => run(api.plugins.set(p.id, { settings: { [key]: def.type === 'boolean' ? field.checked : def.type === 'number' ? Number(field.value) : field.value } })));
    return [label, field];
  }
  function renderLibrary() {
    const open = new Set([...$('pluginLibrary').querySelectorAll('details[open]')].map(e => e.dataset.id));
    $('pluginLibrary').replaceChildren(...state.plugins.filter(p => p.id !== 'road' || homeTheme?.theme === 'city').map(p => {
      const card = node('details', undefined, 'plugin-card'); card.dataset.id = p.id; card.open = open.has(p.id);
      const heading = node('summary'), title = node('span', undefined, 'plugin-title');
      title.append(node('strong', p.name || p.id), node('span', p.provides?.map(sentence).join(' · ') || 'Unavailable', 'sub'));
      heading.append(title, node('span', p.error ? 'Needs attention' : p.enabled ? 'On' : 'Off', 'plugin-state mono'), node('span', p.version, 'plugin-release sub mono')); card.append(heading);
      if (p.error) card.append(node('p', p.error, 'status'));
      if (!p.provides) { card.append(button('Reload',()=>run(api.plugins.reload(p.id)))); let confirmed=false; const remove=button('Remove…',()=>{if(!confirmed){confirmed=true;remove.textContent='Move to Trash';}else run(api.plugins.remove(p.id));});card.append(remove);return card; }
      if(p.readOnly){card.append(node('span','Built in · read-only','sub'));return card;}
      card.append(node('p', `${p.description} · ${p.author}${p.dev ? ' · unpacked' : ''}`, 'sub'));
      card.append(check('Enabled in this profile', p.enabled, enabled => run(api.plugins.set(p.id, { enabled }))));
      card.append(check('Show in bar', p.showInBar, showInBar => run(p.id === 'road' ? api.sources.set('start-page', showInBar) : api.plugins.set(p.id, { showInBar }))));
      for (const k of ['interactive', 'sound']) if (p.capabilities.includes(k)) card.append(check(k === 'sound' ? 'Allow sound' : 'Interactive features', p[k], value => run(api.plugins.set(p.id, { [k]: value }))));
      const grid = node('div', undefined, 'grid'); for (const [k, def] of Object.entries(p.settingsSchema || {})) grid.append(...settingsControl(p, k, def)); card.append(grid);
      const actions = node('div', undefined, 'actions'); actions.append(button('Reload', () => run(api.plugins.reload(p.id))), button('Undo', () => run(api.plugins.undo(p.id))));
      if (p.pending) actions.append(p.entries?.skill&&p.provides.length===1?button('Review skill',async()=>{const r=await api.plugins.reviewSkill(p.id);if(r.ok){const pre=node('pre',r.instructions+'\n'+JSON.stringify({actions:r.actions,apis:r.apis},null,2));card.append(pre);}else status(r);}):button('Preview code', () => run(api.plugins.preview(p.id))), button('Apply', () => run(api.plugins.resolve(p.id, true))), button('Discard', () => run(api.plugins.resolve(p.id, false))));
      let confirming = false;
      actions.append(button('Remove…', () => {})); const remove = actions.lastChild;
      remove.addEventListener('click', () => { if (!confirming) { confirming = true; remove.textContent = 'Move shared plugin to Trash'; return; } run(api.plugins.remove(p.id)); });
      card.append(actions);
      const versions = node('details'); versions.append(node('summary', `Versions · last ${p.versions.length}`));
      for (const v of [...p.versions].reverse()) { const row = node('div', undefined, 'plugin-version'); row.append(node('span', `${v.label} · ${new Date(v.at).toLocaleString()}`, 'sub'), button('Restore', () => run(api.plugins.restore(p.id, v.id)))); versions.append(row); } card.append(versions);
      const editor = node('details'); editor.append(node('summary', 'Edit a look or code patch'));
      const help = node('p', 'JSON patch', 'sub');
      const input = node('textarea'); input.className = 'field mono'; input.setAttribute('aria-label', 'Patch for ' + p.name); input.spellcheck = false;
      editor.append(help, button('Load current files', async () => { const r=await api.plugins.read(p.id); if(r.ok) { const code=Object.fromEntries(Object.entries(r.files).filter(([f])=>/\.(js|html)$/.test(f))); input.value=JSON.stringify(p.provides.includes('theme') ? {tokens:JSON.parse(r.files[p.entries.theme])} : p.provides.includes('skin') ? {css:Object.fromEntries(Object.entries(p.entries.skin).map(([k,f])=>[k,r.files[f]]))} : {files:code},null,2); } else status(r); }), input, button('Preview patch', () => { try { run(api.plugins.patch(p.id, JSON.parse(input.value))); } catch { status({ message: 'Enter a valid JSON patch' }); } })); card.append(editor);
      return card;
    }));
  }
  function render() {
    if (homeTheme) {
      window.EpochLooksPreview?.update({ theme: homeTheme.theme, design: homeTheme.pinned || homeTheme.current });
      pick('homeTheme', homeTheme.bundles, homeTheme.theme);
      pick('homeDesign', [{ id: '', name: 'Shuffle' }, ...homeTheme.designs], homeTheme.pinned || (!homeTheme.shuffle ? homeTheme.current : '') || '');
      $('dottedControls').hidden = homeTheme.theme === 'city';
      $('s-startpage').dataset.unavailable = String(homeTheme.theme !== 'city');
      $('cityTransitions').hidden = homeTheme.theme !== 'city';
      for (const el of document.querySelectorAll('[data-city-control]')) el.hidden = homeTheme.theme !== 'city';
    }
    const o = state.options, themes = state.plugins.filter(p => p.provides?.includes('theme')), transitions = state.plugins.filter(p => p.provides?.includes('transition'));
    for (const [id, value] of [['lookTheme', o.theme], ['lookDay', o.auto.day], ['lookNight', o.auto.night]]) pick(id, themes, value);
    $('lookThemes').replaceChildren(...themes.map(theme => {
      const thumb = node('button', undefined, 'thumb');
      thumb.type = 'button'; thumb.setAttribute('role','radio');
      thumb.setAttribute('aria-checked', String(o.theme === theme.id));
      thumb.dataset.material = theme.swatch?.material || 'classic';
      for (const key of ['bg','fg','accent']) if (theme.swatch?.[key]) thumb.style.setProperty('--tb-' + key, theme.swatch[key]);
      thumb.append(node('span', undefined, 't'), node('span',theme.name,'name'));
      thumb.onclick = () => { $('lookTheme').value = theme.id; $('lookTheme').dispatchEvent(new Event('change', { bubbles:true })); };
      return thumb;
    }));
    const palette = themes.find(p => p.id === o.theme)?.colours;
    for (const id of ['lookModeLabel', 'lookMode', 'lookMainLabel', 'lookMain', 'lookSecondLabel', 'lookSecond']) $(id).hidden = !palette;
    $('lookMode').value = o.mode;
    if (palette) for (const [id, key] of [['lookMain', 'main'], ['lookSecond', 'second']]) {
      if (document.activeElement !== $(id)) $(id).value = colourPending[o.theme]?.[key] || palette[key];
    }
    window.EpochSettingsControls?.syncWells();
    $('lookReset').hidden = $('lookResetLabel').hidden = !palette || !Object.keys(o.colors?.[o.theme] || {}).length;
    pick('lookBackground', state.plugins.filter(p => p.provides?.includes('background')), o.background, true); pick('transitionDefault', transitions, o.transitions.default, true);
    $('lookPosition').value = o.layout.position; $('lookAutoHide').checked = o.layout.autoHide; $('lookVertical').checked = o.layout.verticalTabs; $('lookCompact').checked = o.layout.compact;
    $('pluginLive').checked = o.liveEditing; $('lookAuto').value = o.auto.mode;
    $('lookDayNight').hidden = !['time', 'system'].includes(o.auto.mode); $('lookScheduleControls').hidden = o.auto.mode !== 'schedule';
    if (document.activeElement !== $('lookSchedule')) $('lookSchedule').value = o.auto.schedule.map(r => r.at + ' ' + r.theme).join('\n');
    if (document.activeElement !== $('transitionPairs')) $('transitionPairs').value = Object.entries(o.transitions.pairs).map(([k, v]) => k.replace('>', ' > ') + ' = ' + v).join('\n');
    $('lookSkins').replaceChildren(...['bar', 'tabs', 'search', 'chat', 'ghosts', 'settings', 'cards'].flatMap(surface => state.plugins.filter(p => p.entries?.skin?.[surface]).map(p => check((surface === 'ghosts' ? 'Ghost tabs' : sentence(surface)) + ' · ' + p.name, (o.skins[surface] || []).includes(p.id), on => { const skins = structuredClone(o.skins), ids = skins[surface] || []; skins[surface] = on ? [...new Set([...ids, p.id])] : ids.filter(id => id !== p.id); if (on) api.plugins.set(p.id, { enabled: true }).then(() => configure({ skins })); else configure({ skins }); }))));
    $('transitionRandom').replaceChildren(...transitions.map(p => check('Random set · ' + p.name, o.transitions.random.includes(p.id), on => configure({ transitions: { ...o.transitions, random: on ? [...new Set([...o.transitions.random, p.id])] : o.transitions.random.filter(x => x !== p.id) } }))));
    renderLibrary();
    $('lookVersions').replaceChildren(...[...o.lookVersions].reverse().map(v=>{const row=node('div',undefined,'plugin-version');row.append(node('span',new Date(v.at).toLocaleString(),'sub'),button('Restore look',()=>run(api.plugins.restoreLook(v.id),'lookStatus')));return row;}));
    $('settingsSearch').dispatchEvent(new Event('input'));
  }
  // Road's saved showInBar flag is already in the plugin list; never wait for scene execution to render Settings.
  async function load() { if (updating) { queued = true; return; } updating = true; try { const [r, h] = await Promise.all([api.plugins.list(), api.themes.get()]); if (r.ok) { state = r; if (h.ok) homeTheme = h; render(); } else status(r); } finally { updating = false; if (queued) { queued = false; load(); } } }
  const themeChange = async patch => { const r = await api.themes.set(patch); if (r.ok) homeTheme = r; await load(); };
  $('homeTheme').onchange = e => themeChange({ theme: e.target.value });
  $('homeDesign').onchange = e => themeChange(e.target.value ? { pinned: e.target.value } : { pinned: null, shuffle: true });
  api.on('themes:update', load);
  $('lookMode').onchange = e => configure({ mode: e.target.value });
  for (const [id, key] of [['lookMain', 'main'], ['lookSecond', 'second']]) {
    $(id).oninput = e => queueColour(key, e.target.value);
    $(id).onchange = e => queueColour(key, e.target.value);
  }
  $('lookReset').onclick = () => {
    const id = state.options.theme; delete colourPending[id];
    const colors = { ...state.options.colors }; delete colors[id];
    state.options.colors = colors; return configure({ colors });
  };
  $('lookTheme').onchange = e => configure({ theme: e.target.value }); $('lookBackground').onchange = e => configure({ background: e.target.value });
  for (const [id, key] of [['lookPosition', 'position'], ['lookAutoHide', 'autoHide'], ['lookVertical', 'verticalTabs'], ['lookCompact', 'compact']]) $(id).onchange = e => configure({ layout: { ...state.options.layout, [key]: key === 'position' ? e.target.value : e.target.checked } });
  for (const [id, key] of [['lookAuto', 'mode'], ['lookDay', 'day'], ['lookNight', 'night']]) $(id).onchange = e => configure({ auto: { ...state.options.auto, [key]: e.target.value } });
  $('saveSchedule').onclick = () => { try { const schedule = $('lookSchedule').value.split('\n').filter(x => x.trim()).map(line => { const m = /^(\d\d:\d\d)\s+([a-z0-9-]+)$/.exec(line.trim()); if (!m) throw new Error(); return { at: m[1], theme: m[2] }; }); configure({ auto: { ...state.options.auto, schedule } }); } catch { status({ message: 'Use one time and theme per line' }, 'lookStatus'); } };
  $('transitionDefault').onchange = e => configure({ transitions: { ...state.options.transitions, default: e.target.value } });
  $('savePairs').onclick = () => { try { const pairs = {}; for (const line of $('transitionPairs').value.split('\n').filter(x => x.trim())) { const m = /^([^>=]+)>\s*([^>=]+)=\s*([a-z0-9-]*)$/.exec(line); if (!m) throw new Error(); pairs[m[1].trim() + '>' + m[2].trim()] = m[3]; } configure({ transitions: { ...state.options.transitions, pairs } }); } catch { status({ message: 'Use from > to = plugin on each line' }, 'lookStatus'); } };
  $('pluginLive').onchange = e => run(api.plugins.configure({ liveEditing: e.target.checked }));
  $('pluginLoad').onclick = () => run(api.plugins.load(), 'pluginLoadStatus');
  $('lookEdit').onsubmit = async e => { e.preventDefault(); const button = $('lookEdit').querySelector('button'); button.disabled = true; try { await run(api.looks.change($('lookRequest').value), 'lookStatus'); } finally { button.disabled = false; } };
  api.on('looks:update', load); api.on('plugins:update', load); api.on('sources:update', load); document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); }); load();
})();
