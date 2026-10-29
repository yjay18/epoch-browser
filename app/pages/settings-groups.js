// Open groups live in the window's memory, never in the profile's settings file.
'use strict';
(() => {
  const api = window.dotInternal, groups = [...document.querySelectorAll('main > section[id^="s-"]')];
  const open = new Set();
  const key = group => group.id.slice(2);
  let changed = false;
  function toggle(group, on, remember = true) {
    group.toggleAttribute('data-open', on);
    group.querySelector('.section-toggle').setAttribute('aria-expanded', String(on));
    if (on) open.add(key(group)); else open.delete(key(group));
    if (remember) { changed = true; api?.settings.sections([...open]); }
  }
  function show(section) {
    const group = groups.find(g => key(g) === String(section).replace(/^s-/, ''));
    if (!group) return false;
    toggle(group, true); group.scrollIntoView({ block: 'start' }); return true;
  }
  window.openSettingsSection = show;
  const hash = () => { if (location.hash) show(location.hash.slice(1)); };
  for (const group of groups) {
    const heading = group.querySelector('.section-toggle');
    heading.addEventListener('click', () => toggle(group, !open.has(key(group))));
    const option = document.createElement('option'); option.value = heading.textContent.trim().replace(/^\d+/, '').trim();
    document.getElementById('settingsSections').append(option);
    const status = group.querySelector('.section-status');
    const line = group.querySelector('#keyState, #safeKeyState');
    if (line) new MutationObserver(() => { status.textContent = line.textContent; }).observe(line, { childList: true, characterData: true, subtree: true });
  }
  document.getElementById('settingsSearchForm').addEventListener('submit', e => {
    e.preventDefault();
    const q = document.getElementById('settingsSearch').value.trim().toLowerCase();
    if (!q) return;
    const group = groups.find(g => g.querySelector('h2').textContent.toLowerCase().includes(q)) || groups.find(g => g.textContent.toLowerCase().includes(q));
    if (group) { show(key(group)); group.querySelector('.section-toggle').focus({ preventScroll: true }); }
  });
  window.addEventListener('hashchange', hash);
  api?.on('settings:section', ({ section }) => show(section));
  api?.settings.sections().then(r => {
    if (!changed && r.ok) for (const group of groups) if (r.open.includes(key(group))) toggle(group, true, false);
    hash();
  });
  if (!api) hash();
})();
