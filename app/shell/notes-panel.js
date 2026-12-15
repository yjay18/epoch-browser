// Built-in Notes pin and the same quick-settings entry point as other panels.
'use strict';
(() => {
  const surface = new URLSearchParams(location.search).get('surface');
  let pin, toggle;
  if (surface === 'sidebar') {
    pin = document.createElement('button'); pin.type = 'button'; pin.className = 'icon'; pin.id = 'notesOpen';
    pin.title = 'Notes'; pin.setAttribute('aria-label', 'Notes');
    document.getElementById('panelPins').after(pin); pin.onclick = () => epoch.sidebar.notesOpen();
  }
  if (!surface && !isRail && !isSplit) {
    const row = document.createElement('label'); row.className = 'site-row'; row.textContent = 'Notes';
    toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.id = 'quickNotes'; toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-label', 'Notes in sidebar');
    row.append(toggle); document.getElementById('quickBrowser').append(row);
    toggle.onchange = async () => {
      toggle.disabled = true;
      try { const r = await epoch.sidebar.notes(toggle.checked); document.getElementById('quickMessage').textContent = r.ok ? '' : r.message || 'Could not update Notes'; }
      finally { toggle.disabled = false; refresh(); }
    };
  }
  function update(s) {
    if (pin) { epochPanelPresets.addMasks(s.notesSymbols); pin.innerHTML = epochPanelPresets.symbol('notes'); pin.hidden = !s.notes; pin.setAttribute('aria-pressed', String(s.active === '$notes')); }
    if (toggle) toggle.checked = !!s.notes;
    if (s.active === '$notes' && surface === 'panelbar') { document.getElementById('panelName').textContent = 'Notes'; document.getElementById('panelMore').hidden = true; }
    if (s.private && surface === 'sidebar') for (const id of ['performanceOpen', 'schedulesOpen', 'panelAdd']) { const n = document.getElementById(id); if (n) n.hidden = true; }
  }
  const refresh = () => epoch.sidebar.state().then(r => { if (r.ok) update(r); });
  epoch.on('sidebar:update', update); refresh();
})();
