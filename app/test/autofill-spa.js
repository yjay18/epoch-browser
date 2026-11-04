// Execute the production isolated-world hook/fill and the browser fixture handler in a small DOM. No Electron.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const autofill = require('../autofill'), { EMAIL, DETAILS, start } = require('./fixtures/spa-signin');
function realm(query = '') {
  const listeners = new Map();
  const window = { addEventListener: (t, fn) => listeners.set(t, [...listeners.get(t) || [], fn]) };
  const emit = (t, target) => { for (const fn of listeners.get(t) || []) fn({ target }); };
  let fields = [], button, connected = true;
  const location = new URL('http://127.0.0.1:1234/spa/signin' + query);
  class Input {
    constructor(attrs, label) {
      Object.assign(this, { type: 'text', name: '', id: '', value: '', labels: [{ innerText: label }], form });
      for (const [, k, v] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) this[k] = v;
    }
    getAttribute(k) { return this[k] || ''; }
    getClientRects() { return this.isConnected && !form.hidden ? [1] : []; }
    get isConnected() { return connected && fields.includes(this); }
    compareDocumentPosition(other) { return fields.indexOf(this) < fields.indexOf(other) ? 4 : 2; }
    focus() {} dispatchEvent(e) { emit(e.type, this); }
  }
  Object.defineProperty(Input.prototype, 'value', { get() { return this.v || ''; }, set(v) { this.v = v; } });
  class Form {
    constructor() { this.action = location.href; }
    set innerHTML(html) {
      fields = [...html.matchAll(/<label>([^<]*) <input ([^>]+)>/g)].map(([, label, attrs]) => new Input(attrs, label));
      button = { type: 'button', innerText: 'Continue', form: this, getClientRects: () => [1], click() { emit('click', button); return this.onclick?.(); } };
    }
    querySelectorAll(s) { return s === 'input' || s === 'input, select' ? fields : s.includes('button') ? [button] : []; }
  }
  const form = new Form(); form.innerHTML = EMAIL;
  const document = {
    addEventListener() {}, querySelectorAll: s => form.querySelectorAll(s),
    querySelector: s => s === 'form' ? form : s === 'button' ? button : fields.find(el => s === `[name=${el.name}]`),
    body: { set innerHTML(_html) { connected = false; fields = []; } }
  };
  let network = null;
  const c = vm.createContext({ window, document, location, URL, HTMLInputElement: Input, HTMLFormElement: Form,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, Event: class { constructor(type) { this.type = type; } },
    setTimeout, getComputedStyle: () => ({ visibility: form.invisible ? 'hidden' : 'visible' }),
    history: { pushState(_s, _t, path) { location.href = new URL(path, location).href; } },
    fetch: async () => { network = { resourceType: 'xhr', statusCode: query.includes('reject') ? 401 : 200 }; return { ok: network.statusCode === 200 }; }
  });
  const run = (op, args) => vm.runInContext(autofill._src(op, { site: location.host, ...args }), c);
  run('hook', { nonce: 'fixture' }); vm.runInContext(`(${start})(${JSON.stringify(DETAILS)})`, c);
  return { run, form, c, emit, location, document, get fields() { return fields; }, get network() { return network; },
    click: () => button.click(), put(name, value) { const el = fields.find(el => el.name === name); el.value = value; emit('input', el); } };
}
(async () => {
  for (const query of ['', '?hide', '?history', '?reject', '?keep']) {
    const r = realm(query);
    r.put('email', 'owner@example.test'); await r.click();
    r.put('secret-key', 'A3-NEVER-SAVE-THIS'); r.put('password', 'account-password');
    await r.click();
    assert.ok(r.network);
    const got = r.run(r.network.statusCode === 200 ? 'spa' : 'take');
    if (/reject|keep/.test(query)) assert.equal(got.login, null, 'rejection or still-visible form never saves');
    else {
      assert.equal(got.login.username, 'owner@example.test'); assert.equal(got.login.password, 'account-password');
      assert.ok(!JSON.stringify(got).includes('A3-NEVER-SAVE-THIS')); assert.equal(r.run('spa').login, null, 'consumed once');
    }
  }
  const waiting = realm('?delay');
  const advancing = waiting.click();
  assert.equal(waiting.fields[0].name, 'email'); await advancing;
  assert.equal(waiting.fields[0].name, 'secret-key');
  const disabled = realm(); disabled.put('email', 'a@b.test'); await disabled.click(); disabled.put('password', 'stay-visible');
  disabled.fields[1].disabled = true; assert.equal(disabled.run('spa').login, null, 'disabling a form is not disappearance');
  assert.equal(disabled.run('probe').passwordVisible, true);
  const r = realm();
  assert.equal(r.run('probe').username, true);
  r.run('fill', { username: 'saved@example.test' }); // fills email and advances to the later password step
  assert.equal(r.fields[0].name, 'secret-key');
  r.fields[0].value = 'OWNER-KEY';
  const got = r.run('fill', { username: 'saved@example.test', password: 'saved-password' });
  assert.equal(got.ok, true); assert.equal(r.fields[0].value, 'OWNER-KEY'); assert.equal(r.fields[1].value, 'saved-password');
  for (const label of ['Secret Key', 'Account Key', 'secret_key', 'accountKey']) {
    const q = realm(); q.run('fill', { username: 'a@b.test' });
    q.fields[0].name = label; q.fields[0].autocomplete = 'one-time-code'; q.fields[0].labels[0].innerText = label;
    q.fields[1].type = 'hidden';
    assert.equal(q.run('probe').password, false, label);
    assert.equal(q.run('probe').code, false, label);
    assert.equal(q.run('code', { code: '123456' }).ok, false, 'a Secret Key is not an OTP target');
    assert.equal(q.run('fill', { password: 'do-not-fill' }).ok, false);
    q.put(label, 'never-save'); q.document.body.innerHTML = ''; assert.equal(q.run('spa').login, null);
    assert.ok(autofill.isSensitiveField({ type: 'text', names: [label] }));
    assert.equal(require('../owner-fill').fieldKind({ type: 'text', autocomplete: 'email', names: [label] }), '');
  }
  // Drive the main-process response hook through its real take/formBack/prompt/save path.
  const tabs = require('../tabs'), vault = require('../vault'), settings = require('../settings-store');
  const oldTabs = tabs.of, oldVault = vault.of, oldSettings = settings.of;
  const { EventEmitter } = require('node:events');
  const saved = [], asks = [], P = { id: 'spa-unit' };
  try {
    const q = realm(), wc = new EventEmitter(); let reads = 0;
    Object.assign(wc, { mainFrame: { frameTreeNodeId: 7 }, isDestroyed: () => false, isLoading: () => false,
      getURL: () => q.location.href,
      executeJavaScriptInIsolatedWorld: async (_world, scripts) => { reads++; return vm.runInContext(scripts[0].code, q.c); } });
    tabs.of = () => ({ wcOf: () => wc, pageFor: () => ({}) });
    vault.of = () => ({ ready: Promise.resolve(), listFor: () => [], save: async login => saved.push(login) });
    settings.of = () => ({ get: () => ({ enabled: true }) });
    autofill.register({ prompt: async ask => { asks.push(ask); return 'save'; } });
    autofill.onNavigated(71, wc.getURL(), P);
    q.put('email', 'owner@example.test'); await q.click();
    q.put('secret-key', 'A3-NEVER-SAVE-THIS'); q.put('password', 'account-password'); await q.click();
    const response = { webContents: wc, frame: wc.mainFrame, resourceType: 'xhr', statusCode: 200 };
    const before = reads;
    autofill.onResponse({ ...response, statusCode: 401 });
    autofill.onResponse({ ...response, frame: { frameTreeNodeId: 8 } });
    autofill.onResponse({ ...response, resourceType: 'script' });
    await new Promise(r => setTimeout(r, 150)); assert.equal(reads, before);
    autofill.onResponse(response);
    for (let i = 0; i < 30 && !saved.length; i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(saved.length, 1); assert.equal(saved[0].username, 'owner@example.test');
    assert.equal(saved[0].password, 'account-password');
    assert.ok(!JSON.stringify(asks).includes('account-password') && !JSON.stringify(saved).includes('A3-NEVER-SAVE-THIS'));
    wc.emit('destroyed');
    const privateWC = new EventEmitter(); let privateReads = 0;
    Object.assign(privateWC, { getURL: () => q.location.href, isDestroyed: () => false,
      executeJavaScriptInIsolatedWorld: async () => { privateReads++; } });
    tabs.of = () => ({ wcOf: () => privateWC, pageFor: () => ({}) });
    autofill.onNavigated(72, q.location.href, { id: 'private', incognito: true });
    autofill.onResponse({ ...response, webContents: privateWC });
    assert.equal(privateReads, 0); assert.equal(saved.length, 1);
  } finally {
    tabs.of = oldTabs; vault.of = oldVault; settings.of = oldSettings; autofill.register(null);
  }
  // The main-process success filter ignores rejected/subframe requests and private/unregistered tabs.
  autofill.onResponse({ webContents: {}, resourceType: 'xhr', statusCode: 200 });
  console.log('autofill-spa self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
