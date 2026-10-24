// dot://import: Chromium profiles + dropped CSV/HTML files -> logins (vault), bookmarks, history. Only ticked categories
// are imported. textContent only: every name, title and URL here came from another browser's files. No password ever
// reaches this page. OWNER: PAGES builder (pass 4.5). Bridge: dotInternal.import and .profiles (preload-internal.js).
// Contract: ARCHITECTURE.md 16.5 and 17.9-17.10: everything is written into the Dot profile picked under "import into".
'use strict';

const api = window.dotInternal && window.dotInternal.import;
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const CATS = ['logins', 'bookmarks', 'history'];
const NOUN = { logins: ['password', 'passwords'], bookmarks: ['bookmark', 'bookmarks'], history: ['history entry', 'history entries'] };
const count = (n, cat) => `${n.toLocaleString('en')} ${NOUN[cat][n === 1 ? 0 : 1]}`;
const status = (id, text, bad) => { const s = $(id); s.textContent = text || ''; s.classList.toggle('bad', !!bad); };
const fail = r => (r && r.message) || (r && r.error === 'busy' ? 'an import is already running' : 'that did not work');

// A stray drop anywhere must never navigate the page.
for (const ev of ['dragover', 'drop']) document.addEventListener(ev, e => e.preventDefault());

const sample = (cat, s) => (cat === 'logins' ? `${s.username || '(no username)'} · ${s.origin}`
  : `${s.title || s.url}${s.folder ? ' · ' + s.folder : ''} · ${s.url}`);

/** One tickable line per category (count + a few samples). Returns () => want. */
function renderCats(box, p, cats, onChange) {
  box.replaceChildren();
  const boxes = {};
  for (const cat of cats) {
    const n = (p.counts && p.counts[cat]) || 0;
    const wrap = el('div', 'cat'), label = el('label'), cb = el('input');
    cb.type = 'checkbox'; cb.checked = n > 0; cb.disabled = n === 0;
    if (onChange) cb.addEventListener('change', onChange);
    label.append(cb, el('span', 'count', count(n, cat)));
    wrap.append(label);
    const list = (p.samples && p.samples[cat]) || [];
    if (list.length) {
      const ul = el('ul', 'samples');
      for (const s of list) ul.append(el('li', null, sample(cat, s)));
      if (n > list.length) ul.append(el('li', null, `… and ${(n - list.length).toLocaleString('en')} more`));
      wrap.append(ul);
    }
    box.append(wrap);
    boxes[cat] = cb;
  }
  return () => Object.fromEntries(cats.map(c => [c, boxes[c].checked]));
}

function summary(r) {
  const parts = CATS.filter(c => r.imported && r.imported[c]).map(c => count(r.imported[c], c));
  let s = parts.length ? 'imported ' + parts.join(', ') : 'nothing new to import';
  const skipped = CATS.reduce((a, c) => a + ((r.skipped && r.skipped[c]) || 0), 0);
  if (skipped) s += ` · ${skipped.toLocaleString('en')} already here or unusable`;
  if (r.failed && r.failed.logins) s += ` · ${count(r.failed.logins, 'logins')} could not be decrypted`;
  if (r.errors && r.errors.logins) s += ` · passwords: ${r.errors.logins}`;
  if (typeof r.space === 'string' && (r.imported.bookmarks || r.imported.history)) s += ` · bookmarks and history went into the “${r.space}” space`;
  if (intoOther()) s += ` · in the ${targetOf().name} profile`;
  return s;
}

// ---- 01 import into: a Dot profile (default this window's); main asks Touch ID first for a locked one ----
let profiles = [], target = null;
const targetOf = () => profiles.find(p => p.id === target) || null;
const intoOther = () => { const t = targetOf(); return !!t && !t.current; };
/** import:detect's {profiles, current} and the profiles:update event: ProfileView[] with current: true for this window's */
function setProfiles(d) {
  if (!d || !Array.isArray(d.profiles)) return;
  profiles = d.profiles.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string');
  const me = profiles.find(p => p.current) || profiles.find(p => p.id === d.current);
  if (!profiles.some(p => p.id === target)) target = me ? me.id : profiles.length ? profiles[0].id : null;
  const sel = $('intoProfile');
  sel.replaceChildren(...profiles.map(p => {
    const o = el('option', null, p.name + (p.current ? ' · this window' : '') + (p.locked ? ' · locked' : ''));
    o.value = p.id;
    return o;
  }));
  sel.value = target || '';
  $('s-into').hidden = !profiles.length;
  intoNote();
}
function intoNote() {
  const t = targetOf();
  $('intoNote').textContent = !t ? '' : t.locked ? `${t.name} is locked · Touch ID asks before anything goes in`
    : t.current ? 'this window\'s profile' : `into ${t.name}, not this window's profile`;
  if ($('preview').hidden === false && current) $('pProfile').textContent = current.label + spaceLine(current.space);
}
$('intoProfile').addEventListener('change', () => { target = $('intoProfile').value || null; intoNote(); });
// the space the preview names is this window's; another profile puts them in its own space
const spaceLine = space => (intoOther() ? ` · into ${targetOf().name}` : typeof space === 'string' ? ` · bookmarks and history go into the “${space}” space` : '');
const into = () => (target ? { target } : {});

