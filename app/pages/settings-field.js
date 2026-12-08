// Static halftone field behind Settings.
(() => {
  const canvas = document.getElementById('settingsField'),
    ctx = canvas.getContext('2d');
  let scheduled = 0,
    previous;
  const probe = document.createElement('canvas').getContext('2d');
  // any CSS colour token as [r, g, b]: the canvas normalises it to #rrggbb or rgba()
  function rgb(value) {
    probe.fillStyle = '#000';
    probe.fillStyle = value.trim() || '#000';
    const v = probe.fillStyle;
    return v[0] === '#' ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : v.match(/[\d.]+/g).slice(0, 3).map(Number);
  }
  const mix = (from, to, t) => from.map((v, i) => Math.round(v + (to[i] - v) * t));
  function paint() {
    scheduled = 0;
    const style = getComputedStyle(document.body),
      fg = style.getPropertyValue('--fg'),
      accent = style.getPropertyValue('--accent');
    const ratio = Math.min(2, devicePixelRatio),
      w = innerWidth,
      h = innerHeight;
    const right = document.getElementById('settings').getBoundingClientRect().right;
    const signature = [fg, accent, style.getPropertyValue('--bg'), style.colorScheme, w, h, right, ratio].join('|');
    if (signature === previous) return;
    previous = signature;
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.scale(ratio, ratio);
    // Mix A's orb: lit dots fade from the accent toward white in dark themes; the halo around it is a paler accent
    const radius = Math.min(240, 0.3 * h),
      light = style.colorScheme.includes('light'),
      a = rgb(accent),
      f = rgb(fg),
      white = [255, 255, 255];
    for (let y = 6; y < h; y += 12)
      for (let x = 6; x < w; x += 12) {
        const dx = (x - right - 50) / radius,
          dy = (y - h / 2) / radius,
          d = Math.hypot(dx, dy);
        let colour = f,
          alpha = 0.1,
          size = 0.85;
        if (d < 1) {
          const lit = Math.max(0, -0.55 * dx - 0.5 * dy + 0.67 * Math.sqrt(1 - d * d));
          colour = light ? a : mix(a, white, 0.78 * Math.min(1, lit * 1.15));
          alpha = 0.35 + 0.65 * lit;
          size = 0.9 + 4.1 * lit ** 1.25;
        } else if (d < 2.1) {
          const glow = 1 - (d - 1) / 1.1;
          colour = light ? a : mix(a, white, 0.22 + 0.25 * glow);
          alpha = light ? 0.07 + 0.16 * glow * glow : 0.1 + 0.22 * glow * glow;
        }
        ctx.fillStyle = 'rgb(' + colour + ')';
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
      }
  }
  function schedule() {
    // a timer, not a frame callback: hidden windows never run frames, and an unchanged signature makes this a no-op
    if (!scheduled) scheduled = setTimeout(paint, 16);
  }
  setInterval(schedule, 1000);
  addEventListener('resize', schedule);
  document.addEventListener('visibilitychange', schedule);
  schedule();
})();
