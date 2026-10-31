// Section selection stays in the window, never in profile storage.
'use strict';
(() => {
  const api = window.dotInternal, groups = [...document.querySelectorAll('main > section[id^="s-"]')];
  const search = document.getElementById('settingsSearch'), nav = document.getElementById('settingsSections');
  const summaries = {
    links: 'Route links to a space, profile or Peek.', profiles: 'Separate your browsing, accounts and spaces.', search: 'Choose search engines and site keywords.', shortcuts: 'Choose keyboard shortcuts.',
    looks: 'Choose colours, layout and motion.', plugins: 'Manage installed themes and extensions to Dot.',
    startpage: 'Choose what opens in a new tab.', downloads: 'Choose where files are saved.',
    browsing: 'Set tab, gesture and video preferences.', blocking: 'Block ads and trackers, with site exceptions.',
    apps: 'Manage installed site apps.', permissions: 'Review what websites can access.', sidebar: 'Keep favourite websites in side panels.',
    ai: 'Choose models, keys and browsing permissions.', spending: 'Set spending and task limits.', usage: 'Review model usage and costs.',
    chat: 'Choose what Dot can read in conversations.', ghost: 'Background tabs where agents work for you.',
    vault: 'Manage saved passwords and sign-ins.', wallet: 'Manage payment methods and addresses.',
    import: 'Bring bookmarks and passwords from another browser.', agents: 'Manage access for outside agents.',
    privacy: 'Choose what browsing data Dot keeps.', clear: 'Remove browsing data from this profile.',
    skills: 'Choose what Dot knows how to do.', widgets: 'Manage the cards on your dashboards.', routines: 'Save and schedule repeatable browser tasks.',
    extensions: 'Manage browser extensions.', memory: 'Choose what Dot remembers between chats.', recall: 'Search the pages you read on this device.',
    accounts: 'Connect calendars, queues, mail and tracking.',
    media: 'Choose voices and models for speech and images.', backup: 'Export or restore this profile.', about: 'Check the version and updates.'
  };
  const key = g => g.id.slice(2), links = new Map();
  let selected = key(groups[0]), changed = false;
  const indicator=window.DotPageMotion&&document.createElement('span');
  if(indicator){indicator.className='section-indicator';indicator.setAttribute('aria-hidden','true');nav.append(indicator);}
  function display() {
    const q = search.value.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
    let matches = 0;
    for (const g of groups) {
      const text = (g.textContent + ' ' + [...g.querySelectorAll('input, select, textarea')].map(n => n.id + ' ' + (n.placeholder || '')).join(' ')).toLowerCase();
      const match = !q || words.every(w => text.includes(w));
      g.hidden = q ? !match : key(g) !== selected;
      g.toggleAttribute('data-query',!!q);
      for (const row of g.querySelectorAll('label, .moderow, .inline, .lede')) {
        const content = (row.textContent + ' ' + [...row.querySelectorAll('input, select, textarea')].map(n => n.id + ' ' + (n.placeholder || '')).join(' ')).toLowerCase();
        row.toggleAttribute('data-search-match', !!q && words.every(w => content.includes(w)));
      }
      g.toggleAttribute('data-open', !g.hidden);
      g.querySelector('.section-toggle').setAttribute('aria-expanded', String(!g.hidden));
      const link = links.get(key(g)); link.hidden = !match;
      link.setAttribute('aria-current', key(g) === selected && !q ? 'page' : 'false');
      if (match) matches++;
    }
    document.getElementById('settingsNoResults').hidden = matches > 0;
    if(indicator){indicator.hidden=!!q;indicator.style.transform='translateY('+links.get(selected).offsetTop+'px)';}
  }
  function show(section, remember = true) {
    const id = String(section).replace(/^s-/, ''), g = groups.find(g => key(g) === id);
    if (!g) return false;
    selected = id; search.value = ''; display(); g.scrollIntoView({ block: 'start' }); links.get(id)?.scrollIntoView?.({block:'nearest'});
    for(const list of g.querySelectorAll('.rows'))window.DotPageMotion?.rows(list);
    if (remember) { changed = true; window.history?.replaceState(null, '', '#' + id); api?.settings.sections([id]); }
    return true;
  }
  window.openSettingsSection = show;
  const hash = () => { if (location.hash) show(location.hash.slice(1)); };
  for (const g of groups) {
    const heading = g.querySelector('.section-toggle'), title = heading.textContent.trim().replace(/^\d+/, '').trim();
    const link = document.createElement('button'); link.type = 'button'; link.textContent = title; link.title = summaries[key(g)] || title; link.onclick = () => show(key(g));
    const icon = g.querySelector('.media-section-icon'); if (icon) link.prepend(icon.cloneNode(true));
    links.set(key(g), link); nav.append(link);
    heading.addEventListener('click', () => show(key(g)));
    const summary = document.createElement('p'); summary.className = 'section-summary'; summary.textContent = summaries[key(g)] || 'Manage your preferences.';
    g.querySelector('h2').after(summary);
  }
  search.addEventListener('input', () => { changed = true; display(); });
  document.getElementById('settingsSearchForm').addEventListener('submit', e => { e.preventDefault(); display(); });
  window.addEventListener('hashchange', hash);
  api?.on('settings:section', ({ section }) => show(section));
  api?.settings.sections().then(r => { if (!changed && r.ok && r.open.length) show(r.open[0], false); hash(); });
  display(); if (!api) hash();
})();
