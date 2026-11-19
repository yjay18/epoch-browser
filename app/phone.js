// Handoff is app-wide: only the focused Dot window may publish its active web tab.
'use strict';
const { webUrl } = require('./site-apps');
let ctx, activity, current = null, published = '';
const target = W => !W?.profile.incognito && W?.tabs?.list().tabs.find(t => t.id === W.tabs.activeId() && !t.internal && !t.isHome && !t.error && !t.tour);
function update(W, force = false) {
  if (!ctx || (!force && !ctx.isTest && !W?.win.isFocused())) return;
  current = W;
  const t = target(W), url = t && webUrl(t.url) || '';
  if (!force && published === url) return;
  published = url;
  if (!activity) return;
  try { if (url) activity.setUserActivity('NSUserActivityTypeBrowsingWeb', {}, url); else activity.invalidateCurrentActivity(); } catch {}
}
function invalidate(W) { if (current !== W) return; published = ''; current = null; if (activity) activity.invalidateCurrentActivity(); }
function send(W, p) {
  const t = target(W);
  if (!t || p.tabId !== t.id || p.url !== t.url || !webUrl(t.url) || W.tabs.wcOf(t.id)?.getURL() !== t.url) return { ok: false, error: 'bad-input' };
  update(W, true);
  try { return { ok: true, url: t.url, ...require('./qr').encode(t.url) }; }
  catch { return { ok: false, error: 'bad-input', message: 'This URL is too long for a QR code.' }; }
}
function register(c) { ctx = c; activity = c.isTest ? c.phoneActivity : process.platform === 'darwin' ? c.app : null; c.handle('phone:send', (p, { W }) => send(W, p)); }
module.exports = { register, update, invalidate, send, target, state: () => published };
