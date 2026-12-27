// Device-free checks for Phase E voice browser tools, agent gates, taint rules and hands-free authority.
'use strict';
const assert = require('node:assert/strict'), { EventEmitter } = require('node:events'), { randomUUID } = require('node:crypto'), vm = require('node:vm');
const media = require('../media-ai'), config = require('../media-config'), shortcuts = require('../shortcuts'), commands = require('../command-list');
const voiceRT = require('../voice-realtime'), voiceCmd = require('../voice-command'), incognito = require('../incognito'), settingsStore = require('../settings-store');
const agent = require('../agent'), pageCapture = require('../page-capture'), pageCtx = require('../page-context'), safeBrowsing = require('../safe-browsing');
const EXPECTED_ALL = ['browser_command', 'read_page', 'ask_agent', 'tabs', 'switch_tab', 'page_action', 'find', 'read_selection', 'click', 'type', 'look'];

function makeWc(url = 'https://shop.test/item', { title = 'Shop item', foundMatches = 3, exec } = {}) {
  const listeners = new Map();
  const wc = Object.assign(new EventEmitter(), {
    id: 101,
    getURL: () => url,
    getTitle: () => title,
    isDestroyed: () => false,
    setURL(next) { url = next; },
    mainFrame: { framesInSubtree: [] },
    executeJavaScriptInIsolatedWorld: exec || (async () => ({ ok: true, summary: 'Done' })),
    findInPage(text, opts) {
      assert(opts.forward === true && opts.findNext === true, 'starts a fresh find-in-page session');
      setImmediate(() => wc.emit('found-in-page', {}, { requestId: 7, matches: foundMatches, activeMatchOrdinal: foundMatches ? 1 : 0, finalUpdate: true }));
      return 7;
    },
    setBackgroundThrottling(on) { wc.throttling = on; },
    send(channel, data) { wc.sent.push({ channel, data }); },
    sent: [],
    listenersMap: listeners
  });
  return wc;
}

function makeSender() {
  const s = Object.assign(new EventEmitter(), {
    sent: [],
    throttling: true,
    isDestroyed: () => false,
    setBackgroundThrottling(on) { s.throttling = on; },
    send(channel, data) { s.sent.push({ channel, data }); }
  });
  return s;
}

function checkSchemasAndShortcuts() {
  assert.equal(shortcuts.effective('/handsfree', {}, 'darwin'), 'Alt+Shift+Space');
  assert.deepEqual(shortcuts.validate({}, 'darwin'), {});
  for (const combo of ['CmdOrCtrl+Space', 'Ctrl+Space', 'CmdOrCtrl+Alt+H', 'CmdOrCtrl+H']) {
    assert.throws(() => shortcuts.validate({ '/handsfree': combo }, 'darwin'), /Already used/, combo + ' must be reserved on macOS');
  }
  const row = commands.find(c => c.c === '/handsfree');
  assert(row && row.d === 'Hands-free' && row.group === 'Voice' && row.ai === true && row.shortcut === 'Alt+Shift+Space');
  for (const ch of ['voice:handsfree-toggle', 'voice:handsfree-state', 'voice:handsfree-confirm', 'voice:handsfree-end']) {
    assert.equal(incognito.refuse(ch, { id: 'priv', incognito: true }).error, 'incognito', ch + ' refused in Private');
  }
  assert.equal(incognito.refuse('media:realtime-state', { id: 'priv', incognito: true }).error, 'incognito');

  const P = { id: 'schema-p' };
  const saved = { ...config.DEFAULTS, voiceEngine: 'realtime' };
  const ai = { provider: 'anthropic', model: 'claude-haiku-5-5' };
  let keyed = false;
  media._setDeps({
    keys: { get: () => keyed ? 'synthetic-key-value-1234567890' : null },
    settings: { of: () => ({ get: k => k === 'ai' ? ai : saved }) },
    usage: { FEATURES: ['voice'], capGate: async () => 'ok', record() {} }
  });
  try {
    const noVision = media.realtimeSession(P, 'gpt-realtime-2.1');
    assert.deepEqual(noVision.tools.map(t => t.name), EXPECTED_ALL.filter(n => n !== 'look'));
    for (const t of noVision.tools) assert.equal(t.parameters.additionalProperties, false);
    const noVisionGemini = media.realtimeSession(P, 'gemini-live-1');
    assert.deepEqual(noVisionGemini.tools[0].functionDeclarations.map(t => t.name), EXPECTED_ALL.filter(n => n !== 'look'));
    const switchDecl = noVisionGemini.tools[0].functionDeclarations.find(t => t.name === 'switch_tab');
    assert.equal(switchDecl.parameters.properties.id.type, 'INTEGER');
    const actionDecl = noVisionGemini.tools[0].functionDeclarations.find(t => t.name === 'page_action');
    assert.deepEqual(actionDecl.parameters.properties.action.enum, ['scroll_down', 'scroll_up', 'top', 'bottom', 'play', 'pause']);
    const noVisionDuplex = media.realtimeSession(P, 'gemini-live-duplex-1');
    assert.deepEqual(noVisionDuplex.tools.map(t => t.name), EXPECTED_ALL.filter(n => n !== 'ask_agent' && n !== 'look'));
    assert(noVision.instructions.includes('list or switch tabs'));
    keyed = true;
    assert.deepEqual(media.realtimeSession(P, 'gpt-realtime-2.1').tools.map(t => t.name), EXPECTED_ALL);
    assert.deepEqual(media.realtimeSession(P, 'gpt-live-1.2').delegation.responses.tools.map(t => t.name), EXPECTED_ALL);
    assert.deepEqual(media.realtimeSession(P, 'gemini-live-duplex-1').tools.map(t => t.name), EXPECTED_ALL.filter(n => n !== 'ask_agent'));
  } finally { media._setDeps(null); }
}

