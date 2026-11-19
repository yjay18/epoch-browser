// Trusted welcome sheets and optional spotlight. The tour only navigates and points.
'use strict';
(() => {
  if (new URLSearchParams(location.search).get('surface') || isRail || isSplit) return;
  const overlay = el('div'); overlay.id = 'welcomeOverlay'; overlay.hidden = true;
  const spot = el('div'); spot.id = 'welcomeSpot'; spot.hidden = true; spot.setAttribute('aria-hidden', 'true');
  const card = el('section'); card.id = 'welcomeCard'; card.tabIndex = -1;
  card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-labelledby', 'welcomeTitle');
  overlay.append(spot, card); document.body.append(overlay);
  let mode = '', steps = [], index = 0, previousFocus, inert = [], frame = 0, revision = 0, remoteRect = null, lastPoll = 0, polling = false;
  let title, body, foot, next, back;
  const button = (text, action, cls = 'btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = action; return b; };
  const aiOn = () => document.documentElement.dataset.dotAi !== 'off' && !incog.on;
  function enter(value) {
    revision++; clearTimeout(echoTimer); unecho();
    if (!mode) {
      previousFocus = document.activeElement;
      inert = [...document.body.children].filter(n => n !== overlay).map(n => [n, n.inert]);
      for (const [n] of inert) n.inert = true;
      closeMenu(); closeSuggest();
    }
    resume.hidden = true; mode = value; overlay.hidden = false; overlay.className = value === 'tour' ? 'tour' : 'sheet';
    overlay.dataset.mode = value; spot.hidden = true; remoteRect = null;
    clearTimeout(frame);
    card.replaceChildren(); card.removeAttribute('style'); card.removeAttribute('aria-describedby');
    const header = el('header'); title = el('h1'); title.id = 'welcomeTitle';
    const closeButton = button('×', () => close()); closeButton.className = 'close-button'; closeButton.setAttribute('aria-label', 'Close');
    header.append(title, closeButton); body = el('div'); body.id = 'welcomeBody'; foot = el('footer'); card.append(header, body, foot);
    call(dot.welcome.visible(true)); syncOverlay(); card.focus();
  }
  async function close(remember = true, restoreFocus = true) {
    resume.hidden = true;
    if (!mode) { card.replaceChildren(); return; }
    revision++; mode = ''; overlay.hidden = true; overlay.dataset.mode = ''; clearTimeout(frame);
    // Removing all fields also discards any unsaved key before returning focus.
    card.replaceChildren();
    for (const [n, value] of inert) n.inert = value;
    inert = []; await call(dot.welcome.visible(false)); syncOverlay(); if (restoreFocus) previousFocus?.focus();
    if (remember) call(dot.welcome.done());
  }
  function offer() {
    enter('offer'); title.textContent = 'Take a quick tour';
    foot.append(button('Not now', () => close()), button('Start tour', () => start(false), 'btn lead'));
  }
  async function choose(value) {
    const token = revision, result = await call(dot.welcome.choose(value));
    if (revision !== token) return;
    if (!result.ok) { body.textContent = 'Could not save this choice'; return; }
    if (value === 'minimal') offer(); else providers();
  }
  function show() {
    enter('welcome'); title.textContent = 'Welcome to Dot';
    const choices = el('div', 'welcome-choices');
    for (const [id, name, text] of [['minimal', 'Minimal', 'A plain browser. No AI.'], ['ai', 'With AI', 'Chat, agents and page tools, using your own keys.']]) {
      const choice = button('', () => choose(id), id === 'ai' ? 'btn lead' : 'btn');
      choice.dataset.choice = id; choice.append(el('strong', '', name), el('span', '', text)); choices.append(choice);
    }
    body.append(choices);
  }
  // The owner can use the key page, then return to the same setup rows from the bar.
  const resume = button('Set up AI', () => {}); resume.id = 'resumeAI'; resume.hidden = true;
  document.querySelector('.row1').append(resume);
  function suspend() {
    const savedMode = mode; mode = ''; overlay.hidden = true;
    for (const input of card.querySelectorAll('input')) input.value = '';
    for (const [n, value] of inert) n.inert = value;
    inert = []; resume.hidden = !aiOn(); call(dot.welcome.visible(false)); syncOverlay();
    resume.onclick = () => {
      if (!aiOn()) { resume.hidden = true; card.replaceChildren(); return; }
      clearTimeout(echoTimer); unecho();
      previousFocus = document.activeElement; resume.hidden = true;
      inert = [...document.body.children].filter(n => n !== overlay).map(n => [n, n.inert]);
      for (const [n] of inert) n.inert = true;
      mode = savedMode; overlay.hidden = false; call(dot.welcome.visible(true)); syncOverlay(); card.focus();
    };
  }
  async function providers() {
    enter('providers'); title.textContent = 'Set up AI';
    const token = revision, connected = new Set();
    const later = button('Set up later', start), proceed = button('Continue', start, 'btn lead'); proceed.disabled = true;
    foot.append(later, proceed);
    const result = await call(dot.ai.providers());
    if (token !== revision) return;
    if (!result.ok) { body.textContent = 'Could not load providers'; return; }
    for (const free of [true, false]) {
      const group = el('section', 'welcome-group');
      group.append(el('h2', '', free ? 'Free' : 'Paid')); body.append(group);
      for (const p of result.presets.filter(p => p.free === free)) {
        const row = el('form', 'welcome-provider'); row.dataset.provider = p.id;
        row.append(el('span', '', p.label));
        const url = p.keysUrl || p.docsUrl || p.pricingUrl;
        if (url) {
          const link = el('a', '', p.id === 'ollama' ? 'Open docs' : 'Get a key'); link.href = url;
          link.onclick = e => { e.preventDefault(); suspend(); call(dot.tabs.new(url)); }; row.append(link);
        } else row.append(el('span'));
        const needsKey = p.presetNeedsKey;
        const input = needsKey ? el('input') : null;
        if (input) {
          input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false; input.maxLength = 512;
          input.placeholder = 'Paste a key'; input.setAttribute('aria-label', p.label + ' API key'); row.append(input);
        } else row.append(el('span'));
        const save = button(needsKey ? 'Save' : 'Connect', () => {}); save.type = 'submit';
        const status = el('output'); status.setAttribute('aria-live', 'polite'); row.append(save, status);
        row.onsubmit = async e => {
          e.preventDefault(); if (save.disabled) return;
          if (!aiOn() || mode !== 'providers') { if (input) input.value = ''; return; }
          save.disabled = true; connected.delete(p.id); proceed.disabled = !connected.size;
          status.textContent = 'Connecting'; status.dataset.state = '';
          const saved = input ? await call(window.DotProviderKey.save({ keys: { set: dot.welcome.key } }, p.id, input)) : { ok: true };
          const checked = saved.ok ? await call(dot.welcome.check(p.id)) : saved;
          if (token !== revision) return;
          save.disabled = false; status.dataset.state = checked.ok ? 'connected' : 'error';
          // Provider errors already redact credentials in providers.js. Plain text only.
          status.textContent = checked.ok ? 'Connected' : String(checked.message || 'Could not connect').replace(/[-–—]/g, ' ');
          if (checked.ok) connected.add(p.id);
          proceed.disabled = !connected.size;
        };
        group.append(row);
      }
    }
    body.scrollTop = 0;
  }
  function start(enabled) {
    enter('tour'); steps = window.DotTour.steps(typeof enabled === 'boolean' ? enabled : aiOn()); index = 0;
    const text = el('p'); text.id = 'tourText'; body.append(text); card.setAttribute('aria-describedby', 'tourText');
    const count = el('span', 'tour-count'); count.id = 'tourCount';
    back = button('Back', () => move(-1)); back.id = 'tourBack';
    next = button('Next', () => move(1), 'btn lead'); next.id = 'tourNext';
    const skip = button('Skip', () => close()); skip.id = 'tourSkip';
    foot.append(count, skip, back, next); paint(); tick();
  }
  function move(delta) {
    if (delta > 0 && index === steps.length - 1) return close();
    index = Math.max(0, Math.min(steps.length - 1, index + delta)); paint();
  }
  function paint() {
    revision++; remoteRect = null; lastPoll = 0;
    const step = steps[index]; overlay.dataset.step = String(index); overlay.dataset.total = String(steps.length);
    overlay.dataset.target = step.target; title.textContent = step.title; $('#tourText').textContent = step.text;
    $('#tourCount').textContent = `${index + 1} / ${steps.length}`;
    back.disabled = index === 0; next.textContent = index === steps.length - 1 ? 'Finish' : 'Next';
    // AI disabled from another window: never retain steps describing unavailable actions.
    if (step.ai && !aiOn()) { steps = window.DotTour.steps(false); index = steps.length - 1; return paint(); }
    if (step.route === 'ai') pollRoute(true); else call(dot.welcome.route('shell'));
    next.focus(); position();
  }
  async function pollRoute(navigate = false) {
    const token = revision; polling = true; lastPoll = performance.now();
    const r = await call(dot.welcome.route('ai', navigate));
    if (revision === token) remoteRect = r.ok ? r.rect : null;
    polling = false;
  }
  function position() {
    if (mode !== 'tour') return;
    const step = steps[index], target = document.querySelector(`[data-tour="${step.target}"]`);
    const painted = target && getComputedStyle(target);
    const box = step.route === 'ai' ? remoteRect : target?.getClientRects().length && painted.visibility !== 'hidden' && painted.opacity !== '0' ? target.getBoundingClientRect() : null;
    const vw = innerWidth, vh = innerHeight, w = card.offsetWidth, h = card.offsetHeight, gap = 14, pad = 16;
    const visible = box && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 && box.x + box.width <= vw && box.y + box.height <= vh;
    overlay.dataset.centered = String(!visible);
    let x = (vw - w) / 2, y = (vh - h) / 2;
    spot.hidden = !visible;
    if (visible) {
      Object.assign(spot.style, { left: `${box.x - 4}px`, top: `${box.y - 4}px`, width: `${box.width + 8}px`, height: `${box.height + 8}px` });
      const places = {
        bottom: [box.x, box.y + box.height + gap], top: [box.x, box.y - h - gap],
        right: [box.x + box.width + gap, box.y], left: [box.x - w - gap, box.y]
      };
      const order = [step.placement, ...Object.keys(places).filter(p => p !== step.placement)];
      const fit = order.map(p => places[p]).find(([a,b]) => a >= pad && b >= pad && a + w <= vw - pad && b + h <= vh - pad);
      if (fit) [x,y] = fit;
      else { overlay.dataset.centered = 'true'; spot.hidden = true; }
    }
    card.style.left = `${Math.max(pad, Math.min(x, vw - w - pad))}px`;
    card.style.top = `${Math.max(pad, Math.min(y, vh - h - pad))}px`;
  }
  function tick() {
    if (mode !== 'tour') return;
    if (!aiOn() && steps.some(s => s.ai)) { steps = window.DotTour.steps(false); index = Math.min(index, steps.length - 1); paint(); }
    if (steps[index]?.route === 'ai' && !polling && performance.now() - lastPoll > 300) pollRoute();
    position(); frame = setTimeout(tick, 150);
  }
  // Capture before shell handlers. Focus and all pointer interaction stay inside the modal.
  document.addEventListener('keydown', e => {
    if (!mode) return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      e.preventDefault();
      const nodes = [...card.querySelectorAll('button,a,input')].filter(n => !n.disabled && n.getClientRects().length);
      const i = nodes.indexOf(document.activeElement), delta = e.shiftKey ? -1 : 1;
      nodes[(i + delta + nodes.length) % nodes.length]?.focus();
    }
  }, true);
  document.addEventListener('focusin', e => { if (mode && !card.contains(e.target)) card.focus(); }, true);
  new MutationObserver(() => { if (!aiOn()) { resume.hidden = true; if (mode === 'providers') offer(); else if (!mode) card.replaceChildren(); } }).observe(document.documentElement, { attributes:true, attributeFilter:['data-dot-ai'] });
  addEventListener('resize', position);
  addEventListener('scroll', position, true);
  window.dotWelcome = { show, start, close, active: () => !!mode, sheetOpen: () => !!mode && mode !== 'tour', tourOpen: () => mode === 'tour' };
})();
