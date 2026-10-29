// Owner UI for site settings, panel pins and resource controls. No web content enters this renderer.
'use strict';
const surface = new URLSearchParams(location.search).get('surface');
if (['sidebar', 'panelbar', 'panelresize'].includes(surface)) document.documentElement.dataset.surface = surface;
const quick = $('#quickSettings');
let sidebarState, resourceState, siteTarget, quickTimer, siteRequest = 0;
const siteLabels = { camera: 'Camera', microphone: 'Microphone', geolocation: 'Location', notifications: 'Notifications', 'clipboard-read': 'Clipboard', midi: 'MIDI', 'display-capture': 'Screen sharing' };
const pageTarget = () => { const t = active(); return t ? { tabId: t.id, url: t.url } : null; };
const sameTarget = target => target && activeId === target.tabId && active()?.url === target.url;
const siteMessage = r => { $('#siteMessage').textContent = r.ok ? '' : refusal(r); };
async function siteEdit(patch) {
  if (!sameTarget(siteTarget)) return closeShield();
  const target = siteTarget;
  const r = await call(dot.site.set(target, patch));
  if (!sameTarget(target) || shieldMenu.hidden) return;
  siteMessage(r);
  if (r.ok) await loadSite();
}
async function loadSite() {
  const target = pageTarget(), request = ++siteRequest;
  siteTarget = target;
  $('#siteClearConfirm').hidden = true;
  $('#sitePermissions').replaceChildren();
  $('#siteData').textContent = 'Site data…';
  $('#siteSafe').textContent = '';
  $('#siteAgent').disabled = true;
  $('#siteClear').disabled = true;
  if (!target) return;
  const r = await call(dot.site.get(target));
  if (request !== siteRequest || shieldMenu.hidden || !sameTarget(target)) return;
  siteMessage(r);
  if (!r.ok) return;
  for (const [name, value] of Object.entries(r.permissions)) {
    const label = el('label', 'site-row', siteLabels[name]), select = el('select');
    select.setAttribute('aria-label', siteLabels[name]); select.dataset.permission = name;
    for (const [v, text] of [['ask', 'Ask'], ['allow', 'Allow'], ['deny', 'Deny'], ...(value === 'once' ? [['once', 'Allow once']] : [])]) {
      if (name === 'display-capture' && v === 'allow') continue;
      const option = el('option', '', text); option.value = v; option.disabled = v === 'once'; select.append(option);
    }
    select.value = value; select.disabled = !r.permissionsEditable;
    select.onchange = () => siteEdit({ op: 'permission', permission: name, value: select.value });
    label.append(select); $('#sitePermissions').append(label);
  }
  $('#siteData').textContent = `${r.data.cookies} cookies · ${r.data.bytes == null ? 'Size unavailable' : '~' + (r.data.bytes / 1024).toFixed(1) + ' KB'}`;
  $('#siteZoomReset').textContent = r.zoom + '%';
  $('#siteAgent').value = r.agent.value; $('#siteAgent').disabled = r.agent.inheritedValue === 'never';
  $('#siteAgent option[value="default"]').disabled = r.agent.inheritedValue !== 'default';
  $('#siteAgent').title = r.agent.inherited.length ? 'Rule from ' + r.agent.inherited.join(', ') : '';
  $('#siteClear').disabled = false;
  $('#siteSafe').textContent = 'Safe Browsing · ' + (r.safeBrowsing.enabled ? r.safeBrowsing.warning ? 'Warning' : 'On' : 'Off');
}
$('#siteZoomOut').onclick = () => siteEdit({ op: 'zoom', value: 'out' });
$('#siteZoomIn').onclick = () => siteEdit({ op: 'zoom', value: 'in' });
$('#siteZoomReset').onclick = () => siteEdit({ op: 'zoom', value: 'reset' });
$('#siteAgent').onchange = e => siteEdit({ op: 'agent', value: e.target.value });
$('#siteAgentSettings').onclick = () => { closeShield(); openSettings('ai'); };
$('#siteClear').onclick = () => { $('#siteClearConfirm').hidden = false; $('#siteClearYes').focus(); };
$('#siteClearNo').onclick = () => { $('#siteClearConfirm').hidden = true; $('#siteClear').focus(); };
$('#siteClearYes').onclick = async () => { $('#siteClearYes').disabled = true; await siteEdit({ op: 'clear', confirmed: true }); $('#siteClearYes').disabled = false; };

