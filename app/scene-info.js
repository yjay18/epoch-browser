// Live info for plugin scenes (ARCHITECTURE.md 24): the time and date as the system shows them, and the current weather
// for the profile's city from Open-Meteo. Weather is the only network call: one request per 30 minutes per profile,
// made only while a scene asks for it (an open start page or transition) and never when Show weather is off.
// No Electron at the top level; self-check: node scene-info.js
'use strict';
const fs = require('node:fs'), path = require('node:path'), { readJson, writePrivate } = require('./store');
const HOSTS = { forecast: 'https://api.open-meteo.com', geo: 'https://geocoding-api.open-meteo.com' };
const EVERY = 30 * 60e3, RETRY = 5 * 60e3, STALE = 2 * 3600e3, FILE = 'weather.json', MAX_BYTES = 64 * 1024;
const FAHRENHEIT = new Set(['US', 'LR', 'MM', 'BS', 'BZ', 'KY', 'PW']);
let base = null, isTest = false; // base: a test server standing in for both Open-Meteo hosts
const live = new Map(); // profile id -> { value, at, key, inflight, failedAt }

const electron = () => { try { return require('electron'); } catch { return {}; } };
const country = () => { try { return electron().app?.getLocaleCountryCode?.() || ''; } catch { return ''; } };
/** System 12/24-hour clock: macOS's own switch when set, else the system locale's habit. */
function hour12() {
  try { const sp = electron().systemPreferences; if (process.platform === 'darwin' && sp?.getUserDefault) {
    if (sp.getUserDefault('AppleICUForce24HourTime', 'boolean')) return false; if (sp.getUserDefault('AppleICUForce12HourTime', 'boolean')) return true; } } catch {}
  let loc; try { loc = electron().app?.getSystemLocale?.(); } catch {}
  try { return /^h1[12]$/.test(new Intl.DateTimeFormat(loc || undefined, { hour: 'numeric' }).resolvedOptions().hourCycle); } catch { return false; }
}
const clean = s => s.replace(/[\s ]+/g, ' ').replace(/,/g, '').trim();
function timeText(d, h12) { return clean(new Intl.DateTimeFormat(h12 ? 'en-US' : 'en-GB', h12 ? { hour: 'numeric', minute: '2-digit', hour12: true } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)); }
function dateText(d, cc) { return clean(new Intl.DateTimeFormat(cc === 'US' ? 'en-US' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(d)); }

/** The time zone's own city and coordinates from the system zone table (Europe/Lisbon -> Lisbon), or null. */
function zoneCity(tz, table = ['/usr/share/zoneinfo/zone1970.tab', '/usr/share/zoneinfo/zone.tab']) {
  if (typeof tz !== 'string' || !tz.includes('/')) return null;
  const deg = (s, n) => { const sign = s[0] === '-' ? -1 : 1, d = s.slice(1); return sign * (+d.slice(0, n) + +d.slice(n, n + 2) / 60 + (+d.slice(n + 2, n + 4) || 0) / 3600); };
  for (const f of table) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      const [, coords, zone] = line.split('\t'); if (zone !== tz) continue;
      const m = /^([+-]\d{4,6})([+-]\d{5,7})$/.exec(coords || ''); if (!m) return null;
      return { city: tz.split('/').pop().replace(/_/g, ' '), lat: Math.round(deg(m[1], 2) * 1e4) / 1e4, lon: Math.round(deg(m[2], 3) * 1e4) / 1e4 };
    }
  }
  return null;
}
/** WMO weather code -> a word for the sign and one of the scene's icons. */
function describe(code, day, wind) {
  const c = Number(code);
  const [condition, icon] = c === 0 || c === 1 ? ['clear', day ? 'sun' : 'moon'] : c === 2 ? ['partly cloudy', 'cloud'] : c === 3 ? ['cloudy', 'cloud']
    : c === 45 || c === 48 ? ['fog', 'fog'] : c >= 51 && c <= 57 ? ['drizzle', 'rain'] : c >= 61 && c <= 67 || c >= 80 && c <= 82 ? [c >= 80 ? 'showers' : 'rain', 'rain']
    : c >= 71 && c <= 77 || c === 85 || c === 86 ? ['snow', 'snow'] : c >= 95 && c <= 99 ? ['storm', 'rain'] : ['', ''];
  return c <= 3 && wind >= 40 ? { condition: 'windy', icon: 'wind' } : { condition, icon }; // 40 km/h: a fresh breeze and up
}
/** Open-Meteo's current-weather reply, checked: { temp, unit, condition, icon, day }. Throws on any other shape. */
function parse(json, units) {
  const c = json && json.current, n = v => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  if (!c || typeof c !== 'object') throw new Error('no current weather');
  const temp = n(c.temperature_2m), code = n(c.weather_code), wind = n(c.wind_speed_10m);
  if (!(Math.abs(temp) < 150) || !Number.isInteger(code) || code < 0 || code > 99) throw new Error('bad weather values');
  const day = c.is_day === 1, kmh = units === 'f' ? wind * 1.609 : wind; // the wind arrives in the unit asked for
  return { temp: Math.round(temp), unit: units === 'f' ? 'F' : 'C', day, ...describe(code, day, Number.isFinite(kmh) ? kmh : 0) };
}
async function getJson(url, onFetch) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' }, credentials: 'omit', cache: 'no-store' });
  onFetch?.(require('./w6-widget').fetchMeta(r.status,r.url||url));
  if (!r.ok) throw new Error('weather service said ' + r.status);
  const text = await r.text(); if (text.length > MAX_BYTES) throw new Error('weather reply too large');
  return JSON.parse(text);
}
const host = k => base || HOSTS[k];
const settingsOf = P => require('./settings-store').of(P).get('weather') || { show: true, city: '', lat: null, lon: null, units: '' };
function place(P) { const w = settingsOf(P); return w.city && Number.isFinite(w.lat) ? { city: w.city, lat: w.lat, lon: w.lon, auto: false } : { ...(zoneCity(Intl.DateTimeFormat().resolvedOptions().timeZone) || { city: '', lat: null, lon: null }), auto: true }; }
const unitsOf = P => settingsOf(P).units || (FAHRENHEIT.has(country()) ? 'f' : 'c');
const keyOf = (pl, u) => [pl.lat, pl.lon, u].join(',');
function rec(P) {
  if (!live.has(P.id)) { const saved = readJson(path.join(P.dir, FILE), 8192), r = { value: null, at: 0, key: '' };
    if (saved && typeof saved.key === 'string' && Number.isFinite(saved.at)) try { r.value = parse({ current: saved.current }, saved.units); r.at = saved.at; r.key = saved.key; r.current = saved.current; } catch {}
    live.set(P.id, r); }
  return live.get(P.id);
}
/** Asks Open-Meteo when due (force: now), one request at a time per profile; resolves to the value or null. Never when off. */
async function refresh(P, { force = false } = {}) {
  const r = rec(P);
  while (r.inflight) await r.inflight.catch(() => {}); // a settings change made during a request asks again after it
  const w = settingsOf(P), pl = place(P), units = unitsOf(P), key = keyOf(pl, units);
  if (!w.show || !Number.isFinite(pl.lat) || isTest && !base) return null;
  if (!force && r.key === key && r.value && Date.now() - r.at < EVERY) return r.value;
  if (!force && r.failedAt && Date.now() - r.failedAt < RETRY) return null;
  r.inflight = ask(P, r, key, pl, units);
  try { return await r.inflight; } finally { r.inflight = null; }
}
async function ask(P, r, key, pl, units) {
  try {
    const q = new URLSearchParams({ latitude: pl.lat, longitude: pl.lon, current: 'temperature_2m,weather_code,is_day,wind_speed_10m', timezone: 'auto', ...(units === 'f' ? { temperature_unit: 'fahrenheit', wind_speed_unit: 'mph' } : {}) });
    r.fetches=[];
    const json = await getJson(host('forecast') + '/v1/forecast?' + q,meta=>{if(meta)r.fetches.push(meta);}), value = parse(json, units);
    if (settingsOf(P).show && keyOf(place(P), unitsOf(P)) === key) { // a later settings change wins over this reply
      Object.assign(r, { value, at: Date.now(), key, current: json.current, failedAt: 0 });
      try { writePrivate(path.join(P.dir, FILE), JSON.stringify({ at: r.at, key, units, current: { temperature_2m: json.current.temperature_2m, weather_code: json.current.weather_code, is_day: json.current.is_day, wind_speed_10m: json.current.wind_speed_10m } })); } catch {}
      require('./plugin-host').refresh(P); require('./home-themes').sync(P);
    }
    return value;
  } catch { r.failedAt = Date.now(); return null; }
}
/** For a scene: null when Show weather is off; else {city, temp|null, unit, condition, icon, day}. ask: start a request when due. */
function weather(P, ask = true) {
  const w = settingsOf(P); if (!w.show) return null;
  const r = rec(P), pl = place(P), units = unitsOf(P), key = keyOf(pl, units), fresh = r.key === key && r.value && Date.now() - r.at < STALE;
  if (ask && (r.key !== key || Date.now() - r.at >= EVERY)) refresh(P).catch(() => {});
  return fresh ? { city: pl.city, ...r.value } : { city: pl.city, temp: null, unit: units === 'f' ? 'F' : 'C', condition: '', icon: '', day: true };
}
/** Settings › Start page: a typed city -> Open-Meteo's best match, saved with its coordinates. '' goes back to the time zone's city. */
async function find(P, name) {
  const s = require('./settings-store').of(P), cur = settingsOf(P);
  if (typeof name !== 'string' || name.trim().length > 80) return { ok: false, error: 'bad-input', message: 'Type a city name' };
  if (!name.trim()) { const r = s.set('weather', { ...cur, city: '', lat: null, lon: null }); return r.ok ? { ok: true, place: place(P) } : r; }
  if (isTest && !base) return { ok: false, error: 'offline', message: 'No weather service in test mode' };
  let hit; try { hit = (await getJson(host('geo') + '/v1/search?' + new URLSearchParams({ name: name.trim(), count: 1, language: 'en', format: 'json' }))).results?.[0]; }
  catch { return { ok: false, error: 'offline', message: 'Could not reach the weather service' }; }
  if (!hit || typeof hit.name !== 'string' || !Number.isFinite(hit.latitude) || !Number.isFinite(hit.longitude)) return { ok: false, error: 'not-found', message: `No place called “${name.trim().slice(0, 40)}”` };
  const r = s.set('weather', { ...cur, city: hit.name.slice(0, 80), lat: Math.round(hit.latitude * 1e4) / 1e4, lon: Math.round(hit.longitude * 1e4) / 1e4 });
  return r.ok ? { ok: true, place: { ...place(P), country: typeof hit.country === 'string' ? hit.country.slice(0, 80) : '' } } : r;
}
function view(P) { const r = rec(P); return { ok: true, settings: settingsOf(P), place: place(P), units: unitsOf(P), weather: weather(P), checkedAt: r.at || 0 }; }
function register(ctx) {
  isTest = !!ctx.isTest;
  require('./settings-store').onAnyChange((P, key) => { if (key !== 'weather') return; const r = rec(P); r.failedAt = 0; refresh(P, { force: true }).catch(() => {}); require('./plugin-host').refresh(P); });
  ctx.handle('weather:get', async (p, { profile }) => { if (p.fresh === true) await refresh(profile); return view(profile); }, 'settings'); // fresh: wait for a request in flight
  ctx.handle('weather:find', async (p, { profile }) => { const r = await find(profile, p.city); if (r.ok) await refresh(profile); return r.ok ? { ...r, ...view(profile) } : r; }, 'settings');
}
module.exports = { weather, country, refresh, find, register, parse, describe, zoneCity, timeText, dateText, hour12, _setBase: url => { base = url || null; for (const r of live.values()) Object.assign(r, { at: 0, key: '', failedAt: 0 }); }, _live: live };

