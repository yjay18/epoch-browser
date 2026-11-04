// Hidden loopback identity fixtures and the existing disposable Chromium importer. No owner profiles or network.
'use strict';
const http = require('node:http'), path = require('node:path');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const G = require('../google-signin'), settings = require('../settings-store').of(P0), importer = require('../importers');
  const previous = tabs.activeId(), saved = settings.get('googleSignIn'), opened = [], hits = [];
  const snapshot = `({ua:navigator.userAgent,appVersion:navigator.appVersion,platform:navigator.platform,uad:typeof navigator.userAgentData,chrome:typeof globalThis.chrome,webdriver:navigator.webdriver})`;
  const server = http.createServer((req, res) => {
    hits.push({ host: req.headers.host.split(':')[0], path: req.url, headers: req.headers });
    const p = req.url.split('?')[0]; res.setHeader('Cache-Control', 'no-store');
    if (p === '/worker.js' || p === '/module.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(`postMessage(${snapshot});`); }
    if (p === '/sw.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(`self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('message',e=>{e.ports[0].postMessage(${snapshot});fetch('/sw-request');});`); }
    res.setHeader('Content-Type', 'text/html'); res.setHeader('Accept-CH', 'Sec-CH-UA-Arch, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List');
    res.end(`<!doctype html><title>Google sign-in fixture</title><p>Sign-in fixture</p><img src="/pixel" alt="">${p === '/accounts' ? `<img src="http://localhost:${server.address().port}/delegated" alt="">` : ''}`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const at = (p, host = '127.0.0.1') => `http://${host}:${server.address().port}${p}`;
  const owner = mainExports.windowOf(P0), shell = owner.shellView.webContents;
  const load = async (wc, url) => { await wc.loadURL(url); await until(() => !wc.isLoading()); };
  // Sign-in claims the Chrome the engine is, in every realm and request (the Firefox claim was contradicted by the same page's gstatic requests and script-made frames)
  const chromeUA = G.identity('https://accounts.google.com/').ua, hinted = h => /Google Chrome/.test(h?.['sec-ch-ua'] || '');
  const signIn = (v, worker = false) => v.ua === chromeUA && v.appVersion === chromeUA.slice(8) && v.platform === 'MacIntel' && v.uad === 'object' && v.webdriver === (worker ? undefined : false) && v.chrome === (worker ? 'undefined' : 'object');
  const HIGH = ['sec-ch-ua-arch', 'sec-ch-ua-bitness', 'sec-ch-ua-full-version', 'sec-ch-ua-full-version-list', 'sec-ch-ua-model', 'sec-ch-ua-platform-version', 'sec-ch-ua-wow64', 'sec-ch-ua-form-factors'];
  let fx, IW;
  try {
    // an earlier suite's space switch can leave a transition running (no frames when hidden, so it waits out its 10 s cap); Escape would skip it instead of reaching the bar
    require('../plugin-host').endTransition(P0);
    check('W8 Google runner stays hidden', !owner.win.isVisible());
    G._setTestHosts(['127.0.0.1']); settings.set('googleSignIn', { enabled: true });
    const id = tabs.create({ url: at('/accounts') }); opened.push(id); await loaded(id); const wc = tabs.wcOf(id);
    const main = await wc.executeJavaScript(snapshot); check('W8 Google sign-in main world claims the Chrome it runs on', signIn(main), main);
    const hit = hits.find(h => h.path === '/accounts');
    const he = await wc.executeJavaScript("navigator.userAgentData.getHighEntropyValues(['architecture','platformVersion','uaFullVersion'])");
    check('W8 Google sign-in requests send the Chrome UA and every hint Google asks for, matching the page', hit?.headers['user-agent'] === chromeUA && hinted(hit.headers) && HIGH.every(k => k in hit.headers)
      && hit.headers['sec-ch-ua-arch'] === `"${he.architecture}"` && hit.headers['sec-ch-ua-platform-version'] === `"${he.platformVersion}"` && hit.headers['sec-ch-ua-full-version'] === `"${he.uaFullVersion}"`, { headers: hit?.headers, he });
    await until(() => hits.some(h => h.path === '/pixel') && hits.some(h => h.path === '/delegated'));
    check('W8 Google subresources, other hosts included, use the same identity', hits.every(h => h.headers['user-agent'] === chromeUA && hinted(h.headers)) && HIGH.every(k => k in hits.find(h => h.path === '/delegated').headers));
    const frame = await wc.executeJavaScript(`(() => { const f = document.createElement('iframe'); document.body.append(f); const w = f.contentWindow, d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent').get;
      const r = { ua: w.navigator.userAgent, brands: w.navigator.userAgentData.brands.map(b => b.brand).join(), app: typeof w.chrome.app, loadTimes: typeof w.chrome.loadTimes, webdriver: w.navigator.webdriver, source: w.Function.prototype.toString.call(d) }; f.remove(); return r; })()`);
    check('W8 Google script-made frames show the same Chrome, not Electron\'s empty window.chrome', frame.ua === chromeUA && /Google Chrome/.test(frame.brands) && frame.app === 'object' && frame.loadTimes === 'function' && frame.webdriver === false && frame.source === 'function get userAgent() { [native code] }', frame);
    for (const module of [false, true]) {
      const v = await wc.executeJavaScript(`new Promise((resolve,reject)=>{const w=new Worker('/${module ? 'module' : 'worker'}.js',${module ? "{type:'module'}" : '{}'});const t=setTimeout(()=>{w.terminate();reject(Error('Worker timed out'));},5000);w.onmessage=e=>{clearTimeout(t);w.terminate();resolve(e.data)};w.onerror=e=>{clearTimeout(t);reject(Error(e.message))};})`);
      check('W8 Google ' + (module ? 'module' : 'classic') + ' worker matches the page', signIn(v, true), v);
    }
    const sw = await wc.executeJavaScript(`(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;const registrations=await navigator.serviceWorker.getRegistrations();const worker=registrations[0].active;return new Promise((resolve,reject)=>{const p=new MessageChannel(),t=setTimeout(()=>reject(Error('Service worker timed out')),5000);p.port1.onmessage=e=>{clearTimeout(t);resolve(e.data)};worker.postMessage('identity',[p.port2]);});})()`);
    check('W8 Google service worker matches the page', signIn(sw, true), sw);
    await until(() => hits.some(h => h.path === '/sw-request'));
    check('W8 Google service worker requests keep the same UA and hints', hits.find(h => h.path === '/sw-request')?.headers['user-agent'] === chromeUA && hinted(hits.find(h => h.path === '/sw-request')?.headers));
    await wc.executeJavaScript('navigator.serviceWorker.getRegistrations().then(rs=>Promise.all(rs.map(r=>r.unregister())))');
    const normal = tabs.create({ url: at('/normal', 'localhost') }); opened.push(normal); await loaded(normal); const nwc = tabs.wcOf(normal);
    const chrome = await nwc.executeJavaScript(snapshot), nh = hits.find(h => h.path === '/normal');
    check('W8 Google normal host retains Chrome identity', /Chrome\//.test(chrome.ua) && chrome.uad === 'object' && chrome.chrome === 'object' && chrome.webdriver === false && /Google Chrome/.test(nh?.headers['sec-ch-ua']) && nh.headers['user-agent'] === chrome.ua);
    check('W8 Google native PDF lists stay available', await nwc.executeJavaScript('navigator.pdfViewerEnabled && navigator.plugins instanceof PluginArray && navigator.plugins.length===5 && navigator.mimeTypes instanceof MimeTypeArray && navigator.mimeTypes.length===2'));
    const chromeWorker = await nwc.executeJavaScript(`new Promise((resolve,reject)=>{const w=new Worker('/worker.js');w.onmessage=e=>{w.terminate();resolve(e.data)};w.onerror=e=>reject(Error(e.message));setTimeout(()=>reject(Error('Worker timed out')),5000);})`);
    check('W8 Google normal workers retain Chrome identity', chromeWorker.ua === chrome.ua && chromeWorker.uad === 'object');
    const setTab = tabs.openSettings(); opened.push(setTab); await loaded(setTab);
    await tabs.wcOf(setTab).executeJavaScript("openSettingsSection('privacy');true");
    await until(() => tabs.wcOf(setTab).executeJavaScript("document.getElementById('googleSignInOn').checked"));
    await tabs.wcOf(setTab).executeJavaScript("document.getElementById('googleSignInOn').click();true");
    await until(() => !settings.get('googleSignIn').enabled);
    tabs.activate(id); await load(wc, at('/setting-off'));
    const offFrame = await wc.executeJavaScript("(() => { const f = document.createElement('iframe'); document.body.append(f); const r = typeof f.contentWindow.chrome.app; f.remove(); return r; })()");
    check('W8 Google disabling compatibility keeps Chrome but drops the sign-in extras', (await wc.executeJavaScript(snapshot)).ua === chromeUA && hinted(hits.find(h => h.path === '/setting-off')?.headers)
      && !('sec-ch-ua-arch' in hits.find(h => h.path === '/setting-off').headers) && offFrame === 'undefined');
    settings.set('googleSignIn', { enabled: true });
    await require('../incognito').open(P0); const Pi = require('../incognito').childOf(P0); IW = mainExports.windowOf(Pi); await IW.shellReady;
    const privateId = IW.tabs.create({ url: at('/private') });
    await until(() => IW.tabs.wcOf(privateId) && !IW.tabs.wcOf(privateId).isLoading());
    const priv = await IW.tabs.wcOf(privateId).executeJavaScript(snapshot); check('W8 Google private identity matches normal sign-in', signIn(priv) && !IW.win.isVisible(), priv);
    const next = at('/continued'), rejected = at('/v3/signin/rejected?continue=' + encodeURIComponent(next));
    await load(IW.tabs.wcOf(privateId), rejected);
    check('W8 Google private windows never offer or run import', !(await invoke('google-signin:state', IW.shellView.webContents, {})).rejected && (await invoke('google-signin:import', IW.shellView.webContents, { tabId: privateId })).error === 'incognito');
    tabs.activate(id); await load(wc, rejected);
    await until(() => S("!document.getElementById('googleSignInBar').hidden"));
    check('W8 Google rejected URL shows one short import action', await S("document.querySelectorAll('#googleSignInBar button').length===1 && document.querySelector('#googleSignInBar button').textContent==='Import Google sign-in from Chrome'"));
    // Read as a call to action, not address text: a filled sans button with >= 4.5:1 label contrast in dark and light
    const looks = async () => S(`(() => { const b = document.querySelector('#googleSignInBar button'), cs = getComputedStyle(b);
      const rgb = c => { const m = c.match(/color\\(srgb ([\\d.]+) ([\\d.]+) ([\\d.]+)/); return m ? m.slice(1, 4).map(Number) : c.match(/[\\d.]+/g).slice(0, 3).map(v => v / 255); };
      const lum = c => rgb(c).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const [a, z] = [lum(cs.backgroundColor), lum(cs.color)].sort((x, y) => y - x), r = b.getBoundingClientRect();
      return { contrast: (a + 0.05) / (z + 0.05), filled: !/rgba\\(0, 0, 0, 0\\)|transparent/.test(cs.backgroundColor), mono: /mono/i.test(cs.fontFamily), height: r.height, width: r.width }; })()`);
    const dark = await looks(), plugins = require('../plugins').of(P0), theme = plugins.data.theme;
    plugins.configure({ theme: 'dot-light' }); await until(() => S("document.documentElement.dataset.dotTheme==='dot-light'")); const light = await looks(); plugins.configure({ theme }); await until(() => S(`document.documentElement.dataset.dotTheme===${JSON.stringify(theme)}`));
    check('W8 Google import reads as a filled button in dark and light', [dark, light].every(v => v.filled && !v.mono && v.contrast >= 4.5 && v.height >= 24 && v.width > 150), { dark, light });
    const tip = await S(`(() => { const t = document.querySelector('#tabs .tab[title]'); if (!t) return null; const before = t.title;
      t.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); const quiet = !t.hasAttribute('title');
      t.dispatchEvent(new PointerEvent('pointerout', { bubbles: true })); return quiet && t.title === before; })()`);
    check('W8 Google tab tooltips stay quiet over the visible import action', tip === true, tip);
    check('W8 Google rejects web and internal import senders', (await invoke('google-signin:import', wc, { tabId: id })).error === 'forbidden' && (await invoke('google-signin:import', tabs.wcOf(setTab), { tabId: id })).error === 'forbidden');
    check('W8 Google never attaches CDP to sign-in fixtures', !wc.debugger.isAttached());
    let blocked = false; try { wc.debugger.attach(); } catch { blocked = true; } check('W8 Google CDP attachment is refused', blocked);
    fx = require('../importers/fixture').fixture();
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(fx.profile, 'Network/Cookies'));
    const add = db.prepare('INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const h of ['.google.com', '.youtube.com', '.gmail.com', '.google.com.evil.test']) add.run(h, 'w8-google', '', require('../importers/fixture').encrypt(Buffer.concat([require('node:crypto').createHash('sha256').update(h).digest(), Buffer.from(fx.cookieValue)]), fx.secret), '/', (BigInt(Date.now()) + 11644473600000n + 86400000n) * 1000n, 1, 1, 1, 1, 1, 2, ''); db.close();
    importer._setOverrides({ profilePaths: { chrome: fx.profile }, secretProvider: () => fx.secret });
    const key = keyCode => { shell.sendInputEvent({ type: 'keyDown', keyCode }); if (keyCode === 'Return') shell.sendInputEvent({ type: 'char', keyCode: '\r' }); shell.sendInputEvent({ type: 'keyUp', keyCode }); };
    await S("document.querySelector('#googleSignInBar button').focus();true"); key('Escape');
    check('W8 Google Escape dismisses the bar and restores the address field', !!await until(() => S("document.getElementById('googleSignInBar').hidden && document.activeElement.id==='cmd'")));
    // Escape already hid the bar, so wait for the bar's own refresh to see the other tab (it clears the status) before switching back
    await S("document.querySelector('#googleSignInBar [role=status]').textContent='seen';true");
    tabs.activate(normal); await until(() => S("document.getElementById('googleSignInBar').hidden && document.querySelector('#googleSignInBar [role=status]').textContent===''")); tabs.activate(id); await until(() => S("!document.getElementById('googleSignInBar').hidden"));
    await S("document.querySelector('#googleSignInBar button').focus();true"); key('Right'); key('Return');
    await until(() => wc.getURL() === next && !wc.isLoading(), 15000);
    const cookies = await wc.session.cookies.get({});
    check('W8 Google action imports only Google cookies then loads continue', cookies.filter(c => c.name === 'w8-google').length === 3 && cookies.filter(c => c.name === 'w8-google').every(G.googleCookie) && !cookies.some(c => c.value === fx.cookieValue && !G.googleCookie(c)) && wc.getURL() === next);
    check('W8 Google successful recovery clears the bar', !!await until(() => S("document.getElementById('googleSignInBar').hidden")));
    for (const c of cookies.filter(c => c.name === 'w8-google')) await wc.session.cookies.remove('https://' + c.domain.replace(/^\./, '') + c.path, c.name);
  } finally {
    IW?.win.close(); importer._setOverrides({}); fx?.cleanup(); G._setTestHosts([]); settings.set('googleSignIn', saved);
    for (const id of opened.reverse()) if (tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    await new Promise(resolve => server.close(resolve));
  }
};
