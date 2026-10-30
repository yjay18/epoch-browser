// Byte-mode QR, error correction M, versions 1–15. No renderer or network dependencies.
'use strict';
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];
function rawModules(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; }
  return n;
}
const capacity = v => Math.floor(rawModules(v) / 8) - ECC[v] * BLOCKS[v];
function multiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
  return z;
}
function remainder(data, degree) {
  const divisor = Array(degree).fill(0); divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) divisor[j] = multiply(divisor[j], root) ^ (j + 1 < degree ? divisor[j + 1] : 0);
    root = multiply(root, 2);
  }
  const result = Array(degree).fill(0);
  for (const b of data) { const factor = b ^ result.shift(); result.push(0); for (let i = 0; i < degree; i++) result[i] ^= multiply(divisor[i], factor); }
  return result;
}
function codewords(bytes, v) {
  const bits = [], append = (n, count) => { for (let i = count - 1; i >= 0; i--) bits.push((n >>> i) & 1); };
  append(4, 4); append(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) append(b, 8);
  const size = capacity(v) * 8;
  append(0, Math.min(4, size - bits.length)); while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
  for (let pad = 0; data.length < size / 8; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  const count = BLOCKS[v], total = Math.floor(rawModules(v) / 8), short = count - total % count, len = Math.floor(total / count) - ECC[v];
  const blocks = [], checks = []; let offset = 0;
  for (let i = 0; i < count; i++) { const block = data.slice(offset, offset += len + (i >= short ? 1 : 0)); blocks.push(block); checks.push(remainder(block, ECC[v])); }
  const out = [];
  for (let j = 0; j <= len; j++) for (const b of blocks) if (j < b.length) out.push(b[j]);
  for (let j = 0; j < ECC[v]; j++) for (const b of checks) out.push(b[j]);
  return out;
}
const masks = [(x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => x * y % 2 + x * y % 3 === 0, (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
function matrix(words, v, mask) {
  const n = v * 4 + 17, cells = Array.from({ length: n }, () => Array(n).fill(false)), fixed = cells.map(r => r.slice());
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < n && y < n) { cells[y][x] = !!dark; fixed[y][x] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4);
  }
  if (v > 1) {
    const count = Math.floor(v / 7) + 2, step = Math.floor((v * 4 + count * 2 + 1) / (count * 2 - 2)) * 2, positions = [6];
    for (let pos = n - 7; positions.length < count; pos -= step) positions.splice(1, 0, pos);
    for (let i = 0; i < count; i++) for (let j = 0; j < count; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === count - 1) || (i === count - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(positions[i] + dx, positions[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  let rem = mask;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const format = ((mask << 10) | rem) ^ 0x5412, bit = i => (format >>> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
  set(8, n - 8, true);
  if (v >= 7) {
    rem = v; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const version = (v << 12) | rem;
    for (let i = 0; i < 18; i++) { const a = n - 11 + i % 3, b = Math.floor(i / 3), dark = (version >>> i) & 1; set(a, b, dark); set(b, a, dark); }
  }
  let index = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let row = 0; row < n; row++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - row : row;
      if (!fixed[y][x]) { cells[y][x] = !!((index < words.length * 8 ? (words[index >>> 3] >>> (7 - (index & 7))) & 1 : 0) ^ masks[mask](x, y)); index++; }
    }
  }
  return cells;
}
function penalty(m) {
  const n = m.length; let score = 0, dark = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    dark += m[y][x];
    if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) score += 3;
  }
  for (let axis = 0; axis < 2; axis++) for (let i = 0; i < n; i++) {
    const row = Array.from({ length: n }, (_, j) => Number(axis ? m[j][i] : m[i][j]));
    let run = 1;
    for (let j = 1; j < n; j++) { if (row[j] === row[j - 1]) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else run = 1; }
    const line = row.join('');
    for (let j = 0; j <= n - 11; j++) if (['00001011101', '10111010000'].includes(line.slice(j, j + 11))) score += 40;
  }
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}
function encode(text, { version, mask } = {}) {
  if (typeof text !== 'string' || !text || Buffer.byteLength(text) > 412) throw new Error('URL is too long for a QR code');
  const bytes = Buffer.from(text, 'utf8'); let v = version || 1;
  if (!Number.isInteger(v) || v < 1 || v > 15 || (mask !== undefined && (!Number.isInteger(mask) || mask < 0 || mask > 7))) throw new Error('Invalid QR options');
  if (!version) while (v < 15 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > capacity(v) * 8) v++;
  if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 > capacity(v) * 8) throw new Error('URL is too long for a QR code');
  const words = codewords(bytes, v); let best, chosen, cost = Infinity;
  for (const candidate of mask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [mask]) { const cells = matrix(words, v, candidate), p = penalty(cells); if (p < cost) { best = cells; chosen = candidate; cost = p; } }
  return { version: v, mask: chosen, cells: best };
}
module.exports = { encode, capacity, codewords, remainder, penalty };
