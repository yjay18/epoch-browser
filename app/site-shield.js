// The shell's site popover. The target is attested again on every edit; a page cannot choose another origin.
'use strict';
const tabs = require('./tabs');
const settings = require('./settings-store');
const permissions = require('./permissions');
const privacy = require('./privacy');
const BAD = { ok: false, error: 'bad-input' };

function target(P, p) {
  const m = tabs.of(P), t = m?.list().tabs.find(t => t.id === p.tabId && t.id === m.activeId());
  if (!t || t.isHome || t.internal || t.error || t.url !== p.url || !/^https?:\/\//.test(t.url)) return null;
  const wc = m.wcOf(t.id);
  return wc && wc.getURL() === t.url ? { m, t, wc, origin: new URL(t.url).origin } : null;
}
function ruleFor(lists, host) {
  host = host.toLowerCase().replace(/\.$/, '');
  const matches = list => list.filter(h => host === h || host.endsWith('.' + h));
  const never = matches(lists.neverOpen), ask = matches(lists.alwaysAsk);
  return { value: never.length ? 'never' : ask.length ? 'ask' : 'default', inherited: [...never, ...ask].filter(h => h !== host),
    inheritedValue: never.some(h => h !== host) ? 'never' : ask.some(h => h !== host) ? 'ask' : 'default' };
}
function register(ctx) {
  ctx.handle('site:get', async (p, { profile: P }) => {
    const x = target(P, p);
    if (!x) return BAD;
    const { t, wc, origin } = x, saved = permissions.of(P).origins.get(origin) || {};
    const data = await privacy.siteData(wc, origin);
    if (!target(P, p)) return BAD;
    const switches = require('./site-switches').of(P, t.url);
    return { ok: true, annoyancesAvailable: t.blocking && settings.of(P).get('blocker').annoyances, tabId: t.id, url: t.url, origin, blocking: t.blocking, blocked: t.blocked, zoom: t.zoom,
      permissions: Object.fromEntries(permissions.NAMES.map(n => [n, saved[n] || (permissions.hasOnce(wc, origin, [n]) ? 'once' : permissions.askableOrigin(origin) ? 'ask' : 'deny')])),
      usedPermissions: permissions.usedFor(wc, origin),
      permissionsEditable: !!permissions.askableOrigin(origin), data,
      agent: ruleFor(settings.of(P).get('agentSites'), new URL(origin).hostname),
      safeBrowsing: { enabled: settings.of(P).get('safeBrowsing').enabled, warning: !!require('./safe-browsing').warningOf(wc) },
      guard: require('./privacy-guard').siteView(P, wc, t.url), // 69: fingerprint protection and cookie banners here
      switches }; // §186
  });
  ctx.handle('site:set', async (p, { profile: P }) => {
    const x = target(P, p);
    if (!x) return BAD;
    const { m, t, wc, origin } = x;
    if (p.op === 'permission') {
      const r = permissions.setForSite(P, wc, origin, p.permission, p.value);
      if (r.ok) m.reload(t.id);
      return r;
    }
    if (p.op === 'clear' && p.confirmed === true) {
      await privacy.clearSite(wc.session, origin);
      if (target(P, p)) m.reload(t.id);
      return { ok: true };
    }
    if ((p.op === 'fingerprint' || p.op === 'cookies') && typeof p.value === 'boolean') { // 69: the page reloads under the new choice
      const r = require('./privacy-guard').setSite(P, p.op, t.url, p.value);
      if (r.ok && target(P, p)) m.reload(t.id);
      return r.ok ? { ok: true } : r;
    }
    const sw = require('./site-switches'); // §186: JavaScript, autoplay and mobile reload the page; dark and Show do not
    if (['js', 'autoplay', 'mobile', 'annoyances'].includes(p.op) && typeof p.value === 'boolean') {
      const r = sw.set(P, t.url, p.op, p.value);
      if (r.ok && target(P, p)) m.reload(t.id);
      return r.ok ? { ok: true } : r;
    }
    if (p.op === 'dark' && typeof p.value === 'boolean') { const r = sw.setDark(P, wc, t.url, p.value); return r.ok ? { ok: true } : r; }
    if (p.op === 'unhide' && typeof p.value === 'string') { const r = sw.unhide(P, wc, t.url, p.value); return r.ok ? { ok: true } : r; }
    if (p.op === 'broken') {
      const r = sw.siteBroken(P, t.url);
      if (r.ok && target(P, p)) m.reload(t.id);
      return r;
    }
    if (p.op === 'zoom' && ['in', 'out', 'reset'].includes(p.value)) { require('./nav-extras').zoom(p.value, P); return { ok: true }; }
    if (p.op === 'agent' && ['default', 'never', 'ask'].includes(p.value)) {
      const s = settings.of(P), lists = s.get('agentSites'), host = new URL(origin).hostname.replace(/\.$/, '');
      // A child host cannot silently weaken an owner rule on a parent host.
      const inherited = ruleFor(lists, host).inheritedValue;
      if ((inherited === 'never' && p.value !== 'never') || (inherited === 'ask' && p.value === 'default')) return { ok: false, error: 'refused', message: 'Edit the parent rule in Settings' };
      for (const k of ['neverOpen', 'alwaysAsk']) lists[k] = lists[k].filter(h => h !== host);
      if (p.value !== 'default') lists[p.value === 'never' ? 'neverOpen' : 'alwaysAsk'].push(host);
      return s.set('agentSites', lists);
    }
    return BAD;
  });
}
module.exports = { register, target, ruleFor };
