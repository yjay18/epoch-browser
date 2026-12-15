// 69: Settings › Privacy (fingerprinting, cookie banners, HTTPS-only, secure DNS, site exceptions) and Settings ›
// Passwords › Check passwords. Writes go through the existing validated settings writer, or the passwords:* channels,
// which ask Touch ID in main. A check result names a login's site and username only. textContent only.
'use strict';
(() => {
  const api = window.epochInternal, byId = id => document.getElementById(id);
  if (!api) return;
  let S = null, dnsPick = null; // dnsPick: a provider chosen but not saved yet (it needs an ID or address first)
  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (text, label, click) => { const b = node('button', 'btn quiet small', text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.onclick = click; return b; };
  const sentence = window.EpochCopy?.sentence || (t => t);
  const status = (id, r, ok) => { const p = byId(id); p.className = 'status ' + (r.ok ? 'ok' : 'err'); p.textContent = sentence(r.ok ? ok || '' : r.message || 'That did not work'); };

  async function put(key, value, ok) {
    const r = await api.settings.set(key, value);
    status('st-guard', r, ok);
    if (r.ok) S[key] = r.value;
    render();
    return r;
  }
  function render() {
    if (!S) return;
    byId('fpLevel').value = S.fingerprint.level;
    byId('bannersOn').checked = S.cookieBanners.enabled;
    byId('httpsOnlyOn').checked = S.httpsOnly.enabled;
    const provider = dnsPick || S.dns.provider;
    byId('dnsProvider').value = provider;
    byId('dnsForm').hidden = provider !== 'nextdns' && provider !== 'custom';
    byId('dnsNext').hidden = provider !== 'nextdns'; byId('dnsCustom').hidden = provider !== 'custom';
    if (document.activeElement !== byId('dnsNext')) byId('dnsNext').value = S.dns.nextdns;
    if (document.activeElement !== byId('dnsCustom')) byId('dnsCustom').value = S.dns.custom;
    byId('dnsStrictRow').hidden = provider === 'off'; byId('dnsStrict').checked = S.dns.strict;
    const rows = [...S.fingerprint.off.map(site => [site, 'Fingerprint protection off', 'fingerprint', 'off']),
      ...S.cookieBanners.off.map(site => [site, 'Cookie banners shown', 'cookieBanners', 'off']),
      ...S.httpsOnly.always.map(site => [site, 'Loads over HTTP', 'httpsOnly', 'always'])];
    byId('guardExceptions').replaceChildren(...rows.map(([site, what, key, field]) => {
      const li = node('li'); li.append(node('span', 'site mono', site), node('span', 'sub', what), btn('Remove', `Remove the exception for ${site}`, () => put(key, { ...S[key], [field]: S[key][field].filter(x => x !== site) }, 'Removed')));
      return li;
    }));
    byId('noGuardExceptions').hidden = rows.length > 0;
  }
  byId('fpLevel').onchange = e => put('fingerprint', { ...S.fingerprint, level: e.target.value }, 'Saved');
  byId('bannersOn').onchange = e => put('cookieBanners', { ...S.cookieBanners, enabled: e.target.checked }, 'Saved');
  byId('httpsOnlyOn').onchange = e => put('httpsOnly', { ...S.httpsOnly, enabled: e.target.checked }, 'Saved');
  byId('dnsProvider').onchange = e => {
    const provider = e.target.value;
    if ((provider === 'nextdns' && !S.dns.nextdns) || (provider === 'custom' && !S.dns.custom)) { dnsPick = provider; render(); byId(provider === 'nextdns' ? 'dnsNext' : 'dnsCustom').focus(); return; }
    dnsPick = null; put('dns', { ...S.dns, provider }, 'Saved');
  };
  byId('dnsForm').onsubmit = async e => {
    e.preventDefault();
    const provider = dnsPick || S.dns.provider; // a refused ID or address keeps the choice open
    if ((await put('dns', { ...S.dns, provider, nextdns: byId('dnsNext').value.trim(), custom: byId('dnsCustom').value.trim() }, 'Saved')).ok) { dnsPick = null; render(); }
  };
  byId('dnsStrict').onchange = e => put('dns', { ...S.dns, strict: e.target.checked }, 'Saved');

  // ---- Settings › Passwords › Check passwords ----
  const day = at => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  function renderHealth(r) {
    if (!r.ok) return;
    const canCheck = api.platform !== 'win32' && r.canConfirm === true;
    const history = api.platform !== 'win32' && !!r.at;
    byId('pwHeading').hidden = !canCheck && !history && !r.weekly;
    byId('pwActions').hidden = !canCheck && !history;
    byId('pwCheck').hidden = !canCheck;
    // Turning off a previous grant must remain available, even if a new
    // grant would be impossible on this device.
    byId('pwWeeklyRow').hidden = !canCheck && !r.weekly;
    byId('pwWhen').textContent = r.at ? 'Checked ' + day(r.at) + (r.offline ? ' · breaches not checked' : '') : '';
    byId('pwIssues').replaceChildren(...r.items.map(i => {
      const li = node('li', 'login'), flags = [i.breached && 'In a data breach', i.reused && 'Reused', i.weak && 'Weak'].filter(Boolean).join(' · ');
      li.append(node('span', 'site mono', i.site), node('span', 'user', i.username || '(no user name)'), node('span', 'state' + (i.breached ? ' warn' : ''), flags),
        btn('Change password', `Change the password for ${i.username} on ${i.site}`, async () => { const x = await api.passwords.change(i.id); status('st-pw', x); }),
        btn('Dismiss', `Dismiss the warning for ${i.username} on ${i.site}`, async () => { const x = await api.passwords.dismiss(i.id); status('st-pw', x); renderHealth(x); }));
      return li;
    }));
    byId('pwNone').hidden = !r.at || r.offline || r.items.length > 0;
    byId('pwWeekly').checked = r.weekly;
  }
  byId('pwCheck').onclick = async () => {
    const b = byId('pwCheck'); b.disabled = true; b.textContent = 'Checking…';
    const r = await api.passwords.check();
    b.disabled = false; b.textContent = 'Check passwords';
    status('st-pw', r, r.ok ? `${r.checked} checked` : ''); renderHealth(r);
  };
  byId('pwWeekly').onchange = async e => {
    const control = e.target, enabled = control.checked;
    control.disabled = true;
    try {
      const r = await api.passwords.weekly(enabled);
      status('st-pw', r, enabled ? 'Weekly checks on' : 'Weekly checks off');
      if (r.ok) renderHealth(r);
      else control.checked = !enabled;
    } finally { control.disabled = false; }
  };

  const refreshHealth = () => api.passwords.health().then(renderHealth);
  api.on('settings:changed', ({ key, value }) => {
    if (key === 'passwordHealth') return refreshHealth();
    if (S && ['fingerprint', 'cookieBanners', 'httpsOnly', 'dns'].includes(key)) { S[key] = value; render(); }
  });
  api.settings.get().then(r => { if (!r.ok) return; S = r.settings; render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshHealth(); });
  refreshHealth();
})();
