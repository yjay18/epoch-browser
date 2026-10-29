// Shared owner-only panel picker. Symbols are dot data, never remote logo assets.
'use strict';
(() => {
  const masks = {
    whatsapp: ['..###..', '.#...#.', '#.#...#', '#.#.#.#', '#..##.#', '.#...#.', '#.###..'],
    linkedin: ['#......', '.......', '#.#.##.', '#.##..#', '#.#...#', '#.#...#', '#.#...#'],
    x: ['##....#', '.##..#.', '..###..', '...#...', '..###..', '.#..##.', '#....##'],
    instagram: ['.#####.', '#....##', '#..#..#', '#.#.#.#', '#..#..#', '#.....#', '.#####.'],
    messenger: ['..###..', '.#...#.', '#....##', '#.#.#.#', '##.#..#', '.#...#.', '#.###..']
  };
  const mix = (a, b, t) => '#' + [0, 2, 4].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
  const ink = (id, x, y) => id === 'instagram' ? (y > 6 ? mix('e1306c', 'ffb347', (y - 6) / 7) : mix('833ab4', 'e1306c', y / 7))
    : id === 'messenger' ? mix('0084ff', 'a033ff', (x + y) / 26) : { whatsapp: '#25D366', linkedin: '#0A66C2', x: 'fg' }[id];
  const dots = id => masks[id].flatMap((row, y) => [...row].flatMap((c, x) => c === '#' ? [[x * 2 + 1, y * 2 + 1, ink(id, x * 2 + 1, y * 2 + 1)]] : []));
  const presets = [
    { id: 'whatsapp', name: 'WhatsApp', url: 'https://web.whatsapp.com/' },
    { id: 'linkedin', name: 'LinkedIn', url: 'https://www.linkedin.com/messaging/' },
    { id: 'x', name: 'X', url: 'https://x.com/' },
    { id: 'instagram', name: 'Instagram', url: 'https://www.instagram.com/' },
    { id: 'messenger', name: 'Messenger', url: 'https://www.messenger.com/' }
  ];
  let replacements = {};
  const setSymbols = symbols => { replacements = symbols || {}; };
  function symbol(id) {
    const data = replacements[id] || (masks[id] ? dots(id) : null);
    return data ? '<svg viewBox="0 0 14 14" aria-hidden="true">' + data.map(([x, y, color]) =>
      `<circle cx="${x}" cy="${y}" r=".8" fill="${color.startsWith('#') ? color : 'var(--' + color + ')'}"/>`).join('') + '</svg>' : '<svg viewBox="0 0 14 14" aria-hidden="true"><use href="#g-panel"/></svg>';
  }
  const host = raw => { try { return new URL(raw).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const added = (panels, url) => panels.some(p => host(p.url) === host(url));
  function render(container, panels, add, locked = false) {
    container.replaceChildren(...presets.map(p => {
      const button = document.createElement('button'), name = document.createElement('span');
      const exists = added(panels, p.url);
      button.type = 'button'; button.className = 'panel-preset'; button.disabled = locked || exists;
      button.setAttribute('aria-label', p.name + (exists ? ' · Added' : '')); button.title = exists ? 'Added' : p.name;
      button.dataset.url = p.url;
      button.innerHTML = symbol(p.id);
      name.textContent = p.name; button.append(name);
      if (exists) { const status = document.createElement('small'); status.textContent = 'Added'; button.append(status); }
      button.onclick = () => add({ name: p.name, url: p.url }, true);
      return button;
    }));
  }
  const api = { presets, added, render, dots, symbol, setSymbols, presetFor: url => presets.find(p => host(p.url) === host(url))?.id };
  if (typeof module === 'object') module.exports = api; else window.dotPanelPresets = api;
})();
