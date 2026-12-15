// Owner UI for site settings, panel pins and resource controls. No web content enters this renderer.
'use strict';
const surface = new URLSearchParams(location.search).get('surface');
if (['sidebar', 'panelbar', 'panelresize', 'panelframe', 'performance'].includes(surface)) document.documentElement.dataset.surface = surface;
const quick = $('#quickSettings');
let sidebarState, resourceState, siteTarget, performanceTimer, performanceRequest = 0, siteRequest = 0;
const siteLabels = { camera: 'Camera', microphone: 'Microphone', geolocation: 'Location', notifications: 'Notifications', 'clipboard-read': 'Clipboard', midi: 'MIDI', 'display-capture': 'Screen sharing' };
const pageTarget = () => { const t = active(); return t ? { tabId: t.id, url: t.url } : null; };
const sameTarget = target => target && activeId === target.tabId && active()?.url === target.url;
const siteMessage = r => { $('#siteMessage').textContent = r.ok ? '' : refusal(r); };
const siteViews = [$('#sitePageTab'), $('#siteAccessTab')];
function showSiteView(tab) {
  for (const item of siteViews) {
    const on = item === tab, panel = document.getElementById(item.getAttribute('aria-controls'));
    item.tabIndex = on ? 0 : -1;
    item.setAttribute('aria-selected', String(on));
    panel.hidden = !on;
    if (on) panel.scrollTop = 0;
  }
}
for (const tab of siteViews) {
  tab.onclick = () => { showSiteView(tab); tab.focus(); };
  tab.onkeydown = e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    siteViews[e.key === 'Home' ? 0 : e.key === 'End' ? 1 : 1 - siteViews.indexOf(tab)].click();
  };
}
async function siteEdit(patch, source) {
  if (!sameTarget(siteTarget) || shieldMenu.hidden) return;
  const target = siteTarget, request = siteRequest;
  if (source) source.disabled = true;
  const r = await call(epoch.site.set(target, patch));
  if (request !== siteRequest || !sameTarget(target) || shieldMenu.hidden) return;
  // Read back the saved choice even on failure. Never leave a refused grant
  // selected, or a failed removal looking like a successful one.
  await loadSite({ result:r, from:patch });
}
async function siteReload(button, patch) {
  const target = siteTarget, request = siteRequest;
  if (!sameTarget(target) || button.disabled || shieldMenu.hidden) return;
  button.disabled = true;
  const result = await call(epoch.site.set(target, patch));
  button.disabled = false;
  if (request !== siteRequest || !sameTarget(target) || shieldMenu.hidden) return;
  if (result.ok) return closeShield();
  siteMessage(result);
  $('#siteMessage').scrollIntoView({block:'nearest'});
}
$('#siteRetry').onclick = () => siteReload($('#siteRetry'), {op:active()?.blockingPaused ? 'restore' : 'retry'});
$('#siteReviewCancel').onclick = () => {
  $('#siteReview').hidden = true;
  $('#siteBroken').setAttribute('aria-expanded', 'false');
  $('#siteBroken').focus();
};
async function loadSite({ open = false, result, from } = {}) {
  if (open) showSiteView(siteViews[0]);
  const target = pageTarget(), request = ++siteRequest;
  siteTarget = target;
  $('#siteMessage').textContent = '';
  $('#siteClearConfirm').hidden = true;
  $('#siteClear').setAttribute('aria-expanded', 'false');
  $('#sitePending').hidden = $('#siteApps').hidden = $('#siteAgentParent').hidden = true;
  $('#siteAppLinks').replaceChildren();
  $('#siteAgent').value = 'default';
  $('#siteAgent').title = '';
  $('#siteReview').hidden = $('#siteBroken').hidden = $('#siteUndoReset').hidden = true;
  $('#siteBroken').setAttribute('aria-expanded', 'false');
  $('#sitePermissions').replaceChildren();
  $('#siteData').textContent = 'Site data…';
  $('#siteSafe').textContent = '';
  $('#siteAgent').disabled = true;
  $('#siteClear').disabled = true;
  $('#shieldAnnoyances').hidden = $('#shieldPrint').hidden = $('#shieldBanners').hidden = true;
  for (const b of document.querySelectorAll('#shieldMenu .site-switch, #siteBroken')) b.disabled = true;
  $('#siteHidden').replaceChildren();
  if (!target) return;
  const r = await call(epoch.site.get(target));
  if (request !== siteRequest || shieldMenu.hidden || !sameTarget(target)) return;
  siteMessage(result && !result.ok ? result : r);
  if (!r.ok) return;
  for (const [name, value] of Object.entries(r.permissions).filter(([name, value]) =>
    r.usedPermissions.includes(name) || (r.permissionsEditable && value !== 'ask'))) {
    const label = el('label', 'site-row', siteLabels[name]), select = el('select');
    select.setAttribute('aria-label', siteLabels[name]); select.dataset.permission = name;
    for (const [v, text] of [['ask', 'Ask'], ['allow', 'Always allow'], ['deny', 'Always block'], ...(value === 'once' ? [['once', 'Allow in this tab']] : [])]) {
      if (name === 'display-capture' && v === 'allow') continue;
      const option = el('option', '', text); option.value = v; option.disabled = v === 'once'; select.append(option);
    }
    select.value = value; select.disabled = !r.permissionsEditable;
    select.onchange = () => siteEdit({ op: 'permission', permission: name, value: select.value }, select);
    label.append(select); $('#sitePermissions').append(label);
  }
  $('#sitePending').hidden = !r.permissionsPending;
  $('#siteSavePermissions').disabled = false;
  $('#siteApps').hidden = !r.apps.length;
  for (const app of r.apps) {
    const row = el('div', 'site-row'), label = el('span', 'site-handler'), forget = el('button', '', app.pendingRemoval ? 'Retry' : 'Forget');
    label.append(el('bdi', '', app.name), el('bdi', 'site-scheme', app.scheme + ':'));
    forget.type = 'button';
    forget.dataset.scheme = app.scheme;
    forget.setAttribute('aria-label', (app.pendingRemoval ? 'Retry forgetting ' : 'Forget ') + app.name + ' for ' + app.scheme + ' links');
    forget.onclick = () => siteEdit({ op:'forget-app', scheme:app.scheme, name:app.name }, forget);
    row.append(label, forget);
    $('#siteAppLinks').append(row);
  }
  $('#siteData').textContent = `${r.data.cookies} cookies · ${r.data.bytes == null ? 'Size unavailable' : '~' + (r.data.bytes / 1024).toFixed(1) + ' KB'}`;
  $('#siteZoomReset').textContent = r.zoom + '%';
  $('#siteAgent').value = r.agent.value; $('#siteAgent').disabled = r.agent.inheritedValue === 'never';
  $('#siteAgent option[value="default"]').disabled = r.agent.inheritedValue !== 'default';
  $('#siteAgent').title = r.agent.inherited.length ? 'Rule from ' + r.agent.inherited.join(', ') : '';
  $('#siteAgentParent').textContent = $('#siteAgent').title;
  $('#siteAgentParent').hidden = !r.agent.inherited.length;
  $('#siteClear').disabled = false;
  if (!$('#siteAccess').hidden && from && document.activeElement === document.body) {
    const key = from.op === 'permission' ? 'permission' : from.op === 'forget-app' ? 'scheme' : null;
    if (key) {
      const current = [...document.querySelectorAll('#siteAccess [data-' + key + ']')].find(item => item.dataset[key] === from[key]);
      (current || $(key === 'permission' ? '#siteAllPermissions' : '#siteAccessTab')).focus();
    } else if (from.op === 'agent') $('#siteAgent').focus();
    else if (from.op === 'save-permissions') $(r.permissionsPending ? '#siteSavePermissions' : '#siteAllPermissions').focus();
  }
  $('#siteSafe').textContent = 'Safe Browsing · ' + (r.safeBrowsing.enabled ? r.safeBrowsing.warning ? 'Warning' : 'On' : 'Off');
  // 69: per-site switches; each change reloads the page under the new choice
  const g = r.guard;
  $('#shieldPrint').hidden = !g.fingerprint.available; $('#shieldPrint').setAttribute('aria-checked', String(g.fingerprint.on));
  $('#shieldBanners').hidden = !g.banners.available; $('#shieldBanners').setAttribute('aria-checked', String(g.banners.on));
  $('#shieldBanners').textContent = 'Reject cookie banners' + (g.banners.count ? ` · ${g.banners.count}` : '');
  $('#shieldPrint').onclick = () => siteEdit({ op: 'fingerprint', value: !g.fingerprint.on });
  $('#shieldBanners').onclick = () => siteEdit({ op: 'cookies', value: !g.banners.on });
  // §186, §357: only explicitly reviewed changes persist across visits.
  const sw = r.switches;
  $('#shieldAnnoyances').hidden = !r.annoyancesAvailable;
  $('#shieldAnnoyances').setAttribute('aria-checked', String(r.annoyancesAvailable && sw.annoyances));
  $('#shieldAnnoyances').onclick = () => siteEdit({ op: 'annoyances', value: !sw.annoyances });
  for (const [id, op] of [['#siteJs', 'js'], ['#siteAutoplay', 'autoplay'], ['#siteMobile', 'mobile'], ['#siteDark', 'dark']]) {
    $(id).setAttribute('aria-checked', String(sw[op])); $(id).disabled = false;
    $(id).onclick = () => siteEdit({ op, value: !sw[op] });
  }
  $('#siteHidden').replaceChildren(...sw.hidden.map(h => {
    const row = el('div', 'site-row'), label = el('span', '', 'Hidden · ' + h.label), show = el('button', '', 'Show');
    show.type = 'button'; show.onclick = () => siteEdit({ op: 'unhide', value: h.sel }); row.append(label, show); return row;
  }));
  const reset = r.reset;
  if (!reset) return;
  $('#siteUndoReset').hidden = !reset.undo;
  $('#siteUndoReset').onclick = () => siteReload($('#siteUndoReset'), {op:'undo-reset', revision:reset.revision});
  $('#siteBroken').disabled = false;
  $('#siteBroken').hidden = !reset.changes.length;
  $('#siteBroken').onclick = () => {
    $('#siteReviewTitle').textContent = 'Save changes for ' + reset.site + '?';
    $('#siteReviewChanges').replaceChildren(...reset.changes.map(text => el('li', '', text)));
    $('#siteBroken').setAttribute('aria-expanded', 'true');
    $('#siteReview').hidden = false;
    shieldMenu.scrollTop = 0;
    $('#siteReviewCancel').focus();
  };
  $('#siteReviewSave').onclick = () => {
    if (!$('#siteReview').hidden) siteReload($('#siteReviewSave'), {op:'broken', confirmed:true, revision:reset.revision});
  };
}
$('#siteZoomOut').onclick = () => siteEdit({ op: 'zoom', value: 'out' });
$('#siteZoomIn').onclick = () => siteEdit({ op: 'zoom', value: 'in' });
$('#siteZoomReset').onclick = () => siteEdit({ op: 'zoom', value: 'reset' });
$('#siteAgent').onchange = e => siteEdit({ op: 'agent', value: e.target.value }, e.target);
$('#siteSavePermissions').onclick = e => siteEdit({ op:'save-permissions' }, e.currentTarget);
$('#siteAllPermissions').onclick = () => { closeShield(); openSettings('permissions'); };
$('#siteAgentSettings').onclick = () => { closeShield(); openSettings('ai'); };
$('#siteClear').onclick = () => {
  $('#siteClear').setAttribute('aria-expanded', 'true');
  $('#siteClearConfirm').hidden = false;
  $('#siteClearNo').focus();
};
$('#siteClearNo').onclick = () => {
  $('#siteClearConfirm').hidden = true;
  $('#siteClear').setAttribute('aria-expanded', 'false');
  $('#siteClear').focus();
};
$('#siteClearYes').onclick = () => {
  if (!$('#siteClearConfirm').hidden) siteReload($('#siteClearYes'), { op:'clear', confirmed:true });
};

