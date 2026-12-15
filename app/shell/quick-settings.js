// Page actions and compact pickers reuse the trusted reading and sidebar handlers.
'use strict';
(() => {
  if (surface || isRail || isSplit) return;
  const css = el('link'); css.rel = 'stylesheet'; css.href = 'quick-settings.css'; document.head.append(css);
  const root = $('#quickSettings'), page = root.querySelector('fieldset'), legend = page.querySelector('legend');
  page.id = 'quickPage'; legend.id = 'quickPageLegend';
  const controls = el('div'); controls.id = 'quickPageControls';
  controls.append(...[...page.children].filter(n => n !== legend)); page.append(controls);
  const button = (id, text) => { const b = el('button', 'quick-action', text); b.id = id; b.type = 'button'; return b; };
  for (const [id, text] of [['quickTranslate', 'Translate'], ['quickBookmark', 'Bookmark']]) {
    const old = $('#' + id); old.closest('label').replaceWith(button(id, text));
  }
  const folder = el('select'); folder.id = 'bookmarkFolder'; folder.setAttribute('aria-label', 'Bookmark folder');
  $('#bookmarkFolder').closest('label').replaceWith(folder); $('#bookmarkFolders').remove();
  const language = $('#readingLanguage'); language.closest('label').replaceWith(language);
  const translateRow = el('div', 'quick-action-row'), bookmarkRow = el('div', 'quick-action-row');
  $('#quickTranslate').before(translateRow); translateRow.append($('#quickTranslate'), language);
  $('#quickBookmark').before(bookmarkRow); bookmarkRow.append($('#quickBookmark'), folder);
  $('#readerPreferences').after($('#quickReadAloud')); controls.append($('#quickReadingSave'));
  $('#quickReadAloud').onclick = () => { window.epochPhaseA.closeQuick(); epoch.readAloud.start(); };
  $('#quickReadAloud').classList.add('quick-action'); $('#quickReadingSave').classList.add('quick-action');
  const form = el('form', 'quick-new-folder'), name = el('input'), add = button('quickFolderAdd', 'Add'), cancel = button('quickFolderCancel', 'Cancel');
  form.id = 'quickNewFolder'; form.hidden = true; name.id = 'quickFolderName'; name.maxLength = 300; name.required = true; name.placeholder = 'Folder name'; name.setAttribute('aria-label', 'New bookmark folder');
  add.type = 'submit'; form.append(name, add, cancel); bookmarkRow.after(form);
  let folderTarget, folderValue = '', savedTarget = '', saved = false, request = 0;
  const target = () => { const t = active(); return t && !t.isHome && !t.internal && !t.error && /^https?:/.test(t.url) ? { tabId: t.id, url: t.url } : null; };
  const key = p => p ? p.tabId + ':' + p.url : '';
  function closeFolder(focus = false) { form.hidden = true; folderTarget = null; if (focus) folderPicker.trigger.focus(); }
  function dropdown(select) {
    const wrap = el('div', 'quick-picker'), trigger = button(select.id + 'Button', ''), list = el('div', 'quick-options');
    select.before(wrap); select.hidden = true; wrap.append(select, trigger, list); list.id = select.id + 'Options'; list.hidden = true;
    trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-controls', list.id); trigger.setAttribute('aria-label', select.getAttribute('aria-label'));
    list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', select.getAttribute('aria-label'));
    function close(focus = false) { list.hidden = true; trigger.setAttribute('aria-expanded', 'false'); if (focus) trigger.focus(); }
    function refresh() {
      trigger.textContent = select.selectedOptions[0]?.textContent || 'Folder'; trigger.disabled = select.disabled;
      trigger.setAttribute('aria-label', select.getAttribute('aria-label') + ' · ' + trigger.textContent); trigger.title = trigger.textContent;
      if (select.disabled) close();
    }
    function open() {
      if (trigger.disabled) return;
      for (const picker of [languagePicker, folderPicker]) picker?.close();
      list.replaceChildren(...[...select.options].map(option => {
        const b = button('', option.textContent); b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(option.selected)); b.tabIndex = option.selected ? 0 : -1; b.dataset.value = option.value;
        b.onclick = () => { select.value = option.value; close(true); select.dispatchEvent(new Event('change')); refresh(); }; return b;
      }));
      list.hidden = false; trigger.setAttribute('aria-expanded', 'true');
      (list.querySelector('[aria-selected=true]') || list.firstElementChild)?.focus();
    }
    trigger.onclick = () => list.hidden ? open() : close();
    trigger.onkeydown = e => { if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); open(); } };
    wrap.onkeydown = e => {
      if (list.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault(); const rows = [...list.children], i = rows.indexOf(document.activeElement);
        const next = rows[e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length];
        for (const row of rows) row.tabIndex = row === next ? 0 : -1; next?.focus();
      }
    };
    wrap.addEventListener('focusout', e => { if (!wrap.contains(e.relatedTarget)) close(); });
    document.addEventListener('pointerdown', e => { if (!wrap.contains(e.target)) close(); });
    close(); refresh(); return { trigger, wrap, refresh, close };
  }
  let languagePicker, folderPicker;
  languagePicker = dropdown(language); folderPicker = dropdown(folder);
  cancel.onclick = () => closeFolder(true);
  form.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFolder(true); } };
  form.onsubmit = async e => {
    e.preventDefault(); const value = name.value.trim();
    if (!value || value.length > 300 || key(folderTarget) !== key(target()) || incog.on) return;
    if (![...folder.options].some(o => o.value === value)) { const o = el('option', '', value); o.value = value; folder.append(o); }
    folder.value = value; closeFolder(); await folder.onchange(); folderPicker.refresh(); folderPicker.trigger.focus();
  };
  const browser = $('#quickBrowser'), tiles = el('div', 'quick-tiles'); tiles.id = 'quickTiles';
  const reading = [...browser.querySelectorAll('button')].find(b => b.textContent === 'Reading list'); reading.id = 'quickReadingList';
  const downloads = button('quickDownloads', 'Downloads'); downloads.onclick = () => { window.epochPhaseA.closeQuick(); window.epochDownloadsPanel?.show(); };
  for (const [b, glyph] of [[$('#quickPerformance'), 'quick-performance'], [$('#quickManage'), 'quick-panels'], [reading, 'quick-reading'], [downloads, 'quick-downloads']]) {
    const label = el('span', '', b.textContent), icon = el('span', 'quick-glyph'); icon.dataset.glyph = glyph; b.replaceChildren(icon, label); tiles.append(b);
  }
  browser.append(tiles);
  tiles.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const rows = [...tiles.children], i = rows.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); rows[e.key === 'Home' ? 0 : e.key === 'End' ? 3 : (i + ({ ArrowLeft: 3, ArrowRight: 1, ArrowUp: 2, ArrowDown: 2 }[e.key])) % 4].focus();
  };
  function paint() {
    const p = target(); controls.hidden = !p; page.hidden = !p; // not a website: the page section isn't shown at all
    legend.textContent = p ? 'This page · ' + new URL(p.url).hostname.replace(/^www\./, '') : 'This page';
    bookmarkRow.hidden = incog.on; $('#quickReadingSave').hidden = incog.on; $('#quickReader').closest('label').hidden = $('#quickReader').disabled; // unavailable options are hidden, not explained
    $('#quickReadAloud').disabled = !p;
    if (document.activeElement !== $('#quickVolume')) $('#quickVolume').value = String((p && active()?.volume) ?? 100); // §195
    $('#quickReadingSave').disabled = !p || incog.on;
    if (key(p) !== savedTarget) {
      savedTarget = key(p); saved = false; closeFolder(); languagePicker.close(); folderPicker.close(); folderPicker.wrap.hidden = true;
      $('#quickMessage').textContent = ''; $('#quickBookmark').textContent = 'Bookmark'; $('#quickBookmark').setAttribute('aria-pressed', 'false');
    }
    $('#quickReadingSave').textContent = saved ? 'Saved to reading list' : 'Save to reading list';
    if (!p) { languagePicker.close(); folderPicker.close(); closeFolder(); }
    languagePicker.refresh(); folderPicker.refresh();
  }
  async function refreshSaved() {
    paint(); const p = target(), ticket = ++request; if (!p || root.hidden || incog.on) return;
    const r = await call(epoch.readingList.list());
    if (ticket !== request || key(p) !== key(target()) || root.hidden) return;
    saved = r.ok && r.items.some(item => item.url === p.url); paint();
  }
  $('#quickVolume').oninput = e => { const p = target(); if (p) call(epoch.tabs.volume(p.tabId, Number(e.target.value))); }; // §195: this tab's audio and video
  $('#quickReadingSave').onclick = async () => {
    const p = target(); if (!p || incog.on) return;
    const r = await call(epoch.readingList.save(p)); if (key(p) !== key(target())) return;
    $('#quickMessage').textContent = r.ok ? '' : r.message || refusal(r); if (r.ok) { ++request; saved = true; paint(); }
  };
  window.epochQuickSettings = { paint, refreshSaved, folders(bookmark, items) {
    const value = bookmark?.folder || ''; folderValue = value;
    folder.replaceChildren(...['', ...[...new Set(items.map(b => b.folder).filter(Boolean))].sort()].map(value => { const o = el('option', '', value || 'No folder'); o.value = value; return o; }));
    const create = el('option', '', 'New folder…'); create.value = '\u0000new'; folder.append(create); folder.value = value;
    folderPicker.wrap.hidden = !bookmark; if (!bookmark) closeFolder(); folderPicker.refresh();
  }, newFolder() { folder.value = folderValue; folderPicker.refresh(); folderTarget = target(); form.hidden = false; name.value = ''; name.focus(); }, close() { languagePicker.close(); folderPicker.close(); closeFolder(); } };
  epoch.on('tabs:update', () => root.hidden ? paint() : refreshSaved()); epoch.on('tab:active', () => { paint(); if (!root.hidden) window.epochReading.refreshQuick(); refreshSaved(); });
  epoch.on('incognito:update', paint);
  call(epoch.sidebar.state()).then(r => { if (!r.ok) return; epochPanelPresets.addMasks(r.quickSymbols); for (const icon of tiles.querySelectorAll('.quick-glyph')) icon.innerHTML = epochPanelPresets.symbol(icon.dataset.glyph); window.epochReading.refreshQuick(); refreshSaved(); });
  window.epochReading.bindActions(); paint();
})();
