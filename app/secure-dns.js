// Secure DNS (ARCHITECTURE.md 69): the owner's DNS-over-HTTPS choice, browser-wide (settings.dns is a shared key),
// applied with app.configureHostResolver at startup and on every change. Off = the system's resolver, no DoH. A provider
// is used in "automatic" mode (DoH first, the system resolver as fallback) unless the owner turns on strict ("secure":
// DoH only). Self-check (plain Node): node test/wave3-guard.js
'use strict';

const PROVIDERS = Object.freeze({
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  quad9: 'https://dns.quad9.net/dns-query',
  google: 'https://dns.google/dns-query{?dns}'
});
const CHOICES = Object.freeze(['off', 'cloudflare', 'quad9', 'google', 'nextdns', 'custom']);

/** A settings.dns value from untrusted input; throws Error(message) when it is not one. */
function validate(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('expected an object');
  if (!CHOICES.includes(v.provider)) throw new Error('choose a DNS provider');
  if (typeof v.strict !== 'boolean') throw new Error('strict must be true or false');
  const nextdns = typeof v.nextdns === 'string' ? v.nextdns.trim().toLowerCase() : '';
  if (nextdns && !/^[a-f0-9]{6}$/.test(nextdns)) throw new Error('a NextDNS ID is 6 letters and digits, such as 1a2b3c');
  if (v.provider === 'nextdns' && !nextdns) throw new Error('enter your NextDNS ID');
  const custom = typeof v.custom === 'string' ? v.custom.trim() : '';
  if (custom) {
    let u = null;
    try { u = new URL(custom.replace('{?dns}', '')); } catch {}
    if (!u || custom.length > 512 || u.protocol !== 'https:' || u.username || u.password || u.hash || /[\s"'<>\\]/.test(custom)) throw new Error('the DNS server must be an https:// address');
  } else if (v.provider === 'custom') throw new Error('enter a DNS-over-HTTPS address');
  return { provider: v.provider, nextdns, custom, strict: v.strict };
}

/** What Electron's resolver gets for a validated settings.dns. */
function config(v) {
  if (v.provider === 'off') return { secureDnsMode: 'off' };
  const server = v.provider === 'nextdns' ? 'https://dns.nextdns.io/' + v.nextdns : v.provider === 'custom' ? v.custom : PROVIDERS[v.provider];
  return { secureDnsMode: v.strict ? 'secure' : 'automatic', secureDnsServers: [server] };
}

let last = null;
/** Applies a validated settings.dns to the app's resolver. @returns the config applied */
function apply(app, v) {
  const c = config(v);
  app.configureHostResolver(c);
  last = c;
  return c;
}

/** At startup (after ready) and on every change of the shared key. */
function register(ctx) {
  const settings = require('./settings-store');
  try { apply(ctx.app, settings.shared.get('dns')); } catch (e) { process.stderr.write(`secure DNS not applied: ${e.message}\n`); }
  settings.onAnyChange((_P, key, value) => { if (key === 'dns') { try { apply(ctx.app, value); } catch (e) { process.stderr.write(`secure DNS not applied: ${e.message}\n`); } } });
}

module.exports = { PROVIDERS, CHOICES, validate, config, apply, register, applied: () => last };