if (require.main === module) {
  const a = require('node:assert/strict');
  a.deepEqual(zoneCity('Europe/Lisbon'), { city: 'Lisbon', lat: 38.7167, lon: -9.1333 }); a.equal(zoneCity('America/Argentina/Buenos_Aires').city, 'Buenos Aires');
  a.ok(Math.abs(zoneCity('America/New_York').lon + 74.0064) < 1e-3, 'seconds in the zone table'); a.equal(zoneCity('UTC'), null); a.equal(zoneCity('Nowhere/Atlantis'), null);
  const v = parse({ current: { temperature_2m: 11.6, weather_code: 61, is_day: 0, wind_speed_10m: 12 } }, 'c');
  a.deepEqual(v, { temp: 12, unit: 'C', day: false, condition: 'rain', icon: 'rain' });
  a.equal(parse({ current: { temperature_2m: 70, weather_code: 0, is_day: 1, wind_speed_10m: 3 } }, 'f').icon, 'sun');
  a.equal(parse({ current: { temperature_2m: 5, weather_code: 0, is_day: 0, wind_speed_10m: 3 } }, 'c').icon, 'moon');
  a.equal(parse({ current: { temperature_2m: 5, weather_code: 2, is_day: 1, wind_speed_10m: 45 } }, 'c').condition, 'windy');
  a.equal(parse({ current: { temperature_2m: 5, weather_code: 2, is_day: 1, wind_speed_10m: 30 } }, 'f').icon, 'wind', '30 mph is windy');
  for (const [code, icon] of [[45, 'fog'], [53, 'rain'], [73, 'snow'], [86, 'snow'], [96, 'rain'], [3, 'cloud']]) a.equal(describe(code, true, 0).icon, icon);
  for (const bad of [null, {}, { current: { temperature_2m: '11', weather_code: 1 } }, { current: { temperature_2m: 11, weather_code: 1.5 } }, { current: { temperature_2m: 900, weather_code: 1 } }]) a.throws(() => parse(bad, 'c'));
  const d = new Date(2026, 9, 25, 21, 41); a.equal(timeText(d, false), '21:41'); a.equal(timeText(d, true), '9:41 PM'); a.equal(timeText(new Date(2026, 9, 25, 7, 5), false), '07:05');
  a.equal(dateText(d, 'IE'), 'Sun 25 Oct'); a.equal(dateText(d, 'US'), 'Sun Oct 25'); a.equal(typeof hour12(), 'boolean');
  console.log('scene-info self-check ok');
}
