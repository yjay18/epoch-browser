// Execute the production isolated-world hook/fill and SPA fixture, including native request-id correlation.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const autofill = require('../autofill'), { EMAIL, DETAILS, start } = require('./fixtures/spa-signin');
function realm(query = '') {
  const listeners = new Map(), forms = [], ids = new Map();
  const window = { addEventListener: (t, fn) => listeners.set(t, [...listeners.get(t) || [], fn]) };
  const emit = (t, target, extra = {}) => { const e = { target, ...extra }; for (const fn of listeners.get(t) || []) fn(e); return e; };
  const location = new URL('http://127.0.0.1:1234/spa/signin' + query);
  let bodyText = '', controls = [], errors = [], nextId = 0, network = null, startRequest, completeRequest;
  const render = (html, append = false) => {
    bodyText = (append ? bodyText : '') + html.replace(/<[^>]*>/g, '');
    const ui = [...html.matchAll(/<(h1|h2|a|button)([^>]*)>([^<]*)<\/\1>/g)].map(([, tag, attrs, label]) => ({
      innerText: label, getAttribute: () => '', getClientRects: () => [1],
      matches: selector => tag === 'a' ? /a\[href\]/.test(selector) && /href=/.test(attrs) : selector.split(', ').includes(tag)
    }));
    controls = append ? controls.concat(ui) : ui;
  };
  class Container {
    constructor() { this.children = []; }
    contains(form) { return this.children.includes(form); }
    querySelectorAll() { return this.children; }
  }
  class Input {
    constructor(attrs, label, form) {
      Object.assign(this, { tagName: 'INPUT', type: 'text', name: '', id: '', value: '', style: {}, labels: [{ innerText: label }], form });
      for (const [, k, v] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) this[k] = v;
    }
    getAttribute(k) { return this[k] || ''; }
    setAttribute(k, v) { this[k] = v; }
    getClientRects() { return this.isConnected && !this.form.hidden ? [1] : []; }
    get isConnected() { return this.form.connected && this.form.fields.includes(this); }
    compareDocumentPosition(other) { return this.form.fields.indexOf(this) < this.form.fields.indexOf(other) ? 4 : 2; }
    getBoundingClientRect() { return { x: 0, y: 0, width: 120, height: 30 }; }
    focus() {} dispatchEvent(e) { emit(e.type, this); }
    closest(s) { return s.startsWith('form') ? this.form : null; }
  }
  Object.defineProperty(Input.prototype, 'value', { get() { return this.v || ''; }, set(v) { this.v = v; } });
  class Form {
    constructor() { this.action = location.href; this.connected = true; this.fields = []; forms.push(this); }
    set innerHTML(html) {
      this.fields = [...html.matchAll(/<label>([^<]*) <input ([^>]+)>/g)].map(([, label, attrs]) => new Input(attrs, label, this));
      const form = this;
      this.button = { type: 'button', innerText: /Sign in/.test(html) ? 'Sign in' : 'Continue', form, getAttribute: () => '',
        getClientRects: () => form.connected && !form.hidden ? [1] : [], closest: s => s.startsWith('form') ? form : form.button,
        click() { emit('click', this); form.pending = this.onclick?.(); return form.pending; } };
    }
    closest(s) { return s.startsWith('dialog') ? this.container || null : this; }
    get isConnected() { return this.connected; }
    querySelectorAll(s) { return s === 'input[type=password]' ? this.fields.filter(f => f.type === 'password') : s === 'input:not([type=password])' ? this.fields.filter(f => f.type !== 'password') : s === 'input' || s === 'input, select' || s === 'input, select, textarea' ? this.fields : s.includes('button') ? [this.button] : []; }
    insertAdjacentHTML(_where, html) { render(html, true); }
  }
  const form = new Form(); form.innerHTML = EMAIL;
  const document = {
    addEventListener() {}, getElementById: id => ids.get(id),
    querySelectorAll: s => s.startsWith('[role=alert]') ? errors : s.startsWith('a[href]') ? controls : forms.filter(f => f.connected).flatMap(f => f.querySelectorAll(s)),
    querySelector: s => s === 'form' ? form : s === 'button' ? form.button : form.fields.find(el => s === `[name=${el.name}]`),
    body: { get innerText() { return bodyText; }, set innerHTML(html) { for (const f of forms) f.connected = false; render(html); } }
  };
  const c = vm.createContext({ window, document, location, URL, HTMLInputElement: Input, HTMLFormElement: Form,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, Event: class { constructor(type) { this.type = type; } },
    setTimeout, getComputedStyle: el => ({ visibility: el.form?.invisible ? 'hidden' : 'visible' }),
    history: { pushState(_s, _t, path) { location.href = new URL(path, location).href; run('history', { href: location.href }); } },
    fetch: async (url, opts) => {
      const request = { id: ++nextId, url: new URL(url, location).href, method: opts.method, resourceType: 'xhr', statusCode: query.includes('reject') ? 401 : 200 };
      network = request;
      if (startRequest) await startRequest(request); else run('request', request);
      if (completeRequest) await completeRequest(request); else run('response', request);
      return { ok: request.statusCode === 200 };
    }
  });
  const run = (op, args) => vm.runInContext(autofill._src(op, { site: location.host, ...args }), c);
  run('hook', { nonce: 'fixture' }); vm.runInContext(`(${start})(${JSON.stringify(DETAILS)})`, c);
  return { run, form, c, emit, location, document, ids, Form, Container, get fields() { return form.fields; }, get network() { return network; },
    setNetwork(start, complete) { startRequest = start; completeRequest = complete; },
    error(text) { bodyText = text; errors = [{ innerText: text, getClientRects: () => [1], getAttribute: () => '' }]; },
    success() { document.body.innerHTML = '<h1>All vaults</h1>'; },
    click: () => form.button.click(), put(name, value) { const el = form.fields.find(el => el.name === name); el.value = value; emit('input', el); } };
}
async function ready(q = realm()) {
  q.put('email', 'owner@example.test'); await q.click(); q.put('password', 'account-password'); return q;
}
const request = { id: 1, method: 'POST', url: 'http://127.0.0.1:1234/spa/session', statusCode: 200 };
const review = {
  1: async () => {
    // Review #1: free text and checkbox instructions never attest to authentication.
    for (const text of ['You are not signed in.', 'Not logged in', 'signed in', 'Keep me signed in', 'All vaults', 'Sign out']) {
      const q = await ready(); q.emit('click', q.form.button); q.run('request', request); q.run('response', request);
      q.document.body.innerHTML = '<p>' + text + '</p>';
      assert.equal(q.run('spa').login, null, text);
    }
    {
      const q = await ready(); q.form.insertAdjacentHTML('afterend', '<label><input type="checkbox">Keep me signed in</label>');
      q.emit('click', q.form.button); q.run('request', request); q.run('response', request); q.success();
      assert.equal(q.run('spa').login.password, 'account-password', 'checkbox text does not suppress capture');
    }
    for (const html of ['<button>Sign out</button>', '<a href="/logout">Log out</a>', '<h1>All vaults</h1>']) {
      const q = await ready(); q.emit('click', q.form.button); q.run('request', request); q.run('response', request);
      q.document.body.innerHTML = html;
      assert.equal(q.run('spa').login.password, 'account-password', 'affirmative authenticated UI');
    }
    {
      const q = await ready(); q.emit('click', q.form.button); q.success();
      q.run('request', request); q.run('response', request);
      assert.equal(q.run('spa').login, null, 'authenticated UI before the matching request is insufficient');
    }
  },
  2: async () => {
    // Review #2: every credential-only description is excluded from capture and both fill paths.
    for (const label of ['securityCode', 'security_code', 'Security code', 'passcode', 'passCode', 'verificationCode', '2FA', 'authenticator', 'one-time', 'OTP', 'PIN', 'Secret Key', 'Account Key']) {
      for (const source of ['name', 'id', 'labels', 'aria-label', 'aria-labelledby', 'placeholder']) {
        const q = await ready(), pw = q.fields[1]; pw.name = ''; pw.id = ''; pw.labels = []; pw.autocomplete = '';
        if (source === 'labels') pw.labels = [{ innerText: label }];
        else if (source === 'aria-labelledby') { pw[source] = 'first second'; q.ids.set('first', { textContent: label }); q.ids.set('second', { textContent: 'field' }); }
        else pw[source] = label;
        assert.equal(q.run('probe').password, false, label + source);
        assert.equal(q.run('fill', { password: 'vault-password' }).ok, false, label + source);
        assert.equal(pw.value, 'account-password');
        const owner = require('../owner-fill');
        pw.type = 'text'; pw.autocomplete = 'email'; q.document.activeElement = pw;
        const ownerRun = (op, a = {}) => vm.runInContext(owner._src(op, a), q.c);
        const hit = ownerRun('focus'); // §174: a code box may list mail codes, never addresses or cards
        assert.ok(hit === null || hit.otp === true && hit.token === 'one-time-code' && !hit.card, label + source + ' owner focus');
        q.c.window.__epochFillField = pw;
        assert.equal(ownerRun('fill', { values: { email: 'owner@example.test' } }).filled, 0, label + source + ' owner fill');
        assert.equal(pw.value, 'account-password');
        const captured = vm.runInContext(`((fill, kind) => fill('capture', {form: document.querySelector('form')}, kind))(${owner.PAGE_ARGS})`, q.c);
        assert.ok(!JSON.stringify(captured).includes('account-password'), label + source + ' owner capture');
        pw.type = 'password'; pw.autocomplete = '';
        q.emit('click', q.form.button); q.run('request', { id: 1, method: 'POST', url: q.location.origin + '/spa/session' });
        q.run('response', { id: 1, statusCode: 200 }); q.success(); assert.equal(q.run('spa').login, null, label + source);
        assert.ok(autofill.isSensitiveField({ type: 'text', names: [label] }), label);
        for (const type of ['text', 'password']) for (const autocomplete of ['email', 'name', 'street-address']) {
          assert.equal(owner.fieldKind({ type, autocomplete, names: [label] }), '', label + autocomplete);
        }
      }
    }
    {
      const q = await ready(), code = q.fields[0]; code.name = 'generic'; code.labels = []; code.autocomplete = 'one-time-code'; code.type = 'text';
      q.fields[1].type = 'hidden';
      assert.equal(q.run('probe').code, true, 'autocomplete-only OTP stays usable by the dedicated code fill');
      assert.equal(q.run('code', { code: '123456' }).ok, true); assert.equal(code.value, '123456');
      code.autocomplete = 'cc-number'; assert.equal(q.run('fill', { username: 'owner' }).error, 'payment');
    }
  },
  4: async () => {
    // Review #4: explicitly advance in a stable dialog/main; replace the actual form object.
    for (const mode of ['replacement', 'generic-container', 'other-container', 'same-main-unrelated-form', 'unrelated-empty-form', 'ambiguous-start', 'no-explicit-advance']) {
      const q = realm(), container = new q.Container(); q.form.container = container; container.children = [q.form];
      if (mode === 'generic-container') { q.form.container = null; q.form.parentElement = container; }
      q.put('email', 'owner@example.test');
      if (mode === 'ambiguous-start') container.children.push(new q.Form());
      if (mode !== 'no-explicit-advance') q.emit('click', q.form.button);
      const details = new q.Form(); details.container = mode === 'other-container' ? new q.Container() : container;
      if (mode !== 'same-main-unrelated-form') { q.form.connected = false; container.children = []; }
      if (mode === 'generic-container') { details.container = container; details.parentElement = container; }
      if (mode === 'unrelated-empty-form') container.children.push(new q.Form());
      details.container.children.push(details); details.innerHTML = DETAILS; details.fields[1].value = 'replacement-password';
      q.emit('click', details.button); q.run('request', request); q.run('response', request);
      q.document.body.innerHTML = '<p>Ready</p>'; vm.runInContext("history.pushState({}, '', '/home')", q.c);
      const login = q.run('spa').login;
      if (['replacement', 'generic-container'].includes(mode)) { assert.equal(login.username, 'owner@example.test'); assert.equal(login.password, 'replacement-password'); }
      else assert.equal(login, null, mode + ' cannot borrow the username');
    }
  },
  5: async () => {
    // Review #5: capture while visible, then permit loading to hide/remove/show the form before dispatch.
    for (const mode of ['hidden', 'removed', 'disabled', 'invisible', 'reshown', 'hidden-before-capture']) {
      const q = await ready(); if (mode === 'hidden-before-capture') q.form.hidden = true;
      q.emit('click', q.form.button); q.form.hidden = true;
      if (mode === 'removed') q.form.connected = false;
      if (mode === 'disabled') q.fields[1].disabled = true;
      if (mode === 'invisible') q.form.invisible = true;
      if (mode === 'reshown') q.form.hidden = false;
      q.run('request', request); q.run('response', request); q.success();
      const login = q.run('spa').login;
      if (mode === 'hidden-before-capture') assert.equal(login, null);
      else assert.equal(login.password, 'account-password', mode);
    }
    for (const mode of ['before-request', 'signin-path', 'underscore-signin', 'encoded-signin', 'sso', 'query-only', 'error', 'still-visible', 'success']) {
      const q = await ready(); q.emit('click', q.form.button);
      const move = () => vm.runInContext(`history.pushState({}, '', ${JSON.stringify(({ 'signin-path': '/login/password', 'underscore-signin': '/sign_in', 'encoded-signin': '/%6cogin', sso: '/sso', 'query-only': '?done' })[mode] || '/home')})`, q.c);
      if (mode === 'before-request') move();
      q.run('request', request); q.run('response', request);
      if (mode !== 'before-request') move();
      if (mode !== 'still-visible') q.form.hidden = true;
      if (mode === 'error') q.error('Invalid credentials');
      const login = q.run('spa').login;
      if (mode === 'success') { assert.equal(login.password, 'account-password'); assert.equal(q.run('probe').loginOutcome, 'success'); }
      else assert.equal(login, null, mode);
    }
  },
};
(async () => {
  const item = process.argv.find(a => a.startsWith('--review='))?.split('=')[1];
  if (item) { assert.ok(review[item], 'unknown review item'); await review[item](); console.log('review #' + item + ' ok'); return; }
  for (const check of Object.values(review)) await check();
  for (const query of ['', '?hide', '?history', '?reject', '?keep', '?error200']) {
    const r = await ready(realm(query)); r.put('secret-key', 'A3-NEVER-SAVE-THIS'); await r.click();
    const got = r.run('spa');
    if (/reject|keep|error200/.test(query)) assert.equal(got.login, null, 'rejection or still-visible form never saves');
    else {
      assert.equal(got.login.username, 'owner@example.test'); assert.equal(got.login.password, 'account-password');
      assert.ok(!JSON.stringify(got).includes('A3-NEVER-SAVE-THIS')); assert.equal(r.run('spa').login, null, 'consumed once');
    }
  }
  const waiting = realm('?delay'), advancing = waiting.click();
  assert.equal(waiting.fields[0].name, 'email'); await advancing; assert.equal(waiting.fields[0].name, 'secret-key');
  const disabled = await ready(); disabled.fields[1].disabled = true;
  assert.equal(disabled.run('spa').login, null); assert.equal(disabled.run('probe').passwordVisible, true);
  const r = realm(); r.run('fill', { username: 'saved@example.test' }); r.fields[0].value = 'OWNER-KEY';
  const got = r.run('fill', { username: 'saved@example.test', password: 'saved-password' });
  assert.equal(got.ok, true); assert.equal(r.fields[0].value, 'OWNER-KEY'); assert.equal(r.fields[1].value, 'saved-password');
  // #1: masked OTP names normalize underscores and camel case identically for fill and capture.
  for (const name of ['otp_code', 'otpCode', 'totpCode', 'OTPCode', 'TOTPCode']) {
    const q = await ready(); const pw = q.fields[1]; pw.name = name; pw.labels = [{ innerText: 'Code' }]; pw.autocomplete = '';
    assert.equal(q.run('probe').password, false, name);
    assert.equal(q.run('fill', { password: 'vault-password' }).ok, false, name);
    assert.equal(pw.value, 'account-password');
    await q.click(); assert.equal(q.run('spa').login, null, name + ' never captured');
    assert.ok(autofill.isSensitiveField({ type: 'text', names: [name] }));
  }
  // #2: resolve all accessible labels, including multiple aria-labelledby references.
  for (const label of ['Secret Key', 'Account Key', 'secret_key', 'accountKey']) for (const source of ['labels', 'aria-label', 'aria-labelledby']) {
    const q = await ready(), key = q.fields[0]; key.name = 'key'; key.autocomplete = ''; key.labels = [];
    if (source === 'labels') key.labels = [{ innerText: label }];
    else if (source === 'aria-label') key[source] = label;
    else { key[source] = 'intro k'; q.ids.set('intro', { innerText: 'Your' }); q.ids.set('k', { innerText: label }); }
    key.value = 'NEVER-KEY'; q.run('fill', { password: 'vault-password' });
    assert.equal(key.value, 'NEVER-KEY'); assert.equal(q.fields[1].value, 'vault-password');
    await q.form.pending; assert.equal(q.run('spa').login.password, 'vault-password', source + label);
    const code = await ready(), k = code.fields[0]; k.name = label; k.labels = [{ innerText: label }]; code.fields[1].type = 'hidden';
    assert.equal(code.run('probe').code, false); assert.equal(code.run('code', { code: '123456' }).ok, false);
  }
  // #6: no attempt, cancellation, unrelated response, explicit errors and ambiguous disappearance.
  for (const mode of ['no-attempt', 'cancel', 'escape', 'analytics', 'error', 'ambiguous', 'failed', 'no-response', 'prevented-submit']) {
    const q = await ready();
    if (mode === 'prevented-submit') q.emit('submit', q.form, { defaultPrevented: true });
    else if (mode !== 'no-attempt') q.emit('click', q.form.button);
    if (mode === 'cancel') { q.form.button.innerText = 'Cancel'; q.emit('click', q.form.button); }
    if (mode === 'escape') q.emit('keydown', q.fields[1], { key: 'Escape' });
    if (mode !== 'prevented-submit') q.run('request', { ...request, url: mode === 'analytics' ? 'http://127.0.0.1:1234/analytics' : request.url });
    if (mode !== 'no-response') q.run('response', { ...request, statusCode: mode === 'failed' ? 401 : 200 });
    if (mode === 'error') { q.success(); q.error('Invalid credentials. Try again.'); }
    else if (mode === 'ambiguous') q.document.body.innerHTML = '<h1>Closed</h1>';
    else q.success();
    assert.equal(q.run('spa').login, null, mode);
    assert.equal(q.run('take').login, null, mode + ' cannot bypass response/outcome via navigation');
  }
  // Existing success text cannot turn a subsequently hidden sign-in dialog into a new success.
  {
    const q = await ready(); q.form.insertAdjacentHTML('afterend', '<a href="/logout">Sign out</a>');
    q.emit('click', q.form.button); q.run('request', request); q.run('response', request); q.form.hidden = true;
    assert.equal(q.run('spa').login, null);
  }
  {
    const q = await ready(); q.emit('submit', q.form, { defaultPrevented: false });
    assert.equal(q.run('take').login.password, 'account-password', 'real native submit retains navigation capture');
  }
  // #7: a different form (even one with new-password) cannot supply or alter this attempt.
  {
    const q = await ready(), signup = new q.Form();
    signup.innerHTML = '<label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password" autocomplete="new-password"></label>';
    signup.fields[0].value = 'other@example.test'; signup.fields[1].value = 'unrelated-new-password';
    q.emit('click', q.form.button); q.run('request', request); q.run('response', request); q.success();
    const login = q.run('spa').login; assert.equal(login.password, 'account-password'); assert.equal(login.username, 'owner@example.test');
    const change = await ready(); change.fields[1].autocomplete = 'new-password'; await change.click();
    assert.equal(change.run('spa').login, null, 'password change is not a sign-in attempt');
    // Generated password filled into a two-password signup form IS captured on native submit; without generation it is not.
    const gen = realm();
    gen.form.innerHTML = '<label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password" autocomplete="new-password"></label><label>Confirm <input name="confirm" type="password"></label>';
    gen.fields[0].value = 'new@example.test'; gen.fields[1].value = 'manual-pw'; gen.fields[2].value = 'manual-pw';
    gen.emit('submit', gen.form, { defaultPrevented: false });
    assert.equal(gen.run('take').login, null, 'non-generated signup form is not captured');
    const ownerMod = require('../owner-fill');
    gen.c.frames = []; gen.c.HTMLSelectElement = class {}; gen.c.HTMLTextAreaElement = class {};
    gen.document.activeElement = gen.fields[1];
    vm.runInContext(ownerMod._src('focus'), gen.c);
    const gf = vm.runInContext(ownerMod._src('fill', { generate: true, password: 'abc2de-fgh3jk-mnp4Qr' }), gen.c);
    assert.equal(gf.ok, true); assert.equal(gf.filled, 2);
    assert.equal(gen.fields[1].value, 'abc2de-fgh3jk-mnp4Qr'); assert.equal(gen.fields[2].value, 'abc2de-fgh3jk-mnp4Qr');
    gen.emit('submit', gen.form, { defaultPrevented: false });
    const captured = gen.run('take').login;
    assert.equal(captured?.username, 'new@example.test'); assert.equal(captured?.password, 'abc2de-fgh3jk-mnp4Qr');
  }
  // Real main-process request -> response -> timers -> formBack -> prompt/vault, with a fake clock for #8.
  const tabs = require('../tabs'), vault = require('../vault'), settings = require('../settings-store');
  const oldTabs = tabs.of, oldVault = vault.of, oldSettings = settings.of;
  const { EventEmitter } = require('node:events');
  const saved = [], asks = [], P = { id: 'spa-unit' };
  const nativeTimeout = global.setTimeout, nativeClear = global.clearTimeout;
  let now = 0, timers = new Set();
  const advance = async to => {
    while (true) {
      const timer = [...timers].filter(t => t.at <= to).sort((a, b) => a.at - b.at)[0]; if (!timer) break;
      now = timer.at; timers.delete(timer); await timer.fn(); for (let i = 0; i < 20; i++) await Promise.resolve();
    }
    now = to;
  };
  try {
    global.setTimeout = (fn, ms) => { const t = { fn, at: now + ms }; timers.add(t); return t; };
    global.clearTimeout = t => timers.delete(t);
    const q = await ready(), wc = new EventEmitter();
    Object.assign(wc, { mainFrame: { frameTreeNodeId: 7 }, isDestroyed: () => false, isLoading: () => false, getURL: () => q.location.href,
      executeJavaScriptInIsolatedWorld: async (_world, scripts) => vm.runInContext(scripts[0].code, q.c) });
    tabs.of = () => ({ wcOf: () => null, pageFor: () => null }); // §457: the profile's current window is another one
    const own = { wcOf: () => wc, pageFor: () => ({}) };
    vault.of = () => ({ ready: Promise.resolve(), listFor: () => [], save: async login => saved.push(login) });
    settings.of = () => ({ get: () => ({ enabled: true }) });
    assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../main.js'), 'utf8'), /autofill\.onNavigated\(id, url, P, m\);.*\n.*\n.*autofill\.onOwnerInput\(id, i, P, m\);/, 'main.js names the window of the tab');
    autofill.register({ prompt: async ask => { asks.push(ask); return 'save'; } }); autofill.onNavigated(71, wc.getURL(), P, own);
    const response = { ...request, webContents: wc, frame: wc.mainFrame, resourceType: 'xhr' };
    // Background response at 0; relevant response at 1450; UI at 1550. Background again must not cancel checks.
    await autofill.onResponse({ ...response, id: 99 }); await advance(1450);
    q.emit('click', q.form.button); autofill.onRequest(response); await autofill.onResponse(response);
    await autofill.onResponse({ ...response, id: 100 }); await advance(1550);
    assert.equal(saved.length, 0); q.success(); await advance(2400);
    assert.equal(saved.length, 1); assert.equal(saved[0].username, 'owner@example.test'); assert.equal(saved[0].password, 'account-password');
    assert.ok(!JSON.stringify(asks).includes('account-password'));
    await advance(3100);
    // A late explicit error also vetoes an already-promoted candidate during formBack's render wait.
    const lateError = await ready();
    wc.executeJavaScriptInIsolatedWorld = async (_w, scripts) => vm.runInContext(scripts[0].code, lateError.c);
    lateError.emit('click', lateError.form.button); autofill.onRequest(response); await autofill.onResponse(response);
    lateError.success(); await advance(3200); lateError.error('Invalid credentials. Try again.'); await advance(5000);
    assert.equal(saved.length, 1); assert.equal(asks.length, 1); assert.equal(timers.size, 0);
    // Exercise Electron's history-event routing too: no authenticated heading or control.
    const historyOnly = await ready();
    wc.getURL = () => historyOnly.location.href;
    wc.executeJavaScriptInIsolatedWorld = async (_w, scripts) => vm.runInContext(scripts[0].code, historyOnly.c);
    historyOnly.emit('click', historyOnly.form.button); autofill.onRequest(response); await autofill.onResponse(response);
    historyOnly.form.hidden = true; historyOnly.location.href = historyOnly.location.origin + '/home';
    wc.emit('did-navigate-in-page', {}, historyOnly.location.href, true); await advance(7000);
    assert.equal(saved.length, 2); assert.equal(asks.length, 2);
    assert.equal(saved[1].username, 'owner@example.test'); assert.equal(saved[1].password, 'account-password');
    // Failure completion invalidates a bound attempt, and iframe traffic never binds it.
    const failed = await ready(); wc.executeJavaScriptInIsolatedWorld = async (_w, scripts) => vm.runInContext(scripts[0].code, failed.c);
    failed.emit('click', failed.form.button); autofill.onRequest({ ...response, frame: { frameTreeNodeId: 8 } });
    await autofill.onResponse(response); assert.equal(timers.size, 0);
    autofill.onRequest(response); await autofill.onResponse({ ...response, statusCode: 401 }); failed.success();
    assert.equal(failed.run('spa').login, null); assert.equal(timers.size, 0);
    wc.emit('destroyed');
    const privateWC = new EventEmitter(); let privateReads = 0;
    Object.assign(privateWC, { getURL: () => q.location.href, isDestroyed: () => false, executeJavaScriptInIsolatedWorld: async () => { privateReads++; } });
    tabs.of = () => ({ wcOf: () => privateWC, pageFor: () => ({}) });
    autofill.onNavigated(72, q.location.href, { id: 'private', incognito: true }); autofill.onRequest({ ...response, webContents: privateWC });
    await autofill.onResponse({ ...response, webContents: privateWC }); assert.equal(privateReads, 0);
  } finally {
    global.setTimeout = nativeTimeout; global.clearTimeout = nativeClear;
    tabs.of = oldTabs; vault.of = oldVault; settings.of = oldSettings; autofill.register(null);
  }
  console.log('autofill-spa self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