function renderSidebar(s) {
  sidebarState = s;
  if (s.performanceSymbols) performanceLimits.icons(s.performanceSymbols);
  $('#sidebarToggle').setAttribute('aria-pressed', String(s.enabled));
  $('#panelPins').replaceChildren(...s.panels.map(p => {
    const b = el('button', 'icon'); b.type = 'button'; b.title = p.name; b.setAttribute('aria-label', p.name); b.setAttribute('aria-pressed', String(p.id === s.active));
    epochPanelPresets.paintIcon(b, p);
    if (p.unread) { const badge = el('span', 'panel-unread', p.unread > 99 ? '99+' : String(p.unread)); b.append(badge); b.setAttribute('aria-label', p.name + ' · ' + p.unread + ' unread'); }
    b.onclick = () => call(epoch.sidebar.open(p.id)); b.oncontextmenu = e => { e.preventDefault(); call(epoch.sidebar.menu(p.id)); }; return b;
  }));
  const panel = s.panels.find(p => p.id === s.active);
  $('#panelName').textContent = s.active === '$performance' ? 'Performance' : panel?.name || '';
  $('#performanceOpen').setAttribute('aria-pressed', String(s.active === '$performance'));
  $('#panelPin').setAttribute('aria-pressed', String(s.pinned));
  $('#panelPin').title = s.pinned ? 'Unpin panel' : 'Pin panel';
  $('#panelPin').setAttribute('aria-label', $('#panelPin').title);
  $('#panelMore').hidden = !panel;
  $('#panelPinLabel').textContent = s.pinned ? 'Pinned' : 'Pin';
  if (surface === 'performance') {
    const visible = s.enabled && s.active === '$performance' && s.showing;
    if (visible && !performanceTimer) { refreshPerformance(); performanceTimer = setInterval(refreshPerformance, 1500); }
    if (!visible && performanceTimer) { clearInterval(performanceTimer); performanceTimer = null; ++performanceRequest; }
  }
}
async function configure(key, value) {
  const r = await call(epoch.sidebar.configure(key, value));
  $('#quickMessage').textContent = r.ok ? '' : refusal(r);
  if (r.ok && !quick.hidden) await refreshQuick();
  return r;
}
$('#sidebarToggle').onclick = () => call(epoch.sidebar.toggle());
$('#panelAdd').onclick = () => openSettings('sidebar');
$('#quickOpen').onclick = () => call(epoch.sidebar.quick());
$('#performanceOpen').onclick = () => call(epoch.sidebar.open('$performance'));
$('#quickPerformance').onclick = () => { closeQuick(); call(epoch.sidebar.open('$performance')); };
$('#panelPin').onclick = () => call(epoch.sidebar.action('pin'));
$('#panelMore').onclick = () => call(epoch.sidebar.action('menu'));
$('#siteAddPanel').onclick = () => { const target = pageTarget(); closeShield(); if (target) call(epoch.sidebar.edit(target)); };
if (surface === 'panelframe') addEventListener('pointerdown', () => { if (!sidebarState?.pinned) call(epoch.sidebar.close()); });
$('#panelClose').onclick = () => call(epoch.sidebar.close());
function closeQuick() {
  if (quick.hidden) return;
  quick.hidden = true; window.epochQuickSettings?.close(); syncOverlay();
}
async function refreshQuick() {
  window.epochQuickSettings?.paint(); window.epochQuickSettings?.refreshSaved();
  const r = await call(epoch.limiter.status());
  if (!r.ok || quick.hidden) return;
  resourceState = r;
  const t = active();
  $('#quickBlock').checked = t?.blocking === true; $('#quickBlock').disabled = typeof t?.blocking !== 'boolean';
  window.epochReading?.refreshQuick();
  $('#quickSchedules').checked = r.schedules.paused;
  $('#quickTeach').checked = r.teaching.recording; $('#quickAgent').checked = r.backgroundAgent.enabled;
}
async function openQuick() {
  if (surface || isRail || isSplit) return;
  if (!quick.hidden) return closeQuick();
  closeShield(); closeMenu(); closeSuggest(); closeList(); closePanel(); closeStartPanel(); closeProfileMenu(); closeTabSearch();
  closePanelEditor(); quick.hidden = false; syncOverlay(); $('#quickClose').focus();
  await refreshQuick();
}
$('#quickClose').onclick = closeQuick;
$('#quickManage').onclick = () => { closeQuick(); openSettings('sidebar'); };
$('#quickBlock').onchange = async () => { await toggleBlock(); refreshQuick(); };
$('#quickSchedules').onchange = e => resourceState && configure('schedules', { ...resourceState.schedules, paused: e.target.checked });
$('#quickTeach').onchange = e => configure('teaching', { recording: e.target.checked });
$('#quickAgent').onchange = e => configure('backgroundAgent', { enabled: e.target.checked });
async function refreshPerformance() {
  const request = ++performanceRequest, r = await call(epoch.limiter.status());
  if (request !== performanceRequest || !sidebarState?.showing || sidebarState.active !== '$performance') return;
  $('#performanceMessage').textContent = r.ok ? '' : refusal(r);
  if (!r.ok) return;
  resourceState = r;
  $('#ramGauge').innerHTML = epochPerformance.dial('ramDial', r.ramMB / (r.totalGB * 1024));
  $('#cpuGauge').innerHTML = epochPerformance.dial('cpuDial', r.cpu / 100);
  $('#ramUsage').textContent = `Epoch uses ${(r.ramMB / 1024).toFixed(1)} of ${r.totalGB.toFixed(0)} GB`;
  globalThis.EpochMemoryUI?.breakdown(r.breakdown);
  $('#cpuUsage').textContent = `${r.cpu.toFixed(1)}%`;
  performanceLimits.update(r);
  renderPerformanceTabs(r.top);
}
function renderPerformanceTabs(top) {
  $('#performanceTabs').replaceChildren(...top.map(t => {
    const row = el('li'), text = el('span', '', `${t.title}${t.shared ? '' : ' · ' + t.ramMB.toFixed(0) + ' MB'}${t.sleeping ? ' · sleeping' : ''}`);
    row.append(text);
    for (const op of ['sleep', 'close']) {
      if (op === 'sleep' && !t.canSleep) continue;
      const b = el('button', '', op === 'sleep' ? 'Sleep' : 'Close'); b.type = 'button';
      b.setAttribute('aria-label', (op === 'sleep' ? 'Sleep ' : 'Close ') + t.title);
      b.onclick = async () => { b.disabled = true; const result = await call(epoch.limiter.action(t.id, op)); if (!result.ok) $('#performanceMessage').textContent = refusal(result); await refreshPerformance(); };
      row.append(b);
    }
    return row;
  }));
}
const performanceLimits = epochPerformanceChoices.bind($, async (key, value) => {
  if (!resourceState) return;
  const limiter = { ...resourceState.limiter, [key]: value };
  resourceState = { ...resourceState, limiter };
  ++performanceRequest; // a status read already in flight predates this edit; it must not put the old value back
  const r = await call(epoch.sidebar.configure('limiter', limiter));
  $('#performanceMessage').textContent = r.ok ? '' : refusal(r);
  await refreshPerformance();
}, epochPanelPresets);
let panelDraft, panelIcon;
const editor = $('#panelEditor');
function closePanelEditor() {
  if (editor.hidden) return;
  const app = panelDraft?.siteApp; editor.hidden = true; panelDraft = null; call(app ? epoch.siteApps.cancel() : epoch.sidebar.cancelEdit()); syncOverlay();
}
function paintPanelEditor() {
  for (const b of $('#panelIconPicker').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.icon === (panelIcon?.kind === 'glyph' ? panelIcon.value : panelIcon?.kind || 'original')));
  $('#panelColorRow').hidden = !$('#panelColorEnabled').checked;
  epochPanelPresets.paintIcon($('#panelIconPreview'), { ...panelDraft.panel, icon: panelIcon, color: $('#panelColorEnabled').checked ? $('#panelColor').value : undefined });
}
function openPanelEditor(draft) {
  closeQuick(); closeShield(); closeMenu(); closeSuggest(); closeList(); closePanel(); closeStartPanel(); closeProfileMenu(); closeTabSearch();
  panelDraft = draft; panelIcon = draft.panel.icon; editor.hidden = false;
  $('#panelEditorTitle').textContent = draft.siteApp ? 'Install as app' : draft.editing ? 'Edit panel' : 'Add to sidebar';
  $('#panelEditorSave').textContent = draft.siteApp ? 'Install' : draft.editing ? 'Save panel' : 'Add to sidebar';
  $('#panelEditorName').value = draft.panel.name; $('#panelEditorUrl').textContent = draft.panel.url;
  $('#panelEditorMessage').textContent = ''; $('#panelEmoji').value = panelIcon?.kind === 'emoji' ? panelIcon.value : '';
  $('#panelColorEnabled').checked = !!draft.panel.color; $('#panelColor').value = draft.panel.color || '#ff6a2b';
  const choices = [['original', 'Original', draft.siteApp ? draft.panel.icon : undefined], ...Object.keys(epochPanelPresets.glyphs).map(id => [id, id[0].toUpperCase() + id.slice(1), { kind: 'glyph', value: id }]), ...(draft.favicon && !(draft.siteApp && draft.panel.icon?.kind === 'favicon') ? [['favicon', 'Favicon', { kind: 'favicon', value: draft.favicon }]] : [])]; // a site app's original already is its favicon
  $('#panelIconPicker').replaceChildren(...choices.map(([id, label, icon]) => {
    const b = el('button'); b.type = 'button'; b.dataset.icon = id; b.title = label; b.setAttribute('aria-label', label);
    epochPanelPresets.paintIcon(b, { ...draft.panel, icon, color: undefined });
    b.onclick = () => { panelIcon = icon; paintPanelEditor(); }; return b;
  }));
  paintPanelEditor(); syncOverlay(); $('#panelEditorName').focus();
}
$('#panelEditorClose').onclick = closePanelEditor;
editor.addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  const controls = [...editor.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled)')].filter(n => n.getClientRects().length);
  const first = controls[0], last = controls.at(-1);
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
});
$('#panelEmoji').oninput = () => { panelIcon = { kind: 'emoji', value: $('#panelEmoji').value }; paintPanelEditor(); };
$('#panelColor').oninput = $('#panelColorEnabled').onchange = paintPanelEditor;
$('#panelEditorForm').onsubmit = async e => {
  e.preventDefault(); if (!panelDraft) return;
  if (panelIcon && !epochPanelPresets.validIcon(panelIcon)) { $('#panelEditorMessage').textContent = 'Choose one emoji or an icon from the picker.'; return; }
  const draft = panelDraft, b = $('#panelEditorSave'); b.disabled = true;
  try {
    const value = { name: $('#panelEditorName').value.trim(), icon: panelIcon || (draft.siteApp ? draft.panel.icon : undefined), color: $('#panelColorEnabled').checked ? $('#panelColor').value : undefined };
    const r = await call(draft.siteApp ? epoch.siteApps.install({ ...value, png: await iconPng(value) }) : epoch.sidebar.save(value));
    if (panelDraft !== draft) return;
    if (r.ok) closePanelEditor(); else $('#panelEditorMessage').textContent = refusal(r);
  } catch { $('#panelEditorMessage').textContent = 'Could not install app'; } finally { b.disabled = false; }
};
epoch.on('site-apps:edit', openPanelEditor);
epoch.on('sidebar:edit', openPanelEditor);
epoch.on('sidebar:update', renderSidebar);
epoch.on('sidebar:quick', openQuick);
epoch.on('tabs:update', () => { if (!quick.hidden) refreshQuick(); if (!sameTarget(siteTarget)) { ++siteRequest; $('#siteClearConfirm').hidden = true; if (!shieldMenu.hidden) loadSite(); } });
call(epoch.sidebar.state()).then(r => { if (r.ok) renderSidebar(r); });
window.epochPhaseA = { loadSite, closeQuick, openQuick, closePanelEditor, openPanelEditor };

