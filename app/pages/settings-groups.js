// Section selection stays in the window, never in profile storage. Section descriptions are search words only (163).
'use strict';
(() => {
  const api = window.dotInternal,
    groups = [...document.querySelectorAll('main > section[id^="s-"]')];
  const search = document.getElementById('settingsSearch'),
    nav = document.getElementById('settingsSections');
  const summaries = {
    links: 'Route links to a space, profile or Peek.',
    profiles: 'Separate your browsing, accounts and spaces.',
    search: 'Choose search engines and site keywords.',
    shortcuts: 'Choose keyboard shortcuts.',
    looks: 'Choose colours, layout and motion.',
    plugins: 'Manage installed themes and extensions to Dot.',
    startpage: 'Choose what opens in a new tab.',
    downloads: 'Choose where files are saved.',
    browsing: 'Set tab, gesture and video preferences.',
    blocking: 'Block ads and trackers, with site exceptions.',
    apps: 'Manage installed site apps.',
    permissions: 'Review what websites can access.',
    sidebar: 'Keep favourite websites in side panels.',
    ai: 'Choose models, keys and browsing permissions.',
    spending: 'Set spending and task limits.',
    usage: 'Review model usage and costs.',
    chat: 'Choose what Dot can read in conversations.',
    ghost: 'Background tabs where agents work for you.',
    vault: 'Manage saved passwords and sign-ins.',
    wallet: 'Manage payment methods and addresses.',
    import: 'Bring bookmarks and passwords from another browser.',
    agents: 'Manage access for outside agents.',
    privacy: 'Choose what browsing data Dot keeps.',
    clear: 'Remove browsing data from this profile.',
    skills: 'Choose what Dot knows how to do.',
    widgets: 'Manage the cards on your dashboards.',
    routines: 'Save and schedule repeatable browser tasks.',
    extensions: 'Manage browser extensions.',
    memory: 'Choose what Dot remembers between chats.',
    recall: 'Search the pages you read on this device.',
    accounts: 'Connect calendars, queues, mail and tracking.',
    backup: 'Export or restore this profile.',
    about: 'Check the version and updates.'
  };
  const pages = {
    profiles: ['profiles'],
    general: ['browsing', 'links', 'startpage', 'downloads', 'sidebar'],
    search: ['search'],
    looks: ['looks', 'visualizer'],
    keyboard: ['shortcuts'],
    ai: ['ai', 'media', 'chat', 'memory', 'recall', 'skills', 'widgets'],
    automation: ['routines', 'ghost', 'agents'],
    accounts: ['accounts'],
    privacy: ['privacy', 'blocking', 'permissions', 'clear'],
    passwords: ['vault'],
    wallet: ['wallet'],
    extensions: ['extensions', 'plugins', 'apps'],
    usage: ['spending', 'usage'],
    backup: ['backup', 'import'],
    lab: ['lab'],
    about: ['about']
  };
  const aiGroups = new Set('media chat memory skills routines ghost agents spending usage lab widgets'.split(' '));
  const $ = (id) => document.getElementById(id),
    main = $('settings'),
    links = new Map(),
    titles = {};
  const glyph = (page, size) => window.DotSettingsGlyphs.svg(page, size);
  function span(cls, text = '') {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    return el;
  }
  const mapped = new Set(Object.keys(pages));
  const sections = new Map(groups.map((g) => [g.id.slice(2), g]));
  let selected = 'profiles',
    changed = false,
    results = [],
    index = 0,
    previousQuery = '';
  for (const [id, g] of sections) if (!Object.values(pages).flat().includes(id)) pages[id] = [id];
  const headingText = (g) =>
    g
      .querySelector('.section-toggle')
      .textContent.trim()
      .replace(/^\d+\s*/, '');
  let order = 1;
  for (const [page, ids] of Object.entries(pages)) {
    const title = !mapped.has(page)
      ? headingText(sections.get(page))
      : page === 'ai'
        ? 'AI'
        : page[0].toUpperCase() + page.slice(1);
    titles[page] = title;
    const link = page === 'profiles' ? $('who') : document.createElement('button');
    link.type = 'button';
    link.dataset.page = page;
    if (page === 'profiles') link.querySelector('.av').append(glyph(page, 16));
    else {
      if (['ai', 'privacy', 'extensions'].includes(page)) {
        const rule = document.createElement('hr');
        rule.className = 'nav-rule';
        nav.append(rule);
      }
      const g = span('g'),
        n = span('n');
      g.setAttribute('aria-hidden', 'true');
      n.setAttribute('aria-hidden', 'true');
      g.append(glyph(page, 14));
      link.append(g, span('t', title), n);
      nav.append(link);
    }
    links.set(page, link);
    link.onclick = () => {
      if (show(ids.find(available))) main.scrollTop = 0;
    };
    for (const id of ids) {
      const section = sections.get(id);
      if (!section) continue;
      section.dataset.page = page;
      section.style.order = order++;
      const heading = section.querySelector('.section-toggle'),
        g = span('g');
      g.setAttribute('aria-hidden', 'true');
      g.append(glyph(page, 12));
      heading.prepend(g);
      heading.addEventListener('click', () => show(id));
    }
  }
  const available = (id) =>
    sections.has(id) &&
    !(api?.platform === 'win32' && ['apps', 'lab', 'agents'].includes(id)) &&
    sections.get(id).dataset.unavailable !== 'true' &&
    !(document.documentElement.dataset.dotAi === 'off' && aiGroups.has(id));
  function content(el) {
    const controls = [el, ...el.querySelectorAll('input,select,textarea')];
    return [el.textContent, ...controls.map((c) => (c.id || '') + ' ' + (c.placeholder || ''))].join(' ').toLowerCase();
  }
  function units(g) {
    const list = [],
      seen = new Set();
    for (const el of g.querySelectorAll(
      '.grid > *, .switch-row,.toggle-row,.choice,.checks label,.rows > li,.inline,details'
    )) {
      if (seen.has(el) || el.closest('[hidden]') || el.getClientRects().length === 0) continue;
      if (list.some((unit) => unit.some((cell) => cell.contains(el)))) continue;
      const cells = [el];
      if (el.parentElement.matches('.grid')) {
        if ([...el.parentElement.children].indexOf(el) % 2 !== 0 || !el.nextElementSibling) continue;
        cells.push(el.nextElementSibling);
        seen.add(el.nextElementSibling);
      }
      list.push(cells);
    }
    return list;
  }
  const mark = (cells, attr, on) => cells.forEach((cell) => cell.toggleAttribute(attr, on));
  function action(hit) {
    if (hit.cells[0].matches('section')) return ['Open'];
    const controls = hit.cells
      .flatMap((el) => [el, ...el.querySelectorAll('input,select,textarea')])
      .filter((el) => !el.disabled);
    for (const [type, selector] of [
      ['Toggle', 'input[type=checkbox]'],
      ['Choose', 'select'],
      ['Edit', 'input:not([type]),input[type=text],input[type=search],input[type=url],input[type=password],textarea']
    ]) {
      const control = controls.find((el) => el.matches(selector));
      if (control) return [type, control];
    }
    return ['Open'];
  }
  function highlight(scroll) {
    for (const el of main.querySelectorAll('[data-search-selected]')) {
      el.removeAttribute('data-search-selected');
      el.removeAttribute('aria-selected');
    }
    const hit = results[index];
    $('settingsKeys').hidden = !search.value.trim();
    $('settingsKeysAct').textContent = hit ? action(hit)[0] : '';
    $('settingsKeysOpen').textContent = hit ? 'Open ' + titles[hit.page] : '';
    if (!hit) return;
    for (const el of hit.cells) {
      el.setAttribute('data-search-selected', '');
      el.setAttribute('aria-selected', 'true');
    }
    $('settingsKeys').setAttribute('aria-label', hit.cells[0].textContent.trim() + ' ' + action(hit)[0]);
    if (scroll) hit.cells[0].scrollIntoView({ block: 'nearest' });
  }
  function display() {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean),
      searching = !!words.length;
    const matches = (text) => words.every((w) => text.includes(w));
    const previousHit = previousQuery === search.value ? results[index]?.cells[0] : null;
    previousQuery = search.value;
    if (!pages[selected].some(available))
      selected = Object.keys(pages).find((page) => pages[page].some(available)) || 'profiles';
    main.toggleAttribute('data-searching', searching);
    results = [];
    index = 0;
    main.querySelectorAll('[data-search-match],[data-search-miss]').forEach((el) => {
      el.removeAttribute('data-search-match');
      el.removeAttribute('data-search-miss');
    });
    for (const [page, ids] of Object.entries(pages)) {
      const visible = ids.filter(available),
        start = results.length;
      for (const id of ids) {
        const g = sections.get(id);
        if (!g) continue;
        const off = document.documentElement.dataset.dotAi === 'off' && id === 'ai';
        const text = off
          ? 'ai features ai off minimal'
          : content(g) + ' ' + (summaries[id] || '').toLowerCase() + ' ' + (g.dataset.keywords || '').toLowerCase();
        g.hidden = !available(id) || (searching ? !matches(text) : selected !== page);
        g.toggleAttribute('data-open', !g.hidden);
        g.toggleAttribute('data-query', searching);
        g.toggleAttribute('data-solo', visible.length === 1 || headingText(g) === titles[page]);
        g.querySelector('.section-toggle').setAttribute('aria-expanded', String(!g.hidden));
        if (g.hidden) continue;
        const all = units(g);
        for (const cells of all) mark(cells, 'data-unit', true);
        if (!searching) continue;
        const hits = all.filter((cells) => {
          let caption = cells[0].closest('.island')?.previousElementSibling;
          while (caption && !caption.matches('h3')) caption = caption.previousElementSibling;
          return matches([headingText(g), caption?.textContent, ...cells.map(content)].join(' ').toLowerCase());
        });
        for (const cells of all) {
          mark(cells, 'data-search-match', hits.includes(cells));
          mark(cells, 'data-search-miss', !!hits.length && !hits.includes(cells));
        }
        for (const cells of hits.length ? hits : all.length ? all : [[g]]) results.push({ page, id, cells });
      }
      const link = links.get(page),
        count = results.length - start;
      if (page !== 'profiles') link.hidden = !visible.length;
      if (searching) link.removeAttribute('aria-current');
      else link.setAttribute('aria-current', selected === page ? 'page' : 'false');
      link.toggleAttribute('data-dim', searching && !count);
      if (searching && count) link.dataset.hits = count;
      else delete link.dataset.hits;
      link.querySelector('.n').textContent = searching && count ? String(count) : '';
    }
    $('settingsTitle').textContent = searching
      ? results.length
        ? results.length + ' setting' + (results.length === 1 ? '' : 's')
        : 'No matching settings'
      : titles[selected];
    $('settingsHead')
      .querySelector('.tile')
      .replaceChildren(glyph(searching ? 'search' : selected, 22));
    if (previousHit)
      index = Math.max(
        0,
        results.findIndex((hit) => hit.cells[0] === previousHit)
      );
    $('settingsNoResults').hidden = !searching || !!results.length;
    highlight(false);
    window.DotLooksPreview?.show(!searching && selected === 'looks');
  }
  function show(value, remember = true) {
    const key = String(value).replace(/^s-/, '');
    const id = available(key) ? key : pages[key]?.find(available);
    if (!id) return false;
    const g = sections.get(id);
    selected = g.dataset.page;
    search.value = '';
    display();
    // a page's first section opens at the top, under the page title
    if (pages[selected].find(available) === id) main.scrollTop = 0;
    else g.scrollIntoView({ block: 'start' });
    for (const list of g.querySelectorAll('.rows')) window.DotPageMotion?.rows(list);
    if (remember) {
      changed = true;
      window.history?.replaceState(null, '', '#' + id);
      api?.settings.sections([id]);
    }
    return true;
  }
  search.addEventListener('keydown', (e) => {
    if (!search.value.trim()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      search.value = '';
      display();
      return;
    }
    if (!results.length) return;
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      index = (index + results.length + (e.key === 'ArrowDown' ? 1 : -1)) % results.length;
      highlight(true);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const hit = results[index],
      [kind, control] = action(hit);
    if (e.metaKey || kind === 'Open') {
      show(hit.id);
      hit.cells[0].scrollIntoView({ block: 'nearest' });
      mark(hit.cells, 'data-flash', true);
      setTimeout(() => mark(hit.cells, 'data-flash', false), 1200);
    } else if (kind === 'Toggle') control.click();
    else if (kind === 'Choose') {
      try {
        control.showPicker();
      } catch {
        if (control.matches('[data-segmented]')) control.parentElement.querySelector('[aria-checked=true]')?.focus();
        else control.focus();
      }
    } else control.focus();
  });
  search.addEventListener('input', () => {
    if (search.value) changed = true;
    display();
  });
  $('settingsKeys').setAttribute('aria-live', 'polite');
  $('settingsSearchForm').addEventListener('submit', (e) => e.preventDefault());
  window.openSettingsSection = show;
  const hash = () => {
    if (location.hash) show(location.hash.slice(1));
  };
  window.addEventListener('hashchange', hash);
  api?.on('settings:section', ({ section }) => show(section));
  api?.settings.sections().then((r) => {
    if (!changed && r.ok && r.open.length) show(r.open[0], false);
    hash();
  });
  const observer = new MutationObserver(display);
  const rowsObserver = new MutationObserver(() => {
    if (search.value.trim()) display();
  });
  for (const g of groups) rowsObserver.observe(g.querySelector('.section-body'), { childList: true, subtree: true });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-dot-ai'] });
  for (const g of groups) observer.observe(g, { attributes: true, attributeFilter: ['data-unavailable'] });
  display();
  hash();
})();
