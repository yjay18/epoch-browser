// Shared owner-only panel picker. Marks are monochrome SVG, never remote logo assets.
'use strict';
(() => {
  const bubble = '<path d="M3 11 1 13V7a6 6 0 1 1 2 4Z"/>';
  const presets = [
    { name: 'WhatsApp', url: 'https://web.whatsapp.com/', mark: bubble + '<path d="M5 3c-3 2 3 8 5 5L8 7 7 8 5 6 6 5Z"/>' },
    { name: 'LinkedIn', url: 'https://www.linkedin.com/messaging/', mark: '<circle cx="3" cy="3" r=".8"/><path d="M3 6v6m4 0V6m0 3c0-4 5-4 5 0v3"/>' },
    { name: 'X', url: 'https://x.com/', mark: '<path d="m2 2 10 10M12 2 2 12m0-10h3l7 10H9Z"/>' },
    { name: 'Instagram', url: 'https://www.instagram.com/', mark: '<rect x="1" y="1" width="12" height="12" rx="3"/><circle cx="7" cy="7" r="3"/><circle cx="10.5" cy="3.5" r=".6"/>' },
    { name: 'Messenger', url: 'https://www.messenger.com/', mark: bubble + '<path d="m3 8 4-4v3l4-1-4 4V7Z"/>' }
  ];
  const host = raw => { try { return new URL(raw).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const added = (panels, url) => panels.some(p => host(p.url) === host(url));
  function render(container, panels, add, locked = false) {
    container.replaceChildren(...presets.map(p => {
      const button = document.createElement('button'), name = document.createElement('span');
      const exists = added(panels, p.url);
      button.type = 'button'; button.className = 'panel-preset'; button.disabled = locked || exists;
      button.setAttribute('aria-label', p.name + (exists ? ' · Added' : '')); button.title = exists ? 'Added' : p.name;
      button.dataset.url = p.url;
      button.innerHTML = '<svg viewBox="0 0 14 14" aria-hidden="true">' + p.mark + '</svg>';
      name.textContent = p.name; button.append(name);
      if (exists) { const status = document.createElement('small'); status.textContent = 'Added'; button.append(status); }
      button.onclick = () => add({ name: p.name, url: p.url }, true);
      return button;
    }));
  }
  const api = { presets, added, render };
  if (typeof module === 'object') module.exports = api; else window.dotPanelPresets = api;
})();
