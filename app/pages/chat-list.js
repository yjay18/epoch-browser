// Full-tab list preferences and the history row menu; docked history remains a temporary drawer.
'use strict';
window.EpochChatList = { install({ api, dock, rename, remove, status }) {
  const $ = id => document.getElementById(id), side = $('side'), handle = $('chatListResize'), trigger = $('sideBtn');
  const docked = () => dock || document.body.classList.contains('dock');
  const overlay = () => docked() || innerWidth <= 760 || document.body.classList.contains('viewer-open');
  let prefs = { width: 252, open: true }, shortcut = false, dragging = null, activeMenu = null;
  const glyph = (node, name) => { node.innerHTML = window.epochPanelPresets.symbol(name, 'currentColor'); };
  const isOpen = () => overlay() ? document.body.classList.contains('side-open') : !document.body.classList.contains('chat-list-hidden');
  function paint() {
    document.documentElement.style.setProperty('--side', prefs.width + 'px');
    document.body.classList.toggle('chat-list-hidden', !prefs.open);
    trigger.setAttribute('aria-expanded', String(isOpen()));
    side.inert = !isOpen(); side.setAttribute('aria-hidden', String(!isOpen()));
    handle.setAttribute('aria-valuenow', String(prefs.width));
  }
  async function save() {
    const r = await api.layout({ ...prefs }).catch(() => ({ ok: false }));
    if (!r.ok) status(r.message || 'Could not save chat layout', true);
  }
  function closeMenu(focus = false) {
    if (!activeMenu) return;
    const { menu, button } = activeMenu; menu.hidden = true; button.setAttribute('aria-expanded', 'false');
    activeMenu = null; if (focus && button.isConnected) button.focus();
  }
  function setOpen(open, persist = true) {
    closeMenu();
    if (!open && side.contains(document.activeElement)) trigger.focus();
    if (overlay()) document.body.classList.toggle('side-open', open);
    if (!docked() && persist) { prefs.open = open; save(); }
    paint();
  }
  function width(value, persist = false) {
    prefs.width = Math.max(200, Math.min(420, Math.round(value))); paint();
    if (persist && !docked()) save();
  }
  function endDrag(e) {
    if (!dragging || e?.pointerId != null && e.pointerId !== dragging.id) return;
    const id = dragging.id; dragging = null; document.body.classList.remove('chat-list-dragging');
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    if (!docked()) save();
  }
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); closeMenu(); dragging = { id: e.pointerId, x: e.clientX, width: prefs.width };
    handle.setPointerCapture(e.pointerId); document.body.classList.add('chat-list-dragging'); handle.focus();
  });
  handle.addEventListener('pointermove', e => { if (dragging?.id === e.pointerId) width(dragging.width + e.clientX - dragging.x); });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(event, endDrag);
  window.addEventListener('blur', endDrag);
  handle.addEventListener('dblclick', () => width(252, true));
  handle.addEventListener('keydown', e => {
    const target = { ArrowLeft: prefs.width - 20, ArrowRight: prefs.width + 20, Home: 252, End: 420 }[e.key];
    if (target !== undefined) { e.preventDefault(); width(target, true); }
    if (e.key === 'Escape') { e.stopPropagation(); endDrag(); trigger.focus(); }
  });
  trigger.addEventListener('click', () => setOpen(!isOpen()));
  window.addEventListener('resize', () => { endDrag(); closeMenu(); paint(); });
  document.addEventListener('pointerdown', e => { if (activeMenu && !activeMenu.menu.contains(e.target) && !activeMenu.button.contains(e.target)) closeMenu(); }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && activeMenu) { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(true); }
    else if (shortcut && !e.shiftKey && (e.metaKey || e.ctrlKey) && e.altKey && (e.code === 'KeyS' || e.key.toLowerCase() === 's')) { e.preventDefault(); setOpen(!isOpen()); }
  }, true);
  $('chats').addEventListener('scroll', () => closeMenu());
  $('chats').addEventListener('keydown', e => {
    if (!e.target.matches('.item,.chat-more')) return;
    const rows = [...$('chats').querySelectorAll('.item')], i = rows.indexOf(e.target.closest('li').querySelector('.item'));
    const next = { ArrowDown: rows[(i + 1) % rows.length], ArrowUp: rows[(i + rows.length - 1) % rows.length], Home: rows[0], End: rows.at(-1) }[e.key];
    if (next) { e.preventDefault(); next.focus(); }
    if (e.key === 'ArrowRight') { e.preventDefault(); e.target.closest('li').querySelector('.chat-more').click(); }
  });
  function rowMenu(li, chat) {
    const button = document.createElement('button'), menu = document.createElement('div');
    button.type = 'button'; button.className = 'icon chat-more'; button.setAttribute('aria-label', 'More for ' + chat.title);
    button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-expanded', 'false'); glyph(button, 'chat-more');
    menu.className = 'chat-row-menu epoch-floating'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', chat.title); menu.hidden = true;
    menu.id = 'chat-menu-' + chat.id; button.setAttribute('aria-controls', menu.id);
    const ren = document.createElement('button'), del = document.createElement('button');
    for (const [b, text] of [[ren, 'Rename'], [del, 'Delete']]) { b.type = 'button'; b.textContent = text; b.setAttribute('role', 'menuitem'); menu.append(b); }
    ren.onclick = () => { closeMenu(); rename(li, chat); };
    let reset;
    del.onclick = async () => {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Delete?'; reset = setTimeout(() => { del.dataset.armed = ''; del.textContent = 'Delete'; }, 3000); return; }
      del.disabled = true; clearTimeout(reset);
      if (await remove(chat)) closeMenu(); else del.disabled = false;
    };
    button.onclick = e => {
      e.stopPropagation(); const open = menu.hidden; closeMenu(); if (!open) return;
      clearTimeout(reset); del.textContent = 'Delete'; del.dataset.armed = ''; del.disabled = false;
      menu.hidden = false; button.setAttribute('aria-expanded', 'true'); activeMenu = { menu, button };
      const r = button.getBoundingClientRect(), m = { width: menu.offsetWidth, height: menu.offsetHeight };
      menu.style.left = Math.max(8, Math.min(innerWidth - m.width - 8, r.right - m.width)) + 'px';
      menu.style.top = Math.max(8, Math.min(innerHeight - m.height - 8, r.bottom + 4)) + 'px';
      menu.style.transformOrigin = `${r.right - parseFloat(menu.style.left)}px ${r.top - parseFloat(menu.style.top)}px`;
      ren.focus();
    };
    button.addEventListener('keydown', e => { if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); button.click(); } });
    menu.addEventListener('keydown', e => {
      const items = [ren, del], i = items.indexOf(document.activeElement);
      const next = { ArrowDown: items[(i + 1) % 2], ArrowUp: items[(i + 1) % 2], Home: ren, End: del }[e.key];
      if (next) { e.preventDefault(); next.focus(); }
    });
    menu.addEventListener('focusout', e => { if (e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== button) closeMenu(); });
    li.append(button); document.body.append(menu);
  }
  const clear = () => { closeMenu(); document.querySelectorAll('.chat-row-menu').forEach(menu => menu.remove()); };
  const ready = api.layout().then(r => {
    if (!r.ok) return;
    prefs = r.value; shortcut = r.shortcut; window.epochPanelPresets.addMasks(r.symbols);
    glyph($('new'), 'chat-add'); glyph(trigger, 'chat-list');
    for (const button of $('chats').querySelectorAll('.chat-more')) glyph(button, 'chat-more');
    if (!docked() && overlay()) document.body.classList.toggle('side-open', prefs.open);
    if (shortcut) trigger.setAttribute('aria-keyshortcuts', 'Meta+Alt+S'); paint();
  }).catch(() => status('Could not load chat layout', true));
  paint();
  return { ready, rowMenu, clear, closeMenu, isOpen, setOpen, width, closeDrawer: () => { if (overlay()) setOpen(false, false); } };
} };
