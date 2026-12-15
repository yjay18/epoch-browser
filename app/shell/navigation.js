// Trusted navigation chrome; page pixels live in a separate sandboxed view.
'use strict';
const $ = id => document.getElementById(id);
window.epoch.on('navigation:update', data => {
  for (const mode of ['peek', 'hover', 'swipe']) $(mode).hidden = data.mode !== mode;
  if (data.mode === 'peek') {
    const b = data.bounds;
    if (!b) return;
    // the backdrop fills this whole-window view, so a click on the bar or tabs closes Peek too
    Object.assign($('peekHeader').style, { left: b.x + 'px', top: b.y + 'px', width: b.width + 'px' });
    $('peekUrl').textContent = data.url;
  } else if (data.mode === 'hover') {
    $('title').textContent = data.title; $('domain').textContent = data.domain;
    $('thumbnail').hidden = !data.image;
    if (data.image) $('thumbnail').src = data.image; else $('thumbnail').removeAttribute('src');
  } else if (data.mode === 'swipe') {
    $('fill').style.strokeDashoffset = String(144.514 * (1 - data.progress));
    $('arrow').setAttribute('d', data.direction === 'back' ? 'M29 18L21 26L29 34M21 26H35' : 'M23 18L31 26L23 34M31 26H17');
  }
});
for (const id of ['backdrop', 'close']) $(id).onclick = () => window.epoch.navigation.close();
$('promote').onclick = () => window.epoch.navigation.promote();
document.addEventListener('keydown', e => { if (e.key === 'Escape') window.epoch.navigation.close(); });
