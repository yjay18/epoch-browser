// Saved addresses and payment cards for the owner's own autofill (ARCHITECTURE.md 42): one safeStorage-encrypted file per
// base profile, like vault.bin. A card's full number reaches no renderer: settings and the suggestion list get the last 4
// digits and the expiry; owner-fill.js puts the number into the one page field the owner picked it for, after Touch ID.
// No CVV/CVC is ever stored. No AI, agent, MCP or plugin path requires this module. Main process; Electron is required
// inside functions. File: <profile>/autofill.bin. Self-check (fake safeStorage, temp dirs, no Keychain): node wallet.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { savePrivate, readSealed } = require('./store');
const profiles = require('./profiles');
const { isCard } = require('./vault'); // 13-19 digits passing Luhn

const FILE = 'autofill.bin'; // safeStorage-encrypted JSON: { v:1, addresses:[Address], cards:[Card] }
const MAX = 500;             // per list
const TEXT = ['label', 'name', 'organisation', 'city', 'region', 'postcode', 'country', 'phone', 'email'];
/** @typedef {{ id:string, label:string, name:string, organisation:string, street:string[], city:string, region:string, postcode:string, country:string, phone:string, email:string, at:number }} Address */
/** @typedef {{ id:string, name:string, number:string, expMonth:number, expYear:number, nickname:string, at:number }} Card  (number never leaves main) */

const safe = () => require('electron').safeStorage; // looked up per call, so the self-check can swap in a fake
const fail = (code, message) => Object.assign(new Error(message), { code });
const validId = id => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id);
const digits = s => String(s == null ? '' : s).replace(/[\s-]/g, '');
const last4 = c => c.number.slice(-4);

/** One line of text from an untrusted payload: '' when missing; throws on wrong type, control characters or length. */
function line(v, what, max = 200) {
  if (v == null) return '';
  if (typeof v !== 'string' || v.length > max || /[\0-\x1f\x7f]/.test(v)) throw fail('bad-input', `the ${what} is too long or has control characters`);
  return v.trim();
}

/** A validated address from settings or a save offer. Throws bad-input / refused. */
function cleanAddress(a = {}) {
  if (!a || typeof a !== 'object') throw fail('bad-input', 'that is not an address');
  const raw = Array.isArray(a.street) ? a.street : typeof a.street === 'string' ? a.street.split('\n') : a.street == null ? [] : null;
  if (!raw || raw.length > 3) throw fail('bad-input', 'the street takes at most 3 lines');
  const out = { street: raw.map(s => line(s, 'street')).filter(Boolean) };
  for (const k of TEXT) out[k] = line(a[k], k === 'postcode' ? 'postcode' : k);
  if (!out.name && !out.street.length && !out.email && !out.phone) throw fail('bad-input', 'add a name or a street');
  if ([...out.street, ...TEXT.map(k => out[k])].some(isCard)) throw fail('refused', 'an address never holds a card number');
  return out;
}

/** A validated card. number '' or missing with keepNumber: the saved one stays (an edit). Throws bad-input. */
function cleanCard(c = {}, keepNumber = null) {
  if (!c || typeof c !== 'object') throw fail('bad-input', 'that is not a card');
  const number = digits(c.number) || keepNumber || '';
  if (!isCard(number)) throw fail('bad-input', 'that card number is not valid');
  const m = Number(c.expMonth), y0 = Number(c.expYear), y = y0 < 100 ? 2000 + y0 : y0;
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) throw fail('bad-input', 'add the expiry month and year');
  return { name: line(c.name, 'name on card'), number, expMonth: m, expYear: y, nickname: line(c.nickname, 'nickname', 60) };
}

/** What a renderer may see of a card: never the number, only its last 4 digits. */
const publicCard = c => ({ id: c.id, name: c.name, nickname: c.nickname, last4: last4(c), expMonth: c.expMonth, expYear: c.expYear, at: c.at });
const publicAddress = a => ({ ...a, street: a.street.slice() });
// the same address: same first street line and postcode (or same name and email when there is no street), case and spacing aside
const squash = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const sameAddress = (a, b) => (a.street[0] || b.street[0] ? squash(a.street[0]) === squash(b.street[0]) && squash(a.postcode) === squash(b.postcode)
  : squash(a.name) === squash(b.name) && squash(a.email) === squash(b.email));

