// Trusted shell sheet for Send feedback (ARCHITECTURE.md §245, §253–§256).
'use strict';
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get('surface') || isRail || isSplit) return;
  const api = window.dot?.feedback;
  if (!api) return;

  const MAX_REPLY_TO = 254;
  const MAX_BOXES = 20;
  const CTRL_RE = /[\x00-\x1f\x7f-\x9f]/;
  const EMAIL_RE = /^[^\s@,;<>"\x00-\x1f\x7f-\x9f]+@[^\s@,;<>"\x00-\x1f\x7f-\x9f]+\.[^\s@,;<>"\x00-\x1f\x7f-\x9f]+$/;
  const isValidEmail = raw => {
    const str = String(raw || '');
    if (CTRL_RE.test(str)) return false;
    const s = str.trim();
    if (!s || s.length > MAX_REPLY_TO || !EMAIL_RE.test(s)) return false;
    const domain = s.slice(s.indexOf('@') + 1);
    return !domain.startsWith('.') && !domain.endsWith('.') && !domain.includes('..');
  };
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const round6 = v => Math.round(v * 1e6) / 1e6;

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

  const formWrap = document.createElement('div');
  formWrap.id = 'feedbackForm';
  formWrap.className = 'feedback-form';

  const note = document.createElement('textarea');
  note.id = 'feedbackNote';
  note.className = 'feedback-note';
  note.maxLength = 5000;
  note.required = true;
  note.setAttribute('aria-label', 'Send feedback');

  const replyInput = document.createElement('input');
  replyInput.id = 'feedbackReplyTo';
  replyInput.className = 'feedback-reply';
  replyInput.type = 'email';
  replyInput.maxLength = MAX_REPLY_TO;
  replyInput.placeholder = 'Reply email';
  replyInput.autocomplete = 'email';
  replyInput.setAttribute('aria-label', 'Reply email');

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

  const thumbWrap = document.createElement('button');
  thumbWrap.type = 'button';
  thumbWrap.id = 'feedbackThumbWrap';
  thumbWrap.className = 'feedback-thumb-wrap';
  thumbWrap.setAttribute('aria-label', 'Hide part of screenshot');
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

  const errorsRow = document.createElement('label');
  errorsRow.id = 'feedbackErrorsRow';
  errorsRow.className = 'feedback-switch';
  const errorsText = document.createElement('span');
  errorsText.textContent = 'Recent errors';
  const errorsToggle = document.createElement('input');
  errorsToggle.id = 'feedbackErrors';
  errorsToggle.type = 'checkbox';
  errorsToggle.setAttribute('role', 'switch');
  errorsRow.append(errorsText, errorsToggle);

  const errorsPreview = document.createElement('pre');
  errorsPreview.id = 'feedbackErrorsText';
  errorsPreview.className = 'feedback-errors-preview';
  errorsPreview.hidden = true;

  switches.append(shotRow, thumbWrap, addrRow, errorsRow, errorsPreview);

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

  formWrap.append(note, replyInput, switches, meta, footer);

  const editorWrap = document.createElement('div');
  editorWrap.id = 'feedbackEditor';
  editorWrap.className = 'feedback-editor';
  editorWrap.hidden = true;

  const stage = document.createElement('div');
  stage.id = 'feedbackStage';
  stage.className = 'feedback-stage';
  const previewImg = document.createElement('img');
  previewImg.id = 'feedbackPreview';
  previewImg.className = 'feedback-preview';
  previewImg.alt = 'Screenshot preview';
  previewImg.draggable = false;
  const boxesLayer = document.createElement('div');
  boxesLayer.id = 'feedbackBoxes';
  boxesLayer.className = 'feedback-boxes';
  stage.append(previewImg, boxesLayer);

  const editorBar = document.createElement('div');
  editorBar.className = 'feedback-editor-bar';
  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.id = 'feedbackUndo';
  undoBtn.className = 'btn';
  undoBtn.textContent = 'Undo';
  undoBtn.disabled = true;
  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.id = 'feedbackEditorDone';
  doneBtn.className = 'btn lead';
  doneBtn.textContent = 'Done';
  editorBar.append(undoBtn, doneBtn);
  editorWrap.append(stage, editorBar);

  card.append(title, formWrap, editorWrap);
  root.append(card);
  document.body.append(root);

  let sending = false;
  let closeTimer = null;
  let openSeq = 0;
  let savedInert = null;
  let editing = false;
  let currentId = '';
  let baseThumbSrc = '';
  let basePreviewSrc = '';
  let fullSize = null;
  let boxes = [];
  let drag = null;
  const baseThumbImg = typeof Image === 'function' ? new Image() : null;
  if (baseThumbImg) baseThumbImg.onload = () => { if (boxes.length) refreshThumbnail(); };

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

  function renderBoxes() {
    boxesLayer.replaceChildren();
    for (const [x, y, w, h] of boxes) {
      const el = document.createElement('div');
      el.className = 'feedback-box';
      el.style.left = (x * 100) + '%';
      el.style.top = (y * 100) + '%';
      el.style.width = (w * 100) + '%';
      el.style.height = (h * 100) + '%';
      boxesLayer.append(el);
    }
    undoBtn.disabled = boxes.length === 0 || sending;
  }

  function refreshThumbnail() {
    if (!baseThumbSrc) return;
    if (!boxes.length) {
      thumb.src = baseThumbSrc;
      return;
    }
    if (!baseThumbImg || !baseThumbImg.complete || !baseThumbImg.naturalWidth || typeof document === 'undefined') return;
    const w = baseThumbImg.naturalWidth, h = baseThumbImg.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(baseThumbImg, 0, 0, w, h);
    const padX = fullSize?.width ? 4 * (w / fullSize.width) : 1;
    const padY = fullSize?.height ? 4 * (h / fullSize.height) : 1;
    ctx.fillStyle = '#000';
    for (const [x, y, bw, bh] of boxes) {
      const rx = Math.max(0, x * w - padX);
      const ry = Math.max(0, y * h - padY);
      const rx1 = Math.min(w, (x + bw) * w + padX);
      const ry1 = Math.min(h, (y + bh) * h + padY);
      ctx.fillRect(rx, ry, rx1 - rx, ry1 - ry);
    }
    thumb.src = canvas.toDataURL('image/jpeg', 0.78);
  }

  function setEditing(on) {
    editing = !!on;
    if (editing) card.dataset.editing = 'true';
    else delete card.dataset.editing;
    formWrap.hidden = editing;
    editorWrap.hidden = !editing;
    if (editing) {
      renderBoxes();
      requestAnimationFrame(() => { if (!root.hidden && editing) doneBtn.focus(); });
    } else {
      if (drag) { drag.el?.remove(); drag = null; }
      refreshThumbnail();
      requestAnimationFrame(() => { if (!root.hidden && !editing && !thumbWrap.hidden) thumbWrap.focus(); });
    }
  }

  function syncControls() {
    const ready = root.dataset.ready === 'true';
    const noteOk = note.value.trim().length > 0 && note.value.length <= 5000;
    const replyRaw = replyInput.value;
    const replyVal = replyRaw.trim();
    const replyOk = (!replyVal && !CTRL_RE.test(replyRaw)) || isValidEmail(replyRaw);
    if ((replyVal || CTRL_RE.test(replyRaw)) && !replyOk) replyInput.dataset.invalid = 'true';
    else delete replyInput.dataset.invalid;
    sendBtn.disabled = !ready || sending || !noteOk || !replyOk;
    cancelBtn.disabled = sending;
    note.readOnly = sending;
    replyInput.readOnly = sending;
    shotToggle.disabled = !ready || sending;
    thumbWrap.disabled = !ready || sending;
    addrToggle.disabled = !ready || sending;
    errorsToggle.disabled = !ready || sending;
    undoBtn.disabled = boxes.length === 0 || sending;
    thumbWrap.hidden = shotRow.hidden || !shotToggle.checked || !thumb.getAttribute('src');
    errorsPreview.hidden = errorsRow.hidden || !errorsToggle.checked || !errorsPreview.textContent;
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
    editing = false;
    drag = null;
    currentId = '';
    baseThumbSrc = '';
    basePreviewSrc = '';
    fullSize = null;
    boxes = [];
    delete card.dataset.editing;
    formWrap.hidden = false;
    editorWrap.hidden = true;
    boxesLayer.replaceChildren();
    root.hidden = true;
    root.dataset.ready = 'false';
    thumb.removeAttribute('src');
    previewImg.removeAttribute('src');
    thumbWrap.hidden = true;
    errorsPreview.textContent = '';
    errorsPreview.hidden = true;
    setStatus('');
    note.value = '';
    replyInput.value = '';
    delete replyInput.dataset.invalid;
    setBackgroundInert(false);
    await api.visible(false);
    syncOverlay();
  }

  async function open() {
    if (!root.hidden) { note.focus(); return { ok: true }; }
    const seq = ++openSeq;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    sending = false;
    editing = false;
    drag = null;
    currentId = '';
    baseThumbSrc = '';
    basePreviewSrc = '';
    fullSize = null;
    boxes = [];
    delete card.dataset.editing;
    formWrap.hidden = false;
    editorWrap.hidden = true;
    boxesLayer.replaceChildren();
    if (window.dotWelcome?.active()) return { ok: false, error: 'busy' };
    closeMenu(); closeSuggest(); closeCommands(false);
    clearTimeout(echoTimer); unecho();
    note.value = '';
    replyInput.value = '';
    delete replyInput.dataset.invalid;
    setStatus('');
    root.dataset.ready = 'false';
    shotRow.hidden = addrRow.hidden = errorsRow.hidden = switches.hidden = true;
    shotToggle.checked = addrToggle.checked = errorsToggle.checked = false;
    thumb.removeAttribute('src');
    previewImg.removeAttribute('src');
    errorsPreview.textContent = '';
    errorsPreview.hidden = true;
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
    currentId = prep.id || '';
    shotRow.hidden = !prep.canScreenshot;
    shotToggle.checked = !!prep.canScreenshot;
    if (prep.canScreenshot && prep.thumbnail) {
      baseThumbSrc = prep.thumbnail;
      basePreviewSrc = prep.preview || prep.thumbnail;
      fullSize = prep.imageSize || null;
      thumb.src = baseThumbSrc;
      previewImg.src = basePreviewSrc;
      if (baseThumbImg) baseThumbImg.src = baseThumbSrc;
    } else {
      thumb.removeAttribute('src');
      previewImg.removeAttribute('src');
    }
    addrRow.hidden = !prep.canAddress;
    addrToggle.checked = false;
    errorsRow.hidden = !prep.canErrors;
    errorsToggle.checked = false;
    errorsPreview.textContent = prep.canErrors && prep.errors ? prep.errors : '';
    switches.hidden = shotRow.hidden && addrRow.hidden && errorsRow.hidden;
    meta.textContent = prep.metaLine || '';
    root.dataset.ready = 'true';
    syncControls();
    return { ok: true };
  }

  async function submit() {
    if (root.hidden || root.dataset.ready !== 'true' || sending) return;
    const text = note.value;
    if (!text.trim() || text.length > 5000) return;
    const replyRaw = replyInput.value;
    const replyVal = replyRaw.trim();
    if (CTRL_RE.test(replyRaw) || (replyVal && !isValidEmail(replyRaw))) return;
    const seq = openSeq;
    sending = true;
    setStatus('');
    syncControls();
    const res = await api.send({
      note: text,
      screenshot: !shotRow.hidden && shotToggle.checked,
      address: !addrRow.hidden && addrToggle.checked,
      replyTo: replyVal,
      errors: !errorsRow.hidden && errorsToggle.checked,
      boxes: !shotRow.hidden && shotToggle.checked ? boxes.slice() : []
    });
    if (root.hidden || seq !== openSeq) return;
    if (res && res.ok) {
      const sentId = res.id || currentId;
      setStatus(sentId ? `Sent · ${sentId}` : 'Sent', 'sent');
      closeTimer = setTimeout(() => { note.value = ''; close(); }, 900);
      return;
    }
    sending = false;
    setStatus(res?.message || "Couldn't send", 'error');
    syncControls();
    note.focus();
  }

  note.addEventListener('input', () => {
    if (status.dataset.state === 'error') setStatus('');
    syncControls();
  });
  replyInput.addEventListener('input', () => {
    if (status.dataset.state === 'error') setStatus('');
    syncControls();
  });
  shotToggle.addEventListener('change', syncControls);
  errorsToggle.addEventListener('change', syncControls);
  thumbWrap.addEventListener('click', () => {
    if (root.dataset.ready === 'true' && !sending && basePreviewSrc) setEditing(true);
  });
  undoBtn.addEventListener('click', () => {
    if (!boxes.length || sending) return;
    boxes.pop();
    renderBoxes();
    refreshThumbnail();
  });
  doneBtn.addEventListener('click', () => { setEditing(false); });

  const stagePoint = e => {
    const r = previewImg.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height), w: r.width, h: r.height };
  };
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !editing || sending || boxes.length >= MAX_BOXES) return;
    const p = stagePoint(e);
    if (!p) return;
    e.preventDefault();
    try { stage.setPointerCapture(e.pointerId); } catch {}
    const el = document.createElement('div');
    el.className = 'feedback-box drawing';
    boxesLayer.append(el);
    drag = { id: e.pointerId, x0: p.x, y0: p.y, x1: p.x, y1: p.y, el };
  });
  stage.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = stagePoint(e);
    if (!p) return;
    drag.x1 = p.x; drag.y1 = p.y;
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
    const w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
    drag.el.style.left = (x * 100) + '%';
    drag.el.style.top = (y * 100) + '%';
    drag.el.style.width = (w * 100) + '%';
    drag.el.style.height = (h * 100) + '%';
  });
  const finishDrag = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const cur = drag; drag = null;
    try { stage.releasePointerCapture(e.pointerId); } catch {}
    const p = stagePoint(e);
    if (p) { cur.x1 = p.x; cur.y1 = p.y; }
    cur.el.remove();
    const x = round6(Math.min(cur.x0, cur.x1));
    const y = round6(Math.min(cur.y0, cur.y1));
    const w = round6(Math.min(1 - x, Math.abs(cur.x1 - cur.x0)));
    const h = round6(Math.min(1 - y, Math.abs(cur.y1 - cur.y0)));
    const minW = p ? 2 / p.w : 0.005;
    const minH = p ? 2 / p.h : 0.005;
    if (w >= minW && h >= minH && boxes.length < MAX_BOXES) {
      boxes.push([x, y, w, h]);
      renderBoxes();
      refreshThumbnail();
    }
  };
  stage.addEventListener('pointerup', finishDrag);
  stage.addEventListener('pointercancel', finishDrag);

  cancelBtn.addEventListener('click', () => { close(); });
  sendBtn.addEventListener('click', () => { submit(); });
  root.addEventListener('mousedown', e => {
    if (e.target === root && !sending) {
      if (editing) setEditing(false);
      else close();
    }
  });

  document.addEventListener('keydown', e => {
    if (root.hidden) return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (editing) setEditing(false);
      else close();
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

  document.addEventListener('focusin', e => { if (!root.hidden && !card.contains(e.target)) (editing ? doneBtn : note).focus(); }, true);
  window.dotFeedback = {
    open,
    close,
    active: () => !root.hidden
  };
})();
