// Hidden Electron integration with loopback media/images, synthetic key and an in-memory clipboard.
'use strict';
module.exports = async ({ check, until, tabs, W, loaded, P0, S, mainExports, invoke }) => {
  const fixture = await require('./image-fixture').create(), owner = mainExports.windowOf(P0), actions = require('../image-actions'), selection = require('../page-selection'), art = require('../art'), store = require('../settings-store').of(P0), savedMedia = store.get('media'), previous = tabs.activeId();
  const { clipboard, ClipboardItem, nativeImage } = require('electron'), clipboardMethods = Object.fromEntries(['clear', 'has', 'readText', 'writeText', 'read', 'write'].map(name => [name, clipboard[name]]));
  const restoreArt = require('./image-fixture').snapshotLibrary(P0), beforeTabs = new Set(Object.values(tabs.listAll().spaces).flatMap(s => s.tabs.map(t => t.id)));
  let items = [], web, artTab, edit, settings, pick, board;
  const run = (id, js) => W(id).executeJavaScript(js, true);
  // The test window is never shown: as e2eD does for its ghost panel, keep each test tab 'visible' so it paints, captures and decodes images.
  const shown = id => W(id).setBackgroundThrottling(false);
  try {
    Object.assign(clipboard, {
      clear: () => { items = []; }, has: async type => items.some(item => item.types.includes(type)),
      read: async () => items, write: async data => { items = data; },
      readText: async () => { const item = items.find(item => item.types.includes('text/plain')); return item ? (await item.getType('text/plain')).text() : ''; },
      writeText: async text => { items = [new ClipboardItem({ 'text/plain': text })]; }
    });
    const copiedImage = async () => {
      const [item] = await clipboard.read(); if (!item?.types.includes('image/png')) return false;
      const blob = await item.getType('image/png'), image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
      return blob.type === 'image/png' && !image.isEmpty();
    };
    web = tabs.create({ url: fixture.base + '/' }); await loaded(web); W(web).setZoomFactor(1); shown(web);
    await until(() => S('!!window.epochImages'));
    await S("window.__imageStreams=0;epoch.on('image:card',d=>{if(d.streaming)window.__imageStreams++});true");
    pick = actions.screenshot(owner); await until(() => selection.pending.has(owner));
    const picker = selection.pending.get(owner); if (!picker) throw new Error('picker ended early: ' + JSON.stringify(await pick));
    await until(() => !picker.view.webContents.isLoading());
    await picker.view.webContents.executeJavaScript('epochSelection.pick({x:60,y:130,rect:{x:20,y:70,width:640,height:350},commit:true})').catch(e => { if (!/disposed|destroyed/i.test(e.message)) throw e; });
    await pick; pick = null;
    check('Wave 5 Image screenshot result card', !!await until(() => S("!document.getElementById('imagePopover').hidden && document.getElementById('imagePreview').complete")));
    await S("document.querySelector('#imageActions [data-action=copy]').click();true");
    check('Wave 5 Image Copy image writes a PNG clipboard item', !!await until(copiedImage) && !!await until(() => S("document.getElementById('imageMessage').textContent==='Copied'")));
    await S("document.getElementById('imageQuestion').value='What is shown?';document.getElementById('imageAsk').requestSubmit();true");
    check('Wave 5 Image Ask streams a fake answer', !!await until(() => S("document.getElementById('imageAnswer').textContent.includes('quiet coast') && window.__imageStreams>0 && !document.getElementById('imageSubmit').disabled")));
    await S("document.querySelector('#imageActions [data-action=ocr]').click();true");
    check('Wave 5 Image Copy text uses strict OCR and clipboard', !!await until(async () => await clipboard.readText() === require('./image-fixture').ANSWER) && fixture.fake.requests.some(r => JSON.stringify(r.json).includes(require('../image-source').OCR_PROMPT)));
    check('Wave 5 Image screenshot masks password pixels before sending', fixture.masked);
    actions.close(owner);
    { // §178: the whole page, stitched from masked captures; fixed bars once; scroll put back; Annotate puts it on the canvas
      await run(web, "const tall=document.createElement('div');tall.id='tall';tall.style.height='2600px';document.body.append(tall);const bar=document.createElement('div');bar.id='bar';bar.style.cssText='position:fixed;top:0;left:0;right:0;height:30px;background:#c00';document.body.append(bar);scrollTo(0,400);true");
      const D = require('../docs'), main = D.of(P0).drawings.main(), before = { scene: structuredClone(main.scene) };
      const r = await actions.fullPage(owner), st = actions.states.get(owner), size = st?.bytes && nativeImage.createFromBuffer(st.bytes).getSize();
      const page = await run(web, "({ y: scrollY, h: document.documentElement.scrollHeight, bar: document.getElementById('bar').style.visibility })");
      check('178 whole-page screenshot covers the page and puts the scroll and fixed bars back', r.ok && !!size && size.height >= Math.min(page.h, 15000) - 2 && page.y === 400 && page.bar === '', { r, size, page });
      check('178 the card offers Annotate', !!await until(() => S("!document.getElementById('imagePopover').hidden && !document.querySelector('#imageActions [data-action=annotate]').hidden")));
      await S("document.querySelector('#imageActions [data-action=annotate]').click();true");
      const placed = await until(() => D.of(P0).drawings.main().scene.elements.find(e => e.type === 'image' && e.lock && !before.scene.elements.some(b => b.id === e.id)));
      check('178 Annotate puts the capture on the canvas as a locked picture and opens it', !!placed && tabs.list().tabs.some(t => t.url === 'epoch://draw/' + main.id), placed);
      const now = D.of(P0).drawings.main(); D.of(P0).drawings.save(main.id, before.scene, now.updatedAt);
      for (const t of tabs.list().tabs.filter(t => t.url === 'epoch://draw/' + main.id)) tabs.close(t.id, { quiet: true });
      tabs.activate(web); await run(web, "document.getElementById('tall').remove();document.getElementById('bar').remove();scrollTo(0,0);true");
    }
    { // §180: Export PDF makes a one-page PDF; a PDF page shows in captures (Chromium's viewer is not covered like other plugins)
      const n = 400 * 300, bmp = Buffer.alloc(n * 4); for (let i = 0; i < n; i++) { bmp[i * 4 + 2] = 220; bmp[i * 4 + 3] = 255; }
      const pdf = await require('../docs-output').imagePdf(nativeImage.createFromBitmap(bmp, { width: 400, height: 300 }).toPNG());
      check('180 Export PDF makes a one-page PDF shaped like the picture', pdf.subarray(0, 5).toString() === '%PDF-' && (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length === 1 && /\/MediaBox\s*\[\s*0 0 300 22[45]\.?\d*\s*\]/.test(pdf.toString('latin1')), (pdf.toString('latin1').match(/\/MediaBox\s*\[[^\]]*\]/) || [])[0]);
      const http = require('node:http'), server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end(pdf); });
      await new Promise(r => server.listen(0, '127.0.0.1', r));
      let pt;
      try {
        pt = tabs.create({ url: 'http://127.0.0.1:' + server.address().port + '/page.pdf' }); await loaded(pt); shown(pt);
        let px = null;
        await until(async () => { try { const b = (await require('../page-capture').capture(W(pt))).toBitmap(); let red = 0; for (let i = 0; i < b.length; i += 4) if (b[i + 2] > b[i + 1] + 50 && b[i + 2] > b[i] + 50) red++; px = red; return red > 5000; } catch { return false; } }, 8000);
        check('180 a PDF page shows in a capture instead of a covered plugin', px > 5000, { redPixels: px });
      } finally { if (pt && tabs.has(pt)) tabs.close(pt, { quiet: true }); server.closeAllConnections(); await new Promise(r => server.close(r)); tabs.activate(web); }
    }
    const params = { mediaType: 'image', srcURL: fixture.base + '/image.png', x: 180, y: 180 }, group = actions.menuItems(web, params, P0, owner.tabs)[0];
    check('Wave 5 Image right-click Epoch menu actions', group.label === 'Image tools' && group.submenu.map(x => x.label).join('|') === 'Explain image|Copy text from image|Translate text in image|Describe for me|Find image source|Edit image…');
    const fetched = fixture.imageRequests;
    group.submenu[0].click();
    check('Wave 5 Image Explain opens an image card', !!await until(() => S("!document.getElementById('imagePopover').hidden && document.getElementById('imageAnswer').textContent.includes('quiet coast')")));
    actions.close(owner);
    check('Wave 5 Image Explain captures without fetching original bytes', fixture.imageRequests === fetched);
    await run(web, "document.querySelector('input').id='private-input';document.getElementById('hero').id='password';true");
    const beforePrivate = fixture.fake.requests.length;
    const refused = await actions.contextAction(owner, web, params, 'ocr');
    check('Wave 5 Image password-named image is refused before AI', !refused.ok && refused.message.includes('private field') && fixture.fake.requests.length === beforePrivate);
    actions.close(owner); await run(web, "document.getElementById('password').id='hero';document.querySelector('input').id='password';true");
    for (const action of ['ocr', 'translate', 'describe']) {
      const result = await actions.contextAction(owner, web, params, action);
      check('Wave 5 Image ' + action + ' uses a masked crop without fetching', result.ok && fixture.imageRequests === fetched); actions.close(owner);
    }
    board = require('../dashboards').of(P0).create('Image lane fixture');
    artTab = art.open(owner).id; await loaded(artTab); shown(artTab); await until(() => run(artTab, "!document.getElementById('generate').disabled"));
    check('Wave 5 Image art has a priced action without helper copy', await run(artTab, "!document.getElementById('estimate') && /^Make 2 · est\\. \\$/.test(document.getElementById('generate').textContent) && !document.body.textContent.includes('Epoch style is made locally')"));
    const initial = art.library(P0).list().length;
    await run(artTab, "document.getElementById('prompt').value='A quiet coast';document.getElementById('make').requestSubmit();true");
    check('Wave 5 Image Make art saves two fake variations', !!await until(() => run(artTab, "document.querySelectorAll('.art-result[data-state=ready]').length===2 && !document.getElementById('generate').disabled"), 10000) && art.library(P0).list().length === initial + 2, await run(artTab, "document.getElementById('status').textContent+' · '+document.querySelectorAll('.art-result').length") + ' · library ' + art.library(P0).list().length);
    check('Wave 5 Image original result canvas draws the fixture picture', await run(artTab, "(()=>{const c=document.querySelector('.art-result canvas'),g=c.getContext('2d'),sky=g.getImageData(20,20,1,1).data,sun=g.getImageData(410,118,1,1).data;return c.width===640 && c.height===400 && sky[3]===255 && sun[3]===255 && sun[0]>240 && sun[1]<150 && sky[1]>190})()"));
    await run(artTab, "(()=>{const s=document.querySelector('.art-result select');s.value='Epoch style';s.dispatchEvent(new Event('change'));return true})()");
    check('Wave 5 Image Epoch style is a local canvas toggle', await run(artTab, "document.querySelector('.art-result select').value==='Epoch style' && document.querySelector('.art-result canvas').getContext('2d').getImageData(0,0,1,1).data[0]===0"));
    await run(artTab, `(()=>{const c=document.querySelector('.art-result'),target=c.querySelector('[aria-label="Use image as"]');target.value=${JSON.stringify(board.id)};[...c.querySelectorAll('button')].find(b=>b.textContent==='Use as').click();return true})()`);
    check('Wave 5 Image art sets a dashboard background', !!await until(() => require('../dashboards').of(P0).get(board.id).background.startsWith('art:')));
    settings = tabs.openSettings(); await loaded(settings);
    check('Wave 5 Image settings tab has a dot glyph favicon', !!await until(() => S(`!!document.querySelector('#tabs .tab[data-id="${settings}"] .ico svg circle')`)));
    tabs.activate(web); store.set('media', { ...savedMedia, describeMissingAlt: false });
    const described = await actions.describe(owner);
    check('Wave 5 Image visible descriptions have numbered labels', await W(web).executeJavaScriptInIsolatedWorld(require('../image-describe').WORLD, [{ code: 'window.__epochImages?.host?.isConnected && window.__epochImages.images.length===2' }]) && !!await until(() => S("document.querySelectorAll('#imageRows li').length===2")), described); // the list reaches the bar a moment after the answer
    actions.close(owner); store.set('media', { ...savedMedia, describeMissingAlt: true }); await actions.describe(owner);
    check('Wave 5 Image VoiceOver labels only images missing alt', await run(web, "document.getElementById('hero').getAttribute('aria-label')?.includes('coast') && !document.getElementById('second').hasAttribute('aria-label')")); actions.close(owner);
    check('Wave 5 Image closing restores page accessibility labels', await run(web, "!document.getElementById('hero').hasAttribute('aria-label')"));
    edit = art.openEditor(owner, fixture.image).id; await loaded(edit); shown(edit); await until(() => run(edit, "document.getElementById('width').value==='640'"));
    check('Wave 5 Image editor draws opaque distinct picture pixels', await run(edit, "(()=>{const c=document.getElementById('canvas'),g=c.getContext('2d'),sky=g.getImageData(20,20,1,1).data,sun=g.getImageData(410,118,1,1).data;return c.width===640 && c.height===400 && sky[3]===255 && sun[3]===255 && sun[0]>240 && sun[1]<150 && sky[1]>190 && document.getElementById('emptyEditor').hidden && document.getElementById('editorLoading').hidden})()"));
    clipboard.clear(); await run(edit, "document.getElementById('copy').click();true");
    check('Wave 5 Image editor Copy writes a PNG clipboard item', !!await until(copiedImage) && !!await until(() => run(edit, "document.getElementById('status').textContent==='Copied'")));
    await run(edit, "document.getElementById('aspect').value='1';document.getElementById('aspect').dispatchEvent(new Event('change'));document.getElementById('crop').click();document.getElementById('rotate').click();true");
    check('Wave 5 Image local crop and rotate with undo', await run(edit, "document.getElementById('canvas').width===400 && document.getElementById('canvas').height===400 && !document.getElementById('undo').disabled"));
    const before = fixture.fake.requests.length; await run(edit, "document.getElementById('remove').click();true");
    check('Wave 5 Image Remove background uses the fake edit route', !!await until(() => run(edit, "document.getElementById('status').textContent.includes('Edited · output')"), 10000) && fixture.fake.requests.slice(before).some(r => r.path.endsWith('/images/edits')));
    // Give the output a synthetic provenance tag that a canvas round trip would erase.
    const tag = Buffer.from('tEXtSource\0trainedAlgorithmicMedia'), length = Buffer.alloc(4), crc = Buffer.alloc(4);
    length.writeUInt32BE(tag.length - 4); crc.writeUInt32BE(require('node:zlib').crc32(tag));
    const tagged = Buffer.concat([fixture.image.subarray(0, 33), length, tag, crc, fixture.image.subarray(33)]);
    const media = require('../media-ai'), width = 768, height = 512;
    let maskOK = false;
    const google = await require('./media-fake').create({ image: tagged, inspectMask(bytes) {
      const decoded = nativeImage.createFromBuffer(bytes), size = decoded.getSize(), data = decoded.toBitmap();
      maskOK = size.width === width && size.height === height && data.length === width * height * 4
        && data.every((v, i) => v === (i % 4 === 3 || i < width * height * 2 ? 255 : 0));
    } });
    try {
      media._setGeminiBase(google.base);
      store.set('media', { ...savedMedia, imageModel: 'gemini-3.1-flash-lite-image' });
      await run(artTab, "window.dispatchEvent(new Event('focus'));true");
      check('Gemini lite generation hides transparency', !!await until(() => run(artTab, "getComputedStyle(document.getElementById('transparentOption')).display==='none'")));
      const pixels = Buffer.alloc(width * height * 4, 255);
      const png = (w, h) => nativeImage.createFromBitmap(Buffer.alloc(w * h * 4, 255), { width: w, height: h }).toPNG();
      const image = png(width, height);
      pixels.fill(0, 0, pixels.length / 2);
      const mask = nativeImage.createFromBitmap(pixels, { width, height }).toPNG();
      const editRequest = (base, overlay) => invoke('media:edit-image', W(settings), { image: base, mask: overlay, mime: 'image/png', feature: 'image', prompt: 'x' });
      const invalid = await editRequest(image, fixture.image), small = await editRequest(fixture.image, fixture.image), wide = await editRequest(png(4097, 512));
      check('Gemini rejects mismatched masks, small bases and extreme aspect ratios before sending',
        [invalid, small, wide].every(r => r.error === 'bad-input') && !google.requests.length);
      const result = await editRequest(image, mask), body = google.requests.at(-1)?.json;
      check('Gemini mask is opaque white over editable pixels and black elsewhere at base dimensions', result.ok && maskOK);
      check('Gemini edits use Nano Banana 3 with ordered base, mask and text', body?.model === 'gemini-nano-banana-3' && body.store === false
        && body.input.length === 3 && body.input[0].size === image.length && body.input[0].annotations[0].reference_type === 'base_image'
        && body.input[1].mime_type === 'image/png' && body.input[1].annotations[0].reference_type === 'mask'
        && body.input[2].type === 'text' && body.input[2].text.length === 1 && fixture.rows.at(-1).provider === 'gemini');
      await run(edit, "document.getElementById('lock').checked=false;document.getElementById('width').value='768';document.getElementById('height').value='512';document.getElementById('resize').click();document.getElementById('remove').click();true");
      check('Gemini unmasked edit sends an image then text and requests transparent PNG', !!await until(() => run(edit, "document.getElementById('status').textContent.includes('Edited · output')"), 10000)
        && google.requests.length === 2 && google.requests[1].json.input.length === 2 && !google.requests[1].json.input[0].annotations
        && google.requests[1].json.response_format.background === 'transparent');
      clipboard.clear(); await run(edit, "document.getElementById('copy').click();true");
      check('Gemini editor copy preserves original bytes and detectable provenance', !!await until(copiedImage)
        && Buffer.from(await (await items[0].getType('image/png')).arrayBuffer()).equals(tagged) && require('../ai-marked').hasAiImageTag(tagged));
      store.set('media', { ...savedMedia, imageModel: 'gemini-nano-banana-3' });
      await run(artTab, "window.dispatchEvent(new Event('focus'));true");
      check('Gemini Nano Banana 3 generation offers transparency', !!await until(() => run(artTab, "!document.getElementById('transparentOption').hidden")));
      const count = art.library(P0).list().length;
      await run(artTab, "document.getElementById('transparent').checked=true;document.getElementById('prompt').value='x';document.getElementById('make').requestSubmit();true");
      check('Gemini variations preserve original PNGs in the library', !!await until(() => art.library(P0).list().length === count + 2)
        && art.library(P0).list().slice(-2).every(item => art.library(P0).read(item.id).equals(tagged))
        && google.requests.slice(-2).every(r => r.json.response_format.background === 'transparent'));
    } finally { media._setGeminiBase(null); await google.close(); }
    for (const channel of ['image:config', 'image:generate', 'image:edit', 'image:card-action', 'image:save-library']) check('Wave 5 Image rejects web sender ' + channel, (await invoke(channel, W(web), {})).error === 'forbidden');
    check('Wave 5 Image calls use the image usage feature', fixture.rows.length >= 7 && fixture.rows.every(r => r.feature === 'image'));
  } finally {
    Object.assign(clipboard, clipboardMethods);
    selection.pending.get(owner)?.end(); if (pick) await pick.catch(() => {}); actions.close(owner); store.set('media', savedMedia);
    for (const id of [edit, settings, artTab, web]) if (id && !beforeTabs.has(id) && tabs.has(id)) tabs.close(id);
    if (board) require('../dashboards').of(P0).remove(board.id, require('../dashboards').of(P0).state.revision);
    restoreArt(); if (tabs.has(previous)) tabs.activate(previous); await fixture.close();
  }
};
