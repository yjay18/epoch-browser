// Settings › Extensions (ARCHITECTURE.md 31): this profile's Chrome extensions. OWNER: EXTENSIONS. Talks to main only
// through window.dotInternal.extensions; names and descriptions reach the DOM through textContent only.
(() => {
  'use strict';
  const api = window.dotInternal;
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

  function row(x) {
    const li = el('li'); li.dataset.id = x.id;
    const img = el('img', 'xicon'); img.alt = ''; if (/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(x.icon || '')) img.src = x.icon;
    const name = el('span', 'xname');
    name.append(el('span', 'label', x.name), el('span', 'sub mono', [x.version, x.kind === 'unpacked' ? 'unpacked' : ''].filter(Boolean).join(' · ')));
    if (x.error) name.append(el('span', 'sub err', x.error));
    const on = el('input', 'switch'); on.type = 'checkbox'; on.setAttribute('role', 'switch'); on.checked = x.enabled; on.setAttribute('aria-label', 'On');
    on.addEventListener('change', async () => { const r = await api.extensions.set(x.id, { enabled: on.checked }); if (!r.ok) { on.checked = !on.checked; fail(r); } else load(); });
    const opts = btn('Options', 'btn small quiet', async () => { const r = await api.extensions.options(x.id); if (!r.ok) fail(r); });
    opts.disabled = !x.options || !x.enabled;
    let armed = false;
    const rm = btn('Remove', 'btn small quiet', async () => {
      if (!armed) { armed = true; rm.textContent = 'Confirm remove'; rm.classList.remove('quiet'); setTimeout(() => { armed = false; rm.textContent = 'Remove'; rm.classList.add('quiet'); }, 4000); return; }
      const r = await api.extensions.remove(x.id);
      if (r.ok) { say(`Removed ${x.name}`); load(); } else fail(r);
    });
    li.append(img, name, opts, rm, on);
    return li;
  }
  async function load() {
    const r = await api.extensions.list();
    if (!r.ok) return;
    list.replaceChildren(...r.items.map(row));
    none.hidden = r.items.length > 0;
  }
  $('extLoad').addEventListener('click', async () => {
    const r = await api.extensions.loadUnpacked();
    if (r.ok) { say(`Loaded ${r.name}`); load(); } else if (r.error !== 'cancelled') { fail(r); load(); }
  });
  api.on('extensions:update', load);
  load();
})();
