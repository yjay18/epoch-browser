// §200: the designer's inspector, main side. Right-click › Identify font names the font the text under the pointer is
// drawn in (the first of its families the page has loaded), with size, weight and line height, in the bar, and copies
// it as a CSS font shorthand. Frame wraps a screenshot in a plain window frame (image-actions' card). The eyedropper and
// the ruler live in the bar and the tile picker.
'use strict';
const WORLD = 1027;
/** Runs in the page's isolated world: the font of the element under (x, y), or null. */
function fontInPage(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el || !el.textContent || !el.textContent.trim()) return null;
  const cs = getComputedStyle(el), families = cs.fontFamily.split(',').map(f => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong)$/;
  const used = families.find(f => generic.test(f) || document.fonts.check(cs.fontSize + ' "' + f.replace(/"/g, '') + '"')) || families[0] || 'serif';
  return { family: used.slice(0, 80), size: cs.fontSize, weight: cs.fontWeight, line: cs.lineHeight, style: cs.fontStyle };
}
async function identify(wc, x, y) {
  const f = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${fontInPage})(${Number(x) || 0},${Number(y) || 0})` }]).catch(() => null);
  if (!f || typeof f.family !== 'string') return null;
  const clean = v => String(v || '').replace(/[^\w .%-]/g, '').slice(0, 24);
  const family = f.family.replace(/[^\w .&'-]/g, '').slice(0, 80);
  return { text: [family, clean(f.size), clean(f.weight), clean(f.line) === 'normal' ? '' : 'line ' + clean(f.line)].filter(Boolean).join(' · '),
    css: `font: ${f.style === 'italic' ? 'italic ' : ''}${clean(f.weight)} ${clean(f.size)}${clean(f.line) && clean(f.line) !== 'normal' ? '/' + clean(f.line) : ''} ${/\s/.test(family) ? `"${family}"` : family};` };
}
/** The page menu's item, beside Inspect element. */
function menuItems(tabId, p, P, m) {
  const wc = m?.wcOf(tabId);
  if (!wc || !/^https?:/.test(wc.getURL()) || p.isEditable) return [];
  return [{ label: 'Identify font', click: async () => {
    if (wc.isDestroyed()) return;
    const r = await identify(wc, p.x, p.y), W = require('./tabs').managerOf(wc) && ctx?.windows().find(X => X.tabs.idOf(wc) != null);
    if (r) { try { require('electron').clipboard.writeText(r.css); } catch {} }
    const shell = W?.shellView?.webContents;
    if (shell && !shell.isDestroyed()) shell.send('ui:echo', { text: r ? r.text + ' · copied' : 'No text there' });
  } }];
}

/** A screenshot in a plain window frame: a title bar with three dots and rounded corners. png -> png. */
function frame(png, nativeImage = require('electron').nativeImage) {
  const img = nativeImage.createFromBuffer(png), { width: w, height: h } = img.getSize(), src = img.toBitmap();
  const k = w >= 2000 ? 2 : 1, bar = 30 * k, r = 10 * k, W = w, H = h + bar, out = Buffer.alloc(W * H * 4); // k: a Retina picture's pixels
  const put = (x, y, b, g, rr, a = 255) => { const i = (y * W + x) * 4; out[i] = b; out[i + 1] = g; out[i + 2] = rr; out[i + 3] = a; }; // BGRA, as nativeImage's bitmaps
  for (let y = 0; y < bar; y++) for (let x = 0; x < W; x++) put(x, y, 0xec, 0xea, 0xe8);
  for (let y = 0; y < h; y++) src.copy(out, ((y + bar) * W) * 4, y * w * 4, (y + 1) * w * 4);
  const dots = [[0x57, 0x5f, 0xff], [0x2e, 0xbc, 0xfe], [0x40, 0xc8, 0x28]];
  dots.forEach(([b, g, rr], i) => { const cx = (18 + i * 20) * k, cy = bar / 2, d = 6 * k; for (let y = cy - d; y <= cy + d; y++) for (let x = cx - d; x <= cx + d; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= d * d && x >= 0 && x < W) put(x, y, b, g, rr); });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { // round the corners: outside the radius is clear
    const dx = x < r ? r - x : x >= W - r ? x - (W - r - 1) : 0, dy = y < r ? r - y : y >= H - r ? y - (H - r - 1) : 0;
    if (dx && dy && dx * dx + dy * dy > r * r) out[(y * W + x) * 4 + 3] = 0;
  }
  return nativeImage.createFromBitmap(out, { width: W, height: H }).toPNG();
}
let ctx;
function register(c) { ctx = c; }
module.exports = { fontInPage, identify, menuItems, frame, register, WORLD };

if (require.main === module) {
  const assert = require('node:assert/strict');
  // a fake nativeImage: 2×2 red picture in, the framed bitmap out
  const made = {}, fake = { createFromBuffer: () => ({ getSize: () => ({ width: 40, height: 20 }), toBitmap: () => Buffer.alloc(40 * 20 * 4, 0x80) }), createFromBitmap: (b, s) => { made.b = b; made.s = s; return { toPNG: () => Buffer.from('png') } } };
  assert.equal(frame(Buffer.from('x'), fake).toString(), 'png');
  assert.deepEqual(made.s, { width: 40, height: 50 }, 'the picture plus a 30 px bar');
  assert.equal(made.b[3], 0, 'a rounded corner is clear'); assert.equal(made.b[(35 * 40 + 20) * 4], 0x80, 'the picture sits under the bar');
  new Function('return ' + fontInPage.toString());
  console.log('inspector self-check ok');
}
