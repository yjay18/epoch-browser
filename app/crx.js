// Chrome Web Store packages (CRX3): download, signature check, a safe unzip, the store's update check. No Electron, no
// dependency. Area: extensions-plugins. Contract: ARCHITECTURE.md 31. electron-chrome-web-store was not taken: its unzipper
// (adm-zip) has unfixed advisories, one an arbitrary file write through symlinks, and it gives the store's page IPC.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ID_RE = /^[a-p]{32}$/;
const MAX_CRX = 64 * 1024 * 1024;       // download cap
const MAX_FILES = 20000, MAX_UNPACKED = 256 * 1024 * 1024;
const STORE = 'https://clients2.google.com/service/update2/crx';
const chromeVersion = () => process.versions.chrome || '140.0.0.0';

/** The extension id of a public key (DER SubjectPublicKeyInfo): the first 16 bytes of its SHA-256, hex digits as a-p. */
const idOfKey = der => [...crypto.createHash('sha256').update(der).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
const idOfBytes = b => [...Buffer.from(b).toString('hex')].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');

/** The store's own address for an extension's detail page: chromewebstore.google.com/detail/<slug>/<id> (or /detail/<id>). */
function storeIdOf(url) {
  let u; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'chromewebstore.google.com') return null;
  const p = u.pathname.split('/').filter(Boolean);
  if (p[0] !== 'detail') return null;
  const id = p.length >= 3 ? p[2] : p[1];
  return ID_RE.test(id || '') ? id : null;
}

const q = x => encodeURIComponent(x);
/** The package itself (Google redirects to its CDN). */
const crxUrl = id => `${STORE}?response=redirect&acceptformat=crx3&prodversion=${chromeVersion()}&x=${q(`id=${id}&installsource=ondemand&uc`)}`;
/** The update check for one installed version: gupdate XML with an <updatecheck codebase version status/>. */
const updateUrl = (id, version) => `${STORE}?response=updatecheck&acceptformat=crx3&prodversion=${chromeVersion()}&x=${q(`id=${id}&v=${version}&uc`)}`;

/** gupdate XML -> {version, url} when the store offers a newer package, else null. */
function parseUpdate(xml, id) {
  const app = new RegExp(`<app[^>]*appid="${id}"[^>]*>([\\s\\S]*?)</app>`).exec(String(xml || ''));
  const uc = app && /<updatecheck\b([^>]*)\/?>/.exec(app[1]);
  if (!uc) return null;
  const attr = n => (new RegExp(`\\b${n}="([^"]*)"`).exec(uc[1]) || [])[1];
  if (attr('status') !== 'ok' || !attr('codebase') || !attr('version')) return null;
  return { version: attr('version'), url: attr('codebase').replace(/&amp;/g, '&') };
}
/** a > b for dotted versions (Chrome's rule: up to four numbers). */
function newer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 4; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}

// ---- protobuf, only what a CRX3 header holds ----
function fields(buf) {
  const out = []; let i = 0;
  const varint = () => { let v = 0, s = 0, b; do { if (i >= buf.length) throw new Error('bad header'); b = buf[i++]; v += (b & 127) * 2 ** s; s += 7; } while (b & 128 && s < 64); return v; };
  while (i < buf.length) {
    const key = varint(), field = Math.floor(key / 8), type = key % 8;
    if (type === 2) { const n = varint(); if (i + n > buf.length) throw new Error('bad header'); out.push([field, buf.subarray(i, i + n)]); i += n; }
    else if (type === 0) varint();
    else throw new Error('bad header');
  }
  return out;
}

/**
 * A CRX3 file -> {id, key (base64 DER), zip}. The header must name an id, and a key that hashes to it must have signed
 * the header and the archive (RSA or ECDSA, SHA-256), the way Chrome checks a package. Throws on anything else.
 */
