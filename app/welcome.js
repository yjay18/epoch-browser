// Welcome and tour entry points. Only the installed main shell may choose or finish; Settings may reopen.
'use strict';
const BAD = { ok: false, error: 'bad-input' }, NO = { ok: false, error: 'forbidden' };
const shell = m => m.sender === m.W?.shellView?.webContents;
let reveal = () => {};
function prepare(W) {
  W.welcomeModal = true;
  require('./navigation').close(W, false, false);
  reveal(W);
}
const show = W => W.shellReady.then(async () => { prepare(W); await W.shellView.webContents.executeJavaScript("window.dotWelcome.show(); true"); W.shellView.webContents.focus(); });
const tour = W => W.shellReady.then(async () => { prepare(W); await W.shellView.webContents.executeJavaScript('window.dotWelcome.start(); true'); W.shellView.webContents.focus(); });
function register({ handle, settings, reveal: showShell = () => {} }) {
  reveal = showShell;
  handle('welcome:visible', ({ open }, m) => {
    if (!shell(m)) return NO;
    if (typeof open !== 'boolean') return BAD;
    if (open) prepare(m.W); else m.W.welcomeModal = false;
    m.sender.setIgnoreMenuShortcuts(open);
    return { ok: true };
  });
  handle('welcome:choose', ({ choice }, m) => {
    if (!shell(m) || m.profile.incognito) return NO;
    if (!['minimal', 'ai'].includes(choice)) return BAD;
    return settings.shared.set('aiFeatures', { enabled: choice === 'ai' });
  });
  handle('tour:open', (_p, m) => {
    if (!shell(m) && m.from !== 'settings') return NO;
    tour(m.W).catch(() => {}); return { ok: true };
  }, 'both');
  handle('tour:done', (_p, m) => !shell(m) ? NO : m.profile.incognito ? { ok: true } : settings.shared.set('tour', { seen: true }));
  handle('tour:route', async ({ route, navigate }, m) => {
    if (!shell(m)) return NO;
    if (route === 'shell') return { ok: true };
    if (route !== 'ai' || !settings.aiOn() || m.profile.incognito) return BAD;
    const tabs = m.W.tabs, id = navigate === true ? tabs.openSettings() : tabs.activeId(), wc = tabs.wcOf(id);
    if (!tabs.list().tabs.some(t => t.id === id && t.internal === 'settings')) return { ok: true };
    if (navigate === true) { m.W.tourNavigate = true; m.W.shellView.webContents.focus(); }
    // Fixed installed Settings code, never a selector or script from a page/model.
    if (!wc || wc.isLoading()) return { ok: true };
    if (m.W.tourNavigate) {
      await wc.executeJavaScript("if (typeof openSettingsSection === 'function') openSettingsSection('ai', false); true");
      m.W.tourNavigate = false;
    }
    const rect = await wc.executeJavaScript(`(() => {
      if (typeof openSettingsSection !== 'function') return null;
      const node = document.querySelector('[data-tour="ai-settings"]');
      if (!node?.getClientRects().length) return null;
      const r = node.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height };
    })()`);
    const bounds = tabs.viewOf(id)?.getBounds();
    return { ok: true, rect: rect && bounds ? { ...rect, x: rect.x + bounds.x, y: rect.y + bounds.y } : null };
  });
}
module.exports = { show, tour, register };
