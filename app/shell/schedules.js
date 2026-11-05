// Append the built-in pin without changing the shared shell markup.
'use strict';
(() => {
  const surface = new URLSearchParams(location.search).get('surface');
  let pin;
  if (surface === 'sidebar') {
    pin = document.createElement('button'); pin.type = 'button'; pin.className = 'icon'; pin.id = 'schedulesOpen';
    pin.title = 'Schedules'; pin.setAttribute('aria-label', 'Schedules');
    document.getElementById('panelPins').after(pin);
    pin.onclick = () => dot.schedules.open();
  }
  function update(s) {
    if (pin) { pin.hidden = !!s.private; dotPanelPresets.addMasks(s.scheduleSymbols); pin.innerHTML = dotPanelPresets.symbol('schedule'); }
    pin?.setAttribute('aria-pressed', String(s.active === '$schedules'));
    if (s.active === '$schedules' && surface === 'panelbar') { document.getElementById('panelName').textContent = 'Schedules'; document.getElementById('panelMore').hidden = true; }
  }
  dot.on('sidebar:update', update); dot.sidebar.state().then(r => { if (r.ok) update(r); });
})();