function parse(buf) {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'Cr24') throw new Error('not a Chrome extension package');
  if (buf.readUInt32LE(4) !== 3) throw new Error('only CRX3 packages are supported');
  const hl = buf.readUInt32LE(8);
  if (12 + hl > buf.length) throw new Error('bad header');
  const header = fields(buf.subarray(12, 12 + hl)), zip = buf.subarray(12 + hl);
  const signed = (header.find(([f]) => f === 10000) || [])[1];
  const crxId = signed && (fields(signed).find(([f]) => f === 1) || [])[1];
  if (!crxId || crxId.length !== 16) throw new Error('bad header');
  const id = idOfBytes(crxId);
  const len = Buffer.alloc(4); len.writeUInt32LE(signed.length);
  const data = Buffer.concat([Buffer.from('CRX3 SignedData\x00', 'latin1'), len, signed, zip]);
  for (const [f, proof] of header) {
    if (f !== 2 && f !== 3) continue;
    const parts = fields(proof), der = (parts.find(([n]) => n === 1) || [])[1], sig = (parts.find(([n]) => n === 2) || [])[1];
    if (!der || !sig || idOfKey(der) !== id) continue;
    try {
      const key = crypto.createPublicKey({ key: Buffer.from(der), format: 'der', type: 'spki' });
      if (crypto.verify('sha256', data, key, Buffer.from(sig))) return { id, key: Buffer.from(der).toString('base64'), zip };
    } catch {}
  }
  throw new Error('the package signature does not match its id');
}

/**
 * Unzips into dest (which must not exist yet). Refused: zip64, encryption, symlinks, absolute or ../ names, duplicate
 * names, more than MAX_FILES entries or MAX_UNPACKED bytes, sizes or checksums that do not match. Files are 0644.
 */
function unzip(zip, dest) {
  let e = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) if (zip.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip archive');
  const count = zip.readUInt16LE(e + 10), cdOff = zip.readUInt32LE(e + 16);
  if (count === 0xffff || cdOff === 0xffffffff) throw new Error('zip64 is not supported');
  if (count > MAX_FILES) throw new Error('too many files');
  fs.mkdirSync(dest, { recursive: false, mode: 0o755 });
  const root = path.resolve(dest), seen = new Set();
  let total = 0, p = cdOff;
  for (let n = 0; n < count; n++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const flags = zip.readUInt16LE(p + 8), method = zip.readUInt16LE(p + 10), crc = zip.readUInt32LE(p + 16);
    const csize = zip.readUInt32LE(p + 20), usize = zip.readUInt32LE(p + 24);
    const nl = zip.readUInt16LE(p + 28), xl = zip.readUInt16LE(p + 30), cl = zip.readUInt16LE(p + 32);
    const mode = zip.readUInt32LE(p + 38) >>> 16, local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + xl + cl;
    if (flags & 1) throw new Error('encrypted zip entries are not supported');
    if ((mode & 0o170000) === 0o120000) throw new Error('symlinks are not allowed');
    if (!name || name.includes('\\') || name.includes('\0') || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(s => s === '..')) throw new Error('bad file name');
    const out = path.resolve(root, name);
    if (out !== root && !out.startsWith(root + path.sep)) throw new Error('bad file name');
    if (seen.has(out)) throw new Error('duplicate file name');
    seen.add(out);
    if (name.endsWith('/')) { fs.mkdirSync(out, { recursive: true, mode: 0o755 }); continue; }
    if ((total += usize) > MAX_UNPACKED) throw new Error('package too large');
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) throw new Error('bad zip entry');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), raw = zip.subarray(start, start + csize);
    if (raw.length !== csize) throw new Error('bad zip entry');
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, usize) }) : null;
    if (!data) throw new Error('unsupported compression');
    if (data.length !== usize || zlib.crc32(data) !== crc) throw new Error('corrupt zip entry');
    fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o755 });
    fs.writeFileSync(out, data, { mode: 0o644, flag: 'wx' }); // wx: never through anything already there
  }
}

