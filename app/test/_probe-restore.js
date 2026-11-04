// TEMP probe (not committed): phase=save builds a session and closes the window; phase=load restores and inspects.
const http = require('node:http');
const PHASE = process.env.PHASE, PORT = +process.env.PORT;
process.argv.push('--smoke');
const { app } = require('electron');
let done; const smokeP = new Promise(r => (done = r));
const realExit = app.exit.bind(app); app.exit = c => done(c);
const page = n => `<!doctype html><title>Page ${n}</title><body style="margin:0;background:rgb(200,30,30)"><h1>page ${n}</h1>`;
let ver = 1; const hits = [];
const srv = http.createServer((q, r) => {
  if (q.url.startsWith('/v')) { hits.push(q.url + ' ' + (q.headers['if-none-match'] || '-')); const etag = '"v' + ver + '"';
    if (q.headers['if-none-match'] === etag) { r.writeHead(304, { etag, 'cache-control': 'no-cache' }); return r.end(); }
    r.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-cache', etag }); return r.end(`<!doctype html><title>v${ver}</title><h1>version ${ver}</h1>`); }
  r.writeHead(200, { 'content-type': 'text/html' }); r.end(page(q.url)); }).listen(PORT, '127.0.0.1');
if (process.env.EARLY) { const { BaseWindow } = require('electron'); const on0 = BaseWindow.prototype.on; const done = new WeakSet(); BaseWindow.prototype.on = function (...a) { if (!done.has(this)) { done.add(this); this.setPosition(-10000, -10000); this.setOpacity(0); this.setIgnoreMouseEvents(true); this.showInactive(); process.stderr.write('SHOWN EARLY\n'); } return on0.apply(this, a); }; }
const mainExports = require('../main.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(80); } return null; }
const T = (p, ms = 1500) => Promise.race([p, sleep(ms).then(() => 'TIMEOUT')]);
const B = `http://127.0.0.1:${PORT}`;
smokeP.then(async code => {
  const W = mainExports.firstWindow(), m = W.tabs, out = { code };
  if (process.env.REAL) { W.win.setPosition(-10000, -10000); W.win.setOpacity(0); W.win.setIgnoreMouseEvents(true); W.win.showInactive(); await sleep(500); }
  try {
    if (PHASE === 'save') {
      const work = require('../spaces').of(W.profile).create('work');
      const ids = {};
      for (const k of ['a', 'b', 'c', 'd', 'e']) ids[k] = m.create({ url: `${B}/${k}`, activate: true });
      await until(() => ['a','b','c','d','e'].every(k => !m.wcOf(ids[k]).isLoading() && m.wcOf(ids[k]).getURL()));
      m.navigate(ids.c, `${B}/c2`); await sleep(800);
      m.split(ids.d, ids.e, { ratio: 0.5, activate: false });
      m.activate(ids.a);
      m.setSpace(work); require('../plugin-host').endTransition(W.profile);
      for (const k of ['w1', 'w2']) ids[k] = m.create({ url: `${B}/${k}`, activate: true });
      await until(() => ['w1','w2'].every(k => !m.wcOf(ids[k]).isLoading() && m.wcOf(ids[k]).getURL()));
      m.activate(ids.w1);
      m.activate(ids.a); require('../plugin-host').endTransition(W.profile);
      app.removeAllListeners('window-all-closed'); app.on('window-all-closed', () => {});
      const closed = new Promise(r => W.win.once('closed', r)); W.win.close(); await closed;
      out.saved = JSON.parse(require('fs').readFileSync(require('path').join(W.profile.dir, 'session.json'), 'utf8'));
    } else if (PHASE === 'exp') {
      const cap = async id => { const wc = m.wcOf(id); try { const img = await T(wc.capturePage()); if (img === 'TIMEOUT') return 'TIMEOUT'; const sz = img.getSize(); return sz.width ? 'ok' + sz.width : 'empty'; } catch (e) { return 'ERR ' + e.message.slice(0, 30); } };
      const hist = u => ({ entries: [{ url: u, title: 'x' }], index: 0 });
      const kinds = { bgLoaded: u => m.create({ url: u, activate: false }), lazyNoHist: u => m.create({ url: u, activate: false, lazy: true }), lazyHist: u => m.create({ url: u, activate: false, lazy: true, history: hist(u) }), hist: u => m.create({ url: u, activate: false, history: hist(u) }) };
      const ids = {}; for (const k of Object.keys(kinds)) ids[k] = kinds[k](`${B}/${k}`);
      await sleep(1500);
      out.exp = {};
      for (const k of Object.keys(kinds)) {
        m.activate(ids[k]); await until(() => { const wc = m.wcOf(ids[k]); return wc && !wc.isLoading() && wc.getURL(); }, 6000);
        const r = []; for (let i = 0; i < 6; i++) { await sleep(500); r.push(await cap(ids[k])); } out.exp[k] = r;
      }
    } else if (PHASE === 'raw') {
      const { WebContentsView } = require('electron');
      const cap = async wc => { try { const img = await T(wc.capturePage()); if (img === 'TIMEOUT') return 'TIMEOUT'; const sz = img.getSize(); return sz.width ? 'ok' + sz.width : 'empty'; } catch (e) { return 'ERR ' + e.message.slice(0, 30); } };
      const mk = (hide) => { const v = new WebContentsView({ webPreferences: { sandbox: true } }); if (hide) v.setVisible(false); W.win.contentView.addChildView(v); v.setBounds({ x: 0, y: 81, width: 800, height: 600 }); return v; };
      const ev = (wc, e) => T(new Promise(r => wc.once(e, r)), 4000).then(x => { if (x === 'TIMEOUT') process.stderr.write('EVTIMEOUT ' + e + '\n'); });
      const plans = {
        r2: async v => { await sleep(1500); v.webContents.loadURL(`${B}/r2`); v.setVisible(true); },
        r7: async v => { v.setVisible(true); v.webContents.loadURL(`${B}/r7`); },
        r8: async v => { await sleep(1500); v.webContents.loadURL(`${B}/r8`); v.setVisible(true); await ev(v.webContents, 'did-finish-load'); v.setVisible(false); await sleep(50); v.setVisible(true); },
        r9: async v => { await sleep(1500); v.webContents.loadURL(`${B}/r9`); v.setVisible(true); await ev(v.webContents, 'did-finish-load'); v.webContents.reload(); await sleep(300); },
        r10: async v => { await sleep(1500); v.webContents.loadURL(`${B}/r10`); await ev(v.webContents, 'did-start-navigation'); v.setVisible(true); },
        r11: async v => { await sleep(1500); v.webContents.loadURL(`${B}/r11`); await ev(v.webContents, 'did-navigate'); v.setVisible(true); },
        r12: async v => { await sleep(1500); v.webContents.loadURL(`${B}/r12`); await ev(v.webContents, 'dom-ready'); v.setVisible(true); },
        r13: async v => { await sleep(1500); v.webContents.loadURL(`${B}/r13`); v.setVisible(true); await ev(v.webContents, 'did-finish-load'); v.webContents.invalidate(); await sleep(100); },
        r14: async v => { await sleep(300); v.webContents.loadURL(`${B}/r14`); v.setVisible(true); },
      };
      out.raw = {}; const views = {};
      for (const [k, f] of Object.entries(plans)) { process.stderr.write('PLAN ' + k + '\n'); const v = mk(true); await f(v); await until(() => !v.webContents.isLoading() && v.webContents.getURL(), 6000); views[k] = v; out.raw[k] = [await cap(v.webContents)]; v.setVisible(false); }
      W.win.setPosition(-10000, -10000); W.win.setOpacity(0); W.win.setIgnoreMouseEvents(true); W.win.showInactive(); await sleep(1000);
      for (const [k, v] of Object.entries(views)) { v.setVisible(true); await sleep(700); out.raw[k].push(await cap(v.webContents), await T(v.webContents.executeJavaScript('document.visibilityState'))); v.setVisible(false); }
    } else if (PHASE === 'sleep') {
      const cap = async id => { const wc = m.wcOf(id); let px; try { const img = await T(wc.capturePage()); if (img === 'TIMEOUT') px = 'TIMEOUT'; else { const sz = img.getSize(), bm = img.toBitmap(), o = ((sz.height >> 1) * sz.width + (sz.width >> 1)) * 4; px = sz.width ? [...bm.slice(o, o + 4)].join(',') : 'empty'; } } catch (e) { px = 'ERR ' + e.message.slice(0, 30); } return { url: wc.getURL(), px, h1: await T(wc.executeJavaScript('document.querySelector("h1")?.textContent + " " + document.visibilityState')), t: m.resourceTabs().find(x => x.id === id) && { lazy: m.resourceTabs().find(x => x.id === id).lazy, sleeping: m.resourceTabs().find(x => x.id === id).sleeping } }; };
      const all = m.listAll(), find = p => Object.values(all.spaces).flatMap(s => s.tabs).find(t => t.url.endsWith(p)).id;
      const a = find('/a'), b = find('/b'), w1 = find('/w1'), w2 = find('/w2');
      require('../space-sleep')._setDelay(0);
      out.steps = [];
      m.activate(b); require('../plugin-host').endTransition(W.profile); await until(() => !m.wcOf(b).isLoading() && m.wcOf(b).getURL()); await sleep(500);
      out.steps.push(['b', await cap(b)]);
      out.steps.push(['discard a', await m.discard(a)]);
      m.activate(w1); require('../plugin-host').endTransition(W.profile); await sleep(500);
      m.activate(w2); require('../plugin-host').endTransition(W.profile); await until(() => !m.wcOf(w2).isLoading() && m.wcOf(w2).getURL()); await sleep(500);
      m.activate(b); require('../plugin-host').endTransition(W.profile);
      out.steps.push(['w1 slept', !!await until(() => m.resourceTabs().find(x => x.id === w1).sleeping, 5000), 'w2 slept', m.resourceTabs().find(x => x.id === w2).sleeping]);
      for (const [n, id] of [['a', a], ['w1', w1], ['w2', w2]]) { m.activate(id); require('../plugin-host').endTransition(W.profile); await until(() => !m.wcOf(id).isLoading() && m.wcOf(id).getURL(), 6000); await sleep(700); out.steps.push([n, await cap(id)]); }
      const show = async id => { m.activate(id); require('../plugin-host').endTransition(W.profile); await until(() => !m.wcOf(id).isLoading() && m.wcOf(id).getURL(), 6000); await sleep(500); return T(m.wcOf(id).executeJavaScript('document.querySelector("h1")?.textContent')); };
      out.cache = [];
      const V = `${B}/vpage`, x = m.create({ url: V, activate: true }); out.cache.push(['x first', await show(x), hits.splice(0)]);
      ver = 2;
      const y = m.create({ url: V, activate: false, lazy: true, history: { entries: [{ url: V, title: 't' }], index: 0 } }); out.cache.push(['lazy+history (restore)', await show(y), hits.splice(0)]);
      const z = m.create({ url: V, activate: false, lazy: true }); out.cache.push(['lazy no history (loadURL)', await show(z), hits.splice(0)]);
      ver = 3; await show(b); out.cache.push(['discard x', await m.discard(x)]); out.cache.push(['x woken', await show(x), hits.splice(0)]);
      ver = 4; m.reload(x); await sleep(1500); out.cache.push(['x reload', await T(m.wcOf(x).executeJavaScript('document.querySelector("h1")?.textContent')), hits.splice(0)]);
    } else {
      const state = async id => {
        const wc = m.wcOf(id), t = m.resourceTabs().find(x => x.id === id);
        const view = [...W.win.contentView.children].find(v => v.webContents === wc);
        let js = null; try { js = await T(wc.executeJavaScript('({rs: document.readyState, vis: document.visibilityState, hidden: document.hidden, h1: document.querySelector("h1")?.textContent, iw: innerWidth, ih: innerHeight})')); } catch (e) { js = 'ERR ' + e.message; }
        let px = null; try { const img = await T(wc.capturePage()); if (img === 'TIMEOUT') throw new Error('timeout'); const s = img.getSize(); const bm = img.toBitmap(); const colors = new Set(); for (let gy = 1; gy < 16; gy++) for (let gx = 1; gx < 16; gx++) { const o = ((Math.floor(s.height * gy / 16)) * s.width + Math.floor(s.width * gx / 16)) * 4; colors.add(bm.readUInt32LE(o)); } px = { size: s, mid: s.width ? [colors.size] : null }; } catch (e) { px = 'ERR ' + e.message; }
        const kids = [...W.win.contentView.children], mine = kids.indexOf(view); const above = kids.slice(mine + 1).filter(v => v.getVisible()).map(v => { let u = ''; try { u = v.webContents ? v.webContents.getURL().slice(0, 60) : 'noWC'; } catch {} return [u, v.getBounds()]; }); return { above, id, url: wc.getURL(), loading: wc.isLoading(), lazy: t && t.lazy, sleeping: t && t.sleeping, visible: view && view.getVisible(), bounds: view && view.getBounds(), js, px, painting: wc.isPainting?.(), bg: wc.isBackgroundThrottling?.() };
      };
      await sleep(1500);
      const all = m.listAll(); out.current = all.current; out.atLaunch = {};
      for (const [s, sp] of Object.entries(all.spaces)) out.atLaunch[s] = await Promise.all(sp.tabs.map(t => state(t.id)));
      out.after = [];
      for (const [s, sp] of Object.entries(all.spaces)) for (const t of sp.tabs) {
        m.activate(t.id); require('../plugin-host').endTransition(W.profile);
        await until(() => { const wc = m.wcOf(t.id); return wc && !wc.isLoading() && wc.getURL(); }, 15000); await sleep(1500);
        out.after.push({ space: s, ...(await state(t.id)) });
      }
    }
  } catch (e) { out.error = e.stack; }
  process.stdout.write(JSON.stringify(out) + '\n', () => { srv.close(); realExit(0); });
});
