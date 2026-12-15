// Home readiness and scoped legacy City scenes for disposable screenshot/e2e profiles only.
'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function homeReady(wc, profile) {
  if (!wc || wc.isDestroyed() || wc.isLoading()) return false;
  const themes = require('../home-themes'), dotted = themes.usesHost(profile);
  const background = themes.backgroundId(profile);
  const url = dotted || !background
    ? pathToFileURL(path.join(require('../paths').PAGES_DIR, 'start.html')).href
    : `dot-plugin://${background}/__epoch_home__.html?embed=1`;
  if (wc.getURL() !== url) return false;
  return wc.executeJavaScript(dotted
    ? `document.readyState === 'complete' && (window.__frameReady === true || !!document.querySelector('[data-dotted-clock]'))`
    : `document.readyState === 'complete' && (typeof epochState === 'function' && typeof epochRun === 'function' || typeof dotState === 'function' && typeof dotRun === 'function')`);
}

async function withCity(profile, run) {
  const themes = require('../home-themes'), plugins = require('../plugins').of(profile);
  const saved = themes.of(profile).state, background = plugins.data.background, backgroundId = themes.backgroundId;
  // Legacy plugin scenes also exercise the street, custom art and the core fallback inside City.
  themes.backgroundId = P => P.id === profile.id && !themes.usesHost(P) ? plugins.data.background : backgroundId(P);
  try {
    plugins.configure({ background: 'road' });
    themes.configure(profile, { theme: 'city' });
    return await run();
  } finally {
    themes.backgroundId = backgroundId;
    plugins.configure({ background });
    themes.configure(profile, { theme: saved.theme });
  }
}

async function closeDashboard(tabs, id) {
  if (!tabs.has(id)) return;
  if (Object.values(tabs.listAll().spaces).some(s => s.tabs.some(t => t.id === id && t.homeItem))) {
    tabs.activate(id);
    tabs.themedSurface();
    await tabs.navigationOf(id);
  } else tabs.close(id);
}

function removeSpace(tabs, space) {
  if (tabs.currentSpace() === space) tabs.setSpace(tabs.spaces.ids().find(id => id !== space));
  if (tabs.spaces.has(space)) tabs.spaces.remove(space);
  tabs.forgetSpace(space);
}

module.exports = { homeReady, withCity, closeDashboard, removeSpace };
