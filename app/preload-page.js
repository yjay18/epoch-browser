// The one preload web pages get (ARCHITECTURE.md 30), registered on every web session by streaming.js; web tabs and
// ghosts set nodeIntegrationInSubFrames (sandboxed: still no Node), so it runs in every frame that loads a document.
// Nothing exposed: inPage runs in the frame's own (main) world before the page's scripts. Its data comes from the view's
// additionalArguments (streaming.pageArgs: a sandboxed preload cannot read files) and from two sync IPCs, the frame's
// scriptlets (blocker.js, ARCHITECTURE.md 33) and its fingerprint seed and cookie-banner switch (privacy-guard.js, 69).
// ---- 69: cookie banners. This runs in the preload's own isolated world, so no page script can reach or patch it. ----
/** Known consent tools: what to hide (a user stylesheet) and their own reject-all / necessary-only button. */
const BANNERS = Object.freeze([
  { hide: '#onetrust-consent-sdk, #onetrust-banner-sdk', reject: '#onetrust-reject-all-handler, .ot-pc-refuse-all-handler' },
  { hide: '#CybotCookiebotDialog, #CybotCookiebotDialogBodyUnderlay', reject: '#CybotCookiebotDialogBodyButtonDecline, #CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll' },
  { hide: '#didomi-host, #didomi-notice', reject: '#didomi-notice-disagree-button, .didomi-continue-without-agreeing' },
  { hide: '.qc-cmp2-container, #qc-cmp2-container', reject: '' },
  { hide: '#truste-consent-track, #truste-consent-content, .truste_box_overlay, .truste_overlay', reject: '#truste-consent-required' },
  { hide: '#usercentrics-root, #usercentrics-cmp-ui', reject: '[data-testid="uc-deny-all-button"]', shadow: true },
  { hide: '[id^="sp_message_container"]', reject: '.sp_choice_type_REJECT_ALL, .sp_choice_type_13' },
  { hide: '.fc-consent-root', reject: '.fc-cta-do-not-consent' }
]);
/** A button's words -> 'reject' (reject all, necessary only…), 'accept', or null. Never says reject for an accept. */
function bannerChoice(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 48) return null;
  const reject = /^(?:(?:reject|decline|deny|refuse)(?: all)? (?:cookies|consent)|(?:reject|decline|deny|refuse) all|decline|disagree|refuse|alle ablehnen|ablehnen|refuser|rechazar|rifiuta|(?:(?:accept|allow) )?(?:necessary|essential|required)(?: cookies)? only|(?:(?:accept|allow) )?only (?:necessary|essential|required)(?: cookies)?|(?:do not|don't) (?:consent|accept|agree)|continue without (?:accepting|agreeing))$/i.test(t);
  const accept = /\b(accept|agree|allow|consent|ok|okay|got it|i understand|akzeptieren|accepter|aceptar|accetta)\b/i.test(t);
  if (reject && !(accept && !/\b(only|necessary|essential|required|without|not|don't)\b/i.test(t))) return 'reject';
  return accept ? 'accept' : null;
}
function cookieBanners(report, insertCSS) {
  let done = false, told = false, styled = false, timer = 0, observer = null;
  const tell = () => { if (!told) { told = true; try { report(); } catch {} } };
  const shown = n => n.getClientRects().length > 0 && n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  function scan() {
    timer = 0;
    if (done || !document.documentElement) return;
    let target = null, found = false;
    for (const r of BANNERS) {
      for (const box of document.querySelectorAll(r.hide)) {
        found = true;
        const root = r.shadow && box.shadowRoot ? box.shadowRoot : box;
        if (r.reject) for (const b of root.querySelectorAll(r.reject)) {
          // Both the visible words and accessible name must describe rejection, never a mixed accept action.
          const label = b.value || b.textContent, aria = b.getAttribute('aria-label');
          if (shown(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && bannerChoice(label || aria) === 'reject' && (!aria || bannerChoice(aria) === 'reject')) { target = b; break; }
        }
        if (target) break;
      }
      if (target) break;
    }
    if (found && !styled) { // whatever a known tool leaves on screen is hidden, and its scroll lock lifted
      styled = true;
      try { insertCSS(BANNERS.map(r => r.hide).join(', ') + ' { display: none !important; } html.sp-message-open, body.didomi-popup-open, body.qc-cmp-showing { overflow: auto !important; position: static !important; }'); } catch {}
    }
    if (target) { done = true; try { target.click(); } catch {} tell(); stop(); }
    else if (found) tell();
  }
  const soon = () => { if (!timer && !done) timer = setTimeout(scan, 250); };
  const stop = () => { if (observer) observer.disconnect(); observer = null; };
  const start = () => {
    scan();
    if (done) return;
    observer = new MutationObserver(soon);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(stop, 20000); // consent tools show within seconds; a page that changes forever is not watched forever
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
}

// ---- §431: hide AI-marked content (isolated world: no page script can reach or patch it) ----
function unwrapSearchUrl(rawUrl, baseHref) {
  let u;
  try { u = new URL(rawUrl, baseHref || 'https://localhost/'); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  const httpTarget = s => { try { const t = new URL(s); return (t.protocol === 'http:' || t.protocol === 'https:') ? t.href : ''; } catch { return ''; } };
  if (u.pathname === '/url' && (u.searchParams.has('q') || u.searchParams.has('url'))) {
    const t = httpTarget(u.searchParams.get('q') || u.searchParams.get('url'));
    if (t) return t;
  }
  if (u.pathname === '/imgres') {
    const t = httpTarget(u.searchParams.get('imgrefurl') || u.searchParams.get('imgurl'));
    if (t) return t;
  }
  if (u.pathname.startsWith('/ck/a')) {
    const v = u.searchParams.get('u');
    if (v && v.startsWith('a1') && v.length > 2) {
      try {
        const b64 = v.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const decoded = new TextDecoder().decode(bytes);
        const t = httpTarget(decoded);
        if (t) return t;
      } catch {}
    }
  }
  if (u.pathname.startsWith('/images/') && (u.searchParams.has('mediaurl') || u.searchParams.has('imgurl'))) {
    const t = httpTarget(u.searchParams.get('mediaurl') || u.searchParams.get('imgurl'));
    if (t) return t;
  }
  if ((u.pathname === '/l/' || u.pathname === '/l') && u.searchParams.has('uddg')) {
    const t = httpTarget(u.searchParams.get('uddg'));
    if (t) return t;
  }
  if (h === 'www.google.com' && u.pathname.startsWith('/search')) return '';
  return u.href;
}

function compileAiSites(list) {
  const hosts = new Set();
  const paths = new Map();
  if (!Array.isArray(list)) return { hosts, paths };
  for (const raw of list) {
    const s = String(raw || '').trim().toLowerCase().replace(/^\.+/, '');
    if (!s || s[0] === '!') continue;
    const slash = s.indexOf('/');
    if (slash < 0) {
      hosts.add(s);
    } else {
      const host = s.slice(0, slash), prefix = s.slice(slash);
      let arr = paths.get(host);
      if (!arr) paths.set(host, arr = []);
      arr.push(prefix);
    }
  }
  return { hosts, paths };
}

function matchAiSite(rawUrl, compiled) {
  if (!rawUrl || !compiled || (!compiled.hosts.size && !compiled.paths.size)) return false;
  let s = String(rawUrl).trim().toLowerCase();
  const scheme = s.indexOf('://');
  if (scheme >= 0) {
    const proto = s.slice(0, scheme);
    if (proto !== 'http' && proto !== 'https') return false;
    s = s.slice(scheme + 3);
  } else {
    return false;
  }
  if (s.startsWith('www.')) s = s.slice(4);
  const slash = s.indexOf('/'), q = s.indexOf('?'), hash = s.indexOf('#');
  let end = s.length;
  if (slash >= 0) end = Math.min(end, slash);
  if (q >= 0) end = Math.min(end, q);
  if (hash >= 0) end = Math.min(end, hash);
  let host = s.slice(0, end);
  const colon = host.indexOf(':');
  if (colon >= 0 && !host.startsWith('[')) host = host.slice(0, colon);
  host = host.replace(/\.$/, '');
  if (!host) return false;
  const labels = host.split('.');
  for (let i = 0; i < labels.length; i++) {
    const cand = labels.slice(i).join('.');
    if (compiled.hosts.has(cand)) return true;
  }
  if (compiled.paths.size) {
    const rest = hash >= 0 ? s.slice(end, hash) : s.slice(end);
    for (let i = 0; i < labels.length; i++) {
      const cand = labels.slice(i).join('.');
      const prefixes = compiled.paths.get(cand);
      if (!prefixes) continue;
      const tail = rest.startsWith('/') ? rest : '/' + rest;
      const hp = cand + tail;
      for (const p of prefixes) {
        const target = cand + p;
        if (target.endsWith('/') && p.length > 1) {
          const stem = target.slice(0, -1);
          if (hp === stem || (hp.startsWith(stem) && '?#&'.includes(hp[stem.length]))) return true;
        }
        if (!hp.startsWith(target)) continue;
        if (target.endsWith('/') || hp.length === target.length || '/?#&'.includes(hp[target.length])) return true;
      }
    }
  }
  return false;
}

function isSearchImages(engine, loc) {
  if (!engine || !loc) return false;
  const p = new URLSearchParams(loc.search || '');
  const path = String(loc.pathname || '');
  if (engine === 'google') return p.get('udm') === '2' || p.get('tbm') === 'isch';
  if (engine === 'bing') return path === '/images' || path.startsWith('/images/');
  if (engine === 'ddg') return p.get('ia') === 'images' || p.get('iax') === 'images';
  return false;
}

function aiMarkedPage(cfg, checkImage, insertCSS, onSitesUpdate) {
  if (!cfg || typeof document !== 'object') return;
  const attr = 'data-a' + Math.random().toString(36).slice(2, 10);
  const SEARCH_CARDS = 'li.b_algo, li.b_ans, li[data-layout], article[data-testid="result"], [data-attrid="images universal"], [data-ri], [data-docid], .isv-r, .g, [data-snc], .MjjYud';
  const FEED_CARDS = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, shreddit-post, [data-test-id="pin"], article[data-testid="tweet"], [data-testid^="feedItem"]';
  const builtIn = cfg.builtIn ? compileAiSites(cfg.builtIn) : null;
  let userSites = cfg.userSites ? compileAiSites(cfg.userSites) : null;
  const platforms = Array.isArray(cfg.platforms) ? cfg.platforms : [];
  const imgCache = new Map();
  const imgPending = new Set();
  const imgClean = new WeakMap(); // §457: picture -> the address found clean: asked once, also on a page with more pictures than imgCache holds
  let cssInjected = false, timer = 0, observer = null, imgQueued = false;

  const ensureCSS = () => {
    if (cssInjected) return;
    cssInjected = true;
    try { insertCSS(`[${attr}="hide"] { display: none !important; } [${attr}="blur"] { filter: blur(32px) !important; }`); } catch {}
  };
  const markEl = (el, mode) => {
    if (!el || el.nodeType !== 1 || el === document.documentElement || el === document.body) return;
    ensureCSS();
    if (el.getAttribute(attr) !== mode) el.setAttribute(attr, mode);
  };
  const clearMarked = reason => {
    for (const el of document.querySelectorAll(`[${attr}][${attr}-why="${reason}"]`)) {
      el.removeAttribute(attr);
      el.removeAttribute(attr + '-why');
    }
  };
  const markWhy = (el, mode, reason) => {
    if (!el || el.nodeType !== 1 || el === document.documentElement || el === document.body) return;
    ensureCSS();
    el.setAttribute(attr, mode);
    el.setAttribute(attr + '-why', reason);
  };

  const anchorUrls = (engine, a) => {
    const urls = [];
    const baseHref = typeof location !== 'undefined' ? location.href : 'https://localhost/';
    const raw = a.getAttribute('href') || '';
    if (raw) {
      const unwrapped = unwrapSearchUrl(raw, baseHref);
      if (unwrapped) urls.push(unwrapped);
      try {
        const u = new URL(raw, baseHref);
        if (u.pathname === '/imgres') {
          for (const k of ['imgrefurl', 'imgurl']) {
            const v = u.searchParams.get(k);
            if (v && /^https?:\/\//i.test(v)) urls.push(v);
          }
        }
      } catch {}
    }
    if (engine === 'bing') {
      const mAttr = a.getAttribute('m');
      if (mAttr) {
        try {
          const m = JSON.parse(mAttr);
          if (typeof m.purl === 'string' && /^https?:\/\//i.test(m.purl)) urls.push(m.purl);
          if (typeof m.murl === 'string' && /^https?:\/\//i.test(m.murl)) urls.push(m.murl);
        } catch {}
      }
    }
    return urls;
  };

  const searchContainer = (engine, a) => {
    if (a.closest('header, nav, [role="navigation"], #top_nav, #hdtb, #b_header')) return null;
    if (engine === 'bing') return a.closest('li.b_algo, li.b_ans, li[data-idx], li');
    if (engine === 'ddg') return a.closest('li[data-layout], li, article[data-testid="result"]');
    if (engine === 'google') {
      const specific = a.closest('[data-attrid="images universal"], [data-ri], [data-docid], .isv-r, .g, [data-snc], .MjjYud');
      if (specific) return specific;
      const up2 = a.parentElement && a.parentElement.parentElement;
      if (!up2 || /^(HTML|BODY|MAIN|OL|UL)$/i.test(up2.tagName) || /^(main|search|rso|center_col)$/i.test(up2.id)) return null;
      return up2;
    }
    return null;
  };

  const feedItemFor = img => {
    // search engines' result classes (.g, [data-ri]…) are generic elsewhere: only on a search page
    const c = img.closest(cfg.search ? SEARCH_CARDS + ', ' + FEED_CARDS : FEED_CARDS);
    if (c) return c;
    if (cfg.search && (cfg.search === 'bing' || cfg.search === 'ddg') && !img.closest('header, nav, [role="navigation"], #top_nav, #hdtb, #b_header')) {
      const li = img.closest('li');
      if (li) return li;
    }
    const li = img.closest('li');
    if (li && li.querySelector('a[href*="/artworks/"], a[href*="/novel/"], a[href*="/pin/"], a[href*="/photo/"]')) return li;
    return null;
  };

  const applyImageResult = (img, marked) => {
    if (!marked || !img.isConnected) return;
    const item = feedItemFor(img);
    if (item) markEl(item, 'hide');
    else markEl(img, 'blur');
  };

  const scanSearch = () => {
    if (!cfg.search) return;
    clearMarked('search');
    const imagesTab = isSearchImages(cfg.search, typeof location !== 'undefined' ? location : null);
    for (const a of document.querySelectorAll('a[href]')) {
      const targets = anchorUrls(cfg.search, a);
      if (!targets.length) continue;
      let hit = false;
      for (const u of targets) {
        if (userSites && matchAiSite(u, userSites)) { hit = true; break; }
        if (imagesTab && builtIn && matchAiSite(u, builtIn)) { hit = true; break; }
      }
      if (!hit) continue;
      const box = searchContainer(cfg.search, a);
      if (box) markWhy(box, 'hide', 'search');
    }
  };

  const matchesMark = (el, rule) => {
    if (!rule.text) return true;
    const t = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    return Array.isArray(rule.text) ? rule.text.includes(t) : t === rule.text;
  };

  const scanPlatforms = () => {
    if (!platforms.length) return;
    clearMarked('plat');
    for (const rule of platforms) {
      for (const item of document.querySelectorAll(rule.item)) {
        if (rule.require && !item.querySelector(rule.require)) continue;
        let hasMark = false;
        for (const m of item.querySelectorAll(rule.mark)) {
          if (matchesMark(m, rule)) { hasMark = true; break; }
        }
        if (!hasMark) continue;
        const target = rule.target ? item.querySelector(rule.target) : item;
        if (target) markWhy(target, rule.action === 'blur' ? 'blur' : 'hide', 'plat');
      }
    }
  };

  const scanImages = () => {
    if (!cfg.images || typeof checkImage !== 'function') return;
    imgQueued = false;
    for (const img of document.querySelectorAll('img')) {
      if (img.hasAttribute(attr)) continue;
      if (img.closest(`[${attr}="hide"]`)) continue;
      if (!img.complete || !(img.naturalWidth > 0)) continue;
      const src = img.currentSrc || img.src || '';
      if (imgClean.get(img) === src || !/^https?:\/\//i.test(src) || src.length > 4096) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 200 || r.height < 200) continue;
      if (imgCache.has(src)) {
        if (imgCache.get(src)) applyImageResult(img, true); else imgClean.set(img, src);
        continue;
      }
      if (imgPending.has(src)) continue;
      if (imgPending.size >= 4) { imgQueued = true; continue; }
      imgPending.add(src);
      Promise.resolve(checkImage(src)).then(marked => {
        imgPending.delete(src);
        const val = !!marked;
        if (imgCache.size >= 2000) imgCache.delete(imgCache.keys().next().value);
        imgCache.set(src, val);
        if (!val) imgClean.set(img, src);
        else for (const el of document.querySelectorAll('img')) {
          if ((el.currentSrc || el.src || '') !== src) continue;
          const er = el.getBoundingClientRect();
          if (er.width >= 200 && er.height >= 200) applyImageResult(el, true);
        }
        if (imgQueued) soon();
      }, () => { imgPending.delete(src); if (imgQueued) soon(); });
    }
  };

  const scan = () => {
    timer = 0;
    if (!document.documentElement) return;
    scanSearch();
    scanPlatforms();
    scanImages();
  };
  const soon = () => { if (!timer) timer = setTimeout(scan, 180); };
  const start = () => {
    if (!document.documentElement) return;
    scan();
    observer = new MutationObserver(soon);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    document.addEventListener('load', e => { if (e && e.target && e.target.tagName === 'IMG') soon(); }, true);
  };
  if (typeof onSitesUpdate === 'function') {
    onSitesUpdate(sites => { userSites = compileAiSites(sites); soon(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
}

if (typeof window === 'undefined') module.exports = { inPage, bannerChoice, BANNERS, cookieBanners, unwrapSearchUrl, compileAiSites, matchAiSite, isSearchImages, aiMarkedPage }; // node: the self-checks (scriptlets.js, test/wave3-guard.js, ai-marked.js) run these in a fake page
// 31: never in an extension's own pages (they share the space's session; electron-chrome-extensions' preload serves them)
else if (!['chrome-extension:', 'file:'].includes(location.protocol)) {
  const { contextBridge, ipcRenderer, webFrame } = require('electron');
  const policy = ipcRenderer.sendSync('epoch:page-policy') || {};
  if (!policy.native) {
    const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
    // the one IPC (33): this frame's scriptlets, answered synchronously from main's per-host cache before any page script;
    // main decides from what it knows about this frame (URL, tab, profile), never from anything sent here
    let sl = null;
    // 156: main answers scriptlets and privacy inside epoch:page-policy; the separate calls remain for an older answer
    try { sl = 'scriptlets' in policy ? policy.scriptlets : ipcRenderer.sendSync('epoch:scriptlets'); } catch {}
    const ghost = process.argv.includes('--epoch-ghost');
    // 34: the Chrome Web Store's top frame only; main says whether its shim runs here (the tab, its profile's session, the
    // exact origin). The shim reaches main only through `store`: install and removal need the page's user activation here,
    // and a real click or key in the tab again in main, which checks everything else itself
    let store = null, listen = null;
    const storeOrigin = location.origin === 'https://chromewebstore.google.com';
    if (storeOrigin && window === window.top && !ghost) {
      let ok = false;
      try { ok = ipcRenderer.sendSync('epoch:store') === true; } catch {}
      if (ok) store = (op, arg) => (op !== 'install' && op !== 'uninstall') || navigator.userActivation.isActive
        ? ipcRenderer.invoke('epoch:store-call', String(op), { id: String(arg && arg.id) })
        : Promise.resolve({ ok: false, error: 'user_gesture_required', message: 'Needs a click on the page' });
      // installs and removals anywhere in Epoch, told by main (it checks this page again first): onInstalled / onUninstalled
      if (ok) listen = cb => { ipcRenderer.on('epoch:store-event', (_e, d) => { try { cb(d); } catch {} }); };
    }
    // 68/84: top-frame media actions answer booleans; state answers three bounded flags.
    const media = window === window.top && !ghost ? cb => { ipcRenderer.on('epoch:media', (_e, n, op) => { if (!Number.isSafeInteger(n) || typeof op !== 'string' || !/^(state|(has|run):(nexttrack|previoustrack|play|pause))$/.test(op)) return; let ok = false; try { ok = cb(op); } catch {} ipcRenderer.send('epoch:media-done', n, ok); }); } : null;
    // 69: this frame's fingerprint seed and whether cookie banners are rejected, from main's own facts (privacy-guard.js)
    let guard = null;
    try { guard = 'privacy' in policy ? policy.privacy : ipcRenderer.sendSync('epoch:privacy'); } catch {}
    contextBridge.executeInMainWorld({ func: inPage, args: [{ ghost, identity: policy.identity !== false, privateWindow: process.argv.includes('--epoch-private'), chromeFull: arg('epoch-chrome-full'), scriptlets: sl || null, store, listen, noStore: storeOrigin && !store, media, fp: (guard && guard.fp) || null, mobile: (policy.site && policy.site.mobile) || null, quiet: !!(policy.site && policy.site.autoplay === false) }] });
    // §194: where the owner leaves a long page (top frame of a tab, not a ghost or a private window), for the outline's mark
    const dom = typeof document === 'object'; // the Node harnesses run this file without a DOM
    if (dom && window === window.top && !ghost && !process.argv.includes('--epoch-private')) {
      const leave = () => { const h = document.documentElement.scrollHeight; if (h > innerHeight * 2) ipcRenderer.send('epoch:read-mark', Math.min(1, Math.max(0, scrollY / h))); };
      addEventListener('pagehide', leave); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave(); });
    }
    // §195: the tab's volume (Quick settings) on every audio and video element of every frame, as it plays and as it changes
    let volume = typeof policy.volume === 'number' && policy.volume >= 0 && policy.volume <= 1 ? policy.volume : null;
    const setVolume = m => { if (volume != null && m instanceof HTMLMediaElement && m.volume !== volume) m.volume = volume; };
    if (dom) document.addEventListener('play', e => setVolume(e.target), true);
    if (dom) ipcRenderer.on('epoch:volume', (_e, v) => { if (typeof v === 'number' && v >= 0 && v <= 1) { volume = v; for (const m of document.querySelectorAll('audio,video')) setVolume(m); } });
    if (policy.site && policy.site.autoplay === false) { // §186: media in this frame starts only right after a click or key
      // media never added to the document (new Audio()) has no play event here: inPage's noAutoplay refuses its play() (§218)
      document.addEventListener('play', e => { const m = e.target; if (m instanceof HTMLMediaElement && !navigator.userActivation.isActive) m.pause(); }, true);
    }
    if (guard && guard.banners) cookieBanners(() => ipcRenderer.send('epoch:banner'), css => webFrame.insertCSS(css, { cssOrigin: 'user' }));
    if (dom && policy.aiMarked) aiMarkedPage(
      policy.aiMarked,
      url => ipcRenderer.invoke('epoch:ai-image-check', url),
      css => webFrame.insertCSS(css, { cssOrigin: 'user' }),
      policy.aiMarked.search ? cb => ipcRenderer.on('epoch:ai-sites', (_e, sites) => { try { cb(sites); } catch {} }) : null
    );
  }
}

/** Main world, once per frame. Overrides go through `kit` so they look native and never call what the page can patch. */
function inPage(opts) {
  // ---- kit: natives captured before any page script, and overrides that read as [native code] ----
  const apply = Reflect.apply, defineProperty = Object.defineProperty, getDesc = Object.getOwnPropertyDescriptor;
  const wmGet = WeakMap.prototype.get, wmSet = WeakMap.prototype.set, wmHas = WeakMap.prototype.has, fnToString = Function.prototype.toString;
  const natives = new WeakMap();
  const kit = {
    apply, freeze: Object.freeze, hasOwn: Object.hasOwn, parseInt, then: Promise.prototype.then, reject: Promise.reject, Promise, DOMException,
    /** fn prints as `function <name>() { [native code] }` ('get brands' for a getter). */
    native(fn, name) { apply(wmSet, natives, [fn, `function ${name}() { [native code] }`]); return fn; },
    /** proto[key] = fn, keeping the descriptor; fn should be a method shorthand ({ key(a) {…} }.key: right name, length, no prototype). */
    method(proto, key, fn) { defineProperty(proto, key, { ...getDesc(proto, key), value: kit.native(fn, key) }); },
    /** proto's `key` getter = get, a getter shorthand (getDesc({ get key() {…} }, 'key').get: named 'get key'). */
    getter(proto, key, get) { defineProperty(proto, key, { ...getDesc(proto, key), get: kit.native(get, 'get ' + key) }); }
  };
  kit.method(Function.prototype, 'toString', { toString() {
    return apply(wmHas, natives, [this]) ? apply(wmGet, natives, [this]) : apply(fnToString, this, []);
  } }.toString);

  // ---- the parts, in order. To add one: write `function part(kit, opts)` below, call it here, and pass its data in
  // opts (built from process.argv above, where streaming.pageArgs sets the arguments, or from the scriptlets IPC) ----
  passkeys(kit);
  if (opts.fp) fingerprint(kit, opts.fp);
  if (opts.mobile) mobileSite(kit, opts.mobile);
  if (opts.quiet) noAutoplay(kit);
  privacySignal(kit);
  if (opts.identity !== false) chromeBrands(kit, opts);
  if (opts.ghost) noDrm(kit);
  if (typeof opts.media === 'function') mediaActions(kit, opts.media);
  if (opts.scriptlets) scriptlets(kit, opts.scriptlets);
  if (typeof opts.store === 'function') webStore(kit, opts.store, opts.chromeFull, opts.listen);
  else if (opts.noStore) noStore(); // 34: Electron's own chrome.management on the store's origin (frames, ghosts, incognito) goes

  function passkeys(kit) {
    if (typeof navigator === 'undefined' || !navigator.credentials || typeof CredentialsContainer === 'undefined') return;
    const resolve = Promise.resolve, every = Array.prototype.every, create = Object.create, read = Reflect.get;
    const MODAL_WAIT_MS = 15000, Controller = AbortController, abort = Controller.prototype.abort;
    const Signals = AbortSignal, any = Signals.any;
    const schedule = setTimeout, cancel = clearTimeout, sample = new Controller().signal;
    const aborted = getDesc(Object.getPrototypeOf(sample), 'aborted').get;
    const reason = getDesc(Object.getPrototypeOf(sample), 'reason').get;
    const listen = sample.addEventListener, unlisten = sample.removeEventListener;
    if (typeof PublicKeyCredential !== 'undefined') for (const key of ['isUserVerifyingPlatformAuthenticatorAvailable', 'isConditionalMediationAvailable']) {
      if (typeof PublicKeyCredential[key] === 'function') kit.method(PublicKeyCredential, key, new Proxy(PublicKeyCredential[key], {
        apply() { return kit.apply(resolve, kit.Promise, [false]); }
      }));
    }
    if (typeof PublicKeyCredential !== 'undefined' && typeof PublicKeyCredential.getClientCapabilities === 'function') {
      kit.method(PublicKeyCredential, 'getClientCapabilities', new Proxy(PublicKeyCredential.getClientCapabilities, {
        apply(target, self, args) {
          return kit.apply(kit.then, kit.apply(target, self, args), [capabilities => ({ ...capabilities,
            conditionalGet: false, conditionalCreate: false, hybridTransport: false,
            userVerifyingPlatformAuthenticator: false, passkeyPlatformAuthenticator: false
          })]);
        }
      }));
    }
    // Untouched getters keep their original receiver; classified members are never read again.
    const member = (source, key, value) => new Proxy(create(null), {
      get(_target, name) { return name === key ? value : source == null ? undefined : read(source, name, source); }
    });
    const sequence = (value, convert) => {
      if (value === null || (typeof value !== 'object' && typeof value !== 'function')) throw new TypeError('Expected an iterable object.');
      const result = [];
      for (const item of value) result[result.length] = convert(item);
      return result;
    };
    const snapshot = (op, pk) => {
      if (op === 'create') {
        const selection = pk.authenticatorSelection, attachment = selection?.authenticatorAttachment;
        return member(pk, 'authenticatorSelection', selection == null ? selection
          : member(selection, 'authenticatorAttachment', attachment === undefined ? undefined : `${attachment}`));
      }
      const credentials = pk.allowCredentials;
      return member(pk, 'allowCredentials', credentials === undefined ? undefined : sequence(credentials, credential => {
        const transports = credential?.transports;
        return member(credential, 'transports', transports === undefined ? undefined : sequence(transports, transport => `${transport}`));
      }));
    };
    // Electron auto-dispatches USB keys without a sheet. NFC/BLE discovery and hybrid QR pairing are unavailable (§126).
    // Give USB-capable modal requests a bounded chance; conditional autofill keeps its native lifetime.
    const unavailable = (op, pk) => op === 'create' ? pk.authenticatorSelection?.authenticatorAttachment === 'platform'
      : pk.allowCredentials?.length > 0 && kit.apply(every, pk.allowCredentials, [c =>
        c.transports?.length > 0 && kit.apply(every, c.transports, [t =>
          t === 'internal' || t === 'hybrid' || t === 'nfc' || t === 'ble' || t === 'smart-card'])]);
    const denied = () => new kit.DOMException('The operation was not allowed.', 'NotAllowedError');
    const proto = CredentialsContainer.prototype;
    for (const op of ['create', 'get']) {
      const original = proto[op];
      kit.method(proto, op, new Proxy(original, { apply(target, self, args) {
        try {
          const options = args[0], publicKey = options?.publicKey;
          if (!publicKey) return kit.apply(target, self, args);
          const rawMediation = options.mediation, mediation = rawMediation === undefined ? undefined : `${rawMediation}`, signal = options.signal;
          const pk = snapshot(op, publicKey);
          const forwarded = member(member(member(options, 'publicKey', pk), 'mediation', mediation), 'signal', signal);
          // Native owns passive autofill and already-aborted requests, including the site's abort reason.
          if (mediation === 'conditional' || (signal != null && kit.apply(aborted, signal, []))) {
            args[0] = forwarded;
            return kit.apply(target, self, args);
          }
          if (opts.privateWindow || unavailable(op, pk)) return kit.apply(kit.reject, kit.Promise, [denied()]);
          return new kit.Promise((resolve, reject) => {
            const controller = new Controller(); let settled = false, timer;
            const composed = kit.apply(any, Signals, [signal == null ? [controller.signal] : [signal, controller.signal]]);
            const finish = (settle, value) => {
              if (settled) return;
              settled = true; cancel(timer);
              kit.apply(unlisten, composed, ['abort', onAbort]);
              settle(value);
            };
            const onAbort = () => {
              if (kit.apply(aborted, composed, [])) finish(reject, kit.apply(reason, composed, []));
            };
            kit.apply(listen, composed, ['abort', onAbort]);
            if (kit.apply(aborted, composed, [])) { onAbort(); return; }
            timer = schedule(() => kit.apply(abort, controller, [denied()]), MODAL_WAIT_MS);
            try {
              args[0] = member(forwarded, 'signal', composed);
              kit.apply(kit.then, kit.apply(target, self, args), [
                value => finish(resolve, value), error => finish(reject, error)
              ]);
            } catch (error) { finish(reject, error); }
          });
        } catch (error) { return kit.apply(kit.reject, kit.Promise, [error]); }
      } }));
    }
  }

  /**
   * 69: fingerprint protection. What fingerprinting scripts read gets small noise from main's seed (this site, this run):
   * canvas readback, WebGL's unmasked vendor and renderer, Web Audio data, CPU count and memory, and the widths font
   * probes measure. Strict also hides the screen size and time zone. Each part is guarded: a failure leaves that API native.
   */
  function fingerprint(kit, { seed, key, strict }) {
    const { apply } = kit, imul = Math.imul, charCodeAt = String.prototype.charCodeAt;
    // Fixed-length SHA-256(key || domain || index || content || width || height), truncated to 32 bits.
    // The 256-bit key is independent of the legacy seed. No reversible mixer or reusable solid-colour XOR mask.
    const words = new Uint32Array(64), secret = [];
    for (let i = 0; i < 8; i++) secret[i] = kit.parseInt(key.slice(i * 8, i * 8 + 8), 16);
    const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    const rotr = (v, n) => (v >>> n) | (v << (32 - n));
    const keyed = (domain, index, content, width, height) => {
      for (let i = 0; i < 8; i++) words[i] = secret[i];
      words[8] = domain; words[9] = index; words[10] = content; words[11] = width; words[12] = height;
      words[13] = 0x80000000; words[14] = 0; words[15] = 13 * 32;
      for (let i = 16; i < 64; i++) {
        const x = words[i - 15], y = words[i - 2];
        words[i] = words[i - 16] + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + words[i - 7] + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10));
      }
      let a = 0x6a09e667, b = 0xbb67ae85, c = 0x3c6ef372, d = 0xa54ff53a, e = 0x510e527f, f = 0x9b05688c, g = 0x1f83d9ab, h = 0x5be0cd19;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + words[i]) | 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      return (a + 0x6a09e667) >>> 0;
    };
    const mix = k => keyed(1, k, seed, 0, 0);
    const hashOf = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = imul(h ^ apply(charCodeAt, s, [i]), 0x01000193); return mix(h >>> 0); };
    const part = fn => { try { fn(); } catch {} };
    const C2D = typeof CanvasRenderingContext2D === 'function' ? CanvasRenderingContext2D.prototype : null;
    const gain = 1 - (1 + mix(11) % 1000) * 1e-6; // Web Audio: one inaudible, per-site scale

    // About one pixel in 64, at most 1024 per readback (a 1080p readback costs a few ms), at keyed positions that also
    // depend on a digest of the whole image: a solid calibration canvas does not reveal where another image is changed.
    // Each chosen opaque pixel moves one level in one channel; that hash includes the original pixel, not just its place.
    const U32 = Uint32Array, bufferOf = getDesc(Object.getPrototypeOf(Uint8Array.prototype), 'buffer').get;
    const noise = (d, width, height) => {
      const n = width * height, count = n < 64 ? n : n >>> 6 > 1024 ? 1024 : n >>> 6, words32 = new U32(apply(bufferOf, d, []), 0, n);
      let digest = 0x811c9dc5;
      for (let p = 0; p < n; p++) digest = imul(digest ^ words32[p], 0x01000193);
      digest >>>= 0;
      for (let k = 0; k < count; k++) {
        const p = n < 64 ? k : keyed(3, k, digest, width, height) % n, i = p * 4;
        if (d[i + 3] !== 255) continue;
        const r = keyed(2, p, (d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3], width, height);
        const c = i + r % 3, v = d[c];
        d[c] = v === 0 ? 1 : v === 255 ? 254 : v + ((r & 4) ? 1 : -1);
      }
    };
    part(() => {
      const HC = HTMLCanvasElement.prototype, getImageData = C2D.getImageData, putImageData = C2D.putImageData, drawImage = C2D.drawImage;
      const toDataURL = HC.toDataURL, toBlob = HC.toBlob, getContext = HC.getContext, createElement = Document.prototype.createElement;
      const w = getDesc(HC, 'width'), h = getDesc(HC, 'height'), data = getDesc(ImageData.prototype, 'data').get;
      const iw = getDesc(ImageData.prototype, 'width').get, ih = getDesc(ImageData.prototype, 'height').get, doc = document;
      const read = img => { noise(apply(data, img, []), apply(iw, img, []), apply(ih, img, [])); return img; };
      // the canvas's pixels with the noise, on a copy; null (the native call decides) when empty, huge or tainted
      const copyOf = canvas => {
        const cw = apply(w.get, canvas, []), ch = apply(h.get, canvas, []);
        if (!cw || !ch || cw * ch > 1 << 24) return null;
        const c = apply(createElement, doc, ['canvas']);
        apply(w.set, c, [cw]); apply(h.set, c, [ch]);
        // This scratch canvas always goes straight from draw to readback and
        // encoding. Avoid a GPU round trip without changing the site's context.
        const x = apply(getContext, c, ['2d', { willReadFrequently: true }]);
        apply(drawImage, x, [canvas, 0, 0]);
        apply(putImageData, x, [read(apply(getImageData, x, [0, 0, cw, ch])), 0, 0]);
        return c;
      };
      kit.method(C2D, 'getImageData', { getImageData(sx, sy, sw, sh) { const img = apply(getImageData, this, arguments); try { read(img); } catch {} return img; } }.getImageData);
      kit.method(HC, 'toDataURL', { toDataURL() { let c = null; try { c = copyOf(this); } catch {} return apply(toDataURL, c || this, arguments); } }.toDataURL);
      kit.method(HC, 'toBlob', { toBlob(callback) { let c = null; try { c = copyOf(this); } catch {} return apply(toBlob, c || this, arguments); } }.toBlob);
      if (typeof OffscreenCanvasRenderingContext2D === 'function') {
        const O = OffscreenCanvasRenderingContext2D.prototype, og = O.getImageData;
        kit.method(O, 'getImageData', { getImageData(sx, sy, sw, sh) { const img = apply(og, this, arguments); try { read(img); } catch {} return img; } }.getImageData);
      }
    });
    // WebGL: plausible Apple GPU names instead of the exact one (on a Mac only: an Apple GPU on Windows would stand out)
    part(() => {
      if (!/^Mac/.test(navigator.platform)) return;
      const GPUS = ['Apple M1', 'Apple M1 Pro', 'Apple M2', 'Apple M2 Pro', 'Apple M3', 'Apple M3 Pro'];
      const vendor = 'Google Inc. (Apple)', renderer = `ANGLE (Apple, ANGLE Metal Renderer: ${GPUS[mix(7) % GPUS.length]}, Unspecified Version)`;
      for (const G of [typeof WebGLRenderingContext === 'function' && WebGLRenderingContext, typeof WebGL2RenderingContext === 'function' && WebGL2RenderingContext]) {
        if (!G) continue;
        const gp = G.prototype.getParameter;
        kit.method(G.prototype, 'getParameter', { getParameter(pname) {
          const v = apply(gp, this, arguments);
          return typeof v !== 'string' ? v : pname === 0x9245 ? vendor : pname === 0x9246 ? renderer : v; // UNMASKED_VENDOR/RENDERER_WEBGL
        } }.getParameter);
      }
    });
    // Web Audio: rendered buffers (scaled once, in place) and analyser output
    part(() => {
      const AB = AudioBuffer.prototype, gcd = AB.getChannelData, cfc = AB.copyFromChannel, chans = getDesc(AB, 'numberOfChannels').get, len = getDesc(AB, 'length').get;
      const done = new WeakSet(), has = WeakSet.prototype.has, add = WeakSet.prototype.add;
      const scale = buf => {
        if (apply(has, done, [buf])) return;
        apply(add, done, [buf]);
        const n = apply(chans, buf, []), l = apply(len, buf, []);
        if (n * l > 1 << 23) return; // long media: left alone
        for (let c = 0; c < n; c++) { const d = apply(gcd, buf, [c]); for (let i = 0; i < l; i++) d[i] *= gain; }
      };
      kit.method(AB, 'getChannelData', { getChannelData(channel) { try { scale(this); } catch {} return apply(gcd, this, arguments); } }.getChannelData);
      kit.method(AB, 'copyFromChannel', { copyFromChannel(destination, channelNumber) { try { scale(this); } catch {} return apply(cfc, this, arguments); } }.copyFromChannel);
      const AN = AnalyserNode.prototype, ff = AN.getFloatFrequencyData;
      kit.method(AN, 'getFloatFrequencyData', { getFloatFrequencyData(array) { const r = apply(ff, this, arguments); try { for (let i = 0; i < array.length; i++) array[i] *= gain; } catch {} return r; } }.getFloatFrequencyData);
    });
    // CPU count and device memory: a seeded common value no higher than the real one
    part(() => {
      const NP = Navigator.prototype;
      for (const key of ['hardwareConcurrency', 'deviceMemory']) {
        const d = getDesc(NP, key);
        if (!d || !d.get) continue; // deviceMemory: secure contexts only
        const real = apply(d.get, navigator, []), ok = [2, 4, 8].filter(v => v <= real), value = ok.length ? ok[mix(key.length) % ok.length] : real;
        kit.getter(NP, key, getDesc({ get [key]() { apply(d.get, this, []); return value; } }, key).get);
      }
    });
    // fonts: a probe ("'Some Font', monospace" against "monospace") measures a seeded extra 1/64 px (canvas) or 1 px (an
    // absolutely placed element), so the fonts a site sees installed are the real ones plus a stable per-site few
    part(() => {
      const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|emoji|math|fangsong)$/;
      const probe = family => {
        family = String(family || '');
        if (family.indexOf(',') < 0) return '';
        const first = family.split(',')[0].trim().replace(/^['"]|['"]$/g, '').toLowerCase();
        return first && !generic.test(first) ? first : '';
      };
      const mt = C2D.measureText, font = getDesc(C2D, 'font').get, width = getDesc(TextMetrics.prototype, 'width').get;
      const measurements = new WeakMap();
      kit.getter(TextMetrics.prototype, 'width', getDesc({ get width() {
        const original = apply(width, this, []); // preserve the native receiver check
        return original + (apply(wmGet, measurements, [this]) || 0);
      } }, 'width').get);
      kit.method(C2D, 'measureText', { measureText(text) {
        const m = apply(mt, this, arguments);
        try { const f = probe(String(apply(font, this, [])).replace(/^.*?[\d.]+(px|pt|em|rem|%)(\s*\/\s*\S+)?\s+/, '')); if (f && hashOf(f) & 1 && String(text).length) apply(wmSet, measurements, [m, 1 / 64]); } catch {} // §211: empty text stays 0 wide
        return m;
      } }.measureText);
      const HE = HTMLElement.prototype, style = getDesc(HE, 'style').get, value = CSSStyleDeclaration.prototype.getPropertyValue;
      for (const key of ['offsetWidth', 'offsetHeight']) {
        const get = getDesc(HE, key).get;
        kit.getter(HE, key, getDesc({ get [key]() {
          const v = apply(get, this, []);
          try { const st = apply(style, this, []); if (v && apply(value, st, ['position']) === 'absolute') { const f = probe(apply(value, st, ['font-family'])); if (f && hashOf(f + key) & 1) return v + 1; } } catch {}
          return v;
        } }, key).get);
      }
    });
    if (!strict) return;
    // strict: the screen is the window, at 24-bit colour, and the time zone reads as UTC
    part(() => {
      const SP = Screen.prototype, iw = getDesc(window, 'innerWidth').get, ih = getDesc(window, 'innerHeight').get;
      const fixed = { width: () => apply(iw, window, []), availWidth: () => apply(iw, window, []), height: () => apply(ih, window, []), availHeight: () => apply(ih, window, []),
        availLeft: () => 0, availTop: () => 0, colorDepth: () => 24, pixelDepth: () => 24 };
      for (const key of Object.keys(fixed)) {
        const d = getDesc(SP, key), val = fixed[key];
        if (d && d.get) kit.getter(SP, key, getDesc({ get [key]() { apply(d.get, this, []); return val(); } }, key).get);
      }
    });
    part(() => {
      const tzo = Date.prototype.getTimezoneOffset, ro = Intl.DateTimeFormat.prototype.resolvedOptions, zone = apply(ro, new Intl.DateTimeFormat(), []).timeZone;
      kit.method(Date.prototype, 'getTimezoneOffset', { getTimezoneOffset() { const v = apply(tzo, this, []); return v === v ? 0 : v; } }.getTimezoneOffset);
      kit.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', { resolvedOptions() { const o = apply(ro, this, []); if (o.timeZone === zone) o.timeZone = 'UTC'; return o; } }.resolvedOptions);
    });
  }

  /** navigator.userAgentData: Chromium's two brands become Chrome's three (streaming.brands), full versions Chrome Stable's. */
  function mobileSite(kit, ua) { // §186: the shield's Mobile site, as Android Chrome (site-switches.js sends the same headers)
    // shortcut: getHighEntropyValues still reports the desktop platform; override it too if a site checks there
    const N = Navigator.prototype, as = (key, value) => kit.getter(N, key, getDesc({ get [key]() { return value; } }, key).get);
    as('userAgent', ua); as('appVersion', ua.slice(8)); as('platform', 'Linux armv8l'); as('maxTouchPoints', 5);
    if (typeof NavigatorUAData === 'function') for (const [key, value] of [['mobile', true], ['platform', 'Android']]) kit.getter(NavigatorUAData.prototype, key, getDesc({ get [key]() { return value; } }, key).get);
  }
  function noAutoplay(kit) { // §218: autoplay off: play() without a click or key is refused as Chromium refuses it, attached to the page or not
    if (typeof HTMLMediaElement !== 'function' || typeof navigator === 'undefined' || !navigator.userActivation) return;
    const play = HTMLMediaElement.prototype.play, nav = navigator, activation = getDesc(Navigator.prototype, 'userActivation').get, active = getDesc(Object.getPrototypeOf(nav.userActivation), 'isActive').get;
    kit.method(HTMLMediaElement.prototype, 'play', { play() {
      if (!kit.apply(active, kit.apply(activation, nav, []), [])) return kit.apply(kit.reject, kit.Promise, [new kit.DOMException('play() failed because the user didn\'t interact with the document first.', 'NotAllowedError')]);
      return kit.apply(play, this, []);
    } }.play);
  }
  function privacySignal(kit) { // §186: Global Privacy Control, beside the Sec-GPC header (streaming.js); frames only, not workers
    if (typeof Navigator !== 'function' || 'globalPrivacyControl' in Navigator.prototype) return;
    defineProperty(Navigator.prototype, 'globalPrivacyControl', { configurable: true, enumerable: true, get: kit.native(getDesc({ get globalPrivacyControl() { return true; } }, 'globalPrivacyControl').get, 'get globalPrivacyControl') });
  }
  function chromeBrands(kit, { chromeFull }) {
    if (typeof NavigatorUAData !== 'function') return; // secure contexts only
    const UA = NavigatorUAData.prototype, { apply, hasOwn } = kit;
    // the slot each of [GREASE, Chromium, Google Chrome] takes, by major version % 6 (Chromium's GenerateBrandVersionList)
    const SLOTS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [2, 0, 1], [1, 2, 0], [2, 1, 0]];
    const chrome = (list, full) => {
      if (!list || list.length !== 2) return list;
      const i = list[0].brand === 'Chromium' ? 0 : list[1].brand === 'Chromium' ? 1 : -1;
      if (i < 0) return list;
      const cr = list[i], v = full && chromeFull ? chromeFull : cr.version;
      const by = [list[1 - i], { brand: 'Chromium', version: v }, { brand: 'Google Chrome', version: v }], s = SLOTS[kit.parseInt(v, 10) % 6];
      return [by[s[0]], by[s[1]], by[s[2]]];
    };
    const brands = getDesc(UA, 'brands').get, hev = UA.getHighEntropyValues, json = UA.toJSON;
    let cached = null;
    kit.getter(UA, 'brands', getDesc({ get brands() { const b = apply(brands, this, []); return cached || (cached = kit.freeze(chrome(b, false))); } }, 'brands').get);
    kit.method(UA, 'getHighEntropyValues', { getHighEntropyValues(hints) {
      return apply(kit.then, apply(hev, this, [hints]), [r => {
        if (hasOwn(r, 'brands')) r.brands = chrome(r.brands, false);
        if (hasOwn(r, 'fullVersionList')) r.fullVersionList = chrome(r.fullVersionList, true);
        if (hasOwn(r, 'uaFullVersion') && chromeFull) r.uaFullVersion = chromeFull;
        return r;
      }]);
    } }.getHighEntropyValues);
    kit.method(UA, 'toJSON', { toJSON() { const j = apply(json, this, []); if (hasOwn(j, 'brands')) j.brands = chrome(j.brands, false); return j; } }.toJSON);
  }

  /** An AI's ghost tab: no DRM, as a browser without Widevine answers (the session also sends encrypted-media=()). */
  function noDrm(kit) {
    if (typeof Navigator !== 'function' || !Navigator.prototype.requestMediaKeySystemAccess) return;
    kit.method(Navigator.prototype, 'requestMediaKeySystemAccess', { requestMediaKeySystemAccess(keySystem, supportedConfigurations) {
      return kit.apply(kit.reject, kit.Promise, [new kit.DOMException('Unsupported keySystem or supportedConfigurations.', 'NotSupportedError')]);
    } }.requestMediaKeySystemAccess);
  }

  /**
   * The Chrome Web Store's own Add to Chrome / Remove from Chrome (ARCHITECTURE.md 41): the part of chrome.webstorePrivate
   * and chrome.management its item page calls, over `call` (the preload's, to main). Requests only: just an op and an id
   * go out, never the page's manifest, name or icon; main downloads, verifies and asks the owner in Epoch's card.
   */
  function webStore(kit, call, chromeFull, listen) {
    const { apply, then } = kit, chrome = pinGlobals();
    // a callback runs with chrome.runtime.lastError set when the call failed, as in Chrome
    const back = (cb, err, ...args) => {
      if (typeof cb !== 'function') return;
      let rt = chrome.runtime;
      if (err && (!rt || typeof rt !== 'object')) chrome.runtime = rt = {};
      if (err) rt.lastError = { message: String(err) };
      try { apply(cb, undefined, args); } finally { if (err) delete rt.lastError; }
    };
    const ask = (op, id, done) => apply(then, call(op, { id: typeof id === 'string' ? id : '' }), [done, () => done({ ok: false, error: 'unknown_error', message: 'Epoch did not answer' })]);
    const event = ls => ({ addListener(f) { if (typeof f === 'function' && !ls.includes(f)) ls.push(f); }, removeListener(f) { const i = ls.indexOf(f); if (i >= 0) ls.splice(i, 1); },
      hasListener(f) { return ls.includes(f); } });
    const fire = (ls, arg) => { for (const f of ls.slice()) try { apply(f, undefined, [arg]); } catch (e) {} };
    const installedLs = [], uninstalledLs = [];
    const list = done => ask('list', '', r => done(r.ok ? r.items : [], r.ok ? null : r.message));
    // fixed: Electron re-binds its own chrome.management on this origin whenever an extension loads or goes
    const put = (k, v) => defineProperty(chrome, k, { value: kit.freeze(v), writable: false, enumerable: true, configurable: false });
    put('webstorePrivate', {
      getExtensionStatus(id, manifest, cb) { ask('status', id, r => back(cb, r.ok ? null : r.message, r.ok ? r.status : undefined)); },
      isInIncognitoMode(cb) { back(cb, null, false); }, // the shim never runs in incognito
      getFullChromeVersion(cb) { back(cb, null, { version_number: String(chromeFull || '') }); },
      // Chrome asks here and installs in completeInstall; Epoch downloads, verifies and installs here, after the owner's Add
      beginInstallWithManifest3(details, cb) { ask('install', details && typeof details === 'object' ? details.id : '', r => back(cb, r.ok ? null : r.message, r.ok ? '' : r.error)); },
      completeInstall(id, cb) { list((items, err) => back(cb, err || (items.some(x => x.id === id) ? null : 'Not installed'))); } // onInstalled comes from main
    });
    put('management', {
      getAll(cb) { list((items, err) => back(cb, err, items)); },
      uninstall(id, options, cb) {
        if (typeof options === 'function') cb = options;
        ask('uninstall', id, r => back(cb, r.ok ? null : r.message));
      },
      onInstalled: event(installedLs), onUninstalled: event(uninstalledLs)
    });
    if (typeof listen === 'function') listen(d => { if (d && d.type === 'installed') fire(installedLs, d.item); else if (d && d.type === 'uninstalled') fire(uninstalledLs, d.id); });
  }

  /** Electron gives the store's origin its own chrome.management (getAll, setEnabled, uninstall over the session's loaded
   *  extensions, no card): wherever the shim does not run on that origin, it is taken away. */
  /** 68: remember the page's own next/previous/play/pause handlers so the owner's mini-player can run them. Only an
   * action name or state request comes in; only booleans leave, never metadata text or handler results. */
  function mediaActions(kit, listen) {
    const proto = typeof MediaSession === 'function' && MediaSession.prototype, set = proto && proto.setActionHandler;
    if (typeof set !== 'function') return;
    const ACTIONS = ['nexttrack', 'previoustrack', 'play', 'pause'], handlers = new Map();
    const includes = Array.prototype.includes, mapGet = Map.prototype.get, mapSet = Map.prototype.set, mapDelete = Map.prototype.delete, slice = String.prototype.slice;
    kit.method(proto, 'setActionHandler', { setActionHandler(action, handler) {
      const r = kit.apply(set, this, arguments); // native validation first: a bad action throws exactly as before
      if (kit.apply(includes, ACTIONS, [action])) kit.apply(typeof handler === 'function' ? mapSet : mapDelete, handlers, typeof handler === 'function' ? [action, handler] : [action]);
      return r;
    } }.setActionHandler);
    listen(op => {
      if (op === 'state') return { metadata: !!navigator.mediaSession.metadata, playing: navigator.mediaSession.playbackState === 'playing', paused: navigator.mediaSession.playbackState === 'paused' };
      const kind = kit.apply(slice, op, [0, 4]), action = kit.apply(slice, op, [4]);
      const fn = kit.apply(includes, ACTIONS, [action]) ? kit.apply(mapGet, handlers, [action]) : null;
      if (typeof fn !== 'function' || (kind !== 'has:' && kind !== 'run:')) return false;
      if (kind === 'run:') try { kit.apply(fn, null, [{ action }]); } catch {}
      return true;
    });
  }
  function noStore() { deny(pinGlobals()); }
  function deny(o) {
    if (o && typeof o === 'object') for (const k of ['management', 'webstorePrivate']) try { defineProperty(o, k, { value: undefined, writable: false, enumerable: false, configurable: false }); } catch (e) {}
  }
  /** On the store's origin Chromium fills window.chrome (and window.browser, for an extension that lets the store connect)
   *  again whenever an extension loads or goes: chrome is fixed to one object, so a page cannot swap in a fresh one for it
   *  to fill, and browser to nothing (the store uses chrome.*). @returns window.chrome */
  function pinGlobals() {
    const W = window;
    let c = W.chrome;
    if (!c || typeof c !== 'object') c = {};
    try { defineProperty(W, 'chrome', { value: c, writable: false, enumerable: true, configurable: false }); } catch (e) {}
    try { defineProperty(W, 'browser', { value: undefined, writable: false, enumerable: false, configurable: false }); } catch (e) { deny(W.browser); }
    return W.chrome;
  }

  /**
   * `##+js(…)` scriptlets (ARCHITECTURE.md 33), written clean-room from uBlock's wiki "Resources Library" (never uBlock's,
   * AdGuard's or Brave's code). main answers the preload's one sync IPC with this frame's calls as data ({host, calls:
   * [[name, [args…]]]}): the functions are fixed here, the lists only pick them and pass strings. Every call has its own try.
   */
  function scriptlets(kit, { host, calls }) {
    if (location.hostname !== host || !Array.isArray(calls)) return; // main chose them for this frame's host
    let K;
    try { K = makeKit(kit); } catch (e) { return; }
    const LIB = { 'set-constant': setConstant, 'abort-on-property-read': abortOnPropertyRead,
       'abort-on-property-write': abortOnPropertyWrite, 'abort-current-script': abortCurrentScript,
       'abort-on-stack-trace': abortOnStackTrace, 'no-window-open-if': noWindowOpenIf,
       'no-setTimeout-if': noSetTimeoutIf, 'no-setInterval-if': noSetIntervalIf,
       'no-requestAnimationFrame-if': noRequestAnimationFrameIf, 'adjust-setTimeout': adjustSetTimeout,
       'adjust-setInterval': adjustSetInterval, 'addEventListener-defuser': addEventListenerDefuser,
       'remove-node-text': removeNodeText, 'replace-node-text': replaceNodeText, 'no-fetch-if': noFetchIf,
       'no-xhr-if': noXhrIf, 'noeval-if': noevalIf, 'noeval': noeval, 'json-prune': jsonPrune,
       'json-prune-fetch-response': jsonPruneFetchResponse, 'json-prune-xhr-response': jsonPruneXhrResponse,
       'remove-attr': removeAttr, 'remove-class': removeClass, 'set-attr': setAttr, 'href-sanitizer': hrefSanitizer,
       'remove-cookie': removeCookie, 'set-cookie': setCookie, 'set-local-storage-item': setLocalStorageItem,
       'set-session-storage-item': setSessionStorageItem, 'nowebrtc': nowebrtc, 'prevent-innerHTML': preventInnerHTML,
       'refresh-defuser': refreshDefuser, 'disable-newtab-links': disableNewtabLinks, 'media-ad-skip': mediaAdSkip };
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i], fn = c && LIB[c[0]];
      if (typeof fn === 'function' && Array.isArray(c[1])) try { K.apply(fn, null, [K, ...c[1]]); } catch (e) {}
    }

    // ---- the kit: built once per page, before any scriptlet ----
    // Every helper, and every scriptlet's code that runs when the page calls a wrapped function, uses natives captured here
    // (methods uncurried: U.test(re, s) is RegExp.prototype.test as it was), so a page that patches a prototype later cannot
    // steer or break them.
    function makeKit(base) {
      const W = window, D = document, O = Object, Rf = Reflect, apply = Rf.apply, FP = Function.prototype;
      const uncurry = f => apply(FP.bind, FP.call, [f]);
      const SP = String.prototype, AP = Array.prototype, RP = RegExp.prototype, odef = Object.defineProperty, oown = uncurry(Object.prototype.hasOwnProperty);
      // RegExp methods look up exec (and String.replace looks up Symbol.replace) on the regex at call time: pin the natives
      // on each regex the kit uses, so a page's RegExp.prototype.exec cannot reach it
      const nExec = RP.exec, nRep = RP[Symbol.replace], nTest = uncurry(RP.test), nExecU = uncurry(RP.exec), nReplace = uncurry(SP.replace);
      const pin = re => { if (re && typeof re === 'object' && !oown(re, 'exec')) { odef(re, 'exec', { value: nExec }); odef(re, Symbol.replace, { value: nRep }); } return re; };
      const U = {
        test: (re, s) => nTest(pin(re), s), exec: (re, s) => nExecU(pin(re), s), replace: (s, p, r) => nReplace(s, pin(p), r), split: uncurry(SP.split),
        slice: uncurry(SP.slice), indexOf: uncurry(SP.indexOf), includes: uncurry(SP.includes), startsWith: uncurry(SP.startsWith),
        trim: uncurry(SP.trim), lower: uncurry(SP.toLowerCase), upper: uncurry(SP.toUpperCase), join: uncurry(AP.join), map: uncurry(AP.map),
        filter: uncurry(AP.filter), some: uncurry(AP.some), every: uncurry(AP.every), push: uncurry(AP.push), splice: uncurry(AP.splice),
        aslice: uncurry(AP.slice), isArray: Array.isArray, toStr: uncurry(FP.toString), str: String, num: Number,
        atob: window.atob, decodeURIComponent, encodeURIComponent,
      };
      const def = O.defineProperty, desc = O.getOwnPropertyDescriptor, keys = O.keys, proto = O.getPrototypeOf;
      const hasOwn = uncurry(O.prototype.hasOwnProperty);
      const Re = W.RegExp, Px = W.Proxy, parse = JSON.parse, stringify = JSON.stringify, rand = Math.random, Rget = Rf.get;
      const setT = W.setTimeout, on = W.EventTarget && W.EventTarget.prototype.addEventListener;
      const textGet = W.Node && desc(W.Node.prototype, 'textContent');
      const cookieD = W.Document && desc(W.Document.prototype, 'cookie');
      const Resp = W.Response, MO = W.MutationObserver, Err = W.Error, RefErr = W.ReferenceError;
      const magic = 'epoch' + U.slice(rand().toString(36), 2, 10);
      const K = {
        W, D, U, apply, def, desc, keys, hasOwn, parse, stringify, Resp, magic, native: base.native,
        setTimeout: (fn, ms) => apply(setT, W, [fn, ms]),
        on: (t, type, fn, o) => { try { apply(on, t, [type, fn, o]); } catch (e) {} },
        // '/body/flags' is a regex; anything else matches as plain text. A bad regex never matches.
        re(s) {
          s = U.str(s == null ? '' : s);
          const m = U.exec(/^\/(.+)\/([dgimsuvy]*)$/, s);
          try { return m ? new Re(m[1], m[2]) : new Re(U.replace(s, /[.*+?^${}()|[\]\\]/g, '\\$&')); } catch (e) { return /(?!)/; }
        },
        test(re, s) { re.lastIndex = 0; return U.test(re, s); },
        // a needle as a predicate: '' matches everything, a leading '!' inverts
        match(s) {
          s = U.str(s == null ? '' : s);
          if (s === '') return () => true;
          const not = s[0] === '!', re = K.re(not ? U.slice(s, 1) : s);
          return x => K.test(re, U.str(x)) !== not;
        },
        text(x) {
          try {
            if (typeof x === 'function') return U.toStr(x);
            if (x && typeof x === 'object' && typeof x.handleEvent === 'function') return U.toStr(x.handleEvent);
            return U.str(x);
          } catch (e) { return ''; }
        },
        nodeText: n => { try { return textGet ? apply(textGet.get, n, []) : n.textContent; } catch (e) { return ''; } },
        setNodeText: (n, v) => { try { if (textGet) apply(textGet.set, n, [v]); else n.textContent = v; } catch (e) {} },
        abort() { throw new RefErr(magic); },
        // replace owner[prop] (a function) by a Proxy around it, registered with the preload's kit so
        // Function.prototype.toString reads "function open() { [native code] }"
        wrap(owner, prop, applyFn) {
          try {
            const d = desc(owner, prop), f = d ? d.value : owner[prop];
            if (typeof f !== 'function' || (d && !d.writable && !d.configurable)) return false;
            const p = base.native(new Px(f, { apply: applyFn }), prop);
            if (d) def(owner, prop, { ...d, value: p }); else owner[prop] = p;
            return true;
          } catch (e) { return false; }
        },
        // the descriptor of prop on owner or the nearest prototype that has it
        find(o, prop) { for (; o; o = proto(o)) { const d = desc(o, prop); if (d) return d; } return undefined; },
        // owner[prop] as a getter and a setter. A name nobody has used yet stays out of loops over the object (for…in,
        // Object.keys) until the page writes it there itself: on Object.prototype it would turn up in every loop (452)
        accessor(owner, prop, get, set) {
          const d = desc(owner, prop) || K.find(proto(owner), prop);
          def(owner, prop, { configurable: true, enumerable: !!d && d.enumerable, get, set(x) {
            apply(set, this, [x]);
            if (!d && this === owner) try { def(owner, prop, { enumerable: true }); } catch (e) {} // frozen since
          } });
        },
        // an own accessor on owner that runs onGet / onSet first, then behaves as the property did: an own value is kept
        // here, an own or inherited getter or setter (document.readyState, document.cookie, on* handlers) is called with this
        trap(owner, prop, onGet, onSet) {
          const own = desc(owner, prop);
          if (own && !own.configurable) return;
          const up = proto(owner), inh = own ? undefined : K.find(up, prop);
          let v = own && 'value' in own ? own.value : undefined, kept = !!own && 'value' in own;
          K.accessor(owner, prop, function () {
            if (onGet) onGet();
            if (own && own.get) return apply(own.get, this, []);
            if (kept) return v;
            return up ? Rget(up, prop, this) : undefined;
          }, function (x) {
            if (onSet) onSet(x);
            if (own && own.set) { apply(own.set, this, [x]); return; }
            if (own && own.get) return; // a getter alone: the write goes nowhere, as before
            if (!kept && inh && inh.set) { apply(inh.set, this, [x]); return; }
            if (!kept && inh && inh.get) return;
            v = x; kept = true;
          });
        },
        // run leaf(owner, prop) on the object a dotted chain ends at; a missing link is waited for through a setter
        chain(path, leaf, owner = W) {
          if (!path) return;
          const i = U.indexOf(path, '.');
          if (i < 0) { leaf(owner, path); return; }
          const head = U.slice(path, 0, i), rest = U.slice(path, i + 1);
          let cur;
          try { cur = owner[head]; } catch (e) { return; }
          if ((typeof cur === 'object' && cur !== null) || typeof cur === 'function') { K.chain(rest, leaf, cur); return; }
          if (cur !== undefined && cur !== null) return; // a primitive: the chain can never go on
          const d = desc(owner, head);
          if (d ? !d.configurable || !('value' in d) : head in owner) return; // never shadow a getter or a built-in (document.body)
          let v = cur;
          try {
            K.accessor(owner, head, () => v, x => { v = x; if ((typeof x === 'object' && x !== null) || typeof x === 'function') K.chain(rest, leaf, x); });
          } catch (e) {}
        },
        // the value a chain's last property holds now, without running an own getter
        valueOf(owner, prop) {
          const d = desc(owner, prop);
          if (d) return 'value' in d ? d.value : undefined;
          try { return owner[prop]; } catch (e) { return undefined; }
        },
        // the page's stack at this point, with the document's own inline code named inlineScript
        stack() {
          let s = '';
          try { s = U.str(new Err().stack || ''); } catch (e) {}
          const page = U.split(U.str(W.location.href), '#')[0], out = [], lines = U.split(s, '\n');
          for (let i = 1; i < lines.length; i++) U.push(out, U.join(U.split(U.trim(lines[i]), page + ':'), 'inlineScript:'));
          return U.join(out, '\n');
        },
        // name, value pairs after the fixed arguments, as an object
        opts(list) { const o = {}; for (let i = 0; i + 1 < list.length; i += 2) o[U.str(list[i])] = U.str(list[i + 1]); return o; },
        // runAt: '' / loading / 1 now, interactive / end / 2 at DOMContentLoaded, complete / idle / 3 at load
        when(at, fn) {
          const a = U.str(at || '');
          if (U.test(/^(interactive|end|2)$/, a) && D.readyState === 'loading') return K.on(D, 'DOMContentLoaded', fn, { once: true });
          if (U.test(/^(complete|idle|3)$/, a) && D.readyState !== 'complete') return K.on(W, 'load', fn, { once: true });
          fn();
        },
        // watch the document for added nodes (and attributes when names are given); returns stop()
        observe(fn, attrs) {
          if (!MO) return () => {};
          const ob = new MO(fn);
          ob.observe(D, attrs ? { childList: true, subtree: true, attributes: true, attributeFilter: attrs } : { childList: true, subtree: true });
          return () => ob.disconnect();
        },
        // run(): once at its time (asap: now too; complete: at load; else when the document is interactive), again on changes with stay
        dom(run, toks, attrs) {
          const t = ' ' + U.trim(U.str(toks || '')) + ' ', safe = () => { try { run(); } catch (e) {} };
          if (U.includes(t, ' asap ')) safe();
          K.when(U.includes(t, ' complete ') ? 'complete' : 'interactive', safe);
          if (!U.includes(t, ' stay ')) return;
          let queued = false;
          K.observe(() => { if (!queued) { queued = true; K.setTimeout(() => { queued = false; safe(); }, 0); } }, attrs);
        },
        all(sel) { try { return D.querySelectorAll(sel); } catch (e) { return []; } },
        unquote: s => U.replace(U.str(s == null ? '' : s), /^"(.*)"$/, '$1'),
        abs(u) { try { return new W.URL(U.str(u), W.location.href).href; } catch (e) { return U.str(u); } },
        // fetch(input, init) as the plain properties a condition can name
        fetchProps(input, init) {
          const p = { url: '', method: 'GET' };
          if (input && typeof input === 'object' && 'url' in input) {
            const ks = ['url', 'method', 'mode', 'credentials', 'cache', 'redirect', 'referrer', 'referrerPolicy', 'integrity', 'keepalive'];
            for (let i = 0; i < ks.length; i++) p[ks[i]] = input[ks[i]];
          } else p.url = K.abs(input);
          if (init && typeof init === 'object') { const ks = keys(init); for (let i = 0; i < ks.length; i++) p[ks[i]] = init[ks[i]]; }
          p.method = U.upper(U.str(p.method || 'GET'));
          return p;
        },
        // space-separated conditions, all must hold: name:value against that property, anything else against the URL
        conds(spec) {
          const tests = [], parts = U.filter(U.split(U.str(spec || ''), /\s+/), Boolean);
          for (let j = 0; j < parts.length; j++) {
            const part = parts[j], i = U.indexOf(part, ':'), name = i > 0 ? U.slice(part, 0, i) : '';
            if (U.test(/^(url|method|mode|credentials|cache|redirect|referrer|referrerPolicy|integrity|keepalive|body|headers|priority)$/, name)) {
              const m = K.match(U.slice(part, i + 1));
              U.push(tests, p => m(p[name] === undefined ? '' : typeof p[name] === 'object' ? K.text(p[name]) : U.str(p[name])));
            } else { const m = K.match(part); U.push(tests, p => m(p.url)); }
          }
          return p => { for (let i = 0; i < tests.length; i++) if (!tests[i](p)) return false; return true; };
        },
        rand(n) { let s = ''; while (s.length < n) s += U.slice(rand().toString(36), 2); return U.slice(s, 0, n); },
        // a stand-in response body: true (10 random characters), emptyObj, emptyArr, emptyStr, length:min[-max]
        body(d) {
          d = U.str(d || '');
          if (d === 'true') return K.rand(10);
          if (d === 'emptyObj') return '{}';
          if (d === 'emptyArr') return '[]';
          const m = U.exec(/^length:(\d+)(?:-(\d+))?$/, d);
          if (m) { const lo = Math.min(+m[1], 500000), hi = Math.min(m[2] ? +m[2] : lo, 500000); return K.rand(lo + Math.floor(rand() * Math.max(0, hi - lo + 1))); }
          return ''; // emptyStr, war:… (no resources in Epoch) and anything else
        },
        // the keys a path step walks: [] and [-] an array's indexes, * and {-} an object's own keys
        stepKeys(o, k) {
          if (k === '[]' || k === '[-]') { const out = []; if (U.isArray(o)) for (let i = 0; i < o.length; i++) U.push(out, i); return out; }
          return keys(o);
        },
        // json paths: a.b.c, [] each array item, * each own property, [-] / {-} drop the item / property the rest of the path is in
        has(o, parts, at = 0) {
          if (at >= parts.length) return true;
          if (!o || typeof o !== 'object') return false;
          const k = parts[at];
          if (k === '[]' || k === '*' || k === '[-]' || k === '{-}') { const ks = K.stepKeys(o, k); for (let i = 0; i < ks.length; i++) if (K.has(o[ks[i]], parts, at + 1)) return true; return false; }
          return hasOwn(o, k) && K.has(o[k], parts, at + 1);
        },
        prune(o, parts, at = 0) {
          if (!o || typeof o !== 'object' || at >= parts.length) return;
          const k = parts[at], last = at === parts.length - 1;
          if (k === '[-]') { if (U.isArray(o)) for (let i = o.length - 1; i >= 0; i--) if (K.has(o[i], parts, at + 1)) U.splice(o, i, 1); return; }
          if (k === '{-}') { const ks = keys(o); for (let i = 0; i < ks.length; i++) if (K.has(o[ks[i]], parts, at + 1)) delete o[ks[i]]; return; }
          if (k === '[]' || k === '*') { const ks = K.stepKeys(o, k); for (let i = 0; i < ks.length; i++) { if (last) delete o[ks[i]]; else K.prune(o[ks[i]], parts, at + 1); } return; }
          if (last) { if (hasOwn(o, k)) delete o[k]; return; }
          K.prune(o[k], parts, at + 1);
        },
        // json-prune's three arguments as one function that prunes an object in place (and returns it). need: paths that must
        // all be there; a /regex/ there only picks what uBlock logs, so it does not gate. stack: must match the call stack.
        pruner(prune, need, stackNeedle) {
          const words = s => U.map(U.filter(U.split(U.str(s || ''), /\s+/), Boolean), p => U.split(p, '.'));
          const paths = words(prune), req = U.test(/^\/.*\/[a-z]*$/, U.str(need || '')) ? [] : words(need);
          const st = stackNeedle ? K.match(stackNeedle) : null;
          return o => {
            try {
              if (!paths.length || !o || typeof o !== 'object') return o;
              for (let i = 0; i < req.length; i++) if (!K.has(o, req[i])) return o;
              if (st && !st(K.stack())) return o;
              for (let i = 0; i < paths.length; i++) K.prune(o, paths[i]);
            } catch (e) {}
            return o;
          };
        },
        getCookie() { try { return cookieD ? apply(cookieD.get, D, []) : D.cookie; } catch (e) { return ''; } },
        setCookie(c) { try { if (cookieD) apply(cookieD.set, D, [c]); else D.cookie = c; } catch (e) {} },
        cookieOf(name) {
          const parts = U.split(K.getCookie(), ';');
          for (let j = 0; j < parts.length; j++) {
            const part = parts[j], i = U.indexOf(part, '='), k = U.trim(i < 0 ? part : U.slice(part, 0, i));
            if (k === name) return i < 0 ? '' : U.trim(U.slice(part, i + 1));
          }
          return null;
        },
        // the words set-cookie accepts (any case), and set-*-storage-item's as well
        cookieWords: U.split('accept reject accepted rejected notaccepted allow disallow deny allowed denied approved disapproved checked unchecked dismiss dismissed enable disable enabled disabled essential nonessential forbidden forever hide hidden necessary required ok on off true t false f yes y no n all none functional granted done decline declined closed next mandatory disagree agree', ' '),
        smallInt: (s, lo) => U.test(/^-?\d+$/, s) && +s >= lo && +s <= 32767,
        // set-*-storage-item: one key (or every key a /regex/ matches, for $remove$)
        storage(kind, key, value) {
          let st;
          try { st = W[kind]; } catch (e) { return; }
          if (!st) return;
          key = K.unquote(key);
          if (!key) return;
          const v = U.str(value == null ? '' : value);
          if (v === '$remove$') {
            if (U.test(/^\/.+\/[a-z]*$/, key)) { const re = K.re(key), ks = keys(st); for (let i = 0; i < ks.length; i++) if (K.test(re, ks[i])) st.removeItem(ks[i]); }
            else st.removeItem(key);
            return;
          }
          let out = null;
          if (v === '' || v === "''" || v === '""' || v === 'emptyStr') out = '';
          else if (v === '{}' || v === 'emptyObj') out = '{}';
          else if (v === '[]' || v === 'emptyArr') out = '[]';
          else if (K.smallInt(v, -32767) || v === 'undefined' || v === 'null' || U.includes(K.cookieWords, U.lower(v))) out = v;
          if (out === null) return;
          try { st.setItem(key, out); } catch (e) {} // a full storage: left as it is
        },
        // the timer defusers: needle against the callback's source, delay exact, a-b, a-, -b (either may start with '!')
        timerIf(name, needle, delay) {
          needle = U.str(needle == null ? '' : needle); delay = U.str(delay == null ? '' : delay);
          if (needle === '' && delay === '') return; // no arguments: uBlock only logs
          const m = K.match(needle);
          let dm = () => true;
          if (delay !== '') {
            const not = delay[0] === '!', d = not ? U.slice(delay, 1) : delay, r = U.exec(/^(\d*)-(\d*)$/, d);
            const lo = r ? (r[1] === '' ? -Infinity : +r[1]) : +d, hi = r ? (r[2] === '' ? Infinity : +r[2]) : +d;
            dm = x => { const n = U.num(x) || 0; return (n >= lo && n <= hi) !== not; };
          }
          K.wrap(W, name, (t, self, a) => {
            if (m(K.text(a[0])) && dm(a[1])) { a = U.aslice(a); a[0] = function () {}; }
            return apply(t, self, a);
          });
        },
        // adjust-*: matching delays (default 1000, * any) times boost (default 0.05, kept within 1/50…50)
        adjust(name, needle, delay, boost) {
          const m = K.match(needle), want = delay === '*' ? null : (delay ? parseInt(delay, 10) : 1000);
          let b = parseFloat(boost);
          if (!isFinite(b)) b = 0.05;
          b = Math.min(50, Math.max(0.02, b));
          K.wrap(W, name, (t, self, a) => {
            if (m(K.text(a[0])) && (want === null || (U.num(a[1]) || 0) === want)) { a = U.aslice(a); a[1] = (U.num(a[1]) || 0) * b; }
            return apply(t, self, a);
          });
        },
        // remove-node-text / replace-node-text: nodes named name (script, #text, …) whose text matches, as they are added.
        // They stop when the document is interactive (DOMContentLoaded), as the wiki says; stay, 1 keeps them; quitAfter, ms
        // stops them that long after load.
        nodeEdit(name, needle, edit, toks) {
          if (!name || !needle) return;
          const want = U.lower(U.str(name)), re = K.re(needle), o = K.opts(toks);
          const inc = o.includes || o.condition ? K.match(o.includes || o.condition) : null, exc = o.excludes ? K.match(o.excludes) : null;
          let left = parseInt(o.sedCount, 10) || 0, stop = () => {};
          const handle = n => {
            if (!n || U.lower(U.str(n.nodeName)) !== want) return;
            const s = K.nodeText(n);
            if (!K.test(re, s) || (inc && !inc(s)) || (exc && exc(s))) return;
            const next = edit(s, re);
            if (next === s) return;
            K.setNodeText(n, next);
            if (left && --left === 0) stop();
          };
          if (want[0] !== '#') { const ns = K.all(want); for (let i = 0; i < ns.length; i++) handle(ns[i]); }
          stop = K.observe(recs => {
            for (let i = 0; i < recs.length; i++) {
              const r = recs[i], added = r.addedNodes || [];
              handle(r.target);
              for (let j = 0; j < added.length; j++) { const n = added[j]; handle(n); if (n.nodeType === 3) handle(n.parentNode); }
            }
          });
          if (o.stay === '1') return;
          const q = parseInt(o.quitAfter, 10);
          if (q > 0) K.when('complete', () => K.setTimeout(stop, q));
          else K.when('interactive', () => stop());
        },
      };
      K.on(W, 'error', e => { if (e && typeof e.message === 'string' && U.includes(e.message, magic)) e.preventDefault(); }, true);
      return K;
    }

    // ---- the scriptlets: (K, ...the filter's arguments as strings) ----

    function setConstant(K, path, raw, ...rest) {
      const U = K.U, r = U.str(raw == null ? '' : raw);
      const T = { undefined: [undefined], false: [false], true: [true], null: [null], '': [''], "''": [''], '""': [''], emptyStr: [''],
        '[]': [[]], emptyArr: [[]], '{}': [{}], emptyObj: [{}],
        noopFunc: [function () {}], trueFunc: [function () { return true; }], falseFunc: [function () { return false; }],
        throwFunc: [function () { throw new Error(K.magic); }] };
      let v;
      if (K.hasOwn(T, r)) v = T[r][0];
      else if (K.smallInt(r, -32767)) v = +r;
      else return; // anything else is not a value set-constant takes
      const o = rest.length % 2 ? { runAt: rest[0], ...K.opts(U.aslice(rest, 1)) } : K.opts(rest);
      const as = U.lower(U.replace(U.str(o.as || ''), /^as/i, ''));
      if (as === 'function') { const x = v; v = function () { return x; }; }
      else if (as === 'callback') { const x = v; v = function () { return function () { return x; }; }; }
      else if (as === 'resolved') v = Promise.resolve(v);
      else if (as === 'rejected') { v = Promise.reject(v); v.catch(() => {}); }
      K.when(o.runAt, () => K.chain(path, (owner, prop) => {
        const d = K.desc(owner, prop);
        if (d && !d.configurable) return;
        const cur = K.valueOf(owner, prop);
        // only a value of the same kind replaces a defined one (a number never becomes a function)
        if (cur !== undefined && cur !== null && v !== undefined && v !== null && typeof cur !== typeof v) return;
        K.accessor(owner, prop, () => v, () => {});
      }));
    }

    // reading throws; writes are ignored (the wiki's words)
    function abortOnPropertyRead(K, path) {
      K.chain(path, (owner, prop) => {
        const d = K.desc(owner, prop);
        if (d && !d.configurable) return;
        K.accessor(owner, prop, () => K.abort(), () => {});
      });
    }

    // writing throws; reading still gives the live value (an inherited getter is called, not snapshotted)
    function abortOnPropertyWrite(K, path) {
      K.chain(path, (owner, prop) => K.trap(owner, prop, null, () => K.abort()));
    }

    // context: matched against the decoded value of a data: src ("data:…" plus its decoded content), so /^data:/ picks
    // data: scripts; needle against the script's content (a data: script's decoded content)
    function abortCurrentScript(K, path, needle, context) {
      const U = K.U, m = K.match(needle), ctx = context ? K.match(context) : null, D = K.D;
      const check = () => {
        const s = D.currentScript;
        if (!s || U.lower(U.str(s.nodeName)) !== 'script') return;
        let text;
        const src = s.getAttribute('src');
        if (src) {
          if (!U.test(/^data:/i, src)) return; // an external file is not the current inline script
          const i = U.indexOf(src, ','), head = U.slice(src, 0, i + 1);
          try { text = U.test(/;base64,$/i, head) ? U.atob(U.slice(src, i + 1)) : U.decodeURIComponent(U.slice(src, i + 1)); } catch (e) { return; }
          if (ctx && !ctx(head + text)) return;
        } else {
          if (ctx) return;
          text = K.nodeText(s);
        }
        if (m(text)) K.abort();
      };
      K.chain(path, (owner, prop) => K.trap(owner, prop, check, check));
    }

    function abortOnStackTrace(K, path, needle) {
      if (!needle) return; // without a needle uBlock only logs
      const m = K.match(needle), check = () => { if (m(K.stack())) K.abort(); };
      K.chain(path, (owner, prop) => K.trap(owner, prop, check, check));
    }

    // needle against all of window.open's arguments joined by spaces (the wiki: "all the arguments are joined as a single
    // space-separated string"), so `nowoif, _blank` matches the target
    function noWindowOpenIf(K, needle, delay, decoy) {
      if (needle === 'debug') return; // uBlock's debug mode prevents nothing
      const U = K.U, m = K.match(needle), D = K.D;
      K.wrap(K.W, 'open', (t, self, a) => {
        const words = [];
        for (let i = 0; i < a.length; i++) U.push(words, K.text(a[i]));
        if (!m(U.join(words, ' '))) return K.apply(t, self, a);
        const s = parseFloat(delay);
        if (!(s > 0)) return null;
        // a decoy for a page that checks its pop-up opened: a hidden frame (an object with obj), whose window is returned and
        // goes away after delay seconds; blank loads about:blank instead of the URL
        const url = decoy === 'blank' ? 'about:blank' : K.abs(a[0] || 'about:blank');
        if (!U.test(/^(https?:|about:blank$)/, url)) return null;
        const el = D.createElement(decoy === 'obj' ? 'object' : 'iframe');
        if (decoy === 'obj') el.data = url; else el.src = url;
        el.style.cssText = 'display:block!important;position:absolute!important;left:-4096px!important;top:-4096px!important;width:1px!important;height:1px!important';
        (D.body || D.documentElement).appendChild(el);
        K.setTimeout(() => el.remove(), s * 1000);
        return el.contentWindow || null;
      });
    }

    function noSetTimeoutIf(K, needle, delay) { K.timerIf('setTimeout', needle, delay); }
    function noSetIntervalIf(K, needle, delay) { K.timerIf('setInterval', needle, delay); }
    function noRequestAnimationFrameIf(K, needle) { K.timerIf('requestAnimationFrame', needle, ''); }
    function adjustSetTimeout(K, needle, delay, boost) { K.adjust('setTimeout', needle, delay, boost); }
    function adjustSetInterval(K, needle, delay, boost) { K.adjust('setInterval', needle, delay, boost); }

    function addEventListenerDefuser(K, type, needle, ...toks) {
      const U = K.U;
      type = U.str(type == null ? '' : type); needle = U.str(needle == null ? '' : needle);
      if (type === '' && needle === '') return; // no arguments: uBlock only logs
      const mt = K.match(type), mh = K.match(needle), o = K.opts(toks), els = o.elements, W = K.W, D = K.D;
      const matches = W.Element && W.Element.prototype.matches;
      const mine = self => {
        if (!els) return true;
        if (els === 'window') return self === W;
        if (els === 'document') return self === D;
        try { return !!self && !!matches && K.apply(matches, self, [els]); } catch (e) { return false; }
      };
      K.when(o.runAt, () => K.wrap(W.EventTarget.prototype, 'addEventListener', (t, self, a) => {
        if (mine(self) && mt(U.str(a[0])) && mh(K.text(a[1]))) return undefined;
        return K.apply(t, self, a);
      }));
    }

    function removeNodeText(K, name, needle, ...toks) { K.nodeEdit(name, needle, () => '', toks); }

    // trusted: a code-execution primitive (it rewrites inline scripts), so only the uBlock lists may use it (worker.js and
    // blocker.scriptletsFor keep it from any other list)
    function replaceNodeText(K, name, pattern, replacement, ...toks) {
      const U = K.U, by = U.str(replacement == null ? '' : replacement);
      K.nodeEdit(name, pattern, (s, re) => { re.lastIndex = 0; return U.replace(s, re, by); }, toks);
    }

    function noFetchIf(K, conds, directive, extra) {
      if (!conds) return; // no arguments: uBlock only logs
      const test = K.conds(conds), W = K.W;
      let x = {};
      try { const j = K.parse(extra || '{}'); if (j && typeof j === 'object') x = j; } catch (e) {}
      K.wrap(W, 'fetch', (t, self, a) => {
        let p;
        try { p = K.fetchProps(a[0], a[1]); } catch (e) { return K.apply(t, self, a); }
        if (!test(p)) return K.apply(t, self, a);
        const r = new K.Resp(K.body(directive), { status: 200, statusText: typeof x.statusText === 'string' ? x.statusText : 'OK' });
        try {
          K.def(r, 'url', { value: p.url });
          if (typeof x.type === 'string') K.def(r, 'type', { value: x.type });
          if (typeof x.ok === 'boolean') K.def(r, 'ok', { value: x.ok });
        } catch (e) {}
        return Promise.resolve(r);
      });
    }

    function noXhrIf(K, conds, directive) {
      if (!conds) return;
      const U = K.U, test = K.conds(conds), W = K.W, X = W.XMLHttpRequest;
      if (!X) return;
      const hit = new WeakMap(), Ev = W.Event, PEv = W.ProgressEvent || W.Event, dispatch = W.EventTarget.prototype.dispatchEvent;
      K.wrap(X.prototype, 'open', (t, self, a) => {
        try { const p = { method: U.upper(U.str(a[0] || 'GET')), url: K.abs(a[1]) }; if (test(p)) hit.set(self, p); else hit.delete(self); } catch (e) {}
        return K.apply(t, self, a);
      });
      K.wrap(X.prototype, 'send', (t, self, a) => {
        const p = hit.get(self);
        if (!p) return K.apply(t, self, a);
        const body = K.body(directive), type = self.responseType;
        let response = body;
        if (type === 'json') { try { response = K.parse(body); } catch (e) { response = null; } }
        else if (type === 'arraybuffer') response = new ArrayBuffer(0);
        else if (type === 'blob') response = new W.Blob([body]);
        else if (type === 'document') response = null;
        const v = { readyState: 4, status: 200, statusText: 'OK', response, responseURL: p.url };
        if (type === '' || type === 'text') v.responseText = body;
        const ks = K.keys(v);
        for (let i = 0; i < ks.length; i++) K.def(self, ks[i], { configurable: true, value: v[ks[i]] });
        K.setTimeout(() => {
          const evs = ['readystatechange', 'load', 'loadend'];
          for (let i = 0; i < evs.length; i++) try { K.apply(dispatch, self, [i ? new PEv(evs[i]) : new Ev(evs[i])]); } catch (e) {}
        }, 1);
        return undefined;
      });
    }

    function noevalIf(K, needle) {
      if (!needle) return;
      const m = K.match(needle);
      K.wrap(K.W, 'eval', (t, self, a) => (m(K.text(a[0])) ? undefined : K.apply(t, self, a)));
    }

    function noeval(K) { K.wrap(K.W, 'eval', () => undefined); }

    function jsonPrune(K, prune, need, stack) {
      if (!prune) return; // no arguments: uBlock only logs
      const fix = K.pruner(prune, need, stack), R = K.W.Response, then = Promise.prototype.then;
      K.wrap(JSON, 'parse', (t, self, a) => fix(K.apply(t, self, a)));
      if (R) K.wrap(R.prototype, 'json', (t, self, a) => K.apply(then, K.apply(t, self, a), [fix]));
    }

    function jsonPruneFetchResponse(K, prune, need, ...toks) {
      if (!prune) return;
      const o = K.opts(toks), test = o.propsToMatch ? K.conds(o.propsToMatch) : () => true;
      const fix = K.pruner(prune, need, o.stackToMatch), then = Promise.prototype.then, R = K.W.Response.prototype;
      const clone = R.clone, text = R.text;
      K.wrap(K.W, 'fetch', (t, self, a) => {
        const out = K.apply(t, self, a);
        let p;
        try { p = K.fetchProps(a[0], a[1]); } catch (e) { return out; }
        if (!test(p)) return out;
        return K.apply(then, out, [res => K.apply(then, K.apply(text, K.apply(clone, res, []), []), [txt => {
          let j;
          try { j = K.parse(txt); } catch (e) { return res; }
          if (!j || typeof j !== 'object') return res;
          const r = new K.Resp(K.stringify(fix(j)), { status: res.status, statusText: res.statusText, headers: res.headers });
          try { K.def(r, 'url', { value: res.url }); K.def(r, 'type', { value: res.type }); K.def(r, 'redirected', { value: res.redirected }); } catch (e) {}
          return r;
        }, () => res])]);
      });
    }

    function jsonPruneXhrResponse(K, prune, need, ...toks) {
      if (!prune) return;
      const U = K.U, X = K.W.XMLHttpRequest;
      if (!X) return;
      const o = K.opts(toks), test = o.propsToMatch ? K.conds(o.propsToMatch) : () => true;
      const fix = K.pruner(prune, need, o.stackToMatch), P = X.prototype;
      const rs = K.desc(P, 'response'), rt = K.desc(P, 'responseText'), ready = K.desc(P, 'readyState'), rtype = K.desc(P, 'responseType');
      if (!rs || !rt || !ready) return;
      const done = new WeakMap();
      const read = self => {
        if (K.apply(ready.get, self, []) !== 4) return null;
        let c = done.get(self);
        if (c) return c;
        const type = rtype ? K.apply(rtype.get, self, []) : self.responseType, raw = K.apply(rs.get, self, []);
        c = { response: raw, responseText: type === '' || type === 'text' ? K.apply(rt.get, self, []) : undefined };
        try {
          if (type === 'json' && raw && typeof raw === 'object') fix(raw);
          else if (type === '' || type === 'text') { const j = K.parse(c.responseText); if (j && typeof j === 'object') c.response = c.responseText = K.stringify(fix(j)); }
        } catch (e) {}
        done.set(self, c);
        return c;
      };
      K.wrap(P, 'open', (t, self, a) => {
        try {
          if (test({ method: U.upper(U.str(a[0] || 'GET')), url: K.abs(a[1]) })) {
            K.def(self, 'response', { configurable: true, get() { const c = read(self); return c ? c.response : K.apply(rs.get, self, []); } });
            K.def(self, 'responseText', { configurable: true, get() { const c = read(self); return c ? c.responseText : K.apply(rt.get, self, []); } });
          }
        } catch (e) {}
        return K.apply(t, self, a);
      });
    }

    function removeAttr(K, attrs, selector, toks) {
      const U = K.U, names = U.filter(U.map(U.split(U.str(attrs || ''), '|'), s => U.trim(s)), Boolean);
      if (!names.length) return;
      const sel = selector || U.join(U.map(names, n => `[${CSS.escape(n)}]`), ',');
      K.dom(() => { const els = K.all(sel); for (let i = 0; i < els.length; i++) for (let j = 0; j < names.length; j++) els[i].removeAttribute(names[j]); }, toks, names);
    }

    function removeClass(K, classes, selector, toks) {
      const U = K.U, names = U.filter(U.map(U.split(U.str(classes || ''), '|'), s => U.trim(s)), Boolean);
      if (!names.length) return;
      const sel = selector || U.join(U.map(names, n => `.${CSS.escape(n)}`), ',');
      K.dom(() => { const els = K.all(sel); for (let i = 0; i < els.length; i++) for (let j = 0; j < names.length; j++) els[i].classList.remove(names[j]); }, toks, ['class']);
    }

    function setAttr(K, selector, attr, value) {
      const U = K.U, v = U.str(value == null ? '' : value);
      attr = U.str(attr || '');
      // never an event handler (that would be code) and only the documented values
      if (!selector || !attr || U.test(/^on/i, attr) || !U.test(/^[A-Za-z_:][-\w:.]*$/, attr)) return;
      const copy = U.exec(/^\[([-\w:.]+)\]$/, v);
      if (!copy && !(v === '' || v === 'true' || v === 'false' || K.smallInt(v, 0))) return;
      K.dom(() => {
        const els = K.all(selector);
        for (let i = 0; i < els.length; i++) {
          const el = els[i], next = copy ? el.getAttribute(copy[1]) : v;
          if (next !== null && el.getAttribute(attr) !== next) el.setAttribute(attr, next);
        }
      }, 'stay', [attr]);
    }

    function hrefSanitizer(K, selector, source) {
      if (!selector) return;
      const U = K.U, src = U.str(source || '');
      const pick = a => {
        if (src === '' || src === 'text') return U.trim(K.nodeText(a));
        const at = U.exec(/^\[([-\w:.]+)\]$/, src);
        if (at) return a.getAttribute(at[1]);
        if (src[0] === '?') {
          let u = a.href;
          const qs = U.split(U.slice(src, 1), '?');
          for (let i = 0; i < qs.length; i++) { try { u = new K.W.URL(u).searchParams.get(qs[i]); } catch (e) { return null; } if (!u) return null; }
          return u;
        }
        return null;
      };
      K.dom(() => {
        const els = K.all(selector);
        for (let i = 0; i < els.length; i++) {
          const a = els[i];
          if (U.lower(U.str(a.nodeName)) !== 'a' || !a.hasAttribute('href')) continue;
          const v = pick(a);
          let ok = false;
          try { ok = !!v && U.test(/^https?:$/, new K.W.URL(v).protocol); } catch (e) {}
          if (ok && a.getAttribute('href') !== v) a.setAttribute('href', v);
        }
      }, 'stay', ['href']);
    }

    function removeCookie(K, needle, ...toks) {
      const U = K.U, m = K.match(needle), o = K.opts(toks), host = K.W.location.hostname;
      const doms = ['', host, '.' + host];
      if (U.startsWith(host, 'www.')) U.push(doms, U.slice(host, 4), U.slice(host, 3));
      const kill = () => {
        const parts = U.split(K.getCookie(), ';');
        for (let j = 0; j < parts.length; j++) {
          const part = parts[j], i = U.indexOf(part, '='), name = U.trim(i < 0 ? part : U.slice(part, 0, i));
          if (!name || name === 'cf_clearance' || name === '__cf_bm' || !m(name)) continue;
          for (let d = 0; d < doms.length; d++) { K.setCookie(`${name}=; Max-Age=0; path=/${doms[d] ? '; domain=' + doms[d] : ''}`); K.setCookie(`${name}=; Max-Age=0${doms[d] ? '; domain=' + doms[d] : ''}`); }
        }
      };
      K.on(K.W, 'beforeunload', kill);
      if (!o.when) { kill(); return; }
      const evs = U.filter(U.split(o.when, /\s+/), Boolean);
      for (let i = 0; i < evs.length; i++) K.on(K.W, evs[i], () => K.setTimeout(kill, 500), { passive: true, capture: true });
    }

    function setCookie(K, name, value, path, ...toks) {
      const U = K.U, v = U.str(value == null ? '' : value);
      name = K.unquote(name);
      if (!name || name === 'cf_clearance' || name === '__cf_bm' || U.test(/[;=\s]/, name)) return;
      if (!(K.smallInt(v, -32767) || U.includes(K.cookieWords, U.lower(v)))) return;
      const o = K.opts(toks), before = K.cookieOf(encodeURIComponent(name));
      if (before !== null && o.dontOverwrite === '1') return;
      let c = `${encodeURIComponent(name)}=${encodeURIComponent(v)}`;
      if (path !== 'none') c += `; path=${path || '/'}`;
      if (U.test(/^__(Secure|Host)-/, name)) c += '; Secure';
      K.setCookie(c);
      // reload only when the cookie is new and really took, so a refused cookie cannot loop
      if (o.reload === '1' && before !== encodeURIComponent(v) && K.cookieOf(encodeURIComponent(name)) === encodeURIComponent(v)) K.W.location.reload();
    }

    function setLocalStorageItem(K, key, value) { K.storage('localStorage', key, value); }
    function setSessionStorageItem(K, key, value) { K.storage('sessionStorage', key, value); }

    function nowebrtc(K) {
      const W = K.W;
      const Fake = function RTCPeerConnection() {};
      const none = () => {}, later = () => Promise.resolve();
      Fake.prototype = { close: none, createDataChannel: () => ({ close: none, send: none, addEventListener: none, removeEventListener: none }),
        createOffer: later, createAnswer: later, setLocalDescription: later, setRemoteDescription: later, addIceCandidate: later,
        getStats: later, addEventListener: none, removeEventListener: none, dispatchEvent: () => false, addTrack: none, getSenders: () => [] };
      const names = ['RTCPeerConnection', 'webkitRTCPeerConnection'];
      for (let i = 0; i < names.length; i++) {
        const n = names[i];
        if (!(n in W)) continue;
        try { const d = K.desc(W, n); K.def(W, n, { configurable: true, writable: d ? !!d.writable : true, enumerable: d ? d.enumerable : false, value: Fake }); } catch (e) {}
      }
    }

    function preventInnerHTML(K, selector, needle) {
      const E = K.W.Element, d = E && K.desc(E.prototype, 'innerHTML');
      if (!d || !d.set) return;
      const m = K.match(needle), matches = E.prototype.matches;
      K.def(E.prototype, 'innerHTML', { ...d, set: K.native(new Proxy(d.set, { apply(t, self, a) {
        try { if ((!selector || K.apply(matches, self, [selector])) && m(K.U.str(a[0]))) return undefined; } catch (e) {}
        return K.apply(t, self, a);
      } }), 'set innerHTML') });
    }

    function refreshDefuser(K, seconds) {
      K.when('interactive', () => {
        let s = parseFloat(seconds);
        if (!(s >= 0)) { const meta = K.D.querySelector('meta[http-equiv="refresh" i]'); s = meta ? parseFloat(meta.getAttribute('content')) : NaN; }
        if (s >= 0) K.setTimeout(() => K.W.stop(), Math.max(0, s * 1000 - 100)); // just before the refresh fires
      });
    }

    // 167: YouTube's own player says when it is showing an ad. While it does (two signals: the player's ad state and ad
    // UI inside it), mute it, move it to its end, press Skip and hide the picture; afterwards put the owner's mute and
    // speed back exactly. Independent of filter-list freshness. Also hides ad slots and the "ad blockers" dialog.
    function mediaAdSkip(K) {
      const U = K.U, PLAYER = '#movie_player, .html5-video-player', VIDEO = '#movie_player video, .html5-video-player video',
        ADUI = '.ytp-ad-module *, .video-ads *, .ytp-ad-player-overlay, .ytp-ad-player-overlay-layout, .ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern',
        SKIP = '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button',
        SLOTS = 'ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-rich-item-renderer:has(ytd-ad-slot-renderer), #masthead-ad, #player-ads, ytd-companion-slot-renderer, ytd-banner-promo-renderer, ytd-promoted-sparkles-web-renderer',
        WALL = 'tp-yt-paper-dialog:has(ytd-enforcement-message-view-model), ytd-enforcement-message-view-model, tp-yt-iron-overlay-backdrop.opened';
      let saved = null;
      const first = sel => { const l = K.all(sel); return l.length ? l[0] : null; };
      const cls = (el, name) => { try { return U.includes(' ' + U.str(el.getAttribute('class') || '') + ' ', ' ' + name + ' '); } catch (e) { return false; } };
      const hide = el => { try { el.style.setProperty('display', 'none', 'important'); } catch (e) {} };
      const pass = () => {
        const player = first(PLAYER), video = first(VIDEO);
        const ad = !!player && !!video && (cls(player, 'ad-showing') || cls(player, 'ad-interrupting')) && K.all(ADUI).length > 0;
        if (ad) {
          if (!saved) saved = { video, muted: !!video.muted, rate: video.playbackRate };
          try { video.muted = true; video.style.setProperty('opacity', '0', 'important'); } catch (e) {}
          const d = video.duration;
          try { if (d > 0 && d < Infinity) { if (video.currentTime < d - 0.05) video.currentTime = d; } else video.playbackRate = 16; } catch (e) {}
          const skip = K.all(SKIP);
          for (let i = 0; i < skip.length; i++) try { skip[i].click(); } catch (e) {}
        } else if (saved) {
          const v = saved.video;
          try { v.muted = saved.muted; if (v.playbackRate !== saved.rate) v.playbackRate = saved.rate; v.style.removeProperty('opacity'); } catch (e) {}
          saved = null;
        }
        const slots = K.all(SLOTS);
        for (let i = 0; i < slots.length; i++) hide(slots[i]);
        const wall = K.all(WALL);
        if (wall.length) {
          for (let i = 0; i < wall.length; i++) hide(wall[i]);
          if (video && !ad && video.paused) try { const p = video.play(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (e) {}
        }
      };
      const loop = () => { try { pass(); } catch (e) {} K.setTimeout(loop, 300); };
      loop();
    }

    function disableNewtabLinks(K) {
      const closest = K.W.Element && K.W.Element.prototype.closest;
      K.on(K.D, 'click', e => {
        let a = null;
        try { a = e.target && closest ? K.apply(closest, e.target, ['a[target]']) : null; } catch (err) {}
        if (a && !K.U.test(/^_(self|top|parent)$/i, a.getAttribute('target') || '')) e.preventDefault();
      }, true);
    }
  }
}

// File drops cross IPC only from a native drop in the isolated world; no bridge is exposed to page scripts.
if (typeof window !== 'undefined' && window === window.top && !['chrome-extension:', 'dot-plugin:'].includes(location.protocol)) {
  const { ipcRenderer, webUtils } = require('electron');
  // §211: after the page's own handlers (bubble phase), and only when the page left it: its editors and upload zones decide first
  addEventListener('dragover', e => { if (e.isTrusted && !e.defaultPrevented && Array.from(e.dataTransfer?.types || []).includes('Files')) e.preventDefault(); }, false);
  // 156: a web page goes first, so its own upload zone keeps the drop; Epoch opens the files only when the page left the
  // drop unhandled (the tab guard refuses Chromium's own file navigation). A local document has no such zone to protect.
  const web = location.protocol !== 'file:';
  addEventListener('drop', e => {
    if (!e.isTrusted || !Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    const paths = Array.from(e.dataTransfer.files).slice(0, 32).map(f => { try { return webUtils.getPathForFile(f); } catch { return ''; } }).filter(Boolean);
    if (!paths.length) return;
    if (web) { setTimeout(() => { if (!e.defaultPrevented) ipcRenderer.send('files:drop', paths); }, 0); return; }
    e.preventDefault(); e.stopImmediatePropagation(); ipcRenderer.send('files:drop', paths);
  }, !web);
}
