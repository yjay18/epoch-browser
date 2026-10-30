// Owner-only phone and media UI; page strings are always text.
'use strict';
const phone = $('#phonePopover'); let phoneRequest = 0, phoneTarget;
function closePhone() { ++phoneRequest; phoneTarget = null; phone.hidden = true; syncOverlay(); }
async function sendPhone() {
  const target = pageTarget(); if (!target) return { ok: false, error: 'no-tab' };
  closeShield(); closeMenu(); closeSuggest(); closeList(); closePanel(); closeStartPanel(); closeProfileMenu(); closeTabSearch(); window.dotPhaseA.closePanelEditor(); window.dotPhaseA.closeQuick();
  const request = ++phoneRequest; phoneTarget = target; phone.hidden = false; $('#phoneQR').hidden = true; $('#phoneUrl').textContent = ''; $('#phoneMessage').textContent = ''; syncOverlay(); $('#phoneClose').focus();
  const r = await call(dot.phone.send(target));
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
$('#siteSendPhone').onclick = sendPhone;
$('#siteInstallApp').onclick = () => { const target = pageTarget(); closeShield(); if (target) call(dot.siteApps.edit(target)); };
dot.on('tabs:update', () => { if (phoneTarget && !sameTarget(phoneTarget)) closePhone(); });
function renderMedia(s) {
  for (const [id, show] of [['mediaSidebar', s.sidebar && surface === 'sidebar'], ['mediaChip', !s.sidebar && !surface && !isRail && !isSplit]]) {
    const box = $('#' + id), p = s.player; box.hidden = !show || !p; box.replaceChildren(); if (!p || !show) continue;
    box.title = p.title;
    if (/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(p.favicon || '')) { const image = el('img'); image.src = p.favicon; image.alt = ''; box.append(image); }
    if (!box.querySelector('img')) box.append(el('span', 'mini-mark', '●'));
    const title = el('span', 'mini-title', p.title); box.append(title);
    for (const [op, text, label] of [['previous', '‹', 'Previous track'], ['toggle', p.paused ? '▶' : 'Ⅱ', p.paused ? 'Play' : 'Pause'], ['next', '›', 'Next track'], ['go', '↗', p.panelId ? 'Go to panel' : 'Go to tab']]) {
      if (['previous', 'next'].includes(op) && !p[op]) continue;
      const button = el('button', '', text); button.type = 'button'; button.title = label; button.setAttribute('aria-label', label);
      button.onclick = async () => { const r = await call(dot.media.action({ tabId: p.tabId, panelId: p.panelId }, op)); if (!r.ok) echo(refusal(r)); }; box.append(button);
    }
  }
}
dot.on('media:update', renderMedia);
call(dot.media.state()).then(r => { if (r.ok) renderMedia(r); });
window.dotWave2 = { sendPhone, closePhone, renderMedia };