function renderSidebar(s) {
  sidebarState = s;
  $('#sidebarToggle').setAttribute('aria-pressed', String(s.enabled));
  dotPanelPresets.render($('#panelPresets'), s.panels, addPanel);
  $('#panelPins').replaceChildren(...s.panels.map(p => {
    const b = el('button', 'icon'); b.type = 'button'; b.title = p.name; b.setAttribute('aria-label', p.name); b.setAttribute('aria-pressed', String(p.id === s.active));
    b.innerHTML = dotPanelPresets.symbol(dotPanelPresets.presetFor(p.url));
    b.onclick = () => call(dot.sidebar.open(p.id)); b.oncontextmenu = e => { e.preventDefault(); call(dot.sidebar.menu(p.id)); }; return b;
  }));
  $('#panelName').textContent = s.panels.find(p => p.id === s.active)?.name || '';
}
async function configure(key, value) {
  const r = await call(dot.sidebar.configure(key, value));
  $('#quickMessage').textContent = r.ok ? '' : refusal(r);
  if (r.ok && !quick.hidden) await refreshQuick();
  return r;
}
$('#sidebarToggle').onclick = () => call(dot.sidebar.toggle());
$('#panelAdd').onclick = () => call(dot.sidebar.quick());
$('#quickOpen').onclick = () => call(dot.sidebar.quick());
$('#panelClose').onclick = () => call(dot.sidebar.close());
let addingPanel = false;
async function addPanel(panel, preset = false) {
  if (addingPanel) return;
  addingPanel = true;
  try {
    const state = await call(dot.sidebar.state());
    if (!state.ok) return;
    if (preset && dotPanelPresets.added(state.panels, panel.url)) return;
    const p = { id: crypto.randomUUID().replaceAll('-', ''), ...panel };
    const r = await configure('sidebar', { enabled: true, panels: [...state.panels, p], width: state.width });
    if (r.ok) { $('#panelForm').reset(); $('#panelCustom').open = false; closeQuick(); await call(dot.sidebar.open(p.id)); }
  } finally { addingPanel = false; }
}
$('#panelForm').onsubmit = e => {
  e.preventDefault();
  addPanel({ name: $('#panelLabel').value.trim(), url: $('#panelUrl').value.trim() });
};
function closeQuick() {
  if (quick.hidden) return;
  quick.hidden = true; clearInterval(quickTimer); syncOverlay();
}
async function refreshQuick() {
  const r = await call(dot.limiter.status());
  if (!r.ok || quick.hidden) return;
  resourceState = r;
  const t = active();
  $('#quickBlock').checked = t?.blocking === true; $('#quickBlock').disabled = typeof t?.blocking !== 'boolean';
  window.dotReading?.refreshQuick();
  $('#quickSchedules').checked = r.schedules.paused;
  $('#quickTeach').checked = r.teaching.recording; $('#quickAgent').checked = r.backgroundAgent.enabled;
  if (!$('#quickSleep').querySelector(`option[value="${r.limiter.sleepMinutes}"]`)) { const o = el('option', '', r.limiter.sleepMinutes + ' minutes'); o.value = r.limiter.sleepMinutes; $('#quickSleep').append(o); }
  $('#quickRam').value = r.limiter.ramGB; $('#quickSleep').value = r.limiter.sleepMinutes; $('#quickCpu').checked = r.limiter.cpu;
  $('#quickMetrics').textContent = `${r.ramMB.toFixed(0)} MB RAM · ${r.cpu.toFixed(1)}% CPU`;
  $('#quickTabs').replaceChildren(...r.top.map(t => el('li', '', `${t.title} · ${t.ramMB.toFixed(0)} MB${t.shared ? ' shared' : ''}${t.sleeping ? ' · sleeping' : ''}`)));
}
async function openQuick() {
  if (surface || isRail || isSplit) return;
  if (!quick.hidden) return closeQuick();
  closeShield(); closeMenu(); closeSuggest(); closeList(); closePanel(); closeStartPanel(); closeProfileMenu(); closeTabSearch();
  $('#panelCustom').open = false; quick.hidden = false; syncOverlay(); $('#quickClose').focus();
  await refreshQuick(); quickTimer = setInterval(refreshQuick, 2000);
}
$('#quickClose').onclick = closeQuick;
$('#quickManage').onclick = () => { closeQuick(); openSettings('sidebar'); };
$('#quickBlock').onchange = async () => { await toggleBlock(); refreshQuick(); };
$('#quickSchedules').onchange = e => resourceState && configure('schedules', { ...resourceState.schedules, paused: e.target.checked });
$('#quickTeach').onchange = e => configure('teaching', { recording: e.target.checked });
$('#quickAgent').onchange = e => configure('backgroundAgent', { enabled: e.target.checked });
for (const [id, key] of [['quickRam', 'ramGB'], ['quickSleep', 'sleepMinutes'], ['quickCpu', 'cpu']]) $( '#' + id).onchange = e => {
  if (resourceState) configure('limiter', { ...resourceState.limiter, [key]: key === 'cpu' ? e.target.checked : Number(e.target.value) });
};
dot.on('sidebar:update', renderSidebar);
dot.on('sidebar:quick', openQuick);
dot.on('tabs:update', () => { if (!quick.hidden) refreshQuick(); if (!sameTarget(siteTarget)) { ++siteRequest; $('#siteClearConfirm').hidden = true; if (!shieldMenu.hidden) loadSite(); } });
call(dot.sidebar.state()).then(r => { if (r.ok) renderSidebar(r); });
window.dotPhaseA = { loadSite, closeQuick, openQuick };

