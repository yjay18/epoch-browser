// Spotlight geometry: clamp the cross axis before rejecting a side, including controls along the top right edge.
'use strict';
(function (root) {
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, Math.max(lo, hi)));
  function place(box, w, h, vw, vh, preferred = 'bottom') {
    const pad = 16, gap = 14;
    let x = (vw - w) / 2, y = (vh - h) / 2;
    const visible = !!box && box.width > 0 && box.height > 0 && box.x < vw && box.y < vh && box.x + box.width > 0 && box.y + box.height > 0;
    if (visible) {
      const positions = {
        bottom: [clamp(box.x, pad, vw - w - pad), box.y + box.height + gap],
        'bottom-end': [clamp(box.x + box.width - w, pad, vw - w - pad), box.y + box.height + gap], // a wide target keeps the page's left side clear
        top: [clamp(box.x, pad, vw - w - pad), box.y - h - gap],
        right: [box.x + box.width + gap, clamp(box.y, pad, vh - h - pad)],
        left: [box.x - w - gap, clamp(box.y, pad, vh - h - pad)]
      };
      const order = [preferred, ...Object.keys(positions).filter(p => p !== preferred)];
      const fit = order.map(p => positions[p]).find(p => p && p[0] >= pad && p[1] >= pad && p[0] + w <= vw - pad && p[1] + h <= vh - pad);
      if (fit) [x, y] = fit;
    }
    return { x: clamp(x, pad, vw - w - pad), y: clamp(y, pad, vh - h - pad), visible };
  }
  const model = { place };
  if (typeof module !== 'undefined') module.exports = model;
  else root.EpochTourLayout = model;
})(typeof window === 'undefined' ? globalThis : window);
