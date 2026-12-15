// Picture in picture: the bar's PiP button, /pip, the video context-menu entry and auto picture in picture on a tab switch.
// OWNER: PIP builder (pass D1). Contract: ARCHITECTURE.md 25.3. Main process; Electron is required inside functions only.
// Chromium's own video PiP (requestPictureInPicture): its always-on-top window has play/pause and back-to-tab controls.
// Never a preload: main runs one constant snippet with a user gesture, in isolated world 1007 of the top document (it
// reaches same-origin frames through contentDocument) and, for a cross-origin frame (a YouTube embed), in that frame's
// main world, because Electron 45's WebFrameMain has no isolated-world call. The snippet carries no page data (at most a
// click's integer coordinates) and returns booleans and two numbers, so a page can at most refuse or lie about PiP.
// The user gesture PiP needs is a real activation the page can use (pop-ups, leave-page sheets, a frame moving the whole
// tab), so it goes only to the top document (and its same-origin frames) or to the frame the owner right-clicked, never to
// another site's frame; auto PiP needs a page the owner has already used (their own click or key in the tab: an agent's
// scripted gesture is no input event, so a video the agent started stays in its tab), and an audible video of a real size.
'use strict';

const WORLD = 1007; // isolated world for the PiP snippets (1001 agent, 1002 favicons, 1003 autofill, 1004 See, 1005 plugins, 1006 blocker)
const NOT_FOUND = { ok: false, error: 'not-found', message: 'no video to pop out here' };
const IN_FRAME = { ok: false, error: 'not-found', message: 'right-click the video to pop it out' }; // another site's frame
const NO_TAB = { ok: false, error: 'no-tab', message: 'no tab' };
const POLL_MS = 2000;   // while a tab is in PiP: notice the owner closing the floating window
const CALL_MS = 3000;   // a page stuck in alert() never answers; give up on it
const MAX_FRAMES = 20;  // cross-origin frames asked per tab
const USED = new Set(['mouseDown', 'rawKeyDown', 'keyDown', 'touchStart']); // the owner's own input that activates a page
const NONE = { video: false, playing: false, pip: false, score: 0, playScore: 0, active: false };
let fake = false; // tests: never a real PiP window (ctx.isTest turns it on)
const dep = { tabs: () => require('./tabs'), settings: () => require('./settings-store') }; // the self-check swaps these