const okAddress = a => a && validId(a.id) && Array.isArray(a.street) && a.street.every(s => typeof s === 'string') && TEXT.every(k => typeof a[k] === 'string') && Number.isFinite(a.at);
const okCard = c => c && validId(c.id) && isCard(c.number) && Number.isInteger(c.expMonth) && Number.isInteger(c.expYear) &&
  typeof c.name === 'string' && typeof c.nickname === 'string' && Number.isFinite(c.at);

/**
 * One base profile's store: <c.userData>/autofill.bin, or memory only without a folder. Loading starts at once; wait for
 * `ready`. 'locked' (the Keychain would not decrypt it) keeps the file and refuses writes until it unlocks, as the vault.
 */
function create(c = {}) {
  const dir = c.userData || null;
  let data = { addresses: [], cards: [] };
  let state = 'ok';
  let settle;
  let ready = new Promise(resolve => { settle = resolve; });
  const transactionKey = dir || {};
  const serial = fn => require('./store-transaction').run(transactionKey, async () => { await ready; await unlocked(); return fn(); });

  async function load() {
    data = { addresses: [], cards: [] };
    try { if (dir) await read(); } finally { settle(); }
  }
  async function read() {
    const r = await readSealed(path.join(dir, FILE), safe());
    const foreign = r.state === 'ok' && Number(r.data?.v) > 1; // 155: a newer build's format is kept, never read as empty and overwritten
    state = r.state === 'locked' || foreign ? 'locked' : r.state === 'reset' ? 'reset' : 'ok';
    const o = r.state === 'ok' && !foreign ? r.data : {};
    data = { addresses: (Array.isArray(o.addresses) ? o.addresses : []).filter(okAddress).slice(0, MAX),
      cards: (Array.isArray(o.cards) ? o.cards : []).filter(okCard).slice(0, MAX) };
  }
  // Before any change: a store the Keychain would not unlock is read again; still locked -> nothing is written over it.
  async function unlocked() {
    if (state === 'locked') await read();
    if (state === 'locked') throw fail('locked', 'Autofill unavailable · nothing was saved');
  }
  async function write(next) {
    if (dir) {
      const file = path.join(dir, FILE);
      if (!next.addresses.length && !next.cards.length) fs.rmSync(file, { force: true });
      else {
        if (!await safe().isAsyncEncryptionAvailable()) throw fail('no-keychain', 'Protected storage unavailable');
        savePrivate(file, await safe().encryptStringAsync(JSON.stringify({ v: 1, ...next })));
      }
    }
    data = next;
  }
  const newest = list => list.slice().sort((a, b) => b.at - a.at);
  const id = () => crypto.randomBytes(8).toString('hex');

  /** Insert, or update by id; an address equal to a saved one updates it. -> publicAddress */
  function saveAddress(a) {
    return serial(async () => {
      const clean = cleanAddress(a), list = data.addresses.slice();
      const i = a.id != null ? list.findIndex(x => x.id === a.id) : list.findIndex(x => sameAddress(x, clean));
      if (a.id != null && i < 0) throw fail('not-found', 'that address is gone');
      if (i < 0 && list.length >= MAX) throw fail('refused', `at most ${MAX} addresses`);
      const row = { id: i < 0 ? id() : list[i].id, ...clean, at: Date.now() };
      if (i < 0) list.push(row); else list[i] = row;
      await write({ ...data, addresses: list });
      return publicAddress(row);
    });
  }
  /** Insert, or update by id (an empty number keeps the saved one); the same number updates that card. -> publicCard */
  function saveCard(cd) {
    return serial(async () => {
      const list = data.cards.slice(), byId = cd && cd.id != null ? list.findIndex(x => x.id === cd.id) : -1;
      if (cd && cd.id != null && byId < 0) throw fail('not-found', 'that card is gone');
      const clean = cleanCard(cd, byId >= 0 ? list[byId].number : null);
      const dup = list.findIndex(x => x.number === clean.number);
      if (byId >= 0 && dup >= 0 && dup !== byId) throw fail('bad-input', 'that card is already saved');
      const i = byId >= 0 ? byId : dup;
      if (i < 0 && list.length >= MAX) throw fail('refused', `at most ${MAX} cards`);
      const row = { id: i < 0 ? id() : list[i].id, ...clean, nickname: clean.nickname || (i >= 0 ? list[i].nickname : ''), at: Date.now() };
      if (i < 0) list.push(row); else list[i] = row;
      await write({ ...data, cards: list });
      return publicCard(row);
    });
  }
  // Import writes one encrypted batch; exact content duplicates do not replace owner edits.
  function importMany(kind, rows) {
    return serial(async () => {
      if (!['addresses', 'cards'].includes(kind)) throw fail('bad-input', 'unknown wallet category');
      const clean = kind === 'cards' ? cleanCard : cleanAddress, next = data[kind].slice();
      const content = row => JSON.stringify(clean(row));
      const seen = new Set(next.map(content)); let saved = 0, skipped = 0;
      for (let i = 0; i < rows.length; i++) {
        try {
          const row = clean(rows[i]), key = JSON.stringify(row);
          if (seen.has(key) || next.length >= MAX) skipped++;
          else { next.push({ id: id(), ...row, at: Date.now() }); seen.add(key); saved++; }
        } catch { skipped++; }
        if (i % 100 === 0) await new Promise(resolve => setImmediate(resolve));
      }
      if (saved) await write({ ...data, [kind]: next });
      return { saved, skipped };
    });
  }
  /** Delete an address or card by id. -> true if it was there. */
  function remove(rid) {
    return serial(async () => {
      const next = { addresses: data.addresses.filter(x => x.id !== rid), cards: data.cards.filter(x => x.id !== rid) };
      if (next.addresses.length === data.addresses.length && next.cards.length === data.cards.length) return false;
      await write(next);
      return true;
    });
  }
  /** A saved card with its number, to MAIN ONLY (owner-fill's fill after Touch ID). Never put it in a Result or a log. */
  const cardSecret = rid => { const x = data.cards.find(k => k.id === rid); return x ? { ...x } : null; };

  const inst = {
    get ready() { return ready; },
    addresses: () => newest(data.addresses).map(publicAddress),
    cards: () => newest(data.cards).map(publicCard),
    address: rid => { const x = data.addresses.find(a => a.id === rid); return x ? publicAddress(x) : null; },
    hasAddress: a => { try { const x = cleanAddress(a); return data.addresses.some(y => sameAddress(y, x)); } catch { return false; } },
    hasCard: n => data.cards.some(k => k.number === digits(n)),
    saveAddress, saveCard, importMany, remove, cardSecret,
    status: () => state,
    reload: () => serial(() => { ready = new Promise(resolve => { settle = resolve; }); return load().then(() => ready); }),
    dispose() {}
  };
  load();
  return inst;
}