async function checkToolsAndGates() {
  const P = { id: 'tools-p' }, dock = makeSender(), shell = makeSender(), otherShell = makeSender();
  const savedMedia = { ...config.DEFAULTS, voiceEngine: 'realtime' };
  const storeState = { readPages: true };
  let keyedVision = true;
  const tabRows = [];
  for (let i = 1; i <= 65; i++) tabRows.push({ id: i, title: i === 1 ? 'Tab sk-ant-' + 'a'.repeat(45) + ' ' + 'x'.repeat(150) : 'Tab ' + i, url: i === 1 ? 'https://shop.test/item' : 'https://site' + i + '.test/page?secret=1' });
  tabRows.push({ id: 99, title: 'Tour', url: 'https://tour.test/', tour: true });
  let activeId = 1, currentUrl = 'https://shop.test/item', currentTitle = 'Shop item', selectionText = 'Selected words';
  let pageState = { hasPassword: false, buttonLabel: 'Buy now', clickCount: 0, formKind: 'personal', typed: [], href: '', scrolled: 0, paused: false, blockedPlay: false };
  const mainWc = makeWc(currentUrl, {
    title: currentTitle,
    exec: async (world, scripts) => {
      const code = scripts[0].code;
      if (world === 1045) {
        assert(code.includes('pageActionScript'));
        const action = /"(\w+)"\)$/.exec(code)?.[1];
        if (action === 'play' && pageState.blockedPlay) return { ok: false, message: 'The page blocked playback' };
        if (action === 'pause') pageState.paused = true;
        if (action === 'scroll_down') pageState.scrolled += 400;
        return { ok: true, summary: 'Ran ' + action };
      }
      // Run selection/read_page snippets inside a controlled vm
      const sandbox = {
        location: { href: currentUrl },
        document: {
          title: currentTitle,
          documentElement: { scrollHeight: 1200 },
          body: { innerText: 'Hello world from page' },
          querySelectorAll: sel => sel === '*' && pageState.hasPassword ? [{ tagName: 'INPUT', type: 'password', autocomplete: '', name: '', id: '', placeholder: '', labels: [], getAttribute: () => '', getClientRects: () => [1], ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: 'visible', display: 'block', webkitTextSecurity: 'none' }) } }, shadowRoot: null }] : []
        },
        window: { getSelection: () => ({ anchorNode: null, toString: () => selectionText }) },
        getComputedStyle: () => ({ visibility: 'visible', display: 'block', webkitTextSecurity: 'none' })
      };
      return vm.runInNewContext(code, sandbox);
    }
  });
  let activated = null, commandRuns = [];
  const doc = { id: 'doc-1' };
  const fakePage = {
    tabId: 1,
    isGhost: false,
    url: () => currentUrl,
    title: () => currentTitle,
    ready: Promise.resolve(),
    setGate() {},
    document: () => doc,
    async exec(code) {
      if (code.includes(')("mark",')) return { found: true, label: pageState.buttonLabel, href: pageState.href, submit: false, searchSubmit: false };
      if (code.includes(')("click",')) { pageState.clickCount++; return { ok: true }; }
      if (code.includes(')("field",')) return { found: true, field: pageState.formKind === 'secret' ? 'Password' : pageState.formKind === 'search' ? 'Search' : 'Email', kind: pageState.formKind === 'secret' ? 'secret' : pageState.formKind === 'search' ? '' : 'personal', search: pageState.formKind === 'search', form: 'f1', formLabel: 'Checkout', personalKinds: ['email'] };
      if (code.includes(')("type",')) { pageState.typed.push(code); return { ok: true, field: 'field' }; }
      if (code.includes(')("href",')) return false;
      if (code.includes('guardedRead')) {
        const sandbox = {
          location: { href: currentUrl },
          URL,
          document: {
            title: currentTitle,
            body: { innerText: 'Hello world from page' },
            querySelectorAll: sel => sel === '*' && pageState.hasPassword ? [{ tagName: 'INPUT', type: 'password', autocomplete: '', name: '', id: '', placeholder: '', labels: [], getAttribute: () => '', getClientRects: () => [1], ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: 'visible', display: 'block', webkitTextSecurity: 'none' }) } }, shadowRoot: null }] : []
          },
          window: { getSelection: () => ({ anchorNode: null, toString: () => selectionText }) },
          getComputedStyle: () => ({ visibility: 'visible', display: 'block', webkitTextSecurity: 'none' })
        };
        return vm.runInNewContext(code, sandbox);
      }
      return true;
    }
  };
  const tabs = {
    list: () => ({ tabs: tabRows, activeId }),
    activeId: () => activeId,
    splitOf: () => null,
    pageFor: id => id === 1 ? fakePage : null,
    wcOf: id => id === 1 ? mainWc : null,
    activate(id) { activated = id; activeId = id; return true; },
    currentSpace: () => 'home',
    navigate: () => true,
    back: () => { commandRuns.push('back'); return true; },
    forward: () => { commandRuns.push('forward'); return true; }
  };
  const W = { profile: P, dock: { webContents: dock }, shellView: { webContents: shell }, win: Object.assign(new EventEmitter(), { isDestroyed: () => false, getContentSize: () => [1200, 800] }), tabs };
  const W2 = { profile: { id: 'other-p' }, dock: { webContents: makeSender() }, shellView: { webContents: otherShell }, win: Object.assign(new EventEmitter(), { isDestroyed: () => false }), tabs };
  const handlers = {};
  const ctx = {
    isTest: true,
    handle: (name, fn) => { handlers[name] = fn; },
    useWindow: (p, w) => p === P && w === W,
    runVoiceAgent: async () => ({ ok: true, summary: 'Agent ran' }),
    windows: () => [W, W2]
  };
  const cmdSources = require('../command-sources'), origInShell = cmdSources.inShell;
  const origCapture = pageCapture.capture, origAssertPage = safeBrowsing.assertPage, origAgentCheck = safeBrowsing.agentCheck;
  const origTabsOf = require('../tabs').of;
  const origSettingsOf = settingsStore.of;
  const origAiOn = settingsStore.aiOn;
  let capturedCount = 0, seenImage = null, aiEnabled = true;
  require('../tabs').of = () => tabs;
  safeBrowsing.assertPage = () => {};
  safeBrowsing.agentCheck = async () => {};
  pageCapture.capture = async () => {
    capturedCount++;
    return {
      getSize: () => ({ width: 800, height: 600 }),
      resize: () => { throw Error('should not resize'); },
      toJPEG: () => Buffer.from('masked-jpeg-bytes')
    };
  };
  cmdSources.inShell = async (_p, cmd) => { commandRuns.push(cmd); return { ok: true, summary: 'Ran ' + cmd }; };
  const fakeSettings = { get: k => k === 'chat' ? storeState : k === 'media' ? savedMedia : k === 'ai' ? { provider: 'anthropic', model: 'claude-haiku-5-5' } : k === 'backgroundAgent' ? { enabled: false } : k === 'agentSites' ? { alwaysAsk: ['other.test'] } : {} };
  settingsStore.of = () => fakeSettings;
  settingsStore.aiOn = () => aiEnabled;
  const origChatRequestMedia = require('../chat-store').requestMedia;
  require('../chat-store').requestMedia = async ({ image }) => { seenImage = image; return { text: 'A masked shop page sk-ant-' + 'z'.repeat(45), inTokens: 10, outTokens: 5 }; };
  media._setDeps({
    keys: { get: () => keyedVision ? 'synthetic-vision-key-1234567890' : null },
    settings: { of: () => fakeSettings },
    chat: require('../chat-store'),
    usage: { FEATURES: ['voice'], capGate: async () => 'ok', record() {} }
  });
  const origVoiceMsg = require('../chat-store').of;
  require('../chat-store').of = () => ({ async voiceMessage() { return { ok: true, chatId: 'a'.repeat(16), messageId: 'm1' }; } });
  voiceCmd.register(ctx);
  voiceRT.register(ctx);
  const meta = { sender: dock, profile: P, W };
  try {
    const conn = await handlers['media:realtime-connect']({ sdp: 'v=0\r\ns=offer\r\n' }, meta);
    assert(conn.ok);
    const call = (toolId, name, args) => handlers['media:realtime-tool']({ callId: conn.callId, toolId, name, args }, meta);

    // 1. tabs: cap 60, redact, cut 120, exclude tour, refuse extra args
    assert(!(await call('tabs-bad', 'tabs', { extra: 1 })).ok);
    const tabRes = await call('tabs-1', 'tabs', {});
    assert(tabRes.ok && tabRes.untrusted && tabRes.untrusted_page_data.tabs.length === 60);
    assert(!tabRes.untrusted_page_data.tabs.some(t => t.id === 99));
    assert(tabRes.untrusted_page_data.tabs[0].title.includes('[hidden key]') && tabRes.untrusted_page_data.tabs[0].title.length <= 120);
    assert.equal(tabRes.untrusted_page_data.tabs[0].host, 'shop.test');
    assert.equal(tabRes.untrusted_page_data.tabs[0].active, true);

    // 2. switch_tab: same space succeeds; tour / unknown / bad id refused
    assert(!(await call('sw-tour', 'switch_tab', { id: 99 })).ok);
    assert(!(await call('sw-miss', 'switch_tab', { id: 999 })).ok);
    assert(!(await call('sw-str', 'switch_tab', { id: '2' })).ok);
    const sw = await call('sw-ok', 'switch_tab', { id: 2 });
    assert(sw.ok && activated === 2);
    activeId = 1;

    // 3. page_action: scroll + pause + blocked play + bad action
    assert(!(await call('pa-bad', 'page_action', { action: 'hack' })).ok);
    assert((await call('pa-sc', 'page_action', { action: 'scroll_down' })).ok);
    assert.equal(pageState.scrolled, 400);
    assert((await call('pa-pause', 'page_action', { action: 'pause' })).ok);
    assert.equal(pageState.paused, true);
    pageState.blockedPlay = true;
    const blocked = await call('pa-play', 'page_action', { action: 'play' });
    assert(!blocked.ok && blocked.message.includes('blocked'));

    // 4. find: returns count; rejects >200 chars, key-like text, empty text
    assert(!(await call('f-long', 'find', { text: 'a'.repeat(201) })).ok);
    assert(!(await call('f-key', 'find', { text: 'sk-ant-' + 'x'.repeat(45) })).ok);
    assert(!(await call('f-empty', 'find', { text: '   ' })).ok);
    const found = await call('f-ok', 'find', { text: 'shop' });
    assert(found.ok && found.matches === 3 && found.active === 1);

    // 5. read_selection: respects readPages setting, password refusal, redacts, caps at 20,000, taints
    storeState.readPages = false;
    assert(!(await call('rs-off', 'read_selection', {})).ok);
    storeState.readPages = true;
    pageState.hasPassword = true;
    assert(!(await call('rs-pw', 'read_selection', {})).ok);
    pageState.hasPassword = false;
    selectionText = 'Pick me sk-ant-' + 'q'.repeat(45);
    const sel = await call('rs-ok', 'read_selection', {});
    assert(sel.ok && sel.untrusted && sel.untrusted_page_data.text === 'Pick me [hidden key]', JSON.stringify(sel));
    selectionText = 'a'.repeat(25000);
    const selBig = await call('rs-big', 'read_selection', {});
    assert(selBig.ok && selBig.untrusted_page_data.text.length === 20000);

    // 6. Taint relaxation on browser_command: safe commands stay tap-free; nav/search/reload/close/space-mutation do not
    assert((await call('bc-back', 'browser_command', { utterance: 'go back' })).ok);
    assert((await call('bc-fwd', 'browser_command', { utterance: 'go forward' })).ok);
    assert((await call('bc-new', 'browser_command', { utterance: 'new tab' })).ok);
    assert((await call('bc-mute', 'browser_command', { utterance: 'mute this tab' })).ok);
    assert((await call('bc-unmute', 'browser_command', { utterance: 'unmute this tab' })).ok);
    assert((await call('bc-space', 'browser_command', { utterance: 'switch to Work space' })).ok);
    assert(commandRuns.includes('back') && commandRuns.includes('/new') && commandRuns.includes('/space Work'));
    assert(!(await call('bc-sp-del', 'browser_command', { utterance: 'switch to delete Work' })).ok, 'space delete is blocked');
    assert((await call('bc-nav', 'browser_command', { utterance: 'open example.com' })).needsTap);
    await handlers['media:realtime-tool-confirm']({ callId: conn.callId, token: 'wrong', allow: true }, meta);
    // Cancel pending nav tap via wrong-token? No, grab real token via fresh call? We must re-read: call returns token!
    const navAgain = await call('bc-nav-2', 'browser_command', { utterance: 'open example.com' });
    assert(!navAgain.ok, 'still waiting on first tap');
    await handlers['media:realtime-hangup']({ callId: conn.callId }, meta);

    // Fresh session for click, type and look checks
    const c2 = await handlers['media:realtime-connect']({ sdp: 'v=0\r\ns=offer\r\n' }, meta);
    const call2 = (toolId, name, args) => handlers['media:realtime-tool']({ callId: c2.callId, toolId, name, args }, meta);
    const confirm2 = (token, allow) => handlers['media:realtime-tool-confirm']({ callId: c2.callId, token, allow }, meta);
    await handlers['media:realtime-transcript']({ callId: c2.callId, itemId: 'u1', role: 'user', text: 'Buy this on shop.test', done: true }, meta);

    // 7. click: risky word asks via voice Yes card; spoken yes never confirms; Decline doesn't click; Approve clicks!
    const risky = await call2('cl-1', 'click', { text: 'Buy now' });
    assert(risky.ok && risky.needsTap && risky.token && risky.text.includes('Buy now'));
    assert.equal(pageState.clickCount, 0);
    await handlers['media:realtime-transcript']({ callId: c2.callId, itemId: 'u2', role: 'user', text: 'yes', done: true }, meta);
    assert.equal(pageState.clickCount, 0, 'spoken yes never confirms');
    const declined = await confirm2(risky.token, false);
    assert(!declined.ok && pageState.clickCount === 0);
    const risky2 = await call2('cl-2', 'click', { text: 'Buy now' });
    assert(risky2.needsTap);
    const approved = await confirm2(risky2.token, true);
    assert(approved.ok && pageState.clickCount === 1);

    // Multi-gate click: external link + risky word asks twice!
    pageState.href = 'https://other.test/buy';
    const multi = await call2('cl-3', 'click', { text: 'Buy now' });
    assert(multi.needsTap);
    const secondGate = await confirm2(multi.token, true);
    assert(secondGate.ok && secondGate.needsTap && secondGate.token !== multi.token);
    const finished = await confirm2(secondGate.token, true);
    assert(finished.ok && pageState.clickCount === 2);
    pageState.href = '';

    // 8. type: password field refused without tap; form asks via Yes card; key-like text refused
    pageState.formKind = 'secret';
    const pw = await call2('ty-pw', 'type', { text: 'not-a-secret', into: 'Password' });
    assert(!pw.ok && !pw.needsTap && /password|payment/i.test(pw.message));
    assert(!(await call2('ty-key', 'type', { text: 'sk-ant-' + 'k'.repeat(45), into: 'Search' })).ok);
    pageState.formKind = 'personal';
    const formTap = await call2('ty-form', 'type', { text: 'Ada Lovelace', into: 'Email' });
    assert(formTap.needsTap);
    assert((await confirm2(formTap.token, true)).ok);

    // 9. look: readPages off refused, bank refused, masked picture passed to media.see & redacted & taints
    storeState.readPages = false;
    assert(!(await call2('lk-off', 'look', {})).ok);
    assert.equal(capturedCount, 0);
    storeState.readPages = true;
    currentUrl = 'https://chase.com/account'; mainWc.setURL(currentUrl);
    assert(!(await call2('lk-bank', 'look', {})).ok);
    assert.equal(capturedCount, 0);
    currentUrl = 'https://shop.test/item'; mainWc.setURL(currentUrl);
    const looked = await call2('lk-ok', 'look', {});
    assert(looked.ok && capturedCount === 1 && seenImage?.mime === 'image/jpeg');
    assert.equal(looked.untrusted_page_data.description, 'A masked shop page [hidden key]');
    // Confirm look tainted the session: navigate now asks for a tap!
    assert((await call2('bc-after-look', 'browser_command', { utterance: 'open example.com' })).needsTap);
    await handlers['media:realtime-hangup']({ callId: c2.callId }, meta);

    // 10. look hidden/refused without vision model
    keyedVision = false;
    const c3 = await handlers['media:realtime-connect']({ sdp: 'v=0\r\ns=offer\r\n' }, meta);
    assert(!(await handlers['media:realtime-tool']({ callId: c3.callId, toolId: 'lk-novis', name: 'look', args: {} }, meta)).ok);
    await handlers['media:realtime-hangup']({ callId: c3.callId }, meta);
    keyedVision = true;

    // 11. Hands-free relay sender/window/profile/token refusals & throttling restore
    const hfDock = makeSender(), hfShell = makeSender();
    let ensured = 0;
    const W3 = { profile: P, dock: { webContents: hfDock }, shellView: { webContents: hfShell },
      win: Object.assign(new EventEmitter(), { isDestroyed: () => false, getContentSize: () => [1200, 800], contentView: { addChildView() {}, removeChildView() {} } }), tabs };
    // Avoid creating real Electron WebContentsView in plain Node test: inject Electron stub via require.cache
    require('electron');
    const electronPath = require.resolve('electron'), realElectron = require.cache[electronPath].exports;
    require.cache[electronPath].exports = { ...realElectron, WebContentsView: class { constructor() { this.webContents = Object.assign(new EventEmitter(), { isDestroyed: () => false, send() {}, setWindowOpenHandler() {}, loadFile: async () => {}, close() {} }); } setBackgroundColor() {} setBounds() {} setVisible() {} } };
    try {
      const hfHandlers = {};
      voiceRT.register({
        isTest: true,
        handle: (name, fn) => { hfHandlers[name] = fn; },
        ensureDock: async () => { ensured++; return hfDock; },
        useWindow: () => true,
        runVoiceAgent: async () => ({ ok: true, summary: 'Done' })
      });
      assert((await voiceRT.toggleHandsFree(W3)).ok);
      assert.equal(ensured, 1);
      assert.equal(hfDock.throttling, false, 'background throttling disabled during hands-free');
      assert.equal(voiceRT.handsFreeActive(W3), true);
      const hfConn = await hfHandlers['media:realtime-connect']({ sdp: 'v=0\r\ns=offer\r\n', handsFree: true }, { sender: hfDock, profile: P, W: W3 });
      assert(hfConn.ok);
      // Hidden dock visibility must NOT schedule stop!
      assert((await hfHandlers['media:realtime-visible']({ visible: false }, { sender: hfDock, profile: P, W: W3 })).ok);
      // State update works
      assert((await hfHandlers['media:realtime-state']({ callId: hfConn.callId, phase: 'standby', micOn: true }, { sender: hfDock, profile: P, W: W3 })).ok);
      const snap = hfHandlers['voice:handsfree-state']({}, { W: W3, profile: P });
      assert(snap.active && snap.phase === 'standby' && snap.micOn === true);
      // Trigger pending tap on risky click
      const hfTap = await hfHandlers['media:realtime-tool']({ callId: hfConn.callId, toolId: 'hf-cl', name: 'click', args: { text: 'Buy now' } }, { sender: hfDock, profile: P, W: W3 });
      assert(hfTap.needsTap);
      // Wrong sender, wrong window, wrong profile, wrong token all refused!
      assert.equal((await hfHandlers['voice:handsfree-confirm']({ token: hfTap.token, allow: true }, { W: W3, profile: P, sender: otherShell })).error, 'forbidden');
      assert.equal((await hfHandlers['voice:handsfree-confirm']({ token: hfTap.token, allow: true }, { W: W2, profile: P, sender: W2.shellView.webContents })).ok, false);
      assert.equal((await hfHandlers['voice:handsfree-confirm']({ token: hfTap.token, allow: true }, { W: W3, profile: { id: 'wrong' }, sender: hfShell })).ok, false);
      assert.equal((await hfHandlers['voice:handsfree-confirm']({ token: 'stale-token', allow: true }, { W: W3, profile: P, sender: hfShell })).ok, false);
      // Valid shell sender with exact token confirms and relays toolDone to dock!
      const okRelay = await hfHandlers['voice:handsfree-confirm']({ token: hfTap.token, allow: true }, { W: W3, profile: P, sender: hfShell });
      assert(okRelay.ok);
      assert(hfDock.sent.some(m => m.channel === 'voice:realtime-output' && m.data.toolDone?.toolId === 'hf-cl' && m.data.toolDone.result.ok));
      // Stale token replay fails
      assert.equal((await hfHandlers['voice:handsfree-confirm']({ token: hfTap.token, allow: true }, { W: W3, profile: P, sender: hfShell })).ok, false);
      // End restores throttling and clears hands-free state
      await voiceRT.stopHandsFree(W3);
      assert.equal(voiceRT.handsFreeActive(W3), false);
      assert.equal(hfDock.throttling, true, 'background throttling restored after hands-free');
      // The chat panel reports its own failure: the control goes away and the bar says why. A chat tab may not.
      const report = (message, sender, from) => hfHandlers['voice:handsfree-end']({ message }, { W: W3, profile: P, sender, from });
      assert((await voiceRT.toggleHandsFree(W3)).ok);
      assert.equal((await report('Nope', otherShell, 'chat')).error, 'forbidden');
      assert.equal(voiceRT.handsFreeActive(W3), true);
      hfShell.sent.length = 0;
      assert((await report('Microphone unavailable', hfDock, 'chat')).ok);
      assert.equal(voiceRT.handsFreeActive(W3), false);
      assert.equal(hfDock.throttling, true);
      assert.deepEqual(hfShell.sent, [{ channel: 'ui:echo', data: { text: 'Microphone unavailable' } }]);
      // Private and AI-off refusals
      assert.equal((await voiceRT.toggleHandsFree({ ...W3, profile: { id: 'priv', incognito: true } })).error, 'incognito');
      aiEnabled = false;
      assert.equal((await voiceRT.toggleHandsFree(W3)).error, 'ai-off');
      aiEnabled = true;
    } finally {
      require.cache[electronPath].exports = realElectron;
      await voiceRT.stopHandsFree(W3);
    }
  } finally {
    await voiceRT.stopSender(dock);
    cmdSources.inShell = origInShell;
    pageCapture.capture = origCapture;
    safeBrowsing.assertPage = origAssertPage;
    safeBrowsing.agentCheck = origAgentCheck;
    require('../tabs').of = origTabsOf;
    settingsStore.of = origSettingsOf;
    settingsStore.aiOn = origAiOn;
    require('../chat-store').requestMedia = origChatRequestMedia;
    require('../chat-store').of = origVoiceMsg;
    media._setDeps(null);
  }
}

