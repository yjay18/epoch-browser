// Node only: temporary art folders, synthetic pixels/keys, bounded fake responses and local media fixture.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const T = require('../image-tools'), S = require('../image-source'), A = require('../art'), D = require('../image-describe'), media = require('../media-ai');
const { PNG, create } = require('./media-fake');
async function main() {
  const pixels = new Uint8ClampedArray(32 * 32 * 4); for (let i = 0; i < pixels.length; i += 4) { pixels[i] = i % 256; pixels[i + 1] = 180; pixels[i + 2] = 90; pixels[i + 3] = 255; }
  const dots = T.dotStyle(pixels, 32, 32);
  a.deepEqual(dots, T.dotStyle(pixels, 32, 32)); a.notDeepEqual(dots, pixels); a(dots.some(n => n === 0)); a.equal(dots[3], 255);
  const crypto = require('node:crypto'); a.equal(crypto.createHash('sha256').update(dots).digest('hex'), '4b732775cc6468343ebdf747053e5b09d018812007e4542747c38dc93429ce22');
  a.notDeepEqual(T.dotStyle(pixels, 32, 32, 'S'), T.dotStyle(pixels, 32, 32, 'L'));
  const transparent = T.dotStyle(new Uint8ClampedArray(8 * 8 * 4).fill(0), 8, 8); a(transparent.every((v, i) => v === (i % 4 === 3 ? 255 : 0)));
  a.throws(() => T.dimensions(8192, 8192)); a.throws(() => T.dotStyle(pixels, 32, 32, 'XL'));
  const browser = { window: {} }; vm.runInNewContext(fs.readFileSync(require.resolve('../image-tools'), 'utf8'), browser); a.deepEqual([...browser.window.EpochImageTools.dotStyle(pixels, 32, 32)], [...dots]);
  const glyphs = require('../data/page-glyphs.json'), tabSource = fs.readFileSync(require.resolve('../tabs'), 'utf8');
  const internal = tabSource.slice(tabSource.indexOf('const INTERNAL = {'), tabSource.indexOf('const CHAT_URL'));
  const ids = [...internal.matchAll(/^  (?:'([^']+)'|([a-z-]+)):\s*\{/gm)].map(m => m[1] || m[2]);
  a(ids.length >= 13); for (const id of [...ids, 'home', 'history', 'downloads', 'bookmarks', 'extensions', 'notes', 'vault', 'accounts']) a(glyphs[id], 'Missing internal page glyph: ' + id);
  const symbols = require('../pages/panel-presets'); symbols.addMasks(glyphs);
  for (const [id, mask] of Object.entries(glyphs)) { a.equal(mask.length, 7); a(mask.every(r => /^[#.]{7}$/.test(r))); a(mask.some(r => r.includes('#'))); a.match(symbols.symbol(id), /<circle/); a.doesNotMatch(symbols.symbol(id), /<path/); }
  for (const url of ['data:image/png;base64,abc', 'blob:https://example.test/id', 'file:///secret.png', 'https://user:pass@example.test/a', 'javascript:alert(1)', 'bad']) a.equal(S.lensURL(url), null);
  a.equal(S.lensURL('https://images.test/a?q=one&b=two'), 'https://lens.google.com/uploadbyurl?url=' + encodeURIComponent('https://images.test/a?q=one&b=two'));
  a.equal(S.sniff(PNG), 'image/png'); a.equal(S.sniff(Buffer.from([255, 216, 255, 0])), 'image/jpeg'); a.equal(S.sniff(Buffer.from('RIFFxxxxWEBP')), 'image/webp');
  for (const bytes of [Buffer.from('<svg></svg>'), Buffer.from('GIF89a'), Buffer.alloc(0), Buffer.alloc(S.MAX_IMAGE + 1)]) a.throws(() => S.sniff(bytes));
  a.equal((await S.readResponse(new Response(PNG, { headers: { 'content-type': 'image/png' } }))).mime, 'image/png');
  await a.rejects(S.readResponse(new Response(PNG, { headers: { 'content-length': S.MAX_IMAGE + 1 } })));
  await a.rejects(S.readResponse(new Response(PNG, { headers: { 'content-type': 'text/html' } })));
  let cancelled = false, chunks = 0;
  const stream = new ReadableStream({ pull(controller) { chunks++; controller.enqueue(new Uint8Array(1024 * 1024)); }, cancel() { cancelled = true; } });
  await a.rejects(S.readResponse(new Response(stream))); a(cancelled); a(chunks <= 23);
  const fetch = globalThis.fetch, safe = require('../safe-browsing'), oldAssert = safe.assertPage;
  const session = { resolveHost: async () => ({ endpoints: [{ address: '8.8.8.8' }] }) }, wc = { session, getURL: () => 'https://signed-in.test/', isDestroyed: () => false };
  try {
    safe.assertPage = () => {};
    globalThis.fetch = async (url, init) => { a.equal(url, 'https://signed-in.test/image'); a.equal(init.epochSession, session); a.equal(init.credentials, 'include'); a.equal(init.redirect, 'error'); return new Response(PNG); };
    a((await S.fetchImage(wc, 'https://signed-in.test/image')).bytes.equals(PNG));
    await a.rejects(S.fetchImage({ ...wc, getURL: () => 'epoch://settings' }, 'https://signed-in.test/image'));
  } finally { safe.assertPage = oldAssert; globalThis.fetch = fetch; }
  try {
    const calls = [], own = { fetch: async (_u, o) => { calls.push(o); return new Response(PNG); } };
    require('../http').install({ session: { fromPartition: () => ({ fetch: async (_u, o) => { a.equal(o.credentials, 'omit'); return new Response(PNG); } }) } });
    await require('../http').fetchInSession(own, 'https://signed-in.test/image', { redirect: 'error' });
    a.equal(calls[0].credentials, 'include'); a.equal(calls[0].epochSession, undefined);
    await globalThis.fetch('https://api.example.test/model');
  } finally { globalThis.fetch = fetch; }
  a.equal(S.OCR_PROMPT.toLowerCase(), 'transcribe the visible text exactly, keep line breaks, output text only.');
  a.equal(S.ocrText({ ok: true, text: ' One\r\nTwo \n' }), ' One\nTwo \n'); a.throws(() => S.ocrText({ ok: false })); a.throws(() => S.ocrText({ ok: true, text: 'x'.repeat(64001) }));
  const image = { visible: true, width: 80, height: 60, alt: undefined };
  a(D.meaningful(image)); for (const patch of [{ visible: false }, { width: 47 }, { height: 47 }, { decorative: true }, { sensitive: true }, { naturalWidth: 1 }, { naturalHeight: 1 }]) a.equal(D.meaningful({ ...image, ...patch }), false);
  a(D.meaningful(image, true)); a.equal(D.meaningful({ ...image, alt: 'A lighthouse' }, true), false);
  const img = (x, attrs = {}, width = 80, naturalWidth = width) => ({ complete: true, isConnected: true, currentSrc: 'https://fixture.test/image.png', naturalWidth, naturalHeight: 80, getBoundingClientRect: () => ({ x, y: 80, width, height: 80 }), getClientRects: () => [1], getAttribute: k => attrs[k] ?? null, closest: () => null });
  const normal = img(10), withAlt = img(110, { alt: 'Existing alt' }), field = { type: 'password', labels: [], get value() { throw Error('Field value read'); }, getBoundingClientRect: () => ({ x: 500, y: 80, width: 80, height: 80 }), contains: () => false, getAttribute: () => null };
  const document = { images: [normal, withAlt, img(220, { role: 'presentation' }), img(310, { alt: '' }), img(600, {}, 80), img(710, {}, 32), img(810, {}, 80, 1)], querySelectorAll: () => [field] }, window = {};
  const sandbox = { document, window, innerWidth: 1200, innerHeight: 800, getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }) };
  const filtered = vm.runInNewContext(`(${D.probe})(${require('../takeover').captureClassifierSource()})`, sandbox);
  a.deepEqual(Array.from(filtered, r => r.x), [10, 110]); a.equal(window.__epochImages.images[0].el, normal);
  document.images = Array.from({ length: 30 }, (_, i) => img(10 + i)); document.querySelectorAll = () => [];
  a.equal(vm.runInNewContext(`(${D.probe})(${require('../takeover').captureClassifierSource()})`, sandbox).length, 20);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-image-')), P = { id: 'syntheticimage', dir }, Pi = { id: 'privateimage', incognito: true, dir: path.join(dir, 'must-not-exist') };
  try {
    const lib = A.library(P), row = lib.add(PNG, 'Synthetic art'); a(lib.read(row.id).equals(PNG)); a.equal(lib.list().length, 1); a.equal(fs.statSync(path.join(dir, 'art', row.id + '.png')).mode & 0o777, 0o600);
    a.equal(A.library(P).list()[0].id, row.id); a.throws(() => lib.read('../escape'));
    const before = fs.readdirSync(path.join(dir, 'art')); a.throws(() => A.library(P, lib.used()).add(PNG), /full/); a.deepEqual(fs.readdirSync(path.join(dir, 'art')), before);
    for (const value of [{ v: 2, items: [] }, { v: 1, items: [row, row] }, { v: 1, items: [{ ...row, id: '../escape' }] }, { v: 1, items: [{ ...row, bytes: S.MAX_IMAGE + 1 }] }, { v: 1, items: [{ ...row, path: '/secret' }] }]) a.throws(() => A.index(value));
    fs.writeFileSync(path.join(dir, 'art', 'index.json'), '{bad'); a.throws(() => A.library(P).list()); a.equal(fs.readFileSync(path.join(dir, 'art', 'index.json'), 'utf8'), '{bad', 'bad index retained');
    fs.writeFileSync(path.join(dir, 'art', 'index.json'), JSON.stringify({ v: 1, items: [row] }));
    fs.symlinkSync(path.join(dir, 'art', row.id + '.png'), path.join(dir, 'art', 'symlink.png')); a.throws(() => lib.add(PNG)); fs.unlinkSync(path.join(dir, 'art', 'symlink.png'));
    a.throws(() => A.library(Pi)); a.throws(() => A.open({ profile: Pi })); a.throws(() => A.use(Pi, row.id, 'dashboard')); a.equal(fs.existsSync(Pi.dir), false);
    a.equal((await D.describe(Pi, null)).ok, false);
    const h = {}, c = { isTest: true, handle: (ch, fn, from) => { h[ch] = fn; a(Array.isArray(from)); a(!from.includes('web')); } }; A.register(c);
    for (const ch of ['image:generate', 'image:edit', 'image:save-library']) a.equal((await h[ch]({}, { profile: Pi })).ok, false);
    a.equal(fs.existsSync(Pi.dir), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const history = new T.History(); a.equal(history.undo(), undefined); history.push('a'); history.push('b'); history.push('c'); a.equal(history.undo(), 'b'); a.equal(history.redo(), 'c'); a.equal(history.undo(), 'b'); history.push('d'); a.equal(history.canRedo, false); a.equal(history.undo(), 'b');
  const bounded = new T.History(8); bounded.push('a'); bounded.push('bb'); bounded.push('cc'); a.equal(bounded.entries.length, 2); a.throws(() => bounded.push('123456')); a.equal(bounded.current, 'cc');
  const actions = require('../image-actions'), { EventEmitter } = require('node:events'), tab = new EventEmitter(), events = [];
  Object.assign(tab, { getURL: () => 'https://fixture.test/', isDestroyed: () => false });
  const owner = { profile: { id: 'lifetime' }, win: { isDestroyed: () => false }, shellView: { webContents: { isDestroyed: () => false, send: (_ch, d) => events.push(d) } }, tabs: { activeId: () => 1, wcOf: () => tab, viewOf: () => ({ getBounds: () => ({ x: 0, y: 70 }) }) } };
  const card = actions.start(owner, 1, { bytes: PNG, mime: 'image/png' }); a.equal(actions.live(owner, card.token), card);
  const electronPath = require.resolve('electron'), originalElectron = require.cache[electronPath], handlers = {};
  const encoded = Buffer.from('synthetic re-encoded PNG'); let written, finishWrite, failWrite;
  class ClipboardItem {
    constructor(items) { this.items = items; this.types = Object.keys(items); }
    async getType(type) { a(Object.hasOwn(this.items, type)); return this.items[type]; }
  }
  let savePath;
  require.cache[electronPath] = { loaded: true, exports: {
    ClipboardItem, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: savePath }) }, nativeImage: { createFromBuffer(bytes) { a.deepEqual(bytes, PNG); return { toPNG: () => encoded, getSize: () => ({ width: 1, height: 1 }), isEmpty: () => false }; } },
    clipboard: { write(items) { written = items; return new Promise((resolve, reject) => { finishWrite = resolve; failWrite = reject; }); } }
  } };
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w5-save-'));
  try {
    const c = { isTest: true, handle: (channel, fn) => { handlers[channel] = fn; } }; actions.register(c); A.register(c);
    for (const channel of ['image:card-action', 'image:output']) {
      const copy = () => handlers[channel]({ token: card.token, png: PNG, action: 'copy' }, { W: owner });
      let settled = false;
      const copying = copy().then(result => { settled = true; return result; });
      await new Promise(resolve => setImmediate(resolve)); a.equal(settled, false, channel + ' waits for the clipboard');
      a.equal(written.length, 1); a(written[0] instanceof ClipboardItem); a.deepEqual(written[0].types, ['image/png']);
      const blob = await written[0].getType('image/png'); a(blob instanceof Blob); a.equal(blob.type, 'image/png'); a.deepEqual(Buffer.from(await blob.arrayBuffer()), encoded);
      finishWrite(); a.deepEqual(await copying, { ok: true, message: 'Copied' });
      const failure = copy(), error = Error('Synthetic clipboard failure'); failWrite(error);
      if (channel === 'image:card-action') await a.rejects(failure, e => e === error, 'main IPC receives clipboard failure');
      else a.deepEqual(await failure, { ok: false, error: 'bad-input', message: 'Image action could not finish · check the image and try again' });
    }
    const prod = {}; A.register({ isTest: false, handle: (channel, fn) => { prod[channel] = fn; } }); actions.register({ isTest: false, handle: (channel, fn) => { prod[channel] = fn; } });
    const outFile = path.join(saveDir, 'art.png'), shotFile = path.join(saveDir, 'shot.png'), victim = path.join(saveDir, 'victim.png'), link = path.join(saveDir, 'link.png');
    fs.writeFileSync(victim, 'untouched'); fs.symlinkSync(victim, link);
    savePath = outFile;
    a.equal((await prod['image:output']({ png: PNG, action: 'save' }, { W: owner })).ok, true);
    a.deepEqual(fs.readFileSync(outFile), PNG); a.equal(fs.statSync(outFile).mode & 0o777, 0o600);
    savePath = link;
    a.equal((await prod['image:output']({ png: PNG, action: 'save' }, { W: owner })).ok, false, 'image:output save refuses symlink destination');
    a.equal(fs.readFileSync(victim, 'utf8'), 'untouched');
    savePath = shotFile;
    a.equal((await prod['image:card-action']({ token: card.token, action: 'save' }, { W: owner })).ok, true);
    a.deepEqual(fs.readFileSync(shotFile), encoded); a.equal(fs.statSync(shotFile).mode & 0o777, 0o600);
    savePath = link;
    a.equal((await prod['image:card-action']({ token: card.token, action: 'save' }, { W: owner })).ok, false, 'image:card-action save refuses symlink destination');
    a.equal(fs.readFileSync(victim, 'utf8'), 'untouched');
  } finally { fs.rmSync(saveDir, { recursive: true, force: true }); if (originalElectron) require.cache[electronPath] = originalElectron; else delete require.cache[electronPath]; }
  a.equal((await actions.ask(owner, card.token, 'x'.repeat(4001))).ok, false);
  tab.emit('did-start-navigation', {}, 'https://fixture.test/', false, true);
  a.equal(actions.states.has(owner), false, 'same-URL reload cancels and releases image state'); a(card.ctrl.signal.aborted); a.equal(tab.listenerCount('destroyed'), 0); a(events.at(-1).closed);
    const next = actions.start(owner, 1); tab.emit('render-process-gone'); a(next.ctrl.signal.aborted); a.equal(actions.states.has(owner), false);
    const settingsStore = require('../settings-store'), prevAi = settingsStore.shared.get('aiFeatures');
    const aiHandlers = {}; actions.register({ isTest: true, handle: (ch, fn) => { aiHandlers[ch] = fn; } });
    const homeOwner = { ...owner, tabs: { activeId: () => 2, wcOf: () => ({ getURL: () => 'file:///app/pages/start.html', isDestroyed: () => false }), viewOf: () => null } };
    a.equal((await aiHandlers['image:describe-page']({}, { W: homeOwner })).ok, false, 'image:describe-page returns bad-input instead of throwing on non-web pages');
    settingsStore.shared.set('aiFeatures', { enabled: false });
    try {
      events.length = 0;
      const offCard = actions.start(owner, 1, { bytes: PNG, mime: 'image/png', plain: true });
      a.equal(events.at(-1).ai, false, 'screenshot card disables AI controls when global AI is off');
      owner.tabs.openChat = () => null;
      const chatRes = await aiHandlers['image:card-action']({ token: offCard.token, action: 'chat' }, { W: owner });
      a.equal(chatRes.error, 'ai-off', 'continue-in-chat returns ai-off cleanly when global AI is off');
      a.equal((await aiHandlers['image:describe-page']({}, { W: owner })).error, 'ai-off', 'image:describe-page refuses before opening a card when AI is off');
      actions.close(owner);
    } finally { settingsStore.shared.set('aiFeatures', prevAi); delete owner.tabs.openChat; }
    { // Private full-page capture and card chat action must abort if the page changes during confirmation.
      const incognito = require('../incognito'), privP = { id: 'priv-nav-img', incognito: true, parent: { id: 'default' } };
      let currentUrl = 'https://before.test/', openedChat = false;
      const privTab = Object.assign(new EventEmitter(), { getURL: () => currentUrl, isDestroyed: () => false, getZoomFactor: () => 1,
        executeJavaScriptInIsolatedWorld: async () => { throw Error('must not capture changed page'); } });
      const privW = { profile: privP, win: { isDestroyed: () => false }, shellView: { webContents: { isDestroyed: () => false, send() {} } },
        tabs: { activeId: () => 1, wcOf: id => id === 1 ? privTab : null, viewOf: () => ({ getBounds: () => ({ x: 0, y: 0 }) }), openChat: () => { openedChat = true; return 2; } } };
      const pHandlers = {};
      actions.register({ isTest: true, handle: (ch, fn) => { pHandlers[ch] = fn; }, promptInWindow: async () => { currentUrl = 'https://after.test/'; return 'yes'; } });
      const fullRes = await actions.fullPage(privW);
      a.equal(fullRes.ok, false, 'fullPage refuses capture if page navigated while private confirmation was open');
      a.match(fullRes.message, /Page changed/);
      currentUrl = 'https://before.test/';
      incognito.setAi(privP, true);
      try {
        const plainCard = actions.start(privW, 1, { bytes: PNG, mime: 'image/png', plain: true });
        const staleChat = await pHandlers['image:card-action']({ token: plainCard.token, action: 'chat' }, { W: privW });
        a.equal(staleChat.ok, false, 'card-action chat refuses stale card if page navigated while private confirmation was open');
        a.equal(openedChat, false, 'stale card never opens chat');
      } finally { actions.close(privW); incognito.setAi(privP, false); }
    }
  const capture = require('../page-capture'), plugins = require('../plugins'), originals = { scan: capture.scan, capture: capture.capture, see: media.see, estimate: media.estimateSee, look: plugins.look };
  try {
    const images = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, x: 0, y: 0, width: 80, height: 80, visible: true }));
    const wc = { isDestroyed: () => false, getURL: () => 'https://fixture.test/', getZoomFactor: () => 1, executeJavaScriptInIsolatedWorld: async (_world, scripts) => scripts[0].code.includes('window.__epochImages?.images[') ? { x: 0, y: 0, width: 80, height: 80 } : scripts[0].code.startsWith('(function probe') ? images : true };
    capture.scan = async () => ({ masks: [] }); capture.capture = async () => ({ getSize: () => ({ width: 100, height: 100 }), crop: () => ({ toPNG: () => PNG }) }); plugins.look = () => ({ tokens: {} }); media.estimateSee = () => .12;
    let active = 0, peak = 0, calls = 0, confirmations = 0;
    media.see = async (_P, opts) => { a.equal(opts.feature, 'image'); a.equal(opts.maxTokens, 160); calls++; active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 2)); active--; return { ok: true, text: 'Synthetic description', untrusted: true }; };
    let result = await D.describe({ id: 'parallel' }, wc, { confirm: async (n, usd) => { confirmations++; a.equal(n, 6); a.equal(usd, .12); return true; } });
    a(result.ok); a.equal(calls, 6); a.equal(peak, 3); a.equal(confirmations, 1); a.deepEqual(result.rows.map(r => r.n), [1, 2, 3, 4, 5, 6]);
    calls = 0;
    media.see = async (_P, opts) => { const first = calls++ === 0; await new Promise(r => setTimeout(r, 2)); return first ? { ok: false, error: 'cap', message: 'Stopped at your spending cap' } : { ok: false, error: opts.signal.aborted ? 'aborted' : 'api' }; };
    result = await D.describe({ id: 'parallel' }, wc, { confirm: async () => true }); a.equal(result.error, 'cap'); a(calls <= 3, 'cap cancels the remaining images');
  } finally { capture.scan = originals.scan; capture.capture = originals.capture; media.see = originals.see; media.estimateSee = originals.estimate; plugins.look = originals.look; }
  const imageUsage = { input_tokens: 300, input_tokens_details: { text_tokens: 300, image_tokens: 0 }, output_tokens: 900, total_tokens: 1200 };
  const saved = { ...require('../media-config').DEFAULTS }, gates = [];
  const f = await create({ imageUsage }), providers = require('../providers'), rows = []; let cap = false;
  const deps = { providers: { ...providers, keyAccepted() {}, keyRejected() {} }, keys: { get: () => 'synthetic-image-secret' }, settings: { of: () => ({ get: k => k === 'ai' ? { provider: 'openai', model: 'gpt-4o-mini' } : saved }) }, usage: { FEATURES: ['image'], capGate: async q => { gates.push(q); return cap ? 'stop' : 'ok'; }, record: r => rows.push(r) } };
  try {
    providers._setBase('openai', { baseUrl: f.base }); media._setBase(f.base); media._setDeps(deps); require('../chat-store')._setDeps({ providers: deps.providers });
    const profile = { id: 'imagetest' }, image = { mime: 'image/png', data: PNG.toString('base64') };
    const seen = await media.see(profile, { image, question: S.OCR_PROMPT, feature: 'image' }); a.equal(S.ocrText(seen), 'Fixture image answer'); a.equal(seen.untrusted, true); a.equal(rows.at(-1).feature, 'image');
    a((await media.generateImage(profile, { prompt: 'A synthetic dot', size: '1024x1024', feature: 'image' })).png.equals(PNG));
    a.equal(f.requests.at(-1).json.model, 'gpt-image-2.6-flare');
    a.equal(gates.at(-1).usd, media.PRICES.imagePerSize['1024x1024']);
    a.equal(rows.at(-1).inTokens, 300); a.equal(rows.at(-1).outTokens, 900); a.equal(rows.at(-1).usd, .0285); a.equal(rows.at(-1).est, false);
    imageUsage.input_tokens_details = { text_tokens: 50, image_tokens: 250 };
    a((await media.editImage(profile, { image: PNG, mime: 'image/png', prompt: 'Remove background', background: 'transparent', feature: 'image' })).ok);
    a.equal(f.requests.at(-1).json.model, 'gpt-image-2.6-sunburst'); a.equal(f.requests.at(-1).json.background, 'transparent');
    a.equal(f.requests.at(-1).json.store, false); a.deepEqual(f.requests.at(-1).json.images, [{ size: PNG.length }]); a.equal(gates.at(-1).usd, media.PRICES.editPerImage);
    a.equal(rows.at(-1).model, 'gpt-image-2.6-sunburst'); a.equal(rows.at(-1).usd, .02925);
    saved.imageModel = 'gpt-image-2.6-sunburst';
    imageUsage.output_tokens = -1;
    const generate = () => media.generateImage(profile, { prompt: 'A synthetic dot', size: '1024x1536', feature: 'image' });
    a((await generate()).ok); a.equal(f.requests.at(-1).json.model, saved.imageModel);
    a.equal(rows.at(-1).est, true); a.equal(rows.at(-1).usd, media.PRICES.imagePerSize['1024x1536']);
    const count = f.requests.length; cap = true; a.equal((await generate()).error, 'cap'); a.equal((await media.see(profile, { image, question: 'What?', feature: 'image' })).error, 'cap'); a.equal(f.requests.length, count);
    a.equal((await media.generateImage({ ...profile, incognito: true }, { prompt: 'A dot', size: '1024x1024', feature: 'image' })).ok, false); a.equal(f.requests.length, count);
  } finally { media._setDeps(null); media._setBase(null); providers._setBase('openai', null); require('../chat-store')._setDeps(null); await f.close(); }
  const cmds = require('../command-list'); require('../shortcuts').validate({}, 'darwin'); a.equal(cmds.find(r => r.c === '/screenshot ask').shortcut, 'CmdOrCtrl+Alt+Shift+S');
  for (const file of ['../image-describe', '../image-actions', '../art', '../pages/art', '../pages/image-edit', '../shell/wave5-image']) new vm.Script(fs.readFileSync(require.resolve(file), 'utf8'));
  { // §178: slices land at their scroll offset; a later slice wins where they overlap; the height is capped
    const { stitch } = require('../image-actions'), px = v => Buffer.alloc(2 * 2 * 4, v), fake = { createFromBitmap: (buf, size) => ({ toPNG: () => Object.assign(Buffer.from(buf), { size }) }) };
    const out = stitch([{ bitmap: px(1), size: { width: 2, height: 2 }, y: 0 }, { bitmap: px(2), size: { width: 2, height: 2 }, y: 1 }], 10, fake);
    a.deepEqual(out.size, { width: 2, height: 3 }); a.deepEqual([...out].filter((_, i) => i % 8 === 0), [1, 2, 2], 'row 0 from the first slice, rows 1 and 2 from the second');
    a.equal(stitch([{ bitmap: px(1), size: { width: 2, height: 2 }, y: 0 }], 1, fake).size.height, 1, 'capped');
  }
  console.log('wave5-image checks ok · dot pixels, glyph coverage, Lens, bounded session images, OCR, filtering, library/index, private refusals, history and metered fake media');
}
module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });
