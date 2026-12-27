// Downloads: always confirmed in the bar, saved to the folder from the settings, progress, cancel, open/reveal.
// Area: downloads. Contract: ARCHITECTURE.md 14.5 and 17.9. Per profile: its own
// list, staging under <profile>/downloads-staging (emptied when the profile's downloads first start), the card in its
// window; the folder itself is browser-wide (Shared/settings.json). Recent metadata follows section 82.
const fs = require('node:fs');
const path = require('node:path');
const profiles = require('./profiles');

const recent = require('./downloads-recent');
const MAX_ITEMS = 200;
const TICK_MS = 250;
// opened with "reveal in Finder" instead of being run; '' = no extension (could be a bare executable)
const RISKY = new Set(['', 'app', 'command', 'sh', 'bash', 'zsh', 'csh', 'pkg', 'mpkg', 'dmg', 'terminal', 'tool', 'workflow', 'scpt',
  'applescript', 'jar', 'py', 'rb', 'pl', 'exe', 'msi', 'bat', 'cmd', 'webloc', 'inetloc', 'fileloc',
  'mobileconfig', 'shortcut', 'prefpane', 'saver', 'kext', 'plugin', 'bundle', 'osax', 'dylib', 'wflow', 'action', 'scptd', 'xpc',
  'widget', 'html', 'htm', 'svg', 'webarchive', 'iso', 'img', 'xip']);

/**
 * Safe file name: basename only, no control chars or / \ :, no bidi or zero-width characters (so "invoice\u202Efdp.app"
 * cannot show as "invoiceppa.pdf"), no leading dots, at most 200 chars, else 'download'.
 */