async function checkClientAllowlists() {
  const rt = require('../pages/realtime-client');
  const seen = [], sent = [];
  const client = rt.create({
    transport: { send: e => sent.push(e), close() {} },
    tool: async (name, _args, id) => {
      seen.push(name);
      if (name === 'click') return { ok: true, needsTap: true, token: 't-' + id, text: 'Click?' };
      return { ok: true, summary: 'ok' };
    },
    confirmTool: async () => ({ ok: true, needsTap: true, token: 't-2', text: 'Second gate?' })
  });
  for (const name of EXPECTED_ALL) {
    await client.event({ type: 'response.function_call_arguments.done', call_id: 'c-' + name, name, arguments: '{}' });
    if (name === 'click') {
      await client.confirm(true);
      await client.resolveTool('c-click', { ok: true, summary: 'done' });
    }
  }
  assert.deepEqual(seen, EXPECTED_ALL);
  assert(sent.some(e => e.item?.call_id === 'c-click' && JSON.parse(e.item.output).summary === 'done'));
  client.stop();

  const duplexSeen = [], duplexSent = [];
  const duplex = rt.live({
    google: true, standby: false, end() {}, state() {}, transcript: async () => ({ ok: true }), meter: async () => ({ ok: true, usd: 0 }),
    transport: { send: e => duplexSent.push(e), close() {} },
    tool: async name => { duplexSeen.push(name); return name === 'click' ? { ok: true, needsTap: true, token: 'd-1', text: 'Click?' } : { ok: true, summary: 'ok' }; }
  });
  for (const name of EXPECTED_ALL) {
    await duplex.event({ event_type: 'function_call', call_id: 'd-' + name, name, arguments: {} });
    if (name === 'click') duplex.resolveTool('d-click', { ok: true, summary: 'clicked' });
  }
  assert.deepEqual(duplexSeen, EXPECTED_ALL.filter(n => n !== 'ask_agent'));
  assert(duplexSent.some(e => e.call_id === 'd-ask_agent' && e.is_error === true));
  assert(duplexSent.some(e => e.call_id === 'd-click' && e.result?.summary === 'clicked'));
  await duplex.stop();
}