/** GET with a size cap and a timeout; https only (and only http to 127.0.0.1 when a test set the store). */
async function fetchBytes(url, { max = MAX_CRX, ms = 60000, local = false } = {}) {
  const ok = u => { try { const x = new URL(u); return x.protocol === 'https:' || (local && x.protocol === 'http:' && x.hostname === '127.0.0.1'); } catch { return false; } };
  if (!ok(url)) throw new Error('refused address');
  const res = await fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!ok(res.url || url)) throw new Error('refused address');
  if (!res.ok || !res.body) throw Object.assign(new Error(`the store answered ${res.status}`), { status: res.status });
  const chunks = []; let n = 0;
  for await (const c of res.body) { if ((n += c.length) > max) throw new Error('package too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}

/**
 * Test helper (self-check, e2e): a folder -> a signed CRX3 with a fresh RSA key (or the given one).
 * @returns {{crx: Buffer, id: string, privateKey: import('node:crypto').KeyObject}}
 */
function _pack(dir, privateKey) {
  privateKey = privateKey || crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const der = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const id = idOfKey(der);
  const locals = [], central = []; let off = 0;
  const files = fs.readdirSync(dir, { recursive: true }).filter(f => fs.statSync(path.join(dir, f)).isFile()).sort();
  for (const f of files) {
    const data = fs.readFileSync(path.join(dir, f)), comp = zlib.deflateRawSync(data), name = Buffer.from(f.split(path.sep).join('/'));
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(zlib.crc32(data), 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(zlib.crc32(data), 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38); ch.writeUInt32LE(off, 42);
    locals.push(lh, name, comp); central.push(ch, name); off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  const zip = Buffer.concat([...locals, cd, eocd]);
  const vint = v => { const b = []; while (v > 127) { b.push((v & 127) | 128); v = Math.floor(v / 128); } b.push(v); return Buffer.from(b); };
  const field = (f, data) => Buffer.concat([vint(f * 8 + 2), vint(data.length), data]);
  const signed = field(1, Buffer.from(crypto.createHash('sha256').update(der).digest().subarray(0, 16)));
  const len = Buffer.alloc(4); len.writeUInt32LE(signed.length);
  const sig = crypto.sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\x00', 'latin1'), len, signed, zip]), privateKey);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, der), field(2, sig)])), field(10000, signed)]);
  const head = Buffer.alloc(12); head.write('Cr24', 0, 'latin1'); head.writeUInt32LE(3, 4); head.writeUInt32LE(header.length, 8);
  return { crx: Buffer.concat([head, header, zip]), id, privateKey };
}

module.exports = { ID_RE, storeIdOf, crxUrl, updateUrl, parseUpdate, newer, parse, unzip, fetchBytes, idOfKey, _pack };

// node crx.js: store addresses, the update reply, versions, a signed package round trip, every refusal of parse and unzip.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-crx-'));
  try {
    const ID = 'cjpalhdlnbpafiamejdnhcphjbkeiagm';
    assert.equal(storeIdOf(`https://chromewebstore.google.com/detail/ublock-origin/${ID}`), ID);
    assert.equal(storeIdOf(`https://chromewebstore.google.com/detail/${ID}?hl=en`), ID);
    for (const u of [`http://chromewebstore.google.com/detail/x/${ID}`, `https://chromewebstore.google.com.evil.test/detail/x/${ID}`,
      'https://chromewebstore.google.com/detail/x/abc', `https://chromewebstore.google.com/category/${ID}`, 'nonsense', ''])
      assert.equal(storeIdOf(u), null, u);
    assert.ok(crxUrl(ID).startsWith(STORE + '?') && crxUrl(ID).includes(q(`id=${ID}&`)) && updateUrl(ID, '1.2').includes(q('v=1.2')));
    const xml = `<?xml version="1.0"?><gupdate protocol="2.0"><app appid="${ID}" status="ok"><updatecheck codebase="https://x.test/a.crx?a=1&amp;b=2" version="1.3.0" status="ok"/></app></gupdate>`;
    assert.deepEqual(parseUpdate(xml, ID), { version: '1.3.0', url: 'https://x.test/a.crx?a=1&b=2' });
    assert.equal(parseUpdate(xml.replace('status="ok"/>', 'status="noupdate"/>'), ID), null);
    assert.equal(parseUpdate(xml, 'a'.repeat(32)), null);
    assert.equal(parseUpdate('junk', ID), null);
    assert.ok(newer('1.10', '1.9') && newer('2', '1.9.9') && !newer('1.0', '1') && !newer('1.2.3', '1.2.4'));
    // a signed round trip: the id is the key's, the archive unpacks byte for byte
    const src = path.join(__dirname, 'test', 'fixtures', 'ext-basic');
    const { crx, id, privateKey } = _pack(src);
    assert.ok(ID_RE.test(id));
    const p = parse(crx);
    assert.equal(p.id, id);
    assert.equal(idOfKey(Buffer.from(p.key, 'base64')), id);
    unzip(p.zip, path.join(tmp, 'out'));
    for (const f of fs.readdirSync(src)) assert.deepEqual(fs.readFileSync(path.join(tmp, 'out', f)), fs.readFileSync(path.join(src, f)), f);
    assert.throws(() => unzip(p.zip, path.join(tmp, 'out')), /EEXIST/, 'never into a folder that exists');
    // refusals: a changed byte in the archive, another key's signature, not a CRX, CRX2
    const bad = Buffer.from(crx); bad[bad.length - 30] ^= 1;
    assert.throws(() => parse(bad), /signature/);
    const other = _pack(path.join(__dirname, 'adblock-lists', 'fixture')).crx; // another key's header over this archive
    assert.throws(() => parse(Buffer.concat([other.subarray(0, 12 + other.readUInt32LE(8)), p.zip])), /signature/);
    assert.throws(() => parse(Buffer.from('PK\x03\x04nope')), /not a Chrome/);
    const v2 = Buffer.from(crx); v2.writeUInt32LE(2, 4); assert.throws(() => parse(v2), /CRX3/);
    // the same key always gives the same id (an update must keep it)
    assert.equal(_pack(src, privateKey).id, id);
    // unzip refusals, each on a hand-made archive
    const mk = (name, { mode = 0o100644, data = Buffer.from('x'), dup = false } = {}) => {
      const n = Buffer.from(name), lh = Buffer.alloc(30), ch = Buffer.alloc(46);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt32LE(zlib.crc32(data), 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt32LE(zlib.crc32(data), 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
      ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE((mode << 16) >>> 0, 38);
      const one = Buffer.concat([lh, n, data]), cds = dup ? [ch, n, ch, n] : [ch, n], cd = Buffer.concat(cds), e = Buffer.alloc(22);
      e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(dup ? 2 : 1, 8); e.writeUInt16LE(dup ? 2 : 1, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(one.length, 16);
      return Buffer.concat([one, cd, e]);
    };
    let k = 0; const into = () => path.join(tmp, 'z' + (++k));
    unzip(mk('ok.txt'), into()); assert.equal(fs.readFileSync(path.join(tmp, 'z1', 'ok.txt'), 'utf8'), 'x');
    assert.equal(fs.statSync(path.join(tmp, 'z1', 'ok.txt')).mode & 0o777, 0o644);
    for (const [zipped, why] of [[mk('../evil.txt'), /bad file name/], [mk('/etc/evil'), /bad file name/], [mk('a\\b'), /bad file name/],
      [mk('link', { mode: 0o120777 }), /symlink/], [mk('a.txt', { dup: true }), /duplicate/], [Buffer.from('not a zip at all, not at all'), /not a zip/]])
      assert.throws(() => unzip(zipped, into()), why);
    const crcBad = mk('c.txt'); crcBad.writeUInt32LE(1, 14 + 30 + 5 + 1 + 16 - 14); // the central record's crc
    assert.throws(() => unzip(crcBad, into()), /corrupt/);
    assert.equal(fs.existsSync(path.join(tmp, '..', 'evil.txt')), false);
    // fetchBytes refuses plain http unless a test set a local store, and anything but 127.0.0.1 even then
    (async () => {
      await assert.rejects(fetchBytes('http://example.com/x.crx'), /refused/);
      await assert.rejects(fetchBytes('http://10.0.0.1/x.crx', { local: true }), /refused/);
      const http = require('node:http'), s = http.createServer((req, res) => res.end(req.url === '/big' ? Buffer.alloc(2048) : 'ok')).listen(0, '127.0.0.1');
      await new Promise(r => s.on('listening', r));
      const base = `http://127.0.0.1:${s.address().port}`;
      assert.equal(String(await fetchBytes(base + '/a', { local: true })), 'ok');
      await assert.rejects(fetchBytes(base + '/big', { local: true, max: 1024 }), /too large/);
      s.close();
      fs.rmSync(tmp, { recursive: true, force: true });
      console.log('crx.js self-check ok');
    })().catch(e => { fs.rmSync(tmp, { recursive: true, force: true }); console.error(e); process.exit(1); });
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
