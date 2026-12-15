// One lifecycle/timeline for every built-in design. Only installed, trusted home/dashboard pages load this host.
(() => {
  'use strict';
  const registry = window.EpochThemeRegistry, media = matchMedia('(prefers-reduced-motion: reduce)');
  const durations = Object.freeze({ launch: 1.3, open: 1.75, home: 1.55, switch: .92, frompage: 1.7, topage: .36 });
  const smooth = p => { p = Math.max(0, Math.min(1, p)); return p * p * p * (p * (p * 6 - 15) + 10); };
  const stage = document.createElement('div'); stage.className = 'dotted-stage'; stage.setAttribute('aria-hidden', 'true'); document.body.prepend(stage);
  let canvas, design, config = {}, animation = null, frozen = null, raf = 0, previous = 0, elapsed = 0, idle = 0, minute = '', tickAt = -99, quality = 1, slowFrames = 0, reduced = media.matches;
  let scene = { time: '', date: '', weather: null };
  let pointer = { x: 0, y: 0, strength: 0 }, pointerAt = -99, mountedKey = '', state = document.getElementById('widgetGrid') ? 'dashboard' : 'home';
  const content = document.querySelector('main'), home = document.querySelector('.dotted-home');
  function metadata() { return registry.designs.find(d => d.id === (frozen?.design || config.current)); }
  function placeClock() {
    const info = metadata(); document.documentElement.dataset.dottedDesign = info?.id || '';
    if (!home || !info) return;
    const c = info.clock;
    home.hidden = !!c.hidden;
    for (const [key, value] of Object.entries({ left: c.left, top: c.top, size: c.size, weight: c.weight ?? 350, spacing: c.spacing ?? '-.065em', line: c.line ?? 1, transform: c.transform ?? 'none', 'date-gap': c.dateGap ?? '18px', 'date-size': c.dateSize ?? '12px', 'date-font': c.dateMono ? 'ui-monospace,SFMono-Regular,Menlo,monospace' : 'inherit', 'weather-bottom': c.weatherBottom ?? '11.5vh' })) home.style.setProperty('--dotted-clock-' + key, String(value ?? '0px'));
  }
  function rects() { return [...document.querySelectorAll('.widget-card')].slice(0, 64).map(el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, radius: parseFloat(getComputedStyle(el).borderRadius) || 12 }; }); }
  function timing() { return metadata()?.durations || durations; }
  function hosted() { return registry.bundles.some(b => b.id === config.theme && b.designs?.length); }
  function available() { return hosted() && (frozen || config.visible && !document.hidden); }
  function paused() { return !frozen && !!document.getElementById('epoch-viz-home')?.classList?.contains('playing'); }
  function release() { cancelAnimationFrame(raf); raf = 0; previous = 0; design?.dispose(); design = null; mountedKey = ''; canvas?.remove(); canvas = null; }
  function resize() {
    if (!canvas) return;
    const width = innerWidth, height = innerHeight, ratio = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(4200000 / Math.max(1, width * height))) * quality;
    canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio));
    design?.resize({ width, height, ratio });
  }
  function mount() {
    if (!available()) { release(); return false; }
    const id = frozen?.design || config.current, shape = frozen?.shape || config.shape || 1, key = id + ':' + shape;
    if (design && mountedKey === key) return true;
    release();
    canvas = document.createElement('canvas'); canvas.className = 'dotted-art'; canvas.dataset.freeze = String(!!frozen); stage.append(canvas);
    design = window.EpochDesigns[id]?.();
    if (!design || registry.lifecycle.some(method => typeof design[method] !== 'function')) throw Error('Invalid Dotted design contract');
    try { design.mount({ canvas, shape }); resize(); } catch (error) {
      design.dispose(); design = null; canvas.remove(); canvas = document.createElement('canvas'); stage.append(canvas);
      // A context-free calm fallback keeps Home usable on devices with WebGL disabled.
      const ctx = canvas.getContext('2d');
      design = { mount() {}, resize(s) { canvas.width = s.width; canvas.height = s.height; }, theme() {}, moment() {}, pointer() {}, reducedMotion() {}, dispose() {}, frame(f) { ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = config.look === 'light' ? '#777' : '#aaa'; ctx.globalAlpha = f.art; for (let y = 0; y < 28; y++) for (let x = 0; x < 70; x++) { ctx.beginPath(); ctx.arc(canvas.width * (.15 + x / 100), canvas.height * (.55 + y / 250) + Math.sin(x / 9) * 20, 1.5, 0, Math.PI * 2); ctx.fill(); } } };
      config.fallback = true; reduced = true; resize();
      if (!String(error.message).includes('WebGL2 unavailable')) console.error('Dotted renderer:', error.message);
    }
    mountedKey = key; design.theme(frozen?.look || config.look || 'dark'); design.reducedMotion(reduced);
    if (animation) design.moment(animation.name, animation.from, animation.to, timing());
    return true;
  }
  function render(now) {
    raf = 0;
    if (!available()) { release(); return; }
    if (paused()) { previous = 0; return; }
    if (!animation && state !== 'home') { release(); stage.hidden = true; if (content) content.style.opacity = ''; return; }
    if (!mount()) return;
    const dt = previous ? Math.min(.1, (now - previous) / 1000) : 0; previous = now;
    if (!frozen) { elapsed += dt; if (!reduced) idle += dt; }
    if (!frozen && dt > .021 && !reduced) slowFrames++; else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames > 90 && quality > .5) { quality = Math.max(.5, quality * .8); slowFrames = 0; resize(); }
    const a = animation, duration = a ? reduced ? .32 : timing()[a.name] : 1;
    const t = frozen ? frozen.t : Math.min(1, elapsed / duration), active = !!a && t < 1;
    const from = a?.from.state || state, to = a?.to.state || state;
    let art = state === 'home' ? 1 : 0, html = state === 'dashboard' ? 1 : 0, clock = art;
    if (active) {
      if (reduced) { const q = smooth(t); art = (from === 'home' ? 1 - q : 0) + (to === 'home' ? q : 0); html = to === 'dashboard' ? q : 0; clock = art; }
      else { art = a.name === 'launch' ? smooth(t / .2) : a.name === 'topage' ? 1 - smooth(t) : 1; html = to === 'dashboard' ? smooth((t - .78) / .22) : 0; clock = to === 'home' ? smooth((t - .65) / .35) : from === 'home' ? 1 - smooth(t / .18) : 0; if (to === 'dashboard') art *= 1 - html; }
    }
    if (content) content.style.opacity = String(state === 'home' ? clock : html);
    document.documentElement.dataset.dottedMotion = reduced ? 'crossfade' : 'morph';
    stage.hidden = false;
    design.pointer(reduced || frozen ? { x: 0, y: 0, strength: 0 } : { ...pointer, strength: pointer.strength * Math.exp(-Math.max(0, idle - pointerAt - .3) * 3) });
    // Wall-clock epoch milliseconds belong to scene text, never to float shader animation time.
    // §196: while a tab plays sound the minute's pulse beats every 1.25 s (every design already answers it); still when reduced
    const beat = config.sound && !reduced ? idle % 1.25 : 99;
    design.frame({ time: frozen ? t * (a ? timing()[a.name] : 0) : idle, tickAge: frozen ? 99 : Math.min(idle - tickAt, beat), t, active, from, to, art, scene, frozen: !!frozen });
    if (frozen) { canvas.getContext?.('webgl2')?.finish(); window.__frameReady = true; return; }
    if (animation && !active) { state = to; animation = null; if (state !== 'home') { release(); stage.hidden = true; return; } }
    if (!reduced || active) raf = requestAnimationFrame(render);
  }
  function wake() { if (!raf && available() && !paused() && (state === 'home' || animation)) { previous = 0; raf = requestAnimationFrame(render); } }
  function clock() {
    const now = new Date(frozen?.time ?? Date.now()), key = now.toDateString() + ':' + now.getHours() + ':' + now.getMinutes();
    if (key === minute) return; minute = key; tickAt = idle;
    const time = now.toLocaleTimeString(config.hour12 ? 'en-US' : 'en-GB', config.hour12 ? { hour: 'numeric', minute: '2-digit', hour12: true } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const date = now.toLocaleDateString(config.country === 'US' ? 'en-US' : 'en-GB', { weekday: 'short', month: 'short', day: 'numeric' }).replace(/,/g, '');
    const weather = metadata()?.weather ? (frozen ? frozen.weather === undefined ? { temp: 12, condition: 'Light rain', icon: 'rain' } : frozen.weather : config.weather) || null : null;
    scene = { time, date, weather };
    const caption = document.querySelector('[data-dotted-weather]');
    if (caption) {
      caption.hidden = weather?.temp == null;
      document.querySelector('[data-dotted-temperature]').textContent = caption.hidden ? '' : weather.temp + '°';
      document.querySelector('[data-dotted-condition]').textContent = caption.hidden ? '' : weather.condition;
    }
    for (const el of document.querySelectorAll('[data-dotted-clock]')) el.textContent = frozen ? now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : time;
    for (const el of document.querySelectorAll('[data-dotted-date]')) el.textContent = frozen ? now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : date;
    wake();
  }
  function play(name, from, to, origin = config.origin) {
    if (origin !== config.origin || !registry.moments.includes(name) || !available()) return;
    const destination = { ...to, rects: to.rects || (to.state === 'dashboard' ? rects() : []) };
    animation = { name, from: { ...from, rects: from.rects || [] }, to: destination }; elapsed = 0;
    design?.moment(name, animation.from, animation.to, timing()); wake();
  }
  function configure(value) {
    if (value.origin !== undefined && value.origin < (config.origin || 0)) return;
    config = { ...config, ...value }; reduced = config.fallback || media.matches;
    document.documentElement.dataset.homeTheme = config.theme;
    document.documentElement.dataset.themeHost = String(hosted());
    if (config.look) document.documentElement.dataset.dottedLook = frozen?.look || config.look;
    if (!available()) { if (animation) state = animation.to.state; animation = null; release(); stage.hidden = true; if (content) content.style.opacity = ''; return; }
    if (state === 'home' || animation) mount(); design?.theme(frozen?.look || config.look || 'dark'); design?.reducedMotion(reduced);
    placeClock(); minute = ''; clock(); wake();
  }
  window.EpochThemeHost = {
    configure, play, rects,
    dashboardRendered() { if (animation?.to.state === 'dashboard') { animation.to.rects = rects(); design?.moment(animation.name, animation.from, animation.to, timing()); } wake(); },
    settle(origin = config.origin) { if (origin < (config.origin || 0)) return; config.origin = origin; animation = null; elapsed = 0; if (content) content.style.opacity = ''; if (state !== 'home') { release(); stage.hidden = true; } else wake(); },
    freeze(value) {
      if (!config.testing) return false;
      if (!value) { frozen = null; release(); configure(config); return true; }
      if (!registry.designs.some(d => d.id === value.design) || !registry.moments.includes(value.moment) || !Number.isFinite(value.t) || !Number.isFinite(value.time)) return false;
      frozen = { ...value, t: Math.max(0, Math.min(1, value.t)), shape: Math.max(1, Math.min(5, Math.floor(value.shape || 1))) };
      window.__frameReady = false; release(); state = value.state === 'dash' ? 'dashboard' : 'home';
      configure({ theme: registry.bundles.find(b => b.designs?.some(d => d.id === value.design)).id, look: value.look === 'light' ? 'light' : 'dark' });
      const from = value.moment === 'launch' ? 'blank' : value.moment === 'frompage' ? 'page' : ['home', 'switch'].includes(value.moment) ? 'dashboard' : state;
      const to = ['launch', 'home'].includes(value.moment) ? 'home' : value.moment === 'topage' ? 'page' : value.moment === 'frompage' ? state : 'dashboard';
      play(value.moment, { state: from, rects: rects() }, { state: to, rects: rects() }); render(performance.now()); return true;
    },
    status: () => ({ design: frozen?.design || config.current, shape: frozen?.shape || config.shape, active: animation?.name || null, reduced, mounted: !!design, quality, frozen: !!frozen, state, fallback: !!config.fallback, paused: paused() }),
    dispose() { bodyObserver?.disconnect(); vizObserver?.disconnect(); release(); clearInterval(ticker); }
  };
  let takeover = false, watchedViz = null, vizObserver = null, bodyObserver = null;
  function syncTakeover() {
    const frame = document.getElementById('epoch-viz-home');
    if (frame !== watchedViz) {
      vizObserver?.disconnect();
      watchedViz = frame;
      if (frame && vizObserver) vizObserver.observe(frame, { attributes: true, attributeFilter: ['class'] });
    }
    const nowPaused = paused();
    if (nowPaused === takeover) return;
    takeover = nowPaused;
    if (takeover) { cancelAnimationFrame(raf); raf = 0; previous = 0; }
    else { resize(); wake(); }
  }
  if (typeof MutationObserver === 'function' && document.body) {
    vizObserver = new MutationObserver(syncTakeover);
    bodyObserver = new MutationObserver(syncTakeover);
    bodyObserver.observe(document.body, { childList: true });
    syncTakeover();
  }
  const ticker = setInterval(clock, 1000);
  media.addEventListener('change', () => { reduced = media.matches || config.fallback; design?.reducedMotion(reduced); pointer.strength = 0; wake(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !frozen) { if (animation) state = animation.to.state; animation = null; release(); if (content) content.style.opacity = ''; } else { placeClock(); minute = ''; clock(); wake(); } });
  addEventListener('resize', () => { window.EpochThemeHost.dashboardRendered(); resize(); wake(); });
  addEventListener('pointermove', event => { if (reduced || frozen || state !== 'home' || event.pointerType === 'touch') return; pointer = { x: event.clientX, y: event.clientY, strength: .6 }; pointerAt = idle; wake(); }, { passive: true });
  addEventListener('pointerleave', () => { pointer.strength = 0; });
  addEventListener('pagehide', () => window.EpochThemeHost.dispose(), { once: true });
})();
