// Section selection stays in the window, never in profile storage. Section descriptions are search words only (163).
'use strict';
(() => {
  const api = window.epochInternal,
    groups = [...document.querySelectorAll('main > section[id^="s-"]')];
  const search = document.getElementById('settingsSearch'),
    picker = document.getElementById('settingsPagePicker'),
    options = new Map(),
    nav = document.getElementById('settingsSections');
  const summaries = {
    links: 'Route links to a space, profile or Peek.',
    profiles: 'Separate your browsing, accounts and spaces.',
    search: 'Choose search engines and site keywords.',
    shortcuts: 'Choose keyboard shortcuts.',
    looks: 'Choose colours, layout and motion.',
    plugins: 'Manage installed themes and extensions to Epoch.',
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
    chat: 'Choose what Epoch can read in conversations.',
    ghost: 'Background tabs where agents work for you. Steer, pause or take over.',
    visualizer: 'Music, visual effects and song lyrics.',
    vault: 'Manage saved passwords and sign-ins.',
    wallet: 'Manage payment methods and addresses.',
    import: 'Bring bookmarks and passwords from another browser.',
    agents: 'Manage access for outside agents.',
    privacy: 'Choose what browsing data Epoch keeps.',
    clear: 'Remove browsing data from this profile.',
    skills: 'Choose what Epoch knows how to do.',
    widgets: 'Manage the cards on your dashboards.',
    routines: 'Save and schedule repeatable browser tasks.',
    extensions: 'Manage browser extensions.',
    memory: 'Choose what Epoch remembers between chats.',
    recall: 'Search the pages you read on this device.',
    accounts: 'Connect calendars, queues, mail and tracking.',
    backup: 'Back up all profiles or export from this one.',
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
  const glyph = (page, size) => window.EpochSettingsGlyphs.svg(page, size);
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
  const originalOrder = new Map();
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
    const option = document.createElement('option');
    option.value = page;
    option.textContent = title;
    picker.append(option);
    options.set(page, option);
    link.onclick = () => {
      if (show(ids.find(available))) main.scrollTop = 0;
    };
    for (const id of ids) {
      const section = sections.get(id);
      if (!section) continue;
      section.dataset.page = page;
      originalOrder.set(section, order);
      section.style.order = order++;
      const heading = section.querySelector('.section-toggle'),
        g = span('g');
      heading.dataset.parentTitle = title;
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
    !(document.documentElement.dataset.epochAi === 'off' && aiGroups.has(id));
  function content(el) {
    const controls = [el, ...el.querySelectorAll('input,select,textarea')];
    return [el.textContent, ...controls.map((c) => (c.id || '') + ' ' + (c.placeholder || ''))].join(' ').toLowerCase();
  }
  function units(g) {
    const list = [],
      seen = new Set();
    for (const el of g.querySelectorAll(
      '.grid > *, .switch-row,.toggle-row,.choice,.checks label,.rows > li,.inline,details,.ai-job'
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
    if (hit.destination || hit.cells[0].matches('#extList > li')) return ['Open'];
    const controls = hit.cells
      .flatMap((el) => [el, ...el.querySelectorAll('input,select,textarea')])
      .filter((el) => !el.disabled && !el.closest('[hidden],[inert]') && el.getClientRects().length);
    for (const [type, selector] of [
      ['Toggle', 'input[type=checkbox]'],
      ['Choose', 'select'],
      ['Edit', 'input:not([type]),input[type=text],input[type=search],input[type=url],input[type=password],input[type=number],textarea']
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
    $('settingsKeys').hidden = !hit;
    $('settingsKeysAct').textContent = hit ? action(hit)[0] : '';
    $('settingsKeysOpen').textContent = hit ? 'Open ' + titles[hit.page] : '';
    if (!hit) { $('settingsKeys').removeAttribute('aria-label'); return; }
    for (const el of hit.cells) {
      el.setAttribute('data-search-selected', '');
      el.setAttribute('aria-selected', 'true');
    }
    const label = hit.destination ? headingText(hit.cells[0]) : hit.cells[0].textContent.trim().slice(0, 100);
    $('settingsKeys').setAttribute('aria-label', [index + 1 + ' of ' + results.length, label, action(hit)[0]].join(', '));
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
        g.removeAttribute('data-search-destination');
        g.style.order = originalOrder.get(g);
        const off = document.documentElement.dataset.epochAi === 'off' && id === 'ai';
        const heading = headingText(g).toLowerCase();
        const text = off
          ? 'ai features ai off minimal'
          : [content(g), summaries[id], g.dataset.keywords, titles[page]].join(' ').toLowerCase();
        g.hidden = !available(id) || (searching ? !matches(text) : selected !== page);
        g.toggleAttribute('data-open', !g.hidden);
        g.toggleAttribute('data-query', searching);
        g.toggleAttribute('data-solo', visible.length === 1 || headingText(g) === titles[page]);
        g.querySelector('.section-toggle').setAttribute('aria-expanded', String(!g.hidden));
        if (g.hidden) continue;
        const all = units(g);
        for (const cells of all) mark(cells, 'data-unit', true);
        if (!searching) continue;
        const exact = heading === words.join(' ');
        const hits = exact ? [] : all.filter((cells) => {
          const row = cells.map(content).join(' ');
          if (matches(row)) return true;
          let caption = cells[0].closest('.island')?.previousElementSibling;
          while (caption && !caption.matches('h3')) caption = caption.previousElementSibling;
          const context = [titles[page], heading, caption?.textContent].join(' ').toLowerCase();
          // A heading can qualify a specific row. On its own it must not operate that row.
          return !matches(context) && matches(context + ' ' + row);
        });
        for (const cells of all) {
          mark(cells, 'data-search-match', hits.includes(cells));
          mark(cells, 'data-search-miss', !!hits.length && !hits.includes(cells));
        }
        // A status line such as “2 tabs” is less useful than an actual tab preference.
        // Do not assemble a destination from unrelated words scattered across the page.
        const rank = exact ? 0 : !hits.length ? 3 : hits.every(c => c[0].matches('.rows > li')) ? 2 : 1;
        if (!hits.length && !exact && !off) {
          const names = [heading, titles[page], summaries[id], g.dataset.keywords].join(' ').toLowerCase();
          const named = matches(names) || [...g.querySelectorAll('h3,h4,label,.label,summary,button,[placeholder]')]
            .some(el => !el.closest('[hidden]') && matches(heading + ' ' + content(el)));
          if (!named) { g.hidden = true; g.removeAttribute('data-open'); g.querySelector('.section-toggle').setAttribute('aria-expanded','false'); continue; }
        }
        g.style.order = rank * order + originalOrder.get(g);
        if (hits.length) {
          for (const cells of hits) results.push({ page, id, cells, rank });
        } else {
          g.setAttribute('data-search-destination', titles[page]);
          g.querySelector('.section-toggle').setAttribute('aria-expanded', 'false');
          results.push({ page, id, cells:[g], rank, destination:true });
        }
      }
      const link = links.get(page),
        count = results.length - start;
      const option = options.get(page);
      option.hidden = option.disabled = !visible.length;
      const caption = titles[page] + (searching && count ? ' · ' + count : '');
      if (option.textContent !== caption) option.textContent = caption;
      if (page !== 'profiles') link.hidden = !visible.length;
      if (searching) link.removeAttribute('aria-current');
      else link.setAttribute('aria-current', selected === page ? 'page' : 'false');
      link.toggleAttribute('data-dim', searching && !count);
      if (searching && count) link.dataset.hits = count;
      else delete link.dataset.hits;
      link.querySelector('.n').textContent = searching && count ? String(count) : '';
    }
    results.sort((a,b) => a.rank - b.rank);
    picker.value = searching ? '' : selected;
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
    window.EpochLooksPreview?.show(!searching && selected === 'looks');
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
    for (const list of g.querySelectorAll('.rows')) window.EpochPageMotion?.rows(list);
    if (remember) {
      changed = true;
      window.history?.replaceState(null, '', '#' + id);
      api?.settings.sections([id]);
    }
    return true;
  }
  search.addEventListener('keydown', (e) => {
    if (e.isComposing || !search.value.trim()) return;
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
    if (e.metaKey || (api?.platform === 'win32' && e.ctrlKey) || kind === 'Open') {
      const terms = search.value.toLowerCase().trim().split(/\s+/);
      show(hit.id);
      if (hit.destination) return;
      if (hit.id === 'extensions') {
        const row = hit.cells[0];
        const detail = row.matches('details') ? row : row.querySelector('details');
        if (detail) detail.open = true;
        (detail?.querySelector('summary') || row.querySelector('.switch'))?.focus({ preventScroll: true });
      }
      if (hit.id === 'ai') {
        const row = hit.cells[0];
        if (row.id === 'aiOtherDefaults') row.open = true;
        if (row.matches('.ai-job,#aiOtherDefaults')) {
          const buttons = [...row.querySelectorAll('.ai-pick:not([hidden])')];
          const score = b => terms.filter(word => b.getAttribute('aria-label').toLowerCase().includes(word)).length;
          const target = buttons.sort((a, b) => score(b) - score(a))[0];
          target?.focus({ preventScroll: true });
        }
      }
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
    main.scrollTop = 0;
  });
  if (api?.platform === 'win32') $('settingsKeys').querySelector(':scope > span:last-child .kc').textContent = 'Ctrl';
  $('settingsKeys').setAttribute('aria-live', 'polite');
  $('settingsSearchForm').addEventListener('submit', (e) => e.preventDefault());
  picker.addEventListener('change', () => {
    const id = pages[picker.value]?.find(available);
    if (id) show(id);
    else display();
  });
  window.openSettingsSection = show;
  const hash = () => {
    if (location.hash) show(location.hash.slice(1));
  };
  window.addEventListener('hashchange', hash);
  api?.on('settings:section', ({ section }) => show(section));
  api?.settings.sections().then((r) => {
    if (changed) return;
    if (r.ok && r.open.length) show(r.open[0], false);
    hash();
  });
  const observer = new MutationObserver(display);
  const rowsObserver = new MutationObserver(() => {
    if (search.value.trim()) display();
  });
  for (const g of groups) rowsObserver.observe(g.querySelector('.section-body'), { childList: true, subtree: true });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-epoch-ai'] });
  for (const g of groups) observer.observe(g, { attributes: true, attributeFilter: ['data-unavailable'] });
  display();
  hash();
})();
