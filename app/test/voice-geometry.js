// Serialized into the hidden chat renderer by both e2e and shots.
'use strict';
module.exports = function voiceGeometry() {
  const rect = id => { const n = document.getElementById(id); if (!n?.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height }; };
  const row = document.querySelector('#composer .row'), input = rect('input');
  const children = [...row.children].filter(n => !['modelMenu','voiceEngineMenu'].includes(n.id) && !n.classList.contains('grow') && n.getClientRects().length);
  const mids = children.map(n => { const r = n.getBoundingClientRect(); return r.y + r.height / 2; });
  const inside = r => !r || r.y >= 0 && r.bottom <= innerHeight + .5 && r.x >= 12 && r.right <= innerWidth - 12 + .5;
  const composer = rect('composer'), phase = rect('voiceState'), controls = rect('realtimeControls'), cost = rect('realtimeCost'), menu = rect('voiceEngineMenu'), trigger = rect('voiceEngineButton');
  return { width:innerWidth,height:innerHeight,composer,phase,controls,cost,menu,trigger,log:rect('log'),
    inside:composer.bottom <= innerHeight + .5 && [phase,controls,cost,menu].every(inside),
    oneRow:mids.every(y => Math.abs(y-mids[0]) < 1.5) && row.getBoundingClientRect().height <= 36 && row.scrollWidth <= row.clientWidth + 1 &&
      (document.body.classList.contains('dock') || !document.getElementById('composer').classList.contains('empty-input') ? row.getBoundingClientRect().top >= input.bottom - 1 : Math.abs(row.getBoundingClientRect().y + row.getBoundingClientRect().height/2 - input.y - input.height/2) < 1.5),
    menuAnchored:!menu || !!trigger && Math.abs(menu.right-trigger.right) < 1 && Math.abs(menu.bottom-trigger.y+8) < 1 };
};
