// App handoffs live beside the site's other remembered permissions.
'use strict';
(() => {
  const root = document.getElementById('perms')?.parentElement; if (!root || !window.epochExternalApps) return;
  const heading = document.createElement('h3'); heading.textContent = 'Open other apps';
  const list = document.createElement('ul'); list.id = 'externalAppAllows'; list.className = 'rows';
  const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'No allowed apps';
  root.append(heading, list, empty);
  let version = 0;
  async function load() {
    const request = ++version;
    const r = await epochExternalApps.list(); if (request !== version || !r.ok) return;
    list.replaceChildren(...r.items.map(item => {
      const row = document.createElement('li'); row.className = 'perm';
      const origin = document.createElement('span'); origin.className = 'origin mono'; origin.textContent = item.origin;
      const name = document.createElement('span'); name.className = 'chips'; name.textContent = item.name + ' · ' + item.scheme + ':';
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'btn quiet small';
      remove.textContent = item.pendingRemoval ? 'Retry removal' : 'Remove';
      remove.setAttribute('aria-label', remove.textContent + ' · ' + item.name + ' for ' + item.origin);
      if (item.pendingRemoval) {
        const status = document.createElement('span');
        status.className = 'err'; status.setAttribute('role', 'status');
        status.textContent = 'Could not save. Blocked until restart.';
        name.append(status);
      }
      remove.onclick = async () => {
        const index = [...list.children].indexOf(row);
        remove.disabled = true;
        const result = await epochExternalApps.remove(item.origin, item.scheme);
        if (result.ok || result.error === 'save') {
          await load();
          const target = list.children[index] || list.lastElementChild;
          (target?.querySelector('button') || heading).focus();
        } else remove.disabled = false;
      };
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
  window.addEventListener('focus', load); window.epochExternalAppSettings = { load }; load();
})();
