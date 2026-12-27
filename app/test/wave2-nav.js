// Plain Node: temp profile stores, production rules, isolated input collector and navigation controller with fake views.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const rules = require('../pages/link-rules'), settings = require('../settings-store'), archives = require('../archived-tabs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-wave2-'));
const P = { id: 'default', dir: path.join(tmp, 'A') }, B = { id: 'bbbbbbbb', dir: path.join(tmp, 'B'), locked: true };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  try {
    fs.mkdirSync(P.dir); fs.mkdirSync(B.dir);
    for (const value of ['https://example.com', 'a.test/path', '*.test', 'a..test', '-a.test', 'a-.test', 'a.test:80', 'a@b.test', 'a b.test', 'a'.repeat(64) + '.test', '%65xample.com', '127.0.0.1', '[::1]', '', 42]) assert.equal(rules.domain(value), null, String(value));
    assert.equal(rules.domain('BÜCHER.Example.'), 'xn--bcher-kva.example');
    for (const u of ['file:///tmp/a', 'javascript:1', 'https://user:password@a.test', 'http://a.test/\n', null, 'https://a.test/' + 'a'.repeat(rules.MAX_URL)]) assert.equal(rules.webUrl(u), null);
    assert.ok(rules.webUrl('https://login.test/?state=' + 'a'.repeat(9000)), 'a long sign-in link opens');
    const list = rules.rules([{ domain: 'example.com', space: 'work' }, { domain: 'news.example.com', profile: B.id, target: 'peek' }]);
    assert.equal(rules.match('https://a.news.example.com/path', list), list[0]);
    for (const host of ['notexample.com', 'example.com.attacker.test']) assert.equal(rules.match('https://' + host, list), null);
    assert.equal(rules.match('https://news.example.com/', [...list].reverse()).target, 'peek');
    for (const input of [[{}], [{ domain: 'x.test' }], [{ domain: 'x.test', target: 'other' }], [{ domain: 'x.test', space: '../escape' }], [{ domain: 'x.test', profile: '../../a' }], Array(101).fill(list[0])]) assert.equal(rules.rules(input), null);
    const S = settings.create({ profile: P, userData: P.dir });
    assert.deepEqual(S.get('navigation'), { archiveHours: 0, swipe: true });
    assert.ok(S.set('links', { rules: list }).ok);
    for (const hours of [0, 12, 24, 168]) assert.ok(S.set('navigation', { archiveHours: hours, swipe: false }).ok);
    for (const hours of [-1, 1, 12.5, '12']) assert.equal(S.set('navigation', { archiveHours: hours }).ok, false);
    assert.equal(S.set('navigation.swipe', 'yes').ok, false);
    const R = settings.create({ profile: P, userData: P.dir }); assert.deepEqual(R.get('links').rules, list); R.dispose();
    const T = settings.create({ profile: B, userData: B.dir }); assert.deepEqual(T.get('links').rules, []); T.dispose();
    const A = archives.create({ profile: P, userData: P.dir });
    const entry = A.add({ title: 'Coastal weather', url: 'https://coast.test/weather', space: 'work' }, 100);
    assert.ok(entry); assert.equal(fs.statSync(path.join(P.dir, 'archived-tabs.json')).mode & 0o777, 0o600);
    assert.equal(A.search('COASTAL weather')[0].id, entry.id);
    assert.deepEqual(archives.create({ profile: P, userData: P.dir }).search('coast'), [entry]);
    assert.equal(A.add({ title: 'No', url: 'file:///secret', space: 'work' }), null);
    let reopened;
    assert.equal(A.reopen({ spaces: { has: s => s === 'work' }, create: t => { reopened = t; return 42; } }, entry.id), 42);
    assert.deepEqual(reopened, { url: entry.url, space: 'work' }); assert.equal(A.has(entry.id), false);
    const many = archives.create({ profile: P });
    for (let i = 0; i < 510; i++) many.add({ title: 'Tab ' + i, url: 'https://coast.test/' + i, space: 'home' }, i);
    assert.equal(many.search('', 500).length, 500); assert.equal(many.search('', 500).at(-1).title, 'Tab 10');
    const L = { id: 'long', dir: path.join(tmp, 'long') }, long = archives.create({ profile: L, userData: L.dir }); fs.mkdirSync(L.dir); // §457: long addresses never make a file the next start refuses
    for (let i = 0; i < 90; i++) assert.ok(long.add({ title: 'Long ' + i, url: 'https://coast.test/' + i + '?' + 'a'.repeat(31000), space: 'home' }, i));
    const read = archives.create({ profile: L, userData: L.dir }).search('', 500); assert.ok(read.length >= 50); assert.equal(read[0].title, 'Long 89'); assert.deepEqual(read, long.search('', 500));
    const I = archives.create({ profile: { incognito: true }, userData: path.join(tmp, 'private') });
    assert.equal(I.add({ title: 'Private', url: 'https://private.test', space: 'home' }), null); assert.deepEqual(I.search(), []); assert.ok(!fs.existsSync(path.join(tmp, 'private')));
    const idle = { id: 1, url: 'https://idle.test', lastUsedAt: 100 };
    assert.ok(archives.eligible(idle, 12, 43200100)); assert.equal(archives.eligible(idle, 0, 1e12), false);
    assert.equal(archives.eligible(idle, 12, 43200099), false); assert.equal(archives.eligible(idle, 12, 1e12, new Set([1])), false);
    for (const key of ['visible', 'pinned', 'audible', 'split', 'panel', 'internal', 'isHome', 'mediaPlaying', 'pip', 'loading', 'gated', 'ownerTyping', 'temporary', 'tour']) assert.equal(archives.eligible({ ...idle, [key]: true }, 12, 1e12), false, key);
    // Real session metadata retains inactivity across a quit, with no new fields in the agent's TabState.
    const session = require('../session');
    session.saveAll(P.dir, { current: 'home', spaces: { home: { tabs: [{ id: 1, url: 'https://idle.test/', lastUsedAt: 100 }], activeId: 1 } } }, ['home']);
    assert.equal(session.loadAll(P.dir, ['home']).spaces.home.find(t => t.url === 'https://idle.test/').lastUsedAt, 100);

    const tabStore = settings.of(P); tabStore.set('navigation', { archiveHours: 12, swipe: true });
    const dormant = [{ ...idle, title: 'Idle coast', space: 'work' }, { ...idle, id: 2, pinned: true, title: 'Pin', space: 'work' }];
    const am = { profile: P, resourceTabs: () => dormant, spaceOf: () => 'work', wcOf: () => null,
      listAll: () => ({ spaces: { work: { tabs: dormant } } }), close: id => { const at = dormant.findIndex(t => t.id === id); if (at < 0) return false; dormant.splice(at, 1); return true; } };
    assert.equal(archives.tick(am, 43200100, new Set([1])), 0);
    const archiveFile = path.join(P.dir,'archived-tabs.json'), disk = require('../store');
    const beforeArchive = archives.of(P).search('');
    disk.leaveAlone(archiveFile);
    assert.equal(archives.tick(am,43200100),0,'never close a tab without committing its archive');
    assert.equal(dormant.length,2);
    assert.deepEqual(archives.of(P).search(''),beforeArchive);
    disk.readJson(archiveFile,2*1024*1024);
    assert.equal(archives.tick(am, 43200100), 1); assert.equal(dormant[0].id, 2);
    const saved = archives.of(P).search('idle coast')[0]; assert.ok(saved);
    assert.equal(require('../nav-extras').of(P).closed.at(-1).batch[0].archivedId, saved.id);
    archives.of(P).remove(saved.id);

    let next = 1, captured = 0, allowed = true, unlock = false, opened = [], created = [];
    class WC extends EventEmitter {
      constructor() { super(); this.id = next++; this.url = ''; this.session = {}; this.sent = []; this.dead = false; }
      isDestroyed() { return this.dead; } getURL() { return this.url; } setWindowOpenHandler(fn) { this.popup = fn; }
      loadFile() { return Promise.resolve(); } loadURL(u) { this.url = u; return Promise.resolve(); }
      send(ch, data) { this.sent.push([ch, data]); } close() { this.dead = true; this.emit('destroyed'); } focus() {} getZoomFactor() { return 1; }
      executeJavaScriptInIsolatedWorld() { return Promise.resolve(allowed); }
      capturePage() { captured++; return Promise.resolve({ isEmpty: () => false, resize: opts => { assert.equal(opts.width, 256); return { toJPEG: () => Buffer.from('fixture') }; } }); }
    }
    class View {
      constructor(opts) { this.webContents = new WC(); this.options = opts; }
      setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setVisible(v) { this.visible = v; } setBackgroundColor() {} setBorderRadius(n) { this.radius = n; }
    }
    const sourceWC = new WC(); sourceWC.url = 'https://page.test/';
    const rows = [{ id: 1, title: 'Page', url: sourceWC.url, space: 'home', wc: sourceWC, visible: true }];
    const m = { profile: P, activeId: () => 1, currentSpace: () => 'home', spaces: { has: s => ['home', 'work'].includes(s), defaultId: () => 'home', sessionFor: s => ({ s }) },
      frame: () => ({ x: 0, y: 93, width: 1280, height: 727 }), fullscreenId: () => null, has: id => rows.some(t => t.id === id), wcOf: id => rows.find(t => t.id === id)?.wc,
      spaceOf: () => 'home', resourceTabs: () => rows, list: () => ({ tabs: [{ ...rows[0], canGoBack: true, canGoForward: true }] }),
      create: t => { created.push(t); return 50; }, back: () => opened.push('back'), forward: () => opened.push('forward') };
    const target = { ...m, profile: B }, children = [], lookTargets = [];
    const W = { profile: P, tabs: m, shellView: new View(), win: { getContentSize: () => [1280, 820], isDestroyed: () => false, isFocused: () => false,
      contentView: { addChildView: v => { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); children.push(v); }, removeChildView: v => { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); } } } };
    W.shellView.setBounds({ x: 0, y: 0, width: 1280, height: 93 });
    const handlers = {}, app = new EventEmitter(), fakeProfiles = { tag() {}, get: id => id === B.id ? B : null,
      open: async id => { opened.push(id); return unlock ? { ok: true } : { ok: false, error: 'locked' }; } };
    const realRequire = name => require(path.resolve(__dirname, '..', name));
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../navigation.js'), 'utf8'), { module, exports: module.exports, __dirname: path.resolve(__dirname, '..'), Buffer, URL, process,
      setTimeout, clearTimeout, setInterval, clearInterval, require: name => {
        if (name.startsWith('node:')) return require(name);
        if (name === 'electron') return { WebContentsView: View };
        if (name === './looks') return { attach: (wc, p, surface) => lookTargets.push({ wc, p, surface }) };
        if (name === './profiles') return fakeProfiles;
        if (name === './tabs') return { of: () => target, allManagers: () => [], tabPrefs: () => ({ nodeIntegrationInSubFrames: true }) };
        if (name === './settings-store') return { of: () => S };
        if (name === './blocker') return { watch: () => () => {} };
        if (name === './safe-browsing') return { watch() {} };
        return realRequire(name);
      } });
    const nav = module.exports;
    for (const value of ['', undefined, '1', true, 'YES']) assert.equal(nav.swipeDefault(value), true);
    for (const value of ['0', 0, false, 'NO', 'false']) assert.equal(nav.swipeDefault(value), false);
    nav.register({ isTest: true, app, windowsOf: () => [W], handle: (ch, fn, from = 'shell') => { assert.equal(from, 'shell'); handlers[ch] = fn; } });
    S.set('links', { rules: [{ domain: 'route.test', profile: B.id, space: 'work', target: 'tab' }] });
    assert.equal((await nav.openLink(m, 'https://a.route.test/x')).error, 'locked'); assert.equal(created.length, 0);
    unlock = true; assert.ok((await nav.openLink(m, 'https://route.test/x')).ok); assert.equal(created.at(-1).space, 'work');
    assert.equal((await nav.openLink(m, 'https://user:password@route.test')).ok, false);
    S.set('links', { rules: [{ domain: 'gone.test', profile: 'zzzz9999', space: 'nope', target: 'tab' }, { domain: 'route.test', profile: B.id, space: 'work', target: 'tab' }] });
    assert.ok((await nav.openLink(m, 'https://gone.test/x')).ok, 'a deleted profile/space never drops the link'); assert.equal(created.at(-1).space, 'home');
    S.set('links', { rules: [{ domain: 'route.test', profile: B.id, space: 'work', target: 'tab' }] });
    const before = created.length; assert.equal(nav.popup(W, 1, 'https://route.test/oauth', 'new-window'), false, 'scripted pop-ups keep their opener'); assert.equal(created.length, before);
    assert.equal(JSON.stringify(nav.externalUrls(['--url=https://route.test', 'https://route.test', 'file:///secret'])), '["https://route.test"]');
    { // §185: macOS lists a default browser only when it opens both web links and web pages
      const mac = require('../package.json').build.mac, types = mac.extendInfo.CFBundleDocumentTypes.flatMap(t => t.LSItemContentTypes);
      assert.ok(require('../package.json').build.protocols[0].schemes.join() === 'http,https' && types.includes('public.html') && types.includes('public.xhtml'), 'Epoch can be chosen as the default browser');
      assert.ok(require('node:fs').readFileSync(require('node:path').join(__dirname, '../main.js'), 'utf8').includes("app.on('open-file'"), 'a web page from Finder opens in a tab');
    }
    S.set('links', { rules: [] });
    assert.ok(nav.peekLink(m, 'https://page.test/preview').ok);
    const preview = nav.state(W).peek.view;
    assert.equal(lookTargets.length, 1);
    assert.equal(lookTargets[0].wc, W.navigationView.webContents);
    assert.equal(lookTargets[0].p, P); assert.equal(lookTargets[0].surface, 'shell');
    assert.ok(!lookTargets.some(t => t.wc === preview.webContents), 'page pixels never receive a shell look');
    assert.equal(preview.options.webPreferences.session, sourceWC.session); assert.equal(preview.options.webPreferences.nodeIntegration, false);
    assert.equal(preview.radius, 14); assert.equal(rows.length, 1);
    const madeBefore = created.length; preview.webContents.popup({ url: 'https://spam.test/' }); assert.equal(created.length, madeBefore, 'Peek popups require a native gesture');
    assert.equal(nav.promote(W).id, 50); assert.equal(created.at(-1).view, preview); assert.equal(preview.radius, 0); assert.equal(nav.state(W).peek, null);
    assert.equal(preview.webContents.listenerCount('before-input-event'), 0, 'promoted previews lose their close shortcut');
    await nav.capture(W, 1); assert.equal(captured, 1); assert.ok(nav.state(W).cache.get(1).startsWith('data:image/jpeg;'));
    const watch = nav.watch(W, 1, sourceWC), oldCapture = sourceWC.capturePage.bind(sourceWC); let resolveCapture;
    sourceWC.capturePage = () => new Promise(r => { resolveCapture = r; });
    const late = nav.capture(W, 1); sourceWC.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    resolveCapture(await oldCapture()); await late; assert.equal(nav.state(W).cache.has(1), false, 'late captures cannot repopulate a navigated tab');
    sourceWC.capturePage = oldCapture; watch.dispose(); await nav.capture(W, 1);
    const beforePrivate = captured;
    W.profile = { ...P, incognito: true }; await nav.capture(W, 1); assert.equal(captured, beforePrivate); assert.equal(nav.hover(W, 1, {}, W.shellView.webContents).ok, false); W.profile = P;
    assert.equal(nav.hover(W, 1, { x: Infinity }, W.shellView.webContents).ok, false);
    nav.hover(W, 1, { x: 90, y: 4, width: 120, height: 32 }, W.shellView.webContents); await wait(250); assert.equal(nav.state(W).mode, null);
    nav.hideHover(W); await wait(280); assert.equal(nav.state(W).mode, null, 'leaving cancels delayed hover');
    nav.hover(W, 1, { x: 90, y: 4, width: 120, height: 32 }, W.shellView.webContents); await wait(520); assert.equal(nav.state(W).mode, 'hover'); nav.hideHover(W);
    S.set('navigation', { archiveHours: 12, swipe: true });
    nav.wheel(W, 1, { deltaX: 200, deltaY: 0, allowed: false }); nav.finishSwipe(W, nav.state(W).swipe); assert.ok(!opened.includes('back'));
    nav.wheel(W, 1, { deltaX: 80, deltaY: 0, allowed: true }); assert.equal(nav.state(W).info.progress, 0.5);
    nav.wheel(W, 1, { deltaX: 80, deltaY: 0, allowed: true }); nav.finishSwipe(W, nav.state(W).swipe); assert.equal(opened.at(-1), 'back');
    const count = opened.length; S.set('navigation.swipe', false); nav.wheel(W, 1, { deltaX: -200, allowed: true }); assert.equal(opened.length, count); assert.equal(nav.state(W).swipe, null);
    nav.peekLink(m, 'https://page.test'); assert.ok(handlers['navigation:close']({}, { W }).ok); assert.equal(nav.state(W).peek, null);
    assert.equal(handlers['archived:reopen']({ id: '../../escape' }, { W, profile: P }).ok, false);
    nav.peekLink(m, 'https://page.test/closing');
    W.win.isDestroyed = () => true;
    Object.defineProperty(W.win, 'contentView', { get() { throw Error('closed window'); } });
    nav.dispose(W); app.emit('will-quit'); S.dispose();

    // Settings renders the normalized space model (ids differ from labels), and never parses page text as markup.
    class Node {
      constructor(tag) { this.tag = tag; this.children = []; this.value = ''; this.attributes = {}; }
      append(...nodes) { this.children.push(...nodes); } replaceChildren(...nodes) { this.children = nodes; }
      get firstChild() { return this.children[0]; } setAttribute(k, v) { this.attributes[k] = v; } addEventListener() {}
    }
    const dom = Object.fromEntries(['linkProfile', 'linkSpaces', 'linkRules'].map(id => [id, new Node('div')]));
    const ui = { S: { me: { id: P.id, name: 'Main' }, profiles: [{ id: P.id, name: 'Main' }], spaces: [{ id: 'work', label: 'Work' }], settings: { links: { rules: [{ domain: 'coast.test', space: 'work', target: 'tab' }] } } },
      $: id => dom[id], el: (tag, cls, text, ...children) => { const n = new Node(tag); n.textContent = text; n.append(...children); return n; }, button: () => new Node('button') };
    const settingsJS = fs.readFileSync(path.join(__dirname, '../pages/settings.js'), 'utf8');
    vm.createContext(ui); vm.runInContext(settingsJS.slice(settingsJS.indexOf('function routeLabel'), settingsJS.indexOf('function wireLinks')), ui);
    vm.runInContext('renderLinks()', ui); assert.equal(dom.linkSpaces.firstChild.value, 'work');
    assert.equal(vm.runInContext("routeLabel(S.settings.links.rules[0])", ui), 'Main · Work · Tab');

    // Execute the isolated collector itself: synthetic clicks/wheels never gain navigation authority.
    const listeners = {}, collector = { document: { addEventListener: (n, fn) => { listeners[n] = fn; }, documentElement: { scrollWidth: 1000 } }, innerWidth: 1000,
      Element: class {}, getComputedStyle: e => ({ overflowX: e.overflowX || 'visible' }) };
    vm.createContext(collector); vm.runInContext('(' + require('../navigation-page').install.toString() + ')()', collector);
    const link = new collector.Element(); link.matches = () => true; link.href = 'https://peek.test/'; let prevented = 0;
    const click = { isTrusted: false, shiftKey: true, button: 0, composedPath: () => [link], preventDefault: () => prevented++, stopImmediatePropagation() {} };
    listeners.click(click); assert.equal(collector.__epochNavigation.take().length, 0);
    listeners.click({ ...click, isTrusted: true }); assert.equal(collector.__epochNavigation.take()[0].url, link.href); assert.equal(prevented, 1);
    const scroller = new collector.Element(); Object.assign(scroller, { scrollWidth: 900, clientWidth: 300, overflowX: 'auto' });
    listeners.wheel({ isTrusted: true, deltaX: 80, deltaY: 0, deltaMode: 0, composedPath: () => [scroller] });
    assert.equal(collector.__epochNavigation.take()[0].allowed, false);
    listeners.wheel({ isTrusted: true, deltaX: -10, deltaY: 0, deltaMode: 1, composedPath: () => [] });
    assert.equal(collector.__epochNavigation.take()[0].deltaX, 160);
    listeners.wheel({ isTrusted: false, deltaX: 200, deltaY: 0, composedPath: () => [] }); assert.equal(collector.__epochNavigation.take().length, 0);
    console.log('wave 2 self-check ok · routing, locks, archive isolation/bounds, session activity, Peek promotion, hover cancellation and trusted gestures');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
