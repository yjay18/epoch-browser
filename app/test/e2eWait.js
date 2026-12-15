// The chat's first wait vs mid-reply silence, and view_page, against a local fake model (scaled-down clocks); run by
// e2e.js, never a live provider. ARCHITECTURE.md 62.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, loaded, P0, mainExports }) => {
  const chatStore = require('../chat-store'), settings = require('../settings-store').of(P0), store = chatStore.of(P0);
  const wr = mainExports.windowOf(P0), tabs = wr.tabs, dockOpen = wr.dockOpen, active = tabs.activeId();
  const savedAI = settings.get('ai'), savedChat = settings.get('chat'), opened = [], chats = [], requests = [], replies = [];
  const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="900" height="300" fill="#fff"/><text x="20" y="200" font-family="Arial Black" font-size="140">TERAVERA</text></svg>';
  const server = http.createServer((req, res) => {
    if (req.url === '/logo.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml' }); return res.end(LOGO); }
    if (req.url === '/logo') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Logo fixture</title><body style="margin:0;background:#fff"><img src="/logo.svg" width="900" height="300"></body>'); }
    if (req.url === '/code') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Code fixture</title><body style="margin:0;background:#fff"><input id="otp" autocomplete="one-time-code" value="424242" style="position:absolute;left:40px;top:40px;width:320px;height:90px;font-size:64px;background:#fff;color:#fff;border:0"></body>'); }
    if (req.url === '/secret') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Members</title><input type="password">'); }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
    let raw = '';
    req.on('data', b => { raw += b; });
    req.on('end', async () => {
      requests.push(JSON.parse(raw));
      const next = replies.shift() || { text: 'Done.' };
      const line = d => 'data: ' + JSON.stringify(d) + '\n\n';
      if (next.hang) return; // a pooled connection that accepts the request but never sends headers
      await new Promise(r => setTimeout(r, next.headersAfter || 0)); // nothing at all, not even headers, until then
      if (res.destroyed) return;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (next.tool) return res.end(line({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'w' + requests.length, function: { name: next.tool, arguments: JSON.stringify(next.input || {}) } }] }, finish_reason: 'tool_calls' }] }) + 'data: [DONE]\n\n');
      res.write(line({ choices: [{ delta: { content: next.text } }] }));
      if (next.silence) { await new Promise(r => setTimeout(r, next.silence)); if (res.destroyed) return; res.write(line({ choices: [{ delta: { content: ' too late' } }] })); }
      res.end(line({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10 } }) + 'data: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const was = chatStore._setWaits({ FIRST_MS: 6000, IDLE_MS: 700, ATTEMPT_MS: 3000, WAIT_NOTE_MS: 200 });
  try {
    settings.set('ai', { provider: 'openai-compatible', model: 'gpt-4o', baseUrl: base + '/v1', mode: 'paid' }); // a model that takes pictures
    settings.set('chat.readPages', true);
    // Where a hidden window has no display surface (some sandboxes: "Current display surface not available"), the
    // picture comes from an offscreen render of the same page at the same size; page-capture still scans and masks the real tab.
    const { BrowserWindow } = require('electron');
    const open = async route => {
      const id = tabs.create({ url: base + route }); opened.push(id); await loaded(id); tabs.activate(id); await new Promise(r => setTimeout(r, 600));
      const wc = tabs.wcOf(id), real = wc.capturePage.bind(wc);
      wc.capturePage = async (...a) => { try { return await real(...a); } catch (e) {
        if (!/display surface|UnknownVizError/.test(e.message)) throw e;
        const [w, h] = await wc.executeJavaScript('[innerWidth, innerHeight]');
        const off = new BrowserWindow({ show: false, width: w, height: h, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true } });
        try { await off.loadURL(wc.getURL()); await new Promise(r => setTimeout(r, 500)); return await off.webContents.capturePage(); } finally { off.destroy(); } } };
      return id;
    };
    await open('/logo');
    if (!wr.dockOpen) await S('epoch.chat.open()');
    const D = js => wr.dock.webContents.executeJavaScript(js, true);
    await until(() => !wr.dock.webContents.isLoading() && D(`typeof send === 'function'`));
    const notes = []; let stopAvailable = false;
    const say = async (text, stopWhenWaiting = false) => {
      await D(`(() => { newChat(); S.provider = 'custom'; S.model = 'gpt-4o'; const t = document.getElementById('input'); t.value = ${JSON.stringify(text)}; send(); return true; })()`);
      await until(() => D('S.busy || !!S.live'), 4000, 20);
      await until(async () => {
        const note = await D(`[...document.querySelectorAll('.msg.ai .wait')].map(n => n.textContent).join('')`); notes.push(note);
        if (/^Waiting for /.test(note)) {
          stopAvailable ||= await D(`!document.getElementById('stop').hidden && !document.getElementById('stop').disabled`);
          if (stopWhenWaiting) { await D(`document.getElementById('stop').click(); true`); stopWhenWaiting = false; }
        }
        return !await D('S.busy || !!S.live');
      }, 12000, 50);
      const id = await D('S.chatId'); if (id) chats.push(id);
      return D(`(() => { const m = [...document.querySelectorAll('.msg.ai')].at(-1); return { text: m?.querySelector('.md')?.textContent || '', note: m?.querySelector('.note')?.textContent || '', stopped: S.messages.at(-1)?.stopped === true, reads: [...(m?.querySelectorAll('.tool-step[data-state=done]') || [])].map(n => n.textContent) }; })()`);
    };

    replies.push({ headersAfter: 1800, text: 'Late but fine.' });
    let r = await say('Hello?');
    check('wait: a first byte after 1.8 s (inside the 6 s first wait, past the 0.7 s silence) still answers', r.text === 'Late but fine.' && !r.note, r);
    check('wait: "Waiting for …" shows until the first output', notes.some(n => /^Waiting for 127\.0\.0\.1/.test(n)), [...new Set(notes)]);

    check('wait: Stop stays available while the provider is silent', stopAvailable);
    replies.push({ hang: true });
    r = await say('Wait for this answer', true);
    check('wait: Stop ends a pending first answer', r.stopped && !r.text, r);
    const transport = require('../http'), realFresh = transport.fresh; let freshened = 0;
    transport.fresh = async () => { freshened++; await realFresh(); };
    try {
      const before = requests.length;
      replies.push({ hang: true }, { text: 'Fresh connection.' });
      r = await say('Try another connection');
      check('wait: a silent header attempt is retried once on a fresh connection', r.text === 'Fresh connection.' && requests.length === before + 2 && freshened === 1, { r, freshened });
    } finally { transport.fresh = realFresh; }

    replies.push({ text: 'Starting', silence: 1500 });
    r = await say('Tell me more');
    check('wait: mid-reply silence past 0.7 s fails with the truthful message, keeping the start', r.text === 'Starting' && /went quiet for 0\.7 s mid-reply · the request reached it; the reply so far is kept and nothing from this step ran/.test(r.note), r);

    const n = requests.length;
    replies.push({ tool: 'view_page' }, { text: 'It looks like Arial Black.' });
    r = await say('Which font is this logo?');
    const toolTurn = requests[n + 1];
    const pic = toolTurn && JSON.stringify(toolTurn.messages).match(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/);
    check('view_page: the tool is offered to a model that takes pictures', (requests[n]?.tools || []).some(t => t.function?.name === 'view_page'));
    check('view_page: the model sees a JPEG of the page', !!pic && r.text === 'It looks like Arial Black.' && r.reads.includes('Viewed Logo fixture · 127.0.0.1'), { r, pic: !!pic });
    if (pic) {
      const { nativeImage } = require('electron'), img = nativeImage.createFromDataURL(pic[0]), size = img.getSize();
      check('view_page: about 1× the page, at most 1280 wide', size.width > 0 && size.width <= 1280, size);
    }

    await open('/code');
    const m = requests.length;
    replies.push({ tool: 'view_page' }, { text: 'Seen.' });
    await say('What does this page look like?');
    const codePic = JSON.stringify(requests[m + 1]?.messages || []).match(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/);
    if (codePic) {
      const { nativeImage } = require('electron'), img = nativeImage.createFromDataURL(codePic[0]), bmp = img.toBitmap(), w = img.getSize().width;
      const at = (x, y) => { const i = (y * w + x) * 4; return [bmp[i], bmp[i + 1], bmp[i + 2]]; }; // BGRA
      const inside = [[100, 80], [200, 85], [300, 90]].map(([x, y]) => at(x, y));
      check('view_page: a one-time-code field is painted over (white on white unmasked)', inside.every(p => p.every(v => v < 60)), inside);
    } else check('view_page: a one-time-code page gives a picture', false, requests[m + 1]?.messages?.slice(-2));

    await open('/secret');
    const k = requests.length;
    replies.push({ tool: 'view_page' }, { text: 'Refused.' });
    await say('What does this page look like?');
    const refused = JSON.stringify(requests[k + 1]?.messages || []);
    check('view_page: pictures do not persist in the saved chat', store._chats().filter(c => chats.includes(c.id)).every(c => !JSON.stringify(c.messages).includes('"type":"image"') && !JSON.stringify(c.messages).includes('data:image/jpeg')));
    check('view_page: a password page is refused like read_page, no picture', /password field/.test(refused) && !/data:image/.test(refused), refused.slice(-300));
  } finally {
    chatStore._setWaits(was);
    for (const id of chats) await store.remove(id);
    settings.set('ai', savedAI); settings.set('chat', savedChat);
    for (const id of opened) tabs.close(id);
    tabs.activate(active);
    if (!dockOpen && wr.dockOpen) await S('epoch.chat.toggle()');
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
};
