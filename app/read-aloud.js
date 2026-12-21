// Owner-only read-aloud extraction and player lifetime. Text stays in memory; the website never receives media IPC.
'use strict';
(function (root) {
  function sentences(text) {
    if (typeof text !== 'string' || text.length > 200000) return [];
    // Keep uninterrupted passages short enough to prefetch and play one Realtime response at a time.
    const out = [], max = 800;
    for (const m of text.matchAll(/[^.!?。！？\n]+(?:[.!?。！？]+["'”’)]*)?|\S+/gu)) {
      let start = m.index, value = m[0]; const trim = value.length - value.trimStart().length; start += trim; value = value.trim();
      while (value) {
        let cut = Math.min(max, value.length); if (cut < value.length) { const space = value.lastIndexOf(' ', cut); if (space > max / 2) cut = space; if (/[\uD800-\uDBFF]/.test(value[cut - 1])) cut--; }
        const part = value.slice(0, cut).trimEnd(); if (part) out.push({ text: part, start, end: start + part.length });
        value = value.slice(cut); const skip = value.length - value.trimStart().length; start += cut + skip; value = value.trimStart();
      }
    }
    return out;
  }
  function safeReading(text) {
    const matches = [...text.matchAll(new RegExp(require('./history').KEYISH.source, 'g'))];
    let delta = 0;
    const ranges = matches.map(m => { const r = { original: m.index, length: m[0].length, start: m.index - delta }; delta += m[0].length - 12; return r; });
    const toPage = offset => { let shift = 0; for (const r of ranges) { if (offset < r.start) break; if (offset < r.start + 12) return r.original; shift += r.length - 12; } return offset + shift; };
    const fromPage = offset => { let shift = 0; for (const r of ranges) { if (offset < r.original) break; if (offset < r.original + r.length) return r.start; shift += r.length - 12; } return offset - shift; };
    return { text: require('./media-text').redact(text), toPage, fromPage };
  }
  const position = (chunks, offset) => { const at = chunks.findIndex(c => c.end > offset); return at < 0 ? Math.max(0, chunks.length - 1) : at; };
  if (typeof module === 'object') module.exports = { safeReading, sentences, position, register, start, layout, watch, menuItems, dispose: stop, privateAllowed: W => !!sessions.get(W)?.privateConfirmed }; else root.EpochReadAloud = { sentences, position };
  let ctx;
  const sessions = new WeakMap(), requests = new WeakMap();
  const exec = (wc, op, arg = {}) => wc.executeJavaScriptInIsolatedWorld(1009, [{ code: `(${require('./read-aloud-page').readAloudPage})(${JSON.stringify(op)},${JSON.stringify(arg)})` }], true);
  const bad = message => ({ ok: false, error: 'bad-input', message });
  function stop(W) {
    requests.set(W, (requests.get(W) || 0) + 1);
    const s = sessions.get(W); if (!s) return;
    sessions.delete(W); clearInterval(s.timer);
    if (!s.wc.isDestroyed()) exec(s.wc, 'stop').catch(() => {});
    const view = W.readAloudView; W.readAloudView = null;
    if (view) { try { W.win.contentView.removeChildView(view); view.webContents.close(); } catch {} }
  }
  async function start(W, tabId, opts = {}) { // opts.listen: §197's queue (plays at once; Finished asks for the next)
    const m = W.tabs, id = tabId ?? m.activeId(), t = m.list().tabs.find(t => t.id === id), wc = m.wcOf(id);
    if (!ctx || !wc || !t || t.internal || t.isHome || !/^https?:/.test(t.url)) return bad('Choose a web page');
    const documents = require('./page-document'), document = documents.snapshot(wc);
    stop(W); const request = requests.get(W);
    let token;
    if (W.profile.incognito) {
      if (!require('./incognito').aiOn(W.profile)) return bad('Turn on AI for this private window first');
      if (!await require('./page-selection').confirmPrivate(ctx, W, { origin: 'Read aloud', text: 'Read this private page aloud for this use?', label: 'Allow once' })) return bad('Cancelled');
      token = true;
    }
    if (requests.get(W) !== request || !m.has(id) || !documents.current(wc, document)) return bad('The page changed');
    const extracted = await exec(wc, 'extract');
    if (requests.get(W) !== request) return bad('Stopped');
    if (!extracted?.text?.trim() || !documents.current(wc, document) || !m.has(id)) { if (!wc.isDestroyed()) exec(wc, 'stop').catch(() => {}); return bad('No readable text here'); }
    const { WebContentsView } = require('electron'), path = require('node:path');
    const view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'shell/preload-read-player.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, ...(W.profile.incognito ? { session: require('./incognito').uiSession(W.profile) } : {}), ...(ctx.isTest ? { offscreen: true } : {}) } });
    W.readAloudView = view;
    require('./profiles').tag(view.webContents, W.profile); require('./looks').attach(view.webContents, W.profile, 'shell');
    view.setBackgroundColor('#00000000');
    view.webContents.on('will-navigate', e => e.preventDefault()); view.webContents.on('will-redirect', e => e.preventDefault()); view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const s = { wc, id, document, url: wc.getURL(), ...extracted, ...safeReading(extracted.text), title: require('./media-text').redact(extracted.title), view, privateConfirmed: token, listen: opts.listen === true };
    s.start = s.fromPage(s.start || 0);
    W.readAloudLayout = () => layout(W);
    sessions.set(W, s); W.win.contentView.addChildView(view);
    s.timer = setInterval(async () => {
      if (!documents.current(wc, s.document) || !m.has(id)) return stop(W);
      try { const offset = await exec(wc, 'poll'); if (Number.isInteger(offset) && offset >= 0 && sessions.get(W) === s) view.webContents.send('read-aloud:jump', { offset: s.fromPage(offset) }); } catch { stop(W); }
    }, 250); s.timer.unref?.();
    await view.webContents.loadFile(path.join(__dirname, 'shell/read-player.html'));
    layout(W); return { ok: true };
  }
  function layout(W) {
    const s = sessions.get(W); if (!s || !W.readAloudView || W.win.isDestroyed()) return;
    const visible = W.tabs.activeId() === s.id && W.tabs.fullscreenId() == null;
    const [width, height] = W.win.getContentSize(), page = W.tabs.viewOf(s.id)?.getBounds();
    const w = Math.min(470, Math.max(220, (page?.width || width) - 24)), h = 150;
    W.readAloudView.setBounds({ x: Math.max(0, (page?.x || 0) + (page?.width || width) - w - 12), y: Math.max(W.barH || 0, (page?.y || 0) + (page?.height || height) - h - 12), width: w, height: h });
    W.readAloudView.setVisible(visible);
  }
  function watch(W, id, wc) {
    const reset = (_e, _url, inPlace, main) => { if (main !== false && !inPlace && sessions.get(W)?.id === id) stop(W); };
    const gone = () => { if (sessions.get(W)?.id === id) stop(W); };
    const request = (_e, input) => {
      if (!['mouseDown', 'keyDown'].includes(input?.type)) return;
      setTimeout(async () => { if (wc.isDestroyed()) return; try { const clicked = await wc.executeJavaScriptInIsolatedWorld(1009, [{ code: 'window.__epochReading?.takeReadAloudRequest?.() || false' }]); if (clicked && W.tabs.activeId() === id) await start(W, id); } catch {} }, 50).unref?.();
    };
    wc.on('before-mouse-event', request); wc.on('before-input-event', request);
    wc.on('did-start-navigation', reset); wc.on('render-process-gone', gone); wc.once('destroyed', gone);
    return () => { wc.removeListener('before-mouse-event', request); wc.removeListener('before-input-event', request); gone(); wc.removeListener('did-start-navigation', reset); wc.removeListener('render-process-gone', gone); wc.removeListener('destroyed', gone); };
  }
  function menuItems(id, params, P) {
    if (!params.selectionText?.trim() || params.isEditable) return [];
    const W = ctx?.windows().find(W => W.profile === P && W.tabs.has(id)), wc = W?.tabs.wcOf(id);
    if (!W || !wc || params.frame && params.frame !== wc.mainFrame) return [];
    const document = require('./page-document').snapshot(wc);
    return [{ label: 'Read aloud', click: () => { if (require('./page-document').current(W.tabs.wcOf(id), document)) start(W, id).catch(() => {}); } }];
  }
  function register(c) {
    ctx = c;
    c.handle('read-aloud:start', (_p, { W }) => start(W));
    c.handle('read-aloud:data', (_p, { W }) => { const s = sessions.get(W); return s ? { ok: true, text: s.text, start: s.start, title: s.title, privateConfirmed: !!s.privateConfirmed, listen: !!s.listen, settings: require('./media-config').playbackSettings(require('./settings-store').of(W.profile).get('media')), ...require('./media-ai').capabilities(W.profile), isTest: !!ctx.isTest, prices: require('./media-ai').PRICES, symbols: require('./data/voice-symbols.json') } : bad('Stopped'); }, 'read-player');
    c.handle('read-aloud:highlight', async (p, { W }) => {
      const s = sessions.get(W);
      if (!s || Object.keys(p).some(k => !['start', 'end'].includes(k)) || !Number.isInteger(p.start) || !Number.isInteger(p.end) || p.start < 0 || p.end <= p.start || p.end > s.text.length || !require('./page-document').current(s.wc, s.document)) return bad('The page changed');
      return { ok: !!await exec(s.wc, 'highlight', { start: s.toPage(p.start), end: s.toPage(p.end) }) };
    }, 'read-player');
    c.handle('read-aloud:stop', (_p, { W }) => { stop(W); require('./listen-queue').stopped(W); return { ok: true }; }, ['shell', 'read-player']);
    c.handle('read-aloud:finished', (_p, { W }) => (sessions.get(W)?.listen ? require('./listen-queue').finished(W) : { ok: true, done: true }), 'read-player'); // §197
    c.handle('read-aloud:reader-request', (_p, { W }) => start(W));
  }
})(typeof window === 'undefined' ? globalThis : window);
