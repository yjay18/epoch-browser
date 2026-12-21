// The existing settings writer validates the complete keyword/shortcut table before persisting it.
'use strict';
(() => {
  const api = window.epochInternal, byId = id => document.getElementById(id), keys = window.EpochShortcuts;
  let keywords = [], saved = {}, editing = null, recording = null, loaded = false, voiceRealtime = false;
  const node = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (text, click) => { const b = node('button', 'btn quiet', text); b.type = 'button'; b.onclick = click; return b; };
  function renderKeywords() {
    byId('siteKeywords').replaceChildren(...keywords.map(row => {
      const n = node('div', 'keyword-row');
      n.append(node('kbd', '', row.keyword), node('span', 'mono keyword-url', row.template), btn('Edit', () => {
        editing = row.keyword; byId('keywordKey').value = row.keyword; byId('keywordTemplate').value = row.template; byId('keywordCancel').hidden = false; byId('keywordKey').focus();
      }), btn('Remove', async () => {
        const r = await api.settings.set('siteKeywords', keywords.filter(k => k.keyword !== row.keyword));
        byId('keywordStatus').textContent = r.ok ? '' : r.message || 'Could not remove keyword';
        if (r.ok) { keywords = r.value; renderKeywords(); }
      })); return n;
    }));
  }
  function cancelKeyword() { editing = null; byId('keywordForm').reset(); byId('keywordCancel').hidden = true; }
  byId('keywordCancel').onclick = cancelKeyword;
  byId('keywordForm').onsubmit = async e => {
    e.preventDefault(); if (!loaded) return;
    const row = { keyword: byId('keywordKey').value.trim().toLowerCase(), template: byId('keywordTemplate').value.trim() };
    const next = keywords.filter(k => k.keyword !== editing).concat(row);
    const r = await api.settings.set('siteKeywords', next);
    byId('keywordStatus').textContent = r.ok ? '' : r.message || 'Could not save keyword';
    if (r.ok) { keywords = r.value; cancelKeyword(); renderKeywords(); }
  };
  async function stopRecording() {
    const prior = recording; recording = null;
    if (prior) { prior.button.textContent = keys.label(prior.id, saved, api.platform); prior.button.removeAttribute('aria-pressed'); await api.settings.recordShortcut(false); }
  }
  function renderShortcuts() {
    byId('shortcutRows').replaceChildren(...keys.rows.filter(row => row.id !== '/handsfree' || voiceRealtime).map(row => {
      const n = node('div', 'shortcut-row'), key = btn(keys.label(row.id, saved, api.platform), async () => {
        await stopRecording();
        const r = await api.settings.recordShortcut(true); if (!r.ok) return;
        recording = { id: row.id, button: key }; key.textContent = 'Press keys…'; key.setAttribute('aria-pressed', 'true'); key.focus(); note(null, '');
      });
      key.classList.add('shortcut-key'); key.dataset.command = row.id; key.setAttribute('aria-label', 'Shortcut for ' + row.title);
      n.append(node('span', '', row.title), key, btn('Reset', async () => {
        await stopRecording(); const next = { ...saved }; delete next[row.id]; await persist(next);
      })); return n;
    }));
  }
  // the message also sits on the row being edited, which may be far below the section's status line
  function note(id, message) {
    byId('shortcutStatus').textContent = message;
    for (const old of byId('shortcutRows').querySelectorAll('.shortcut-note')) old.remove();
    const key = id && [...byId('shortcutRows').querySelectorAll('.shortcut-key')].find(b => b.dataset.command === id);
    if (message && key) key.before(node('span', 'shortcut-note', message));
  }
  async function persist(next, id) {
    try { keys.validate(next, api.platform); } catch (e) { note(id, e.message); return; }
    const r = await api.settings.set('shortcuts', next);
    note(id, r.ok ? '' : r.message || 'Could not save shortcut');
    if (r.ok) { saved = r.value; renderShortcuts(); }
  }
  addEventListener('keydown', async e => {
    if (!recording) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'Escape') { await stopRecording(); return; }
    if (['Meta', 'Control', 'Shift', 'Alt', 'Dead'].includes(e.key) || e.isComposing || e.repeat) return;
    const id = recording.id;
    let value; try { value = keys.fromEvent(e, api.platform); } catch (err) { note(id, err.message); return; }
    await stopRecording(); await persist({ ...saved, [id]: value }, id);
  }, true);
  addEventListener('focusout', e => { if (recording && e.target === recording.button) stopRecording(); });
  addEventListener('blur', stopRecording); addEventListener('pagehide', stopRecording);
  byId('shortcutResetAll').onclick = async () => { await stopRecording(); await persist({}); };
  api.on('settings:changed', ({ key, value }) => {
    if (key === 'siteKeywords') { keywords = value; renderKeywords(); }
    if (key === 'shortcuts') { saved = value; if (!recording) renderShortcuts(); }
    if (key === 'aiFeatures' && loaded) window.epochMedia?.capabilities?.().then(c => { voiceRealtime = !!c?.realtime; if (!recording) renderShortcuts(); }).catch(() => {});
  });
  Promise.all([api.settings.get(), window.epochMedia?.capabilities?.().catch(() => null)]).then(([r, c]) => {
    if (!r.ok) return;
    keywords = r.settings.siteKeywords; saved = r.settings.shortcuts; voiceRealtime = !!c?.realtime; loaded = true;
    renderKeywords(); renderShortcuts();
  });
})();
