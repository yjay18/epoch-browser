// Authored hidden feedback acceptance; disposable config and loopback POST receiver only.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const os = require('node:os');
  const { app, Menu, nativeImage } = require('electron'), F = require('../feedback'), owner = mainExports.windowOf(P0), shell = owner.shellView.webContents;
  const before = tabs.activeId(), oldEnv = process.env.DOT_RELEASE_CONFIG;
  let fixture, tab, longQueryTab, longPathTab, IW;
  const shown = () => S("!document.getElementById('feedbackOverlay').hidden");
  const ready = () => S("!document.getElementById('feedbackOverlay').hidden&&document.getElementById('feedbackOverlay').dataset.ready==='true'");
  const closed = () => until(async () => !await shown() && !owner.feedbackModal);
  const brightBitmap = (w = 800, h = 500) => {
    const buf = Buffer.alloc(w * h * 4);
    for (let i = 0; i < buf.length; i += 4) { buf[i] = 220; buf[i + 1] = 220; buf[i + 2] = 220; buf[i + 3] = 255; }
    return nativeImage.createFromBitmap(buf, { width: w, height: h });
  };
  const dragBox = async (x0, y0, x1, y1) => {
    const r = await S("(() => { const b = document.getElementById('feedbackPreview').getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; })()");
    const sx = Math.round(r.left + x0 * r.width), sy = Math.round(r.top + y0 * r.height);
    const ex = Math.round(r.left + x1 * r.width), ey = Math.round(r.top + y1 * r.height);
    shell.sendInputEvent({ type: 'mouseDown', x: sx, y: sy, button: 'left', clickCount: 1 });
    shell.sendInputEvent({ type: 'mouseMove', x: Math.round((sx + ex) / 2), y: Math.round((sy + ey) / 2), button: 'left' });
    shell.sendInputEvent({ type: 'mouseMove', x: ex, y: ey, button: 'left' });
    shell.sendInputEvent({ type: 'mouseUp', x: ex, y: ey, button: 'left', clickCount: 1 });
  };
  try {
    F._clearErrors();
    delete process.env.DOT_RELEASE_CONFIG; mainExports.refreshTestMenu();
    check('feedback menu hidden without configuration', !Menu.getApplicationMenu().items.find(x => x.label === 'Help').submenu.items.some(x => x.label === 'Send feedback…'));
    fixture = await require('./release-fixture')(); mainExports.refreshTestMenu();
    check('feedback menu shown when configured', Menu.getApplicationMenu().items.find(x => x.label === 'Help').submenu.items.some(x => x.label === 'Send feedback…'));
    F._setCapture(async () => brightBitmap(800, 500));
    tab = tabs.create({ url: fixture.base + '/page' }); tabs.activate(tab); await loaded(tab);

    // 1. Basic command open, defaults, strict IPC checks, replyTo and Sent · <id>
    await S("document.getElementById('commandButton').click();true");
    if (!await until(() => S("commandRows.some(r=>r.c==='/feedback')"))) throw Error('Feedback command did not become available');
    const opened = await S("closeCommands(false);run('/feedback')"), visible = opened?.ok && await until(shown);
    check('feedback sheet opens from command', visible);
    if (!visible) throw Error('Feedback command did not open the sheet: ' + (opened?.error || 'not-visible'));
    if (!await until(ready)) throw Error('Feedback preparation did not finish');
    check('feedback defaults show thumbnail, hide empty errors and leave address off', await S("document.getElementById('feedbackScreenshot').checked&&!document.getElementById('feedbackAddress').checked&&document.getElementById('feedbackErrorsRow').hidden&&document.getElementById('feedbackThumb').src.startsWith('data:image/jpeg;base64,')"));
    check('nothing posts before Send', fixture.posts.length === 0);
    check('feedback rejects forged and mistyped IPC inputs',
      (await invoke('feedback:send', shell, { note: 'fixture', screenshot: true, address: true, image: 'forged', url: 'https://forged.test' })).error === 'bad-input' &&
      (await invoke('feedback:send', shell, { note: 'fixture', screenshot: false, address: false, id: 'FORG-ED00' })).error === 'bad-input' &&
      (await invoke('feedback:send', shell, { note: 'fixture', screenshot: false, address: false, replyTo: 42 })).error === 'bad-input' &&
      (await invoke('feedback:send', shell, { note: 'fixture', screenshot: false, address: false, errors: 'yes' })).error === 'bad-input' &&
      (await invoke('feedback:send', shell, { note: 'fixture', screenshot: false, address: false, boxes: [[0, 0, 2, 0.2]] })).error === 'bad-input' &&
      (await invoke('feedback:send', shell, { note: 'fixture', screenshot: false, address: false, replyTo: 'a,b@x.com' })).error === 'bad-input'
    );
    await S("document.getElementById('feedbackNote').value='Fixture feedback';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));document.getElementById('feedbackReplyTo').value='a,b@x.com';document.getElementById('feedbackReplyTo').dispatchEvent(new Event('input'));true");
    check('sheet rejects comma replyTo address', await S("document.getElementById('feedbackReplyTo').dataset.invalid==='true'&&document.getElementById('feedbackSend').disabled"));
    await S("document.getElementById('feedbackReplyTo').value='tester@example.test';document.getElementById('feedbackReplyTo').dispatchEvent(new Event('input'));document.getElementById('feedbackAddress').checked=true;document.getElementById('feedbackSend').click();true");
    const posted = await until(() => fixture.posts.length === 1);
    check('Send posts selected fields with ID and replyTo', posted && Object.keys(fixture.posts[0].body).sort().join(',') === 'arch,id,image,note,os,replyTo,url,version' && F.REPORT_ID_RE.test(fixture.posts[0].body.id) && fixture.posts[0].body.replyTo === 'tester@example.test');
    if (!posted) throw Error('Send did not post feedback');
    const post = fixture.posts[0];
    check('sheet confirms Sent with report ID', !!await until(() => S(`document.getElementById('feedbackStatus').textContent==='Sent · ${post.body.id}'`)));
    check('Send uses main page and JPEG with feedback header', post.body.url === fixture.base + '/page' && post.body.image.startsWith('/9j/') && post.headers['x-dot-feedback'] === 'fixture-only' && !post.headers.cookie);
    check('success closes feedback', await closed());

    // 2. Failed send retains note and retry reuses the same report ID (§254)
    fixture.fail(true);
    await F.open(owner); await until(shown);
    if (!await until(ready)) throw Error('Feedback retry preparation did not finish');
    await S("document.getElementById('feedbackNote').value='Keep this note';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));document.getElementById('feedbackSend').click();true");
    check('failed send retains note', !!await until(() => S('document.getElementById("feedbackStatus").textContent==="Couldn\'t send"&&document.getElementById("feedbackNote").value==="Keep this note"')));
    const failedPostCount = fixture.posts.length;
    const failedId = fixture.posts[failedPostCount - 1]?.body?.id;
    fixture.fail(false);
    await S("document.getElementById('feedbackSend').click();true");
    const retried = await until(() => fixture.posts.length === failedPostCount + 1);
    const retryId = fixture.posts.at(-1)?.body?.id;
    check('retry after failed send reuses report ID', retried && F.REPORT_ID_RE.test(failedId) && retryId === failedId);
    check('retry closes feedback', await closed());

    // 3. Long page addresses (§253): drop query/hash when > 2048; hide switch when still > 2048 while keeping screenshot
    longQueryTab = tabs.create({ url: fixture.base + '/page?q=' + 'a'.repeat(2100) + '#frag' });
    tabs.activate(longQueryTab); await loaded(longQueryTab);
    await F.open(owner); if (!await until(ready)) throw Error('Long-query feedback preparation did not finish');
    check('long query URL keeps both screenshot and address switches', await S("!document.getElementById('feedbackScreenshotRow').hidden&&!document.getElementById('feedbackAddressRow').hidden"));
    const beforeLongCount = fixture.posts.length;
    await S("document.getElementById('feedbackNote').value='Long query note';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));document.getElementById('feedbackAddress').checked=true;document.getElementById('feedbackSend').click();true");
    const longQueryPosted = await until(() => fixture.posts.length === beforeLongCount + 1);
    check('long query URL drops query and hash without discarding screenshot', longQueryPosted && fixture.posts.at(-1).body.url === fixture.base + '/page' && fixture.posts.at(-1).body.image.startsWith('/9j/'));
    await closed();

    longPathTab = tabs.create({ url: fixture.base + '/page/' + 'p'.repeat(2100) });
    tabs.activate(longPathTab); await loaded(longPathTab);
    await F.open(owner); if (!await until(ready)) throw Error('Long-path feedback preparation did not finish');
    check('over-2048 path hides Page address while capturing screenshot', await S("document.getElementById('feedbackAddressRow').hidden&&!document.getElementById('feedbackScreenshotRow').hidden&&document.getElementById('feedbackThumb').src.startsWith('data:image/jpeg;base64,')"));
    shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    check('Escape closes feedback', await closed());

    // 4. Recent errors (§254): off by default, exact sanitized text shown and posted
    tabs.activate(tab);
    F.recordError('uncaughtException', new Error(`failed at ${os.homedir()}/secret/file.js via https://user:pw@example.test/private?token=1`));
    F.recordError('child-process-gone', 'Utility crashed (11)');
    await F.open(owner); if (!await until(ready)) throw Error('Errors feedback preparation did not finish');
    check('recent errors switch starts off with preview hidden', await S("!document.getElementById('feedbackErrorsRow').hidden&&!document.getElementById('feedbackErrors').checked&&document.getElementById('feedbackErrorsText').hidden"));
    await S("document.getElementById('feedbackErrors').checked=true;document.getElementById('feedbackErrors').dispatchEvent(new Event('change'));true");
    const shownErrors = await S("!document.getElementById('feedbackErrorsText').hidden && document.getElementById('feedbackErrorsText').textContent");
    check('recent errors preview shows sanitized home and origin-only URL', typeof shownErrors === 'string' && shownErrors.includes('~/secret/file.js') && !shownErrors.includes(os.homedir()) && shownErrors.includes('https://example.test') && !shownErrors.includes('user:pw') && !shownErrors.includes('/private'));
    const beforeErrCount = fixture.posts.length;
    await S("document.getElementById('feedbackNote').value='With recent errors';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));document.getElementById('feedbackSend').click();true");
    const errPosted = await until(() => fixture.posts.length === beforeErrCount + 1);
    check('recent errors sends exact text shown in sheet', errPosted && fixture.posts.at(-1).body.errors === shownErrors && fixture.posts.at(-1).body.errors.length <= 8192);
    await closed();

    // 5. Hide part of screenshot (§255): larger preview, draw 2 boxes, Undo last, thumbnail refreshes, decode JPEG pixels
    F._clearErrors();
    await F.open(owner); if (!await until(ready)) throw Error('Redaction feedback preparation did not finish');
    const origThumb = await S("document.getElementById('feedbackThumb').src");
    await S("document.getElementById('feedbackThumbWrap').click();true");
    const editorOpen = await until(() => S("!document.getElementById('feedbackEditor').hidden&&document.getElementById('feedbackPreview').complete&&document.getElementById('feedbackPreview').getBoundingClientRect().width>200"));
    check('clicking thumbnail opens larger preview inside sheet', !!editorOpen);
    await dragBox(0.15, 0.20, 0.45, 0.55);
    await until(() => S("document.querySelectorAll('#feedbackBoxes .feedback-box').length===1"));
    await dragBox(0.60, 0.20, 0.85, 0.55);
    const twoBoxes = await until(() => S("document.querySelectorAll('#feedbackBoxes .feedback-box').length===2&&!document.getElementById('feedbackUndo').disabled"));
    check('dragging draws redaction boxes', !!twoBoxes);
    await S("document.getElementById('feedbackUndo').click();true");
    const oneBox = await until(() => S("document.querySelectorAll('#feedbackBoxes .feedback-box').length===1"));
    check('Undo removes the last box', !!oneBox);
    await S("document.getElementById('feedbackEditorDone').click();true");
    const refreshed = await until(async () => {
      const src = await S("document.getElementById('feedbackThumb').src");
      return src && src.startsWith('data:image/jpeg;base64,') && src !== origThumb;
    });
    check('thumbnail refreshes after redaction', !!refreshed);
    const beforeRedactCount = fixture.posts.length;
    await S("document.getElementById('feedbackNote').value='Redacted screenshot';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));document.getElementById('feedbackSend').click();true");
    const redactPosted = await until(() => fixture.posts.length === beforeRedactCount + 1);
    if (!redactPosted) throw Error('Redacted feedback did not post');
    const decoded = nativeImage.createFromBuffer(Buffer.from(fixture.posts.at(-1).body.image, 'base64'));
    const sz = decoded.getSize(), bmp = decoded.toBitmap();
    // Box 1 was drawn at [0.15..0.45, 0.20..0.55]; check every pixel inside inset by 2 px is near black (<= 20).
    // Leave 4 px margin for mouse coordinate rounding on the preview rect, plus the 2 px inset.
    const bx0 = Math.floor(0.15 * sz.width) + 2, bx1 = Math.ceil(0.45 * sz.width) - 2;
    const by0 = Math.floor(0.20 * sz.height) + 2, by1 = Math.ceil(0.55 * sz.height) - 2;
    let maxInside = 0;
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const i = (y * sz.width + x) * 4;
        const c = Math.max(bmp[i], bmp[i + 1], bmp[i + 2]);
        if (c > maxInside) maxInside = c;
      }
    }
    // Check center of undone box 2 (0.725, 0.375) is still bright (>= 180).
    const uIdx = (Math.floor(0.375 * sz.height) * sz.width + Math.floor(0.725 * sz.width)) * 4;
    const undoneVal = Math.min(bmp[uIdx], bmp[uIdx + 1], bmp[uIdx + 2]);
    check('decoded JPEG pixels inside redaction box (inset 2 px) are near black', maxInside <= 20 && undoneVal >= 180, { maxInside, undoneVal, sz });
    await closed();

    // 6. Private window strips image, URL and recent errors, and its crashes never leak to normal profiles (§256)
    F._clearErrors();
    F.recordError('uncaughtException', 'private-check-error');
    await require('../incognito').open(P0); const Pi = require('../incognito').childOf(P0); IW = mainExports.windowOf(Pi); await IW.shellReady;
    const I = code => IW.shellView.webContents.executeJavaScript(code);
    const privTab = IW.tabs.create({ url: fixture.base + '/page' }); IW.tabs.activate(privTab);
    await until(() => { const w = IW.tabs.wcOf(privTab); return w && !w.isDestroyed() && w.getURL() === fixture.base + '/page'; });
    app.emit('render-process-gone', {}, IW.tabs.wcOf(privTab), { reason: 'priv-crashed', exitCode: 7 });
    app.emit('render-process-gone', {}, tabs.wcOf(tab), { reason: 'owner-oom', exitCode: 5 });
    F.recordError('render-process-gone', 'other-profile-crashed', { profileId: 'other123', incognito: false });
    await F.open(IW);
    if (!await until(() => I("!document.getElementById('feedbackOverlay').hidden&&document.getElementById('feedbackOverlay').dataset.ready==='true'"))) throw Error('Private feedback preparation did not finish');
    check('private feedback hides screenshot, address and recent errors', await I("document.getElementById('feedbackScreenshotRow').hidden&&document.getElementById('feedbackAddressRow').hidden&&document.getElementById('feedbackErrorsRow').hidden"));
    const sent = await I("dot.feedback.send({note:'Private fixture',screenshot:true,address:true,errors:true})");
    check('private sends strip image, URL and errors while keeping ID', sent.ok && Object.keys(fixture.posts.at(-1).body).sort().join(',') === 'arch,id,note,os,version' && F.REPORT_ID_RE.test(fixture.posts.at(-1).body.id));
    await I('window.dotFeedback.close();true');
    await F.open(owner); if (!await until(ready)) throw Error('Isolation feedback preparation did not finish');
    await S("document.getElementById('feedbackErrors').checked=true;document.getElementById('feedbackErrors').dispatchEvent(new Event('change'));true");
    const scopedErrors = await S("document.getElementById('feedbackErrorsText').textContent");
    check('normal profile recent errors exclude private-window and other-profile lines', typeof scopedErrors === 'string' && scopedErrors.includes('private-check-error') && scopedErrors.includes('owner-oom (5)') && !scopedErrors.includes('priv-crashed') && !scopedErrors.includes('other-profile-crashed'));
    await S('window.dotFeedback.close();true'); await closed();
    check('feedback checks ran to the end', true);
  } finally {
    F._setCapture(null);
    F._clearErrors();
    await S('window.dotFeedback.close();true');
    if (IW && !IW.win.isDestroyed()) IW.win.close();
    for (const t of [longPathTab, longQueryTab, tab]) if (t && tabs.has(t)) tabs.close(t);
    if (tabs.has(before)) tabs.activate(before);
    if (fixture) await fixture.close();
    if (oldEnv === undefined) delete process.env.DOT_RELEASE_CONFIG; else process.env.DOT_RELEASE_CONFIG = oldEnv;
    mainExports.refreshTestMenu();
  }
};
