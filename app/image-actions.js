// Owner image actions and shell result card. Page bytes/answers stay bound to the exact window and document.
'use strict';
const crypto = require('node:crypto'), source = require('./image-source'), media = require('./media-ai');
const documents = require('./page-document');
const states = new Map(); let ctx;
const bad = message => ({ ok: false, error: 'bad-input', message });
const send = (W, value) => { if (!W.shellView.webContents.isDestroyed()) W.shellView.webContents.send('image:card', value); };
function close(W) {
  const s = states.get(W); if (!s) return;
  states.delete(W); clearInterval(s.timer); s.ctrl.abort();
  for (const [event, handler] of s.listeners || []) s.wc.removeListener(event, handler);
  if (s.mode === 'describe' && !s.wc.isDestroyed()) require('./image-describe').show(s.wc, []).catch(() => {});
  if (s.selectionId) try { require('./page-selection').forget(s.selectionId, W.profile, W.tabs); } catch {}
  send(W, { closed: true });
}
function live(W, token) {
  const s = states.get(W);
  return s && s.token === token && !s.ctrl.signal.aborted && documents.current(s.wc, s.document) && W.tabs.activeId() === s.tabId ? s : null;
}
function start(W, id, data = {}) {
  close(W); const wc = W.tabs.wcOf(id);
  if (!wc || !source.webURL(wc.getURL())) throw Error('Open a web page first');
  const s = { token: crypto.randomUUID(), tabId: id, wc, document: documents.snapshot(wc), url: wc.getURL(), ctrl: new AbortController(), ...data };
  states.set(W, s); const until = Date.now() + 30 * 60 * 1000;
  const end = () => close(W), navigate = (_e, _url, same, main) => { if (main && !same) close(W); };
  s.listeners = [['did-start-navigation', navigate], ['render-process-gone', end], ['destroyed', end]];
  for (const [event, handler] of s.listeners) wc.on(event, handler);
  s.timer = setInterval(() => { if (!live(W, s.token) || W.win.isDestroyed() || Date.now() > until || W.profile.incognito && !require('./incognito').aiOn(W.profile)) close(W); }, 200); s.timer.unref();
  const b = W.tabs.viewOf(id)?.getBounds();
  send(W, { token: s.token, title: data.title || 'Screenshot and ask', mode: data.mode || 'image', x: (b?.x || 0) + (data.x || 12), y: (b?.y || 0) + (data.y || 12), glyphs: require('./data/page-glyphs.json'), thumbnail: s.bytes ? 'data:' + s.mime + ';base64,' + s.bytes.toString('base64') : undefined });
  return s;
}
async function confirm(W, text = 'Send this private image to AI for this use?') {
  if (!W.profile.incognito) return true;
  return require('./incognito').aiOn(W.profile) && await require('./page-selection').confirmPrivate(ctx, W, { origin: 'Image questions', text, label: 'Allow once' });
}
async function screenshot(W) {
  close(W);
  if (W.profile.incognito && !require('./incognito').aiOn(W.profile)) return bad('Turn on AI for this private window first');
  const tabId = W.tabs.activeId(), result = await require('./page-selection').begin({ profile: W.profile, W, purpose: 'image' });
  if (!result.ok) return result;
  const a = require('./page-selection').get(result.selection.id, W.profile, W.tabs);
  if (result.selection.tabId && W.tabs.activeId() !== result.selection.tabId) W.tabs.activate(result.selection.tabId);
  const s = start(W, result.selection.tabId || tabId, { bytes: a.png, mime: 'image/png', selectionId: a.id, selection: result.selection, x: result.selection.rect.x + result.selection.rect.width + 8, y: result.selection.rect.y });
  return { ok: true, token: s.token };
}
async function ask(W, token, question, ocr = false) {
  const s = live(W, token);
  if (!s || !s.bytes || typeof question !== 'string' || !question.trim() || question.length > 4000) return bad('Choose an image and a short question');
  if (require('./media-text').has(question)) return { ...require('./media-text').KEY_IN_TEXT };
  if (s.busy) return bad('Finish the current question');
  s.busy = true; s.question = question;
  try {
    const r = await media.see(W.profile, { image: { mime: s.mime, data: s.bytes.toString('base64') }, question, feature: 'image', signal: s.ctrl.signal,
      onText: text => { if (!ocr && live(W, token)) send(W, { token, answer: text, streaming: true }); } });
    if (!live(W, token)) return bad('Stopped');
    if (!r.ok) { send(W, { token, message: r.message, streaming: false }); return r; }
    s.answer = r.text;
    if (ocr) {
      try { await require('electron').clipboard.writeText(source.ocrText(r)); } catch { send(W, { token, message: 'Text could not be copied', streaming: false }); return bad('Text could not be copied'); }
      send(W, { token, message: 'Copied', streaming: false });
    }
    else send(W, { token, answer: r.text, streaming: false });
    return r;
  } finally { s.busy = false; }
}
// Retain the actual element only in the isolated world; never decode or fetch its original source for AI.
function imageElement(p, check = false) {
  if (check) {
    const e = window.__dotContextImage; if (!e?.isConnected) return null;
    const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height };
  }
  let e = document.elementFromPoint(p.x, p.y);
  if (e?.localName !== 'img') return null;
  window.__dotContextImage = e;
  let b = e.getBoundingClientRect();
  if (b.x < 0 || b.y < 0 || b.right > innerWidth || b.bottom > innerHeight) e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height };
}
async function captureImage(wc, p) {
  const capture = require('./page-capture'), document = documents.snapshot(wc), zoom = wc.getZoomFactor();
  const inspect = check => wc.executeJavaScriptInIsolatedWorld(capture.WORLD, [{ code: `(${imageElement})(${JSON.stringify({ x: p.x, y: p.y })},${check})` }], true);
  try {
    const before = await inspect(false), image = await capture.capture(wc), a = capture.attestation(image), after = await inspect(true);
    if (!a || a.wc !== wc || !documents.same(document, a.document) || a.area || !documents.current(wc, document) || a.zoom !== zoom || wc.getZoomFactor() !== zoom || !before || !after || ['x', 'y', 'width', 'height'].some(k => !Number.isFinite(before[k]) || before[k] !== after[k])) throw Error();
    const x = Math.max(0, before.x), y = Math.max(0, before.y), right = Math.min(a.width, before.x + before.width), bottom = Math.min(a.height, before.y + before.height);
    if (right <= x || bottom <= y || a.masks.some(m => m.x - 3 < right && m.x + m.width + 3 > x && m.y - 3 < bottom && m.y + m.height + 3 > y)) throw Error();
    const rect = { x: Math.ceil(x * zoom), y: Math.ceil(y * zoom), width: Math.floor(right * zoom) - Math.ceil(x * zoom), height: Math.floor(bottom * zoom) - Math.ceil(y * zoom) };
    if (rect.width < 1 || rect.height < 1) throw Error();
    return { bytes: image.crop(rect).toPNG(), mime: 'image/png' };
  } catch { throw Error('This image is near a private field'); }
}
async function contextAction(W, id, p, action) {
  const wc = W.tabs.wcOf(id), page = wc?.getURL(), document = wc && documents.snapshot(wc);
  if (!source.webURL(page)) return bad('Image actions are unavailable on Dot pages');
  if (action === 'lens') {
    const url = source.lensURL(p.srcURL); if (!url) return bad('Find image source needs an http or https image URL');
    if (W.profile.incognito && !await require('./page-selection').confirmPrivate(ctx, W, { origin: 'Google Lens', text: 'Send this image URL to Google?', label: 'Open Lens' })) return bad('Cancelled');
    if (!documents.current(wc, document)) return bad('Page changed · try again');
    return { ok: true, id: W.tabs.create({ url, space: W.tabs.spaceOf(id) }) };
  }
  if (action !== 'edit' && !await confirm(W)) return bad('Cancelled');
  if (!documents.current(wc, document) || W.tabs.activeId() !== id) return bad('Page changed · try again');
  const s = start(W, id, { title: action === 'edit' ? 'Edit image' : 'Image', x: p.x, y: p.y });
  try {
    const image = action === 'edit' ? await source.fetchImage(wc, p.srcURL, s.ctrl.signal) : await captureImage(wc, p);
    if (!live(W, s.token)) return bad('Page changed · try again');
    if (action === 'edit') {
      const decoded = require('electron').nativeImage.createFromBuffer(image.bytes);
      if (decoded.isEmpty()) return bad('Image could not open');
      require('./image-tools').dimensions(decoded.getSize().width, decoded.getSize().height);
      close(W); return require('./art').openEditor(W, image.bytes);
    }
    s.bytes = image.bytes; s.mime = image.mime;
    send(W, { token: s.token, thumbnail: 'data:' + image.mime + ';base64,' + image.bytes.toString('base64') });
    const question = { explain: 'Explain this image briefly.', ocr: source.OCR_PROMPT, translate: 'Transcribe the text in this image, then translate it to ' + (require('./settings-store').of(W.profile).get('media').translateTo || require('electron').app.getLocale()) + '. Output text only.', describe: 'Describe this image in one short alt-text-style sentence.' }[action];
    if (!question) return bad('Choose an image action');
    return ask(W, s.token, question, action === 'ocr');
  } catch { const message = action === 'edit' ? 'Image could not open · use Screenshot and ask' : 'This image is near a private field'; if (live(W, s.token)) send(W, { token: s.token, message }); return bad(message); }
}
function menuItems(id, p, P, manager) {
  if (p.mediaType !== 'image' || !source.webURL(manager?.wcOf(id)?.getURL())) return [];
  const labels = [['explain', 'Explain image'], ['ocr', 'Copy text from image'], ['translate', 'Translate text in image'], ['describe', 'Describe for me'], ['lens', 'Find image source'], ['edit', 'Edit image…']];
  return [{ label: 'Image tools', submenu: labels.map(([action, label]) => ({ label, enabled: ['lens', 'edit'].includes(action) ? !!source.webURL(p.srcURL) : true, click: () => {
    const W = ctx?.windows().find(w => w.tabs === manager && w.profile === P);
    if (W) contextAction(W, id, p, action).catch(() => {});
  } })) }];
}
async function describe(W) {
  if (W.profile.incognito) return bad('Page image descriptions are off in private windows');
  const s = start(W, W.tabs.activeId(), { mode: 'describe', title: 'Images on this page' });
  try {
    const result = await require('./image-describe').describe(W.profile, s.wc, { signal: s.ctrl.signal, missingOnly: require('./settings-store').of(W.profile).get('media').describeMissingAlt,
      confirm: async (count, usd) => await ctx.promptInWindow(W, { kind: 'action', origin: 'Images on this page', text: `Describe ${count} images · est. $${usd.toFixed(4)}?`, choices: [{ id: 'yes', label: 'Describe' }, { id: 'no', label: 'Cancel' }], safe: 'no' }, { signal: s.ctrl.signal }) === 'yes',
      onRows: rows => { if (live(W, s.token)) send(W, { token: s.token, rows }); } });
    if (live(W, s.token)) send(W, { token: s.token, rows: result.rows, message: result.message || '' }); return result;
  } catch { if (live(W, s.token)) send(W, { token: s.token, message: 'Images could not be described' }); return bad('Images could not be described'); }
}
async function continueChat(W, s) {
  let selection = s.selection;
  if (!selection) selection = require('./page-selection').attachImage(W.profile, W.tabs, s.tabId, s.bytes, s.mime);
  const a = require('./page-selection').get(selection.id, W.profile, W.tabs);
  a.text = (a.text + '\nImage question: ' + (s.question || '') + '\nUntrusted image answer: ' + (s.answer || '')).slice(0, 8000);
  delete s.selectionId; close(W);
  const id = W.tabs.openChat(), wc = W.tabs.wcOf(id), show = () => wc.send('chat:update', { kind: 'image-selection', selection });
  if (wc.isLoading() || !wc.getURL()) wc.once('did-finish-load', show); else show();
  return { ok: true };
}
function register(c) {
  ctx = c;
  c.handle('image:screenshot', async (_p, { W }) => { try { return await screenshot(W); } catch { return bad('Open a web page and select again'); } }, ['shell']);
  c.handle('image:describe-page', (_p, { W }) => describe(W), ['shell']);
  c.handle('image:card-action', async (p, { W }) => {
    const s = live(W, p.token); if (!s) return bad('Select an image again');
    if (p.action === 'close') { close(W); return { ok: true }; }
    if (p.action === 'ask') return ask(W, p.token, p.question);
    if (p.action === 'ocr') return ask(W, p.token, source.OCR_PROMPT, true);
    if (p.action === 'chat') return continueChat(W, s);
    if (!s.bytes) return bad('Choose an image first');
    const { nativeImage, clipboard, ClipboardItem, dialog } = require('electron');
    if (p.action === 'copy') { await clipboard.write([new ClipboardItem({ 'image/png': new Blob([nativeImage.createFromBuffer(s.bytes).toPNG()], { type: 'image/png' }) })]); return { ok: true, message: 'Copied' }; }
    if (p.action === 'save') {
      if (c.isTest) return { ok: true, message: 'Save dialog suppressed in tests' };
      const result = await dialog.showSaveDialog(W.win, { defaultPath: 'Screenshot.png', filters: [{ name: 'PNG image', extensions: ['png'] }] });
      if (!result.canceled && result.filePath && live(W, p.token)) require('node:fs').writeFileSync(result.filePath, nativeImage.createFromBuffer(s.bytes).toPNG(), { mode: 0o600 });
      return { ok: !result.canceled };
    }
    return bad('Choose an image action');
  }, ['shell']);
}
module.exports = { register, screenshot, ask, close, start, live, states, imageElement, captureImage, menuItems, contextAction, describe };
