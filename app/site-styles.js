// Owner chat drafts only. Saved bases stay on disk until the owner clicks Keep in trusted chrome.
'use strict';
const path = require('node:path');
const { readJson, writePrivate } = require('./store');
const F = require('./site-style-format');
const policy = require('./page-context');
const compare = require('./site-style-compare');
const review = require('./site-style-review');
const { AUTH_SITES, AUTH_HOSTS } = require('./blocker');
const sites = [...AUTH_SITES, ...AUTH_HOSTS, ...policy.BANK_SITES];
const watchers = new Set();
const REFRESH_MS = 5000;
const bad = message => { throw Object.assign(new Error(message), { code: 'refused' }); };
// An isolated-world observer reports only a safety boolean, never field values or page content.
function safetyWatch(expected, sites, refuse, guarded, payment) {
  globalThis.__epochRestyleWatch?.();
  return new Promise(resolve => {
    const observer = new MutationObserver(() => check());
    const finish = unsafe => { observer.disconnect(); removeEventListener('pagehide', cancel); delete globalThis.__epochRestyleWatch; resolve(unsafe); };
    const cancel = () => finish(false);
    const check = () => { try { if (!guarded(expected, sites, refuse, false, () => true, payment).ok) finish(true); } catch { finish(true); } };
    globalThis.__epochRestyleWatch = cancel;
    observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['type', 'autocomplete', 'name', 'id', 'placeholder', 'aria-label', 'style', 'class'] });
    addEventListener('pagehide', cancel, { once: true }); check();
  });
}
function create({ profile: P, userData }) {
  const file = path.join(userData, 'site-styles.json'), saved = new Map(), drafts = new Map(), revisions = new Map();
  const rows = !P.incognito && readJson(file, 16 * 1024 * 1024);
  if (Array.isArray(rows)) for (const row of rows.slice(0, 100)) {
    try { if (F.host('https://' + row.host) === row.host && typeof row.enabled === 'boolean') saved.set(row.host, { host: row.host, css: F.css(row.css), enabled: row.enabled }); } catch {}
  }
  const persist = () => { if (!P.incognito) writePrivate(file, JSON.stringify([...saved.values()])); };
  // Only that host's tabs, each waited on for at most REFRESH_MS: a tab whose renderer never answers (a busy script, a dialog,
  // an endless load) must not hold up Keep or the chat turn that applied the draft; its refresh still lands when it answers.
  const changed = (host, removeFirst = false) => Promise.all([...watchers].filter(s => s.P === P && F.host(s.wc.getURL()) === host)
    .map(s => new Promise(resolve => { const t = setTimeout(resolve, REFRESH_MS); refresh(s, removeFirst).finally(() => { clearTimeout(t); resolve(); }); })));
  const touch = host => revisions.set(host, (revisions.get(host) || 0) + 1);
  const previews = new Set(), originals = new WeakMap();
  const get = host => previews.has(host) ? originals.get(drafts.get(host)) : drafts.get(host) || saved.get(host);
  return {
    privateConfirmed: false,
    get,
    draftRow: host => drafts.get(host),
    revision: host => revisions.get(host) || 0,
    beginReview(host) { return { original: get(host) }; },
    async restore(host, row) { previews.delete(host); if (row) drafts.set(host, row); else drafts.delete(host); touch(host); await changed(host); },
    async preview(host, before) { if (before) previews.add(host); else previews.delete(host); touch(host); await changed(host, before); },
    list: () => [...saved.values()].map(({ host, enabled }) => ({ host, enabled })),
    state: host => ({ saved: saved.has(host), enabled: get(host)?.enabled === true, draft: drafts.has(host), draftId: drafts.get(host)?.draftId }),
    async draft(host, css, review) {
      if (F.host('https://' + host) !== host) bad('Choose an exact web host');
      if (!saved.has(host) && !drafts.has(host) && saved.size + drafts.size >= 100) bad('Remove a saved site style first');
      F.userCSS(css);
      previews.delete(host);
      const row = { host, css: F.css(css), enabled: true, draftId: require('node:crypto').randomUUID() };
      if (review) originals.set(row, review.original);
      drafts.set(host, row); touch(host); await changed(host);
      return { ok: true, host, draft: true };
    },
    async resolve(host, op, draftId) {
      if (!['keep', 'undo', 'remove', 'on', 'off'].includes(op)) bad('Choose Keep or Undo');
      if (draftId !== undefined && drafts.get(host)?.draftId !== draftId) bad('The draft changed. Review it again');
      if (op === 'keep') { if (!drafts.has(host)) bad('No restyle draft'); const { draftId: _id, ...row } = drafts.get(host); saved.set(host, row); drafts.delete(host); persist(); }
      if (op === 'undo') drafts.delete(host);
      if (op === 'remove') { saved.delete(host); drafts.delete(host); persist(); }
      if (op === 'on' || op === 'off') { if (drafts.has(host)) bad('Keep or Undo the draft first'); const row = saved.get(host); if (!row) bad('No saved site style'); saved.set(host, { ...row, enabled: op === 'on' }); persist(); }
      previews.delete(host);
      touch(host); await changed(host, ['undo', 'off', 'remove'].includes(op)); return { ok: true };
    },
    dispose() { drafts.clear(); saved.clear(); previews.clear(); revisions.clear(); for (const s of [...watchers]) if (s.P === P) s.dispose(); }
  };
}
const of = require('./profiles').scoped(create);
// Isolated world, only for a granted site-styles context read. A selector must identify
// exactly this element and survive the CSS grammar (no escapes, > or pseudo-elements).
function runningAnimations() {
  const rows = [], targets = new Map(), simple = /^-?[a-z_][\w-]{0,62}$/i;
  if (!document.getAnimations || typeof CSSAnimation === 'undefined') return rows;
  let queries = 120;
  const selectorFor = el => {
    const unique = selector => {
      if (--queries < 0) return false;
      const matches = document.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === el;
    };
    if (simple.test(el.id) && unique('#' + el.id)) return '#' + el.id;
    for (let i = 0; i < Math.min(4, el.classList.length); i++) {
      const c = el.classList[i];
      if (simple.test(c) && unique('.' + c)) return '.' + c;
    }
    let path = '', remaining = 256;
    for (let node = el, depth = 0; node && depth < 6; node = node.parentElement, depth++) {
      if (!simple.test(node.localName)) break;
      let n = 1;
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
        if (!remaining--) return '';
        n++;
      }
      path = node.localName + ':nth-child(' + n + ')' + (path ? ' ' + path : '');
      if (path.length > 160) break;
      if (unique(path)) return path;
    }
    return '';
  };
  for (const animation of document.getAnimations().slice(0, 120)) {
    if (rows.length >= 20 || queries <= 0) break;
    if (!(animation instanceof CSSAnimation) || animation.effect?.pseudoElement) continue;
    const el = animation.effect?.target;
    if (!el?.isConnected || el.getRootNode() !== document || el.closest('input,textarea,select,[contenteditable]')) continue;
    if (!targets.has(el)) {
      const s = getComputedStyle(el);
      // CSS easing belongs to the individual keyframe intervals. effect.getTiming()
      // can report linear even when the element's timing function is ease-in-out.
      if (s.animationName.length > 2048 || s.animationDuration.length > 2048 ||
          s.animationTimingFunction.length > 4096 || !/^[\w, -]+$/.test(s.animationName)) continue;
      targets.set(el, { names: s.animationName.split(/,\s*/), durations: s.animationDuration.split(/,\s*/),
        easings: s.animationTimingFunction.match(/[\w-]+(?:\([^()]*\))?/g) || [], next: 0 });
    }
    const target = targets.get(el), name = animation.animationName;
    const i = target.names.indexOf(name, target.next);
    if (i < 0) continue;
    target.next = i + 1; // Paused entries still occupy a slot in the CSS lists.
    if (animation.playState !== 'running' || name.length > 80) continue;
    const duration = target.durations[i % target.durations.length], easing = target.easings[i % target.easings.length];
    if (!duration || duration.length > 32 || !easing || easing.length > 160) continue;
    target.selector ??= selectorFor(el);
    if (target.selector) rows.push({ selector: target.selector, name, duration, easing });
  }
  return rows;
}
const guard = (_P, m, t, signal, frontOnly = false) => guardedPage(m, t, signal, frontOnly);
async function guardedPage(m, t, signal, frontOnly, { animations = false } = {}) {
  if (signal?.aborted) bad('Stopped');
  if (!t || t.internal || t.isHome || t.error || !F.host(t.url)) bad('Open a web page to restyle');
  const wc = m.wcOf(t.id), pg = m.pageFor(t.id), url = t.url;
  if (!wc || wc.isDestroyed() || wc.getURL() !== url) bad('The page changed');
  const reason = policy.refusal({ ...t, incognito: false }, sites);
  if (reason) bad('Site styles unavailable on sign-in, bank or payment pages');
  const check = () => {
    if (signal?.aborted || wc.isDestroyed() || wc.getURL() !== url) bad('The page changed');
    if (frontOnly && require('./agent').frontId(m) !== t.id) bad('The page changed'); // the front page, also beside a focused chat in a split (25.5)
    pg.safety?.();
    if ((pg.frameUrls?.() || []).some(url => /^https?:/.test(url) && policy.refusal({ url }, sites))) bad('An embedded sign-in or payment page prevents site styles');
  };
  check();
  const read = animations ? `(${runningAnimations})` : '()=>true';
  const result = await pg.exec(`(${policy.guardedRead})(${JSON.stringify(url)},${JSON.stringify(sites)},(${policy.refusal}),false,${read},${JSON.stringify(require('./autofill').PAYMENT.source)})`);
  check();
  if (!result?.ok) bad('Site styles unavailable on sign-in, bank or payment pages');
  if (!animations) return wc;
  const rows = Array.isArray(result.page) ? result.page : [];
  return require('./tab-read-redaction').redactPage(rows).filter((row, i) => {
    if (row.selector !== rows[i].selector || row.name !== rows[i].name) return false;
    // Even a simple identifier can contain a forbidden stylesheet marker.
    try { F.css(row.selector + '{animation-duration:1s}'); return true; } catch { return false; }
  });
}
function view(s) {
  const host = F.host(s.wc.getURL()), state = of(s.P).state(host);
  return { tabId: s.id, url: s.wc.getURL(), host, ...state, comparing: compare.active(s.m, s.id), ...(compare.bypassed(s.m, s.id, host) ? { draft: false, saved: false } : {}), applied: !!s.key };
}
async function refresh(s, removeFirst = false) {
  const seq = ++s.seq;
  const remove = async () => { const key = s.key; s.key = null; s.css = null; if (key && !s.wc.isDestroyed()) await s.wc.removeInsertedCSS(key).catch(() => {}); };
  const wanted = () => { const host = F.host(s.wc.getURL()), row = of(s.P).get(host); return !compare.bypassed(s.m, s.id, host) && row?.enabled && (!s.P.incognito || of(s.P).privateConfirmed) ? row : null; };
  // Undo, Off and Before queue the removal ahead of any other renderer call; only a replacement keeps the old sheet until the new one is in.
  if (!s.wc.isDestroyed() && (removeFirst || !wanted())) await remove();
  if (s.wc.isDestroyed() || s.disposed || seq !== s.seq) return;
  await s.wc.executeJavaScriptInIsolatedWorld?.(1001, [{ code: 'globalThis.__epochRestyleWatch?.(); true' }]).catch(() => {});
  try {
    const row = wanted();
    if (row) {
      const t = { id: s.id, url: s.wc.getURL(), title: s.wc.getTitle() };
      await guard(s.P, s.m, t);
      if (seq !== s.seq || s.disposed || s.wc.getURL() !== t.url) return;
      await require('./reading').restyled(s.wc, true);
      if (seq !== s.seq || s.disposed || s.wc.isDestroyed() || s.wc.getURL() !== t.url) return;
      let key;
      try { key = await s.wc.insertCSS(F.userCSS(row.css), { cssOrigin: 'author' }); } catch { return; } // Keep the last complete sheet if insertion fails.
      if (seq !== s.seq || s.disposed || s.wc.isDestroyed() || s.wc.getURL() !== t.url) { if (!s.wc.isDestroyed()) await s.wc.removeInsertedCSS(key).catch(() => {}); return; }
      const previous = s.key; s.key = key; s.css = row.css;
      if (previous) await s.wc.removeInsertedCSS(previous).catch(() => {});
      if (seq !== s.seq || s.disposed || s.wc.isDestroyed()) return;
      const code = `(${safetyWatch})(${JSON.stringify(t.url)},${JSON.stringify(sites)},(${policy.refusal}),(${policy.guardedRead}),${JSON.stringify(require('./autofill').PAYMENT.source)})`;
      s.wc.executeJavaScriptInIsolatedWorld?.(1001, [{ code }]).then(async unsafe => {
        if (!unsafe || seq !== s.seq || s.disposed) return;
        const key = s.key; s.key = null;
        if (key && !s.wc.isDestroyed()) await s.wc.removeInsertedCSS(key).catch(() => {});
        if (!s.wc.isDestroyed()) s.send('site-styles:update', view(s));
      }).catch(() => {});
    } else await remove();
  } catch { if (seq === s.seq) await remove(); } // Fail closed on navigation, unsafe pages and destroyed tabs.
  if (!s.disposed && seq === s.seq && !s.wc.isDestroyed()) {
    if (!s.key) await require('./reading').restyled(s.wc, false);
    if (seq === s.seq) s.send('site-styles:update', view(s));
  }
}
function watch(P, id, wc, send, m) {
  const s = { P, id, wc, send, m, seq: 0, key: null };
  watchers.add(s); compare.watch(m, id);
  const loaded = () => refresh(s), inPage = (_e, _url, main) => { if (main !== false) refresh(s); }, start = (_e, _url, _inPlace, main) => { if ((_e?.isMainFrame ?? main) === false || (_e?.isSameDocument ?? _inPlace)) return; s.seq++; const key = s.key; s.key = null; if (key) wc.removeInsertedCSS(key).catch(() => {}); };
  wc.on('did-start-navigation', start); wc.on('did-finish-load', loaded); wc.on('did-navigate-in-page', inPage);
  // Recheck dynamic forms without trusting visibility changed by our own CSS.
  const timer = setInterval(async () => {
    if (!s.key || s.checking || wc.isDestroyed()) return;
    s.checking = true;
    try { await guard(P, m, { id, url: wc.getURL(), title: wc.getTitle() }); }
    catch { const key = s.key; s.key = null; if (key && !wc.isDestroyed()) await wc.removeInsertedCSS(key).catch(() => {}); if (!wc.isDestroyed()) send('site-styles:update', view(s)); }
    finally { s.checking = false; }
  }, 750); timer.unref?.();
  s.dispose = () => {
    s.disposed = true; s.seq++; clearInterval(timer); watchers.delete(s);
    if (!wc.isDestroyed()) { if (s.key) wc.removeInsertedCSS(s.key).catch(() => {}); wc.executeJavaScriptInIsolatedWorld?.(1001, [{ code: 'globalThis.__epochRestyleWatch?.(); true' }]).catch(() => {}); }
    wc.removeListener('did-start-navigation', start); wc.removeListener('did-finish-load', loaded); wc.removeListener('did-navigate-in-page', inPage); wc.removeListener('destroyed', s.dispose);
  };
  wc.on('destroyed', s.dispose); return s.dispose;
}
// The callback is minted by chat-store for one Send, never by /do, MCP, a page or a plugin.
function ownerTurn(P, { m, t, text, signal, prompt, consent, read, canRead = () => true, state, readBudget, revise, progress = () => {}, completed = () => {} }) {
  let confirmed = !P.incognito || of(P).privateConfirmed;
  const frontOnly = F.restyleCommand(text);
  let readGranted = false, reviewing = false, reviewed = false, reviewTries = 0;
  return async (op, input = {}) => {
    if (!t || signal?.aborted || state.ownerMessage !== text) bad('Site styles need an owner chat turn');
    const host = F.host(t.url), store = of(P);
    if (!['reader', 'translate', 'context', 'apply'].includes(op)) bad('Unknown site style action');
    if (op === 'context' && !canRead()) bad('Page reading is off');
    // A review that finished closes the turn's restyle; one that was refused mid-way (the page moved) may be tried once more.
    if (op === 'apply' && revise && (reviewed || reviewTries >= 2)) bad('This restyle has already been reviewed');
    const clean = op === 'apply' ? F.sanitize(input.css, input.hide || []) : null;
    const originalDraft = store.draftRow(host);
    let expected = store.revision(host);
    const unchanged = () => store.revision(host) === expected;
    const currentAction = () => { if (op === 'apply' && !unchanged()) bad('The page or draft changed'); };
    const preflight = async () => { currentAction(); await guard(P, m, t, signal, frontOnly); currentAction(); };
    await preflight();
    if (op === 'reader' || op === 'translate') {
      const fast = !(state.viewTainted ?? state.tabTainted) && F.viewRequested(text, op);
      const provider = op === 'translate' && consent ? await require('./chat-store').of(P).textProvider() : null;
      if (consent) await consent.require(op === 'reader' ? 'Use reader on' : 'Translate', host, { fast, origin: host,
        question: op === 'translate' ? 'Translate ' + host + ' with ' + require('./chat-consent').quote(provider.label) + '?' : 'Use reader on ' + host + '?' });
      else if (!fast) bad('Ask for this view change in a fresh owner turn');
      await preflight();
      return require('./reading')[op](P, { tabId: t.id, url: t.url, ...input, start: true }, m, provider?.token);
    }
    if (!confirmed) {
      if (consent) {
        await consent.require('Restyle', host, { origin: host, question: 'Restyle ' + host + ' in this private session?' });
        currentAction(); confirmed = true;
      } else {
        confirmed = await prompt?.({ kind: 'action', origin: host, text: 'Restyle this site in this incognito session?', choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], safe: 'no' }, { signal }) === 'yes';
        currentAction();
        if (!confirmed) bad('Incognito restyling was not confirmed');
      }
      store.privateConfirmed = true;
    }
    await preflight();
    if (op === 'context') {
      const wc = m.wcOf(t.id), documents = require('./page-document'), token = documents.snapshot(wc);
      const current = () => {
        if (!canRead()) bad('Page reading is off');
        if (m.wcOf(t.id) !== wc || !documents.current(wc, token)) bad('The page changed');
      };
      const result = await read(); current();
      const animations = await guardedPage(m, t, signal, frontOnly, { animations: true }); current();
      readGranted = true;
      return require('./context-compact').boundPage({ ...result.page, animations, host, css: store.get(host)?.css || '' }, readBudget);
    }
    let unreviewed = false, binding;
    if (revise && !reviewing) {
      if (!canRead()) bad('Page reading is off');
      if (!readGranted) { await read(); currentAction(); readGranted = true; }
      reviewing = true; reviewTries++;
      binding = store.beginReview(host);
      const wc = m.wcOf(t.id);
      const documents = require('./page-document'), document = documents.snapshot(wc);
      const still = () => { if (!canRead()) bad('Page reading is off'); if (!unchanged() || !documents.current(wc, document)) bad('The page or draft changed'); };
      // Rechecked after the guard's renderer round trip: an owner Keep or Undo landing during it must stop the next pass.
      const check = async () => { still(); await guard(P, m, t, signal, frontOnly); still(); };
      let lastRow = null; // the last pass whose audit passed
      try {
        const baseline = await review.audit(wc, true, clean.hidden);
        const original = await review.pictures(wc, check);
        let dropped = clean.dropped, mine;
        const result = await review.run({ css: clean.css, signal, progress,
          apply: async css => {
            await check();
            const cleaned = F.sanitize(css); dropped = [...dropped, ...cleaned.dropped].slice(0, 20);
            // An unchanged pass keeps its draft id: an owner Keep of the draft on screen is not refused as stale.
            if (!mine || store.draftRow(host) !== mine || mine.css !== cleaned.css) {
              const applying = store.draft(host, cleaned.css, binding);
              mine = store.draftRow(host); expected = store.revision(host);
              await applying;
            }
            const watched = [...watchers].find(s => s.P === P && s.id === t.id && s.wc === wc);
            await check();
            if (!watched?.key || watched.css !== cleaned.css) bad('Could not apply the site style');
            return cleaned.css;
          },
          inspect: async () => {
            await check();
            const audit = review.score(await review.audit(wc, false, clean.hidden), baseline);
            if (audit.ok) lastRow = store.draftRow(host);
            return { audit, original, current: await review.pictures(wc, check) };
          },
          revise: evidence => revise({ request: text, ...evidence }),
          // No verified pass: a draft that is on the page stays for the owner's Keep or Undo (it is reversible); one that
          // never reached the page goes, so the bar is never hidden over a draft that blocks the saved style's switch.
          restore: async () => {
            if (!unchanged()) return;
            const current = store.draftRow(host), onPage = [...watchers].some(s => s.P === P && s.id === t.id && s.wc === wc && s.key);
            const keep = lastRow || (current && current !== originalDraft && onPage ? current : originalDraft);
            if (keep !== current) { await store.restore(host, keep); expected = store.revision(host); }
          }
        });
        const target = { tabId: t.id, url: t.url, draftId: store.state(host).draftId };
        reviewed = true;
        return { ok: true, host, draft: !!target.draftId, ...result, dropped };
      } catch (e) {
        // Refusals (unsafe page, the page or draft changed) and Stop end the attempt. Anything else is the review
        // machinery failing on this page (a script that will not run there): the restyle is reversible, so it is
        // applied without review below and the Keep, Undo and Compare bar decides (§162).
        // An owner Keep or Undo during the review settles the restyle: nothing later in the turn may overwrite it.
        if (e?.code === 'refused' || e?.code === 'stopped' || signal?.aborted) { if (!unchanged()) reviewed = true; throw e; }
        reviewed = true; unreviewed = true;
      } finally {
        reviewing = false; progress(null);
        const draftId = store.state(host).draftId;
        if (draftId && draftId !== originalDraft?.draftId) completed({ tabId: t.id, url: t.url, draftId });
        if (!wc.isDestroyed()) wc.executeJavaScriptInIsolatedWorld(1001, [{ code: 'delete globalThis.__epochStyleAudit; true' }]).catch(() => {});
      }
    }
    if (clean.hidden.length) { await review.audit(m.wcOf(t.id), true, clean.hidden); await preflight(); }
    const applying = store.draft(host, clean.css, unreviewed ? binding : undefined); expected = store.revision(host);
    const result = await applying;
    const watched = [...watchers].find(s => s.P === P && s.id === t.id && s.wc === m.wcOf(t.id));
    await preflight();
    if (!watched?.key) bad('Could not apply the site style');
    if (unreviewed) { completed({ tabId: t.id, url: t.url, draftId: store.state(host).draftId }); return { ...result, dropped: clean.dropped, passes: 0, verified: false, critique: 'The visual review could not run on this page; the draft is applied unreviewed.' }; }
    return { ...result, dropped: clean.dropped };
  };
}
function register(ctx) {
  ctx.handle('site-styles:state', (p, { profile: P, W }) => {
    if (!p || !Number.isInteger(p.tabId) || typeof p.url !== 'string') return { ok: false, error: 'bad-input' };
    const tab = W.tabs.list().tabs.find(t => t.id === p.tabId && t.url === p.url);
    const t = tab && W.tabs.list().tabs.find(t => t.id === compare.source(W.tabs, tab.id));
    const s = t && [...watchers].find(s => s.P === P && s.id === t.id && s.wc === W.tabs.wcOf(t.id));
    return s ? { ok: true, ...view(s), target: { tabId: t.id, url: t.url } } : { ok: false, error: 'bad-input' };
  });
  ctx.handle('site-styles:resolve', async (p, { profile: P, W }) => {
    if (!p || !Number.isInteger(p.tabId) || typeof p.url !== 'string' || !['keep', 'undo', 'remove', 'on', 'off', 'compare'].includes(p.op)) bad('Choose a site style action');
    const t = W.tabs.list().tabs.find(t => t.id === p.tabId && t.id === compare.source(W.tabs, W.tabs.activeId()) && t.url === p.url);
    if (!t || W.tabs.wcOf(t.id)?.getURL() !== t.url) bad('The page changed');
    const host = F.host(t.url), store = of(P);
    if (['keep', 'undo', 'compare'].includes(p.op) && (typeof p.draftId !== 'string' || store.state(host).draftId !== p.draftId)) bad('Review the restyle draft first');
    if (p.op === 'compare' && compare.active(W.tabs, t.id)) return compare.toggle(W.tabs, t, host);
    if (p.op === 'keep' || p.op === 'on' || p.op === 'compare') await guard(P, W.tabs, t);
    if (p.op === 'compare') return compare.toggle(W.tabs, t, host);
    if (['keep', 'undo', 'remove'].includes(p.op)) compare.close(W.tabs, t.id);
    return store.resolve(host, p.op, p.draftId);
  });
  ctx.handle('site-styles:list', (_, { profile: P }) => ({ ok: true, styles: of(P).list() }), 'settings');
  ctx.handle('site-styles:edit', (p, { profile: P }) => {
    if (!['remove', 'on', 'off'].includes(p.op) || F.host('https://' + p.host) !== p.host) bad('Choose a saved site style');
    return of(P).resolve(p.host, p.op);
  }, 'settings');
}
module.exports = { of, create, watch, guard, ownerTurn, register };
