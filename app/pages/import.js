// Import controls mounted in the trusted shell. Source strings use textContent; secrets never reach this view.
'use strict';
window.DotImportMount = function(root, api, on, closeImport) {
const entered=new WeakSet();
const enterRows=box=>{if(window.DotPageMotion)return window.DotPageMotion.rows(box);if(!box.children.length||entered.has(box))return;entered.add(box);[...box.children].slice(0,8).forEach((row,i)=>{row.style.animation='page-row var(--t-base) var(--ease-out) backwards';row.style.animationDelay='calc(18ms * '+i+' * var(--motion-k,1))';});};
const sentence=window.DotCopy?.sentence||(text=>text);

const $ = id => root.querySelector("#" + id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const CATS = ['logins', 'cookies', 'bookmarks', 'history', 'addresses', 'cards', 'searchEngines', 'extensions'];
const NOUN = { logins: ['password', 'passwords'], bookmarks: ['bookmark', 'bookmarks'], history: ['history entry', 'history entries'], cookies: ['cookie', 'cookies'], addresses: ['address', 'addresses'], cards: ['payment card', 'payment cards'], searchEngines: ['search engine', 'search engines'], extensions: ['extension', 'extensions'] };
const count = (n, cat) => `${n.toLocaleString('en')} ${NOUN[cat][n === 1 ? 0 : 1]}`;
const status = (id, text, bad) => { const s = $(id); s.textContent = sentence(text || ''); s.classList.toggle('bad', !!bad); };
const fail = r => (r && r.message) || (r?.error === 'incognito' ? 'Import is unavailable in private windows' : r?.error === 'busy' ? 'An import is already running' : 'That did not work');

// A stray drop anywhere must never navigate the page.
for (const ev of ['dragover', 'drop']) root.addEventListener(ev, e => e.preventDefault());

function sample(cat, s) {
  const row = window.DotImportSamples.describe(cat, s), text = el('span', 'sample-text');
  text.append(el('span', 'sample-title', row.title), el('span', 'sample-detail', row.detail));
  const body = el('span', 'sample-body'); body.append(text);
  if (row.badge) { const badge = el('span', 'sample-badge', row.badge); badge.dataset.on = String(s.enabled === true); badge.setAttribute('aria-label', row.badge + ' in source browser'); body.append(badge); }
  return body;
}

/** One tickable line per category (count + a few samples). Returns () => want. */
function renderCats(box, p, cats, onChange) {
  box.replaceChildren();
  const boxes = {};
  for (const cat of cats) {
    const n = (p.counts && p.counts[cat]) || 0;
    if (!n && !p.errors?.[cat] && cats.length > 1) continue; // a browser preview lists only what it can bring
    const wrap = el('div', 'cat'), label = el('label'), cb = el('input');
    cb.type = 'checkbox'; cb.checked = n > 0 && !['cookies', 'cards', 'extensions'].includes(cat); cb.disabled = n === 0;
    if (onChange) cb.addEventListener('change', onChange);
    label.append(cb, el('span', 'count', count(n, cat)));
    wrap.dataset.category = cat;
    wrap.append(label);
    if (cat === 'cookies') {
      wrap.append(el('p', 'sub', 'Keeps you signed in. Some sites may still ask you to sign in again.'));
      const opt = el('label'), session = el('input'); session.type = 'checkbox'; boxes.sessionCookies = session;
      session.disabled = n === 0;
      opt.append(session, el('span', 'sub', 'Include session-only cookies')); wrap.append(opt);
    }
    if (p.errors?.[cat]) wrap.append(el('p', 'sub', p.errors[cat]));
    const rows = (p.samples && p.samples[cat]) || [], list = cat === 'history' ? window.DotImportSamples.distinct(rows) : rows, extensionBoxes = [];
    if (cat === 'extensions') cb.addEventListener('change', () => { for (const pick of extensionBoxes) pick.checked = cb.checked; });
    if (list.length) {
      const ul = el('ul', 'samples');
      for (const s of list) {
        const li = el('li');
        if (cat === 'extensions') { const label = el('label'), pick = el('input'); pick.type = 'checkbox'; pick.dataset.extension = s.id; extensionBoxes.push(pick); pick.addEventListener('change', () => { cb.checked = extensionBoxes.some(n => n.checked); onChange?.(); }); label.append(pick, sample(cat, s)); li.append(label); }
        else li.append(sample(cat, s));
        ul.append(li);
      }
      if (n > list.length) ul.append(el('li', null, `… and ${(n - list.length).toLocaleString('en')} more`));
      wrap.append(ul);
    }
    box.append(wrap);
    boxes[cat] = cb;
  }
  return () => ({ ...Object.fromEntries(cats.map(c => [c, boxes[c]?.checked === true])), sessionCookies: !!boxes.sessionCookies?.checked });
}

let report = null;
function summary(r) {
  report = r; $('s-summary').hidden = false;
  $('backupPath').textContent = 'Local backup: ' + r.backup;
  const table = el('table', 'report-table'), head = el('tr');
  for (const title of ['Category', 'Imported', 'Updated', 'Skipped', 'Failed']) head.append(el('th', '', title));
  table.append(head);
  const hasTotp = ['imported', 'updated', 'skipped', 'failed'].some(key => (r[key]?.totp || 0) > 0);
  for (const cat of hasTotp ? [...CATS, 'totp'] : CATS) {
    const label = cat === 'totp' ? 'One-time codes' : NOUN[cat][1][0].toUpperCase() + NOUN[cat][1].slice(1);
    const row = el('tr'); row.append(el('td', '', label));
    for (const key of ['imported', 'updated', 'skipped', 'failed']) row.append(el('td', '', String(r[key]?.[cat] || 0)));
    table.append(row);
    if (r.errors?.[cat]) { const e = el('tr'), cell = el('td', 'sub', r.errors[cat]); cell.colSpan = 5; e.append(cell); table.append(e); }
  }
  $('reportRows').replaceChildren(table); $('trashCsv').hidden = !r.trashFileId;
  $('s-summary').scrollIntoView({ block: 'start' });
  return 'Import complete';
}
$('importDone').onclick = closeImport;
$('copyReport').onclick = async () => { if (report) { const r = await api.copyReport(report); status('reportStatus', r.ok ? 'Report copied' : fail(r), !r.ok); } };
$('trashCsv').onclick = async () => { if (!report?.trashFileId) return; const r = await api.trashCsv(report.trashFileId); status('reportStatus', r.ok ? 'CSV moved to Trash' : fail(r), !r.ok); if (r.ok) $('trashCsv').hidden = true; };
$('safariAccess').onclick = () => api.safariAccess();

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
  $('intoNote').textContent = !t ? '' : t.locked ? 'Touch ID required'
    : t.current ? 'This window\'s profile' : `Into ${t.name}`;
  if ($('preview').hidden === false && current) $('pProfile').textContent = (current.label + spaceLine(current.space)).replace(/^ · /, '');
}
$('intoProfile').addEventListener('change', () => { target = $('intoProfile').value || null; intoNote(); });
// the space the preview names is this window's; another profile puts them in its own space
const spaceLine = space => (intoOther() ? ` · into ${targetOf().name}` : typeof space === 'string' ? ` · space: ${space}` : '');
const into = () => (target ? { target } : {});

// ---- 02 from a browser ----
let current = null, wantOf = null, previewRequest = 0;

function renderBrowsers(list) {
  const box = $('browsers');
  box.replaceChildren();
  $('noBrowsers').hidden = list.length > 0;
  for (const b of list) {
    const row = el('div', 'row');
    const name=el('span','name',b.name);name.title=b.name;row.append(name);
    let sel = null;
    if (b.profiles.length > 1) {
      sel = el('select', 'field');
      sel.setAttribute('aria-label', `${b.name} profile`);
      for (const p of b.profiles) { const o = el('option', null, b.profileNames?.[p] || p); o.value = p; sel.append(o); }
      row.append(sel);
    } else if ((b.profileNames?.[b.profiles[0]] || b.profiles[0]) !== b.name) row.append(el('span', 'kind', b.profileNames?.[b.profiles[0]] || b.profiles[0]));
    const go = el('button', 'btn small', 'Preview');
    go.type = 'button';
    go.addEventListener('click', () => preview(b, sel ? sel.value : b.profiles[0]));
    row.append(go);
    box.append(row);
  }
  enterRows(box);
}

async function preview(b, profile) {
  const request = ++previewRequest;
  status('stBrowser', 'Reading a copy…');
  const r = await api.preview({ browserId: b.id, sourceProfile: profile });
  if (request !== previewRequest) return;
  if (!r || !r.ok) { $('preview').hidden = true; return status('stBrowser', fail(r), true); }
  $('safariAccess').hidden = !Object.values(r.errors || {}).some(e => e.includes('Full Disk Access'));
  status('stBrowser', '');
  const label = b.profileNames?.[profile] || r.source.profile || '';
  current = { browserId: b.id, profile, label: label === r.source.name ? '' : label, space: r.space };
  $('pName').textContent = r.source.name;
  $('pProfile').textContent = (current.label + spaceLine(r.space)).replace(/^ · /, '');
  let cardPreviewRequested = false;
  const hint = async () => {
    $('pKeychain').hidden = !(wantOf && (wantOf().logins || wantOf().cookies || wantOf().cards));
    if (!wantOf?.().cards || cardPreviewRequested) return;
    cardPreviewRequested = true;
    const result = await api.preview({ browserId: b.id, sourceProfile: profile, includeCardLast4: true });
    if (current?.browserId !== b.id || current?.profile !== profile) return;
    const card = root.querySelector('[data-category="cards"]'); card?.querySelector('.samples')?.remove();
    const list = el('ul', 'samples');
    if (result?.errors?.cards) { list.append(el('li', '', result.errors.cards)); cardPreviewRequested = false; }
    else for (const row of result?.samples?.cards || []) { const li = el('li'); li.append(sample('cards', row)); list.append(li); } // the same two-line rows as every other category
    card?.append(list);
  };
  wantOf = renderCats($('pCats'), r, CATS, hint);
  hint();
  $('preview').hidden = false;
  $('pGo').focus();
}

$('pCancel').addEventListener('click', () => { ++previewRequest; $('preview').hidden = true; current = null; status('stBrowser', ''); });
$('pGo').addEventListener('click', async () => {
  if (!current || !wantOf) return;
  const want = wantOf();
  if (!CATS.some(c => want[c])) return status('stBrowser', 'Tick something to import', true);
  const btn = $('pGo');
  btn.disabled = true;
  status('stBrowser', want.logins ? 'Importing… macOS may ask about the passwords' : 'Importing…');
  const r = await api.apply({ browserId: current.browserId, sourceProfile: current.profile, want, extensionIds: [...root.querySelectorAll('[data-extension]:checked')].map(n => n.dataset.extension), ...into() }); // profile: the other browser's
  btn.disabled = false;
  if (!r || !r.ok) return status('stBrowser', fail(r), true);
  $('preview').hidden = true; current = null;
  status('stBrowser', summary(r), Object.values(r.failed || {}).some(n => n > 0));
});

// ---- 03 from a file ----
function renderFiles(list) {
  const box = $('files');
  box.replaceChildren();
  for (const f of list || []) {
    const cat = f.type === 'passwords' ? 'logins' : 'bookmarks';
    const card = el('div', 'file'), head = el('div', 'head'), cats = el('div', 'cats');
    const go = el('button', 'btn small', 'Import');
    go.type = 'button';
    head.append(el('span', 'name mono', f.name), el('span', 'kind', f.type === 'passwords' ? 'Passwords CSV' : 'Bookmarks HTML'), go);
    const want = renderCats(cats, f, [cat]);
    go.disabled = !f.counts || !f.counts[cat];
    go.addEventListener('click', async () => {
      if (!want()[cat]) return status('stFiles', 'Tick something to import', true);
      go.disabled = true;
      status('stFiles', 'Importing…');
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
  e.stopPropagation();
  drop.classList.remove('over');
  const list = [...((e.dataTransfer && e.dataTransfer.files) || [])];
  if (!list.length || !api || typeof api.files !== 'function') return;
  const r = await api.files(list); // the preload turns File objects into paths; this page never names a path
  if (!r || !r.ok) return status('stFiles', fail(r), true);
  status('stFiles', r.files.length ? '' : 'Only a passwords .csv or a bookmarks .html export can be imported', !r.files.length);
  refreshFiles();
});

// ---- start ----
if (!api) { $('absent').hidden = false; return; }
on('import:update', d => renderFiles(d?.files));
on('profiles:update', setProfiles);
on('import:progress', d => status('stBrowser', d.backup ? 'Local backup: ' + d.backup : 'Importing ' + (NOUN[d.category]?.[1] || d.category) + (d.total ? ` · ${d.done.toLocaleString()} / ${d.total.toLocaleString()}` : '…')));
async function refresh() {
  const r = await api.detect();
  if (!r?.ok) return status('stBrowser', fail(r), true);
  setProfiles(r); renderBrowsers(r.browsers || []); renderFiles(r.files);
}
return { refresh };
};