// ---- 02 from a browser ----
let current = null, wantOf = null;

function renderBrowsers(list) {
  const box = $('browsers');
  box.replaceChildren();
  $('noBrowsers').hidden = list.length > 0;
  for (const b of list) {
    const row = el('div', 'row');
    row.append(el('span', 'name', b.name));
    let sel = null;
    if (b.profiles.length > 1) {
      sel = el('select', 'field');
      sel.setAttribute('aria-label', `${b.name} profile`);
      for (const p of b.profiles) { const o = el('option', null, p); o.value = p; sel.append(o); }
      row.append(sel);
    } else row.append(el('span', 'kind', b.profiles[0]));
    const go = el('button', 'btn small', 'preview');
    go.type = 'button';
    go.addEventListener('click', () => preview(b, sel ? sel.value : b.profiles[0]));
    row.append(go);
    box.append(row);
  }
}

async function preview(b, profile) {
  status('stBrowser', 'reading a copy…');
  const r = await api.preview({ browserId: b.id, profile });
  if (!r || !r.ok) { $('preview').hidden = true; return status('stBrowser', fail(r), true); }
  status('stBrowser', '');
  current = { browserId: b.id, profile, label: r.source.profile || '', space: r.space };
  $('pName').textContent = r.source.name;
  $('pProfile').textContent = current.label + spaceLine(r.space);
  const hint = () => { $('pKeychain').hidden = !(wantOf && wantOf().logins); };
  wantOf = renderCats($('pCats'), r, CATS, hint);
  hint();
  $('preview').hidden = false;
  $('pGo').focus();
}

$('pCancel').addEventListener('click', () => { $('preview').hidden = true; current = null; status('stBrowser', ''); });
$('pGo').addEventListener('click', async () => {
  if (!current || !wantOf) return;
  const want = wantOf();
  if (!CATS.some(c => want[c])) return status('stBrowser', 'tick something to import', true);
  const btn = $('pGo');
  btn.disabled = true;
  status('stBrowser', want.logins ? 'importing… macOS may ask about the passwords' : 'importing…');
  const r = await api.apply({ browserId: current.browserId, profile: current.profile, want, ...into() }); // profile: the other browser's
  btn.disabled = false;
  if (!r || !r.ok) return status('stBrowser', fail(r), true);
  $('preview').hidden = true; current = null;
  status('stBrowser', summary(r), !!(r.errors && r.errors.logins));
});

// ---- 03 from a file ----
function renderFiles(list) {
  const box = $('files');
  box.replaceChildren();
  for (const f of list || []) {
    const cat = f.type === 'passwords' ? 'logins' : 'bookmarks';
    const card = el('div', 'file'), head = el('div', 'head'), cats = el('div', 'cats');
    const go = el('button', 'btn small', 'import');
    go.type = 'button';
    head.append(el('span', 'name mono', f.name), el('span', 'kind', f.type === 'passwords' ? 'passwords csv' : 'bookmarks html'), go);
    const want = renderCats(cats, f, [cat]);
    go.disabled = !f.counts || !f.counts[cat];
    go.addEventListener('click', async () => {
      if (!want()[cat]) return status('stFiles', 'tick something to import', true);
      go.disabled = true;
      status('stFiles', 'importing…');
      const r = await api.apply({ fileId: f.id, want: want(), ...into() });
      if (!r || !r.ok) { go.disabled = false; return status('stFiles', fail(r), true); }
      status('stFiles', `${f.name}: ${summary(r)}`);
      refreshFiles();
    });
    card.append(head, cats);
    box.append(card);
  }
}

async function refreshFiles() {
  const r = await api.detect();
  if (r && r.ok) renderFiles(r.files);
}

const drop = $('drop');
drop.addEventListener('dragenter', () => drop.classList.add('over'));
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', async e => {
  drop.classList.remove('over');
  const list = [...((e.dataTransfer && e.dataTransfer.files) || [])];
  if (!list.length || !api || typeof api.files !== 'function') return;
  const r = await api.files(list); // the preload turns File objects into paths; this page never names a path
  if (!r || !r.ok) return status('stFiles', fail(r), true);
  status('stFiles', r.files.length ? '' : 'only a passwords .csv or a bookmarks .html export can be imported', !r.files.length);
  refreshFiles();
});

// ---- start ----
(async () => {
  if (!api) { $('absent').hidden = false; return; }
  try { window.dotInternal.on('import:update', d => renderFiles(d && d.files)); } catch {} // a drop on the bar while open
  try { window.dotInternal.on('profiles:update', setProfiles); } catch {}
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshFiles(); });
  const r = await api.detect();
  if (!r || !r.ok) return status('stBrowser', fail(r), true);
  if (Array.isArray(r.profiles)) setProfiles(r);
  else if (window.dotInternal.profiles) window.dotInternal.profiles.list().then(p => { if (p && p.ok) setProfiles(p); }, () => {});
  renderBrowsers(r.browsers || []);
  renderFiles(r.files);
})();
