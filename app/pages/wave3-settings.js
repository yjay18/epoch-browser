// 70: Settings › Recall through the existing validated settings writer; Clear all asks twice.
'use strict';
(() => {
  const api = window.epochInternal, $ = id => document.getElementById(id);
  let prefs = null;
  const say = text => { $('recallStatus').textContent = text || ''; };
  const size = n => n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB';
  async function status() { const r = await api.recall.status(); $('recallSize').textContent = r.ok ? (r.count ? r.count + ' pages · ' + size(r.bytes) : 'Nothing saved') : ''; }
  function render() {
    if (!prefs) return;
    $('recallEnabled').checked = prefs.enabled; $('recallPause').checked = prefs.paused; $('recallPause').disabled = !prefs.enabled;
    if (document.activeElement !== $('recallDays')) $('recallDays').value = String(prefs.days);
    $('recallExcluded').replaceChildren(...prefs.excluded.map(site => {
      const li = document.createElement('li'), name = document.createElement('span'), b = document.createElement('button');
      name.className = 'site mono'; name.textContent = site; b.className = 'btn quiet'; b.type = 'button'; b.textContent = 'Remove';
      b.onclick = () => save({ excluded: prefs.excluded.filter(s => s !== site) }, 'Removed');
      li.append(name, b); return li;
    }));
  }
  async function save(patch, done) {
    const r = await api.settings.set('recall', { ...prefs, ...patch });
    if (r.ok) { prefs = r.value; render(); status(); }
    say(r.ok ? done : r.message || 'Could not save'); return r;
  }
  $('recallEnabled').onchange = () => save({ enabled: $('recallEnabled').checked, offered: true }, $('recallEnabled').checked ? 'Recall is on' : 'Recall is off');
  $('recallPause').onchange = () => save({ paused: $('recallPause').checked }, $('recallPause').checked ? 'Saving paused' : 'Saving resumed');
  $('recallDays').onchange = () => save({ days: Number($('recallDays').value) }, 'Updated');
  $('recallExclude').onsubmit = async e => {
    e.preventDefault();
    let site = $('recallSite').value.trim().toLowerCase();
    try { if (site.includes('/')) site = new URL(/^[a-z]+:\/\//.test(site) ? site : 'https://' + site).hostname; } catch {}
    site = site.replace(/^www\./, '');
    if (!site) return;
    if ((await save({ excluded: [...prefs.excluded, site] }, 'Excluded')).ok) $('recallSite').value = '';
  };
  $('recallClear').onclick = async () => {
    const b = $('recallClear');
    if (b.dataset.confirm !== 'yes') { b.dataset.confirm = 'yes'; b.textContent = 'Clear everything'; return; }
    b.dataset.confirm = ''; b.textContent = 'Clear all';
    const r = await api.recall.clear(); say(r.ok ? 'Cleared' : r.message || 'Could not clear'); status();
  };
  api.on('settings:changed', ({ key, value } = {}) => { if (key === 'recall' && value) { prefs = value; render(); } });
  api.settings.get().then(r => { if (r.ok) { prefs = r.settings.recall; render(); status(); } });
  window.loadRecallSettings = () => api.settings.get().then(r => { if (r.ok) { prefs = r.settings.recall; render(); return status(); } });
})();
