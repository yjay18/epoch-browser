// App handoffs live beside the site's other remembered permissions.
'use strict';
(() => {
  const root = document.getElementById('perms')?.parentElement; if (!root || !window.dotExternalApps) return;
  const heading = document.createElement('h3'); heading.textContent = 'Open other apps';
  const list = document.createElement('ul'); list.id = 'externalAppAllows'; list.className = 'rows';
  const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'No allowed apps';
  root.append(heading, list, empty);
  async function load() {
    const r = await dotExternalApps.list(); if (!r.ok) return;
    list.replaceChildren(...r.items.map(item => {
      const row = document.createElement('li'); row.className = 'perm';
      const origin = document.createElement('span'); origin.className = 'origin mono'; origin.textContent = item.origin;
      const name = document.createElement('span'); name.className = 'chips'; name.textContent = item.name + ' · ' + item.scheme + ':';
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'btn quiet small'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', 'Remove ' + item.name + ' for ' + item.origin);
      remove.onclick = async () => { const r = await dotExternalApps.remove(item.origin, item.scheme); if (r.ok) { await load(); (list.querySelector('button') || heading).focus(); } };
      row.append(origin, name, remove); return row;
    })); empty.hidden = r.items.length > 0;
  }
  list.addEventListener('keydown', e => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const rows = [...list.querySelectorAll('button')]; if (!rows.length) return;
    const i = rows.indexOf(document.activeElement); e.preventDefault(); rows[e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
  });
  heading.tabIndex = -1;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  window.addEventListener('focus', load); window.dotExternalAppSettings = { load }; load();
})();
