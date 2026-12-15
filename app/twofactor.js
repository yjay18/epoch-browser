// Owner-only page menu actions. QR pixels and setup keys stay in main and autofill world 1003.
'use strict';
const vault = require('./vault'), autofill = require('./autofill');
let ctx;
function register(c) { ctx = c; }
async function pick(P, wc, action) {
  if (P?.incognito || !/^https:|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?=[:/])/.test(wc.getURL())) return;
  const origin = new URL(wc.getURL()).origin, v = vault.of(P); await v.ready;
  const logins = v.listFor(origin), pc = ctx?.forProfile ? ctx.forProfile(P) : ctx;
  if (!logins.length || !pc) return;
  const id = await pc.prompt({ kind: 'twofactor', origin: new URL(origin).host, text: action,
    choices: [...logins.slice(0, 10).map(l => ({ id: l.id, label: l.username || 'Saved login' })), { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
  if (wc.isDestroyed() || new URL(wc.getURL()).origin !== origin) return;
  return logins.find(l => l.id === id);
}
async function addQR(tabId, p, P) {
  const wc = require('./tabs').of(P)?.wcOf(tabId), before = wc?.getURL();
  if (!wc || P?.incognito) return;
  const run = code => wc.executeJavaScriptInIsolatedWorld(autofill.WORLD, [{ code }]);
  try {
    const rect = await run(`(() => { const e = document.elementFromPoint(${Math.round(p.x)},${Math.round(p.y)}); if (!(e instanceof HTMLImageElement)) return null; const b = e.getBoundingClientRect(); return {x:Math.max(0,Math.round(b.x)),y:Math.max(0,Math.round(b.y)),width:Math.min(2048,Math.round(b.width)),height:Math.min(2048,Math.round(b.height))}; })()`);
    if (!rect || rect.width < 1 || rect.height < 1) throw new Error();
    const data = (await wc.capturePage(rect)).toDataURL();
    const value = await run(`(async () => { if (typeof BarcodeDetector !== 'function') return null; const bitmap = await createImageBitmap(await (await fetch(${JSON.stringify(data)})).blob()); try { const hits = await new BarcodeDetector({formats:['qr_code']}).detect(bitmap); return hits.find(x => x.rawValue.startsWith('otpauth://totp/'))?.rawValue || null; } finally { bitmap.close(); } })()`);
    if (wc.getURL() !== before || typeof value !== 'string' || value.length > 2048) throw new Error();
    require('./totp').parse(value);
    const l = await pick(P, wc, 'Add this 2FA code to a login');
    if (l && wc.getURL() === before) await vault.of(P).setTotp(l.id, value);
  } catch {
    const pc = ctx?.forProfile ? ctx.forProfile(P) : ctx;
    pc?.notify?.({ title: 'Epoch · 2FA code', body: 'Could not add this QR code. Enter its setup key in Settings › Passwords.' });
  }
}
function menuItems(tabId, p, P) {
  if (P?.incognito) return [];
  // only where they can do something: a saved login on this exact site (and a saved code for Fill)
  let logins = [];
  try { const v = vault.of(P), url = require('./tabs').of(P)?.wcOf(tabId)?.getURL(); if (/^https?:/.test(url || '')) logins = v.listFor(url).map(l => v._find(l.id)); } catch {}
  const items = [];
  if (p.mediaType === 'image' && logins.length) items.push({ label: 'Add to Epoch as 2FA code', click: () => addQR(tabId, p, P) });
  if (p.isEditable && logins.some(l => l?.totp)) items.push({ label: 'Fill Epoch 2FA code', click: async () => {
    const wc = require('./tabs').of(P)?.wcOf(tabId); if (!wc) return;
    const url = wc.getURL(), l = await pick(P, wc, 'Fill a one-time code');
    if (!l || wc.getURL() !== url) return;
    await autofill.fillCode({ profile: P, id: l.id, page: { url: () => wc.getURL(), exec: code => wc.executeJavaScriptInIsolatedWorld(autofill.WORLD, [{ code }]) } });
  } });
  return items;
}
module.exports = { register, menuItems };
