// RFC 6238 codes. Secrets and generated codes stay in main except the owner's Touch-ID-gated view.
'use strict';
const crypto = require('node:crypto');
function parse(value) {
  let secret = String(value || '').trim(), digits = 6, period = 30, algorithm = 'sha1';
  if (secret.startsWith('otpauth:')) {
    const u = new URL(secret);
    if (u.protocol !== 'otpauth:' || u.hostname !== 'totp') throw new Error('Use a TOTP setup key');
    secret = u.searchParams.get('secret') || '';
    digits = Number(u.searchParams.get('digits') || 6); period = Number(u.searchParams.get('period') || 30);
    algorithm = (u.searchParams.get('algorithm') || 'sha1').toLowerCase();
  }
  secret = secret.replace(/\s/g, '').replace(/=+$/, '').toUpperCase();
  if (!/^[A-Z2-7]{16,256}$/.test(secret) || ![6, 8].includes(digits) || !Number.isInteger(period) || period < 15 || period > 120 || !['sha1', 'sha256', 'sha512'].includes(algorithm)) throw new Error('Invalid TOTP setup key');
  return { secret, digits, period, algorithm };
}
function current(config, now = Date.now()) {
  const c = parse(`otpauth://totp/Dot?secret=${config.secret}&digits=${config.digits}&period=${config.period}&algorithm=${config.algorithm}`);
  let bits = 0, n = 0; const bytes = [];
  for (const char of c.secret) { n = (n << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char); bits += 5; if (bits >= 8) { bits -= 8; bytes.push((n >>> bits) & 255); } }
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / c.period)));
  const mac = crypto.createHmac(c.algorithm, Buffer.from(bytes)).update(counter).digest(), offset = mac[mac.length - 1] & 15;
  const code = String((mac.readUInt32BE(offset) & 0x7fffffff) % (10 ** c.digits)).padStart(c.digits, '0');
  return { code, expires: (Math.floor(now / 1000 / c.period) + 1) * c.period * 1000 };
}
module.exports = { parse, current };
if (require.main === module) {
  const a = require('node:assert/strict');
  const c = parse('otpauth://totp/test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8');
  for (const [time, code] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [2000000000, '69279037']]) a.equal(current(c, time * 1000).code, code);
  for (const bad of ['x', 'otpauth://hotp/a?secret=GEZDGNBVGY3TQOJQ', 'otpauth://totp/a?secret=GEZDGNBVGY3TQOJQ&algorithm=md5']) a.throws(() => parse(bad));
  console.log('totp self-check ok');
}
