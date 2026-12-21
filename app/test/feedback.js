// Node feedback boundaries: payloads, long URLs, IDs, reply-to, error ring, redaction, sender, private mode and UI.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), { EventEmitter } = require('node:events');
const F = require('../feedback');
(async () => {
  const { metaInfo } = require('../feedback');
  for (const [release, version] of [['10.0.19045', 10], ['10.0.22000', 11]]) {
    assert.match(metaInfo({ platform: 'win32', release, arch: 'x64' }).metaLine, new RegExp(`Windows ${version} · x64$`));
  }
  assert.equal(require('../shortcuts').display('⌘⇧S', 'win32'), 'Ctrl+Shift+S');
  const meta = { version: '1.2.3', os: 'macOS fixture', arch: 'arm64' };
  const prep = { id: '2345-ABCD', url: 'https://user:pass@example.test/path?q=1', image: 'jpeg-base64', errors: 'uncaughtException: boom' };

  const source = 'f16c01da'.repeat(5), stamp = source.slice(0, 12);
  const packaged = metaInfo({...meta, platform:'darwin', revision:source});
  assert.equal(packaged.build, stamp);
  assert.equal(packaged.metaLine, 'Epoch Browser 1.2.3 · ' + stamp + ' · macOS fixture · Apple chip');
  const sent = F.buildPayload({note:'report', build:'forged'}, prep, packaged).payload;
  assert.equal(sent.build, stamp);
  assert.ok(!JSON.stringify(sent).includes(source));
  assert.ok(!('build' in F.buildPayload({note:'report',build:stamp}, prep, meta).payload));
  assert.ok(!('build' in metaInfo({...meta, revision:'not a commit'})));
  // §253: long page addresses
  const longQueryUrl = 'https://user:pass@example.test/path?' + 'a'.repeat(2100) + '#section';
  assert.equal(F.sanitizePageUrl(longQueryUrl), 'https://example.test/path', 'over-2048 URL drops query and hash');
  const longPathUrl = 'https://example.test/' + 'p'.repeat(2100);
  assert.equal(F.sanitizePageUrl(longPathUrl), null, 'path still over 2048 makes address unavailable');
  assert.equal(F.isHttpUrl(longPathUrl), true, 'long path is still recognized as an HTTP(S) page for capture');
  const exactUrl = 'https://example.test/' + 'x'.repeat(2048 - 'https://example.test/'.length);
  assert.equal(F.sanitizePageUrl(exactUrl), exactUrl, '2048-char URL stays intact');
  assert.equal(F.sanitizePageUrl('file:///fixture'), null);

  // §254: report IDs, replyTo validation, payload construction
  for (let i = 0; i < 20; i++) assert.match(F.makeReportId(), F.REPORT_ID_RE);
  assert.equal(F.isValidEmail('tester@example.com'), true);
  assert.equal(F.isValidEmail('a+b@sub.domain.co'), true);
  assert.equal(F.isValidEmail('a'.repeat(248) + '@b.com'), true, '254-char email is valid');
  for (const bad of [
    '', ' ', 'plain', 'a@b', 'a@.com', 'a@b.', 'a@b..c', 'a b@c.d', 'a@b@c.d', 'a'.repeat(249) + '@b.com',
    'a,b@x.com', 'a@x.com,b@y.com', 'a;b@x.com', 'a@x.com;b@y.com', '<a@x.com>', 'a>b@x.com', '"a"@x.com',
    'a\tb@x.com', 'a@x.com\n', 'a@x.com\r\n', 'a\x00@x.com', 'a\x7f@x.com', 'a\u0085@x.com'
  ]) {
    assert.equal(F.isValidEmail(bad), false, 'rejects invalid email: ' + JSON.stringify(bad.slice(0, 30)));
    if (bad.trim()) assert.equal(F.buildPayload({ note: 'fixture', replyTo: bad }, prep, meta).error, 'bad-input', 'buildPayload rejects replyTo: ' + JSON.stringify(bad.slice(0, 30)));
  }
  assert.equal(F.buildPayload({ note: 'fixture', replyTo: '\r\n' }, prep, meta).error, 'bad-input', 'buildPayload rejects control-only replyTo');
  const built = F.buildPayload({ note: '  Fixture note  ', screenshot: true, address: true, replyTo: '  me@example.test ', errors: true, image: 'forged', url: 'https://evil.test' }, prep, meta);
  assert.deepEqual(built.payload, { id: '2345-ABCD', note: 'Fixture note', ...meta, replyTo: 'me@example.test', url: 'https://example.test/path?q=1', image: 'jpeg-base64', errors: 'uncaughtException: boom' });
  assert.deepEqual(F.buildPayload({ note: 'private', screenshot: true, address: true, errors: true }, prep, meta, true).payload, { id: '2345-ABCD', note: 'private', ...meta });
  assert.deepEqual(F.buildPayload({ note: 'plain', screenshot: false, address: false, errors: false, replyTo: '   ' }, prep, meta).payload, { id: '2345-ABCD', note: 'plain', ...meta });
  assert.equal(F.buildPayload({ note: 'fixture', screenshot: true }, { id: '2345-ABCD', image: null }, meta).error, 'bad-input', 'a selected screenshot cannot silently disappear');
  assert.equal(F.buildPayload({ note: 'fixture', errors: true }, { id: '2345-ABCD', errors: null }, meta).error, 'bad-input', 'selected errors cannot silently disappear');
  assert.equal(F.buildPayload({ note: 'fixture', replyTo: 'not-an-email' }, prep, meta).error, 'bad-input');
  for (const note of ['', '  ', null, 'x'.repeat(5001)]) assert.equal(F.buildPayload({ note }, prep, meta).ok, false);
  assert.equal(F.buildPayload({ note: 'ok', screenshot: true }, { id: '2345-ABCD', image: 'a'.repeat(F.MAX_PAYLOAD_BYTES) }, meta).ok, false);
  assert.equal(F.buildPayload({ note: 'x'.repeat(5000) }, prep, meta).ok, true);

  // §254: in-memory error ring sanitization, 20-line wrap, 300-char line cap, 8192 total cap, event listeners
  F._clearErrors();
  const sanitized = F.sanitizeErrorLine('Error at /Users/alice/app/main.js:12 fetching https://user:secret@api.example.test:8443/v1/items?token=1#h\n  second line', '/Users/alice');
  assert(sanitized.includes('~/app/main.js:12'), 'home folder replaced by ~');
  assert(!sanitized.includes('/Users/alice'), 'home folder removed');
  assert(sanitized.includes('https://api.example.test:8443'), 'URL reduced to origin');
  assert(!sanitized.includes('user:secret') && !sanitized.includes('/v1/items') && !sanitized.includes('token=1'), 'URL credentials/path/query/hash stripped');
  assert(!sanitized.includes('\n'), 'error line stays single-line');
  assert.equal(F.sanitizeErrorLine('x'.repeat(500), '/Users/alice').length, 300, 'line capped at 300 chars');
  assert.equal(F.sanitizeErrorLine('at file:///c:/users/alice/x.js and C:\\Users\\Alice\\y', 'C:\\Users\\Alice'), 'at file:///~/x.js and ~\\y', 'a Windows home in either slash and any case (§283)');
  for (let i = 1; i <= 25; i++) F.recordError('uncaughtException', 'err-' + i, '/Users/alice');
  const ringLines = F.recentErrorsText().split('\n');
  assert.equal(ringLines.length, 20, 'ring keeps last 20 lines');
  assert.equal(ringLines[0], 'uncaughtException');
  assert.equal(ringLines[19], 'uncaughtException');
  assert(F.recentErrorsText().length <= 8192);
  F._clearErrors();
  const fakeApp = new EventEmitter(), fakeProc = new EventEmitter();
  const spaces = require('../spaces'), profiles = require('../profiles');
  F.installErrorRing(fakeApp, fakeProc);
  F.installErrorRing(fakeApp, fakeProc); // idempotent
  const origConsoleError = console.error;
  const loggedRejections = [];
  console.error = (...args) => { loggedRejections.push(args.join(' ')); };
  try {
    fakeProc.emit('uncaughtExceptionMonitor', new Error('boom'));
    fakeProc.emit('unhandledRejection', 'rejected https://sub.example.test/secret');
  } finally {
    console.error = origConsoleError;
  }
  assert.deepEqual(loggedRejections, ['unhandledRejection'], 'unhandledRejection also writes sanitized line to console.error');
  fakeApp.emit('render-process-gone', {}, null, { reason: 'clean-exit', exitCode: 0 });
  fakeApp.emit('render-process-gone', {}, null, { reason: 'crashed', exitCode: 9 });
  fakeApp.emit('child-process-gone', {}, { type: 'Utility', reason: 'clean-exit', exitCode: 0 });
  fakeApp.emit('child-process-gone', {}, { type: 'GPU', reason: 'killed', exitCode: 15 });
  const hooked = F.recentErrorsText().split('\n');
  assert.equal(hooked.length, 4, 'clean exits ignored, 4 real error events recorded');
  assert.equal(hooked[0], 'uncaughtException');
  assert.equal(hooked[1], 'unhandledRejection');
  assert.equal(hooked[2], 'render-process-gone');
  assert.equal(hooked[3], 'child-process-gone');

  // §256: per-profile and private-window error-ring isolation via webContents session and profile tag
  F._clearErrors();
  const profA = { id: 'prof-a', incognito: false };
  const profB = { id: 'prof-b', incognito: false };
  const profPriv = { id: 'incognito-abc12345', incognito: true, parent: profA };
  const sesA = { isPersistent: () => true }, sesB = { isPersistent: () => true }, sesPriv = { isPersistent: () => false }, sesUnknownMem = { isPersistent: () => false };
  spaces.prepare(sesA, 'home', profA);
  spaces.prepare(sesB, 'home', profB);
  spaces.prepare(sesPriv, 'home', profPriv);
  fakeProc.emit('uncaughtExceptionMonitor', new Error('app-wide-err'));
  fakeApp.emit('render-process-gone', {}, { session: sesA }, { reason: 'crashed-a', exitCode: 1 });
  fakeApp.emit('render-process-gone', {}, { session: sesB }, { reason: 'crashed-b', exitCode: 2 });
  fakeApp.emit('render-process-gone', {}, { session: sesPriv }, { reason: 'crashed-priv', exitCode: 3 });
  fakeApp.emit('render-process-gone', {}, { session: sesUnknownMem }, { reason: 'crashed-unmapped-mem', exitCode: 4 });
  F.recordError('render-process-gone', 'other-origin https://other-profile.test/secret', { profileId: 'prof-b', incognito: false });
  F.recordError('render-process-gone', 'private-origin https://private-site.test/secret', { profileId: 'prof-a', incognito: true });
  const errA = F.recentErrorsText(profA);
  assert(errA.includes('uncaughtException') && !errA.includes('app-wide-err'), 'profile A sees app-wide errors');
  assert(errA.includes('crashed-a (1)'), 'profile A sees its own session errors');
  assert(!errA.includes('crashed-b') && !errA.includes('other-profile.test'), 'profile A never sees profile B errors or origins');
  assert(!errA.includes('crashed-priv') && !errA.includes('crashed-unmapped-mem') && !errA.includes('private-site.test'), 'profile A never sees private-window or unmapped in-memory errors');
  const errB = F.recentErrorsText(profB);
  assert(errB.includes('uncaughtException') && !errB.includes('app-wide-err') && errB.includes('crashed-b (2)') && errB.includes('https://other-profile.test'), 'profile B sees app-wide and its own errors');
  assert(!errB.includes('crashed-a') && !errB.includes('crashed-priv') && !errB.includes('private-site.test'), 'profile B never sees profile A or private errors');
  assert.equal(F.recentErrorsText(profPriv), '', 'private profile never gets any recent errors');
  // Untracked session falls back to profiles.ofWebContents when wc is tagged
  const wcTaggedA = { id: 999888, session: { isPersistent: () => true } };
  const origOfWc = profiles.ofWebContents;
  profiles.ofWebContents = w => (w === wcTaggedA ? profA : origOfWc(w));
  try {
    fakeApp.emit('render-process-gone', {}, wcTaggedA, { reason: 'tagged-a', exitCode: 5 });
  } finally {
    profiles.ofWebContents = origOfWc;
  }
  assert(F.recentErrorsText(profA).includes('tagged-a (5)') && !F.recentErrorsText(profB).includes('tagged-a (5)'));
  F._clearErrors();

  // §255: box validation and bitmap redaction with 4 px padding
  assert.equal(F.isValidBoxes([]), true);
  assert.equal(F.isValidBoxes([[0.1, 0.2, 0.3, 0.4]]), true);
  assert.equal(F.isValidBoxes(Array(20).fill([0, 0, 0.1, 0.1])), true);
  for (const bad of ['nope', null, Array(21).fill([0, 0, 0.1, 0.1]), [[0, 0, 0, 0.5]], [[-0.1, 0, 0.2, 0.2]], [[0.8, 0, 0.3, 0.2]], [[0, 0, NaN, 0.2]], [[0, 0, 0.2]]]) {
    assert.equal(F.isValidBoxes(bad), false, 'rejects invalid boxes');
  }
  const srcBmp = Buffer.alloc(100 * 100 * 4, 200);
  const redBmp = F.redactBitmap(srcBmp, 100, 100, [[0.2, 0.3, 0.2, 0.2]]);
  assert.equal(srcBmp[(35 * 100 + 25) * 4], 200, 'original bitmap is never mutated');
  const px = (b, x, y) => [b[(y * 100 + x) * 4], b[(y * 100 + x) * 4 + 1], b[(y * 100 + x) * 4 + 2], b[(y * 100 + x) * 4 + 3]];
  assert.deepEqual(px(redBmp, 25, 35), [0, 0, 0, 255], 'interior is solid black');
  assert.deepEqual(px(redBmp, 16, 26), [0, 0, 0, 255], '4 px padding outside top-left is solid black');
  assert.deepEqual(px(redBmp, 43, 53), [0, 0, 0, 255], '4 px padding outside bottom-right is solid black');
  assert.deepEqual(px(redBmp, 15, 25), [200, 200, 200, 200], 'pixel just beyond 4 px padding is untouched');

  // IPC handler checks inside isolated feedback module context
  const handlers = {}, posts = [], sizes = [], encodedBuffers = [], mod = { exports: {} }, shell = { setIgnoreMenuShortcuts() {} };
  let captureResolve, tabUrl = prep.url, failNext = false;
  const bitmap = Buffer.alloc(100 * 50 * 4, 200);
  const image = { getSize: () => ({ width: 100, height: 50 }), resize: ({ width }) => (sizes.push(width), image), toBitmap: () => bitmap, toJPEG: () => Buffer.from('masked-jpeg') };
  const wideImage = { getSize: () => ({ width: 2400, height: 1200 }), resize: ({ width }) => (sizes.push(width), image), toBitmap: () => bitmap, toJPEG: () => Buffer.from('masked-jpeg') };
  const tab = Object.assign(new (require('node:events').EventEmitter)(), { isDestroyed: () => false, getURL: () => tabUrl });
  const W = { shellView: { webContents: shell }, tabs: { activeId: () => 1, wcOf: () => tab } }, m = { W, sender: shell, profile: { id: 'default' } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../feedback'), 'utf8'), {
    exports: mod.exports, module: mod, Buffer, URL, AbortSignal, process, console, globalThis: {},
    require: id => id === './release-config' ? { ...require('../release-config'), load: () => ({ feedbackURL: 'https://example.test/send', feedbackKey: 'fixture' }) }
      : id === './navigation' ? { close() {} }
      : id === './safe-browsing' ? { warningOf: () => null }
      : id.startsWith('node:') ? require(id) : require(path.resolve(__dirname, '..', id))
  });
  mod.exports.register(
    { handle: (ch, fn) => { handlers[ch] = fn; }, reveal() {} },
    {
      meta,
      capture: async () => wideImage,
      encodeBitmap: (buf, size) => { encodedBuffers.push({ buf, size }); return Buffer.from('redacted-jpeg').toString('base64'); },
      fetch: async (url, opts) => { posts.push([url, opts]); return { ok: !failNext }; }
    }
  );
  assert.equal(handlers['feedback:visible']({ open: true }, { ...m, sender: {} }).error, 'forbidden');
  assert(handlers['feedback:visible']({ open: true }, m).ok);
  const prepare = () => handlers['feedback:prepare']({}, m);
  const capture = (report, on = true) => handlers['feedback:prepare']({ report, capture: on }, m);
  const ready = await prepare();
  assert(ready.canScreenshot && ready.canAddress && !ready.canErrors);
  assert.match(ready.id, F.REPORT_ID_RE);
  assert.deepEqual(sizes, [], 'opening the sheet never captures the page');
  assert.equal(ready.address, F.sanitizePageUrl(tabUrl));
  assert(!ready.thumbnail && !ready.preview);
  assert.equal((await capture('INVALID')).ok, false);
  assert.equal((await capture(ready.id, 'true')).ok, false);
  assert.equal((await handlers['feedback:send']({ note: 'too early', screenshot: true, address: false }, m)).error, 'bad-input');
  assert((await capture(ready.id)).preview);
  assert.deepEqual(sizes, [1600, 360]);
  assert.equal(posts.length, 0);

  // Strict type checks on feedback:send
  for (const bad of [
    { note: 'x', screenshot: true, address: true, url: 'https://forged.test' },
    { note: 'x', screenshot: true, address: true, id: 'FORG-ED00' },
    { note: 'x', screenshot: false, address: false, replyTo: 123 },
    { note: 'x', screenshot: false, address: false, errors: 'yes' },
    { note: 'x', screenshot: false, address: false, boxes: 'bad' },
    { note: 'x', screenshot: false, address: false, boxes: [[0, 0, 2, 0.1]] },
    { note: 123, screenshot: false, address: false }
  ]) {
    assert.equal((await handlers['feedback:send'](bad, m)).error, 'bad-input');
  }

  // Failed send preserves ID for retry, redaction encodes redacted bitmap
  failNext = true;
  const failed = await handlers['feedback:send']({ note: 'retry me', screenshot: true, address: true, replyTo: 'dev@example.test', boxes: [[0.1, 0.1, 0.2, 0.2]] }, m);
  assert.equal(failed.ok, false);
  assert.equal(encodedBuffers.length, 1);
  assert.equal(encodedBuffers[0].buf[(15 * 100 + 15) * 4], 0, 'redacted pixel is black before JPEG encode');
  failNext = false;
  const retried = await handlers['feedback:send']({ note: 'retry me', screenshot: true, address: true, replyTo: 'dev@example.test', boxes: [[0.1, 0.1, 0.2, 0.2]] }, m);
  assert(retried.ok && retried.id === ready.id, 'retry succeeds with same report ID');
  const firstSent = JSON.parse(posts[0][1].body), retrySent = JSON.parse(posts[1][1].body);
  assert.equal(firstSent.id, ready.id);
  assert.equal(retrySent.id, ready.id);
  assert.equal(retrySent.replyTo, 'dev@example.test');
  assert.equal(retrySent.image, Buffer.from('redacted-jpeg').toString('base64'));
  assert.equal(retrySent.url, 'https://example.test/path?q=1');
  assert.equal(posts[1][1].headers['x-epoch-feedback'], 'fixture');
  assert.equal('x-dot-feedback' in posts[1][1].headers, false);
  assert.equal(posts[1][1].credentials, 'omit');
  assert.equal(posts[1][1].redirect, 'error');
  assert(posts[1][1].signal instanceof AbortSignal);

  // §253: long query/hash shortened without discarding image; long path hides address while keeping screenshot
  tabUrl = longQueryUrl;
  const longQueryPrep = await handlers['feedback:prepare']({}, m);
  assert.equal(longQueryPrep.address, F.sanitizePageUrl(longQueryUrl));
  assert((await capture(longQueryPrep.id)).ok);
  assert(longQueryPrep.ok && longQueryPrep.canScreenshot && longQueryPrep.canAddress);
  assert((await handlers['feedback:send']({ note: 'long query', screenshot: true, address: true }, m)).ok);
  assert.equal(JSON.parse(posts.at(-1)[1].body).url, 'https://example.test/path');
  assert(JSON.parse(posts.at(-1)[1].body).image);

  tabUrl = longPathUrl;
  const longPathPrep = await handlers['feedback:prepare']({}, m);
  assert.equal(longPathPrep.address, null);
  assert((await capture(longPathPrep.id)).ok);
  assert(longPathPrep.ok && longPathPrep.canScreenshot && !longPathPrep.canAddress, 'over-2048 path hides address but captures screenshot');
  assert((await handlers['feedback:send']({ note: 'long path', screenshot: true, address: false }, m)).ok);
  assert.equal(JSON.parse(posts.at(-1)[1].body).url, undefined);
  assert(JSON.parse(posts.at(-1)[1].body).image);

  // §254, §256: recent errors scoped to app-wide + sending profile, excluding other profiles and private windows
  tabUrl = prep.url;
  mod.exports.recordError('uncaughtException', 'failed at /Users/bob/app.js https://a.test/secret', '/Users/bob');
  mod.exports.recordError('render-process-gone', 'default-own-crash', { profileId: 'default', incognito: false });
  mod.exports.recordError('render-process-gone', 'other-profile-crash https://other.test/p', { profileId: 'work1234', incognito: false });
  mod.exports.recordError('render-process-gone', 'private-crash https://priv.test/p', { profileId: 'incognito-1', incognito: true });
  const withErrPrep = await handlers['feedback:prepare']({}, m);
  assert(withErrPrep.canErrors && withErrPrep.errors.includes('uncaughtException') && !withErrPrep.errors.includes('app.js') && !withErrPrep.errors.includes('a.test'));
  assert(withErrPrep.errors.includes('default-own-crash'), 'sending profile sees its own errors');
  assert(!withErrPrep.errors.includes('other-profile-crash') && !withErrPrep.errors.includes('other.test'), 'sending profile excludes other profiles');
  assert(!withErrPrep.errors.includes('private-crash') && !withErrPrep.errors.includes('priv.test'), 'sending profile excludes private-window errors');
  assert((await handlers['feedback:send']({ note: 'with errors', screenshot: false, address: false, errors: true }, m)).ok);
  assert.equal(JSON.parse(posts.at(-1)[1].body).errors, withErrPrep.errors);

  m.profile.incognito = true;
  const privPrep = await handlers['feedback:prepare']({}, m);
  assert.equal((await capture(privPrep.id)).ok, false);
  assert(!privPrep.canScreenshot && !privPrep.canAddress && !privPrep.canErrors);
  assert((await handlers['feedback:send']({ note: 'private', screenshot: true, address: true, errors: true }, m)).ok);
  assert.deepEqual(JSON.parse(posts.at(-1)[1].body), { id: privPrep.id, note: 'private', ...meta });
  mod.exports._clearErrors();

  // Tour registry exclusion
  m.profile.incognito = false;
  const example = require('../welcome-example'), tour = example.begin(W), beforeSizes = sizes.length;
  try {
    tour.id = 1;
    const excluded = await handlers['feedback:prepare']({}, m);
    assert(excluded.ok && !excluded.canScreenshot && !excluded.canAddress);
    assert(!excluded.thumbnail && !(await capture(excluded.id)).ok);
    assert.equal(sizes.length, beforeSizes);
    tour.id = 2;
    const ordinary = await handlers['feedback:prepare']({}, m);
    assert(ordinary.canScreenshot && ordinary.canAddress, 'another tab remains capturable during a tour lifetime');
    tab.emit('did-navigate');
    assert(!(await capture(ordinary.id)).ok && sizes.length === beforeSizes, 'same-address reload is a different page');
  } finally { example.end(W, false); }

  handlers['feedback:visible']({ open: false }, m);
  assert.equal((await handlers['feedback:send']({ note: 'closed', screenshot: false, address: false }, m)).error, 'forbidden');

  // Closing during a capture cannot put an image back into the window's prepared state.
  m.profile.incognito = false;
  mod.exports.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { meta, capture: () => new Promise(r => { captureResolve = r; }), fetch: async () => { throw Error('no network'); } });
  handlers['feedback:visible']({ open: true }, m);
  const active = await prepare();
  const first = capture(active.id);
  assert((await capture(active.id, false)).ok);
  captureResolve(wideImage);
  assert.equal((await first).error, 'cancelled');
  assert.equal((await handlers['feedback:send']({ note: 'stale', screenshot: true, address: false }, m)).error, 'bad-input');
  const reload = capture(active.id);
  tab.emit('did-navigate');
  captureResolve(wideImage);
  assert.equal((await reload).error, 'page-changed');
  const pending = capture((await prepare()).id);
  for (const screenshot of [false, true]) assert.equal((await handlers['feedback:send']({ note: 'too early', screenshot, address: false }, m)).error, 'bad-input', 'main refuses Send during capture');
  handlers['feedback:visible']({ open: false }, m);
  captureResolve(wideImage);
  assert.equal((await pending).error, 'cancelled');

  // Exercise the real renderer open/close/submit/controls code, including ID status, replyTo validation and errors preview.
  const uiSource = fs.readFileSync(require.resolve('../shell/feedback'), 'utf8');
  const ui = uiSource.slice(uiSource.indexOf('  const MAX_REPLY_TO'), uiSource.indexOf('  const root ='))
    + uiSource.slice(uiSource.indexOf('  function syncControls()'), uiSource.indexOf('  function setStatus('))
    + uiSource.slice(uiSource.indexOf('  async function close()'), uiSource.indexOf("  note.addEventListener('input'"));
  let overlays = 0, focused = 0, inert = false, closedCalls = 0, lastStatus = '', lastState = '';
  const preparedUI = { ok: true, id: '7788-WXYZ', canScreenshot: true, canAddress: true, address: 'https://example.test/preview', canErrors: true, errors: 'uncaughtException: sample', metaLine: 'Fixture metadata' };
  const capturedUI = { ok: true, thumbnail: 'data:image/jpeg;base64,fixture', preview: 'data:image/jpeg;base64,full', imageSize: { width: 800, height: 500 } };
  const mkImg = () => ({ removeAttribute() { this.src = ''; }, getAttribute() { return this.src; } });
  const uiContext = {
    openSeq: 0, closeTimer: null, sending: false, editing: false, drag: null, currentId: '', baseThumbSrc: '', basePreviewSrc: '', fullSize: null, boxes: [], baseThumbImg: null,
    root: { hidden: true, dataset: { ready: 'false' } },
    card: { dataset: {} },
    title: {}, fields: {}, shotText: {}, addrPreview: {}, capturing: false, captureSeq: 0, maskHistory: [],
    formWrap: { hidden: false },
    editorWrap: { hidden: true },
    boxesLayer: { replaceChildren() {} },
    note: { value: '', focus() { focused++; } },
    replyInput: { value: '', dataset: {}, readOnly: false },
    thumb: mkImg(),
    previewImg: mkImg(),
    thumbWrap: { hidden: true, disabled: false },
    shotRow: { hidden: true }, shotToggle: { checked: false, disabled: false },
    addrRow: { hidden: true }, addrToggle: { checked: true, disabled: false },
    errorsRow: { hidden: true }, errorsToggle: { checked: true, disabled: false },
    errorsPreview: { hidden: true, textContent: '' },
    switches: { hidden: true }, meta: { textContent: '' },
    sendBtn: { disabled: true }, cancelBtn: { disabled: false }, undoBtn: { disabled: true },
    setStatus: (t, s = '') => { lastStatus = t; lastState = s; },
    setBackgroundInert: v => { inert = v; }, syncOverlay: () => { overlays++; },
    window: {}, closeMenu() {}, closeSuggest() {}, closeCommands() {}, echoTimer: null, unecho() {}, clearTimeout() {}, setTimeout: () => 1,
    requestAnimationFrame: f => f(),
    api: { visible: async on => { if (!on) closedCalls++; return { ok: true }; }, prepare: async () => preparedUI }
  };
  vm.createContext(uiContext); vm.runInContext(ui, uiContext);
  assert((await uiContext.open()).ok);
  assert(!uiContext.root.hidden && inert);
  assert.equal(overlays, 1); assert.equal(focused, 1);
  assert(!uiContext.shotToggle.checked && !uiContext.addrToggle.checked && !uiContext.errorsToggle.checked);
  assert(uiContext.thumbWrap.hidden && uiContext.addrPreview.hidden);
  uiContext.addrToggle.checked = true; uiContext.syncControls();
  assert(!uiContext.addrPreview.hidden && uiContext.addrPreview.textContent === preparedUI.address);
  assert(uiContext.errorsPreview.hidden && uiContext.errorsPreview.textContent === 'uncaughtException: sample');
  uiContext.note.value = 'Valid note'; uiContext.replyInput.value = 'bad-email'; uiContext.syncControls();
  assert(uiContext.sendBtn.disabled && uiContext.replyInput.dataset.invalid === 'true', 'invalid replyTo disables Send');
  for (const badReply of ['a,b@x.com', 'a;b@x.com', '<a@x.com>', 'a>b@x.com', '"a"@x.com', 'a b@x.com', 'a@x.com\n', 'a\x00@x.com']) {
    uiContext.replyInput.value = badReply; uiContext.syncControls();
    assert(uiContext.sendBtn.disabled && uiContext.replyInput.dataset.invalid === 'true', 'renderer rejects replyTo: ' + JSON.stringify(badReply));
  }
  uiContext.replyInput.value = 'ok@example.test'; uiContext.syncControls();
  assert(!uiContext.sendBtn.disabled && !uiContext.replyInput.dataset.invalid, 'valid replyTo enables Send');
  uiContext.errorsToggle.checked = true; uiContext.syncControls();
  assert(!uiContext.errorsPreview.hidden, 'toggling Recent errors reveals exact error text');
  uiContext.note.value = 'Discarded'; await uiContext.close();
  assert(uiContext.root.hidden && !inert); assert.equal(uiContext.note.value, ''); assert.equal(uiContext.replyInput.value, ''); assert.equal(overlays, 2); assert.equal(closedCalls, 1);
  uiContext.api.prepare = async () => ({ ok: false, error: 'not-found' });
  assert.equal((await uiContext.open()).ok, false); assert(uiContext.root.hidden); assert.equal(closedCalls, 2);

  // Hold preparation while the owner types: neither a click nor direct submit can send.
  let prepareResolve, prepareStarted, uiSent;
  uiContext.api.prepare = () => new Promise(resolve => { prepareResolve = resolve; prepareStarted(); });
  uiContext.api.send = async input => { uiSent = input; return { ok: true, id: '7788-WXYZ' }; };
  const preparing = new Promise(resolve => { prepareStarted = resolve; }), opening = uiContext.open(); await preparing;
  assert(!uiContext.root.hidden && inert); assert.equal(uiContext.root.dataset.ready, 'false');
  assert(uiContext.switches.hidden && !uiContext.shotToggle.checked && !uiContext.thumb.src, 'pending capture shows no stale selection or thumbnail');
  uiContext.note.value = 'Typed during capture'; uiContext.syncControls();
  assert(uiContext.sendBtn.disabled && uiContext.shotToggle.disabled && uiContext.addrToggle.disabled && uiContext.errorsToggle.disabled);
  await uiContext.submit(); assert.equal(uiSent, undefined);
  prepareResolve(preparedUI); assert((await opening).ok); assert.equal(uiContext.root.dataset.ready, 'true');
  assert(!uiContext.sendBtn.disabled && !uiContext.shotToggle.checked && uiContext.thumbWrap.hidden);
  uiContext.api.capture = async (id, on) => {
    assert.equal(id, preparedUI.id); assert(on);
    return new Promise(resolve => { captureResolve = resolve; });
  };
  uiContext.shotToggle.checked = true;
  const taking = uiContext.toggleScreenshot();
  assert(uiContext.sendBtn.disabled && !uiContext.shotToggle.disabled && uiContext.thumbWrap.hidden);
  await uiContext.submit(); assert.equal(uiSent, undefined);
  captureResolve(capturedUI); await taking;
  assert(!uiContext.sendBtn.disabled && !uiContext.thumbWrap.hidden);
  uiContext.boxes.push([0.1, 0.2, 0.3, 0.4]);
  uiContext.shotToggle.checked = false; await uiContext.toggleScreenshot(); assert(uiContext.thumbWrap.hidden);
  uiContext.shotToggle.checked = true; await uiContext.toggleScreenshot(); assert(!uiContext.thumbWrap.hidden);
  await uiContext.submit();
  assert.equal(uiSent.screenshot, true);
  assert.equal(uiSent.note, 'Typed during capture');
  assert.equal(JSON.stringify(uiSent.boxes), JSON.stringify([[0.1, 0.2, 0.3, 0.4]]));
  assert.equal(lastStatus, 'Sent · 7788-WXYZ');
  assert.equal(lastState, 'sent');
  await uiContext.close(); assert.equal(uiContext.root.dataset.ready, 'false');

  const preparingAgain = new Promise(resolve => { prepareStarted = resolve; }), cancelledOpen = uiContext.open(); await preparingAgain; await uiContext.close(); prepareResolve(preparedUI);
  assert.equal((await cancelledOpen).ok, false); assert(uiContext.root.hidden); assert.equal(uiContext.root.dataset.ready, 'false', 'late preparation cannot mark a closed sheet ready');

  // The real renderer must survive preparation through the real main handler.
  mod.exports.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { meta, capture: async () => wideImage });
  uiContext.api = { visible: async open => handlers['feedback:visible']({ open }, m), prepare, capture };
  assert((await uiContext.open()).ok); assert(W.feedbackModal && !uiContext.root.hidden); assert(!uiContext.shotToggle.checked && !uiContext.addrToggle.checked);
  uiContext.shotToggle.checked = true; await uiContext.toggleScreenshot();
  assert(!uiContext.thumbWrap.hidden && uiContext.shotToggle.checked && uiContext.thumb.src.startsWith('data:image/jpeg;base64,'));
  await uiContext.close();
  assert((await uiContext.open()).ok);
  tab.emit('did-navigate');
  uiContext.shotToggle.checked = true; await uiContext.toggleScreenshot();
  assert(uiContext.shotRow.hidden && !uiContext.shotToggle.checked && uiContext.thumbWrap.hidden);
  assert.equal(lastState, 'error');
  await uiContext.close(); assert(!W.feedbackModal && uiContext.root.hidden);
  console.log('feedback checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
