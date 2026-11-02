// A space is a set of tabs. Give its pages a minute to settle before asking tabs.discard to put them to sleep.
'use strict';
const DELAY_MS = 60000, managers = new WeakMap(), downloading = new WeakMap();
let testDelay = null, testing = false;
function eligible(t, controlled, downloads = downloading) {
  return !!t && !t.visible && !t.pinned && !t.split && !t.audible && !t.mediaPlaying && !t.video && !t.pip
    && !t.ownerTyping && !t.gated && !t.lazy && !t.sleeping && !t.isHome && !t.internal && !t.loading
    && !controlled.has(t.id) && !downloads.get(t.wc)?.size && !t.wc.isDestroyed() && !t.wc.isDevToolsOpened?.();
}
// Only a boolean leaves the page. Values, including passwords, never enter the main process.
function formDirty() {
  const controls = document.querySelectorAll('input, textarea, select, [contenteditable]');
  if (controls.length > 5000) return true;
  for (const e of controls) {
    if (e.isContentEditable && e.textContent.trim()) return true;
    if (e.tagName === 'SELECT') {
      const options = [...e.options];
      if (e.multiple) { if (options.some(o => o.selected !== o.defaultSelected)) return true; }
      else {
        const marked = options.findLastIndex(o => o.defaultSelected);
        const initial = marked < 0 ? options.findIndex(o => !o.disabled && !(o.parentElement?.tagName === 'OPTGROUP' && o.parentElement.disabled)) : marked;
        if (options.some((o, i) => o.selected !== (i === initial))) return true;
      }
    }
    else if (e.type === 'checkbox' || e.type === 'radio') { if (e.checked !== e.defaultChecked) return true; }
    else if (e.type === 'file') { if (e.files.length) return true; }
    else if (!['hidden', 'submit', 'reset', 'button', 'image'].includes(e.type) && typeof e.value === 'string' && e.value !== e.defaultValue) return true;
  }
  return false;
}
async function unsaved(wc) {
  let timer;
  try {
    const frames = wc.mainFrame?.framesInSubtree || [wc.mainFrame];
    if (frames.length > 32) return true;
    const code = `(${formDirty})()`;
    const checks = [wc.executeJavaScriptInIsolatedWorld(1040, [{ code }]),
      ...frames.filter(f => f && f !== wc.mainFrame).map(f => f.executeJavaScript(code))];
    return await Promise.race([Promise.all(checks).then(values => values.some(v => v !== false)),
      new Promise(resolve => { timer = setTimeout(() => resolve(true), 1000); })]);
  } catch { return true; } finally { clearTimeout(timer); }
}
function create(m, { delay = () => testDelay ?? DELAY_MS, later = setTimeout, cancel = clearTimeout,
  controlled = () => new Set(require('./takeover').list(m.profile).flatMap(t => t.tabs || [])), downloads = downloading, dirty = unsaved } = {}) {
  const pending = new Map(); let current = m.currentSpace(), disposed = false;
  function changed() {
    const next = m.currentSpace();
    if (next === current || disposed) return;
    const previous = current; current = next;
    if (pending.has(next)) { cancel(pending.get(next)); pending.delete(next); }
    if (pending.has(previous)) cancel(pending.get(previous));
    const timer = later(async () => {
      if (disposed || pending.get(previous) !== timer) return;
      const safe = id => !disposed && pending.get(previous) === timer && m.currentSpace() !== previous && eligible(m.resourceTabs().find(t => t.id === id && t.space === previous), controlled(), downloads);
      for (const t of m.resourceTabs()) if (t.space === previous && safe(t.id)) {
        try { if (!await dirty(t.wc) && !disposed && safe(t.id)) await m.discard(t.id, () => !disposed && safe(t.id)); } catch {} // a closed window or unload veto keeps the page
      }
      if (pending.get(previous) === timer) pending.delete(previous);
    }, delay());
    timer.unref?.(); pending.set(previous, timer);
  }
  return { changed, dispose() { disposed = true; for (const timer of pending.values()) cancel(timer); pending.clear(); } };
}
function attach(m) { const s = create(m); managers.set(m, s); return s; }
function changed(m) { managers.get(m)?.changed(); }
function dispose(m) { managers.get(m)?.dispose(); managers.delete(m); }
function register(ctx) {
  testing = ctx.isTest === true;
  require('./spaces').onSession(ses => ses.on('will-download', (_e, item, wc) => {
    if (!wc) return;
    let items = downloading.get(wc);
    if (!items) downloading.set(wc, items = new Set());
    items.add(item); item.once('done', () => items.delete(item));
  }));
  // This knob is main-process only; renderers and extensions cannot shorten the owner's grace period.
  if (ctx.isTest) ctx.app.once('before-quit', () => { testDelay = null; });
}
module.exports = { DELAY_MS, create, eligible, formDirty, unsaved, attach, changed, dispose, register,
  _setDelay(ms) { if (!testing) throw new Error('test only'); if (ms !== null && (!Number.isInteger(ms) || ms < 0 || ms > DELAY_MS)) throw new Error('bad delay'); testDelay = ms; } };
