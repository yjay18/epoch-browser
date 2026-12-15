// Hidden phase 9 (§212): pictures dropped or pasted into chat. A loopback model and fixture pictures only; the model
// setting is put back afterwards.
'use strict';
const http = require('node:http');
const C215 = url => { const z = url && require('electron').nativeImage.createFromDataURL(url).getSize(); return !!z && z.height > z.width * 1.5; };
const WAV = (() => { const n = 8000, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; })();
module.exports = async ({ check, until, tabs, loaded, P0, mainExports }) => {
  const store = require('../settings-store').of(P0), chat = require('../chat-store').of(P0), previous = tabs.activeId();
  const saved = { ai: store.get('ai'), pick: chat.catalog().pick }, requests = [], open = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/tone.wav') { res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': WAV.length }); return res.end(WAV); }
    if (req.url === '/detached') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>waiting</title><script>const a = new Audio("/tone.wav"); a.loop = true; a.play().then(() => { document.title = "played"; }, e => { document.title = "refused:" + e.name; });</script>'); }
    if (!req.url.startsWith('/v1/')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Page</title><p>ok'); }
    let raw = ''; req.on('data', d => raw += d); req.on('end', () => {
      requests.push(JSON.parse(raw || '{}'));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'A grey square.' }, finish_reason: 'stop' }] }) + '\n\n');
      res.end('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    store.set('ai', { provider: 'openai-compatible', baseUrl: base + '/v1', model: 'gpt-4o-p9', mode: 'paid' });
    const png = require('electron').nativeImage.createFromBitmap(Buffer.alloc(8 * 8 * 4, 160), { width: 8, height: 8 }).toPNG().toString('base64');
    const CT = tabs.openChat(); open.push(CT); await loaded(CT);
    const C = js => tabs.wcOf(CT).executeJavaScript(js);
    await until(() => C(`typeof attachFile === 'function'`), 5000);
    const file = (name, type, b64) => `new File([Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0))], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`;
    const drop = f => C(`(() => { const dt = new DataTransfer(); dt.items.add(${f}); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
    const chip = () => C(`(c => c.hidden ? null : { name: c.querySelector('.selection-name')?.textContent, buttons: [...c.querySelectorAll('.selection-actions button')].map(b => b.textContent) })(document.getElementById('selectionChip'))`);

    // Inspect a local image at actual size, return to Fit and dismiss without
    // losing the file or changing the draft, even if the image is very wide.
    const wide = require('electron').nativeImage.createFromBitmap(Buffer.alloc(1750 * 200 * 4, 176), { width:1750, height:200 }).toPNG().toString('base64');
    await drop(file('panorama.png', 'image/png', wide));
    if (!await until(async () => (await chip())?.name === 'panorama.png')) throw Error('Missing panorama');
    await C(`$('selectionChip').querySelector('.attachment-open').click(); true`);
    const fit = !!await until(() => C(`!$('previewCrop').hidden && !$('previewSize').disabled &&
      $('previewImage').clientWidth < $('previewImage').naturalWidth`));
    check('400 actual size scrolls within the dialog, then returns to Fit', fit && await C(`(() => {
      const crop = $('previewCrop'), size = $('previewSize');
      size.click();
      const actual = $('previewImage').clientWidth === 1750 && crop.scrollWidth > crop.clientWidth &&
        crop.scrollLeft > 0 && $('attachmentPreview').scrollWidth <= $('attachmentPreview').clientWidth;
      size.click();
      return actual && crop.scrollWidth <= crop.clientWidth && size.getAttribute('aria-pressed') === 'false';
    })()`));
    const sender = tabs.wcOf(CT);
    for (const type of ['keyDown','keyUp']) sender.sendInputEvent({type, keyCode:'Escape'});
    const dismissed = !!await until(() => C(`!$('attachmentPreview').open && !$('previewImage').hasAttribute('src') &&
      document.activeElement === $('selectionChip').querySelector('.attachment-open') && selection?.text === 'panorama.png'`));
    check('400 Escape returns to the intact file and releases the preview', dismissed);
    if (!dismissed) await C('closePreview()');

    // §212: a dropped picture becomes the attachment, with Ask and Remove only (no page behind it)
    await drop(file('square.png', 'image/png', png));
    check('212 a picture dropped on chat is attached with Ask and Remove', !!await until(async () => JSON.stringify(await chip()) === JSON.stringify({ name: 'square.png', buttons: ['Ask', 'Remove'] }), 5000), await chip());
    const id = await C('selection.id');
    let n = requests.length;
    await C(`$('selectionChip').querySelector('.attachment-open').click(); true`);
    check('400 reviewing a picture uses only the local file', !!await until(() => C(`
      $('attachmentPreview').open && $('previewImage').naturalWidth && !$('previewCrop').hidden &&
      $('previewImage').src === ${JSON.stringify('data:image/png;base64,' + png)} && $('previewWords').hidden`)) && requests.length === n);
    check('400 Done clears the decoded picture and returns focus to Preview', await C(`(() => {
      $('previewDone').click();
      return !$('attachmentPreview').open && !$('previewImage').hasAttribute('src') &&
        document.activeElement === $('selectionChip').querySelector('.attachment-open');
    })()`));
    const sent = await chat.send({ provider: 'custom', model: 'gpt-4o-p9', text: 'What is this?', selectionId: id });
    const parts = requests.slice(n).at(-1)?.messages?.at(-1)?.content;
    check('212 the model is sent the picture with the question', sent.ok && Array.isArray(parts) && parts.some(p => p.type === 'image_url' && p.image_url.url === 'data:image/png;base64,' + png) && parts.some(p => p.type === 'text' && p.text.includes('What is this?')), { sent, parts: JSON.stringify(parts)?.slice(0, 300) });
    const user = sent.ok ? (await chat.getChat(sent.chatId)).chat.messages.find(m => m.role === 'user') : null;
    check('212 the sent message names the picture', user?.refs?.[0]?.title === 'Image · square.png', user?.refs);

    // a model that cannot see pictures is refused before anything is sent
    await C(`selection = null; renderSelection(); true`);
    await C(`(() => { const dt = new DataTransfer(); dt.items.add(${file('pasted.png', 'image/png', png)}); document.getElementById('input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
    check('212 a pasted picture is attached too', !!await until(async () => (await chip())?.name === 'pasted.png', 5000), await chip());
    n = requests.length;
    const blind = await chat.send({ provider: 'custom', model: 'p9-text', text: 'What is this?', selectionId: await C('selection.id') });
    check('212 a model that cannot see pictures is refused, nothing sent', !blind.ok && /can.t see pictures/.test(blind.message) && requests.length === n, blind);

    await C(`selection = null; renderSelection(); true`);
    await drop(file('archive.zip', 'application/zip', Buffer.from('not a zip').toString('base64')));
    check('212 an unsupported dropped file is refused with a reason', !!await until(() => C(`document.getElementById('status').textContent.includes('PNG, JPEG, WebP, PDF or text file') && document.getElementById('selectionChip').hidden`), 3000));
    await C(`status(''); true`);
    await drop(file('fake.png', 'image/png', Buffer.from('not a png').toString('base64')));
    check('212 bytes that are not a picture are refused by main', !!await until(() => C(`document.getElementById('status').textContent.includes('PNG, JPEG, WebP, PDF or text file') && document.getElementById('selectionChip').hidden`), 3000));

    // §216: every page, private or not, keeps WebRTC to the default network's public address
    check('216 web pages use WebRTC on the default public address only', [tabs.wcOf(previous), tabs.wcOf(CT)].filter(Boolean).every(w => w.getWebRTCIPHandlingPolicy() === 'default_public_interface_only'));

    // §217: a site asking for a client certificate shows a select of their names in its window; the pick goes to Chromium
    {
      const W = mainExports.windowOf(P0), shell = W.shellView.webContents, web = tabs.create({ url: base + '/cert', activate: true }); open.push(web); await loaded(web);
      const certs = [{ subjectName: 'Fixture Person', issuerName: 'Fixture CA' }, { subjectName: 'Fixture Work', issuerName: 'Fixture CA' }];
      const ask = () => new Promise(resolve => require('electron').app.emit('select-client-certificate', { preventDefault() {} }, tabs.wcOf(web), base + '/cert', certs, resolve));
      const card = () => [...W.prompts.values()].find(p => p.ask.kind === 'client-cert');
      const within = p => Promise.race([p, new Promise(r => setTimeout(() => r('timeout'), 5000))]);
      let got = ask();
      check('217 a certificate request shows the certificates by name, with Don\u2019t use one', !!await until(() => shell.executeJavaScript(`[...document.querySelectorAll('#promptChoices select option')].map(o => o.textContent).join('|') === 'Fixture Person · Fixture CA|Fixture Work · Fixture CA' && [...document.querySelectorAll('#promptChoices button')].map(b => b.textContent).join('|') === 'Use|Don’t use one'`), 5000),
        await shell.executeJavaScript(`document.getElementById('promptChoices')?.textContent`));
      await new Promise(r => setTimeout(r, 800)); // the bar ignores clicks on a card that has only just appeared
      await shell.executeJavaScript(`(s => { s.value = 'cert:1'; s.dispatchEvent(new Event('change')); document.querySelector('#promptChoices button.lead').click(); return true; })(document.querySelector('#promptChoices select'))`);
      const used = await within(got); check('217 Use sends the picked certificate', used === certs[1] && !card(), used);
      got = ask(); await until(card, 5000); await new Promise(r => setTimeout(r, 800));
      await shell.executeJavaScript(`[...document.querySelectorAll('#promptChoices button')].find(b => b.textContent === 'Don’t use one').click(); true`);
      const none = await within(got); check('217 Don\u2019t use one sends none', none === undefined && !card(), none);
    }

    // §218: autoplay off also refuses sound a page starts in code without adding it to the page
    {
      const sw = require('../site-switches'), savedSwitches = store.get('siteSwitches');
      try {
        const run = async () => { const id = tabs.create({ url: base + '/detached', activate: false }); open.push(id); await loaded(id); tabs.wcOf(id).setBackgroundThrottling(false); return (await until(() => { const t = tabs.wcOf(id).getTitle(); return t !== 'waiting' && t; }, 5000)) || tabs.wcOf(id).getTitle(); };
        const before = await run();
        sw.set(P0, base + '/detached', 'autoplay', false);
        const after = await run();
        check('218 autoplay off refuses play() of sound never added to the page', before === 'played' && after === 'refused:NotAllowedError', { before, after });
        check('218 the refusal looks native to the page', await tabs.wcOf(open.at(-1)).executeJavaScript('HTMLMediaElement.prototype.play.toString()') === 'function play() { [native code] }');
      } finally { store.set('siteSwitches', savedSwitches); }
    }

    // §219: Settings › AI offers /do its own model, Chat model by default
    {
      const SET = tabs.openSettings(); open.push(SET); await loaded(SET);
      const I = js => tabs.wcOf(SET).executeJavaScript(js);
      await I("openSettingsSection('ai'); loadProviders().then(()=>true)");
      check('219 the Agent row starts on Chat model', !!await until(() => I(`document.querySelector('#aiDefaults [aria-label="Agent (/do)"]')?.textContent.includes('Chat model')`), 5000));
      await I(`document.querySelector('#aiDefaults [aria-label="Agent (/do)"]').click(); true`);
      check('219 its menu offers Chat model first, selected', !!await until(() => I(`(o => !!o && o.textContent === 'Chat model' && o.getAttribute('aria-selected') === 'true')(document.querySelector('.ai-pick-menu:popover-open [role=listbox][aria-label="Agent (/do)"] [role=option]'))`), 3000));
      await I(`document.querySelector('.ai-pick-menu:popover-open [role=option]').click(); true`);
      check('219 choosing Chat model saves an empty agent model', !!await until(() => JSON.stringify(store.get('agentModel')) === '{"preset":"","model":""}', 3000), store.get('agentModel'));
    }

    // §214: a model that takes pictures sees the board too, drawn by its open editor from what is stored
    const docs = require('../docs'), win = mainExports.windowOf(P0);
    const ds = docs.of(P0), d = ds.drawings.add(), box = { id: 'p9box001', type: 'rect', x: 0, y: 0, w: 400, h: 200, stroke: 'ink', width: 2, rough: 0, seed: 3 };
    ds.drawings.save(d.id, { ...d.scene, elements: [box] }, d.updatedAt);
    const DT = docs.openDrawing(win, d.id).tabId; open.push(DT); await loaded(DT);
    await until(() => tabs.wcOf(DT).executeJavaScript(`typeof window.EpochBoards?.picture === 'function'`), 5000);
    const pic = await until(() => docs.boardPicture(P0, d.id), 5000);
    const img = pic && require('electron').nativeImage.createFromDataURL(pic), size = img?.getSize();
    check('214 the board is drawn as a picture for the model', !!size && size.width > 100 && size.height > 40 && size.width / size.height > 1.5, size);
    // Hold the real editor's save acknowledgement and one real picture independently.
    // Closing must prevent both a new read and a reply that crosses the close request.
    const board = tabs.wcOf(DT), execute = board.executeJavaScript;
    let releaseImage, releaseSave, requested = 0;
    board.executeJavaScript = async function(code, ...args) {
      const result = await execute.call(this,code,...args);
      if (code.includes('EpochBoards?.picture') && ++requested === 1) await new Promise(resolve=>{ releaseImage=resolve; });
      if (code.includes('EpochDocs?.leave')) await new Promise(resolve=>{ releaseSave=resolve; });
      return result;
    };
    try {
      const pendingImage = docs.boardPicture(P0,d.id);
      if (!await until(()=>!!releaseImage,5000)) throw Error('Board image did not reach the pending read');
      tabs.close(DT, {quiet:true});
      if (!await until(()=>!!releaseSave,5000)) throw Error('Board close did not reach the pending save');
      check('358 closing the editor prevents new model pictures during its last save',
        await docs.boardPicture(P0,d.id) === null && requested === 1);
      releaseImage();
      check('358 pictures returned after Close are discarded', await pendingImage === null);
    } finally { board.executeJavaScript = execute; releaseImage?.(); releaseSave?.(); }
    check('214 with no editor of it open there is no picture', !!await until(()=>!tabs.has(DT),5000) && await docs.boardPicture(P0, d.id) === null);

    // §215: on the draw page, a side handle stretches one way, the turn handle turns, and the hand-drawn font is a switch
    const t = ds.drawings.add(), box2 = { id: 'p9turn01', type: 'rect', x: 0, y: 0, w: 200, h: 100, stroke: 'ink', width: 2, rough: 0, seed: 4, fill: 'blue' };
    ds.drawings.save(t.id, { ...t.scene, elements: [box2] }, t.updatedAt);
    const TT = docs.openDrawing(win, t.id).tabId; open.push(TT); await loaded(TT);
    const wc = tabs.wcOf(TT), D = js => wc.executeJavaScript(js), sleep = ms => new Promise(r => setTimeout(r, ms));
    wc.setBackgroundThrottling(false);
    await until(() => D(`window.__drawReady === true`), 8000);
    const drag = async pts => { wc.sendInputEvent({ type: 'mouseMove', x: pts[0][0], y: pts[0][1] }); await sleep(30); wc.sendInputEvent({ type: 'mouseDown', x: pts[0][0], y: pts[0][1], button: 'left', clickCount: 1 }); await sleep(30);
      for (const [x, y] of pts.slice(1)) { wc.sendInputEvent({ type: 'mouseMove', x, y, button: 'left' }); await sleep(20); } const [x, y] = pts.at(-1); wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await sleep(80); };
    let last = ''; await until(async () => { const now = JSON.stringify(await D('window.EpochDraw.state().camera')); const same = now === last; last = now; await sleep(250); return same; }, 5000); // the page settles its view first
    const view = await D(`(() => { const s = window.EpochDraw.state(), r = document.querySelector('.draw-canvas').getBoundingClientRect(); return { cam: s.camera, l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
    const at = (x, y) => [Math.round(view.l + (x - view.cam.x) * view.cam.z + view.w / 2), Math.round(view.t + (y - view.cam.y) * view.cam.z + view.h / 2)];
    const one = () => ds.drawings.get(t.id).scene.elements[0];
    await drag([at(100, 50), at(100, 50)]); // a click selects it
    const [rx, ry] = at(200, 50);
    await drag([[rx + 5, ry], [rx + 45, ry], [rx + 85, ry]]);
    check('215 the right side handle widens the shape and leaves its height', !!await until(() => one().w > 200 + 60 / view.cam.z && Math.abs(one().h - 100) < 1e-6 && Math.abs(one().x) < 1e-6, 5000), { el: one(), view, state: await D('window.EpochDraw.state()'), rx, ry });
    const b = one(), c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, [cx, cy] = at(c.x, c.y), top = at(c.x, b.y + b.h)[1] + 36;
    await drag([[cx, top], [cx - 40, top - 10], [cx - 80, cy + 20], [cx - 100, cy]]);
    check('215 the turn handle turns it, settling on a quarter turn', !!await until(() => Math.abs((one().r || 0) - Math.PI / 2) < 1e-6, 5000), { el: one(), cx, cy, top });
    check('215 a turned shape is drawn turned on the board', await D(`(() => { const s = window.EpochDraw.state(); return s.selected.length === 1; })()`) && C215(await docs.boardPicture(P0, t.id)), null);
    await D(`document.querySelector('.draw-bar [aria-label="More"]').click(); true`);
    await D(`[...document.querySelectorAll('.notes-menu button')].find(b => b.textContent === 'Hand-drawn font').click(); true`);
    check('215 the hand-drawn font switch is saved with the drawing', !!await until(() => ds.drawings.get(t.id).scene.hand === true && D(`document.querySelector('.draw-page').classList.contains('draw-hand')`), 5000));
  } finally {
    store.set('ai', saved.ai); if (saved.pick) chat.setModel(saved.pick.provider, saved.pick.model);
    for (const id of open) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
