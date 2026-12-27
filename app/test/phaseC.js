// Plain Node: fake encryption/Touch ID/notifications, disposable profiles and a tiny DOM. Never Electron or Keychain.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const vault = require('../vault'), signin = require('../trusted-signin'), autofill = require('../autofill'), takeover = require('../takeover');
require('electron');
require.cache[require.resolve('electron')].exports = { safeStorage: {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async s => Buffer.from(Buffer.from(s).toString('base64')),
  decryptStringAsync: async b => ({ result: Buffer.from(b.toString(), 'base64').toString(), shouldReEncrypt: false })
}, systemPreferences: { canPromptTouchID() { a.fail('real Touch ID'); } } };
function pageResult(op, { action = 'https://account.test/submit', payment = false, override = null, code = null, swapAction = false, otpBeforePassword = false } = {}) {
  class Input {
    constructor(type, name) { this.type = type; this.name = name; this.id = name; this.labels = []; this.value = ''; this.style = {}; this.form = form; }
    getAttribute(k) { return k === 'autocomplete' && this.name === 'otp' ? 'one-time-code' : ''; }
    getClientRects() { return [1]; } compareDocumentPosition() { return 4; }
    focus() {} dispatchEvent() { if (swapAction && this.name === 'email') form.action = 'https://evil.test/submit'; } setAttribute(k, v) { this[k] = v; }
  }
  Object.defineProperty(Input.prototype, 'value', { get() { return this.v || ''; }, set(v) { this.v = v; }, configurable: true });
  const form = { action, requestSubmit() { this.submitted = true; }, querySelectorAll(sel) { return sel === '[formaction]' ? (override ? [{ formAction: override }] : []) : sel === 'input' ? fields : []; } };
  const fields = code ? [new Input('text', 'otp')] : [new Input('email', 'email'), new Input('password', 'password')];
  if (otpBeforePassword) { fields[0].type = 'text'; fields[0].name = fields[0].id = 'otp'; }
  if (payment) fields.push(new Input('text', 'cc-number'));
  const document = { querySelectorAll: sel => sel.includes('input') ? fields : [] };
  const result = vm.runInNewContext(autofill._src(op, { site: 'account.test', username: 'ann', password: 'private-password', ...(code ? { code, submit: true } : {}) }), {
    document, URL, location: new URL('https://account.test/login'), window: {}, HTMLInputElement: Input,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, Event: class {} });
  return { result: JSON.parse(JSON.stringify(result)), fields, form };
}
function verification({ frame, script, markup, otp = false, password = false, solved = false, disabled = false } = {}) {
  const form = { querySelectorAll: () => [{ disabled, getClientRects: () => [1] }] };
  const make = code => ({ name: code ? 'otp' : 'password', type: code ? 'text' : 'password', form, getClientRects: () => [1], getAttribute: () => '' });
  const field = make(otp), fields = [...(otp ? [field] : []), ...(password ? [otp ? make(false) : field] : [])];
  const document = {
    querySelector: () => password ? field : null,
    querySelectorAll: sel => sel === 'input' ? fields : sel === 'input,textarea' ? [...fields, ...(solved ? [{ name: 'g-recaptcha-response', value: 'private-response' }] : [])]
      : sel === 'iframe' ? (frame ? [{ src: frame, getClientRects: () => [1] }] : [])
      : sel === 'script[src]' ? (script ? [{ src: script }] : []) : markup ? [{ getClientRects: () => [1] }] : []
  };
  return JSON.parse(JSON.stringify(vm.runInNewContext(signin.source(), { document, getComputedStyle: () => ({ visibility: 'visible' }) })));
}
async function passkeyWrapper(privateWindow) {
  const timers = new Map(), notes = []; let seq = 0;
  const context = vm.createContext({ AbortController, AbortSignal, DOMException,
    setTimeout: fn => { const id = ++seq; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id),
    document: { createElement: () => ({ setAttribute() {}, style: {}, remove() {} }), documentElement: { append: note => notes.push(note.textContent) } } });
  vm.runInContext(`let calls=0; class CredentialsContainer { get(options) { calls++; return Promise.reject(new DOMException('native unavailable','NotAllowedError')); } create(options) { return this.get(options); } } const navigator={credentials:new CredentialsContainer()}; (${require('../preload-page').inPage})({privateWindow:${privateWindow}});`, context);
  await a.rejects(vm.runInContext('navigator.credentials.get({publicKey:{challenge:new Uint8Array([1])}})', context), e => e.name === 'NotAllowedError');
  a.equal(vm.runInContext('calls', context), privateWindow ? 0 : 1);
  a.deepEqual(notes, [], 'sites own their sign-in fallback; no injected toast');
}
(async () => {
  for (const frame of ['https://www.google.com/recaptcha/api2/anchor', 'https://newassets.hcaptcha.com/captcha', 'https://challenges.cloudflare.com/turnstile/v0', 'https://client-api.arkoselabs.com/fc/']) a.equal(verification({ frame }).kind, 'verification check');
  a.equal(verification({ script: 'https://www.google.com/recaptcha/api.js', password: true }).kind, 'verification check');
  a.equal(verification({ markup: true }).kind, 'verification check');
  a.equal(verification({ markup: true, solved: true }).kind, null);
  a.equal(verification({ otp: true, disabled: true }).submittable, false);
  a.equal(verification({ otp: true }).kind, 'one-time code');
  a.equal(verification({ otp: true, password: true }).kind, null, 'a code box inside a sign-in form is login(site)\'s, not a 2FA hold');
  a.ok(!JSON.stringify(verification({ solved: true })).includes('private-response'));
  await passkeyWrapper(false); await passkeyWrapper(true);
  a.deepEqual(require('../twofactor').menuItems(1, { isEditable: true, mediaType: 'image' }, { incognito: true }), []);
  a.deepEqual(require('../twofactor').menuItems(1, { isEditable: true, mediaType: 'image' }, { id: 'no-tab' }), [], 'no saved login on the page: no 2FA items');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-phasec-'));
  const P = { id: 'phasec-a', dir: root }, Q = { id: 'phasec-b', dir: path.join(root, 'b') };
  fs.mkdirSync(Q.dir);
  const handlers = {};
  vault.register({ isTest: true, handle: (name, fn, from) => { a.equal(from, 'settings'); handlers[name] = fn; } });
  const V = vault.of(P), B = vault.of(Q);
  const original = vault.of; vault.of = p => p.id === P.id ? V : B;
  let answer = false, prompts = 0;
  vault._setTouchId(async () => answer);
  try {
    await Promise.all([V.ready, B.ready]);
    const login = await V.save({ origin: 'https://account.test', username: 'ann', password: 'private-password' });
    a.equal(await signin.granted(P, 'https://account.test'), false);
    await a.rejects(V.allowAgent('account.test'), e => e.code === 'not-approved');
    a.equal(V.agentDecision('account.test'), null);
    answer = true; await V.allowAgent('account.test');
    a.equal(await signin.granted(P, 'https://account.test'), true);
    for (const site of ['www.account.test', 'sub.account.test', 'account.test:8443', 'account.test.evil.test']) a.equal(await signin.granted(P, site), false, site);
    a.equal(await signin.granted(Q, 'account.test'), false);
    a.equal(await signin.granted({ ...P, incognito: true }, 'account.test'), false);
    a.equal(await signin.granted(P, 'account.test', { unattended: true }), false);
    await V.allowAgent('account.test', true); a.equal(await signin.granted(P, 'account.test', { unattended: true }), true);
    await V.reload(); a.equal(V.agentDecision('account.test').away, true);
    await V.setTotp(login.id, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    a.match((await V.code(login.id)).code, /^\d{6}$/);
    const list = await handlers['vault:list']({}, { profile: P });
    a.equal(list.logins[0].hasTotp, true);
    a.ok(!JSON.stringify(list).includes('GEZD') && !JSON.stringify(list).includes('private-password'));
    a.ok(!fs.readFileSync(path.join(root, 'vault.bin'), 'utf8').includes('GEZD'));
    await V.save({ ...login, password: 'replacement-password' }); a.ok(await V.code(login.id), 'password updates retain TOTP');
    answer = false;
    a.equal((await handlers['vault:totp-view']({ id: login.id }, { profile: P })).error, 'not-approved');
    a.equal((await handlers['vault:grant']({ site: 'account.test', away: true }, { profile: { ...P, incognito: true } })).ok, false);
    await V.decision('account.test', false);
    a.equal((await handlers['vault:grant']({ site: 'account.test', away: true }, { profile: P })).error, 'not-found', 'settings cannot create a grant');
    // Offer once, including Not now, and never for a profile with no matching login.
    signin.register({ handle() {}, prompt: async req => { prompts++; a.equal(req.text, 'Let the agent sign in to account.test for you?'); return 'not-now'; } });
    await signin.offer({ profile: P, origin: 'https://account.test' }); a.equal(prompts, 0, 'revocation never reoffers');
    await signin.revoke(P, 'https://ungranted.test'); a.equal(V.agentDecision('ungranted.test'), null, 'revoking nothing records no decision');
    const second = await V.save({ origin: 'https://fresh.test', username: 'ann', password: 'p' });
    signin.register({ handle() {}, prompt: async () => { prompts++; return 'not-now'; } });
    vault._setTouchId(null); await signin.offer({ profile: P, origin: second.origin }); a.equal(prompts, 0, '§457: no card where Touch ID cannot answer it'); vault._setTouchId(async () => answer);
    await Promise.all([signin.offer({ profile: P, origin: second.origin }), signin.offer({ profile: P, origin: second.origin })]); a.equal(prompts, 1);
    a.equal(pageResult('fill').result.ok, true, JSON.stringify(pageResult('fill').result));
    for (const opt of [{ action: 'https://evil.test' }, { action: 'https://account.test:8443' }, { override: 'https://evil.test' }, { payment: true }]) {
      const r = pageResult('fill', opt); a.equal(r.result.ok, false); a.ok(r.fields.every(f => !f.value), 'no field receives a secret');
    }
    a.equal(pageResult('probe', { otpBeforePassword: true }).result.username, false, 'an OTP is never mistaken for a model-visible username');
    const swapped = pageResult('fill', { swapAction: true }); a.equal(swapped.result.ok, false); a.equal(swapped.fields[1].value, '', 'a username event cannot redirect the password fill');
    const code = pageResult('code', { code: '123456' }); a.equal(code.result.ok, true); a.equal(code.fields[0].value, '123456'); a.equal(code.fields[0].style.webkitTextSecurity, 'disc');
    a.ok(!JSON.stringify(code.result).includes('123456'));
    a.equal(pageResult('code', { code: '123456', action: 'https://evil.test' }).result.ok, false);
    // A granted fill rechecks revocation after the probe, before the password leaves main.
    answer = true; await V.allowAgent('account.test');
    let filled = false;
    const pg = { url: () => 'https://account.test/login', exec: async src => {
      if (src.includes(')("probe",')) { await V.decision('account.test', false); return { ok: true, password: true, username: true }; }
      filled = true; return { ok: true };
    } };
    a.equal((await autofill.login({ site: 'account.test', page: pg, profile: P, requireGrant: true })).ok, false); a.equal(filled, false);
    // Value-free handoff: one notice, click surfaces a ghost, Resume resolves, no screenshots or page reads.
    const notices = [], surfaced = [];
    class Notice extends EventEmitter { static isSupported() { return true; } constructor(options) { super(); this.options = options; notices.push(this); } show() {} close() { this.closed = true; } }
    takeover.register({ isTest: true, Notification: Notice, handle() {}, send() {}, sendTo() {}, win: () => ({ show() {}, focus() {} }) });
    takeover._setEnv({ ghostRefresh() {}, ghostOf: () => ({ surface: id => { surfaced.push(id); return { ok: true, tabId: 90 }; }, submerge() {} }) });
    const initialGate = () => true; let gate = initialGate;
    const page = { getGate: () => gate, setGate: fn => { gate = fn; }, id: 1, isGhost: true, url: () => 'https://account.test/login', exec() { a.fail('handoff snapshot'); } };
    const tk = takeover.task({ profile: P, tabs: () => [page], images: () => true });
    let kind = 'one-time code';
    const wait = tk.handoff(page, kind, async () => ({ kind, submittable: true }));
    a.equal(gate, null, 'the owner can navigate during verification');
    a.equal(takeover.list(P)[0].needs, 'Needs you'); a.equal(notices.length, 1);
    takeover.pause(P, { taskId: tk.id, mode: 'see' }); a.equal(tk.mode(), 'pause', 'verification cannot enable See recording');
    a.equal(notices[0].options.title, 'Epoch needs you on account.test: one-time code'); a.equal(notices[0].options.hasReply, true);
    // A notification reply fills only this page's code field on this host; the page answer is reduced to ok.
    const sent = []; page.exec = async src => { sent.push(src); return { ok: true, code: 'echo' }; };
    notices[0].emit('reply', {}, ' 123456 '); await new Promise(r => setImmediate(r));
    a.equal(sent.length, 1); a.ok(sent[0].includes(')("code",') && sent[0].includes('"123456"') && sent[0].includes('"site":"account.test"'));
    for (const bad of ['12', '123 456', '<b>1</b>']) a.deepEqual(await autofill.replyCode(page, 'https://account.test/login', bad), { ok: false });
    a.deepEqual(await autofill.replyCode(page, 'https://other.test/login', '123456'), { ok: false }, 'never another host');
    a.deepEqual(await autofill.replyCode(page, 'https://account.test/login', '123456'), { ok: true });
    a.equal(sent.length, 2); page.exec = () => a.fail('handoff snapshot');
    notices[0].emit('click'); a.deepEqual(surfaced, [1]);
    kind = null; await wait; a.equal(gate, initialGate, 'agent navigation permissions return at resume'); a.equal(tk.state(), 'running'); a.equal(notices[0].closed, true);
    const pending = tk.handoff(page, 'verification check', async () => ({ kind: 'verification check' }));
    await takeover.handBack(P, { taskId: tk.id }); await pending; a.equal(tk.state(), 'running');
    a.equal(await tk.handoff(page, 'verification check', async () => ({ kind: 'verification check' })), false, 'an encounter the owner resumed is not held again');
    a.equal(tk.state(), 'running');
    const stopped = tk.handoff(page, 'one-time code', async () => null); tk.end(); await a.rejects(stopped, e => e.code === 'stopped');
    // An ungranted login(site) hands a visible sign-in form to the owner; a page without one is not held.
    let pw = true; const formGate = () => true;
    const loginPage = { id: 2, isGhost: true, getGate: () => formGate, setGate() {}, url: () => pw ? 'https://account.test/login' : 'https://account.test/home',
      exec: async () => ({ epochVerification: true, kind: null, login: pw, submittable: true }) };
    const tk2 = takeover.task({ profile: P, tabs: () => [loginPage], images: () => true });
    const first = signin.ownerFirst(loginPage, tk2);
    await new Promise(r => setImmediate(r)); a.equal(tk2.state(), 'paused'); pw = false;
    a.equal(await first, true, 'the owner signed in by hand'); a.equal(tk2.state(), 'running');
    a.equal(await signin.ownerFirst(loginPage, tk2), false, 'no form, no hold'); tk2.end();
    answer = true; await V.allowAgent('account.test'); await V.remove(login.id); a.equal(V.agentDecision('account.test').allowed, false);
    console.log('phase C trust self-check ok');
  } finally { vault.of = original; vault._setTouchId(null); fs.rmSync(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