const of = profiles.scoped(create, { incognito: 'base' }); // incognito fills from its parent's; never saves (offerSave)

// ---------------------------------------------------------------------------------------------
// Save offer: after the owner submits a form with a new address or card (autofill.js captures it in world 1003)

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const secure = origin => { try { const u = new URL(origin); return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)); } catch { return false; } };
let ctx = null;
const offering = new Set(); // tab ids with a card waiting
const pctx = P => (ctx && P && typeof ctx.forProfile === 'function' ? ctx.forProfile(P) : ctx);

/**
 * A submitted form's capture: { origin, card?: {name, number, expMonth, expYear}, address?: Address fields }. Offers a
 * card first, then the address, each once, through the shared prompt card. Never in incognito, never for one already
 * saved, never a card from a page that is not https. The capture never holds a CVV (owner-fill's capture skips cc-csc)
 * and anything else in it is dropped here. Never rejects. -> what happened to each, for tests
 */
async function offerSave({ tabId, form, profile } = {}) {
  const P = profile, pc = pctx(P), out = [];
  if (!P || P.incognito || !pc || !form || typeof form !== 'object' || typeof form.origin !== 'string' || offering.has(tabId)) return out;
  const w = of(P);
  await w.ready;
  let site = '';
  try { site = new URL(form.origin).host; } catch { return out; }
  offering.add(tabId);
  try {
    const ask = async (text, save) => {
      const choice = await pc.prompt({ kind: 'autofill', origin: site, text, choices: [{ id: 'save', label: 'Save' }, { id: 'not-now', label: 'Not now' }], safe: 'not-now' });
      if (choice !== 'save') return 'dismissed';
      try { await save(); return 'saved'; } catch (e) {
        // §457: every failure is told, as for a login
        pc.notify?.({ title: 'Epoch · autofill', body: 'Not saved · ' + (['refused', 'bad-input', 'not-found'].includes(e?.code) ? e.message : e?.code === 'ENOSPC' ? 'the disk is full' : 'autofill unavailable') });
        return 'failed';
      }
    };
    if (form.card && typeof form.card === 'object') {
      let card = null;
      try { card = cleanCard({ name: form.card.name, number: form.card.number, expMonth: form.card.expMonth, expYear: form.card.expYear }); } catch {}
      out.push(!card ? 'skipped' : !secure(form.origin) ? 'insecure' : w.hasCard(card.number) ? 'same'
        : await ask(`Save card ending ${last4(card)}?`, () => w.saveCard(card)));
    }
    if (form.address && typeof form.address === 'object') {
      let a = null;
      try { a = cleanAddress(form.address); } catch {}
      out.push(!a || !a.street.length ? 'skipped' : w.hasAddress(a) ? 'same' : await ask('Save this address?', () => w.saveAddress(a)));
    }
  } finally { offering.delete(tabId); }
  return out;
}

