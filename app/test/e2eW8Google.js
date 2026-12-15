// Hidden loopback identity fixtures and the existing disposable Chromium importer. No owner profiles or network.
'use strict';
const http = require('node:http'), path = require('node:path');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const G = require('../google-signin'), settings = require('../settings-store').of(P0), importer = require('../importers');
  const previous = tabs.activeId(), saved = settings.get('googleSignIn'), opened = [], hits = [];
  const snapshot = `({ua:navigator.userAgent,appVersion:navigator.appVersion,platform:navigator.platform,uad:typeof navigator.userAgentData,brands:navigator.userAgentData?.brands.map(b=>b.brand).join(),chrome:typeof globalThis.chrome,webdriver:navigator.webdriver})`;
  const frameSnapshot = `({ua:w.navigator.userAgent,brands:w.navigator.userAgentData.brands.map(b=>b.brand).join(),app:typeof w.chrome.app,webdriver:w.navigator.webdriver,
    source:w.Function.prototype.toString.call(Function.prototype.toString),prototypes:[w.Function.prototype.toString,w.Object.getOwnPropertyDescriptor(w.Navigator.prototype,'userAgent').get,w.navigator.userAgentData.getHighEntropyValues,w.chrome.app.getDetails,w.chrome.loadTimes].every(fn=>Object.getPrototypeOf(fn)===w.Function.prototype),
    objects:[w.chrome,w.chrome.app,w.chrome.app.InstallState,w.chrome.app.RunningState,w.chrome.csi(),w.chrome.loadTimes()].every(v=>Object.getPrototypeOf(v)===w.Object.prototype&&v.constructor===w.Object)})`;
  const frameOK = v => v?.ua === chromeUA && /Google Chrome/.test(v.brands) && v.app === 'object' && v.webdriver === false && /\[native code\]/.test(v.source) && v.prototypes && v.objects;
  const server = http.createServer((req, res) => {
    hits.push({ host: req.headers.host.split(':')[0], path: req.url, headers: req.headers });
    const p = req.url.split('?')[0]; res.setHeader('Cache-Control', 'no-store');
    if (/\/(worker|module|shared)\.js$/.test(p)) {
      res.setHeader('Content-Type', 'text/javascript');
      const report = `navigator.userAgentData.getHighEntropyValues(['uaFullVersion']).then(h=>({...${snapshot},version:h.uaFullVersion,scriptURL:location.href}))`;
      return res.end(p.endsWith('/shared.js') ? `onconnect=e=>{${report}.then(v=>e.ports[0].postMessage(v));};` : `${report}.then(v=>postMessage(v));`);
    }
    if (p === '/sw.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(`self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('message',e=>{e.ports[0].postMessage(${snapshot});fetch('/sw-request');});`); }
    res.setHeader('Content-Type', 'text/html');
    if (p === '/passkey' || p === '/passkey-child') return res.end(require('./e2eW10Passkey').fixture(p === '/passkey-child'));
    if (p !== '/accounts') res.setHeader('Content-Security-Policy', "worker-src 'self' blob:; script-src 'self' blob:"); res.setHeader('Accept-CH', 'Sec-CH-UA-Arch, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List');
    res.end(`<!doctype html><title>Google sign-in fixture</title><p>Sign-in fixture</p><img src="/pixel" alt="">${p === '/accounts' ? `<img src="http://localhost:${server.address().port}/delegated" alt="">` : ''}`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const at = (p, host = '127.0.0.1') => `http://${host}:${server.address().port}${p}`;
  const owner = mainExports.windowOf(P0), shell = owner.shellView.webContents;
  const load = async (wc, url) => { await wc.loadURL(url); await until(() => !wc.isLoading()); };
  // Sign-in frames/requests/workers use Chrome identity; inherited-frame workers remain native.
  const chromeUA = G.identity('https://accounts.google.com/').ua, hinted = h => /Google Chrome/.test(h?.['sec-ch-ua'] || '');
  const signIn = (v, worker = false) => v.ua === chromeUA && v.appVersion === chromeUA.slice(8) && v.platform === 'MacIntel' && v.uad === 'object' && /Google Chrome/.test(v.brands) && v.webdriver === (worker ? undefined : false) && v.chrome === (worker ? 'undefined' : 'object');
  const nativeWorker = v => /Chrome\//.test(v.ua) && v.uad === 'object' && /Chromium/.test(v.brands) && !/Google Chrome/.test(v.brands) && v.chrome === 'undefined';
  const HIGH = ['sec-ch-ua-arch', 'sec-ch-ua-bitness', 'sec-ch-ua-full-version', 'sec-ch-ua-full-version-list', 'sec-ch-ua-model', 'sec-ch-ua-platform-version', 'sec-ch-ua-wow64', 'sec-ch-ua-form-factors'];
  let fx, IW, failure;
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
    const frame = await wc.executeJavaScript(`(() => { const f = document.createElement('iframe'); document.body.append(f); const w = f.contentWindow;
      try { return ${frameSnapshot}; } finally { f.remove(); } })()`);
    check('W8 Google adopted functions and objects keep their own realm and native strings', frameOK(frame), frame);
    const spoofed = await wc.executeJavaScript(`(() => { const saved=Object.getOwnPropertyDescriptor(window,'origin'),f=document.createElement('iframe');
      try { window.origin='https://different.test';document.body.append(f);const w=frames[length-1];return ${frameSnapshot}; }
      finally { f.remove();Object.defineProperty(window,'origin',saved); } })()`);
    check('W9 Google replaced window.origin cannot skip indexed frame adoption', frameOK(spoofed), spoofed);
    for (const insert of ['box.append(f)', 'box.appendChild(f)', 'box.insertBefore(f,null)', 'box.replaceChildren(f)',
      "box.innerHTML='<iframe></iframe>'", "box.insertAdjacentHTML('beforeend','<iframe></iframe>')"]) {
      const indexed = await wc.executeJavaScript(`(() => { const box=document.createElement('div'),f=document.createElement('iframe');document.body.append(box);
        try { ${insert}; const w=window.frames[window.length-1]; return ${frameSnapshot}; } finally { box.remove(); } })()`);
      check('W8 Google indexed frames are ready after ' + insert, frameOK(indexed), indexed);
    }
    const fragment = await wc.executeJavaScript(`(() => { const box=document.createElement('div'),part=document.createDocumentFragment();document.body.append(box);
      part.append(document.createElement('iframe'));try { box.appendChild(part);const w=window[window.length-1];return ${frameSnapshot}; } finally { box.remove(); } })()`);
    check('W8 Google fragment insertion adopts indexed frames', frameOK(fragment), fragment);
    const beforePopup = new Set(tabs.list().tabs.map(t => t.id));
    wc.sendInputEvent({ type: 'mouseDown', x: 20, y: 20, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x: 20, y: 20, button: 'left', clickCount: 1 });
    const popup = await wc.executeJavaScript(`(() => { const w=open('about:blank');if(!w)return null;try{return ${frameSnapshot};}finally{w.close();} })()`, true);
    for (const t of tabs.list().tabs) if (!beforePopup.has(t.id)) opened.push(t.id);
    await until(() => opened.slice(1).every(id => !tabs.has(id)));
    check('W9 Google self-closing popup leaves no tab behind', tabs.list().tabs.every(t => beforePopup.has(t.id)));
    check('W8 Google popup identity is ready when open returns', frameOK(popup), popup); tabs.activate(id);
    for (const shared of [false, true]) for (const module of [false, true]) {
      const v = await wc.executeJavaScript(`new Promise((resolve,reject)=>{const w=new ${shared ? 'SharedWorker' : 'Worker'}('/${shared ? 'shared' : module ? 'module' : 'worker'}.js',{type:'${module ? 'module' : 'classic'}'}),p=${shared ? 'w.port' : 'w'};
        const stop=()=>${shared ? 'p.close()' : 'w.terminate()'},t=setTimeout(()=>{stop();reject(Error('worker timeout'));},5000);
        p.onmessage=e=>{clearTimeout(t);stop();resolve(e.data)};w.onerror=e=>{clearTimeout(t);stop();reject(Error(e.message||'worker failed'))};${shared ? 'p.start();' : ''}})`);
      check('W9 Google sign-in ' + (shared ? 'shared' : 'dedicated') + ' ' + (module ? 'module' : 'classic') + ' worker identity matches the page', signIn(v, true), v);
    }
    for (const doc of ['blank', 'srcdoc']) for (const shared of [false, true]) for (const module of [false, true]) for (const absolute of [false, true]) {
      const step = `W8 Google ${doc} ${shared ? 'shared' : 'dedicated'} ${module ? 'module' : 'classic'} ${absolute ? 'absolute' : 'relative'} worker`;
      const v = await wc.executeJavaScript(`(async()=>{const f=document.createElement('iframe');
        const ready=${doc === 'srcdoc' ? "new Promise(r=>{f.onload=r;f.srcdoc='<!doctype html><title>Inherited</title>';})" : 'Promise.resolve()'};
        document.body.append(f);await ready;const w=frames[length-1],base=w.document.createElement('base');base.href=location.origin+'/base/';w.document.head.append(base);
        w.origin='https://different.test';
        try{return await new Promise((resolve,reject)=>{const url=${absolute ? "location.origin+'/'" : "'./'"}+${JSON.stringify(shared ? 'shared.js' : module ? 'module.js' : 'worker.js')};
          const worker=new w.${shared ? 'SharedWorker' : 'Worker'}(url,{type:${JSON.stringify(module ? 'module' : 'classic')}}),port=${shared ? 'worker.port' : 'worker'};
          const stop=()=>${shared ? 'port.close()' : 'worker.terminate()'},t=setTimeout(()=>{stop();reject(Error('Inherited worker timed out'));},5000);
          port.onmessage=e=>{clearTimeout(t);stop();resolve(e.data)};worker.onerror=e=>{clearTimeout(t);stop();reject(Error(e.message||'Worker failed to load'))};});}finally{f.remove();}})()`)
        .catch(error => { throw new Error(step + ': ' + error.message, { cause: error }); });
      const expected = at((absolute ? '/' : '/base/') + (shared ? 'shared.js' : module ? 'module.js' : 'worker.js'));
      check(step, nativeWorker(v) && v.scriptURL === expected, v);
    }
    for (const module of [false, true]) {
      const v = await wc.executeJavaScript(`new Promise((resolve,reject)=>{const saved=Object.getOwnPropertyDescriptor(window,'origin');let w;
        try{window.origin='https://different.test';w=new Worker('/${module ? 'module' : 'worker'}.js',${module ? "{type:'module'}" : '{}'});}finally{Object.defineProperty(window,'origin',saved);}
        const t=setTimeout(()=>{w.terminate();reject(Error('Worker timed out'));},5000);w.onmessage=e=>{clearTimeout(t);w.terminate();resolve(e.data)};w.onerror=e=>{clearTimeout(t);w.terminate();reject(Error(e.message))};})`);
      check('W9 Google ' + (module ? 'module' : 'classic') + ' worker identity survives window.origin replacement', signIn(v, true), v);
    }
    // Blob CSP failures are asynchronous; these pages must reach the original script through native construction.
    for (const policy of ['header', 'removed-meta']) {
      await load(wc, at(policy === 'header' ? '/accounts-csp' : '/accounts'));
      if (policy === 'removed-meta') await wc.executeJavaScript(`(() => { const meta=document.createElement('meta');
        meta.httpEquiv='Content-Security-Policy';meta.content="worker-src 'self'; script-src 'self'";document.head.append(meta);meta.remove(); })()`);
      for (const shared of [false, true]) for (const module of [false, true]) {
        const v = await wc.executeJavaScript(`new Promise((resolve,reject)=>{const w=new ${shared ? 'SharedWorker' : 'Worker'}('/${shared ? 'shared' : module ? 'module' : 'worker'}.js',
          {type:'${module ? 'module' : 'classic'}',name:'${policy}-${module}'}),p=${shared ? 'w.port' : 'w'};
          const stop=()=>${shared ? 'p.close()' : 'w.terminate()'},t=setTimeout(()=>{stop();reject(Error('native worker timeout'));},5000);
          p.onmessage=e=>{clearTimeout(t);stop();resolve(e.data)};w.onerror=e=>{clearTimeout(t);stop();reject(Error(e.message||'native worker failed'))};${shared ? 'p.start();' : ''}})`);
        check('W9 Google ' + policy + ' ' + (shared ? 'shared' : 'dedicated') + ' ' + (module ? 'module' : 'classic') + ' worker stays native', nativeWorker(v), v);
      }
    }
    await load(wc, at('/accounts'));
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
    check('W8 Google normal blob-permitted workers retain native identity', nativeWorker(chromeWorker));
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
    check('W8 Google rejected URL shows one short import action', await S("document.querySelectorAll('#googleSignInBar button').length===1 && document.querySelector('#googleSignInBar button').textContent==='Review Google sign-in from Chrome…'"));
    // Read as a call to action, not address text: a filled sans button with >= 4.5:1 label contrast in dark and light
    const looks = async () => S(`(() => { const b = document.querySelector('#googleSignInBar button'), cs = getComputedStyle(b);
      const rgb = c => { const m = c.match(/color\\(srgb ([\\d.]+) ([\\d.]+) ([\\d.]+)/); return m ? m.slice(1, 4).map(Number) : c.match(/[\\d.]+/g).slice(0, 3).map(v => v / 255); };
      const lum = c => rgb(c).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const [a, z] = [lum(cs.backgroundColor), lum(cs.color)].sort((x, y) => y - x), r = b.getBoundingClientRect();
      return { contrast: (a + 0.05) / (z + 0.05), filled: !/rgba\\(0, 0, 0, 0\\)|transparent/.test(cs.backgroundColor), mono: /mono/i.test(cs.fontFamily), height: r.height, width: r.width }; })()`);
    const dark = await looks(), plugins = require('../plugins').of(P0), theme = plugins.data.theme;
    plugins.configure({ theme: 'dot-light' }); await until(() => S("document.documentElement.dataset.epochTheme==='dot-light'")); const light = await looks(); plugins.configure({ theme }); await until(() => S(`document.documentElement.dataset.epochTheme===${JSON.stringify(theme)}`));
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
    const askImport = async () => {
      await until(() => S("!document.getElementById('googleSignInBar').hidden && !document.querySelector('#googleSignInBar button').disabled"));
      await S("document.querySelector('#googleSignInBar button').focus();true"); key('Right'); key('Return');
      return until(() => [...owner.prompts.values()].find(c => c.ask.kind === 'signin-import')?.ask);
    };
    const untouched = async () => !(await wc.session.cookies.get({ name:'w8-google' })).length && wc.getURL() === rejected;
    const review = await askImport();
    check('376 the review names both profiles, affected services and shared scope with Cancel focused',
      review?.safe === 'cancel' && review.origin.includes('Chrome') && review.origin.includes('Default') &&
      review.text.includes(P0.name) && review.text.includes('Google, Gmail and YouTube') && review.text.includes('all spaces') &&
      !!await until(() => S("document.activeElement?.dataset.choice==='cancel' && document.getElementById('prompt').classList.contains('consent-sheet')")));
    key('Escape');
    check('376 Escape leaves the account untouched and restores the review button without a warning',
      !!await until(() => S("document.activeElement===document.querySelector('#googleSignInBar button') && !document.activeElement.disabled && document.querySelector('#googleSignInBar [role=status]').hidden")) &&
      !owner.prompts.has(review.id) && await untouched());
    const stale = await askImport();
    tabs.activate(normal);
    check('376 a tab change cancels review and prevents accepting an obsolete decision',
      !!await until(() => !owner.prompts.has(stale.id)) && !(await invoke('prompt:reply', shell, { id:stale.id, choice:'import' })).ok && await untouched());
    await until(() => S("document.getElementById('googleSignInBar').hidden && !document.querySelector('#googleSignInBar button').disabled"));
    tabs.activate(id);
    const interrupted = await askImport();
    wc.reload();
    check('376 reloading the same address invalidates review',
      !!await until(() => !owner.prompts.has(interrupted.id) && !wc.isLoading()) && await untouched());
    const decision = await askImport();
    await invoke('prompt:reply', shell, { id:decision.id, choice:'import' });
    await until(() => wc.getURL() === next && !wc.isLoading(), 15000);
    const cookies = await wc.session.cookies.get({});
    check('W8 Google action imports only Google cookies then loads continue', cookies.filter(c => c.name === 'w8-google').length === 3 && cookies.filter(c => c.name === 'w8-google').every(G.googleCookie) && !cookies.some(c => c.value === fx.cookieValue && !G.googleCookie(c)) && wc.getURL() === next);
    check('W8 Google successful recovery clears the bar', !!await until(() => S("document.getElementById('googleSignInBar').hidden")));
    for (const c of cookies.filter(c => c.name === 'w8-google')) await wc.session.cookies.remove('https://' + c.domain.replace(/^\./, '') + c.path, c.name);
    const passkeyTab = tabs.create({ url: at('/passkey', 'localhost') }); opened.push(passkeyTab); await loaded(passkeyTab);
    await require('./e2eW10Passkey').verify(tabs.wcOf(passkeyTab), check);
  } catch (error) {
    failure = error;
  } finally {
    const cleanupErrors = [];
    const clean = fn => { try { fn(); } catch (error) { cleanupErrors.push(error); } };
    clean(() => IW?.win.close()); clean(() => importer._setOverrides({})); clean(() => fx?.cleanup());
    clean(() => G._setTestHosts([])); clean(() => settings.set('googleSignIn', saved));
    for (const id of opened.reverse()) clean(() => { if (tabs.has(id)) tabs.close(id); });
    clean(() => { if (tabs.has(previous)) tabs.activate(previous); });
    try { await new Promise(resolve => server.close(resolve)); } catch (error) { cleanupErrors.push(error); }
    if (failure) throw failure;
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'W8 Google cleanup failed');
  }
};