function panelLooks(look) { dotPanelPresets.setSymbols(look.panelSymbols); if (sidebarState) renderSidebar(sidebarState); }
dot.on('looks:update', panelLooks);
call(dot.looks.get()).then(r => { if (r.ok) panelLooks(r); });

// Like the split divider, this trusted view covers the content while the pointer is captured.
if (surface === 'panelresize') {
  const root = document.documentElement, handle = $('#panelResize');
  let dragging = false, width = 400, x = null, frame = 0;
  const place = () => { handle.style.left = dragging && innerWidth > 6 ? width + 'px' : '50%'; handle.setAttribute('aria-valuenow', String(width)); };
  const end = () => {
    if (!dragging) return;
    dragging = false; cancelAnimationFrame(frame); frame = 0; root.classList.remove('dragging');
    call(dot.sidebar.resize(x ?? width, false)); x = null; place();
  };
  addEventListener('pointerdown', e => {
    if (e.button !== 0 || dragging) return;
    dragging = true; x = null; root.classList.add('dragging'); root.setPointerCapture(e.pointerId);
    call(dot.sidebar.resize(undefined, true)); place();
  });
  addEventListener('pointermove', e => {
    if (!dragging) return;
    if (!(e.buttons & 1)) return end();
    if (innerWidth <= 6) return;
    x = e.clientX;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (dragging && x != null) call(dot.sidebar.resize(x)); });
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) addEventListener(event, end);
  addEventListener('dblclick', () => call(dot.sidebar.resize(0, false)));
  handle.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home') { e.preventDefault(); call(dot.sidebar.resize(e.key === 'Home' ? 0 : width + (e.key === 'ArrowLeft' ? -20 : 20), false)); }
  });
  dot.on('sidebar:resize', s => { width = s.width; handle.setAttribute('aria-valuemax', String(s.max)); place(); });
  addEventListener('resize', place); place();
}