// ---------------------------------------------------------------------------------------------
// In-page code, sent as source text. op: probe | enter (largest capable video) | auto (largest audible playing one of at
// least 320x180) | at (the video under x,y, else the largest) | exit | fs (exit for a video inside the page's full-screen
// element: the same video went full screen, pass FS). Capable: readyState >= 2, videoWidth > 0, no
// disablePictureInPicture, no mediaKeys (EME / DRM). Fake mode marks the video data-epoch-pip="1" instead of calling the
// PiP API, and like the real API only with a user activation. active: the owner has used this page (sticky activation).
async function inPage(op, fake, x, y) {
  const MARK = 'data-epoch-pip', MIN = 320 * 180, roots = [];
  const walk = (root, depth) => { // the document, its open shadow roots and its same-origin frames
    roots.push(root);
    for (const el of root.querySelectorAll('*')) {
      if (roots.length >= 100) return;
      if (el.shadowRoot) walk(el.shadowRoot, depth);
      else if ((el.tagName === 'IFRAME' || el.tagName === 'FRAME') && depth < 4) { let d = null; try { d = el.contentDocument; } catch {} if (d) walk(d, depth + 1); }
    }
  };
  walk(document, 0);
  const vids = [];
  for (const r of roots) for (const v of r.querySelectorAll('video')) vids.push(v);
  const capable = v => v.readyState >= 2 && v.videoWidth > 0 && !v.disablePictureInPicture && !v.mediaKeys;
  const playing = v => !v.paused && !v.ended;
  const area = v => { const r = v.getBoundingClientRect(); return r.width * r.height; };
  const shows = v => capable(v) && playing(v) && area(v) >= MIN; // the bar's button: not for a thumbnail or a small clip
  const audible = v => shows(v) && !v.muted && v.volume > 0;     // auto PiP: a muted background video stays in the page
  const act = typeof navigator === 'object' && navigator ? navigator.userActivation : null;
  const inPip = v => (fake ? v.getAttribute(MARK) === '1' : v.getRootNode().pictureInPictureElement === v);
  const inFs = v => { // the element in full screen is the video or holds it, here or up through same-origin frames
    for (let n = v, d = v.ownerDocument; n && d;) {
      const f = d.fullscreenElement;
      if (f && (f === n || (typeof f.contains === 'function' && f.contains(n)))) return true;
      let fe = null; try { fe = d.defaultView && d.defaultView.frameElement; } catch {}
      n = fe; d = fe && fe.ownerDocument;
    }
    return false;
  };
  const size = v => {
    const r = v.getBoundingClientRect(), w = v.ownerDocument.defaultView, W = (w && w.innerWidth) || 0, H = (w && w.innerHeight) || 0;
    if (!(r.width > 0 && r.height > 0)) return 0;
    const seen = Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0));
    return seen > 0 ? seen : r.width * r.height / 1e6; // scrolled away: after every visible one
  };
  const best = list => list.reduce((b, v) => { const s = size(v); return s > b[1] ? [v, s] : b; }, [null, 0]);
  const under = (d, px, py, depth) => {
    for (const el of d.elementsFromPoint(px, py)) {
      if (el.tagName === 'VIDEO') return el;
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        let c = null; try { c = el.contentDocument; } catch {}
        const r = el.getBoundingClientRect();
        return c && depth < 4 ? under(c, px - r.left - el.clientLeft, py - r.top - el.clientTop, depth + 1) : null;
      }
    }
    return null;
  };
  try {
    if (op === 'exit' || op === 'fs') {
      for (const v of vids) if (inPip(v) && (op === 'exit' || inFs(v))) { if (fake) v.removeAttribute(MARK); else await v.ownerDocument.exitPictureInPicture(); }
    } else if (op !== 'probe') {
      const ok = vids.filter(capable);
      let v = op === 'at' ? under(document, x, y, 0) : null;
      if (!v || !capable(v)) v = best(op === 'auto' ? vids.filter(audible) : ok)[0];
      if (v && fake) { if (!act || act.isActive) { for (const o of vids) o.removeAttribute(MARK); v.setAttribute(MARK, '1'); } }
      else if (v) await v.requestPictureInPicture();
    }
  } catch {}
  const ok = vids.filter(capable);
  return { video: ok.length > 0, playing: vids.some(shows), pip: vids.some(inPip), score: best(ok)[1], playScore: best(vids.filter(audible))[1], active: !!(act && act.hasBeenActive) };
}
const SRC = inPage.toString();
const OPS = new Set(['probe', 'enter', 'auto', 'at', 'exit', 'fs']);
const int = n => (Number.isInteger(n) && Math.abs(n) <= 1e5 ? n : 0);
/** The constant snippet for op; x and y are checked integers (the click's point in CSS pixels). */
function snippet(op, x = 0, y = 0) {
  if (!OPS.has(op)) throw new Error('unknown pip op');
  return `(${SRC})(${JSON.stringify(op)}, ${fake === true}, ${int(x)}, ${int(y)})`;
}
const num = n => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(n, 1e12) : 0);
const clean = r => (r && typeof r === 'object'
  ? { video: r.video === true, playing: r.playing === true, pip: r.pip === true, score: num(r.score), playScore: num(r.playScore), active: r.active === true } : NONE);
const merge = rs => ({ video: rs.some(r => r.video), playing: rs.some(r => r.playing), pip: rs.some(r => r.pip), score: 0, playScore: 0, active: false });

