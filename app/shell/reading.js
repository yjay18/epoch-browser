// Reading controls belong to the owner shell; page data never becomes a command.
'use strict';
(() => {
  const languages = ['en','ar','bn','cs','da','de','el','es','fa','fi','fr','ga','he','hi','hu','id','it','ja','ko','ms','nl','no','pl','pt','ro','ru','sv','ta','th','tr','uk','ur','vi','zh'];
  const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
  const languageName = code => { try { return languageNames.of(code); } catch { return code; } };
  for (const code of languages) { const option = el('option', '', languageName(code)); option.value = code; $('#readingLanguage').append(option); }
  const states = new Map();
  let request = 0, preferences, bookmark, bookmarkTarget, loading = '';
  const current = () => { const t = active(); return t && !t.isHome && !t.internal && !t.error && /^https?:/.test(t.url) ? { tabId: t.id, url: t.url } : null; };
  const same = p => p && p.tabId === activeId && p.url === active()?.url;
  const state = () => { const p = current(), s = p && states.get(p.tabId); return p && s?.url === p.url ? s : {}; }; // no web page: no state (p null made s null)
  function paint() {
    const p = current(), s = state();
    $('#readerBook').hidden = !p || (!s.readable && !s.reader);
    $('#readerBook').setAttribute('aria-pressed', String(!!s.reader));
    $('#translationOffer').hidden = !p || (!s.offer && !s.translating);
    let name = preferences?.language || '';
    try { name = new Intl.DisplayNames(['en'], { type: 'language' }).of(name); } catch {}
    $('#translationOffer').textContent = s.translating ? 'Show original' : 'Translate' + (name ? ' to ' + name : '');
    $('#quickReader').disabled = !p || (!s.readable && !s.reader); $('#quickReader').checked = !!s.reader;
    $('#quickTranslate').disabled = !p; $('#quickTranslate').textContent = s.translating ? 'Show original' : 'Translate';
    $('#readerPreferences').hidden = !s.reader;
    if (s.message) $('#quickMessage').textContent = s.message;
    window.epochQuickSettings?.paint();
  }
  async function sync(force = false) {
    paint(); const p = current(); if (!p) return;
    const key = p.tabId + p.url;
    if (!force && (states.get(p.tabId)?.url === p.url || loading === key)) return;
    loading = key;
    const r = await call(epoch.reading.state(p));
    if (loading === key) loading = '';
    if (!r.ok || !same(p)) return;
    preferences = r.preferences; states.set(p.tabId, { ...r, url: p.url }); paint();
  }
  async function action(kind, language) {
    const p = current(); if (!p) return;
    const r = await call(kind === 'reader' ? epoch.reading.reader(p) : epoch.reading.translate(language || undefined, p));
    if (!same(p)) return;
    if (!r.ok || r.message) echo(r.message || refusal(r));
    await sync(true);
  }
  async function refreshQuick() {
    const p = current(), n = ++request;
    $('#quickBookmark').disabled = !p || incog.on; $('#bookmarkFolder').disabled = !p || incog.on;
    if (!p) { bookmarkTarget = null; paint(); return; }
    await sync();
    if (n !== request || $('#quickSettings').hidden) return;
    if (preferences) {
      if (![...$('#readingLanguage').options].some(o => o.value === preferences.language)) { const option = el('option', '', languageName(preferences.language)); option.value = preferences.language; $('#readingLanguage').append(option); }
      for (const [id, key] of [['readerSize', 'size'], ['readerWidth', 'width'], ['readingLanguage', 'language']]) if (document.activeElement !== $('#' + id)) $('#' + id).value = preferences[key];
    }
    const r = await call(epoch.bookmarks.list());
    if (n !== request || !same(p) || $('#quickSettings').hidden) return;
    bookmarkTarget = p;
    const u = new URL(p.url); u.hash = '';
    bookmark = r.ok ? r.items.find(b => b.url === u.href) : null;
    $('#quickBookmark').disabled = !p || incog.on; $('#bookmarkFolder').disabled = !p || incog.on;
    $('#quickBookmark').setAttribute('aria-pressed', String(!!bookmark));
    $('#quickBookmark').textContent = bookmark ? 'Bookmarked' : 'Bookmark';
    if (bookmark) { const mark = el('span'); mark.innerHTML = epochPanelPresets.symbol('quick-check'); $('#quickBookmark').prepend(mark); }
    window.epochQuickSettings?.folders(bookmark, r.items || []);
    paint();
  }
  async function configure() {
    if (!preferences) return;
    const p = current(), was = state().reader;
    const value = { size: Number($('#readerSize').value), width: Number($('#readerWidth').value), language: $('#readingLanguage').value.trim() };
    const r = await call(epoch.reading.configure(value));
    if (!r.ok) return echo(refusal(r));
    preferences = value;
    if (was && same(p)) { await call(epoch.reading.reader(p)); if (same(p)) await call(epoch.reading.reader(p)); }
    await sync(true);
  }
  $('#readerBook').onclick = () => action('reader');
  $('#quickReader').onchange = () => action('reader');
  $('#translationOffer').onclick = () => action('translate');
  for (const id of ['readerSize', 'readerWidth', 'readingLanguage']) $('#' + id).onchange = configure;
  function bindActions() {
    $('#quickTranslate').onclick = () => action('translate');
    $('#quickBookmark').onclick = async () => {
      const chosen = current(); if (!chosen || incog.on) return;
      if (!same(bookmarkTarget)) await refreshQuick();
      if (!same(chosen)) return;
      const p = bookmarkTarget; if (!same(p) || incog.on) return;
      const r = await call(bookmark ? epoch.bookmarks.remove(bookmark.url) : epoch.bookmarks.add(p.url, active().title));
      if (same(p)) { $('#quickMessage').textContent = r.ok ? '' : refusal(r); await refreshQuick(); }
    };
    $('#bookmarkFolder').onchange = async () => {
      const p = bookmarkTarget; if (!bookmark || !same(p) || incog.on) return;
      if ($('#bookmarkFolder').value === '\u0000new') return window.epochQuickSettings.newFolder();
      const r = await call(epoch.bookmarks.add(p.url, active().title, $('#bookmarkFolder').value));
      if (same(p)) { $('#quickMessage').textContent = r.ok ? '' : refusal(r); await refreshQuick(); }
    };
  }
  bindActions();
  epoch.on('reading:update', s => { const prior = states.get(s.tabId); states.set(s.tabId, s); if (same(s)) { paint(); if (s.message && s.message !== prior?.message) echo(s.message); } });
  epoch.on('bookmarks:update', () => { if (!$('#quickSettings').hidden) refreshQuick(); });
  epoch.on('tab:active', () => sync(true));
  epoch.on('tabs:update', () => { if (!$('#quickSettings').hidden && !same(bookmarkTarget)) refreshQuick(); });
  window.epochReading = { reader: () => action('reader'), translate: language => action('translate', language), sync, refreshQuick, bindActions };
  sync(true);
})();