function cleanName(name, platform = process.platform) {
  let s = path.basename(String(name || '')).replace(/[\u0000-\u001f\u007f/\\:\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
  // §283: Windows refuses < > " | ? *, a trailing dot or space, and device names such as CON or COM1
  if (platform === 'win32') s = s.replace(/[<>"|?*]/g, '');
  s = s.replace(/^[\s.]+/, '').trim().slice(0, 200);
  if (platform === 'win32') s = s.replace(/[. ]+$/, '').replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i, '_$1');
  return s || 'download';
}

/** macOS quarantine flag, so Gatekeeper and XProtect check the file when it is opened. Throws when it cannot be set. */
function quarantine(file) {
  if (process.platform !== 'darwin') return;
  const stamp = Math.floor(Date.now() / 1000).toString(16);
  require('node:child_process').execFileSync('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0083;${stamp};Epoch;`, file], { stdio: 'ignore', timeout: 5000 });
}

/** 2.3 MB style (1000-based, like Finder). */
function formatSize(n) {
  if (!(n > 0)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${i === 0 ? v : v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

// §283: Windows also runs scripts, shortcuts and installers of these types when they are opened
const RISKY_WIN = new Set(['lnk', 'url', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'scr', 'hta', 'com', 'pif', 'reg', 'msc', 'cpl',
  'inf', 'msp', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller', 'application', 'chm', 'jnlp', 'library-ms', 'settingcontent-ms', 'diagcab']);
const isRisky = (name, platform = process.platform) => { const ext = path.extname(name).slice(1).toLowerCase(); return RISKY.has(ext) || platform === 'win32' && RISKY_WIN.has(ext); };

/**
 * Moves `part` into `dir` as `filename`, or `name (1).ext`, `name (2).ext` … when taken. Never overwrites: a hard link
 * fails on an existing name, and a copy to another volume uses COPYFILE_EXCL. @returns {string} the name used
 */
function place(part, dir, filename) {
  const ext = path.extname(filename), base = filename.slice(0, filename.length - ext.length);
  for (let i = 0; i < 10000; i++) {
    const name = i ? `${base} (${i})${ext}` : filename, dest = path.join(dir, name);
    try { fs.linkSync(part, dest); }
    catch (e) {
      if (e.code === 'EEXIST') continue;
      try { fs.copyFileSync(part, dest, fs.constants.COPYFILE_EXCL); } // EXDEV, or a volume without hard links
      catch (e2) { if (e2.code === 'EEXIST') continue; throw e2; }
    }
    fs.rmSync(part, { force: true });
    return name;
  }
  throw Object.assign(new Error('no free name'), { code: 'EEXIST' });
}

function folderOk(dir) {
  try { return path.isAbsolute(dir) && fs.statSync(dir).isDirectory() && (fs.accessSync(dir, fs.constants.W_OK), true); }
  catch { return false; }
}

const hostOf = recent.hostOf;
const consentHost = raw => { try { const u = new URL(raw); return /^https?:$/.test(u.protocol) ? u.host : ''; } catch { return ''; } };

const ghostOwner = wc => { try { return require('./ghost').ownerOf(wc); } catch { return null; } };

/**
 * One profile's downloads (17.2): c = that profile's context (its folder, its window's prompt card and bar).
 * onDownload(item, wc) runs for every will-download on the profile's space sessions.
 */
function create(c) {
  const P = c.profile || null;
  const settings = require('./settings-store');
  // pass D1 (25.4): an incognito window's .part files wait in its parent's folder, emptied here and when it closes
  const staging = P && P.incognito ? path.join(P.parent.dir, 'downloads-staging-incognito', P.id) : path.join(c.userData, 'downloads-staging');
  fs.rmSync(staging, { recursive: true, force: true }); // leftovers from a run that ended mid-download
  // §211: a private window's partial downloads left by a crash; no private window of P is open before P's own downloads start
  if (P && !P.incognito) fs.rmSync(path.join(c.userData, 'downloads-staging-incognito'), { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  const folder = () => (P ? settings.of(P) : settings).get('downloads').dir || (c.app || require('electron').app).getPath('downloads'); // browser-wide

  const history = recent.create({ dir: c.userData, private: !!P?.incognito });
  const items = history.items; // newest last: { d, item?, file?, url?, session? }
  let seq = Math.max(0, ...items.map(x => x.d.id));
  const savedStates = new Map();
  const live = x => !!x.item && !x.ended && !x.blocked;
  const trim = () => { while (items.length > MAX_ITEMS) { const i = items.findIndex(x => !live(x)); if (i < 0) break; savedStates.delete(items[i].d.id); items.splice(i, 1); } };
  const send = (ch, data) => {
    if (!c.windows) return c.send(ch, data);
    for (const W of c.windows()) if (W.profile === P) for (const v of [W.shellView, W.tabRail]) if (v && !v.webContents.isDestroyed()) v.webContents.send(ch, data); // with side tabs the button is in the rail (§451)
  };
  const attention = require('./downloads-attention').create(state => send('downloads:attention', state));
  const notifyPage = data => (c.sendToAll || c.sendTo)?.('downloads', 'downloads:changed', data);
  const changed = () => { attention.prune(items.map(x => x.d)); send('downloads:changed', {}); notifyPage({}); };
  const view = x => ({ ...x.d, canRetry: recent.retryable(x), canResume: !x.ended && !!x.item?.canResume?.() });
  const emit = d => {
    const x = find(d.id), sameState = savedStates.get(d.id) === d.state;
    if (!sameState) { savedStates.set(d.id, d.state); history.save(); }
    attention.update(d);
    const update = x ? view(x) : { ...d };
    send('downloads:update', update);
    // The shell already has this update. Do not fetch the complete history and
    // its file icons in every window for each quarter-second of progress.
    if (sameState && x && live(x)) notifyPage({ progress: update });
    else changed();
    for (const fn of updateHooks) { try { fn(P, { ...d }); } catch {} } // pass 4.5: takeover lists downloads made during a pause
  };
  const find = id => (Number.isInteger(id) && id > 0 ? items.find(x => x.d.id === id) : undefined);

  function blocked(url, filename, hit) {
    const d = { id: ++seq, filename: cleanName(filename), host: hostOf(url), state: 'interrupted', error: `Blocked · ${hit.list}`, received: 0, total: 0, at: Date.now() };
    items.push({ d, item: null, blocked: true }); trim(); emit(d);
  }

  // A page can start downloads in a loop: this many of its cards wait at once, the rest are stopped with one line in the list.
  const MAX_WAITING = 10, waiting = new WeakMap(); // webContents -> { cards, told }

  async function onDownload(item, wc, sourceSession = null) {
    sourceSession ||= wc && !wc.isDestroyed() ? wc.session : null;
    const id = ++seq, part = path.join(staging, id + '.part');
    item.setSavePath(part); // both synchronous: nothing is written outside staging until "save"
    let ended = null; // 'completed' | 'cancelled' | 'interrupted' once the item is done
    const failed = new AbortController();
    item.once('done', (_e, state) => { ended = state; if (state !== 'completed') failed.abort(); }); // nothing left to save
    item.pause();           // a small file can still finish here (its body came with the headers); it waits in staging
    let pageUrl = '';
    try { pageUrl = wc && !wc.isDestroyed() ? wc.getURL() : ''; } catch {}
    const filename = cleanName(item.getFilename()), host = hostOf(item.getURL()) || hostOf(pageUrl) || 'this page';
    const size = formatSize(item.getTotalBytes());
    let hit = null;
    for (const url of new Set([item.getURL(), ...(item.getURLChain?.() || [])])) { hit = await require('./safe-browsing').check(url, P, sourceSession, { download: true }); if (hit) break; }
    if (hit) {
      const d = { id, filename, host, state: 'interrupted', error: `Blocked · ${hit.list}`, received: 0, total: item.getTotalBytes(), at: Date.now() };
      items.push({ d, item, blocked: true }); trim();
      item.cancel(); fs.rmSync(part, { force: true }); emit(d); return;
    }
    const queue = wc && (waiting.get(wc) || waiting.set(wc, { cards: 0, told: false }).get(wc));
    if (queue?.cards >= MAX_WAITING) {
      item.cancel(); fs.rmSync(part, { force: true });
      if (!queue.told) { queue.told = true; blocked(item.getURL(), filename, { list: 'too many downloads at once' }); }
      return;
    }
    const ai = ghostOwner(wc); // a ghost tab's download is the AI's doing, and the card says so
    const canEditImage = ['image/png', 'image/jpeg', 'image/webp'].includes(item.getMimeType?.()) && item.getTotalBytes() <= require('./image-source').MAX_IMAGE;
    const editWindow = canEditImage && c.windows?.().find(W => W.profile === P && W.tabs?.list().tabs.some(t => W.tabs.wcOf(t.id) === wc));
    if (queue) queue.cards++;
    const choice = await c.prompt({
      kind: 'download', origin: consentHost(item.getURL()) || consentHost(pageUrl) || host, text: `${ai ? `· in a ghost tab driven by ${ai.owner} (an AI, not you) · ` : ''}wants to save “${filename}”${size ? ' · ' + size : ''}`,
      choices: [{ id: 'save', label: `save to ${path.basename(folder()) || folder()}` }, { id: 'cancel', label: 'cancel' }, ...(editWindow ? [{ id: 'edit', label: 'Edit image…' }] : [])], safe: 'cancel'
    }, { signal: failed.signal });
    if (queue && !--queue.cards) queue.told = false;
    if (!['save', 'edit'].includes(choice) || failed.signal.aborted) {
      if (!ended) setImmediate(() => { try { item.cancel(); } catch {} }); // Chromium removes its own partial file
      fs.rmSync(part, { force: true });
      return;
    }
    const x = { d: { id, filename, host, state: 'progressing', received: item.getReceivedBytes(), total: item.getTotalBytes(), at: Date.now() }, item, url: item.getURL(), session: sourceSession };
    let sampleAt = Date.now(), sampleBytes = item.getReceivedBytes();
    items.push(x);
    trim();
    const finish = state => {
      x.ended = true; trim();
      Object.assign(x.d, { received: item.getReceivedBytes(), total: item.getTotalBytes(), endedAt: Date.now(), speed: 0 });
      if (state === 'completed' && choice === 'edit') {
        try {
          if (!editWindow || editWindow.win.isDestroyed() || fs.statSync(part).size > require('./image-source').MAX_IMAGE) throw Error();
          require('./art').openEditor(editWindow, fs.readFileSync(part));
        } catch { Object.assign(x.d, { state: 'interrupted', error: 'Image could not open' }); }
        fs.rmSync(part, { force: true });
        if (x.d.state === 'interrupted') return emit(x.d);
        const at = items.indexOf(x); if (at >= 0) items.splice(at, 1); // §457: it is in the editor; there is no file to open or show
        savedStates.delete(id); history.save(); changed(); return;
      }
      if (state === 'completed') {
        const dir = folder();
        try {
          if (!folderOk(dir)) throw new Error('folder unavailable');
          // set before the file shows up in the folder; the flag moves with it (and survives a copy)
          try { quarantine(part); } catch { throw new Error('not marked for Gatekeeper'); }
          x.d.filename = place(part, dir, filename);
          x.file = path.join(dir, x.d.filename);
          x.d.state = 'completed';
        } catch (e) {
          // never falls back to another folder, and never keeps a file that Gatekeeper would not check
          Object.assign(x.d, { state: 'interrupted', error: /Gatekeeper/.test(e && e.message) ? e.message : 'folder unavailable' });
        }
      } else { x.d.state = state; if (state === 'interrupted') x.d.error = 'Download interrupted'; }
      fs.rmSync(part, { force: true });
      emit(x.d);
    };
    if (ended) return finish(ended); // finished while the card was up
    let last = 0;
    item.on('updated', (_e, state) => {
      const s = item.isPaused() || state === 'interrupted' && item.canResume?.() ? 'paused' : state, changed = s !== x.d.state;
      Object.assign(x.d, { state: s, received: item.getReceivedBytes(), total: item.getTotalBytes() });
      if (changed || Date.now() - last >= TICK_MS) {
        last = Date.now(); x.d.speed = Math.max(0, (x.d.received - sampleBytes) * 1000 / Math.max(1, last - sampleAt));
        sampleAt = last; sampleBytes = x.d.received; emit(x.d);
      }
    });
    item.once('done', (_e, state) => finish(state));
    emit(x.d);
    item.resume();
  }

  const done = id => {
    const x = find(id);
    if (!x || x.d.state !== 'completed') return null;
    if (x.file && fs.existsSync(x.file)) { if (x.d.missing) { delete x.d.missing; changed(); } return x; }
    if (!x.d.missing) { x.d.missing = true; changed(); }
    return null;
  };
  return {
    profile: P, onDownload, blocked,
    attention: () => attention.replace(items.map(x => x.d)),
    acknowledge: () => attention.acknowledge(items.length > 0),
    list: () => items.map(view).reverse(),
    running: () => items.filter(live).length,
    file: id => find(id)?.file,
    control(id, action) {
      const x = find(id);
      if (!x || x.ended || !x.item || !['progressing', 'interrupted'].includes(x.item.getState())) return false;
      if (action === 'pause' && x.d.state === 'progressing') { x.item.pause(); x.d.state = 'paused'; }
      else if (action === 'resume' && ['paused', 'interrupted'].includes(x.d.state) && x.item.canResume()) { x.item.resume(); x.d.state = 'progressing'; }
      else return false;
      emit(x.d); return true;
    },
    retry(id) { const x = find(id); if (!recent.retryable(x)) return false; x.session.downloadURL(x.url); return true; },
    // Keep the rows, their retry handles and attention state until the list is committed.
    remove(id) {
      const i = items.findIndex(x => x.d.id === id);
      if (i < 0 || live(items[i])) return false;
      if (!history.save(items.filter((_, n) => n !== i))) return null; // write failed
      items.splice(i, 1); savedStates.delete(id); changed(); return true;
    },
    clear() {
      if (!history.save(items.filter(live))) return false;
      for (let i = items.length - 1; i >= 0; i--) if (!live(items[i])) {
        savedStates.delete(items[i].d.id); items.splice(i, 1);
      }
      changed(); return true;
    },
    folder,
    cancel(id) {
      const x = find(id);
      if (!x || (x.d.state !== 'progressing' && x.d.state !== 'paused') || !['progressing', 'interrupted'].includes(x.item.getState())) return false;
      x.item.cancel();
      return true;
    },
    done, // id -> { d, file } of a completed download still on disk, else null
    dispose() { for (const x of items) { try { if (live(x)) x.item.cancel(); } catch {} } }
  };
}

const of = profiles.scoped(create);
/** Downloads running or paused in every profile: quitting would lose them. */
const running = () => of.all().reduce((n, d) => n + d.running(), 0);

/** Session hook (spaces.onSession) for will-download, IPC (shell): downloads:list, :cancel, :open, :reveal on the sender's profile. */
function register(ctx) {
  require('./spaces').onSession((ses, _space, P) => ses.on('will-download', (_e, item, wc) => {
    try { require('./tabs').downloadStarted(wc); } catch {} // a tab opened only for this download closes
    let inst;
    try { inst = of(P || profiles.fallback()); } catch { inst = null; } // a deleted or locked profile: nothing is saved
    if (!inst) { item.cancel(); return; }
    inst.onDownload(item, wc, ses).catch(err => {
      process.stderr.write(`download failed: ${err && err.code || 'error'}\n`);
      try { item.cancel(); } catch {}
    });
  }));

  require('./downloads-ipc').register(ctx, of, isRisky);
}

// pass 4.5 (ARCHITECTURE.md 17.9): fn(profile, DownloadState) on every downloads:update, for takeover.js.
const updateHooks = new Set();
/** @returns {() => void} unsubscribe */
function onUpdate(fn) { updateHooks.add(fn); return () => updateHooks.delete(fn); }

module.exports = { of, create, running, onUpdate, register, cleanName, formatSize, isRisky, place, quarantine };

// `node downloads.js`: assert-based self-check of the pure parts in a temp dir (no Electron).
if (require.main === module) {
  const assert = require('node:assert'), os = require('node:os');
  assert.strictEqual(cleanName('report.pdf'), 'report.pdf');
  assert.strictEqual(cleanName('../../etc/passwd'), 'passwd');
  assert.strictEqual(cleanName('a\\b:c\u0007d.txt'), 'abcd.txt');
  assert.strictEqual(cleanName('...hidden'), 'hidden');
  assert.strictEqual(cleanName(' .bashrc'), 'bashrc');
  assert.strictEqual(cleanName(' .. '), 'download');
  assert.strictEqual(cleanName(' . '), 'download');
  assert.strictEqual(cleanName('*.bashrc', 'win32'), 'bashrc');
  assert.strictEqual(cleanName('.'), 'download');
  assert.strictEqual(cleanName(''), 'download');
  assert.strictEqual(cleanName('report|2026?.pdf', 'win32'), 'report2026.pdf');
  assert.strictEqual(cleanName('notes. ', 'win32'), 'notes');
  assert.strictEqual(cleanName('con.txt', 'win32'), '_con.txt');
  assert.strictEqual(cleanName('report|2026?.pdf', 'darwin'), 'report|2026?.pdf');
  assert.ok(isRisky('setup.ps1', 'win32') && !isRisky('setup.ps1', 'darwin') && isRisky('a.exe', 'darwin'));
  assert.strictEqual(cleanName('x'.repeat(300)).length, 200);
  assert.strictEqual(cleanName('invoice\u202efdp.terminal'), 'invoicefdp.terminal'); // no right-to-left override
  assert.strictEqual(cleanName('a\u200b\u2066b\ufeff.pdf'), 'ab.pdf');
  assert.strictEqual(formatSize(0), '');
  assert.strictEqual(formatSize(512), '512 B');
  assert.strictEqual(formatSize(2300000), '2.3 MB');
  assert.strictEqual(formatSize(45600), '46 KB');
  assert.strictEqual(formatSize(1.5e9), '1.5 GB');
  for (const n of ['x.dmg', 'Setup.PKG', 'run.command', 'a.webloc', 'tool', 'x.py', 'p.mobileconfig', 'a.shortcut', 'page.html', 'x.svg', 'y.xip']) assert.ok(isRisky(n), n);
  for (const n of ['photo.jpg', 'notes.pdf', 'a.tar.gz', 'song.mp3']) assert.ok(!isRisky(n), n);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-dl-'));
  try {
    const stage = path.join(dir, 'staging'), out = path.join(dir, 'out');
    fs.mkdirSync(stage); fs.mkdirSync(out);
    const part = n => { const p = path.join(stage, n + '.part'); fs.writeFileSync(p, 'data' + n); return p; };
    fs.writeFileSync(path.join(out, 'a.txt'), 'mine');
    assert.strictEqual(place(part(1), out, 'a.txt'), 'a (1).txt');
    assert.strictEqual(place(part(2), out, 'a.txt'), 'a (2).txt');
    assert.strictEqual(place(part(3), out, 'b'), 'b');
    assert.strictEqual(place(part(4), out, 'b'), 'b (1)');
    assert.strictEqual(fs.readFileSync(path.join(out, 'a.txt'), 'utf8'), 'mine'); // never overwritten
    assert.strictEqual(fs.readFileSync(path.join(out, 'a (2).txt'), 'utf8'), 'data2');
    assert.deepStrictEqual(fs.readdirSync(stage), []); // every .part moved out
    assert.ok(folderOk(out));
    assert.ok(!folderOk(path.join(dir, 'missing')) && !folderOk('relative/dir') && !folderOk(path.join(out, 'a.txt')));
    assert.throws(() => place(part(5), path.join(dir, 'missing'), 'c.txt'));
    if (process.platform === 'darwin') { // the quarantine flag is set and travels with the file
      const q = part(6); quarantine(q);
      const name = place(q, out, 'q.zip');
      assert.match(require('node:child_process').execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path.join(out, name)], { encoding: 'utf8' }), /^0083;[0-9a-f]+;Epoch;/);
      assert.throws(() => quarantine(path.join(dir, 'missing.part')));
    }
    // two profiles: each its own staging folder, list, prompt card and bar; a download in A never shows in B
    (async () => {
      const PA = { id: 'a', dir: path.join(dir, 'A') }, PB = { id: 'b', dir: path.join(dir, 'B') };
      fs.mkdirSync(PA.dir); fs.mkdirSync(PB.dir);
      fs.mkdirSync(path.join(PA.dir, 'downloads-staging')); fs.writeFileSync(path.join(PA.dir, 'downloads-staging', '9.part'), 'old');
      const sent = [], cards = [], hooked = [];
      require('./settings-store').of = () => ({ get: () => ({ dir: out }) });
      const ctxOf = P => ({ profile: P, userData: P.dir, app: { getPath: () => out }, send: (ch, d) => sent.push([P.id, ch, d.state]),
        prompt: async req => { cards.push([P.id, req.kind]); return 'save'; } });
      const A = create(ctxOf(PA)), B = create(ctxOf(PB));
      assert.deepStrictEqual(fs.readdirSync(path.join(PA.dir, 'downloads-staging')), [], 'leftovers from a crash are emptied');
      const off = onUpdate((P, d) => hooked.push([P.id, d.state]));
      const fakeItem = () => {
        const ev = {}; let savePath = null;
        return { setSavePath: p => { savePath = p; fs.writeFileSync(p, 'body'); }, pause() {}, resume() { setImmediate(() => ev.done.forEach(f => f({}, 'completed'))); },
          isPaused: () => false, getState: () => 'completed', getFilename: () => 'r.txt', getURL: () => 'https://files.test/r.txt',
          getTotalBytes: () => 4, getReceivedBytes: () => 4, cancel() {}, on() {},
          once: (n, f) => { (ev[n] ||= []).push(f); }, get savePath() { return savePath; } };
      };
      await A.onDownload(fakeItem(), null);
      await new Promise(r => setTimeout(r, 20));
      assert.deepStrictEqual(cards, [['a', 'download']], 'A\'s card in A\'s window');
      assert.ok(sent.every(s => s[0] === 'a') && sent.some(s => s[2] === 'completed'));
      assert.deepStrictEqual(hooked.at(-1), ['a', 'completed']);
      assert.strictEqual(A.list().length, 1); assert.strictEqual(B.list().length, 0, 'B never sees A\'s download');
      assert.strictEqual(B.done(A.list()[0].id), null, 'B cannot open or reveal it');
      assert.ok(A.done(A.list()[0].id).file.startsWith(out), 'saved to the shared folder');
      { // a page that downloads in a loop: ten cards, one line for the rest, and room again once they are answered
        const PC = { id: 'c', dir: path.join(dir, 'C') }, answers = []; let stopped = 0; fs.mkdirSync(PC.dir);
        const C = create({ ...ctxOf(PC), prompt: () => new Promise(r => answers.push(r)) }), page = { isDestroyed: () => false, getURL: () => 'https://files.test/', session: null };
        const many = Array.from({ length: 30 }, () => C.onDownload({ ...fakeItem(), cancel: () => { stopped++; } }, page));
        for (let i = 0; i < 50 && stopped < 20; i++) await new Promise(r => setTimeout(r, 2));
        assert.equal(answers.length, 10); assert.equal(stopped, 20); assert.deepStrictEqual(C.list().map(d => d.error), ['Blocked · too many downloads at once']);
        for (const answer of answers) answer('cancel');
        await Promise.all(many); C.onDownload(fakeItem(), page); await new Promise(r => setTimeout(r, 10)); assert.equal(answers.length, 11);
      }
      { // §457: "Edit image…" leaves no finished download behind, only an image that could not open does
        const PD = { id: 'd', dir: path.join(dir, 'D') }, page = { isDestroyed: () => false, getURL: () => 'https://files.test/', session: null }, opened = []; fs.mkdirSync(PD.dir);
        const W = { profile: PD, win: { isDestroyed: () => false }, tabs: { list: () => ({ tabs: [{ id: 1 }] }), wcOf: () => page } }, art = require('./art'), open = art.openEditor;
        const D = create({ ...ctxOf(PD), windows: () => [W], send() {}, prompt: async req => req.choices.find(c => c.id === 'edit').id }), image = () => ({ ...fakeItem(), getMimeType: () => 'image/png' });
        const saved = () => JSON.parse(fs.readFileSync(path.join(PD.dir, 'downloads.json'), 'utf8')).items.length;
        try {
          art.openEditor = (_W, bytes) => opened.push(String(bytes)); await D.onDownload(image(), page); await new Promise(r => setTimeout(r, 20));
          assert.deepStrictEqual([opened, D.list(), saved()], [['body'], [], 0]);
          art.openEditor = () => { throw Error(); }; await D.onDownload(image(), page); await new Promise(r => setTimeout(r, 20));
          assert.deepStrictEqual([D.list().map(d => d.error), saved()], [['Image could not open'], 1]);
          assert.deepStrictEqual(fs.readdirSync(path.join(PD.dir, 'downloads-staging')), []);
        } finally { art.openEditor = open; }
      }
      const safety = require('./safe-browsing'), originalCheck = safety.check;
      try {
        let duringCheck;
        const quick = fakeItem();
        quick.once = (name, fn) => { if (name === 'done') duringCheck = fn; };
        quick.resume = () => assert.fail('a completed file must not be resumed');
        safety.check = async () => { await new Promise(r => setImmediate(r)); duringCheck({}, 'completed'); return null; };
        await A.onDownload(quick, null);
        assert.equal(A.list()[0].state, 'completed', 'done during the safety lookup is retained');
        assert.ok(A.done(A.list()[0].id), 'the completed file leaves staging');
        safety.check = async () => { await new Promise(r => setImmediate(r)); duringCheck({}, 'completed'); return { list: 'Fixture' }; };
        await A.onDownload(quick, null);
        assert.equal(A.list()[0].state, 'interrupted', 'an already completed dangerous file is still blocked');
        assert.ok(!fs.existsSync(quick.savePath), 'the dangerous staged file is removed');
      } finally { safety.check = originalCheck; }
      off();
      console.log('downloads self-check ok');
    })().catch(e => { console.error(e); process.exit(1); }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