// Where the snippet runs: the top document's isolated world, plus each cross-origin http(s) frame its parent cannot reach.
const topRunner = wc => ({ top: true, run: (code, g) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], g) });
const frameRunner = f => ({ top: false, run: (code, g) => f.executeJavaScript(code, g) });
function runners(wc) {
  const out = [topRunner(wc)];
  let frames = [];
  try { frames = wc.mainFrame.framesInSubtree || []; } catch {}
  for (const f of frames) {
    try { if (out.length < MAX_FRAMES + 1 && f.parent && f.origin !== f.parent.origin && /^https?:/i.test(f.url)) out.push(frameRunner(f)); } catch {}
  }
  return out;
}
/** One bounded call; never rejects. gesture: only for enter (requestPictureInPicture needs a user activation; see enter). */
function call(runner, code, gesture = false) {
  let timer;
  const late = new Promise(r => { timer = setTimeout(r, CALL_MS, null); });
  return Promise.race([Promise.resolve().then(() => runner.run(code, gesture)), late]).then(clean, () => NONE).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------------------------
// Per tab state: idle | ready (a capable video plays) | entering | pip | leaving (25.3). Ops on a tab run one at a time.
const entries = new Map(); // tabId -> entry
const byWc = new WeakMap(); // WebContents -> its entry (a re-wired view drops its old listeners)
let poll = null;

const webPage = wc => { try { return !wc.isDestroyed() && /^https?:/i.test(wc.getURL()); } catch { return false; } };
const mgrOf = id => { try { return dep.tabs().managerOf(id); } catch { return null; } };
function mgr(P, id) {
  try {
    if (!P || !Number.isInteger(id)) return null;
    const byTab = mgrOf(id);
    if (byTab && byTab.has(id) && byTab.profile && byTab.profile.id === P.id) return byTab;
    const cur = dep.tabs().of(P);
    return cur && cur.has(id) ? cur : null;
  } catch { return null; }
}
function autoOn(P) { try { return dep.settings().of(P).get('pip').auto === true; } catch { return false; } }
const otherPip = e => [...entries.values()].some(o => o !== e && o.state === 'pip');
/** On screen now: the active tab, or its split partner. */
function shown(e) {
  const m = mgrOf(e.id); if (!m) return false;
  const a = m.activeId(), s = m.splitOf ? m.splitOf(e.id) : null;
  return a === e.id || (!!s && (s.left === a || s.right === a));
}

function live(e) {
  let ok = false;
  try { ok = !e.wc.isDestroyed() && mgrOf(e.id)?.wcOf(e.id) === e.wc; } catch {}
  if (!ok) forget(e);
  return ok;
}
function enqueue(e, fn) {
  e.pending++;
  const p = e.q.then(() => (live(e) ? fn() : undefined)).finally(() => { e.pending--; });
  e.q = p.catch(() => {});
  return p;
}
function settle(e, r) {
  if (!r.pip) e.auto = false;
  e.state = r.pip ? 'pip' : r.playing ? 'ready' : 'idle';
  const video = r.pip || r.playing;
  if (video !== e.video || r.pip !== e.pip) {
    e.video = video; e.pip = r.pip;
    const m = mgrOf(e.id);
    if (m) m.setMeta(e.id, { video, pip: r.pip });
  }
  syncPoll();
}
async function probeAll(e) {
  if (!webPage(e.wc)) return NONE;
  return merge(await Promise.all(runners(e.wc).map(r => call(r, snippet('probe')))));
}
function probeSoon(e) { // media events come in bursts: one queued probe at a time
  if (e.probeQueued) return;
  e.probeQueued = true;
  enqueue(e, async () => { e.probeQueued = false; settle(e, await probeAll(e)); }).catch(() => {});
}
/**
 * entering: pick the frame holding the best video (or the click's frame), ask it, then look. The user gesture goes to the
 * top document or the frame the owner right-clicked only: with one, another site's frame could move the whole tab.
 * Auto: the top document and its same-origin frames, once the owner has used the page. @returns true | false | 'frame'
 */
async function enter(e, op, at = null, blocked) {
  if (!webPage(e.wc)) { settle(e, NONE); return false; }
  let target = at && at.runner;
  if (!target) {
    const rs = op === 'auto' ? [topRunner(e.wc)] : runners(e.wc), ps = await Promise.all(rs.map(r => call(r, snippet('probe'))));
    let s = 0;
    ps.forEach((p, i) => { const n = op === 'auto' ? p.playScore : p.score; if (n > s) { s = n; target = rs[i]; } });
    if (op === 'auto') { if (!target || !ps[0].active) return false; } // the top probe alone says nothing about the frames' videos
    else if (!target) { settle(e, merge(ps)); return false; }
  }
  if (blocked?.(e.wc)) return false;
  e.state = 'entering';
  await call(target, snippet(at ? at.op : op, at ? at.x : 0, at ? at.y : 0), !!at || target.top === true);
  const r = await probeAll(e);
  if (r.pip) {
    e.auto = op === 'auto';
    // one PiP in the whole app (Chromium's rule): Chromium already closed the other tab's window; the fake ends it here
    for (const o of entries.values()) if (o !== e && o.state === 'pip') enqueue(o, async () => { if (fake) await exit(o); else settle(o, await probeAll(o)); }).catch(() => {});
  }
  settle(e, r);
  return r.pip ? true : !at && !target.top ? 'frame' : false;
}
async function exit(e) {
  e.state = 'leaving';
  if (webPage(e.wc)) await Promise.all(runners(e.wc).map(r => call(r, snippet('exit'))));
  e.auto = false;
  settle(e, await probeAll(e));
}
function reset(e) { e.probeQueued = false; e.owned = false; settle(e, NONE); } // a new document or a dead renderer: its PiP ended with it
function forget(e) {
  for (const [ev, fn] of e.ls) { try { e.wc.removeListener(ev, fn); } catch {} }
  e.ls = [];
  if (entries.get(e.id) === e) entries.delete(e.id);
  if (byWc.get(e.wc) === e) byWc.delete(e.wc);
  syncPoll();
}
function syncPoll() {
  const any = [...entries.values()].some(x => x.state === 'pip');
  if (any && !poll) { poll = setInterval(tick, POLL_MS); if (poll.unref) poll.unref(); }
  else if (!any && poll) { clearInterval(poll); poll = null; }
}
function tick() { for (const x of entries.values()) if (x.state === 'pip') probeSoon(x); }

/** tabs onWebContents: watch one tab's media (media-started-playing, media-paused, navigations, destroyed). @returns the entry */
function watch(P, tabId, wc) {
  if (!wc || typeof wc.on !== 'function' || !Number.isInteger(tabId)) return null;
  const old = byWc.get(wc); if (old) forget(old);
  const prev = entries.get(tabId);
  if (prev && prev.wc !== wc) { forget(prev); if (prev.video || prev.pip) mgrOf(tabId)?.setMeta(tabId, { video: false, pip: false }); } // a renderer swap
  const e = { id: tabId, P, wc, state: 'idle', auto: false, owned: false, video: false, pip: false, q: Promise.resolve(), pending: 0, probeQueued: false, ls: [] };
  const on = (ev, fn) => { wc.on(ev, fn); e.ls.push([ev, fn]); };
  on('media-started-playing', () => probeSoon(e));
  on('input-event', (_ev, i) => { if (i && USED.has(i.type)) e.owned = true; });
  on('media-paused', () => probeSoon(e));
  on('did-navigate', () => reset(e));
  on('did-navigate-in-page', (_ev, _url, isMain) => { if (isMain) probeSoon(e); });
  on('render-process-gone', () => reset(e));
  on('destroyed', () => forget(e));
  entries.set(tabId, e); byWc.set(wc, e);
  if (webPage(wc)) probeSoon(e); // an adopted ghost view may already be playing
  return e;
}
const entryFor = (P, id, wc) => { const e = entries.get(id); return e && e.wc === wc ? e : watch(P, id, wc); };

/** tabs onDeactivate: the tab stops being visible; pops a playing video out when the profile's pip.auto is on. */
function leave(P, tabId, blocked) {
  const e = entries.get(tabId);
  if (!e || !e.owned || (e.state !== 'ready' && !e.pending) || otherPip(e) || !autoOn(P)) return;
  enqueue(e, async () => { if (e.state !== 'pip' && !otherPip(e) && !shown(e)) await enter(e, 'auto', null, blocked); }).catch(() => {});
}
/** tabs onActive: the tab (and its split partner) is shown again; ends an automatic PiP it started. A manual one stays. */
function arrive(_P, tabId) {
  const s = mgrOf(tabId)?.splitOf?.(tabId);
  for (const id of s ? [s.left, s.right] : [tabId]) {
    const e = entries.get(id);
    if (e && (e.auto || e.pending)) enqueue(e, async () => { if (e.state === 'pip' && e.auto && shown(e)) await exit(e); }).catch(() => {});
  }
}
/** The bar's #pip, /pip and the context menu. @returns {Promise<{ok:true, pip:boolean}|{ok:false, error:string, message?:string}>} */
async function toggle(P, tabId) {
  const m = mgr(P, tabId), wc = m && m.wcOf(tabId);
  if (!wc) return NO_TAB;
  if (!webPage(wc)) return NOT_FOUND;
  const e = entryFor(P, tabId, wc);
  e.owned = true; // the owner asked for this tab's video
  return (await enqueue(e, async () => {
    const r = await probeAll(e);
    settle(e, r);
    if (r.pip) { await exit(e); return { ok: true, pip: false }; }
    const done = await enter(e, 'enter');
    return done === true ? { ok: true, pip: true } : done === 'frame' ? IN_FRAME : NOT_FOUND;
  })) || NO_TAB;
}
/** pass FS: tabId's page went full screen; a video of it in picture in picture comes back when it is the one in full screen. */
function fullscreen(_P, tabId) {
  const e = entries.get(tabId);
  if (!e || (e.state !== 'pip' && !e.pending)) return;
  enqueue(e, async () => {
    if (e.state !== 'pip' || !webPage(e.wc)) return;
    await Promise.all(runners(e.wc).map(r => call(r, snippet('fs'))));
    settle(e, await probeAll(e));
  }).catch(() => {});
}
/** The context menu's click: the video under the click (a cross-origin frame: its largest video). */
async function fromMenu(P, tabId, p) {
  const m = mgr(P, tabId), wc = m && m.wcOf(tabId);
  if (!wc || !webPage(wc)) return;
  const e = entryFor(P, tabId, wc);
  await enqueue(e, async () => {
    const r = await probeAll(e);
    settle(e, r);
    if (r.pip) return exit(e);
    const zf = wc.getZoomFactor() || 1; // the menu's point is in view pixels; the page measures CSS pixels
    let at = { runner: topRunner(wc), op: 'at', x: Math.round(p.x / zf), y: Math.round(p.y / zf) };
    let f = p.frame;
    try {
      while (f && f.parent && f.parent.origin === f.origin) f = f.parent; // the top of its same-origin chain
      if (f && f.parent) at = { runner: frameRunner(f), op: 'enter', x: 0, y: 0 }; // a cross-origin frame: the point is not its own
    } catch {}
    return enter(e, 'enter', at);
  });
}
/** nav-extras: 'Picture in picture' for a video under the click. @returns {object[]} Electron menu item templates */
function menuItems(tabId, params, P) {
  const f = params && params.mediaFlags;
  if (!params || params.mediaType !== 'video' || !f || f.canShowPictureInPicture !== true) return [];
  return [{ label: 'Picture in picture', type: 'checkbox', checked: f.isShowingPictureInPicture === true,
    click: () => { fromMenu(P, tabId, params).catch(() => {}); } }];
}
function _setFake(on) { fake = on === true; }

/** IPC (shell): pip:toggle on the sender's window's active (focused) tab. */
function register(ctx) {
  if (ctx.isTest) fake = true;
  ctx.handle('pip:toggle', (_p, { profile, W }) => toggle(profile, (W && W.tabs ? W.tabs : dep.tabs().of(profile))?.activeId()));
}

module.exports = { WORLD, watch, leave, arrive, toggle, fullscreen, menuItems, register, _setFake, _fake: () => fake };

// node pip.js : the state machine against fake WebContents, the video choice rules on a fake DOM, constant snippets.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const vm = require('node:vm');
  const { EventEmitter } = require('node:events');
  (async () => {
    const h = {};
    register({ isTest: true, handle: (ch, fn) => { h[ch] = fn; } });
    assert.ok(typeof h['pip:toggle'] === 'function' && module.exports._fake(), 'tests never open a real PiP window');

    // --- constant snippets: a fixed op, the fake flag and checked integers only
    assert.equal(snippet('at', 12, 34), `(${SRC})("at", true, 12, 34)`);
    assert.equal(snippet('at', '1);alert(1', 2.5), `(${SRC})("at", true, 0, 0)`);
    assert.equal(snippet('probe', 1e9, -7), `(${SRC})("probe", true, 0, -7)`);
    assert.throws(() => snippet('steal'), /unknown pip op/);
    assert.ok(!/\$\{/.test(SRC), 'the in-page source is not a template');

    // --- a fake DOM: videos with rects; elementsFromPoint by rect; same-origin frames and open shadow roots
    const rectOf = ([l, t, w, h]) => ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h });
    function vid(o = {}) {
      const a = {};
      const v = { tagName: 'VIDEO', readyState: 4, videoWidth: 640, disablePictureInPicture: false, mediaKeys: null, paused: false, ended: false, muted: false, volume: 1, rect: [0, 0, 640, 360], ...o,
        getBoundingClientRect() { return rectOf(v.rect); }, getAttribute: k => (k in a ? a[k] : null), setAttribute: (k, x) => { a[k] = String(x); },
        removeAttribute: k => { delete a[k]; }, getRootNode: () => v.root, requestPictureInPicture: async () => { v.root.pictureInPictureElement = v; } };
      return v;
    }
    function doc(els, w = 1280, h = 800) {
      const d = { defaultView: { innerWidth: w, innerHeight: h }, pictureInPictureElement: null,
        querySelectorAll: sel => (sel === 'video' ? els.filter(e => e.tagName === 'VIDEO') : sel === '*' ? els : []),
        elementsFromPoint: (x, y) => els.filter(e => { const r = rectOf(e.rect); return x >= r.left && x < r.right && y >= r.top && y < r.bottom; }).reverse(),
        exitPictureInPicture: async () => { d.pictureInPictureElement = null; } };
      for (const e of els) { e.ownerDocument = d; e.root = d; }
      return d;
    }
    const run = (d, op, x, y) => vm.runInNewContext(snippet(op, x, y), { document: d });
    const marked = vs => vs.map(v => v.getAttribute('data-epoch-pip') === '1');
    {
      const small = vid({ rect: [0, 0, 320, 180] }), big = vid({ rect: [0, 200, 960, 540] }), off = vid({ rect: [0, 5000, 1920, 1080] });
      const d = doc([small, big, off]);
      let r = await run(d, 'probe');
      assert.deepEqual([r.video, r.playing, r.pip], [true, true, false]);
      await run(d, 'enter'); assert.deepEqual(marked([small, big, off]), [false, true, false], 'the largest visible video, not a bigger one scrolled away');
      r = await run(d, 'probe'); assert.ok(r.pip);
      await run(d, 'at', 10, 10); assert.deepEqual(marked([small, big, off]), [true, false, false], 'the menu: the video under the click');
      await run(d, 'exit'); assert.deepEqual(marked([small, big, off]), [false, false, false]);
      // pass FS: full screen brings back only the video in it (or inside the element in full screen)
      await run(d, 'enter'); await run(d, 'fs'); assert.ok(marked([big])[0], 'nothing in full screen: it stays out');
      d.fullscreenElement = small; await run(d, 'fs'); assert.ok(marked([big])[0], 'another video in full screen: it stays out');
      d.fullscreenElement = { contains: n => n === big }; r = await run(d, 'fs'); assert.ok(!marked([big])[0] && !r.pip, 'its player in full screen: it comes back');
      d.fullscreenElement = null;
    }
    {
      const drm = vid({ rect: [0, 0, 1280, 720], mediaKeys: {} }), off = vid({ rect: [0, 0, 1000, 600], disablePictureInPicture: true }),
        early = vid({ rect: [0, 0, 900, 500], readyState: 1 }), audio = vid({ videoWidth: 0 }), ok = vid({ rect: [0, 0, 100, 60] });
      const d = doc([drm, off, early, audio, ok]);
      await run(d, 'enter'); assert.deepEqual(marked([drm, off, early, audio, ok]), [false, false, false, false, true], 'DRM, disabled, not ready and audio-only refused');
      await run(d, 'at', 50, 30); assert.deepEqual(marked([drm, ok]), [false, true], 'a click on a DRM video falls back to a capable one');
      const none = doc([vid({ mediaKeys: {} })]);
      const r = await run(none, 'enter'); assert.deepEqual([r.video, r.pip], [false, false]);
    }
    {
      const paused = vid({ rect: [0, 0, 1200, 700], paused: true }), plays = vid({ rect: [0, 0, 400, 300] });
      const d = doc([paused, plays]);
      await run(d, 'auto'); assert.deepEqual(marked([paused, plays]), [false, true], 'auto: the playing video, even when a paused one is bigger');
      const still = doc([vid({ paused: true })]);
      const r = await run(still, 'auto'); assert.deepEqual([r.video, r.playing, r.pip], [true, false, false], 'auto never pops out a paused video');
      const hero = vid({ rect: [0, 0, 1280, 800], muted: true }), quiet = vid({ rect: [0, 0, 1280, 800], volume: 0 }), clip = vid({ rect: [0, 0, 160, 90] });
      const d2 = doc([hero, quiet, clip]);
      let q = await run(d2, 'probe'); assert.deepEqual([q.playing, q.playScore], [true, 0], 'a muted big video shows the button but never pops out by itself');
      await run(d2, 'auto'); assert.deepEqual(marked([hero, quiet, clip]), [false, false, false], 'auto: never a muted, silent or small video');
      q = await run(doc([vid({ rect: [0, 0, 160, 90] })]), 'probe'); assert.deepEqual([q.video, q.playing], [true, false], 'a 160x90 clip shows no button');
      q = await run(doc([vid({ rect: [0, 0, 160, 90] })]), 'enter'); assert.ok(q.pip, '/pip and the menu still take a small video');
    }
    {
      const inner = vid({ rect: [0, 0, 600, 300] }), id = doc([inner]);
      const box = o => ({ ...o, getBoundingClientRect: () => rectOf(o.rect) });
      const frame = box({ tagName: 'IFRAME', rect: [100, 100, 700, 400], clientLeft: 0, clientTop: 0, contentDocument: id });
      const host = box({ tagName: 'DIV', rect: [0, 0, 0, 0] }), shadowed = vid({ rect: [0, 0, 50, 50] }), sr = doc([shadowed]);
      host.shadowRoot = sr; sr.pictureInPictureElement = null;
      const d = doc([frame, host]);
      await run(d, 'at', 150, 150); assert.ok(marked([inner])[0], 'a same-origin frame is reached and the point is mapped into it');
      await run(d, 'exit'); await run(d, 'enter'); assert.deepEqual(marked([inner, shadowed]), [true, false]);
      frame.contentDocument = null; await run(d, 'exit'); await run(d, 'enter'); assert.deepEqual(marked([shadowed]), [true], 'an open shadow root is reached');
    }
    { // real mode: the PiP API and pictureInPictureElement (a shadow root's own)
      fake = false;
      const v = vid(), d = doc([v]);
      let r = await run(d, 'enter'); assert.ok(r.pip && d.pictureInPictureElement === v);
      r = await run(d, 'exit'); assert.ok(!r.pip && d.pictureInPictureElement === null);
      fake = true;
    }

    // --- the state machine against fake WebContents in a fake window
    const meta = new Map(), metaOf = id => meta.get(id) || {};
    let active = null; const tabWc = new Map(); let split = null;
    const M = { has: id => tabWc.has(id), wcOf: id => tabWc.get(id) || null, activeId: () => active, splitOf: id => (split && (split.left === id || split.right === id) ? split : null),
      setMeta: (id, p) => { meta.set(id, { ...metaOf(id), ...p }); return true; } };
    const S = { auto: true };
    dep.tabs = () => ({ of: P => (P && P.id === 'p1' ? M : null), managerOf: id => (tabWc.has(id) ? M : null) });
    dep.settings = () => ({ of: () => ({ get: k => (k === 'pip' ? { auto: S.auto } : null) }) });
    const P = { id: 'p1' }, settle0 = () => new Promise(r => setTimeout(r, 5));
    const flush = async () => { for (let i = 0; i < 6; i++) { await settle0(); await Promise.all([...entries.values()].map(e => e.q)); } };
    const calls = [];
    // the user activation a gesture gives (transient) and keeps (sticky, `used`), as Chromium tracks it per frame
    const nav = (o, g) => { if (g) o.used = true; return { userActivation: { isActive: !!g || !!o.clicked, hasBeenActive: !!o.used } }; };
    function fakeWc(d, url = 'https://video.example/watch', frames = []) {
      const wc = new EventEmitter(); let gone = false;
      const main = { origin: new URL(url).origin, parent: null, url, frameTreeNodeId: 1 };
      Object.assign(wc, { isDestroyed: () => gone, getURL: () => url, getZoomFactor: () => 1, mainFrame: main, kill() { gone = true; wc.emit('destroyed'); },
        nav(u) { url = u; wc.emit('did-navigate', {}, u); },
        executeJavaScriptInIsolatedWorld: async (world, [{ code }], g) => { calls.push(['top', world, g, code.endsWith(')') && code.startsWith('(async function inPage')]); return vm.runInNewContext(code, { document: d, navigator: nav(d, g) }); } });
      main.framesInSubtree = [main, ...frames.map((f, i) => Object.assign(f, { parent: main, frameTreeNodeId: 10 + i,
        executeJavaScript: async (code, g) => { calls.push(['frame', f.origin, g]); return vm.runInNewContext(code, { document: f.doc, navigator: nav(f, g) }); } }))];
      return wc;
    }
    const tab = (id, d, url, frames) => { const wc = fakeWc(d, url, frames); tabWc.set(id, wc); watch(P, id, wc); return wc; };
    const vA = vid(), vB = vid(), dA = doc([vA]), dB = doc([vB]);
    const A = tab(1, dA), B = tab(2, dB); active = 1;
    A.emit('media-started-playing'); B.emit('media-started-playing'); await flush();
    assert.deepEqual([metaOf(1), metaOf(2)], [{ video: true, pip: false }, { video: true, pip: false }], 'a playing video shows #pip');
    assert.equal(entries.get(1).state, 'ready');

    // manual: toggle on, toggle off
    assert.deepEqual(await toggle(P, 1), { ok: true, pip: true });
    assert.deepEqual([marked([vA])[0], metaOf(1).pip], [true, true]);
    assert.ok(calls.filter(c => c[0] === 'top').every(c => c[1] === WORLD && c[3]), 'every call is the constant snippet in world 1007');
    assert.deepEqual(calls.filter(c => c[2] === true).length, 1, 'only the enter call carries a user gesture');
    assert.deepEqual(await toggle(P, 1), { ok: true, pip: false });
    assert.deepEqual([marked([vA])[0], metaOf(1)], [false, { video: true, pip: false }]);

    // auto: only once the owner has used the page (here: the toggles above); switching away pops out, coming back ends it
    active = 1; leave(P, 2); await flush();
    assert.deepEqual([entries.get(2).state, marked([vB])[0], !!dB.used], ['ready', false, false], 'a page the owner never used gets no gesture and no PiP');
    dB.used = true; active = 1; leave(P, 2); await flush(); // an agent's scripted gesture: sticky activation, but no input event
    assert.deepEqual([entries.get(2).state, marked([vB])[0]], ['ready', false], 'a page only the agent used keeps its video');
    B.emit('input-event', {}, { type: 'mouseMove' }); leave(P, 2); await flush();
    assert.equal(entries.get(2).state, 'ready', 'a mouse move is not the owner using the page');
    B.emit('input-event', {}, { type: 'mouseDown' }); assert.equal(entries.get(2).owned, true, 'the owner\'s click is');
    active = 2; leave(P, 1); await flush();
    assert.deepEqual([entries.get(1).state, entries.get(1).auto, metaOf(1).pip], ['pip', true, true], 'switching away pops the playing video out');
    active = 1; arrive(P, 1); await flush();
    assert.deepEqual([entries.get(1).state, metaOf(1).pip, marked([vA])[0]], ['ready', false, false], 'coming back ends an automatic PiP');

    // a manual PiP stays when you come back
    await toggle(P, 1); active = 2; leave(P, 1); arrive(P, 2); await flush(); active = 1; arrive(P, 1); await flush();
    assert.deepEqual([entries.get(1).state, entries.get(1).auto], ['pip', false], 'a manual PiP stays');

    // auto never over another tab's PiP; one PiP at a time
    dB.used = true; active = 1; leave(P, 2); await flush();
    assert.deepEqual([entries.get(2).state, marked([vB])[0]], ['ready', false], 'no automatic PiP over another tab\'s');
    assert.deepEqual(await toggle(P, 2), { ok: true, pip: true }); await flush();
    assert.deepEqual([entries.get(1).state, metaOf(1).pip, marked([vA])[0], entries.get(2).state], ['ready', false, false, 'pip'], 'one PiP in the app');

    // the owner closes the floating window: the poll notices
    assert.ok(poll, 'polls while a tab is in PiP');
    vB.removeAttribute('data-epoch-pip'); tick(); await flush();
    assert.deepEqual([entries.get(2).state, metaOf(2).pip, poll], ['ready', false, null], 'closing the floating window shows; the poll stops');

    // navigation ends it; the paused video hides #pip
    await toggle(P, 2); B.nav('https://video.example/other'); await flush();
    assert.deepEqual([entries.get(2).state, metaOf(2)], ['idle', { video: false, pip: false }], 'a navigation ends PiP');
    vA.paused = true; A.emit('media-paused'); await flush();
    assert.deepEqual([entries.get(1).state, metaOf(1).video], ['idle', false]);

    // pip.auto off: no automatic PiP
    vA.paused = false; A.emit('media-started-playing'); await flush(); S.auto = false; active = 2; leave(P, 1); await flush();
    assert.equal(entries.get(1).state, 'ready', 'pip.auto off: nothing pops out'); S.auto = true;

    // a split side that stays visible never pops out (tabs fires no onDeactivate); a split partner's auto PiP ends with the pair
    split = { left: 1, right: 3 }; tabWc.set(3, fakeWc(doc([]))); active = 2; leave(P, 1); await flush(); assert.equal(entries.get(1).state, 'pip');
    active = 3; arrive(P, 3); await flush(); assert.equal(entries.get(1).state, 'ready', 'showing the pair again ends its auto PiP'); split = null;

    // a cross-origin embed: never handed a gesture by the button or auto PiP (it could move the whole tab); only the
    // video the owner right-clicked in it, from the context menu
    calls.length = 0;
    const vE = vid({ rect: [0, 0, 800, 450] }), embed = { origin: 'https://embed.example', url: 'https://embed.example/v/1', doc: doc([vE]) };
    const dT = doc([vid({ rect: [0, 0, 80, 45] })]);
    tab(4, dT, 'https://blog.example/post', [embed]); await flush();
    assert.deepEqual(await toggle(P, 4), IN_FRAME, 'the button asks for a right-click on another site\'s video');
    assert.deepEqual([marked([vE])[0], calls.filter(c => c[2]).length, !!embed.used], [false, 0, false], 'no gesture reached the frame');
    embed.clicked = true; assert.deepEqual(await toggle(P, 4), { ok: true, pip: true }, 'right after a click in the frame (its own activation) the button works'); embed.clicked = false;
    assert.equal(calls.filter(c => c[2]).length, 0); await toggle(P, 4);
    // the context menu: the click's cross-origin frame is asked directly, with the gesture of that right-click
    const items = menuItems(4, { mediaType: 'video', mediaFlags: { canShowPictureInPicture: true, isShowingPictureInPicture: false }, x: 5, y: 5, frame: embed }, P);
    assert.deepEqual(items.map(i => [i.label, i.type, i.checked]), [['Picture in picture', 'checkbox', false]]);
    items[0].click(); await flush(); assert.ok(marked([vE])[0], 'the menu pops out the frame\'s video'); await toggle(P, 4);
    calls.length = 0; dT.used = true; active = 2; leave(P, 4); await flush();
    assert.deepEqual([entries.get(4).state, marked([vE])[0], calls.filter(c => c[0] === 'frame').length], ['ready', false, 0], 'auto PiP never asks another site\'s frame');
    active = 4; arrive(P, 4); await flush();

    // refusals: no capable video, unknown tab, a non-web page
    tab(5, doc([vid({ mediaKeys: {} })])); await flush();
    assert.deepEqual(await toggle(P, 5), NOT_FOUND);
    assert.deepEqual([await toggle(P, 99), await toggle(null, 1), await toggle(P, undefined)], [NO_TAB, NO_TAB, NO_TAB]);
    tab(6, doc([vid()]), 'file:///Users/x/start.html'); assert.deepEqual(await toggle(P, 6), NOT_FOUND);
    active = 1; vA.paused = false;
    assert.deepEqual(await h['pip:toggle']({}, { profile: P }), { ok: true, pip: true }, 'the IPC handler toggles the active tab');
    active = 3; assert.deepEqual(await h['pip:toggle']({}, { profile: P }), NOT_FOUND);
    // multi-window profile: toggle and pip:toggle IPC reach a second window of P, never another profile
    const tabWc2 = new Map(), vW2 = vid(), dW2 = doc([vW2]), wcW2 = fakeWc(dW2);
    tabWc2.set(7, wcW2);
    const M2 = { profile: P, has: id => tabWc2.has(id), wcOf: id => tabWc2.get(id) || null, activeId: () => 7, setMeta: () => true };
    dep.tabs = () => ({ of: p => (p && p.id === 'p1' ? M : null), managerOf: id => (tabWc.has(id) ? M : tabWc2.has(id) ? M2 : null) });
    watch(P, 7, wcW2); wcW2.emit('media-started-playing'); await flush();
    assert.deepEqual(await toggle({ id: 'other' }, 7), NO_TAB, 'another profile cannot toggle P second window');
    assert.deepEqual(await toggle(P, 7), { ok: true, pip: true }, 'toggle reaches a tab in a second window of the same profile');
    assert.deepEqual(await h['pip:toggle']({}, { profile: P, W: { tabs: M2 } }), { ok: true, pip: false }, 'pip:toggle IPC acts on the sending window active tab');
    wcW2.kill(); await flush();
    A.kill(); await flush(); assert.ok(!entries.has(1), 'a closed tab is forgotten');
  })().then(() => console.log('pip self-check ok'), e => { console.error(e); process.exit(1); });
}
