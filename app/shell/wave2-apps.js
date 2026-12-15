// Owner-only phone and media UI; page strings are always text.
'use strict';
const phone = $('#phonePopover'); let phoneRequest = 0, phoneTarget;
function closePhone() { ++phoneRequest; phoneTarget = null; phone.hidden = true; syncOverlay(); }
async function sendPhone() {
  const target = pageTarget(); if (!target) return { ok: false, error: 'no-tab' };
  closeShield(); closeMenu(); closeSuggest(); closeList(); closePanel(); closeStartPanel(); closeProfileMenu(); closeTabSearch(); window.epochPhaseA.closePanelEditor(); window.epochPhaseA.closeQuick();
  const request = ++phoneRequest; phoneTarget = target; phone.hidden = false; $('#phoneQR').hidden = true; $('#phoneUrl').textContent = ''; $('#phoneMessage').textContent = ''; syncOverlay(); $('#phoneClose').focus();
  const r = await call(epoch.phone.send(target));
  if (request !== phoneRequest || !sameTarget(target)) return r;
  if (!r.ok) { $('#phoneMessage').textContent = r.message || 'Open a web page first'; return r; }
  $('#phoneUrl').textContent = r.url;
  const n = r.cells.length, scale = 6, canvas = $('#phoneQR'); canvas.width = canvas.height = (n + 8) * scale;
  const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.fillStyle = '#09090a';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (r.cells[y][x]) { g.beginPath(); g.arc((x + 4.5) * scale, (y + 4.5) * scale, scale * .49, 0, Math.PI * 2); g.fill(); }
  canvas.hidden = false; return r;
}
$('#phoneClose').onclick = closePhone;
phone.addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); $('#phoneClose').focus(); } });
if (epoch.platform === 'win32') { $('#siteSendPhone').hidden = true; $('#siteInstallApp').hidden = true; }
$('#siteSendPhone').onclick = sendPhone;
$('#siteInstallApp').onclick = () => { const target = pageTarget(); closeShield(); if (target) call(epoch.siteApps.edit(target)); };
epoch.on('tabs:update', () => { if (phoneTarget && !sameTarget(phoneTarget)) closePhone(); });
// solid strokes: the player's icons sit under 20 px
function mediaIcon(d, filled) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 14 14'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', d); if (filled) path.setAttribute('class', 'fill');
  svg.append(path); return svg;
}
function renderMedia(s) {
  if (surface !== 'sidebar') return;
  const box = $('#mediaSidebar'), p = s.player; box.hidden = !s.sidebar || !p; box.replaceChildren(); if (box.hidden) return;
  box.title = p.title;
  if (/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(p.favicon || '')) { const image = el('img'); image.src = p.favicon; image.alt = ''; box.append(image); }
  if (!box.querySelector('img')) box.append(el('span', 'mini-mark'));
  for (const [op, d, label] of [['previous', 'M3 2.5v9M11 2.5 6 7l5 4.5', 'Previous track'], ['toggle', p.paused ? 'M4.5 2.5v9l7-4.5z' : 'M4.5 2.5v9M9.5 2.5v9', p.paused ? 'Play' : 'Pause'], ['next', 'M11 2.5v9M3 2.5 8 7l-5 4.5', 'Next track'], ['visualize', '', 'Visualize'], ['go', 'M4 10l6-6M5.5 4H10v4.5', p.panelId ? 'Go to panel' : 'Go to tab']]) {
    if (['previous', 'next', 'visualize'].includes(op) && !p[op]) continue;
    const button = el('button'); button.type = 'button'; button.append(op === 'visualize' ? glyph('g-sound') : mediaIcon(d, op === 'toggle' && p.paused)); button.title = label; button.setAttribute('aria-label', label);
    button.onclick = async () => { const r = await call(epoch.media.action({ tabId: p.tabId, panelId: p.panelId }, op)); if (!r.ok) echo(refusal(r)); }; box.append(button);
  }
}
if (surface === 'sidebar') {
  epoch.on('media:update', renderMedia);
  call(epoch.media.state()).then(r => { if (r.ok) renderMedia(r); });
}
window.epochApps = { sendPhone, closePhone, renderMedia };
