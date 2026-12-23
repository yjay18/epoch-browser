// Owner-only live sessions. All model work stays behind media-ai; captions never persist.
'use strict';
const path = require('node:path'), audio = require('./tab-audio'), notes = require('./meeting-notes'), media = require('./media-ai');
const states = new Map(), preferences = new Map(), starting = new Map(); let ctx;
const BAD = { ok: false, error: 'bad-input', message: 'Choose a web tab' };
function dedupe(previous, next) {
  const words = next.trim().split(/\s+/), old = previous.trim().split(/\s+/), norm = s => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (let n = Math.min(old.length, words.length, 40); n > 0; n--) if (old.slice(-n).every((w, i) => norm(w) === norm(words[i]))) return words.slice(n).join(' ');
  return next.trim();
}
function prefs(P) {
  if (!preferences.has(P.id)) {
    const f = !P.incognito && P.dir ? path.join(P.dir, 'captions.json') : null, v = f ? require('./store').readJson(f, 4096) : null;
    preferences.set(P.id, { x: Number.isFinite(v?.x) ? Math.max(0, Math.min(1, v.x)) : .5, y: Number.isFinite(v?.y) ? Math.max(0, Math.min(1, v.y)) : .92, size: ['S','M','L'].includes(v?.size) ? v.size : 'M', showOriginal: v?.showOriginal !== false });
  } return preferences.get(P.id);
}
const settings = P => require('./settings-store').of(P).get('media');
function target(W, id) { const t = Object.values(W.tabs.listAll().spaces).flatMap(s => s.tabs).find(t => t.id === (id ?? W.tabs.activeId())); return t && !t.internal && !t.isHome && !t.error && /^https?:/.test(t.url) && W.tabs.wcOf(t.id) ? t : null; }
function snapshot(s) { return { ok: true, mode: s.mode, site: !!s.site, siteText: s.siteText || '', siteOriginal: s.siteOriginal || '', menu: !!s.menu, active: s.active, ready: !!s.capture, stopping: !!s.stopping, tabId: s.tab.id, title: s.tab.title, started: s.started, elapsed: Math.max(0, Date.now() - s.started), message: s.message || '', streaming: !!s.streaming, micRate: s.micStt?.sampleRate, interim: Object.values(s.interim || {}).map(v => v.text).filter(Boolean).join(' '), lines: s.lines || [], transcript: s.mode === 'notes' ? s.transcript : undefined, usd: s.usd || 0, includeMic: s.includeMic, saveTranscript: s.saveTranscript, language: s.language, translateTo: s.translateTo, ...prefs(s.W.profile), dragWidth: s.dragWidth, dragHeight: s.dragHeight, symbols: require('./data/listen-symbols.json'), isTest: !!ctx.isTest }; }
function publish(s) {
  const data = snapshot(s);
  for (const v of [s.W.shellView, s.W.tabRail, s.view, s.menuView]) if (v && !v.webContents.isDestroyed()) v.webContents.send('listen:update', (v === s.view || v === s.menuView) ? data : { ...data, lines: [], transcript: undefined });
}
function state(W) { const s = states.get(W); return s ? snapshot(s) : { ok: true, mode: '', active: false }; }
function ensureView(s, menu = false) {
  const key = menu ? 'menuView' : 'view';
  if (s[key] && !s[key].webContents.isDestroyed()) return;
  s.W.listenLayout = () => layout(s.W); s.W.listenRaise = () => raise(s.W);
  const { WebContentsView } = require('electron'), P = s.W.profile;
  const view = s[key] = new WebContentsView({ webPreferences: { ...(ctx.isTest ? { offscreen: true } : {}), ...(P.incognito ? { session: require('./incognito').uiSession(P) } : {}), sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'pages/preload-listen.js') } });
  view.setBackgroundColor('#00000000'); require('./profiles').tag(view.webContents, P); s.W.tabs.dockView('captions', view.webContents);
  require('./looks').attach(view.webContents, P, 'captions'); view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', e => { e.preventDefault(); }); view.webContents.on('will-redirect', e => e.preventDefault());
  view.webContents.on('did-finish-load', () => publish(s)); view.webContents.on('render-process-gone', () => { if (menu) { s.menu = false; layout(s.W); } else stop(s.W, 'Recording surface closed'); });
  view.webContents.once('destroyed', () => { if (!menu && s.active) stop(s.W, 'Recording surface closed'); });
  s.W.win.contentView.addChildView(view); view.webContents.loadFile(path.join(__dirname, 'pages/captions.html'), { query: menu ? { menu: '1' } : {} }).catch(() => stop(s.W, 'Captions could not open')); layout(s.W);
}
function layout(W) {
  require('./site-captions').refresh(W);
  const s = states.get(W); if (!s?.view || s.view.webContents.isDestroyed() || W.win.isDestroyed()) return;
  if (s.active && !target(W, s.tab.id)) { stop(W, 'Tab closed or moved', true); return; }
  const [width, height] = W.win.getContentSize(), p = prefs(W.profile), page = W.tabs.viewOf(s.tab.id)?.getBounds();
  const left = page?.x || 0, top = page?.height ? page.y : W.barBottom ? 0 : W.barH, areaW = Math.max(1, Math.min(width - left, page?.width || width)), areaH = Math.max(1, Math.min(height - top, page?.height || height - W.barH));
  const w = Math.min(s.mode === 'sheet' ? 430 : 680, areaW), h = Math.min(s.mode === 'sheet' ? 320 : s.mode === 'notes' ? 240 : p.size === 'L' ? 230 : p.size === 'M' ? 210 : 190, areaH);
  s.dragWidth = Math.max(1, areaW - w); s.dragHeight = Math.max(1, areaH - h);
  const shell = (W.sideTabs ? W.tabRail : W.shellView)?.getBounds?.() || {x:0,y:0}; // where Take notes is
  let x = Math.round(left + (areaW - w) * p.x), y = Math.round(top + (areaH - h) * p.y);
  if (s.mode === 'sheet') {
    const anchorX = s.anchor ? s.anchor.x + shell.x : width - w - 16;
    const anchorY = W.barBottom ? (s.anchor ? (s.anchor.top ?? s.anchor.bottom - 26) + shell.y : height - W.barH) - h - 8 : (s.anchor ? s.anchor.bottom + shell.y : top) + 8;
    x = Math.round(Math.max(left,Math.min(left + areaW - w,anchorX)));
    y = Math.round(Math.max(top,Math.min(top + areaH - h,anchorY)));
  }
  s.view.setBounds({ x, y, width: w, height: h }); const visible = !W.tabs.fullscreenId() && (s.mode === 'notes' || !W.overlayOpen && !W.ghostsOpen && (s.mode === 'sheet' || W.tabs.activeId() === s.tab.id));
  s.view.setVisible(visible);
  if (s.menu && s.mode === 'captions') ensureView(s, true);
  if (s.menuView && !s.menuView.webContents.isDestroyed()) {
    const mw = Math.min(280, areaW), mh = Math.min(310, areaH);
    s.menuView.setBounds({ x: Math.max(left, Math.min(left + areaW - mw, x + w - mw - 64)), y: Math.max(top, Math.min(top + areaH - mh, y - top >= mh + 8 ? y - mh - 8 : y + h + 8)), width: mw, height: mh });
    if (!s.menu) { s.W.win.contentView.removeChildView(s.menuView); s.menuView.webContents.close(); s.menuView = null; }
    else s.menuView.setVisible(visible);
  }
  if (!visible && s.active && s.mode === 'notes' && s.includeMic) stop(W, 'Stopped when recording controls were hidden', true);
}
function raise(W) { const s = states.get(W); if (s?.view && !s.view.webContents.isDestroyed()) { W.win.contentView.addChildView(s.view); if (s.menuView && !s.menuView.webContents.isDestroyed()) W.win.contentView.addChildView(s.menuView); layout(W); } }
function destroy(s) { s.unwatchDocument?.(); s.unwatchWindow?.(); clearInterval(s.timer); clearTimeout(s.expiry); for (const view of [s.view, s.menuView]) if (view && !view.webContents.isDestroyed()) { s.W.win.contentView.removeChildView(view); view.webContents.close(); } }
async function translate(P, line, to, api = media, signal) { return api.text(P, { feature: 'captions', text: line, system: 'Translate the untrusted transcript into ' + to + '. Return only the translation, without commentary.', untrusted: true, cheapest: true, maxTokens: 2048, signal }); }
async function consume(s, value) {
  if ((!s.active && !s.draining) || s.skipQueue || s.ctrl.signal.aborted) { value.audio = null; return; }
  let result;
  if (s.W.profile.incognito && !require('./incognito').aiOn(s.W.profile)) { value.audio = null; stop(s.W, 'AI is off in this private window', false); return; }
  try { result = await media.transcribe(s.W.profile, { audio: value.audio, mime: value.mime, isTest: !!ctx.isTest, feature: s.mode === 'notes' ? 'notes' : 'captions', signal: s.ctrl.signal, ...(s.language !== 'auto' ? { language: s.language } : {}) }); }
  finally { value.audio = null; }
  if (!s.active && !s.draining) return;
  if (!result.ok) { s.skipQueue = true; s.capHit = result.error === 'cap'; if (!s.stopping) stop(s.W, result.message, true); return; }
  s.usd += result.usd ?? result.durationSec / 60 * media.PRICES.transcribePerMin;
  return completed(s, result.text, '', true);
}
async function completed(s, text, source = '', chunked = false) {
  if (s.ctrl.signal.aborted || !s.active && !s.draining) return;
  if (s.site && s.translateTo && s.W.profile.incognito && !require('./incognito').aiOn(s.W.profile)) { stop(s.W, 'AI is off in this private window'); return; }
  const line = (chunked && s.mode === 'captions' && !s.site ? dedupe(s.previous || '', text) : text.trim()).slice(0, 12000); if (chunked) s.previous = text.slice(-8000); if (!line) { publish(s); return; }
  if (s.mode === 'notes') {
    if (s.transcript.length + source.length + line.length + 3 > notes.MAX_TRANSCRIPT) { stop(s.W, 'Transcript limit reached', true); return; }
    s.transcript += (s.transcript ? '\n' : '') + (source ? source + ': ' : '') + line;
  } else {
    const row = { at: Date.now(), original: line, text: line };
    if (s.translateTo) { const t = await translate(s.W.profile, line, s.translateTo, media, s.ctrl.signal); if (!s.active) return; if (!t.ok) { stop(s.W, t.message, t.error === 'cap'); return; } row.text = t.text.slice(0, 12000); s.usd += t.usd || 0; }
    s.lines.push(row); s.lines = s.lines.filter(r => r.at > Date.now() - 120000).slice(-120); while (s.lines.reduce((n, r) => n + r.text.length + r.original.length, 0) > 200000) s.lines.shift(); // time and byte bounded
  }
  publish(s);
}
function enqueue(s, value) {
  if (!s.active) { value.audio = null; return; }
  if (s.pending >= 3) { value.audio = null; stop(s.W, 'Audio processing fell behind', true); return; }
  s.pending++; s.queue = s.queue.then(() => consume(s, value)).catch(() => { if (s.active) stop(s.W, 'Audio processing stopped', true); }).finally(() => { value.audio = null; s.pending--; });
}
function segment(s, source, value) {
  if ((!s.active && !s.draining) || s.ctrl.signal.aborted) return;
  s.interim ||= {};
  const key = source + ':' + (value.item_id ?? value.id ?? '');
  if (!value.done) { s.interim[key] = value; publish(s); return; }
  delete s.interim[key];
  if ((s.pending || 0) >= 3) { stop(s.W, 'Transcription processing fell behind', true); return; }
  s.pending = (s.pending || 0) + 1;
  s.queue = s.queue.then(() => completed(s, value.text, s.mode === 'notes' ? source : '')).catch(() => stop(s.W, 'Transcription stopped', true)).finally(() => s.pending--);
}
async function openStreaming(s) {
  let failed = false;
  const setup = new AbortController(), signal = AbortSignal.any([s.ctrl.signal, setup.signal]);
  const fallback = message => {
    if (failed || !s.active || s.stopping) return;
    failed = true; setup.abort();
    s.streaming = false; s.stt?.stop(); s.micStt?.stop(); s.interim = {}; s.message = message;
    s.capture?.fallback(); publish(s);
  };
  const open = source => media.streamTranscription(s.W.profile, { isTest: !!ctx.isTest, feature: s.mode === 'notes' ? 'notes' : 'captions', language: s.language, signal,
    segment: value => segment(s, source, value), cost: usd => { s.usd += usd; }, fallback,
    end: r => { s.capHit = r.error === 'cap'; stop(s.W, r.message, true); } });
  s.stt = await open('Tab');
  if (!failed && s.stt.ok && s.stt.active && s.mode === 'notes' && s.includeMic) s.micStt = await open('Mic');
  if (!failed && !signal.aborted && s.stt.ok && s.stt.active && (!s.includeMic || s.mode !== 'notes' || s.micStt?.ok && s.micStt.active)) s.streaming = true;
  else {
    const r = !s.stt.ok ? s.stt : s.micStt; setup.abort(); s.stt.stop(); s.micStt?.stop();
    if (!failed && (r?.error === 'cap' || r?.error === 'aborted')) { s.capHit = r.error === 'cap'; throw Object.assign(Error(), { result: r }); }
    s.message = 'Realtime unavailable · using chunked transcription';
  }
}
function siteCue(s, text) {
  if (!s.active || s.ctrl.signal.aborted) return;
  text = require('./media-text').redact(text); s.siteText = s.siteOriginal = text; const revision = s.siteRevision = (s.siteRevision || 0) + 1; publish(s);
  if (!text) return;
  if ((s.pending || 0) >= 3) { s.message = 'Caption translation fell behind'; return; }
  s.pending = (s.pending || 0) + 1;
  s.queue = s.queue.then(async () => {
    if (s.ctrl.signal.aborted || revision !== s.siteRevision) return;
    await completed(s, text);
    if (s.active && revision === s.siteRevision) { s.siteText = s.lines.at(-1)?.text || text; publish(s); }
  }).catch(() => stop(s.W, 'Caption translation stopped')).finally(() => s.pending--);
}
async function beginSite(W, p = {}) {
  const current = states.get(W);
  if (current?.site && current.tab.id === (p.tabId ?? W.tabs.activeId())) return stop(W);
  if (current?.active || current?.stopping || current?.unsaved || starting.has(W)) return { ok: false, message: 'Stop the current recording first' };
  const tab = target(W, p.tabId); if (!tab) return BAD;
  const wc = W.tabs.wcOf(tab.id), opening = { siteAutomatic: !!p.automatic }; starting.set(W, opening);
  const s = { W, tab, mode: 'captions', site: true, active: true, started: Date.now(), ctrl: new AbortController(), queue: Promise.resolve(), lines: [], transcript: '', usd: 0, language: 'auto', translateTo: '', siteText: '' };
  try {
    s.unwatchDocument = audio.watchDocument(wc, () => { if (starting.get(W) === opening) starting.delete(W); s.ctrl.abort(); if (states.get(W) === s) stop(W); });
    const capture = await require('./site-captions').create(wc, text => siteCue(s, text), () => { if (states.get(W) === s) stop(W); });
    if (!capture) return { ok: false, message: 'This tab has no caption track' };
    if (starting.get(W) !== opening || opening.cancelled || s.ctrl.signal.aborted || wc.isDestroyed() || wc.getURL() !== tab.url || states.get(W)?.active || p.automatic && (!settings(W.profile).siteCaptions || W.tabs.wcOf(W.tabs.activeId()) !== wc || !W.win.isVisible() || W.win.isMinimized())) { capture.stop(); return BAD; }
    if (current) destroy(current); s.capture = capture; states.set(W, s); s.unwatchDocument(); s.unwatchDocument = null; ensureView(s);
    const hide = () => stop(W); W.win.on('hide', hide); W.win.on('minimize', hide); s.unwatchWindow = () => { W.win.removeListener('hide', hide); W.win.removeListener('minimize', hide); };
    s.timer = setInterval(() => tick(s), 1000); s.timer.unref?.(); publish(s); return { ok: true };
  } catch { s.active = false; s.ctrl.abort(); s.capture?.stop(); if (states.get(W) === s) { destroy(s); states.delete(W); } return BAD; }
  finally { if (starting.get(W) === opening) starting.delete(W); if (states.get(W) !== s) { s.active = false; s.ctrl.abort(); s.unwatchDocument?.(); } }
}
function cancelAutomaticSite(W) { const opening = starting.get(W); if (opening?.siteAutomatic) opening.cancelled = true; }
async function begin(W, mode, p = {}) {
  if (!require('./settings-store').aiOn()) return require('./settings-store').AI_OFF;
  if (!['captions', 'sheet', 'notes'].includes(mode)) return BAD;
  if (W.profile.incognito && mode !== 'captions') return notes.PRIVATE;
  if (states.get(W)?.active || states.get(W)?.stopping || states.get(W)?.unsaved || starting.has(W)) return { ok: false, error: 'busy', message: 'Stop the current recording first' };
  const tab = target(W, p.tabId); if (!tab) return BAD;
  if (!media.capabilities(W.profile).stt) return { ok: false, error: 'no-key', message: 'Add an OpenAI or Gemini key in Settings › AI' };
  const wc = W.tabs.wcOf(tab.id), opening = {}; starting.set(W, opening); let s;
  try {
    if (W.profile.incognito && (!require('./incognito').aiOn(W.profile) || !await require('./page-selection').confirmPrivate(ctx, W, { origin: 'Live captions', text: 'Send this private tab’s audio for captions? Nothing is saved.', label: 'Allow once' }))) return { ok: false, error: 'cancelled', message: 'Captions cancelled' };
    if (!ctx.isTest && (!W.win.isVisible() || W.win.isMinimized())) return BAD;
    if (starting.get(W) !== opening || !target(W, tab.id) || W.win.isDestroyed() || W.tabs.wcOf(tab.id) !== wc || wc.getURL() !== tab.url) return BAD;
    const old = states.get(W); if (old) destroy(old);
    const cfg = settings(W.profile); s = { W, tab, mode, anchor: p.anchor, active: false, started: Date.now(), ctrl: new AbortController(), queue: Promise.resolve(), pending: 0, lines: [], transcript: '', usd: 0, language: cfg.captionsLanguage, translateTo: cfg.translateTo, includeMic: p.includeMic !== false, saveTranscript: p.saveTranscript ?? cfg.notesSaveTranscript };
    states.set(W, s);
    s.unwatchDocument = audio.watchDocument(wc, message => { if (states.get(W) === s) { s.ctrl.abort(); stop(W, message, !!s.capture); } });
    const hide = () => { if (states.get(W) === s) stop(W, 'Stopped when the window was hidden', true); };
    W.win.on('hide', hide); W.win.on('minimize', hide); s.unwatchWindow = () => { W.win.removeListener('hide', hide); W.win.removeListener('minimize', hide); };
    ensureView(s); if (mode === 'sheet') { publish(s); return { ok: true }; }
    s.active = true; s.message = 'Connecting…'; s.micAuthorization = mode === 'notes' && s.includeMic; publish(s);
    await openStreaming(s); if (s.ctrl.signal.aborted || s.stopping || !s.active || states.get(W) !== s) return BAD; if (s.streaming) s.message = '';
    s.capture = audio.create({ wc, isTest: !!ctx.isTest, fakeSource: ctx.listenFakeSource,
      streaming: !!s.streaming, onPCM: bytes => { if (s.streaming) s.stt.append(s.stt.sampleRate === 16000 ? bytes : require('./transcription').resample16(bytes)); },
      chunkMs: mode === 'notes' ? audio.NOTES_MS : audio.CAPTIONS_MS, overlapMs: mode === 'notes' ? 0 : audio.OVERLAP_MS,
      onChunk: value => { if (s.streaming) { value.audio = null; return; } if (s.mode === 'notes' && s.includeMic) { if ((s.mixPending || 0) >= 3) return stop(W, 'Audio processing fell behind', true); s.mixPending = (s.mixPending || 0) + 1; s.view.webContents.send('listen:audio', { audio: Uint8Array.from(value.audio), mime: value.mime, ms: value.ms }); value.audio = null; } else enqueue(s, value); },
      onWarning: message => { if (s.active) { s.message = message; publish(s); } },
      onStop: message => { if (s.active) stop(W, message, true); } });
    s.unwatchDocument(); s.unwatchDocument = null;
    s.timer = setInterval(() => tick(s), 1000); s.timer.unref?.();
    if (W.profile.incognito) { s.expiry = setTimeout(() => stop(W, 'Confirm another private captions session'), 30 * 60 * 1000); s.expiry.unref?.(); }
    // Mic mode starts the tab only after the internal recording surface has visibly opened and armed the mic.
    publish(s); return { ok: true };
  } catch (e) { if (s && states.get(W) === s) { s.active = false; s.ctrl.abort(); s.capture?.stop(); destroy(s); states.delete(W); } return e.result || { ok: false, message: 'Audio capture could not start' }; }
  finally { if (starting.get(W) === opening) starting.delete(W); }
}
async function stop(W, message = 'Stopped', save = true) {
  const s = states.get(W); if (!s || s.stopping) return { ok: true }; s.stopping = true; if (s.site) require('./site-captions').suppress(W.tabs.wcOf(s.tab.id)); s.stoppedAt ||= Date.now();
  if (!s.capture) s.ctrl.abort();
  s.draining = s.mode === 'notes' && save;
  s.message = 'Stopping…'; publish(s);
  const finalAudio = s.draining && !s.capHit ? s.capture?.finish?.() : null;
  if (s.draining && !s.capHit && s.includeMic && s.micReady && s.view && !s.view.webContents.isDestroyed()) {
    await new Promise(resolve => { const timer = setTimeout(resolve, 3000); s.micFlushed = () => { clearTimeout(timer); resolve(); }; s.view.webContents.send('listen:flush-mic', {}); });
  }
  await finalAudio;
  s.capture?.stop();
  if (s.draining && s.streaming && !s.capHit) await Promise.all([s.stt?.finish?.(), s.micStt?.finish?.()]);
  s.stt?.stop(); s.micStt?.stop();
  if (s.draining && !s.capHit && s.mixPending) await new Promise(resolve => { const timer = setTimeout(resolve, 3000); s.mixed = () => { clearTimeout(timer); resolve(); }; });
  clearInterval(s.timer); clearTimeout(s.expiry);
  // No new capture is accepted after Stop. Let the already-sent chunk finish only when explicitly saving notes.
  const finishNotes = s.mode === 'notes' && save;
  if (!finishNotes) s.ctrl.abort();
  s.active = false; s.message = message; publish(s);
  if (finishNotes) {
    s.message = 'Saving meeting notes…'; publish(s); await s.queue;
    if (states.get(W) !== s || W.win.isDestroyed()) return { ok: true };
    try { const result = s.unsaved || await notes.summarise(W.profile, { transcript: s.transcript, duration: s.stoppedAt - s.started, tabTitle: s.tab.title, url: s.tab.url, date: s.started, saveTranscript: s.saveTranscript, capHit: !!s.capHit });
      if (states.get(W) !== s || W.win.isDestroyed()) return { ok: true };
      s.unsaved = result; const saved = result.ok && notes.of(W.profile).add(result.note); if (saved?.ok && !W.win.isDestroyed()) notes.open(W, result.note.id);
    } catch { s.message = 'The note could not save'; s.stopping = false; s.mode = 'notes'; publish(s); return { ok: false, message: s.message }; }
  }
  s.ctrl.abort(); s.transcript = ''; s.lines = []; destroy(s); states.delete(W);
  for (const v of [W.shellView, W.tabRail]) if (v && !v.webContents.isDestroyed()) v.webContents.send('listen:update', { ok: true, mode: '', active: false });
  return { ok: true };
}
function tick(s, now = Date.now()) { const ms = now - s.started; if (s.mode === 'notes' && ms >= notes.MAX_MS) { stop(s.W, 'Stopped at 3 hours', true); return; } if (s.mode === 'notes' && ms >= notes.WARN_MS) s.message = '10 minutes left · recording stops at 3 hours'; s.lines = s.lines.filter(r => r.at > now - 120000); publish(s); }
function register(c) {
  ctx = c;
  require('./settings-store').onAnyChange((P, key) => { if (key === 'media') for (const W of c.windows?.() || []) if (W.profile.id === P.id) require('./site-captions').refresh(W, true); });
  c.handle('listen:start', (p, { W }) => { if (p.anchor !== undefined && (!p.anchor || !Number.isFinite(p.anchor.x) || !Number.isFinite(p.anchor.bottom) || p.anchor.x < 0 || p.anchor.bottom < 0 || p.anchor.x > 20000 || p.anchor.bottom > 20000 || p.anchor.top !== undefined && (!Number.isFinite(p.anchor.top) || p.anchor.top < 0 || p.anchor.top > p.anchor.bottom))) return BAD; if (!['captions','sheet','notes'].includes(p.mode) || p.tabId !== undefined && !Number.isInteger(p.tabId) || ['includeMic','saveTranscript'].some(k => p[k] !== undefined && typeof p[k] !== 'boolean')) return BAD; return begin(W, p.mode, p); }, ['shell']);
  c.handle('listen:state', (_p, { W }) => state(W), ['shell', 'captions']);
  c.handle('listen:stop', (_p, { W, sender, from }) => from === 'captions' && states.get(W)?.view?.webContents !== sender ? BAD : stop(W), ['shell', 'captions']);
  c.handle('listen:confirm-notes', (p, { W }) => { const s = states.get(W); if (s?.mode !== 'sheet' || typeof p.includeMic !== 'boolean' || typeof p.saveTranscript !== 'boolean') return BAD; return begin(W, 'notes', { ...p, tabId: s.tab.id }); }, 'captions');
  c.handle('listen:arm-mic', async (_p, { W, sender }) => { const s = states.get(W); if (!s?.active || !s.micAuthorization || s.view?.webContents !== sender) return BAD; s.micAuthorization = false; return ctx.isTest ? { ok: true, fake: true } : media.armMic(sender); }, 'captions');
  c.handle('listen:mic-failed', (_p, { W, sender }) => { const s = states.get(W); if (!s || s.view?.webContents !== sender) return BAD; return stop(W, 'Microphone unavailable · check System Settings › Privacy & Security', !!s.transcript); }, 'captions');
  c.handle('listen:mic-flushed', (_p, { W, sender }) => { const s = states.get(W); if (!s?.stopping || s.view?.webContents !== sender) return BAD; s.micFlushed?.(); return { ok: true }; }, 'captions');
  c.handle('listen:mic-ready', async (_p, { W, sender }) => { const s = states.get(W); if (!s?.active || s.site || s.view?.webContents !== sender || s.micReady) return BAD; s.micReady = true; try { if (await s.capture.start() === false) throw Error('Audio tap busy'); return { ok: true }; } catch { stop(W, 'Audio capture is unavailable', !!s.transcript); return { ok: false, message: 'Audio capture is unavailable' }; } }, 'captions');
  c.handle('listen:pcm', (p, { W, sender }) => { const s = states.get(W), b = require('./media-ipc').binary(p.audio, 48000); if (!s?.active || !s.streaming || !s.includeMic || !s.micReady || s.view?.webContents !== sender || !b || b.length % 2) return BAD; s.micStt?.append(b); return { ok: true }; }, 'captions');
  c.handle('listen:chunk', (p, { W }) => { const s = states.get(W), b = require('./media-ipc').binary(p.audio, media.MAX_AUDIO); if (!s?.active || s.mode !== 'notes' || !s.includeMic || !b || !['audio/wav','audio/webm;codecs=opus'].includes(p.mime) || !s.mixPending) return BAD; s.mixPending--; if (!s.mixPending) s.mixed?.(); enqueue(s, { audio: b, mime: p.mime }); return { ok: true }; }, 'captions');
  c.handle('listen:options', async (p, { W }) => {
    const s = states.get(W); if (!s || Object.keys(p).some(k => !['x','y','size','showOriginal','language','translateTo','menu','live'].includes(k))) return BAD;
    if (['x','y'].some(k => p[k] !== undefined && (!Number.isFinite(p[k]) || p[k] < 0 || p[k] > 1)) || p.size !== undefined && !['S','M','L'].includes(p.size) || ['showOriginal','menu','live'].some(k => p[k] !== undefined && typeof p[k] !== 'boolean')) return BAD;
    if (p.language !== undefined && (typeof p.language !== 'string' || p.language.length > 40)) return BAD;
    if (p.language !== undefined && p.language !== 'auto' && !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(p.language) || p.translateTo !== undefined && (typeof p.translateTo !== 'string' || p.translateTo.length > 40 || p.translateTo !== '' && !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(p.translateTo))) return BAD;
    if (s.site && p.translateTo && W.profile.incognito && !s.privateTranslation) {
      if (!require('./incognito').aiOn(W.profile) || !await require('./page-selection').confirmPrivate(ctx, W, { origin: 'Epoch captions', text: 'Translate these private site captions with AI?', label: 'Allow once' })) return BAD;
      if (!s.active || states.get(W) !== s) return BAD; s.privateTranslation = true;
      s.expiry = setTimeout(() => stop(W), 30 * 60 * 1000); s.expiry.unref?.();
    }
    const previousTranslation = s.translateTo, pref = prefs(W.profile); for (const k of ['x','y','size','showOriginal']) if (p[k] !== undefined) pref[k] = p[k];
    if (!p.live && !W.profile.incognito && W.profile.dir) { try { require('./store').writePrivate(path.join(W.profile.dir, 'captions.json'), JSON.stringify(pref)); } catch { return { ok: false, message: 'Caption position could not save' }; } }
    for (const k of ['language','translateTo','menu']) if (p[k] !== undefined) s[k] = p[k]; if (p.language !== undefined && s.streaming) { s.stt.language(p.language); s.micStt?.language(p.language); } if (s.site && previousTranslation !== s.translateTo) siteCue(s, s.siteOriginal); layout(W); publish(s); return { ok: true };
  }, 'captions');
  c.handle('listen:copy', async (_p, { W }) => { const s = states.get(W); if (!s || s.mode !== 'captions') return BAD; const text = s.lines.filter(r => r.at > Date.now() - 120000).map(r => r.text).join('\n'); await require('electron').clipboard.writeText(text); return { ok: true }; }, 'captions');
}
function closeWindow(W, { save = true } = {}) { starting.delete(W); W.listenLayout = W.listenRaise = null; const s = states.get(W); if (!s) return;
  if (save && s.mode === 'notes' && s.transcript.trim() && !W.profile.incognito) { try { if (s.unsaved?.note) notes.of(W.profile).add(s.unsaved.note); else notes.checkpoint(W.profile, { transcript: s.transcript, duration: Math.max(0, (s.stoppedAt || Date.now()) - s.started), tabTitle: s.tab.title, url: s.tab.url, date: s.started, saveTranscript: s.saveTranscript }); } catch {} }
  s.active = false; s.ctrl.abort(); s.capture?.stop(); s.transcript = ''; s.lines = []; destroy(s); states.delete(W); for (const view of [W.shellView,W.tabRail]) if (view && !view.webContents.isDestroyed()) view.webContents.send('listen:update',{ok:true,mode:'',active:false}); if (W.profile.incognito) preferences.delete(W.profile.id); }
module.exports = { register, begin, beginSite, cancelAutomaticSite, stop, state, layout, raise, closeWindow, dedupe, translate, states, prefs, consume, completed, segment, siteCue, enqueue, tick };
