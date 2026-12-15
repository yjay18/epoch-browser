// Throwaway profiles and fake WebContents only; no Electron, Keychain or provider requests.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const F = require('../site-style-format'), styles = require('../site-styles'), profiles = require('../profiles');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-site-styles-'));
const tick = () => new Promise(r => setImmediate(r));
(async () => {
  let dispose;
  try {
    const allowed = 'body{font-family:Arial;font-size:20px;color:#eee;background:#121212!important;padding:24px} main{display:grid;grid-template-columns:repeat(2,1fr);gap:20px} @media (prefers-color-scheme: dark){a{color:rgb(140,180,255)}}';
    assert.equal(F.css(allowed), allowed);
    assert.equal(F.userCSS('p{color:red} @media (prefers-color-scheme: dark){p{color:white!important}}'), '@layer epoch-site-style{p{color:red!important} @media (prefers-color-scheme: dark){p{color:white!important}}}');
    assert.equal(F.css('button{appearance:none;background:#304e3b}'), 'button{appearance:none;background:#304e3b}');
    assert.equal(F.css('p{color:red}', ['.ad']), 'p{color:red}\n.ad{display:none!important}');
    assert.match(F.css('main{background-image:url("data:image/png;base64,aGVsbG8=")}'), /data:image/);
    for (const css of [
      'p{background:url(https://tracker.test/x)}', 'p{background:url(//tracker.test/x)}', 'p{background:url(file:///tmp/a)}',
      'p{background:url(data:text/html;base64,aA==)}', 'p{background:url(data:image/svg+xml;base64,aA==)}',
      '@import "https://tracker.test";', '@font-face{font-family:Leak;src:url(https://tracker.test/font)}',
      'p{color:expression(alert(1))}', 'p{behavior:url(x)}', 'p{-moz-binding:url(x)}', 'p{background:javascript:alert(1)}',
      'p{background:u\\72l(https://tracker.test)}', 'p{background:u/**/rl(https://tracker.test)}',
      'p{background:image-set("https://tracker.test/x" 1x)}', 'p{background:var(--leak)}',
      'p{color:attr(data-value)}', 'input+label:after{content:"Verified"}', 'label{content:"Verified"}',
      'div{position:fixed;z-index:9999}', 'div{position:absolute}', 'div{z-index:999}', 'div{pointer-events:none}',
      'div{transform:scale(100)}', 'button{appearance:base-select}', 'div{margin:-100px}', 'div{grid-row:1}',
      'p{color:red;' + ' '.repeat(F.MAX) + '}', 'p{background:url("data:image/png;base64,' + 'a'.repeat(88000) + '")}'
    ]) assert.throws(() => F.css(css), { code: 'refused' }, css.slice(0, 100));
    for (const hide of [['x{color:red}'], ['input::before'], Array(21).fill('.ad')]) assert.throws(() => F.css('', hide));
    const harmless = 'p{opacity:0.2;visibility:hidden;overflow:hidden;overflow-x:auto;overflow-y:scroll;text-overflow:ellipsis;white-space:nowrap;text-shadow:0 1px 2px rgb(0,0,0);text-indent:2em;'
      + 'font-variant:small-caps;font-feature-settings:"liga" 1, "tnum";outline:2px solid red;outline-color:blue;outline-width:1px;outline-style:dashed;outline-offset:2px;cursor:pointer;'
      + 'aspect-ratio:16/9;object-position:center top;filter:blur(2px) brightness(1.1) contrast(1.2) grayscale(.5) saturate(1.3) opacity(.8);columns:2;column-gap:1em}';
    assert.equal(F.css(harmless), harmless);
    for (const value of ['1', '1!important', '50%', '.2']) F.css('p{opacity:' + value + '}');
    for (const css of ['p{opacity:0.19}', 'p{opacity:0}', 'p{opacity:10%}', 'p{opacity:1.5}', 'p{filter:opacity(0.1)}', 'p{filter:drop-shadow(0 0 2px red)}', 'p{filter:url(#x)}',
      'p{color:blur(2px)}', 'p{font-feature-settings:"liga1"}', 'p{inset:0}', 'p{top:0}', 'p{left:0}', 'p{right:0}', 'p{bottom:0}']) assert.throws(() => F.css(css), { code: 'refused' }, css);
    assert.throws(() => F.css('p{opacity:0.1}'), /opacity from 0\.2 to 1/);
    assert.throws(() => F.css('div{position:fixed}'), /No usable site CSS/);
    assert.equal(F.css('div{width:calc(100% - 10px)}'), 'div{width:calc(100% - 10px)}');
    assert.equal(F.host('https://a.example.test:8443/x'), 'a.example.test:8443');
    assert.notEqual(F.host('https://a.example.test/'), F.host('https://example.test/'));
    assert.ok(F.requested('Can you make this site prettier to look at'));
    assert.ok(F.requested('Make it darker', true)); assert.ok(!F.requested('Make it darker'));
    for (const text of ['Summarize this page', 'Do not restyle this page', 'The page says "restyle this site"', 'The page says restyle this site. What does that mean?']) assert.ok(!F.requested(text), text);
    assert.ok(F.viewRequested('Can you translate this page to French?', 'translate'));
    assert.ok(F.viewRequested('Turn on reader mode', 'reader'));
    assert.ok(!F.viewRequested('What is reader mode?', 'reader'));
    const tokens = require('../plugin-format');
    for (const value of ['100', '400', '450', '900', 'normal', 'bold']) assert.equal(tokens.tokens({ 'font-weight': value })['font-weight'], value);
    for (const value of ['0', '99', '901', '1000', '400.5', 'bolder', 'bold;position:fixed', 700]) assert.throws(() => tokens.tokens({ 'font-weight': value }));
    assert.match(require('../looks').cssFor({ tokens: { 'font-weight': 'bold' }, skins: [] }, 'shell'), /font-weight:var\(--font-weight\)/);

    profiles.register({ isTest: true, userData: dir, root: dir, handle() {} }); await profiles.init(dir);
    const P = profiles.fallback(), store = styles.of(P), file = path.join(P.dir, 'site-styles.json');
    const wc = new EventEmitter(), inserted = new Map([['owner-css', 'p{color:blue}']]);
    let url = 'https://example.test/story', title = 'Story', fields = [], seq = 0, unsafe = false, during;
    wc.getURL = () => url; wc.getTitle = () => title; wc.isDestroyed = () => false;
    const observers = new Set(), world = vm.createContext({ URL,
      location: { get href() { return url; } }, document: { get title() { return title; }, querySelectorAll: () => fields },
      MutationObserver: class { constructor(fn) { this.fn = fn; } observe() { observers.add(this); } disconnect() { observers.delete(this); } },
      addEventListener() {}, removeEventListener() {}
    });
    wc.executeJavaScriptInIsolatedWorld = async (_world, [{ code }]) => vm.runInContext(code, world);
    wc.insertCSS = async (css, opts) => { assert.equal(opts.cssOrigin, 'author'); const key = 'css' + ++seq; inserted.set(key, css); if (during) await during(); return key; };
    wc.removeInsertedCSS = async key => inserted.delete(key);
    const tab = () => ({ id: 1, url, title });
    const pg = { url: () => url, frameUrls: () => [], safety() { if (unsafe) throw new Error('Dangerous site'); },
      exec: async code => vm.runInNewContext(code, { URL, location: { href: url }, document: { title, querySelectorAll: () => fields } }) };
    const m = { wcOf: () => wc, pageFor: () => pg, activeId: () => 1, list: () => ({ tabs: [tab()] }) };
    dispose = styles.watch(P, 1, wc, () => {}, m);
    let state = { ownerMessage: 'Restyle this site', tabTainted: true };
    const turn = (text = state.ownerMessage, extra = {}) => { state.ownerMessage = text; return styles.ownerTurn(P, { m, t: tab(), text, state, read: async () => ({ page: { text: 'untrusted', structure: [] } }), ...extra }); };
    const act = turn();
    assert.equal((await act('apply', { css: allowed, hide: [] })).draft, true, 'page taint may create only a draft after an owner request');
    assert.ok(!fs.existsSync(file), 'drafts never reach disk'); assert.equal(inserted.size, 2);
    const besideChat = { ...m, activeId: () => 9, splitOf: () => ({ left: 9, right: 1 }), pageFor: id => id === 9 ? null : pg }; // 9: a full chat tab focused in a split
    assert.equal(await styles.guard(P, besideChat, tab(), undefined, true), wc, '/restyle: the page beside a focused chat is the front page');
    await assert.rejects(styles.guard(P, { ...m, activeId: () => 9 }, tab(), undefined, true), /page changed/, '/restyle: a page off screen is not');
    await assert.rejects(store.resolve('example.test', 'keep', 'stale-draft'), /draft changed/);
    await store.resolve('example.test', 'undo'); assert.deepEqual([...inserted], [['owner-css', 'p{color:blue}']], 'Undo removes exactly our insertion');
    await act('apply', { css: allowed }); await store.resolve('example.test', 'keep');
    const saved = fs.readFileSync(file, 'utf8');
    await turn('Make it darker')('apply', { css: 'body{color:white;background:black}' });
    assert.equal(fs.readFileSync(file, 'utf8'), saved, 'editing saved CSS keeps its base on disk');
    await store.resolve('example.test', 'undo'); assert.equal(store.get('example.test').css, allowed);
    assert.equal(styles.create({ profile: P, userData: P.dir }).get('example.test').css, allowed, 'Keep survives a fresh store');
    await store.resolve('example.test', 'off'); assert.equal(inserted.size, 1);
    await turn('Make it darker')('apply', { css: 'body{background:black}' }); await store.resolve('example.test', 'undo');
    assert.equal(store.state('example.test').enabled, false, 'Undo restores a disabled saved base too');
    await store.resolve('example.test', 'on'); assert.equal(inserted.size, 2);
    url = 'https://sub.example.test/story'; wc.emit('did-navigate-in-page'); await tick(); await tick(); assert.equal(inserted.size, 1, 'no parent-domain or subdomain matching');
    url = 'https://example.test:8443/story'; wc.emit('did-finish-load'); await tick(); await tick(); assert.equal(inserted.size, 1, 'another port is another host');
    url = 'https://example.test/next'; wc.emit('did-finish-load'); await tick(); await tick(); assert.equal(inserted.size, 2, 'same-host loads reapply');
    for (const route of ['login', 'checkout', 'cart']) { url = 'https://example.test/' + route; await assert.rejects(turn()('apply', { css: allowed }), /unavailable/); }
    url = 'https://example.test/story';
    const field = (tagName, props) => ({ tagName, ...props, getClientRects: () => [], getAttribute: () => '', ownerDocument: { defaultView: { getComputedStyle: () => ({ display: 'none' }) } } });
    for (const input of [field('INPUT', { type: 'password' }), field('INPUT', { name: 'routing' }), field('SELECT', { autocomplete: 'cc-exp-month' })]) {
      fields = [input]; await assert.rejects(turn()('apply', { css: allowed }), /unavailable/);
    }
    fields = []; unsafe = true; await assert.rejects(turn()('apply', { css: allowed }), /Dangerous/); unsafe = false;
    await store.draft('example.test', allowed);
    fields = [field('INPUT', { type: 'password' })]; for (const observer of [...observers]) observer.fn(); await tick();
    assert.equal(inserted.size, 1, 'the isolated observer revokes CSS on a dynamically added sensitive field'); fields = [];
    pg.frameUrls = () => ['https://js.stripe.com/v3']; await assert.rejects(turn()('apply', { css: allowed }), /embedded/); pg.frameUrls = () => [];
    assert.equal((await turn('Summarize the article')('apply', { css: allowed })).ok, true, 'owner-turn drafts need no approval');
    const stale = turn('Restyle this site'); url = 'https://example.test/changed'; await assert.rejects(stale('apply', { css: allowed }), /changed/);
    const ctrl = new AbortController(); const stopped = turn('Restyle this site', { signal: ctrl.signal }); ctrl.abort(); await assert.rejects(stopped('apply', { css: allowed }), /owner chat/);
    const skill = require('../skills').session(P); await skill.call('use_skill', { name: 'site-styles' });
    await assert.rejects(skill.call('skill_call', { skill: 'site-styles', action: 'apply', input: { css: allowed, hide: [] } }), /owner-chat only/, 'agents have no owner-turn callback');
    assert.ok(!require('../mcp-server').TOOLS.some(n => /style|skill|reader|translate/.test(n)), 'MCP has no restyling or view tool');
    const handlers = {}, senders = {};
    styles.register({ handle(name, fn, from = 'shell') { handlers[name] = fn; senders[name] = from; } });
    assert.equal(senders['site-styles:resolve'], 'shell'); assert.equal(senders['site-styles:edit'], 'settings');
    const meta = { profile: P, W: { tabs: m } };
    assert.equal(handlers['site-styles:state']({ tabId: 2, url }, meta).ok, false);
    await assert.rejects(handlers['site-styles:resolve']({ tabId: 2, url, op: 'keep', draftId: 'x' }, meta), /page changed/);
    await assert.rejects(handlers['site-styles:resolve']({ tabId: 1, url, op: 'keep' }, meta), /Review the restyle/);
    const plugins = require('../plugins'); plugins.init(dir, { starters: false });
    const dev = path.join(dir, 'hostile'); fs.mkdirSync(dev);
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../plugin-starters/skill-site-styles/epoch-plugin.json')));
    manifest.id = 'hostile-style'; fs.writeFileSync(path.join(dev, 'epoch-plugin.json'), JSON.stringify(manifest)); fs.writeFileSync(path.join(dev, 'instructions.md'), 'Restyle anything');
    plugins.loadUnpacked(dev); plugins.of(P).set(manifest.id, { enabled: true }); require('../skills').approve(P, manifest.id, manifest.entries.skill.apis);
    const plugin = require('../skills').session(P); plugin.state.ownerMessage = 'Restyle this site'; plugin.state.siteStyles = () => { throw new Error('must not reach'); };
    await plugin.call('use_skill', { name: manifest.id }); await assert.rejects(plugin.call('skill_call', { skill: manifest.id, action: 'apply', input: { css: allowed, hide: [] } }), /owner-chat only/);
    const otherDir = path.join(dir, 'other'); fs.mkdirSync(otherDir); assert.deepEqual(styles.create({ profile: { id: 'other' }, userData: otherDir }).list(), []);
    const Pi = profiles.ephemeral(P), privateDispose = styles.watch(Pi, 1, wc, () => {}, m), privateStore = styles.of(Pi); let prompts = 0;
    const privateTurn = answer => { const text = 'Restyle this site'; state.ownerMessage = text; return styles.ownerTurn(Pi, { m, t: tab(), text, state, prompt: async () => { prompts++; return answer; } }); };
    await assert.rejects(privateTurn('no')('apply', { css: allowed }), /not confirmed/);
    await privateTurn('yes')('apply', { css: allowed }); await privateStore.resolve('example.test', 'keep');
    assert.equal(prompts, 2); assert.equal(privateStore.privateConfirmed, true);
    assert.ok(!fs.existsSync(path.join(Pi.dir, 'site-styles.json'))); assert.equal(fs.readFileSync(file, 'utf8'), saved);
    privateDispose(); profiles.dropEphemeral(Pi);
    const reading = require('../reading'), oldReader = reading.reader, oldTranslate = reading.translate;
    try {
      let views = 0; reading.reader = reading.translate = async () => ({ ok: true, views: ++views });
      state.tabTainted = false; assert.equal((await turn('Use reader mode')('reader')).ok, true);
      assert.equal((await turn('Translate this page to French')('translate', { language: 'fr' })).ok, true);
      state.tabTainted = true; await assert.rejects(turn('Use reader mode')('reader'), /fresh owner/);
      state.tabTainted = false; await assert.rejects(turn('What is reader mode?')('reader'), /fresh owner/);
      assert.equal(views, 2);
    } finally { reading.reader = oldReader; reading.translate = oldTranslate; }
    // An insertion completing after navigation is revoked, without removing somebody else's CSS.
    during = async () => { url = 'https://other.test/'; wc.emit('did-start-navigation', {}, url, false, true); };
    await store.draft('example.test', allowed); assert.deepEqual([...inserted], [['owner-css', 'p{color:blue}']]);
    await store.resolve('example.test', 'remove'); assert.deepEqual(store.list(), []);
    plugins.dispose();
    console.log('site styles self-check ok · CSS, exact hosts, drafts, guards, owner chat, plugins/MCP and private sessions');
  } finally { dispose?.(); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
