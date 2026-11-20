// Trusted shell sheet for Send feedback (ARCHITECTURE.md §245).
'use strict';
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get('surface') || isRail || isSplit) return;
  const api = window.dot?.feedback;
  if (!api) return;

  const root = document.createElement('div');
  root.id = 'feedbackOverlay';
  root.className = 'sheet';
  root.hidden = true;
  root.dataset.ready = 'false';

  const card = document.createElement('section');
  card.id = 'feedbackCard';
  card.className = 'feedback-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'feedbackTitle');
  card.tabIndex = -1;

  const title = document.createElement('h1');
  title.id = 'feedbackTitle';
  title.textContent = 'Send feedback';

  const note = document.createElement('textarea');
  note.id = 'feedbackNote';
  note.className = 'feedback-note';
  note.maxLength = 5000;
  note.required = true;
  note.setAttribute('aria-label', 'Send feedback');

  const switches = document.createElement('div');
  switches.id = 'feedbackSwitches';
  switches.className = 'feedback-switches';

  const shotRow = document.createElement('label');
  shotRow.id = 'feedbackScreenshotRow';
  shotRow.className = 'feedback-switch';
  const shotText = document.createElement('span');
  shotText.textContent = 'Screenshot';
  const shotToggle = document.createElement('input');
  shotToggle.id = 'feedbackScreenshot';
  shotToggle.type = 'checkbox';
  shotToggle.setAttribute('role', 'switch');
  shotRow.append(shotText, shotToggle);

  const thumbWrap = document.createElement('div');
  thumbWrap.id = 'feedbackThumbWrap';
  thumbWrap.className = 'feedback-thumb-wrap';
  thumbWrap.hidden = true;
  const thumb = document.createElement('img');
  thumb.id = 'feedbackThumb';
  thumb.alt = 'Screenshot';
  thumbWrap.append(thumb);

  const addrRow = document.createElement('label');
  addrRow.id = 'feedbackAddressRow';
  addrRow.className = 'feedback-switch';
  const addrText = document.createElement('span');
  addrText.textContent = 'Page address';
  const addrToggle = document.createElement('input');
  addrToggle.id = 'feedbackAddress';
  addrToggle.type = 'checkbox';
  addrToggle.setAttribute('role', 'switch');
  addrRow.append(addrText, addrToggle);

  switches.append(shotRow, thumbWrap, addrRow);

  const meta = document.createElement('p');
  meta.id = 'feedbackMeta';
  meta.className = 'feedback-meta';

  const footer = document.createElement('footer');
  footer.className = 'feedback-footer';
  const status = document.createElement('p');
  status.id = 'feedbackStatus';
  status.className = 'feedback-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.id = 'feedbackCancel';
  cancelBtn.className = 'btn';
  cancelBtn.textContent = 'Cancel';
  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.id = 'feedbackSend';
  sendBtn.className = 'btn lead';
  sendBtn.textContent = 'Send';
  sendBtn.disabled = true;
  footer.append(status, cancelBtn, sendBtn);

  card.append(title, note, switches, meta, footer);
  root.append(card);
  document.body.append(root);

  let sending = false;
  let closeTimer = null;
  let openSeq = 0;
  let savedInert = null;

  function setBackgroundInert(on) {
    if (on) {
      if (!savedInert) {
        savedInert = new Map();
        for (const el of document.body.children) {
          if (el !== root) { savedInert.set(el, el.inert); el.inert = true; }
        }
      }
      return;
    }
    if (!savedInert) return;
    for (const [el, prev] of savedInert) el.inert = prev;
    savedInert = null;
  }

  function syncControls() {
    const ready = root.dataset.ready === 'true';
    const valid = note.value.trim().length > 0 && note.value.length <= 5000;
    sendBtn.disabled = !ready || sending || !valid;
    cancelBtn.disabled = sending;
    note.readOnly = sending;
    shotToggle.disabled = !ready || sending;
    addrToggle.disabled = !ready || sending;
    thumbWrap.hidden = shotRow.hidden || !shotToggle.checked || !thumb.getAttribute('src');
  }

  function setStatus(text, stateName = '') {
    status.textContent = text;
    if (stateName) status.dataset.state = stateName;
    else delete status.dataset.state;
    status.hidden = !text;
  }

  async function close() {
    openSeq++;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    sending = false;
    root.hidden = true;
    root.dataset.ready = 'false';
    thumb.removeAttribute('src');
    thumbWrap.hidden = true;
    setStatus('');
    note.value = '';
    setBackgroundInert(false);
    await api.visible(false);
    syncOverlay();
  }

  async function open() {
    if (!root.hidden) { note.focus(); return { ok: true }; }
    const seq = ++openSeq;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    sending = false;
    if (window.dotWelcome?.active()) return { ok: false, error: 'busy' };
    closeMenu(); closeSuggest(); closeCommands(false);
    clearTimeout(echoTimer); unecho();
    note.value = '';
    setStatus('');
    root.dataset.ready = 'false';
    shotRow.hidden = addrRow.hidden = switches.hidden = true;
    shotToggle.checked = addrToggle.checked = false;
    thumb.removeAttribute('src');
    meta.textContent = '';
    syncControls();
    const visible = await api.visible(true);
    if (seq !== openSeq) return { ok: false };
    if (!visible?.ok) return visible;
    root.hidden = false;
    setBackgroundInert(true);
    syncOverlay();
    requestAnimationFrame(() => { if (!root.hidden) note.focus(); });
    const prep = await api.prepare();
    if (seq !== openSeq) return { ok: false };
    if (!prep || !prep.ok) {
      await close();
      return { ok: false, error: prep?.error || 'not-found' };
    }
    shotRow.hidden = !prep.canScreenshot;
    shotToggle.checked = !!prep.canScreenshot;
    if (prep.canScreenshot && prep.thumbnail) thumb.src = prep.thumbnail;
    else thumb.removeAttribute('src');
    addrRow.hidden = !prep.canAddress;
    addrToggle.checked = false;
    switches.hidden = shotRow.hidden && addrRow.hidden;
    meta.textContent = prep.metaLine || '';
    root.dataset.ready = 'true';
    syncControls();
    return { ok: true };
  }

  async function submit() {
    if (root.hidden || root.dataset.ready !== 'true' || sending) return;
    const text = note.value;
    if (!text.trim() || text.length > 5000) return;
    const seq = openSeq;
    sending = true;
    setStatus('');
    syncControls();
    const res = await api.send({
      note: text,
      screenshot: !shotRow.hidden && shotToggle.checked,
      address: !addrRow.hidden && addrToggle.checked
    });
    if (root.hidden || seq !== openSeq) return;
    if (res && res.ok) {
      setStatus('Sent', 'sent');
      closeTimer = setTimeout(() => { note.value = ''; close(); }, 400);
      return;
    }
    sending = false;
    setStatus("Couldn't send", 'error');
    syncControls();
    note.focus();
  }

  note.addEventListener('input', () => {
    if (status.dataset.state === 'error') setStatus('');
    syncControls();
  });
  shotToggle.addEventListener('change', syncControls);
  cancelBtn.addEventListener('click', () => { close(); });
  sendBtn.addEventListener('click', () => { submit(); });
  root.addEventListener('mousedown', e => { if (e.target === root && !sending) close(); });

  document.addEventListener('keydown', e => {
    if (root.hidden) return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      const items = [...card.querySelectorAll('textarea,input,button')].filter(el => !el.disabled && !el.hidden && el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); card.focus(); return; }
      const idx = items.indexOf(document.activeElement);
      const next = e.shiftKey ? (idx <= 0 ? items.length - 1 : idx - 1) : (idx === items.length - 1 ? 0 : idx + 1);
      e.preventDefault();
      items[next].focus();
    }
  }, true);

  document.addEventListener('focusin', e => { if (!root.hidden && !card.contains(e.target)) note.focus(); }, true);
  window.dotFeedback = {
    open,
    close,
    active: () => !root.hidden
  };
})();
