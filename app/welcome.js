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
const show = W => W.shellReady.then(async () => { prepare(W); await W.shellView.webContents.executeJavaScript("window.epochWelcome.show(); true"); W.shellView.webContents.focus(); });
const tour = W => W.shellReady.then(async () => { prepare(W); await W.shellView.webContents.executeJavaScript('window.epochWelcome.start(); true'); W.shellView.webContents.focus(); });
function register({ handle, settings, reveal: showShell = () => {} }) {
  reveal = showShell;
  handle('welcome:visible', ({ open }, m) => {
    if (!shell(m)) return NO;
    if (typeof open !== 'boolean') return BAD;
    if (open) prepare(m.W); else { require('./welcome-example').end(m.W); m.W.welcomeModal = false; }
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
    const example = require('./welcome-example');
    if (!m.W.welcomeModal) return {ok:false,error:'cancelled'};
    if (route === 'start') { example.begin(m.W); return {ok:true,ready:true}; }
    if (route === 'shield' || route === 'restyle') {
      if (route === 'restyle' && !settings.aiOn()) return settings.AI_OFF;
      return example.page(m.W,route,navigate);
    }
    example.leave(m.W);
    if (route === 'shell') return { ok: true, ready:true };
    if (route !== 'ai' || !settings.aiOn() || m.profile.incognito) return BAD;
    const tabs = m.W.tabs, before = new Set(tabs.internalContents('settings'));
    const id = navigate === true ? tabs.openSettings() : tabs.activeId(), wc = tabs.wcOf(id);
    if (!tabs.list().tabs.some(t => t.id === id && t.internal === 'settings')) return { ok: true, ready:false };
    if (navigate === true) {
      if (!before.has(wc)) example.current(m.W)?.settings.add(id);
      m.W.tourNavigate = true; m.W.shellView.webContents.focus();
    }
    // Fixed installed Settings code, never a selector or script from a page/model.
    if (!wc || wc.isLoading()) return { ok: true, ready:false };
    if (m.W.tourNavigate) {
      const selected = await wc.executeJavaScript("typeof openSettingsSection === 'function' && openSettingsSection('ai', false)");
      if (!selected) return {ok:true,ready:false};
      m.W.tourNavigate = false;
    }
    const rect = await wc.executeJavaScript(`(() => {
      if (typeof openSettingsSection !== 'function') return null;
      const node = document.querySelector('[data-tour="ai-settings"]');
      if (!node?.getClientRects().length) openSettingsSection('ai', false);
      if (!node?.getClientRects().length) return null;
      const r = node.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height };
    })()`);
    const bounds = tabs.viewOf(id)?.getBounds();
    const scale = wc.getZoomFactor?.() || 1;
    return { ok: true, ready:!!rect && !!bounds, rect: rect && bounds ? { x:rect.x*scale+bounds.x, y:rect.y*scale+bounds.y, width:rect.width*scale, height:rect.height*scale } : null };
  });
}
module.exports = { show, tour, register };
