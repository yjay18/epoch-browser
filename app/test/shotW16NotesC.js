// Local image blocks and the export menu in a dark tab and light Notes panel.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const docs = require('../docs'), store = docs.of(profile), plugins = require('../plugins').of(profile), settings = require('../settings-store').of(profile), sidebar = require('../sidebar'), W = require('../profiles').windowOf(profile);
  const saved = { theme: plugins.data.theme, active: tabs.activeId(), sidebar: settings.get('sidebar') }, fitted = []; let tab, doc;
  try {
    const pixels = Buffer.alloc(720 * 240 * 4);
    for (let y = 0; y < 240; y++) for (let x = 0; x < 720; x++) {
      const ridge = y > 170 - Math.sin(x / 90) * 30 - x / 20, near = y > 215 - Math.cos(x / 110) * 25;
      const shade = near ? 52 : ridge ? 112 : 208 - Math.round(y / 10), at = (y * 720 + x) * 4;
      pixels[at] = shade; pixels[at + 1] = shade + 3; pixels[at + 2] = shade + 5; pixels[at + 3] = 255;
    }
    const image = require('electron').nativeImage.createFromBitmap(pixels, { width: 720, height: 240 });
    const ref = require('../docs-assets').put(profile, image.toPNG());
    doc = store.add({ title: 'Field notebook', markdown: '## Collected along the way\n\n> Keep the detail that makes an idea worth remembering.\n\n[Design journal](https://example.test/journal)\n\n![](' + ref + ')\n\n- [x] Keep the source\n- [ ] Shape the next draft' });
    plugins.configure({ theme: 'dot-dark' }); tab = docs.open(W, doc.id).tabId; await loaded(tab); const wc = tabs.wcOf(tab);
    await until('W16C dark image ready', () => wc.executeJavaScript("document.documentElement.dataset.dotTheme==='dot-dark'&&!!document.querySelector('.doc-image img')?.naturalWidth"));
    await fit(wc, tabs.viewOf(tab).getBounds()); fitted.push(wc);
    await wc.executeJavaScript("[...document.querySelectorAll('.docs-actions button')].find(b=>b.textContent==='More').click();true"); await sleep(settle); await shoot(p + 'w16-notes-c-dark-export');
    await wc.executeJavaScript("document.querySelector('.doc-export-menu').hidePopover();true");
    plugins.configure({ theme: 'dot-light' }); settings.set('sidebar', { ...saved.sidebar, enabled: true, notes: true }); sidebar.open(W, '$notes');
    await until('W16C light panel loaded', () => W.notesView && !W.notesView.webContents.isLoading()); const panel = W.notesView.webContents;
    await until('W16C panel tree', () => panel.executeJavaScript(`!!document.querySelector('[data-id="${doc.id}"]')`)); await panel.executeJavaScript(`document.querySelector('[data-id="${doc.id}"]').click();true`);
    await until('W16C light image ready', () => panel.executeJavaScript("document.documentElement.dataset.dotTheme==='dot-light'&&!!document.querySelector('.doc-image img')?.naturalWidth"));
    for (const v of [W.notesView, W.panelBar, W.panelFrame, W.panelDivider, W.sidebarView]) if (v?.getVisible()) { await fit(v.webContents, v.getBounds()); fitted.push(v.webContents); }
    await panel.executeJavaScript("document.querySelector('.doc-image').focus();true"); await sleep(settle); await shoot(p + 'w16-notes-c-light-panel');
  } finally {
    if (W.notesView && !W.notesView.webContents.isDestroyed()) await W.notesView.webContents.executeJavaScript('document.activeElement?.blur();window.DotDocs.leave()').catch(() => {});
    sidebar.close(W); for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until('W16C tab closed', () => !tabs.has(tab)); }
    if (doc && store.has(doc.id)) { await until('W16C edit lock released', () => !store.editing(doc.id)); store.remove(doc.id); store.hardDelete(doc.id); } settings.set('sidebar', saved.sidebar); plugins.configure({ theme: saved.theme }); if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
