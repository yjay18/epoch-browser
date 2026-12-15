// The same trusted design factories and GPU helpers used by Home.
(() => {
  const box = document.getElementById('homePreview'),
    motion = matchMedia('(prefers-reduced-motion: reduce)'),
    loads = new Map();
  let active = false,
    config = {},
    design,
    instance,
    lastScheme,
    frame = 0,
    generation = 0;
  function load(src) {
    if (!loads.has(src))
      loads.set(
        src,
        new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = src;
          script.onload = resolve;
          script.onerror = reject;
          document.head.append(script);
        })
      );
    return loads.get(src);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    instance?.dispose();
    instance = null;
    design = null;
    lastScheme = null;
    box.hidden = true;
  }
  function draw(now) {
    frame = 0;
    if (!instance || document.hidden) return;
    try {
      const scheme = getComputedStyle(document.documentElement).colorScheme.includes('light') ? 'light' : 'dark';
      if (scheme !== lastScheme) {
        instance.theme(scheme);
        lastScheme = scheme;
      }
      instance.frame({
        time: now / 1000,
        tickAge: 99,
        t: 1,
        active: false,
        from: 'home',
        to: 'home',
        art: 1,
        scene: { time: '', date: '', weather: null },
        frozen: false
      });
      if (!motion.matches) frame = requestAnimationFrame(draw);
    } catch {
      stop();
    }
  }
  function resize() {
    if (!instance) return;
    const width = box.clientWidth,
      height = (width * 10) / 16,
      ratio = Math.min(devicePixelRatio, 1.5);
    const canvas = box.querySelector('canvas');
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    instance.resize({ width, height, ratio });
    cancelAnimationFrame(frame);
    draw(performance.now());
  }
  async function refresh() {
    const version = ++generation,
      id = config.design;
    if (!active || config.theme !== 'dotted' || !id) {
      stop();
      return;
    }
    if (design === id && instance) return;
    stop();
    try {
      await load('../theme-registry.js');
      if (version !== generation || !window.EpochThemeRegistry.designs.some((item) => item.id === id)) return;
      await load('themes/gpu.js');
      await load('themes/field.js');
      await load('themes/' + id + '.js');
      if (version !== generation) return;
      const canvas = document.createElement('canvas');
      box.replaceChildren(canvas);
      canvas.addEventListener('webglcontextlost', () => {
        if (design === id && box.contains(canvas)) stop();
      });
      instance = window.EpochDesigns[id]();
      instance.mount({ canvas, shape: 1 });
      design = id;
      box.hidden = false;
      instance.reducedMotion(motion.matches);
      resize();
    } catch {
      if (version === generation) stop();
    }
  }
  motion.addEventListener('change', () => {
    instance?.reducedMotion(motion.matches);
    resize();
  });
  new MutationObserver(() => {
    if (instance && motion.matches) draw(performance.now());
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-epoch-scheme'] });
  new ResizeObserver(resize).observe(box);
  document.addEventListener('visibilitychange', resize);
  window.EpochLooksPreview = {
    update(next) {
      config = next;
      refresh();
    },
    show(value) {
      if (active !== value) {
        active = value;
        refresh();
      }
    },
    status() {
      return { design, mounted: !!instance, running: !!frame };
    }
  };
})();
