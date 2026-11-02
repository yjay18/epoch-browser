// Node-only, temporary profiles and fake DownloadItems. No Electron, network or owner data.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { EventEmitter } = require('node:events');
const recent = require('../downloads-recent'), F = require('../pages/downloads-format'), downloads = require('../downloads'), ipc = require('../downloads-ipc');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-w6-downloads-'));
const dir = path.join(root, 'profile'), out = path.join(root, 'files'); fs.mkdirSync(dir); fs.mkdirSync(out);
const settings = require('../settings-store'), safety = require('../safe-browsing'), savedSettings = settings.of, savedCheck = safety.check;
settings.of = () => ({ get: () => ({ dir: out }) }); safety.check = async () => null;
const P = { id: 'fixture', dir }, sent = [], prompts = [];
const context = (profile = P) => ({ profile, userData: profile.dir, app: { getPath: () => out }, send: (ch, d) => sent.push([ch, d]),
  prompt: async req => { prompts.push(req); return 'save'; } });
function item(name = 'report.txt') {
  const x = new EventEmitter(); let paused = false, state = 'progressing', received = 20;
  Object.assign(x, { setSavePath(file) { x.part = file; fs.writeFileSync(file, 'fixture'); }, pause() { paused = true; }, resume() { paused = false; },
    canResume: () => paused, isPaused: () => paused, getState: () => state, getFilename: () => name, getURL: () => 'https://files.test/download?token=secret',
    getTotalBytes: () => 100, getReceivedBytes: () => received, cancel() { state = 'cancelled'; x.emit('done', {}, state); },
    finish(s = 'completed') { state = s; received = 100; x.emit('done', {}, s); }, advance(n) { received = n; x.emit('updated', {}, state); } });
  return x;
}
(async () => {
  const store = recent.create({ dir });
  for (let id = 1; id <= 205; id++) store.items.push({ d: { id, filename: 'r.txt', host: 'files.test', total: 12, state: 'completed', at: 10 }, file: path.join(out, 'r.txt'), url: 'https://files.test/path?token=secret', session: {} });
  store.save(); const raw = fs.readFileSync(path.join(dir, 'downloads.json'), 'utf8'), persisted = JSON.parse(raw);
  a.equal(persisted.items.length, 200); a.equal(persisted.items[0].id, 6); a(!raw.includes('secret') && !raw.includes('https:') && !raw.includes('session'));
  a.equal(fs.statSync(path.join(dir, 'downloads.json')).mode & 0o777, 0o600);
  a.equal(recent.create({ dir }).items.length, 200);
  a.equal(recent.create({ dir, private: true }).items.length, 0, 'private instances never read existing metadata');
  recent.create({ dir, private: true }).save(); a.equal(fs.readFileSync(path.join(dir, 'downloads.json'), 'utf8'), raw);
  const retry = { ended: true, d: { state: 'cancelled' }, url: 'https://files.test/file?token=secret', session: {} };
  a(recent.retryable(retry)); a(!recent.retryable({ ...retry, url: undefined })); a(!recent.retryable({ ...retry, session: null }));
  a(!recent.retryable({ ...retry, blocked: true })); a(!recent.retryable({ ...retry, ended: false }));
  a(recent.retryable({ ...retry, url: 'data:text/plain,fixture' })); a(!recent.retryable({ ...retry, url: 'javascript:alert(1)' }));
  const privateDir = path.join(root, 'never-created'); const priv = recent.create({ dir: privateDir, private: true }); priv.items.push(store.items[0]); priv.save(); a(!fs.existsSync(privateDir));
  a.equal(recent.hostOf('https://name:password@files.test:444/path?secret=yes'), 'files.test');
  fs.rmSync(path.join(dir, 'downloads.json'));
  const inst = downloads.create(context()), requests = [], session = { downloadURL: url => requests.push(url) }, wc = { isDestroyed: () => false, getURL: () => 'https://files.test/', session };
  const first = item(); await inst.onDownload(first, wc); const id = inst.list()[0].id;
  a.equal(prompts[0].kind, 'download'); a.equal(prompts[0].safe, 'cancel'); a.equal(inst.list()[0].state, 'progressing');
  a(inst.control(id, 'pause')); a.equal(inst.list()[0].state, 'paused'); a(inst.list()[0].canResume); a(inst.control(id, 'resume')); a.equal(inst.list()[0].state, 'progressing');
  a(!inst.remove(id)); a(!inst.retry(id)); first.advance(60); a.equal(inst.list()[0].received, 60);
  first.finish(); a.equal(inst.list()[0].state, 'completed'); a(inst.done(id)); a(!inst.cancel(id)); a(!inst.retry(id));
  const second = item('cancelled.txt'); await inst.onDownload(second, wc); const cancelId = inst.list()[0].id; a(inst.cancel(cancelId)); a.equal(inst.list()[0].state, 'cancelled'); a(inst.list()[0].canRetry);
  a(inst.retry(cancelId)); a.deepEqual(requests, ['https://files.test/download?token=secret']);
  const closed = item('closed-tab.txt');
  await inst.onDownload(closed, { isDestroyed: () => true, get session() { a.fail('destroyed source tab must not be read'); } }, session);
  closed.finish('interrupted'); a(inst.retry(inst.list()[0].id), 'the session survives the source tab');
  const third = item('failed.txt'); await inst.onDownload(third, wc); third.finish('interrupted'); a(inst.list()[0].canRetry); a.equal(inst.list()[0].error, 'Download interrupted');
  const reloaded = downloads.create(context()); a(!reloaded.list().some(d => d.canRetry), 'URLs never survive a restart');
  const active = recent.create({ dir }); active.items.push({ d: { id: 99, filename: 'partial.txt', host: 'files.test', total: 100, state: 'paused', at: 10 } }); active.save();
  a.equal(recent.create({ dir }).items.at(-1).d.state, 'interrupted');
  const handlers = {}, calls = []; let icons = 0;
  ipc._setDeps({ shell: { openPath: async f => { calls.push(['open', f]); return ''; }, showItemInFolder: f => calls.push(['reveal', f]) }, app: { getFileIcon: async () => { icons++; return { toDataURL: () => 'data:image/png;base64,AA==' }; } }, drag: f => calls.push(['drag', f]) });
  ipc.register({ isTest: true, handle: (ch, fn, from) => { a.deepEqual(from, ['shell', 'downloads']); handlers[ch] = fn; } }, () => inst, downloads.isRisky);
  const meta = { profile: P, sender: {}, W: { tabs: { openInternal: name => (a.equal(name, 'downloads'), 8) } } };
  for (const ch of ['list', 'clear', 'folder', 'show-all']) a.equal((await handlers['downloads:' + ch]({ url: 'https://evil.test/' }, meta)).error, 'bad-input');
  for (const ch of ['open', 'reveal', 'drag', 'pause', 'resume', 'cancel', 'retry', 'remove']) {
    for (const id of [null, 0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]) a.equal((await handlers['downloads:' + ch]({ id }, meta)).error, 'bad-input');
    a.equal((await handlers['downloads:' + ch]({ id: 1, path: '/fake' }, meta)).error, 'bad-input');
  }
  await handlers['downloads:list']({}, meta); await handlers['downloads:list']({}, meta); a.equal(icons, 1, 'icons cached by extension');
  a.equal((await handlers['downloads:open']({ id }, meta)).ok, true); a.equal(calls.at(-1)[0], 'open');
  a.equal((await handlers['downloads:reveal']({ id }, meta)).ok, true); a.equal(calls.at(-1)[0], 'reveal');
  const risky = item('installer.dmg'); await inst.onDownload(risky, wc); risky.finish(); const riskyId = inst.list()[0].id;
  a.equal((await handlers['downloads:open']({ id: riskyId }, meta)).revealed, true); a.equal(calls.at(-1)[0], 'reveal');
  a.equal((await handlers['downloads:drag']({ id }, meta)).ok, true); a.equal(calls.at(-1)[0], 'drag');
  const file = inst.done(id).file; fs.rmSync(file); a.equal((await handlers['downloads:open']({ id }, meta)).error, 'not-found'); a(inst.list().find(d => d.id === id).missing);
  fs.writeFileSync(file, 'restored'); a(inst.done(id)); a(!inst.list().find(d => d.id === id).missing); fs.rmSync(file);
  a(inst.remove(cancelId)); a(!fs.existsSync(file)); inst.clear(); a.equal(inst.list().length, 0); a(fs.existsSync(path.join(out, 'installer.dmg')), 'clear never deletes files');
  a.equal(F.size(2300000), '2.3 MB'); a.equal(F.size(0), '0 B'); a.equal(F.ago(0, 300000), '5 min ago'); a.equal(F.ago(400000, 300000), 'Just now');
  a.equal(F.middle('short.pdf'), 'short.pdf'); a(F.middle('very-long-name-'.repeat(8) + '.tar.gz').endsWith('.gz')); a.equal(F.middle('x'.repeat(80) + '.pdf').length, 36);
  a.equal(F.remaining({ received: 100, total: 1100, speed: 100 }), '10 sec left'); a.equal(F.status({ missing: true }), 'Moved or deleted');
  const now = new Date(2026, 10, 2, 12).getTime(); a.equal(F.group(now, now), 'Today'); a.equal(F.group(now - 86400000, now), 'Yesterday'); a.equal(F.group(now - 3 * 86400000, now), 'Earlier');
  const Pi = { id: 'private', incognito: true, parent: P, dir: privateDir }, privateDownloads = downloads.create(context(Pi));
  const p = item('private.txt'); await privateDownloads.onDownload(p, wc); p.finish(); a.equal(privateDownloads.list().length, 1); privateDownloads.dispose(); a(!fs.existsSync(privateDir));
  a.equal(require('../privacy').parse({ downloads: true, confirmed: true, spaces: 'all' }).downloads, true);
  a.equal(require('../privacy').parse({ downloads: 'yes', confirmed: true, spaces: 'all' }), null);
  const vm = require('node:vm'); let stolen = 0;
  const renderer = { window: { DotDownloadsFormat: F }, document: { activeElement: { dataset: {}, closest: () => ({ dataset: { id: 'another-day' } }) } } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/downloads-rows'), 'utf8'), renderer);
  const box = { children: [], contains: () => false, replaceChildren() {}, closest: () => ({ querySelector: () => ({ focus: () => { stolen++; } }) }) };
  renderer.window.DotDownloadsRows.render(box, [], {}, () => {}); a.equal(stolen, 0, 'refreshing another day cannot steal row focus');
  box.contains = () => true; renderer.window.DotDownloadsRows.render(box, [], {}, () => {}); a.equal(stolen, 1, 'removing the last focused row restores a useful focus target');
  const privacy = require('../privacy'), spaces = require('../spaces'), previousSpaces = spaces.of, previousDownloads = downloads.of;
  let cleared = false, privacyHandler;
  try {
    spaces.of = () => ({ ids: () => ['home'], sessionFor: () => ({}) }); downloads.of = () => ({ clear: () => { cleared = true; } });
    privacy.register({ handle: (ch, fn) => { privacyHandler = fn; } });
    a.equal((await privacyHandler({ downloads: true, confirmed: true, spaces: 'all' }, { profile: P })).ok, true); a(cleared);
  } finally { spaces.of = previousSpaces; downloads.of = previousDownloads; }
  inst.dispose(); reloaded.dispose(); console.log('w6 downloads self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { ipc._setDeps(null); settings.of = savedSettings; safety.check = savedCheck; fs.rmSync(root, { recursive: true, force: true }); });
