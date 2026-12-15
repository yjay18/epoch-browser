// Import is painted in the trusted shell; its backing tab has no bridge.
'use strict';
(() => {
  if (new URLSearchParams(location.search).get('surface') || isRail || isSplit) return;
  const host = el('div'); host.id = 'wave3Import'; host.hidden = true; host.tabIndex = -1; document.body.append(host);
  const shadow = host.attachShadow({ mode: 'closed' }), css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '../pages/import.css';
  shadow.append(css); const content = document.createElement('div');
  content.innerHTML = "<main id=\"import\">\n  <header class=\"top\">\n    <h1><span class=\"mark\" aria-hidden=\"true\"></span>Import</h1>\n    <p class=\"addr\">epoch://import</p>\n  </header>\n\n  <p id=\"absent\" class=\"note\" hidden>The import bridge is not available on this page</p>\n\n  <section id=\"s-into\" aria-labelledby=\"h-into\" hidden>\n    <h2 id=\"h-into\"><span class=\"n\">01</span>Import into</h2>\n    <div class=\"body\">\n      <select id=\"intoProfile\" class=\"field\" aria-labelledby=\"h-into\"></select>\n      <p id=\"intoNote\" class=\"sub note-line\"></p>\n    </div>\n  </section>\n\n  <section aria-labelledby=\"h-browsers\">\n    <h2 id=\"h-browsers\"><span class=\"n\">02</span>From a browser</h2>\n    <div class=\"body\">\n      <div id=\"browsers\" class=\"rows\"></div>\n      <p id=\"noBrowsers\" class=\"empty\" hidden>No browser profiles found on this Mac</p>\n      <div id=\"preview\" class=\"preview\" hidden>\n        <p class=\"ptitle\"><span id=\"pName\"></span> <span id=\"pProfile\" class=\"mono sub\"></span></p>\n        <div id=\"pCats\" class=\"cats\"></div>\n        <p id=\"pKeychain\" class=\"sub\" hidden>macOS may ask to unlock browser Safe Storage</p>\n        <div class=\"actions\">\n          <button id=\"pGo\" class=\"btn\" type=\"button\">Import selected</button>\n          <button id=\"pCancel\" class=\"btn quiet\" type=\"button\">Cancel</button>\n        </div>\n      </div>\n      <p class=\"status\" id=\"stBrowser\" aria-live=\"polite\"></p>\n      <button id=\"safariAccess\" class=\"btn\" type=\"button\" hidden>Open Full Disk Access</button>\n    </div>\n  </section>\n\n  <section aria-labelledby=\"h-files\">\n    <h2 id=\"h-files\"><span class=\"n\">03</span>From a file</h2>\n    <div class=\"body\">\n      <div id=\"drop\" class=\"drop\">\n        <div><button id=\"chooseImport\" class=\"btn\" type=\"button\" aria-describedby=\"fileTypes\">Choose files…</button><span>or drop them here</span></div>\n        <p id=\"fileTypes\" class=\"sub\">Passwords (.csv) or bookmarks (.html) · 20 MB per file</p>\n        <input id=\"importFiles\" type=\"file\" accept=\".csv,.htm,.html\" multiple hidden>\n      </div>\n      <details id=\"safariExport\">\n        <summary>Export passwords from Safari</summary>\n        <p class=\"sub\">In the Passwords app, choose File → Export all passwords.</p>\n      </details>\n      <p class=\"status bad\" id=\"fileIssues\" aria-live=\"polite\"></p>\n      <div id=\"files\" class=\"rows\"></div>\n      <p class=\"status\" id=\"stFiles\" aria-live=\"polite\"></p>\n    </div>\n  </section>\n  <section id=\"s-summary\" hidden aria-labelledby=\"h-summary\"><h2 id=\"h-summary\"><span class=\"n\">04</span>Import summary</h2>\n    <div class=\"body\">\n      <p id=\"importResult\" tabindex=\"-1\" aria-live=\"polite\"></p>\n      <div id=\"reportRows\"></div>\n      <p id=\"backupPath\" class=\"sub\"></p>\n      <div class=\"actions\">\n        <button id=\"copyReport\" class=\"btn\" type=\"button\">Copy report</button>\n        <button id=\"trashCsv\" class=\"btn quiet\" type=\"button\" hidden>Move CSV to Trash</button>\n        <button id=\"importDone\" class=\"btn\" type=\"button\">Done</button>\n      </div>\n      <p id=\"reportStatus\" class=\"status\" aria-live=\"polite\"></p>\n    </div>\n  </section>\n</main>"; shadow.append(content);
  if (typeof windows !== 'undefined' && windows) { // §283: Windows words; Safari is not offered there
    content.querySelector('#noBrowsers').textContent = 'No browser profiles found on this PC';
    content.querySelector('#trashCsv').textContent = 'Move CSV to Recycle Bin';
    content.querySelector('#safariExport').remove();
  }
  const listeners = new Map(), listen = (ch, fn) => { if (!listeners.has(ch)) { listeners.set(ch, []); epoch.on(ch, d => listeners.get(ch).forEach(f => f(d))); } listeners.get(ch).push(fn); };
  let view, importTab;
  function sync() {
    if (!window.EpochImportSamples) return;
    const activeTab = active(), open = activeTab?.internal === 'import', wasHidden = host.hidden; host.hidden = !open;
    if (open && (wasHidden || activeTab.id !== importTab)) {
      view ||= window.EpochImportMount(shadow, epoch.import, listen, () => {
        const tab = active();
        if (tab?.internal === 'import') return epoch.tabs.close(tab.id);
      });
      if (activeTab.id !== importTab) { view.reset(); host.scrollTop = 0; }
      importTab = activeTab.id;
      view.refresh();
    }
    syncOverlay();
  }
  window.epochWave3Import = { sync, pageOpen: () => !host.hidden, query: selector => shadow.querySelector(selector) };
  epoch.on('ui:focus', d => { if (d.target === 'internal-page' && !host.hidden) host.focus({ preventScroll: true }); });
  epoch.on('tabs:update', sync); epoch.on('tab:active', sync);
  epoch.on('layout:update', d => { if (Number.isInteger(d.pageLeft)) host.style.left = d.pageLeft + 'px'; if (Number.isInteger(d.pageRight)) host.style.right = d.pageRight + 'px'; });
  sync();
})();
