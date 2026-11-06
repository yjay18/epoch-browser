// Pass 5f (ARCHITECTURE.md 24): the Hong Kong street as start page and transition, its live signs, the weather from a
// local stand-in for Open-Meteo (never the real network) and the open-a-dashboard message. Views made here render
// offscreen, so the scene really draws in this hidden test window. Throwaway profile only.
'use strict';
const http = require('node:http');
module.exports = async h => {
  const { S, check, until, sleep, tabs, P0, mainExports, esc } = h;
  const { app } = require('electron'), plugins = require('../plugins'), host = require('../plugin-host'), SI = require('../scene-info'), D = require('../dashboards');
  const themes = require('../home-themes'), backgroundId = themes.backgroundId;
  themes.backgroundId = P => P.id === P0.id ? require('../plugins').of(P).data.background : backgroundId(P);
  const settings = require('../settings-store').of(P0), store = plugins.of(P0), saved = JSON.parse(JSON.stringify(store.data)), savedWeather = settings.get('weather');
  const Wr = mainExports.windowOf(P0), prefs = Wr.viewPrefs, hadOffscreen = Object.hasOwn(prefs, 'offscreen');
  const hits = []; let reply = { current: { time: '2026-10-25T21:30', temperature_2m: 11.6, weather_code: 61, is_day: 0, wind_speed_10m: 12 } }, broken = false;
  const fake = http.createServer((req, res) => {
    hits.push(req.url); res.setHeader('content-type', 'application/json');
    if (broken) { res.statusCode = 503; return res.end('{}'); }
    if (req.url.startsWith('/v1/search')) return res.end(JSON.stringify(/name=Nowhere/.test(req.url) ? {} : { results: [{ name: 'Porto', latitude: 41.1579, longitude: -8.6291, country: 'Portugal' }] }));
    res.end(JSON.stringify(reply));
  });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${fake.address().port}`, forecasts = () => hits.filter(u => u.startsWith('/v1/forecast'));
  const js = (wc, code) => wc.executeJavaScript(code).catch(e => ({ error: e.message }));
  const state = wc => js(wc, 'window.hkStreet ? hkStreet.state() : null');
  const ctxOf = wc => js(wc, 'dotPlugin.getContext()');
  const homeId = () => tabs.homeTab({ create: true }), hwc = () => tabs.wcOf(homeId());
  const settled = () => until(() => !host.transitions.has(P0.id), 12000);
  const goHome = async () => { if (tabs.list().tabs.find(t => t.id === tabs.activeId())?.internal === 'dashboard') { await S('dot.dashboards.home()'); await settled(); } tabs.activate(homeId()); };
  const streetReady = () => until(async () => hwc()?.getURL().startsWith('dot-plugin://hk-street/') && (await state(hwc()))?.ready === true, 15000);
  const watchStop = r => { const out = { reason: null }; const stop = r.stop; r.stop = reason => { out.reason ??= reason; out.at = Date.now(); return stop(reason); }; return out; };
  const pixels = img => img.toBitmap();
  const meanDiff = (a, b) => { if (a.length !== b.length || !a.length) return 255; let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4 * 3); };
  try {
    settings.set('weather', { show: true, city: 'Lisbon', lat: 38.7223, lon: -9.1393, units: 'c' });
    SI._setBase(BASE); Object.assign(prefs, { offscreen: true }); // every view made from here on draws offscreen
    await goHome(); store.configure({ background: 'hk-street', transitions: { default: 'hk-street', random: [], pairs: {} } }); // the start page is remade, offscreen
    check('the start page is the Hong Kong street, drawing', !!await streetReady(), await state(hwc()));
    check('the street is the default transition too, and Road stays available', plugins.transition(P0, 'home', 'work') === 'hk-street' && store.list().some(p => p.id === 'road' && p.provides.includes('background')));

    // ---- live info through the scene context
    let c = await until(async () => { const x = await ctxOf(hwc()); return x?.weather?.temp === 12 && x; }, 8000);
    check('the start page gets the time, date, weather and dashboard names', !!c && /^\d{1,2}:\d{2}( [AP]M)?$/.test(c.time) && /^[A-Z][a-z]{2} /.test(c.date) && c.weather.icon === 'rain' && c.weather.condition === 'rain'
      && ['work', 'personal', 'studio'].every(s => c.dashboards.some(d => d.slug === s)) && c.visible === true, c);
    let st = await state(hwc());
    check('its live signs carry them', !!c && st.signs['info:time'] === c.time.toUpperCase() && st.signs['info:date'] === c.date.toUpperCase() && st.signs['info:weather'] === '☂ 12° RAIN'
      && ['work', 'personal', 'studio'].every(n => Object.values(st.signs).includes('d:' + c.dashboards.find(d => d.slug === n).name)), st.signs);
    const q = forecasts().at(-1) || '';
    check('the forecast asks Open-Meteo for the city, current values only', /latitude=38\.7223/.test(q) && /longitude=-9\.1393/.test(q) && q.includes('current=temperature_2m%2Cweather_code%2Cis_day%2Cwind_speed_10m') && !/fahrenheit/.test(q), q);
    reply = { current: { temperature_2m: 30.2, weather_code: 73, is_day: 1, wind_speed_10m: 4 } };
    settings.set('weather', { show: true, city: 'Lisbon', lat: 38.7223, lon: -9.1393, units: 'f' });
    c = await until(async () => { const x = await ctxOf(hwc()); return x?.weather?.unit === 'F' && x; }, 8000);
    check('Open-Meteo replies are parsed: Fahrenheit, snow', !!c && c.weather.temp === 30 && c.weather.icon === 'snow' && /temperature_unit=fahrenheit/.test(forecasts().at(-1)), c && c.weather);
    const SET = tabs.openSettings(); await until(() => !tabs.wcOf(SET).isLoading() && tabs.wcOf(SET).getURL().includes('settings'));
    const swc = tabs.wcOf(SET), I = code => swc.executeJavaScript(code);
    await I(`openSettingsSection('startpage'); true`);
    await until(() => I(`!!document.getElementById('wxForm')`), 5000);
    await I(`document.getElementById('wxCity').value = 'Porto'; document.getElementById('wxForm').requestSubmit(); true`);
    await until(() => settings.get('weather').city === 'Porto', 5000);
    check('a typed city is looked up and saved with its coordinates', settings.get('weather').lat === 41.1579 && settings.get('weather').lon === -8.6291 && hits.some(u => u.startsWith('/v1/search') && /name=Porto/.test(u)), settings.get('weather'));
    let r;
    r = await I(`dotInternal.weather.find('Nowhere')`); check('an unknown city says so and keeps the old one', r.error === 'not-found' && settings.get('weather').city === 'Porto', r);
    await until(() => forecasts().some(u => /latitude=41\.1579/.test(u)), 5000);
    check('Settings › Start page shows the city and the weather', !!await until(() => I(`document.getElementById('wxNow').textContent.startsWith('Porto · ') && document.getElementById('wxCity').value === 'Porto'`), 5000), await I(`document.getElementById('wxNow').textContent`));
    broken = true; settings.set('weather', { show: true, city: 'Faro', lat: 37.0194, lon: -7.9304, units: 'c' });
    c = await until(async () => { const x = await ctxOf(hwc()); return x?.weather?.city === 'Faro' && x; }, 8000);
    st = await state(hwc());
    check('no reply: the weather sign shows a dash', !!c && c.weather.temp === null && st.signs['info:weather'] === '—', { w: c && c.weather, sign: st.signs['info:weather'] });
    broken = false;
    await I(`document.getElementById('wxShow').click(); true`);
    await until(() => settings.get('weather').show === false, 5000); const before = forecasts().length;
    await SI.refresh(P0, { force: true }); host.refresh(P0); await sleep(600);
    c = await ctxOf(hwc()); st = await state(hwc());
    check('Show weather off: no request at all, and the frame turns into a hotel sign', forecasts().length === before && c.weather === null && st.signs['info:weather'] === 'HOTEL', { n: forecasts().length - before, w: c.weather });
    await I(`document.getElementById('wxShow').click(); true`); await until(() => settings.get('weather').show === true, 5000);
    tabs.close(SET);

    // ---- the start page pauses while hidden
    await goHome(); await streetReady();
    const f0 = (await state(hwc())).frames; await sleep(700); const f1 = (await state(hwc())).frames;
    const other = tabs.openSettings();
    st = await until(async () => { const x = await state(hwc()); return x?.paused && x; }, 5000);
    const f2 = (await state(hwc())).frames; await sleep(800); const f3 = (await state(hwc())).frames;
    tabs.activate(homeId()); await until(async () => (await state(hwc()))?.paused === false, 5000); await sleep(500); const f4 = (await state(hwc())).frames;
    check('the start page draws while shown, stops while hidden and starts again', f1 > f0 && !!st && f3 === f2 && f4 > f3, { f0, f1, f2, f3, f4 });
    check('idle, it draws at 30 frames a second (not 15)', f1 - f0 <= Math.ceil(.7 * 30) + 2 && f1 - f0 >= 14, f1 - f0);
    tabs.close(other); tabs.activate(homeId()); await until(async () => (await state(hwc()))?.paused === false, 5000);
    const a0 = (await state(hwc())).frames, ta = Date.now();
    for (let i = 0; i < 24; i++) { hwc().sendInputEvent({ type: 'mouseMove', x: 200 + i * 8, y: 300 }); await sleep(30); } // the pointer about: every animation frame
    const fps = ((await state(hwc())).frames - a0) / ((Date.now() - ta) / 1000);
    check('with the pointer about it draws faster than 30 frames a second, 60 at most', fps > 34 && fps < 64, fps);
    hwc().sendInputEvent({ type: 'mouseMove', x: 4, y: 4 });

    // ---- the transition starts from the start page's very picture
    await streetReady(); const C = Date.now() / 1000;
    await js(hwc(), `hkStreet.hold({ clock: ${C} })`); await sleep(150); const A = pixels(await hwc().capturePage());
    const homeView = tabs.viewOf(homeId());
    await S(`dot.dashboards.open('work')`);
    let tr = host.transitions.get(P0.id), held = !!tr && tr.held.has(homeView) && homeView.getVisible();
    check('going to a dashboard holds the start page on screen under the overlay', held, { tr: !!tr });
    const twc = tr.view.webContents; await until(async () => (await state(twc))?.ready, 5000);
    check('...until the overlay has drawn its first frame', !!await until(() => !tr.held.size && !homeView.getVisible(), 3000));
    await js(twc, `hkStreet.hold({ t: 0, clock: ${C} })`); await sleep(150); const B = pixels(await twc.capturePage());
    const d = meanDiff(A, B);
    check('the transition\'s first frame is the start page\'s frame', d < 1.5, { meanDiff: d, a: A.length, b: B.length });
    host.endTransition(P0); await goHome();

    // ---- keyboard users keep the bar: "/" on the street opens the command menu
    await streetReady(); hwc().sendInputEvent({ type: 'keyDown', keyCode: '/' }); hwc().sendInputEvent({ type: 'char', keyCode: '/' });
    check('"/" on the street start page opens the command menu', !!await until(() => S(`document.activeElement.id === 'cmd' && document.querySelector('#cmd').value === '/' && !document.querySelector('#menu').hidden`), 3000));
    await S(`(c => c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))(document.querySelector('#cmd'))`); await until(() => S(`document.querySelector('#menu').hidden`), 3000);

    // ---- a click on a sign opens that dashboard; the host opens only a real one, after a real click
    await streetReady(); await sleep(300);
    await js(hwc(), `dotPlugin.openDashboard('work')`); await sleep(500);
    check('without a click a background cannot open a dashboard', !host.transitions.has(P0.id) && tabs.activeId() === homeId());
    const click = (wc, x, y) => { for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 }); };
    click(hwc(), 20, 20); await js(hwc(), `dotPlugin.openDashboard('settings'); dotPlugin.openDashboard('nope')`); await sleep(500);
    check('after a click, a name that is not one of the profile\'s dashboards opens nothing', !host.transitions.has(P0.id) && tabs.activeId() === homeId());
    const rects = await js(hwc(), 'hkStreet.signRects()'), W0 = await js(hwc(), 'innerWidth'), rect = rects.find(x => x.slug === 'personal'), cx = Math.round(rect.x + rect.w / 2), cy = Math.round(rect.y + rect.h / 2);
    hwc().sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
    check('hovering a dashboard\'s sign brightens it', !!await until(async () => (await state(hwc()))?.gains?.[rect.key] > 1.3, 3000), (await state(hwc()))?.gains);
    click(hwc(), cx, cy);
    tr = await until(() => host.transitions.get(P0.id), 3000);
    check('clicking the Personal sign opens Personal with the transition', !!tr && Wr.dashboardName === 'personal' && tabs.list().tabs.find(t => t.id === tabs.activeId())?.internal === 'dashboard', { name: Wr.dashboardName, rect });
    const fl = tr && await until(async () => (await state(tr.view.webContents))?.flight, 5000);
    check('...and flies to that sign: its slot, and its side of the street', !!fl && fl.slot === rect.slot && fl.side === (rect.x + rect.w / 2 > W0 / 2 ? 1 : -1), { fl, rect, W0 });
    await settled();
    const bg = D.backgrounds.get(P0.id);
    if (bg) { await until(async () => (await state(bg.view.webContents))?.ready, 5000); click(bg.view.webContents, 30, 30); await js(bg.view.webContents, `dotPlugin.openDashboard('work')`); await sleep(500); }
    check('a dashboard\'s own background cannot open dashboards', !host.transitions.has(P0.id) && Wr.dashboardName === 'personal', { bg: !!bg });
    tr = host.startTransition(P0, 'personal', 'studio'); await until(async () => (await state(tr.view.webContents))?.ready, 5000);
    click(tr.view.webContents, 30, 30); await js(tr.view.webContents, `dotPlugin.openDashboard('work')`); await sleep(500);
    check('a transition cannot open dashboards', Wr.dashboardName === 'personal', Wr.dashboardName); host.endTransition(P0);

    // ---- the whole flight, the door step and the hand-off: 2.8 s whichever sign (54), down the street as far as the
    // destination's sign and round to its side. The sign's side on the start page says which way the camera must turn.
    const sideOf = slug => { const r = rects.find(x => x.slug === slug); return r ? (r.x + r.w / 2 > W0 / 2 ? 1 : -1) : 0; };
    const fly = async slug => {
      await goHome(); await streetReady();
      const t0 = Date.now(); await S(`dot.dashboards.open('${slug}')`); const t = host.transitions.get(P0.id), end = watchStop(t), tw = t.view.webContents;
      // start: the click to the first frame (the view loads and builds the world); flight: that frame to the hand-off
      let marks = {}, flight = null, build = null, seen = 0; while (host.transitions.has(P0.id) && Date.now() - t0 < 12000) { const s = await state(tw); if (s?.marks) marks = s.marks; if (s?.flight) flight = s.flight; if (s?.ready && !seen) { seen = Date.now(); build = await js(tw, 'hkStreet.build?.ms'); } await sleep(25); }
      return { reason: end.reason, ms: end.at - t0, start: seen - t0, flight: end.at - seen, build, marks, path: flight };
    };
    const work = await fly('work');
    // 2.8 s from the first frame (less up to two frames before ready; at worst ready's 250 ms fallback), and that first
    // frame within 2.5 s of the click (the view, the page and the world it builds)
    const flew = f => f.reason === 'done' && f.flight > 2500 && f.flight < 3100 && f.start < 2500;
    check('the transition flies to the shop, opens its doors, goes through and hands off with done() 2.8 s after its first frame, which shows inside 2.5 s', flew(work) && work.marks.door >= .99 && work.marks.inside === true, work);
    check('the Work dashboard is showing after the hand-off', tabs.list().tabs.find(t => t.id === tabs.activeId())?.internal === 'dashboard' && Wr.dashboardName === 'work');
    const studio = await fly('studio');
    check('Work\'s sign is on the right: the camera turns right; Studio\'s is on the left: it turns left', sideOf('work') === 1 && work.path?.side === 1 && work.path.yaw === 90 && sideOf('studio') === -1 && studio.path?.side === -1 && studio.path.yaw === -90, { work: work.path, studio: studio.path });
    check('a farther sign is a longer flight in the same time', flew(studio) && studio.path.length - work.path.length > 15 && work.path.end === studio.path.end && Math.abs(studio.flight - work.flight) < 250,
      { work: [work.path?.length, work.flight, work.start, work.build], studio: [studio.path?.length, studio.flight, studio.start, studio.build] });
    // /home: a short calm fade back to the street
    const h0 = Date.now(); await S('dot.dashboards.home()'); tr = host.transitions.get(P0.id); const back = watchStop(tr);
    const cover = await until(async () => { const s = await state(tr.view.webContents); return s && s; }, 3000);
    await settled();
    check('/home fades calmly back to the start page', back.reason === 'done' && back.at - h0 < 1500 && !!cover && Object.keys(cover.signs).length === 0 && tabs.activeId() === homeId(), { reason: back.reason, ms: back.at - h0 });
    // Esc skips
    await streetReady(); await S(`dot.dashboards.open('studio')`); tr = host.transitions.get(P0.id); const skip = watchStop(tr);
    await until(async () => (await state(tr.view.webContents))?.ready, 5000); await sleep(300); esc();
    check('Esc skips the flight', !!await until(() => skip.reason === 'skip', 2000) && Wr.dashboardName === 'studio', skip);
    await goHome();

    // ---- reduced motion: a still start page, and a fade to the shop and into the dashboard
    const reduce = wc => { if (!wc.debugger.isAttached()) wc.debugger.attach(); return wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); };
    await reduce(hwc()); hwc().reload(); await streetReady();
    const r0 = await state(hwc()); await sleep(800); const r1 = await state(hwc());
    check('reduced motion: the start page is still (it draws only when something changes)', r0.reduce === true && r1.frames - r0.frames <= 1, { r0: r0.frames, r1: r1.frames, reduce: r0.reduce });
    const onCreated = (_e, wc) => { reduce(wc).catch(() => {}); };
    app.on('web-contents-created', onCreated);
    const m0 = Date.now(); await S(`dot.dashboards.open('work')`); tr = host.transitions.get(P0.id); const rm = watchStop(tr);
    app.removeListener('web-contents-created', onCreated);
    // Timed from the first frame, as the flight above: loading the view and building the world is the start, not the fade.
    let rs = null, seen = 0; while (host.transitions.has(P0.id) && Date.now() - m0 < 8000) { rs = (await state(tr.view.webContents)) || rs; if (rs?.ready && !seen) seen = Date.now(); await sleep(25); }
    const fade = rm.at - seen, start = seen - m0;
    check('reduced motion: the transition fades to the shop and into the dashboard in about a second, without flying', rm.reason === 'done' && !!seen && fade > 700 && fade < 1500 && start < 2500 && rs?.flight?.end === 1 && rs?.reduce === true && !(rs?.marks?.door > 0), { reason: rm.reason, fade, start, rs });
    hwc().debugger.detach();
  } finally {
    themes.backgroundId = backgroundId;
    host.endTransition(P0);
    if (!hadOffscreen) delete prefs.offscreen;
    SI._setBase(null); settings.set('weather', savedWeather); fake.close();
    store.configure({ background: saved.background, transitions: saved.transitions });
    await goHome().catch(() => {});
  }
};
