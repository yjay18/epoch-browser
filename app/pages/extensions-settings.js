// Settings › Extensions (ARCHITECTURE.md 31): this profile's Chrome extensions. Area: extensions-plugins. Talks to main only
// through window.epochInternal.extensions; names and descriptions reach the DOM through textContent only.
(() => {
  'use strict';
  const api = window.epochInternal;
  if (!api?.extensions) return;
  const $ = id => document.getElementById(id);
  const list = $('extList'), none = $('noExts'), status = $('st-extensions');
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let timer = null;
  const say = (text, err = false) => {
    clearTimeout(timer); status.textContent = text || ''; status.className = 'status' + (err ? ' err' : '');
    if (text && !err) timer = setTimeout(() => { status.textContent = ''; }, 5000);
  };
  const fail = r => say((r && (r.message || r.error)) || 'Something went wrong', true);
  const btn = (text, cls, onClick) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };

  function disclosure(x) {
    const access = x.access;
    if (!access) return el('span', 'sub', 'Access unavailable');
    const groups = [
      ['Sites', access.hosts], ['Page scripts', access.scripts],
      ['Browser permissions', access.permissions], ['Optional', access.optional]
    ].filter(([, group]) => group.items.length);
    if (!groups.length) return el('span', 'sub', 'No permissions requested');
    const detail = el('details', 'xaccess'), summary = el('summary', '', 'Requested access');
    summary.dataset.control = 'access';
    if (access.allSites) summary.append(el('span', 'sub', 'All sites'));
    const fields = el('dl');
    for (const [heading, group] of groups) {
      fields.append(el('dt', '', heading));
      const values = el('dd');
      for (const value of group.items) {
        const pattern = value.includes('://');
        const label = value === '<all_urls>' ? 'All sites' : pattern ? value :
          value.replace(/([a-z])([A-Z])/g, (_, a, b) => a + ' ' + b.toLowerCase()).replace(/^[a-z]/, c => c.toUpperCase());
        const item = el('bdi', pattern ? 'mono' : '', label);
        item.title = value;
        values.append(item);
      }
      if (group.more) values.append(el('span', 'sub', '+' + group.more + ' more'));
      fields.append(values);
    }
    detail.append(summary, fields);
    return detail;
  }

  function row(x) {
    const li = el('li'); li.dataset.id = x.id;
    const head = el('div', 'xhead'), name = el('span', 'xname');
    if (/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(x.icon || '')) {
      const img = el('img', 'xicon'); img.alt = ''; img.src = x.icon; head.append(img);
    }
    name.append(el('bdi', 'label', x.name), el('span', 'sub mono',
      [x.version, x.kind === 'unpacked' ? 'Unpacked' : ''].filter(Boolean).join(' · ')));
    if (x.error) name.append(el('span', 'sub err', x.error));
    let changing = false;
    async function change(patch) {
      if (changing) return;
      changing = true;
      const r = await api.extensions.set(x.id, patch);
      changing = false;
      if (!r.ok) { on.checked = x.enabled; fail(r); } else { say(''); load(); }
    }
    const on = el('input', 'switch'); on.type = 'checkbox'; on.setAttribute('role', 'switch');
    on.checked = x.enabled; on.dataset.control = 'toggle';
    on.setAttribute('aria-label', 'Enable ' + x.name);
    on.addEventListener('change', () => change({ enabled: on.checked }));
    head.append(name, on);

    const below = el('div', 'xactions');
    function action(id, title, handle) {
      const b = btn(title, 'btn small quiet', handle);
      b.dataset.control = id;
      b.setAttribute('aria-label', title + ' · ' + x.name);
      below.append(b);
      return b;
    }
    if (x.enabled && !x.error) {
      if (x.action) action('pin', x.pinned ? 'Unpin from toolbar' : 'Pin to toolbar', () => change({ pinned: !x.pinned }));
      if (x.options) action('options', 'Options', async () => {
        const r = await api.extensions.options(x.id);
        if (!r.ok) fail(r);
      });
    }
    let timer;
    function disarm() {
      clearTimeout(timer); timer = null;
      rm.textContent = 'Remove'; rm.classList.add('quiet'); rm.setAttribute('aria-label', 'Remove · ' + x.name);
    }
    const rm = action('remove', 'Remove', async () => {
      if (!timer) {
        rm.textContent = 'Confirm remove'; rm.classList.remove('quiet');
        rm.setAttribute('aria-label', 'Confirm remove · ' + x.name);
        timer = setTimeout(disarm, 4000);
        return;
      }
      disarm();
      const r = await api.extensions.remove(x.id);
      if (r.ok) { say('Removed ' + x.name); load(); } else fail(r);
    });
    rm.onkeydown = event => {
      if (timer && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); disarm(); }
    };
    li.append(head, disclosure(x), below);
    return li;
  }

  let version = 0;
  async function load() {
    const request = ++version;
    const r = await api.extensions.list();
    if (version !== request) return;
    if (r.error === 'incognito') { $('s-extensions').dataset.unavailable = 'true'; return; }
    if (!r.ok) return fail(r);
    // Keep an open permission list and the keyboard target through pin,
    // enable, disable and updates from other windows.
    const active = document.activeElement;
    const here = active?.closest('#extList > li');
    const position = [...list.children].indexOf(here);
    const opened = new Set([...list.querySelectorAll('details[open]')].map(d => d.parentElement.dataset.id));
    const nodes = r.items.map(x => {
      const li = row(x), details = li.querySelector('details');
      if (details && opened.has(x.id)) details.open = true;
      return li;
    });
    list.replaceChildren(...nodes);
    none.hidden = !!nodes.length;
    if (here) {
      const same = nodes.find(n => n.dataset.id === here.dataset.id);
      const target = same || nodes[Math.min(position, nodes.length - 1)];
      const control = same && [...same.querySelectorAll('[data-control]')].find(n => n.dataset.control === active.dataset.control);
      (control || target?.querySelector('.switch') || document.querySelector('#extDeveloper summary')).focus({ preventScroll: true });
    }
  }
  $('extBrowse').addEventListener('click', async () => {
    const r = await api.extensions.browse();
    if (!r.ok) fail(r);
  });
  $('extLoad').addEventListener('click', async () => {
    const r = await api.extensions.loadUnpacked();
    if (r.ok) { say(`Loaded ${r.name}`); load(); } else if (r.error !== 'cancelled') { fail(r); load(); }
  });
  api.on('extensions:update', load);
  load();
})();