// The chat page's own half, with a stand-in document: it starts, survives the window hiding, and never fails in silence.
async function checkVoiceHost() {
  const element = () => ({ style: {}, dataset: {}, hidden: false, textContent: '', append() {}, prepend() {}, before() {}, after() {}, remove() {}, setAttribute() {},
    addEventListener() {}, querySelectorAll: () => [], contains: () => false, focus() {}, pause() {} });
  const elements = {}, listeners = {}, on = {}, ended = [], states = [], statuses = [], muted = [];
  let confirm = { ok: true, confirmationToken: 't' }, connect = { ok: true, callId: 'call-1', keyPattern: 'sk-nothing' }, capabilities = { realtime: true, realtimeModel: 'gpt-realtime-2.1', isTest: true };
  const document = { hidden: true, body: element(), createElement: element, getElementById: id => elements[id] ||= element(), addEventListener: (name, fn) => { listeners[name] = fn; } };
  const window = { addEventListener() {}, epochPanelPresets: { addMasks() {}, symbol: () => '' }, EpochVoice: { createAudio: () => ({ active: () => false, stop() {}, start() {} }) },
    EpochRealtime: { create: () => ({ stop() {}, phase: () => 'listening', active: () => true, mute: on => { muted.push(on); } }) },
    epochMedia: { capabilities: async () => capabilities, confirm: async () => confirm, armMic: async () => ({ ok: true }), stop() {}, realtimeHangup() {}, realtimeVisible() {},
      realtimeConnect: async (...a) => { connect.args = a; return connect; }, realtimeState: async (_id, s) => { states.push(s); }, realtimeHeartbeat: async () => ({ ok: true }) },
    epochChat: { on: (name, fn) => { on[name] = fn; }, voiceState: async () => ({ settings: { voiceEngine: 'standard', pushToTalk: true } }), handsFreeEnded: async message => { ended.push(message); } } };
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'pages', 'chat-voice-host.js'), 'utf8');
  let micError = '';
  const navigator = { mediaDevices: { getUserMedia: async () => { throw Object.assign(new Error('x'), { name: micError }); } } };
  vm.runInNewContext(source, { window, document, navigator, RTCPeerConnection: class { close() {} }, queueMicrotask, setInterval: () => 0, clearInterval() {}, setTimeout, console });
  const host = window.EpochVoiceHost.install({ legacy: { active: () => false, stop() {} }, input: element(), send() {}, cancelSend() {}, state() {}, chatId: () => '', status: text => statuses.push(text) });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
  await host.ready;
  listeners.visibilitychange(); // the chat panel was opened and closed earlier
  on['voice:handsfree']({ action: 'start' }); await settle();
  assert(host.active() && connect.args.at(-1) === true && !ended.length, 'starts behind a closed panel');
  assert.equal(states.at(-1).micOn, true, 'a saved Push to talk does not leave hands-free deaf');
  assert.deepEqual(muted, []);
  on['voice:realtime-visibility']({ visible: false }); await settle();
  assert.equal(states.at(-1).micOn, false);
  on['voice:realtime-visibility']({ visible: true }); await settle();
  assert.equal(states.at(-1).micOn, true, 'the microphone returns with the window');
  on['voice:handsfree']({ action: 'stop' }); await settle();
  assert(!host.active() && !ended.length, 'main’s own stop is not reported back');

  const fails = async message => {
    ended.length = 0;
    on['voice:handsfree']({ action: 'start' }); await settle();
    assert(!host.active()); assert.deepEqual(ended, [message]);
  };
  confirm = { ok: false, message: 'Not confirmed' }; await fails('Not confirmed'); confirm = { ok: true };
  connect = { ok: false, message: 'Stopped at your spending cap' }; await fails('Stopped at your spending cap');
  window.epochMedia.realtimeConnect = async () => { throw Error('x'); }; await fails('Realtime could not connect');
  window.epochMedia.confirm = async () => { throw Error('x'); }; await fails('Realtime could not connect'); window.epochMedia.confirm = async () => confirm;
  capabilities = { ...capabilities, realtime: false }; await fails('Add an OpenAI or Gemini key in Settings › AI'); capabilities = { ...capabilities, realtime: true };
  capabilities = { ...capabilities, isTest: false }; // §457: the real way in, up to the microphone
  for (const [name, text] of [['NotAllowedError', 'Microphone unavailable · check system privacy settings'], ['NotFoundError', 'Microphone unavailable'], ['Error', 'Realtime could not connect']]) { micError = name; await fails(text); }
  capabilities = { ...capabilities, isTest: true };
  window.epochMedia.realtimeConnect = async () => ({ ok: true, callId: 'call-2', keyPattern: 'x' });
  ended.length = 0; on['voice:handsfree']({ action: 'start' }); await settle(); assert(host.active());
  on['voice:realtime-ended']({ callId: 'call-2', message: 'Voice time limit reached' }); await settle();
  assert.deepEqual(ended, ['Voice time limit reached'], 'a call that ends later says why');
}

async function main() {
  checkSchemasAndShortcuts();
  await checkVoiceHost();
  await checkToolsAndGates();
  await checkClientAllowlists();
  console.log('voice-handsfree checks ok');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
