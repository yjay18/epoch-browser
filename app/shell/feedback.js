// Trusted shell sheet for Send feedback (ARCHITECTURE.md §245, §253–§256, §365).
'use strict';
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get('surface') || isRail || isSplit) return;
  const api = window.epoch?.feedback;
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
  note.placeholder = 'What happened?';
  note.setAttribute('aria-label', 'Feedback');

  const replyInput = document.createElement('input');
  replyInput.id = 'feedbackReplyTo';
  replyInput.className = 'feedback-reply';
  replyInput.type = 'email';
  replyInput.maxLength = MAX_REPLY_TO;
  replyInput.placeholder = 'Reply email (optional)';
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
  shotToggle.setAttribute('aria-controls', 'feedbackThumbWrap');
  shotText.setAttribute('aria-live', 'polite');
  shotRow.append(shotText, shotToggle);

  const thumbWrap = document.createElement('button');
  thumbWrap.type = 'button';
  thumbWrap.id = 'feedbackThumbWrap';
  thumbWrap.className = 'feedback-thumb-wrap';
  thumbWrap.setAttribute('aria-label', 'Mask details in screenshot');
  thumbWrap.hidden = true;
  const thumb = document.createElement('img');
  thumb.id = 'feedbackThumb';
  thumb.alt = 'Screenshot';
  const maskText = document.createElement('span');
  maskText.textContent = 'Mask details';
  thumbWrap.append(thumb, maskText);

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
  const addrPreview = document.createElement('div');
  addrPreview.id = 'feedbackAddressText';
  addrPreview.className = 'feedback-errors-preview';
  addrPreview.hidden = true;
  addrPreview.dir = 'ltr';
  addrPreview.tabIndex = 0;
  addrToggle.setAttribute('aria-controls', addrPreview.id);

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
  errorsPreview.tabIndex = 0;
  errorsToggle.setAttribute('aria-controls', errorsPreview.id);

  switches.append(shotRow, thumbWrap, addrRow, addrPreview, errorsRow, errorsPreview);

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

  const fields = document.createElement('div');
  fields.className = 'feedback-fields';
  fields.append(note, replyInput, switches);
  formWrap.append(fields, meta, footer);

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
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.id = 'feedbackAddMask';
  addBtn.className = 'btn';
  addBtn.textContent = 'Add mask';
  const keys = document.createElement('span');
  keys.id = 'feedbackMaskKeys';
  keys.hidden = true;
  keys.textContent = 'Move ↔ ↕    Resize ⇧ + ↔ ↕';
  keys.setAttribute('aria-label', 'Arrow keys move, Shift and arrow keys resize, Delete removes the mask');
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
  editorBar.append(addBtn, keys, undoBtn, doneBtn);
  editorWrap.append(stage, editorBar);

  card.append(title, formWrap, editorWrap);
  root.append(card);
  document.body.append(root);

  let sending = false;
  let closeTimer = null;
  let openSeq = 0;
  let savedInert = null;
  let editing = false;
  let capturing = false, captureSeq = 0;
  let currentId = '';
  let baseThumbSrc = '';
  let basePreviewSrc = '';
  let fullSize = null;
  let boxes = [];
  let maskHistory = [];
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

  function place(el, [x, y, w, h]) {
    el.style.left = (x * 100) + '%';
    el.style.top = (y * 100) + '%';
    el.style.width = (w * 100) + '%';
    el.style.height = (h * 100) + '%';
  }

  function renderBoxes(focus = null) {
    boxesLayer.replaceChildren();
    boxes.forEach((rect, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'feedback-box';
      el.dataset.mask = String(i);
      const [x, y, w, h] = rect.map(v => Math.round(v * 1000) / 10 + '%');
      el.setAttribute('aria-label', 'Mask ' + (i + 1) + ', left ' + x + ', top ' + y + ', width ' + w + ', height ' + h);
      el.setAttribute('aria-describedby', keys.id);
      el.title = 'Arrows move · Shift + arrows resize · Delete removes';
      const handle = document.createElement('span');
      handle.className = 'feedback-handle';
      el.append(handle);
      place(el, rect);
      boxesLayer.append(el);
    });
    keys.hidden = !boxes.length;
    undoBtn.disabled = !maskHistory.length;
    addBtn.disabled = boxes.length >= MAX_BOXES;
    if (focus !== null) (boxesLayer.children[focus] || addBtn).focus({ preventScroll: true });
  }

  function changeBoxes(next, focus, merge = false) {
    if (!merge || !maskHistory.length) {
      maskHistory.push(boxes);
      if (maskHistory.length > 64) maskHistory.shift();
    }
    boxes = next;
    renderBoxes(focus);
  }

  function adjust([x, y, w, h], dx, dy, resize) {
    const fit = (v, max, min = 0) => round6(Math.min(max, Math.max(min, v)));
    return resize ? [x, y, fit(w + dx, 1 - x, Math.min(0.01, w)), fit(h + dy, 1 - y, Math.min(0.01, h))]
      : [fit(x + dx, 1 - w), fit(y + dy, 1 - h), w, h];
  }

  function maskKey(e) {
    if (!editing || e.isComposing || drag) return false;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { undoBtn.click(); return true; }
    const i = Number(e.target.dataset?.mask);
    if (!boxes[i] || e.ctrlKey || e.metaKey) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!e.repeat) changeBoxes(boxes.filter((_, n) => n !== i), Math.min(i, boxes.length - 2));
      return true;
    }
    const step = e.altKey ? 0.001 : 0.01;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return false;
    const next = adjust(boxes[i], dx, dy, e.shiftKey);
    if (next.some((v, n) => v !== boxes[i][n])) changeBoxes(boxes.with(i, next), i, e.repeat);
    return true;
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
    title.textContent = editing ? 'Mask details' : 'Send feedback';
    if (editing) card.dataset.editing = 'true';
    else delete card.dataset.editing;
    formWrap.hidden = editing;
    editorWrap.hidden = !editing;
    if (editing) {
      renderBoxes();
      (addBtn.disabled ? doneBtn : addBtn).focus();
    } else {
      cancelDrag();
      refreshThumbnail();
      if (!thumbWrap.hidden) thumbWrap.focus();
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
    sendBtn.disabled = !ready || sending || capturing || !noteOk || !replyOk || shotToggle.checked && !basePreviewSrc;
    cancelBtn.disabled = sending;
    note.readOnly = sending;
    replyInput.readOnly = sending;
    shotToggle.disabled = !ready || sending;
    thumbWrap.disabled = !ready || sending;
    addrToggle.disabled = !ready || sending;
    errorsToggle.disabled = !ready || sending;
    shotText.textContent = capturing ? 'Capturing…' : 'Screenshot';
    thumbWrap.hidden = shotRow.hidden || !shotToggle.checked || !thumb.getAttribute('src');
    addrPreview.hidden = addrRow.hidden || !addrToggle.checked || !addrPreview.textContent;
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
    capturing = false;
    captureSeq++;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    sending = false;
    editing = false;
    drag = null;
    currentId = '';
    baseThumbSrc = '';
    basePreviewSrc = '';
    fullSize = null;
    boxes = [];
    maskHistory = [];
    delete card.dataset.editing;
    formWrap.hidden = false;
    editorWrap.hidden = true;
    boxesLayer.replaceChildren();
    root.hidden = true;
    root.dataset.ready = 'false';
    thumb.removeAttribute('src');
    baseThumbImg?.removeAttribute('src');
    previewImg.removeAttribute('src');
    thumbWrap.hidden = true;
    addrPreview.textContent = '';
    addrPreview.hidden = true;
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
    maskHistory = [];
    title.textContent = 'Send feedback';
    delete card.dataset.editing;
    formWrap.hidden = false;
    editorWrap.hidden = true;
    boxesLayer.replaceChildren();
    if (window.epochWelcome?.active()) return { ok: false, error: 'busy' };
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
    fields.scrollTop = 0;
    card.scrollTop = 0;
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
    addrPreview.textContent = prep.address || '';
    addrRow.hidden = !prep.canAddress || !prep.address;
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

  async function toggleScreenshot() {
    if (sending || shotRow.hidden || root.dataset.ready !== 'true') return;
    const seq = ++captureSeq;
    if (!shotToggle.checked || basePreviewSrc) {
      if (capturing) api.capture(currentId, false).catch(() => {});
      capturing = false;
      syncControls();
      return;
    }
    capturing = true;
    setStatus('');
    syncControls();
    const result = await api.capture(currentId, true).catch(() => null);
    if (seq !== captureSeq || root.hidden) return;
    capturing = false;
    if (result?.ok && result.thumbnail && result.preview) {
      baseThumbSrc = result.thumbnail;
      basePreviewSrc = result.preview;
      fullSize = result.imageSize;
      thumb.src = baseThumbSrc;
      previewImg.src = basePreviewSrc;
      if (baseThumbImg) baseThumbImg.src = baseThumbSrc;
    } else {
      shotToggle.checked = false;
      const stale = result?.error === 'page-changed';
      if (stale) {
        shotRow.hidden = true;
        switches.hidden = addrRow.hidden && errorsRow.hidden;
        note.focus();
      }
      setStatus(stale ? 'Page changed. Reopen to capture it.' : "Couldn’t capture this page", 'error');
    }
    syncControls();
  }

  async function submit() {
    if (root.hidden || root.dataset.ready !== 'true' || editing || sending || capturing || shotToggle.checked && !basePreviewSrc) return;
    const text = note.value;
    if (!text.trim() || text.length > 5000) return;
    const replyRaw = replyInput.value;
    const replyVal = replyRaw.trim();
    if (CTRL_RE.test(replyRaw) || (replyVal && !isValidEmail(replyRaw))) return;
    const seq = openSeq;
    sending = true;
    setStatus('Sending…');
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
  shotToggle.addEventListener('change', toggleScreenshot);
  addrToggle.addEventListener('change', syncControls);
  errorsToggle.addEventListener('change', syncControls);
  thumbWrap.addEventListener('click', () => {
    if (root.dataset.ready === 'true' && !sending && shotToggle.checked && basePreviewSrc) setEditing(true);
  });
  addBtn.addEventListener('click', () => {
    if (drag || !editing || boxes.length >= MAX_BOXES) return;
    const delta = (boxes.length % 5) * 0.04;
    changeBoxes([...boxes, [round6(0.38 + delta), round6(0.44 + delta), 0.24, 0.12]], boxes.length);
  });
  undoBtn.addEventListener('click', () => {
    if (drag || !editing || !maskHistory.length) return;
    boxes = maskHistory.pop();
    renderBoxes(boxes.length - 1);
  });
  doneBtn.addEventListener('click', () => { setEditing(false); });

  const stagePoint = e => {
    const r = previewImg.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height), w: r.width, h: r.height };
  };
  stage.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0 || !editing || sending) return;
    let el = e.target.closest('button.feedback-box');
    const i = el ? Number(el.dataset.mask) : -1;
    const p = stagePoint(e);
    if (!p || i < 0 && boxes.length >= MAX_BOXES) return;
    e.preventDefault();
    try { stage.setPointerCapture(e.pointerId); } catch { return; }
    if (el) el.focus({ preventScroll: true });
    else {
      el = document.createElement('div');
      el.className = 'feedback-box drawing';
      boxesLayer.append(el);
    }
    drag = { id: e.pointerId, start: p, i, resize: e.target.classList.contains('feedback-handle'), el };
  });
  function dragRect(e) {
    const p = stagePoint(e);
    if (!p) return null;
    const { start, i, resize } = drag;
    const dx = p.x - start.x, dy = p.y - start.y;
    if (i >= 0) return adjust(boxes[i], dx, dy, resize);
    return [Math.min(start.x, p.x), Math.min(start.y, p.y), Math.abs(dx), Math.abs(dy)].map(round6);
  }
  function cancelDrag() {
    if (!drag) return;
    const { i, el, id } = drag;
    drag = null;
    if (i >= 0) place(el, boxes[i]);
    else el.remove();
    try { stage.releasePointerCapture(id); } catch {}
  }
  stage.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const rect = dragRect(e);
    if (rect) place(drag.el, rect);
  });
  stage.addEventListener('pointerup', e => {
    if (drag?.id !== e.pointerId) return;
    const { i, start } = drag, rect = dragRect(e);
    cancelDrag();
    if (!rect) return;
    if (i < 0) {
      if (rect[2] * start.w >= 2 && rect[3] * start.h >= 2) changeBoxes([...boxes, rect], boxes.length);
    } else if (rect.some((v, n) => v !== boxes[i][n])) changeBoxes(boxes.with(i, rect), i);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    stage.addEventListener(type, e => { if (drag?.id === e.pointerId) cancelDrag(); });
  }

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
    if (maskKey(e)) { e.preventDefault(); return; }
    if (e.key === 'Escape' && !e.isComposing) {
      if (drag) { e.preventDefault(); cancelDrag(); return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (editing) setEditing(false);
      else close();
      return;
    }
    if (e.key === 'Tab') {
      const items = [...card.querySelectorAll('textarea,input,button,[tabindex="0"]')].filter(el => !el.disabled && !el.hidden && el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); card.focus(); return; }
      const idx = items.indexOf(document.activeElement);
      const next = e.shiftKey ? (idx <= 0 ? items.length - 1 : idx - 1) : (idx === items.length - 1 ? 0 : idx + 1);
      e.preventDefault();
      items[next].focus();
    }
  }, true);

  document.addEventListener('focusin', e => { if (!root.hidden && !card.contains(e.target)) (editing ? doneBtn : note).focus(); }, true);
  window.epochFeedback = {
    open,
    close,
    active: () => !root.hidden
  };
})();