function panelLooks(look) { epochPanelPresets.setSymbols(look.panelSymbols); if (sidebarState) renderSidebar(sidebarState); }
epoch.on('looks:update', panelLooks);
call(epoch.looks.get()).then(r => { if (r.ok) panelLooks(r); });

// Like the split divider, this trusted view covers the content while the pointer is captured.
if (surface === 'panelresize') {
  const root = document.documentElement, handle = $('#panelResize');
  let dragging = false, width = 760, x = null, frame = 0;
  const place = () => { handle.style.left = dragging && innerWidth > 6 ? width + 'px' : '50%'; handle.setAttribute('aria-valuenow', String(width)); };
  const end = () => {
    if (!dragging) return;
    dragging = false; cancelAnimationFrame(frame); frame = 0; root.classList.remove('dragging');
    call(epoch.sidebar.resize(x ?? width, false)); x = null; place();
  };
  addEventListener('pointerdown', e => {
    if (e.button !== 0 || dragging) return;
    dragging = true; x = null; root.classList.add('dragging'); root.setPointerCapture(e.pointerId);
    call(epoch.sidebar.resize(undefined, true)); place();
  });
  addEventListener('pointermove', e => {
    if (!dragging) return;
    if (!(e.buttons & 1)) return end();
    if (innerWidth <= 6) return;
    x = e.clientX;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (dragging && x != null) call(epoch.sidebar.resize(x)); });
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) addEventListener(event, end);
  addEventListener('dblclick', () => call(epoch.sidebar.resize(0, false)));
  handle.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home') { e.preventDefault(); call(epoch.sidebar.resize(e.key === 'Home' ? 0 : width + (e.key === 'ArrowLeft' ? -20 : 20), false)); }
  });
  epoch.on('sidebar:resize', s => { width = s.width; handle.setAttribute('aria-valuemax', String(s.max)); place(); });
  addEventListener('resize', place); place();
}

async function iconPng(value) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d'); g.clearRect(0, 0, 128, 128);
  const icon = value.icon;
  if (icon.kind === 'glyph') {
    g.fillStyle = value.color || '#ff6a2b';
    for (const [x, y] of epochPanelPresets.dots(icon.value)) { g.beginPath(); g.arc(8 + x * 8, 8 + y * 8, 5.5, 0, Math.PI * 2); g.fill(); }
  } else if (icon.kind === 'emoji') { g.font = '88px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(icon.value, 64, 68); }
  else { const image = new Image(); image.src = icon.value; await image.decode(); g.drawImage(image, 16, 16, 96, 96); }
  if (value.color && icon.kind !== 'glyph') { g.globalCompositeOperation = 'source-in'; g.fillStyle = value.color; g.fillRect(0, 0, 128, 128); }
  return canvas.toDataURL('image/png');
}