/**
 * wallet:list {} -> { addresses, cards (last 4 only) }, wallet:save-address {address}, wallet:save-card {card} (number
 * optional on an edit: the saved one stays), wallet:delete {id}. Settings only, each on the sender's profile's store.
 */
function register(c) {
  ctx = c;
  const BAD = { ok: false, error: 'bad-input' };
  const status = w => (w.status() !== 'ok' ? { [w.status()]: true } : {});
  c.handle('wallet:list', async (_p, { profile } = {}) => {
    const w = of(profile);
    await w.ready;
    return { ok: true, addresses: w.addresses(), cards: w.cards(), ...status(w) };
  }, 'settings');
  c.handle('wallet:save-address', async ({ address }, { profile } = {}) => {
    if (!address || typeof address !== 'object' || (address.id != null && !validId(address.id))) return BAD;
    const w = of(profile);
    await w.ready;
    return { ok: true, address: await w.saveAddress(address) };
  }, 'settings');
  c.handle('wallet:save-card', async ({ card }, { profile } = {}) => {
    if (!card || typeof card !== 'object' || (card.id != null && !validId(card.id))) return BAD;
    const w = of(profile);
    await w.ready;
    return { ok: true, card: await w.saveCard(card) };
  }, 'settings');
  c.handle('wallet:delete', async ({ id }, { profile } = {}) => {
    if (!validId(id)) return BAD;
    const w = of(profile);
    await w.ready;
    return (await w.remove(id)) ? { ok: true } : { ok: false, error: 'not-found' };
  }, 'settings');
}

module.exports = { of, create, cleanAddress, cleanCard, publicCard, offerSave, register, FILE };

