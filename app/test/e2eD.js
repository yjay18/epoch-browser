// Phase D: real picker view, masked captures, draft actions and replay player. Hidden harness only.
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
module.exports = async ({ S, check, until, loaded, P0, mainExports }) => {
  const W = mainExports.windowOf(P0), tabs = W.tabs, oldActive = tabs.activeId(), oldDock = W.dockOpen;
  let replayThrottling, originalFrame;
  const settings = require('../settings-store').of(P0), oldGhost = settings.get('ghost');
  const selection = require('../page-selection'), replays = require('../replays'), D = require('../dashboards');
  const server = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>Selection fixture</title><style>body{margin:30px;font:18px system-ui}input{display:block;width:220px;height:28px;margin:10px;background:white;color:black}#metric{padding:20px;background:#cfc;width:240px}</style><p id="metric" role="status" aria-label="Orders">42 orders</p><input id="pw" type="password" value="password-private"><input id="cc" autocomplete="cc-number" value="4242424242424242"><input id="otp" autocomplete="one-time-code" value="485921"><iframe srcdoc="<input type=password value=frame-private>"></iframe><input id="q" type="search" value="plain search"><canvas id="cv" width="200" height="40" style="display:block;background:#cfc"></canvas>`); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`, tab = tabs.create({ url });
  let g, recording, pickerPromise;
  // Cancel and commit close the picker view, sometimes before its own call returns; pickerPromise carries the outcome.
  const final = (p, js) => p.view.webContents.executeJavaScript(js).catch(e => { if (!/disposed/.test(e.message)) throw e; return { ok: true, closed: true }; });
  try {
    await loaded(tab, url); const wc = tabs.wcOf(tab);
    await S('epoch.chat.open()'); await until(() => W.dock && !W.dock.webContents.isLoading()); const chat = W.dock.webContents, C = js => chat.executeJavaScript(js);
    check('D: composer has an accessible + menu and shortcut', await C(`document.querySelector('#addAttachment').getAttribute('aria-controls')==='attachmentMenu' && document.querySelector('#selectPage').textContent.includes('⌘⇧S')`));
    await C(`document.querySelector('#addAttachment').click(); true`);
    check('D: + opens Select on page', await C(`!document.querySelector('#attachmentMenu').hidden`));
    await C(`document.querySelector('#addAttachment').click(); true`); // + again closes the menu; the picker starts through the API below
    // Two unnamed drafts have the same null chat ID. Resolve a delayed local read
    // only after switching between them, and a picker after a separate switch.
    const later = await C(`(async () => {
      await newChat();
      let finish;
      const read = attachFile({ name: 'draft.txt', type: 'text/plain', size: 5,
        arrayBuffer: () => new Promise(resolve => { finish = resolve; }) });
      await newChat();
      $('input').value = 'New draft';
      finish(new TextEncoder().encode('notes').buffer);
      await read;
      return $('selectionChip').hidden && $('input').value === 'New draft';
    })()`);
    check('399 a late dropped file cannot attach to a new blank conversation', later);
    await C('newChat()');
    await C(`document.querySelector('#addAttachment').click(); document.querySelector('#selectPage').click(); true`);
    const activeSelection = await until(() => selection.pending.get(W));
    if (!activeSelection) throw Error('No selection from the attachment menu');
    await until(() => !activeSelection.view.webContents.isLoading());
    check('399 only the ready picker prompts for a selection', !!await until(() => C(`!$('attachmentWait').hidden && $('attachmentProgress').textContent === 'Select on page'`)));
    check('399 the dock owns Cancel while the page shows the Escape shortcut', await activeSelection.view.webContents.executeJavaScript(`
      document.getElementById('cancel').hidden && !document.getElementById('escape').hidden`));
    await C('newChat()');
    const retired = !!await until(() => !selection.pending.has(W), 800);
    if (!retired) activeSelection.end();
    check('399 changing drafts retires the visible page picker', retired);
    // Hold preparation while the owner types. The wrong request must not
    // cancel this one, and completing a cancelled job must not open a view.
    const cap = require('../page-capture'), original = cap.capture;
    let release, signal, finished = false;
    try {
      cap.capture = async (target, area, abort) => {
        if (target !== wc) return original(target, area, abort);
        signal = abort;
        await new Promise(resolve => { release = resolve; });
        finished = true;
        signal.throwIfAborted();
        return original(target, area, abort);
      };
      await C(`$('input').value = 'open example.com'; $('input').dispatchEvent(new Event('input'));
        $('addAttachment').click(); $('selectPage').click(); true`);
      if (!await until(() => release)) throw Error('No delayed selection');
      check('399 pending selection allows drafting but blocks Send and Enter', await C(`(() => {
        $('input').dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', bubbles:true, cancelable:true }));
        return !S.busy && $('send').disabled && !$('attachmentWait').hidden &&
          $('attachmentProgress').textContent === 'Preparing selection…' && $('input').value === 'open example.com';
      })()`));
      check('399 an old request cannot stop the pending capture', !(await C('epochChat.cancelSelection(999999)')).ok && !signal.aborted);
      await C(`$('cancelAttachment').click(); true`);
      const aborted = !!await until(() => signal.aborted);
      release();
      await until(() => finished);
      check('399 Cancel retires preparation and restores the editor', aborted && finished && !selection.pending.has(W) && await C(`
        $('attachmentWait').hidden && !$('addAttachment').disabled && document.activeElement === $('input') &&
        $('input').value === 'open example.com' && !$('send').disabled`));
    } finally { release?.(); cap.capture = original; await C('newChat()'); }
    check('399 Escape during a replacement preserves the existing attachment and draft', await C(`(async () => {
      await attachFile(new File(['one'], 'first.txt', { type:'text/plain' }));
      const first = selection?.id;
      $('input').value = 'My draft';
      let finish;
      const later = attachFile({ name:'next.txt', type:'text/plain', size:3,
        arrayBuffer: () => new Promise(resolve => { finish = resolve; }) });
      $('input').dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }));
      finish(new TextEncoder().encode('two').buffer);
      await later;
      return !!first && selection?.id === first && !$('selectionChip').hidden && $('attachmentWait').hidden && $('input').value === 'My draft';
    })()`));
    await C('newChat()');
    pickerPromise = C('epochChat.selectPage()');
    await until(() => selection.pending.has(W)); let p = selection.pending.get(W);
    if (!p) throw new Error('no picker: ' + JSON.stringify(await Promise.race([pickerPromise, new Promise(r => setTimeout(r, 2000, 'pending'))])));
    await until(() => !p.view.webContents.isLoading());
    check('D: picker has a separate WebContents and page cannot read it', p.view.webContents !== wc && await wc.executeJavaScript(`!window.epochSelection && !document.querySelector('#area')`));
    check('399 a picker without a draft control has its own Cancel', !!await until(() => p.view.webContents.executeJavaScript(`
      document.getElementById('page').naturalWidth > 0 && !document.getElementById('cancel').hidden &&
      document.getElementById('cancel').getBoundingClientRect().width > 0`)));
    await final(p, `document.getElementById('cancel').click(); true`);
    const closed = !!await until(() => !selection.pending.has(W));
    if (!closed) p.end();
    const cancelled = await pickerPromise;
    check('D: cancelling leaves no attachment or overlay', closed && cancelled.error === 'cancelled' && !selection.pending.has(W));
    pickerPromise = C('epochChat.selectPage()'); await until(() => selection.pending.has(W)); p = selection.pending.get(W);
    await until(() => !p.view.webContents.isLoading());
    const point = await wc.executeJavaScript(`(b=>({x:(b.x+5)*devicePixelRatio/devicePixelRatio,y:(b.y+5)}))(document.querySelector('#metric').getBoundingClientRect())`);
    const picker = p.view.webContents;
    picker.sendInputEvent({ type:'mouseMove', x:Math.floor(point.x), y:Math.floor(point.y) });
    check('399 the page under the pointer is outlined before committing', !!await until(() => picker.executeJavaScript(`
      !area.hidden && area.getBoundingClientRect().width > 200 && area.getBoundingClientRect().height > 30`)));
    for (const type of ['mouseDown','mouseUp']) picker.sendInputEvent({ type, x:Math.floor(point.x), y:Math.floor(point.y), button:'left', clickCount:1 });
    const picked = { ok:!!await until(() => !selection.pending.has(W)) };
    if (!picked.ok) { p.end(); throw Error('Pointer click did not commit'); }
    const result = await pickerPromise, a = selection.get(result.selection.id, P0, tabs);
    await C(`selection = ${JSON.stringify(result.selection)}; renderSelection(); $('selectionChip').querySelector('.attachment-open').click(); true`);
    check('400 preview shows the same masked crop plus selected text and host', !!await until(() => C(`
      $('attachmentPreview').open && !$('previewCrop').hidden && $('previewImage').naturalWidth &&
      $('previewImage').src === ${JSON.stringify('data:image/jpeg;base64,' + a.image.data)} &&
      $('previewText').textContent === '42 orders' && $('previewSite').textContent === ${JSON.stringify(new URL(url).host)}`)));
    await C('newChat()');
    check('400 a draft switch closes the preview and clears its contents', await C(`
      !$('attachmentPreview').open && !$('previewImage').hasAttribute('src') && !$('previewText').textContent && !$('previewSite').textContent`));
    check('D: selection carries a crop, safe text, structure, locator and URL', picked.ok && result.ok && a.image.data && a.text === '42 orders' && a.locator.css === '#metric' && a.structure.role === 'status' && a.url === url);
    check('D: no password, card or OTP value in attachment metadata', !/password-private|4242424242424242|485921|frame-private/.test(JSON.stringify({ text: a.text, structure: a.structure, locator: a.locator })));
    let foreign = false; try { selection.get(a.id, { id: P0.id }, tabs); } catch { foreign = true; }
    check('D: another profile cannot use an attachment id', foreign);
    const image = await require('../page-capture').capture(wc), bits = image.toBitmap(), width = image.getSize().width;
    const boxes = sel => wc.executeJavaScript(`[...document.querySelectorAll('${sel}')].map(e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height}})`);
    const masked = (bits, width) => b => { const i = (Math.floor(b.y + 5) * width + Math.floor(b.x + 5)) * 4; return bits[i] === 24 && bits[i + 1] === 24 && bits[i + 2] === 24; };
    check('D: every sensitive control and frame is blacked out in the bitmap', (await boxes('#pw,#cc,#otp,iframe')).every(masked(bits, width)));
    check('D: ordinary controls and canvas stay visible', !(await boxes('#q,#cv')).some(masked(bits, width)));
    await wc.executeJavaScript(`new Promise(r=>{const f=document.querySelector('iframe');f.onload=()=>r(true);f.srcdoc='<p>plain frame</p>';})`);
    const plain = await require('../page-capture').capture(wc);
    check('D: a frame without sensitive fields is still masked (§140: frames cannot attest their own fields)', (await boxes('iframe')).every(masked(plain.toBitmap(), plain.getSize().width)));
    const store = D.of(P0), dashboard = store.get('work'), baseline = structuredClone(store.get(dashboard.id));
    const made = require('../widget-service').fromSelection(P0, a, 'widget');
    check('D: Make a widget creates a ready, tainted draft targeting the selected element', made.ok && made.widget.recipe.selector === '#metric' && store.draftOf(dashboard.id)?.ready && store.draftOf(dashboard.id)?.tainted);
    check('D: draft cannot refresh and is absent from disk', !(await require('../widget-service').refresh(P0, made.widget.id)).ok && !fs.readFileSync(path.join(P0.dir, 'dashboards.json'), 'utf8').includes(made.widget.id));
    store.discard(dashboard.id); check('D: Discard restores dashboard', JSON.stringify(store.get(dashboard.id)) === JSON.stringify(baseline));
    const watched = require('../widget-service').fromSelection(P0, a, 'watch'); check('D: Watch this uses the Watch locator path', watched.widget.watch.locator.css === '#metric'); store.discard(dashboard.id);
    settings.set('ghost', { ...oldGhost, replay: '1d' });
    g = require('../ghost').of(P0).open({ owner: 'Phase D fixture' }); await g.navigate(url); g.report('Read orders'); g.report('Compare totals');
    await until(async () => (await replays.of(P0).list()).some(r => r.owner === 'Phase D fixture' && r.frames.some(f => f.step === 'Compare totals')));
    recording = (await replays.of(P0).list()).find(r => r.owner === 'Phase D fixture');
    check('D: ghost records labelled encrypted frames in its profile', recording.live && fs.existsSync(path.join(P0.dir, 'replays', recording.id, 'run.bin')));
    const replayStore = replays.of(P0), requested = [];
    const archive = await replayStore.start('Older fixture');
    const jpeg = await replayStore.frame(recording.id, recording.frames[0].n);
    for (const step of ['Open orders', 'Read receipts', 'Finish review']) await replayStore.append(archive, jpeg.split(',')[1], step);
    await replayStore.end(archive);
    originalFrame = replayStore.frame;
    let miss = true;
    replayStore.frame = (id, n) => {
      requested.push(id);
      if (id === archive && n === 2 && miss) { miss = false; return null; }
      return originalFrame(id, n);
    };
    await S('epoch.ghosts.open()'); await until(() => W.ghostView && !W.ghostView.webContents.isLoading()); const G = js => W.ghostView.webContents.executeJavaScript(js);
    // The test window is never shown, so the panel would report document.hidden and never poll replays; keep it 'visible'.
    replayThrottling = W.ghostView.webContents.getBackgroundThrottling();
    W.ghostView.webContents.setBackgroundThrottling(false);
    await until(() => G(`players.size>0`));
    check('65 replay paints a decoded image', !!await until(() => G(`[...players.values()].some(p => !p.img.hidden && p.img.complete && p.img.naturalWidth > 0)`)));
    check('replay index requests frames for only the selected run', requested.length > 0 && requested.every(id => id === recording.id) &&
      await G(`players.size === 1 && document.querySelectorAll('#replayIndex button').length >= 2 && document.querySelectorAll('.replay-screen').length === 1`));
    check('the live recording link stays out of the stored index', !('ghostId' in (await replayStore.list()).find(r => r.id === recording.id)) &&
      await G(`replayLinks.get(${g.id}) === ${JSON.stringify(recording.id)}`));
    const route = () => require('../ghost').list(P0).find(row => row.id === g.id);
    const space = route().space, oldLabel = tabs.spaces.labelOf(space);
    const rename = label => S(`epoch.spaces.rename(${JSON.stringify(space)}, ${JSON.stringify(label)})`);
    try {
      await rename('Rail planning');
      check('a running task shows the renamed space and keeps its original route', !!await until(() =>
        G(`cards.get(${g.id})?.space.textContent === 'Rail planning'`)) && route().space === space && !('spaceLabel' in route()));
    } finally { await rename(oldLabel); }
    const search = term => G(`replaySearch.value = ${JSON.stringify(term)}; replaySearch.dispatchEvent(new Event('input')); true`);
    await search('receipts');
    check('search matches recorded steps and clears the previous image without opening another one',
      !requested.includes(archive) && await G(`document.querySelectorAll('#replayIndex button:not([hidden])').length === 1 &&
        !document.querySelector('.replay-screen img').hasAttribute('src') && !document.getElementById('replayBlank').hidden`));
    await G(`replaySearch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); true`);
    check('Return opens the matching step directly with a single player', !!await until(() => G(`
      players.size === 1 && (p => p?.shown === p?.run.id + ':1' && p.index === 1 && !p.playing &&
        p.steps.querySelector('[aria-current=true]')?.textContent.includes('receipts'))(players.get(${JSON.stringify(archive)}))`)) &&
      requested.filter(id => id === archive).length === 1);
    const savedPlayer = code => G(`(async p=>{${code}})(players.get(${JSON.stringify(archive)}))`);
    await savedPlayer('await p.seek(2); return true');
    const afterMiss = requested.length;
    await G('refreshReplays(true)');
    check('an unavailable frame shows Retry and is not polled in the background', requested.length === afterMiss &&
      await savedPlayer("return p.img.hidden && !p.img.hasAttribute('src') && p.placeholder.querySelector('button')?.textContent === 'Retry'"));
    await savedPlayer("p.placeholder.querySelector('button').click();return true");
    check('Retry only reloads that frame', !!await until(() => savedPlayer("return p.shown === p.run.id+':2'")) &&
      requested.length === afterMiss + 1 && requested.at(-1) === archive);
    await savedPlayer('await p.seek(1);return true');
    await search('missing fixture text');
    check('Escape clears replay search without closing Ghost tabs', await G(`
      replaySearch.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }));
      !replaySearch.value && panelOpen && document.getElementById('replayBlank').hidden`));
    const pendingReplay = await replays.of(P0).start('Waiting fixture');
    await G('refreshReplays(true)');
    await G(`replayRows.get(${JSON.stringify(pendingReplay)}).b.click(); true`);
    check('65 an empty replay shows a waiting message without a broken image', !!await until(() => G(`(p=>!!p && p.img.hidden && !p.img.hasAttribute('src') && !p.placeholder.hidden)(players.get(${JSON.stringify(pendingReplay)}))`)));
    await replays.of(P0).end(pendingReplay);
    await replayStore.purge();
    await G('refreshReplays(true)');
    check('an expired selection cannot display another recording', await G(`!players.size &&
      document.getElementById('replayBlank').textContent.includes('expired') && !document.querySelector('.replay-screen img')`));
    await G(`replayRows.get(${JSON.stringify(archive)}).b.click(); true`);
    check('returning to an archive keeps just the previous scrub position',
      !!await until(() => G(`players.get(${JSON.stringify(archive)})?.index === 1 && !!players.get(${JSON.stringify(archive)})?.shown`)));
    // An empty refresh must not turn a later unrelated arrival into a selection.
    const listReplays = replayStore.list;
    try {
      replayStore.list = async () => [];
      await G("replaySearch.value = 'Older fixture'; refreshReplays(true)");
      check('410 Empty list clears displayed pixels but keeps the selected recording and search', await G(`
        selectedReplay === ${JSON.stringify(archive)} && replaySearch.value === 'Older fixture' &&
        !players.size && !document.querySelector('.replay-screen img')`));
      const readCount = requested.length;
      replayStore.list = async () => (await listReplays()).filter(r => r.id === recording.id);
      await G("replaySearch.value = ''; refreshReplays(true)");
      check('410 An unrelated arrival cannot take the missing recording’s place', await G(`
        !players.size && !document.getElementById('replayBlank').hidden &&
        document.getElementById('replayBlank').textContent.includes('expired')`) && requested.length === readCount);
      await G(`replayRows.get(${JSON.stringify(recording.id)}).b.click(); true`);
      check('410 Choosing another recording still works', !!await until(() =>
        G(`!!players.get(${JSON.stringify(recording.id)})?.shown`)));
      replayStore.list = async () => { throw Error('Fixture list unavailable'); };
      await G(`showReplay(${JSON.stringify(archive)})`);
      check('410 List failure offers Retry and drops the former picture', await G(`
        !players.size && !document.getElementById('retryReplays').hidden &&
        document.getElementById('replayBlank').textContent.includes('load') && !document.querySelector('.replay-screen img')`));
      replayStore.list = listReplays;
      await G("document.getElementById('retryReplays').click(); true");
      check('410 Retry returns to the requested recording', !!await until(() =>
        G(`players.size === 1 && !!players.get(${JSON.stringify(archive)})?.shown && document.getElementById('retryReplays').hidden`)));
    } finally { replayStore.list = listReplays; }
    await G(`showReplay(${JSON.stringify(pendingReplay)})`);
    check('a stale direct replay link never opens a different task', await G(`!players.size &&
      document.getElementById('replayBlank').textContent.includes('expired') && !document.querySelector('.replay-screen img')`));
    await G(`cards.get(${g.id}).replay.click(); true`);
    check('a live card opens its own recording and names its timeline', !!await until(() => G(`players.size === 1 &&
      players.get(${JSON.stringify(recording.id)})?.range.hasAttribute('aria-valuetext') && !!players.get(${JSON.stringify(recording.id)}).shown`)));
    check('live index updates preserve a focused step', await G(`(async () => {
      const step = document.querySelector('.replay-steps button'); step.focus(); await refreshReplays(true);
      return step.isConnected && document.activeElement === step;
    })()`));
    check('D: player has scrubber, step markers, step list and playback speeds', await G(`!!document.querySelector('.replay-controls input[type=range]') && !!document.querySelector('.replay-markers button') && [...document.querySelector('.replay-controls select').options].map(o=>o.textContent).join(',')==='1×,2×,4×'`));
    await G(`(p=>{p.following=false;p.seek(0)})([...players.values()].find(p=>p.run.owner==='Phase D fixture'));true`);
    check('D: a live run can scrub back', await G(`[...players.values()].find(p=>p.run.owner==='Phase D fixture').following===false`));
    const player = code => G(`(async p=>{${code}})(players.get(${JSON.stringify(recording.id)}))`);
    await until(() => player('return !!p.shown && p.shown === p.run.id+":"+p.run.frames[0].n'));
    check('341 scrubbing back to the displayed frame cancels a late decode', await player(`
      const current = p.shown, late = p.seek(1); await p.seek(0); await late;
      return p.index === 0 && p.shown === current;
    `));
    const beforeInspect = requested.length;
    check('Inspect pauses on the already decoded frame and can magnify it', await player(`
      p.play.click(); p.inspect.focus(); p.inspect.click();
      const displayed = viewer.open && !p.playing && !p.following && viewer.querySelector('img') === p.img;
      const fitWidth = p.img.getBoundingClientRect().width;
      document.getElementById('inspectZoom').click();
      const enlarged = fitWidth > 0 && p.img.getBoundingClientRect().width > fitWidth &&
        document.activeElement === stage && stage.scrollLeft === 0 && stage.scrollTop === 0;
      zoom.click();
      const fit = p.img.getBoundingClientRect().width === fitWidth;
      const box = p.img.getBoundingClientRect();
      p.img.dispatchEvent(new MouseEvent('click', { bubbles:true,
        clientX:box.left + box.width * .7, clientY:box.top + box.height * .5 }));
      return displayed && enlarged && fit && stage.classList.contains('enlarged') && stage.scrollLeft > 0 && p.index === 0;
    `));
    W.ghostView.webContents.sendInputEvent({ type:'keyDown', keyCode:'Escape' });
    W.ghostView.webContents.sendInputEvent({ type:'keyUp', keyCode:'Escape' });
    check('Escape closes just the frame and leaves the cursor, focus and image in place', !!await until(() => player(`
      return !viewer.open && !viewer.querySelector('img') && p.screen.contains(p.img) && !p.img.hidden &&
        p.index === 0 && panelOpen && document.activeElement === p.inspect;
    `)) && requested.length === beforeInspect);
    check('341 a step jump pauses play and updates the accessible action', await player(`
      p.play.click();p.steps.querySelector('button').click();
      return !p.playing && !p.following && p.play.getAttribute('aria-label')==='Play replay';
    `));
    check('341 scrubbing pauses playback with a consistent name', await player(`
      if(!p.playing) p.play.click();p.range.value=0;p.range.dispatchEvent(new Event('input'));
      return !p.playing && !p.following && p.play.getAttribute('aria-label')==='Play replay';
    `));
    await G(`(p=>p.live.click())([...players.values()].find(p=>p.run.owner==='Phase D fixture'));true`);
    check('D: Live resumes following', await G(`[...players.values()].find(p=>p.run.owner==='Phase D fixture').following===true`));
    // Keep this panel open while the other window becomes the current target.
    let other;
    try {
      if (!mainExports.newWindow(P0, () => {}).ok) throw Error('missing replay test window');
      other = mainExports.windowOf(P0); await other.shellReady;
      const polls = await G(`Promise.all([api.replays(),api.replayFrame(${JSON.stringify(recording.id)},${recording.frames[0].n}),api.list(),api.tasks()]).then(a=>a.map(x=>x.ok))`);
      check('355 background Ghost replay, frame and task reads leave the active window alone',
        other!==W && mainExports.windowOf(P0)===other && polls.length===4 && polls.every(Boolean), polls);
      const read = await W.shellView.webContents.executeJavaScript(`Promise.all([
        epoch.feedback.status(),epoch.sidebar.state(),epochExternalApps.state(),epoch.extensions.bar(),
        epoch.sources.commands(),epoch.trail.get(),epoch.downloads.list(),epoch.voice.state()
      ]).then(a=>a.map(x=>x.ok))`);
      check('388 background bar refreshes leave shortcuts and agent prompts in the current window',
        mainExports.windowOf(P0)===other && require('../tabs').of(P0)===other.tabs && read.every(Boolean), read);
      const models = await W.shellView.webContents.executeJavaScript(`Promise.all([epoch.ai.providers(),epoch.ai.models()]).then(a=>a.map(x=>x.ok))`);
      check('413 background model lists keep shortcuts and prompts in the current window',
        models.every(Boolean) && mainExports.windowOf(P0)===other && require('../tabs').of(P0)===other.tabs, models);
      // Force the retained dashboard's 30-second poll, independent of how fast this machine loads a second window.
      const board = await tabs.wcOf(watched.tabId).executeJavaScript('epochDashboard.current().then(r=>r.ok && r.id)');
      check('401 refreshing a retained dashboard leaves shortcuts and agent prompts in the active window',
        board===dashboard.id && mainExports.windowOf(P0)===other && require('../tabs').of(P0)===other.tabs,
        { rightBoard: board===dashboard.id, rightWindow: mainExports.windowOf(P0)===other });
    } finally {
      if (other && other!==W && !other.win.isDestroyed()) other.win.close();
      await until(()=>mainExports.windowOf(P0)===W);
    }
    await player("p.play.click();return true");
    await G("document.getElementById('closeGhosts').click();true");
    check('355 closing Ghost tabs stops polling and pauses replay, even when the retained view reports visible',
      !!await until(()=>G("!panelOpen && !replayTimer && !runsTimer && [...players.values()].every(p=>!p.playing && !p.loading && !p.img.hasAttribute('src'))")));
    check('355 closing the panel does not end the live task', (await replays.of(P0).list()).some(r=>r.id===recording.id && r.live));
    await S("epoch.ghosts.open()");
    check('355 reopening restarts one set of updates and preserves the paused player',
      !!await until(()=>G("!!(panelOpen && replayTimer && runsTimer && [...players.values()].some(p=>p.run.owner==='Phase D fixture' && !p.playing))")));
    await until(() => player('return !!p.shown && !p.loading'));
    await player('p.img.click(); return true');
    check('the frame is open before the recording expires', await G('viewer.open'));
    const receipt = { runId:900002 };
    await replays.associate(P0, receipt, g);
    g.close(); g = null;
    await until(async () => !(await replays.of(P0).list()).find(r => r.id === recording.id)?.live);
    check('D: ended runs remain playable', !!await replays.of(P0).frame(recording.id, recording.frames[0].n));
    const wasLinked = replays.recordings(receipt, P0).includes(recording.id);
    settings.set('ghost', { ...oldGhost, replay: 'off' }); await replays.of(P0).purge(); check('D: Off deletes prior recordings', (await replays.of(P0).list()).length === 0);
    const previous = W.panelReplay;
    try {
      W.panelReplay = receipt;
      check('387 switching recording off revokes even the latest command shortcut',
        wasLinked && !replays.recordings(receipt, P0).length && (await S('epoch.agent.replay(900002)')).error === 'unavailable');
    } finally { W.panelReplay = previous; }
    await G('refreshReplays(true)');
    check('turning replay off removes all links and decoded frames', await G(`!replayLinks.size && !players.size && !replayRows.size &&
      !selectedReplay && !pendingTask && !taskRecordings && !replaySearch.value &&
      !viewer.open && !viewer.querySelector('img') && !document.getElementById('inspectTitle').textContent &&
      document.getElementById('replays').hidden && !document.querySelector('.replay-screen img')`));
  } finally {
    if (originalFrame) replays.of(P0).frame = originalFrame;
    selection.pending.get(W)?.end(); if (pickerPromise) await pickerPromise.catch(() => {}); g?.close();
    settings.set('ghost', oldGhost); if (W.ghostsOpen) await S('epoch.ghosts.open()');
    if (replayThrottling !== undefined && !W.ghostView.webContents.isDestroyed()) W.ghostView.webContents.setBackgroundThrottling(replayThrottling);
    if (!oldDock && W.dockOpen) await S('epoch.chat.toggle()'); tabs.close(tab); if (tabs.wcOf(oldActive)) tabs.activate(oldActive); server.close();
  }
};
