// The pane is HTML chrome; main places one sandboxed ghost view over its content rectangle.
'use strict';
window.EpochChatViewer = { install({ api, dock, status }) {
  if (dock || !api.viewer) return { bind() { return true; }, hasDocs: () => false };
  const node = (tag, id, label) => { const e = document.createElement(tag); if (id) e.id = id; if (label) e.setAttribute('aria-label', label); return e; };
  const workspace = node('div', 'chatWorkspace'), app = document.getElementById('app');
  app.before(workspace); workspace.append(app);
  const divider = node('div', 'viewerResize', 'Viewer width'); divider.tabIndex = 0;
  divider.setAttribute('role', 'separator'); divider.setAttribute('aria-orientation', 'vertical'); divider.setAttribute('aria-valuemin', '25'); divider.setAttribute('aria-valuemax', '75');
  const pane = node('section', 'chatViewer', 'Browser viewer'), strip = node('div', 'viewerTabs', 'Viewer pages'); strip.setAttribute('role', 'tablist');
  const chrome = node('div', 'viewerChrome'), address = node('input', 'viewerAddress', 'Page address'); address.readOnly = true; address.className = 'field mono';
  const content = node('div', 'viewerContent', 'Page'); content.tabIndex = 0;
  pane.append(strip, chrome, content); workspace.append(divider, pane);
  const toggle = node('button', 'viewerToggle', 'Show viewer'); toggle.type = 'button'; toggle.className = 'btn small quiet'; toggle.textContent = 'Viewer'; toggle.hidden = true; toggle.setAttribute('aria-controls', 'chatViewer');
  document.getElementById('newTop').before(toggle);
  let chatId = null, data = { pages: [], open: false, active: null, ratio: .5 }, timer, dragging = false, lastLayout = '', tasks, binding = false;
  const hosts = new Map(), hostedId = p => p?.docId || p?.drawId; // a note or a board (161): shown by this page, not by a web view
  const request = async value => {
    const active = data.pages.find(p => p.id === value.id);
    if (hostedId(active) && ['close', 'promote'].includes(value.action) && await hosts.get(hostedId(active))?.editor.flush() === false) return { ok: false };

    const r = await api.viewer({ chatId, ...value });
    if (!r.ok) status(r.message || 'Viewer action failed', true);
    return r;
  };
  const control = (id, label, text, action) => {
    const b = node('button', id, label); b.type = 'button'; b.className = 'btn small quiet'; b.textContent = text; b.title = label;
    b.onclick = () => request({ action, id: data.active }); chrome.append(b); return b;
  };
  const back = control('viewerBack', 'Back', '←', 'back'), forward = control('viewerForward', 'Forward', '→', 'forward');
  chrome.append(address); control('viewerPromote', 'Open as tab', 'Open as tab', 'promote'); control('viewerClose', 'Close page', '×', 'close');
  function ratio(value) {
    data.ratio = Math.min(.75, Math.max(.25, value));
    workspace.style.setProperty('--viewer-chat', (data.ratio * 100) + '%');
    divider.setAttribute('aria-valuenow', String(Math.round(data.ratio * 100)));
    divider.setAttribute('aria-valuetext', Math.round(data.ratio * 100) + '% chat'); report();
  }
  function report() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!chatId) return;
      const open = data.open && !!data.pages.length && !dragging && !hostedId(data.pages.find(p => p.id === data.active)); // main decides visibility (active tab, minimized, panels); document.hidden also covers occluded or hidden windows
      const b = content.getBoundingClientRect();
      const rect = open && b.width >= 1 && b.height >= 1 ? { x: Math.ceil(b.x), y: Math.ceil(b.y), width: Math.floor(b.right) - Math.ceil(b.x), height: Math.floor(b.bottom) - Math.ceil(b.y) } : null;
      const value = { chatId, action: 'layout', open: data.open, rect };
      const key = JSON.stringify(value);
      if (key !== lastLayout) { lastLayout = key; api.viewer(value).then(r => { if (!r.ok) lastLayout = ''; }); }
    }, 0);
  }
  function paint(next) {
    data = next;
    const open = !!data.open && !!data.pages.length;
    const changed = document.body.classList.contains('viewer-open') !== open;
    document.body.classList.toggle('viewer-open', open);
    if (changed) dispatchEvent(new Event('resize')); divider.hidden = pane.hidden = !open;
    toggle.hidden = !data.pages.length; toggle.setAttribute('aria-expanded', String(open)); toggle.setAttribute('aria-label', open ? 'Hide viewer' : 'Show viewer');
    ratio(data.ratio || .5);
    const focused = strip.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    strip.replaceChildren();
    for (const p of data.pages) {
      const wrap = node('div'); wrap.className = 'viewer-tabwrap'; wrap.setAttribute('role', 'presentation'); wrap.classList.toggle('active', p.id === data.active);
      const tab = node('button', '', p.title); tab.type = 'button'; tab.className = 'viewer-tab'; tab.dataset.id = String(p.id); tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(p.id === data.active)); tab.tabIndex = p.id === data.active ? 0 : -1;
      const dot = node('span'); dot.className = 'viewer-dot'; dot.setAttribute('aria-hidden', 'true');
      const working = p.driving && (tasks && p.ghostId ? tasks.some(t => t.state === 'running' && t.ghosts?.includes(p.ghostId)) : p.working);
      tab.classList.toggle('working', !!working);
      if (p.favicon && /^data:image\/png;base64,/.test(p.favicon)) { const img = node('img'); img.alt = ''; img.src = p.favicon; img.width = img.height = 14; tab.append(img); } else tab.append(dot);
      const title = node('span'); title.textContent = p.title; tab.append(title);
      tab.onclick = () => request({ action: 'select', id: p.id });
      const close = node('button', '', 'Close ' + p.title); close.type = 'button'; close.className = 'viewer-tab-close'; close.tabIndex = -1; close.textContent = '×'; close.title = 'Close';
      close.onclick = () => request({ action: 'close', id: p.id });
      wrap.append(tab, close); strip.append(wrap);
    }
    strip.querySelector('.viewer-tabwrap.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // many pages scroll; the shown one stays in view
    if (focused) (strip.querySelector(`[data-id="${focused}"]`) || strip.querySelector('[aria-selected=true]'))?.focus({ preventScroll: true });
    const active = data.pages.find(p => p.id === data.active);
    for (const host of hosts.values()) host.root.hidden = true;
    if (active?.docId && window.epochDocs) {
      let host = hosts.get(active.docId);
      if (!host) { const root = node('div'); content.append(root); const editor = window.EpochDocs.mount(root, window.epochDocs, { open: id => api.openLink('epoch://docs/' + id, chatId), removed: () => api.viewer({ chatId, action: 'close', id: active.id }) }); host = { root, editor }; hosts.set(active.docId, host); editor.load(active.docId); }
      host.root.hidden = false;
    }
    if (active?.drawId && window.epochDraw && window.EpochDrawBoard) { // 161: the whiteboard the model is drawing on
      let host = hosts.get(active.drawId);
      if (!host) {
        const root = node('div'); root.className = 'viewer-board'; content.append(root);
        const ready = window.EpochDrawBoard.mount(root, window.epochDraw, active.drawId).catch(() => null);
        host = { root, editor: { flush: async () => (await ready)?.flush() ?? true, dispose: async () => { const board = await ready, ok = board ? await board.dispose() : true; if (ok) root.remove(); return ok; } } };
        hosts.set(active.drawId, host);
      }
      host.root.hidden = false;
    }
    for (const [id, host] of hosts) if (!data.pages.some(p => hostedId(p) === id)) { host.editor.dispose().then(ok => { if (ok) hosts.delete(id); }); }
    content.tabIndex = hostedId(active) ? -1 : 0; back.hidden = forward.hidden = !!hostedId(active);
    address.value = active?.url || ''; back.disabled = !active?.back; forward.disabled = !active?.forward;
    if (next.focusToggle) toggle.focus();
    report();
  }
  content.onfocus = () => { if (!hostedId(data.pages.find(p => p.id === data.active))) request({ action: 'focus', id: data.active }); };
  toggle.onclick = () => { data.open = !data.open; paint(data); };
  strip.onkeydown = e => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && document.activeElement?.dataset.id) { e.preventDefault(); request({ action: 'close', id: Number(document.activeElement.dataset.id) }); return; }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault(); const rows = [...strip.querySelectorAll('[role=tab]')], i = rows.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + rows.length) % rows.length;
    rows[next]?.focus(); rows[next]?.click();
  };
  // The viewer's Escape never reaches chat's document handler, which cancels a running turn.
  pane.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); data.open = false; paint(data); toggle.focus(); } };
  let startRatio, pointerId;
  const finishDrag = save => { if (!dragging) return; dragging = false; if (divider.hasPointerCapture(pointerId)) divider.releasePointerCapture(pointerId); document.body.classList.remove('viewer-dragging'); if (!save) ratio(startRatio); else request({ action: 'ratio', ratio: data.ratio }); report(); };
  divider.onpointerdown = e => { if (e.button !== 0 || dragging) return; e.preventDefault(); dragging = true; pointerId = e.pointerId; startRatio = data.ratio; divider.setPointerCapture(e.pointerId); document.body.classList.add('viewer-dragging'); report(); };
  divider.onpointermove = e => { if (dragging && e.pointerId === pointerId) ratio((e.clientX - workspace.getBoundingClientRect().x) / workspace.clientWidth); };
  divider.onpointerup = () => finishDrag(true); divider.onpointercancel = () => finishDrag(false); divider.onlostpointercapture = () => finishDrag(true); addEventListener('blur', () => finishDrag(false));
  divider.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finishDrag(false); toggle.focus(); return; }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault(); ratio(e.key === 'Home' ? .25 : e.key === 'End' ? .75 : data.ratio + (e.key === 'ArrowLeft' ? -.02 : .02)); request({ action: 'ratio', ratio: data.ratio });
  };
  strip.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && strip.scrollWidth > strip.clientWidth) { e.preventDefault(); strip.scrollLeft += e.deltaY; } }, { passive: false });
  new ResizeObserver(report).observe(content);
  addEventListener('resize', report); addEventListener('scroll', report, true);
  // Grid/sidebar motion changes the content rect between resize notifications too; native placement follows each timer tick.
  let tracking;
  workspace.addEventListener('transitionrun', () => { if (!tracking) tracking = setInterval(report, 16); });
  const stopTracking = () => { clearInterval(tracking); tracking = null; report(); };
  workspace.addEventListener('transitionend', stopTracking); workspace.addEventListener('transitioncancel', stopTracking);
  api.on('chat:viewer-update', next => { if (next.chatId === chatId) paint(next); });
  api.on('takeover:update', next => { tasks = next.tasks; paint(data); });
  pane.hidden = divider.hidden = true;
  return {
    hasDocs: () => !!hosts.size,
    async bind(id) {
      if (binding) return false;
      if (id === chatId) return true;
      binding = true;
      try {
        if (hosts.size && !await window.EpochDocs.leave()) return false;
        const r = await api.viewer({ chatId: id, action: 'bind' });
        if (!r.ok) { status(r.message || 'Viewer action failed', true); return false; }
        for (const host of hosts.values()) if (!await host.editor.dispose()) return false;
        hosts.clear(); chatId = id; lastLayout = '';
        paint(r); return true;
      } finally { binding = false; window.EpochDocs?.resume(); }
    }
  };
} };