// ---------------------------------------------------------------------------------------------
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  let deny = false;
  const fake = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async s => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decryptStringAsync: async b => {
      const s = b.toString();
      if (deny || !s.startsWith('ENC:')) throw new Error('bad');
      return { result: Buffer.from(s.slice(4), 'base64').toString(), shouldReEncrypt: false };
    }
  };
  require('electron');
  require.cache[require.resolve('electron')].exports = { safeStorage: fake };

  // validation: Luhn, expiry, no card numbers in addresses, nothing but the known fields kept
  assert.throws(() => cleanCard({ number: '4242 4242 4242 4241', expMonth: 4, expYear: 2030 }), e => e.code === 'bad-input');
  assert.throws(() => cleanCard({ number: '4242424242424242', expMonth: 13, expYear: 2030 }), e => e.code === 'bad-input');
  assert.throws(() => cleanCard({ number: '4242424242424242' }), e => e.code === 'bad-input', 'an expiry is required');
  const cc = cleanCard({ number: '4242-4242 4242 4242', expMonth: '4', expYear: '30', name: ' Ann Lee ', cvc: '123', csc: '123' });
  assert.deepEqual(cc, { name: 'Ann Lee', number: '4242424242424242', expMonth: 4, expYear: 2030, nickname: '' }, 'a CVV is never kept');
  assert.throws(() => cleanAddress({ name: 'A', street: ['4111 1111 1111 1111'] }), e => e.code === 'refused');
  assert.throws(() => cleanAddress({}), e => e.code === 'bad-input');
  assert.throws(() => cleanAddress({ name: 'A', street: ['a', 'b', 'c', 'd'] }), e => e.code === 'bad-input');
  assert.throws(() => cleanAddress({ name: 'A\u0007' }), e => e.code === 'bad-input');
  assert.deepEqual(cleanAddress({ name: 'Ann', street: '1 High St\n\nFlat 2', city: 'Leeds', extra: 'dropped' }).street, ['1 High St', 'Flat 2']);
  assert.ok(!('extra' in cleanAddress({ name: 'Ann', extra: 'x' })));
  const pub = publicCard({ id: 'aaaaaaaaaaaaaaaa', ...cc, at: 1 });
  assert.deepEqual(Object.keys(pub).sort(), ['at', 'expMonth', 'expYear', 'id', 'last4', 'name', 'nickname']);
  assert.ok(!JSON.stringify(pub).includes('4242424242424242') && pub.last4 === '4242');

  // agents never touch saved cards or addresses: no AI, agent, MCP or plugin module requires this store or the owner fill
  for (const f of ['agent.js', 'skills.js', 'mcp-server.js', 'ghost.js', 'plugin-host.js', 'plugins.js', 'chat-store.js', 'page-context.js', 'takeover.js', 'lab.js', 'bin/epoch-mcp.js']) {
    const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.ok(!/require\(['"]\.\.?\/(wallet|owner-fill)['"]\)/.test(src), f + ' must not reach saved cards or addresses');
  }

  (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-wallet-'));
    const PA = { id: 'a', dir: tmp }, PB = { id: 'b', dir: path.join(tmp, 'B') }, PI = { id: 'i', incognito: true, parent: PA };
    fs.mkdirSync(PB.dir);
    try {
      const h = {};
      const asked = [];
      let answer = 'save', say;
      register({ handle: (ch, fn, from) => { assert.equal(from, 'settings', ch + ' is settings-only'); h[ch] = fn; },
        forProfile: P => ({ prompt: async req => { asked.push({ ...req, to: P.id }); return answer; }, notify: n => say?.(n) }) });
      const call = (ch, p, P = PA) => h[ch](p, { profile: P });
      const A = of(PA);
      await A.ready;
      const NUM = '4242424242424242';
      let r = await call('wallet:save-card', { card: { number: '4242 4242 4242 4242', expMonth: 4, expYear: 2030, name: 'Ann Lee', nickname: 'Work', cvc: '987' } });
      assert.ok(r.ok && r.card.last4 === '4242' && !JSON.stringify(r).includes(NUM), 'settings gets the last 4 only');
      const file = path.join(tmp, FILE);
      const sealed = fs.readFileSync(file);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.ok(!sealed.includes(NUM) && !sealed.includes('Ann Lee'), 'autofill.bin is encrypted');
      const storedCard = JSON.parse(Buffer.from(sealed.toString().slice(4), 'base64').toString()).cards[0];
      const { id: storedId, at: storedAt, ...storedFields } = storedCard;
      assert.equal(storedId, r.card.id); assert.ok(Number.isFinite(storedAt));
      assert.deepEqual(storedFields, { number: NUM, expMonth: 4, expYear: 2030, name: 'Ann Lee', nickname: 'Work' }, 'only the allowed card fields are stored, never a CVV');
      const cid = r.card.id;
      // an edit without a number keeps it; a new number replaces it; the same number elsewhere is refused
      r = await call('wallet:save-card', { card: { id: cid, expMonth: 5, expYear: 2031, name: 'Ann B Lee', number: '' } });
      assert.ok(r.ok && r.card.expMonth === 5 && r.card.nickname === 'Work' && A.cardSecret(cid).number === NUM);
      r = await call('wallet:save-card', { card: { id: cid, number: '5555 5555 5555 4444', expMonth: 5, expYear: 2031 } });
      assert.ok(r.ok && r.card.last4 === '4444' && A.cardSecret(cid).number === '5555555555554444');
      await call('wallet:save-card', { card: { number: NUM, expMonth: 1, expYear: 2029 } });
      await assert.rejects(call('wallet:save-card', { card: { id: cid, number: NUM, expMonth: 1, expYear: 2029 } }), e => e.code === 'bad-input');
      assert.deepEqual(await call('wallet:save-card', { card: 'x' }), { ok: false, error: 'bad-input' });
      // addresses: save, the same one updates, edit by id, list, delete
      r = await call('wallet:save-address', { address: { label: 'Home', name: 'Ann Lee', street: ['1 High St', 'Flat 2'], city: 'Leeds', postcode: 'LS1 1AA', country: 'GB' } });
      const aid = r.address.id;
      r = await call('wallet:save-address', { address: { name: 'Ann Lee', street: ['1 high st.'], city: 'Leeds', postcode: 'ls11aa' } });
      assert.equal(r.address.id, aid, 'the same street and postcode updates');
      r = await call('wallet:save-address', { address: { id: aid, name: 'Ann Lee', street: ['2 High St'], postcode: 'LS1 1AA', phone: '+44 1' } });
      assert.equal(A.addresses().length, 1);
      const list = await call('wallet:list', {});
      assert.ok(list.ok && list.cards.length === 2 && list.addresses.length === 1 && !JSON.stringify(list).includes(NUM) && !JSON.stringify(list).includes('5555555555554444'));
      // reload reads it all back
      await A.reload();
      assert.equal(A.cards().length, 2); assert.equal(A.addresses()[0].street[0], '2 High St');
      // save offers: a new card, then a new address; one already saved is never offered; never in incognito; never http
      asked.length = 0;
      let o = await offerSave({ tabId: 1, profile: PA, form: { origin: 'https://shop.test', card: { number: '378282246310005', expMonth: 12, expYear: 2032, name: 'Ann', cvc: '1234' },
        address: { name: 'Bo', street: ['9 Low Rd'], city: 'York', postcode: 'YO1' } } });
      assert.deepEqual(o, ['saved', 'saved']);
      assert.deepEqual(asked.map(a => a.text), ['Save card ending 0005?', 'Save this address?']);
      assert.ok(asked.every(a => a.kind === 'autofill' && a.origin === 'shop.test' && a.safe === 'not-now' && a.to === 'a'));
      assert.ok(!JSON.stringify(asked).includes('378282246310005'), 'the card never shows the number');
      assert.deepEqual(Object.keys(A.cardSecret(A.cards().find(k => k.last4 === '0005').id)).sort(), ['at', 'expMonth', 'expYear', 'id', 'name', 'nickname', 'number']);
      asked.length = 0;
      o = await offerSave({ tabId: 1, profile: PA, form: { origin: 'https://shop.test', card: { number: '3782 822463 10005', expMonth: 12, expYear: 2032 }, address: { street: ['9 low rd'], postcode: 'yo1' } } });
      assert.deepEqual(o, ['same', 'same']); assert.equal(asked.length, 0);
      o = await offerSave({ tabId: 1, profile: PA, form: { origin: 'http://shop.test', card: { number: '6011111111111117', expMonth: 1, expYear: 2030 } } });
      assert.deepEqual(o, ['insecure']);
      o = await offerSave({ tabId: 1, profile: PI, form: { origin: 'https://shop.test', card: { number: '6011111111111117', expMonth: 1, expYear: 2030 } } });
      assert.deepEqual(o, []); assert.equal(asked.length, 0, 'incognito never offers');
      { // §457: one that may not be written, or meets a full disk, is told and never called saved
        const store = require('./store'), kept = fs.readFileSync(file), err = process.stderr.write, sealing = safe().encryptStringAsync, told = [], mid = { origin: 'https://shop.test', address: { street: ['3 Mid Way'], city: 'Hull' } };
        say = n => told.push(n.body); store.leaveAlone(file); process.stderr.write = () => true;
        try { assert.deepEqual(await offerSave({ tabId: 1, profile: PA, form: mid }), ['failed']); } finally { process.stderr.write = err; }
        await A.reload(); safe().encryptStringAsync = async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };
        try { assert.deepEqual(await offerSave({ tabId: 1, profile: PA, form: mid }), ['failed']); } finally { safe().encryptStringAsync = sealing; say = undefined; }
        assert.deepEqual(told, ['Not saved · autofill unavailable', 'Not saved · the disk is full']); assert.equal(A.addresses().length, 2); assert.deepEqual(fs.readFileSync(file), kept); asked.length = 0;
      }
      answer = 'not-now';
      o = await offerSave({ tabId: 1, profile: PA, form: { origin: 'https://shop.test', address: { street: ['3 Mid Way'], city: 'Hull' } } });
      assert.deepEqual(o, ['dismissed']); assert.equal(A.addresses().length, 2);
      // incognito reads its parent's saved entries (it may fill them)
      assert.equal(of(PI).cards().length, 3);
      // two profiles: B's store is its own file
      const B = of(PB);
      await B.ready;
      assert.equal(B.cards().length, 0);
      assert.deepEqual(await call('wallet:delete', { id: cid }, PB), { ok: false, error: 'not-found' });
      assert.equal(B.cardSecret(cid), null);
      // a Keychain "Deny": nothing shown, the file kept, no save replaces it
      const before = fs.readFileSync(file);
      deny = true;
      await A.reload();
      assert.equal(A.status(), 'locked'); assert.equal(A.cards().length, 0);
      assert.equal((await call('wallet:list', {})).locked, true);
      await assert.rejects(A.saveAddress({ name: 'X' }), e => e.code === 'locked');
      assert.deepEqual(fs.readFileSync(file), before);
      deny = false;
      await A.saveAddress({ name: 'X', email: 'x@x.test' });
      assert.equal(A.cards().length, 3, 'unlocked later: the old entries were kept');
      // 155: a file in another build's format is locked, never read as empty and replaced
      const good = fs.readFileSync(file), newer = Buffer.from('ENC:' + Buffer.from(JSON.stringify({ v: 2, cards: [] })).toString('base64'));
      fs.writeFileSync(file, newer); await A.reload();
      assert.equal(A.status(), 'locked'); await assert.rejects(A.saveAddress({ name: 'Y' }), e => e.code === 'locked');
      assert.deepEqual(fs.readFileSync(file), newer); fs.writeFileSync(file, good); await A.reload(); assert.equal(A.cards().length, 3);
      // delete everything: the file goes
      for (const x of [...A.cards(), ...A.addresses()]) assert.deepEqual(await call('wallet:delete', { id: x.id }), { ok: true });
      assert.ok(!fs.existsSync(file));
      assert.deepEqual(await call('wallet:delete', { id: 'nope' }), { ok: false, error: 'bad-input' });
      console.log('wallet self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
