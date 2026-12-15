// Only the two space names become dots. No page picture or page text enters this sandbox.
let started = false;
epochPlugin.onContext(c => {
  if (started) return;
  started = true;
  const canvas = document.querySelector('canvas'), x = canvas.getContext('2d');
  const w = canvas.width = innerWidth, h = canvas.height = innerHeight;
  const duration = Math.min(10, Math.max(.1, c.settings.duration || .4)) * 1000, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const points = name => {
    x.clearRect(0, 0, w, h); x.fillStyle = '#ecebe6';
    x.font = `${Math.min(64, w / Math.max(10, String(name).length))}px ui-monospace,monospace`;
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(name || 'home', w / 2, h / 2);
    const px = x.getImageData(0, 0, w, h).data, dots = [];
    for (let y = 0; y < h; y += 5) for (let xx = 0; xx < w; xx += 5) if (px[(y * w + xx) * 4 + 3] > 90) dots.push([xx, y]);
    return dots.length ? dots : [[w / 2, h / 2]];
  };
  const a = points(c.from), b = points(c.to), count = Math.max(a.length, b.length), start = performance.now();
  const smooth = t => t * t * (3 - 2 * t);
  function frame(now) {
    const t = Math.min(1, (now - start) / duration), k = smooth(t);
    x.clearRect(0, 0, w, h); x.fillStyle = `rgba(9,9,10,${Math.min(1, (1 - t) * 5)})`; x.fillRect(0, 0, w, h);
    x.globalAlpha = Math.min(1, (1 - t) * 6);
    for (let i = 0; i < count; i++) {
      const p = a[i % a.length], q = b[i % b.length], angle = i * 2.39996323;
      const scatter = still ? 0 : Math.sin(t * Math.PI) * (30 + (i % 29) * 4); // reduced motion: the dots cross without bursting
      x.fillStyle = i % 23 ? '#ecebe6' : '#ff6a2b'; x.beginPath();
      x.arc(p[0] + (q[0] - p[0]) * k + Math.cos(angle) * scatter, p[1] + (q[1] - p[1]) * k + Math.sin(angle) * scatter, 1.35, 0, 7); x.fill();
    }
    x.globalAlpha = 1;
    if (t < 1) requestAnimationFrame(frame); else epochPlugin.done();
  }
  requestAnimationFrame(frame);
});
epochPlugin.ready();
