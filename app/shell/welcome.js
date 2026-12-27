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
  let title, body, foot, next, back, starting, ready = false, attempts = 0, moving = false;
  const button = (text, action, cls = 'btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = action; return b; };
  const aiOn = () => document.documentElement.dataset.epochAi !== 'off' && !incog.on;
  function enter(value) {
    revision++; moving = false; clearTimeout(echoTimer); unecho();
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
    call(epoch.welcome.visible(true)); syncOverlay(); card.focus();
  }
  async function close(remember = true, restoreFocus = true) {
    resume.hidden = true;
    if (!mode) { card.replaceChildren(); return; }
    const token = ++revision; clearTimeout(frame); moving = true;
    for (const input of card.querySelectorAll('input')) input.value = '';
    // Restore the native page before releasing the callout that owns the example.
    await call(epoch.welcome.visible(false));
    if (token !== revision) return;
    moving = false;
    mode = ''; overlay.hidden = true; overlay.dataset.mode = '';
    // Removing all fields also discards any unsaved key before returning focus.
    card.replaceChildren();
    for (const [n, value] of inert) n.inert = value;
    inert = []; syncOverlay(); if (restoreFocus) previousFocus?.focus();
    if (remember) call(epoch.welcome.done());
  }
  function offer() {
    enter('offer'); title.textContent = 'Take a quick tour';
    foot.append(button('Not now', () => close()), button('Start tour', () => start(false), 'btn lead'));
  }
  async function choose(value) {
    const choices = [...body.querySelectorAll('[data-choice]')];
    if (choices.some(b => b.disabled)) return;
    for (const b of choices) b.disabled = true;
    const token = revision, result = await call(epoch.welcome.choose(value));
    if (revision !== token) return;
    if (!result.ok) {
      for (const b of choices) b.disabled = false;
      const notice = el('span', 'welcome-later', result.message || 'Could not save this choice');
      notice.setAttribute('role', 'alert');
      foot.replaceChildren(notice);
      choices.find(b => b.dataset.choice === value)?.focus();
      return;
    }
    if (value === 'minimal') offer(); else providers();
  }
  function showCloseChoice() {
    if (mode !== 'welcome') return;
    const b = card.querySelector('.close-button'), enabled = aiOn();
    b.replaceChildren(el('span', '', enabled ? 'Keep AI on' : 'Keep AI off'), '×');
    b.setAttribute('aria-label', enabled ? 'Close and keep AI on' : 'Close and keep AI off');
    b.setAttribute('aria-keyshortcuts', 'Escape');
    b.title = b.getAttribute('aria-label') + ' (Esc)';
  }
  function show() {
    enter('welcome'); title.textContent = 'Welcome to Epoch';
    showCloseChoice();
    const mark = el('span', 'welcome-mark'); mark.setAttribute('aria-hidden', 'true');
    title.before(mark);
    const choices = el('div', 'welcome-choices');
    for (const [id, name, text] of [['minimal', 'Minimal', 'A plain browser. No AI.'], ['ai', 'With AI', 'Chat, agents and page tools, using your own keys.']]) {
      const choice = button('', () => choose(id), 'btn welcome-choice');
      const art = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      art.setAttribute('viewBox', '0 0 160 88'); art.setAttribute('aria-hidden', 'true'); art.setAttribute('focusable', 'false');
      // Fixed original artwork, never page or model markup.
      art.innerHTML = id === 'minimal'
        ? `<rect x="28" y="12" width="104" height="64" rx="9"/><path d="M28 28h104"/><circle cx="38" cy="20" r="1"/><circle cx="44" cy="20" r="1"/><circle class="welcome-dot" cx="80" cy="52" r="9"/>`
        : `<ellipse cx="80" cy="44" rx="51" ry="24" transform="rotate(-24 80 44)"/><circle class="welcome-dot" cx="80" cy="44" r="12"/><circle class="welcome-dot" cx="124" cy="24" r="4"/><path d="M37 51v12m-6-6h12M111 65v8m-4-4h8"/>`;
      choice.dataset.choice = id;
      choice.append(art, el('strong', '', name), el('span', '', text)); choices.append(choice);
    }
    body.append(choices);
    foot.append(el('span', 'welcome-later', 'You can change this later in Settings › AI'));
    choices.firstElementChild.focus();
  }
  // The owner can use the key page, then return to the same setup rows from the bar.
  const resume = button('Set up AI', () => {}); resume.id = 'resumeAI'; resume.hidden = true;
  document.querySelector('.row1').append(resume);
  function suspend() {
    const savedMode = mode; mode = ''; overlay.hidden = true;
    for (const input of card.querySelectorAll('input')) input.value = '';
    for (const [n, value] of inert) n.inert = value;
    inert = []; resume.hidden = !aiOn(); call(epoch.welcome.visible(false)); syncOverlay();
    resume.onclick = () => {
      if (!aiOn()) { resume.hidden = true; card.replaceChildren(); return; }
      clearTimeout(echoTimer); unecho();
      previousFocus = document.activeElement; resume.hidden = true;
      inert = [...document.body.children].filter(n => n !== overlay).map(n => [n, n.inert]);
      for (const [n] of inert) n.inert = true;
      mode = savedMode; overlay.hidden = false; call(epoch.welcome.visible(true)); syncOverlay(); card.focus();
    };
  }
  async function providers() {
    enter('providers'); title.textContent = 'Set up AI';
    const token = revision, connected = new Set(), paid = new Set();
    const later = button('Set up later', () => close()), proceed = button('Continue', async () => {
      if (token !== revision || !aiOn() || proceed.disabled) return;
      if (connected.size) return start(true);
      if (!paid.size) return;
      // A checked key alone cannot switch the profile to paid use. Settings owns both the choice and the rate.
      proceed.disabled = true;
      await close(true, false);
      if (!mode && aiOn()) {
        const r = await call(epoch.settings.open('ai'));
        if (!r.ok) echo('Open Settings › AI to choose a model', 3500);
      }
    }, 'btn lead');
    const update = () => {
      proceed.disabled = !connected.size && !paid.size;
      proceed.textContent = !connected.size && paid.size ? 'Choose a paid model…' : 'Continue';
    };
    update();
    foot.append(later, proceed);
    const result = await call(epoch.ai.providers());
    if (token !== revision) return;
    if (!result.ok) { body.textContent = 'Could not load providers'; return; }
    let activeEditor;
    for (const free of [false, true]) {
      const group = el('section', 'welcome-group');
      group.append(el('h2', '', free ? 'Free' : 'Paid')); body.append(group);
      for (const p of result.presets.filter(p => p.free === free)) {
        const row = el('form', 'welcome-provider'); row.dataset.provider = p.id;
        const editor = el('div', 'welcome-key'); editor.id = 'keyFor' + p.id; editor.hidden = true;
        const needsKey = p.presetNeedsKey;
        const input = needsKey ? el('input') : null;
        const save = button(needsKey ? 'Save' : 'Connect', () => {}); save.type = 'submit';
        const status = el('output'); status.setAttribute('aria-live', 'polite'); status.id = 'checked' + p.id;
        const opener = button('', () => toggle(editor.hidden, true), 'welcome-pick');
        opener.setAttribute('aria-expanded', 'false'); opener.setAttribute('aria-controls', editor.id);
        opener.setAttribute('aria-describedby', status.id);
        const symbol = el('span', 'welcome-plus', '+'); symbol.setAttribute('aria-hidden', 'true');
        opener.append(el('span', '', p.label), symbol);
        function toggle(on, focus = false) {
          if (on && activeEditor && activeEditor !== toggle) activeEditor(false);
          if (on) activeEditor = toggle;
          else {
            if (activeEditor === toggle) activeEditor = null;
            if (input) input.value = '';
          }
          editor.hidden = !on;
          opener.setAttribute('aria-expanded', String(on));
          if (focus) (on ? input || save : opener).focus();
        }
        if (input) {
          input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false; input.maxLength = 512;
          input.placeholder = 'Paste a key'; input.setAttribute('aria-label', p.label + ' API key'); editor.append(input);
        }
        const url = p.keysUrl || p.docsUrl || p.pricingUrl;
        editor.append(save);
        if (url) {
          const link = el('a', '', p.id === 'ollama' ? 'Open docs' : 'Get a key'); link.href = url;
          link.setAttribute('aria-label', link.textContent + ' · ' + p.label);
          link.onclick = e => { e.preventDefault(); suspend(); call(epoch.tabs.new(url)); }; editor.append(link);
        }
        row.append(opener, editor, status);
        row.onsubmit = async e => {
          e.preventDefault(); if (save.disabled) return;
          if (!aiOn() || mode !== 'providers') { if (input) input.value = ''; return; }
          save.disabled = true; if (input) input.readOnly = true;
          connected.delete(p.id); paid.delete(p.id); update();
          status.textContent = 'Connecting'; status.dataset.state = '';
          const saved = input ? await call(window.EpochProviderKey.save({ keys: { set: epoch.welcome.key } }, p.id, input)) : { ok: true };
          const checked = saved.ok ? await call(epoch.welcome.check(p.id)) : saved;
          if (token !== revision) return;
          save.disabled = false; if (input) input.readOnly = false;
          if (input && saved.ok && ['api', 'timeout', 'quota'].includes(checked.error)) { // §457: the key is kept, only the check did not get through
            connected.add(p.id);
            status.textContent = 'Key saved · Not checked';
            toggle(false, editor.contains(document.activeElement));
          } else if (!checked.ok || !checked.models?.length) {
            status.dataset.state = 'error';
            status.textContent = checked.ok ? 'No chat models available' : String(checked.message || 'Could not connect').replace(/[-–—]/g, ' ');
          } else {
            const needsPaid = (checked.mode || result.mode) === 'free' && !checked.models.some(m => m.freeEligible);
            (needsPaid ? paid : connected).add(p.id);
            status.dataset.state = 'connected';
            status.textContent = needsPaid ? 'Key saved · Paid models off' : 'Connected';
            toggle(false, editor.contains(document.activeElement));
          }
          update();
        };
        group.append(row);
      }
    }
    body.scrollTop = 0;
  }
  function start(enabled) {
    enter('tour'); starting = call(epoch.welcome.route('start', true)); steps = window.EpochTour.steps(typeof enabled === 'boolean' ? enabled : aiOn()); index = 0;
    const text = el('p'); text.id = 'tourText'; body.append(text); card.setAttribute('aria-describedby', 'tourText');
    const count = el('span', 'tour-count'); count.id = 'tourCount';
    back = button('Back', () => move(-1)); back.id = 'tourBack';
    next = button('Next', () => move(1), 'btn lead'); next.id = 'tourNext';
    const skip = button('Skip', () => close()); skip.id = 'tourSkip';
    foot.append(count, skip, back, next); paint(); tick();
  }
  async function move(delta) {
    if (moving || !ready) return;
    if (delta > 0 && index === steps.length - 1) return close();
    const destination = Math.max(0, Math.min(steps.length - 1, index + delta)), token = ++revision;
    const from = steps[index].route, to = steps[destination].route;
    moving = true; next.disabled = true; back.disabled = true;
    // Keep the example's step showing until main has removed the page or its look.
    if (['shield', 'restyle'].includes(from) && to !== 'restyle') {
      const result = await call(epoch.welcome.route(to === 'shield' ? 'shield' : 'shell', true));
      if (token !== revision || mode !== 'tour') return;
      if (!result.ok) { moving = false; back.disabled = index === 0; position(); return; }
    }
    if (token !== revision || mode !== 'tour') return;
    moving = false;
    index = destination; paint();
  }
  async function quick() {
    if (moving) return;
    const token = ++revision; moving = true; next.disabled = true; back.disabled = true;
    const result = await call(epoch.welcome.route('shell', true));
    if (token !== revision || mode !== 'tour') return;
    moving = false;
    if (!result.ok) return;
    steps = window.EpochTour.steps(false); index = Math.min(index, steps.length - 1); paint();
  }
  function paint() {
    revision++; remoteRect = null; lastPoll = 0; ready = false; attempts = 0;
    const step = steps[index]; overlay.dataset.step = String(index); overlay.dataset.total = String(steps.length);
    overlay.dataset.target = step.target; overlay.dataset.route = step.route; title.textContent = step.title; $('#tourText').textContent = window.EpochShortcuts.display(step.text, epoch.platform);
    $('#tourCount').textContent = `${index + 1} / ${steps.length}`;
    back.disabled = index === 0; next.textContent = index === steps.length - 1 ? 'Finish' : 'Next';
    // AI disabled from another window: never retain steps describing unavailable actions.
    if (step.ai && !aiOn()) { quick(); return; }
    pollRoute(true);
    next.focus(); position();
  }
  async function pollRoute(navigate = false) {
    const token = revision, step = steps[index]; polling = true; lastPoll = performance.now();
    await starting;
    if (revision !== token || mode !== 'tour') { polling = false; return; }
    const r = await call(epoch.welcome.route(step.route, navigate));
    if (revision === token) {
      remoteRect = r.ok ? r.rect : null;
      ready = r.ok && r.ready === true || ++attempts >= 20;
      overlay.dataset.demoPhase = r.phase || '';
    }
    polling = false; position();
  }
  function position() {
    if (mode !== 'tour' || moving) return;
    const step = steps[index], target = document.querySelector(`[data-tour="${step.target}"]`);
    const painted = target && getComputedStyle(target);
    // §451: with side tabs the targets are in the rail, another view, so the card stays centred
    const box = step.route === 'ai' ? remoteRect : !sideTabs() && target?.getClientRects().length && painted.visibility !== 'hidden' && painted.opacity !== '0' ? target.getBoundingClientRect() : null;
    const layout = window.EpochTourLayout.place(ready ? box : null, card.offsetWidth, card.offsetHeight, innerWidth, innerHeight, step.placement);
    overlay.dataset.centered = String(!layout.visible); overlay.dataset.ready = String(ready);
    next.disabled = !ready; spot.hidden = !layout.visible;
    if (layout.visible) Object.assign(spot.style, { left:`${Math.max(0,box.x - 4)}px`, top:`${Math.max(0,box.y - 4)}px`, width:`${Math.min(box.width + 8, innerWidth)}px`, height:`${Math.min(box.height + 8, innerHeight)}px` });
    card.style.left = `${layout.x}px`; card.style.top = `${layout.y}px`;
  }
  function tick() {
    if (mode !== 'tour') return;
    if (!aiOn() && steps.some(s => s.ai)) quick();
    if (!moving && !polling && performance.now() - lastPoll > 150 && (!ready || steps[index]?.route !== 'shell')) pollRoute();
    position(); frame = setTimeout(tick, 150);
  }
  // Capture before shell handlers. Focus and all pointer interaction stay inside the modal.
  document.addEventListener('keydown', e => {
    if (!mode) return;
    e.stopImmediatePropagation();
    if (mode === 'welcome') {
      const choices = [...card.querySelectorAll('[data-choice]')], i = choices.indexOf(document.activeElement);
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
        choices[i < 0 ? (delta > 0 ? 0 : choices.length - 1) : (i + delta + choices.length) % choices.length]?.focus();
      }
      if (e.key === 'Enter' && i >= 0) { e.preventDefault(); choices[i].click(); }
    }
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      const editable = mode === 'providers' && card.querySelector('.welcome-pick[aria-expanded=true]');
      if (editable) editable.click(); else close();
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const nodes = [...card.querySelectorAll('button,a,input')].filter(n => !n.disabled && n.getClientRects().length);
      const i = nodes.indexOf(document.activeElement), delta = e.shiftKey ? -1 : 1;
      nodes[(i + delta + nodes.length) % nodes.length]?.focus();
    }
  }, true);
  document.addEventListener('focusin', e => { if (mode && !card.contains(e.target)) card.focus(); }, true);
  new MutationObserver(() => {
    showCloseChoice();
    if (!aiOn()) {
      resume.hidden = true;
      if (mode === 'providers') offer();
      else if (!mode) card.replaceChildren();
    }
  }).observe(document.documentElement, { attributes:true, attributeFilter:['data-epoch-ai'] });
  addEventListener('resize', position);
  addEventListener('scroll', position, true);
  window.epochWelcome = { show, start, close, active: () => !!mode, sheetOpen: () => !!mode && mode !== 'tour', tourOpen: () => mode === 'tour' };
})();
