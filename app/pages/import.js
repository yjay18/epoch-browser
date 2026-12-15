// Import controls mounted in the trusted shell. Source strings use textContent; secrets never reach this view.
'use strict';
window.EpochImportMount = function(root, api, on, closeImport) {
const entered=new WeakSet();
const enterRows=box=>{if(window.EpochPageMotion)return window.EpochPageMotion.rows(box);if(!box.children.length||entered.has(box))return;entered.add(box);[...box.children].slice(0,8).forEach((row,i)=>{row.style.animation='page-row var(--t-base) var(--ease-out) backwards';row.style.animationDelay='calc(18ms * '+i+' * var(--motion-k,1))';});};
const sentence=window.EpochCopy?.sentence||(text=>text);

const $ = id => root.querySelector("#" + id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const CATS = ['logins', 'cookies', 'bookmarks', 'history', 'addresses', 'cards', 'searchEngines', 'extensions'];
const NOUN = { logins: ['password', 'passwords'], bookmarks: ['bookmark', 'bookmarks'], history: ['history entry', 'history entries'], cookies: ['cookie', 'cookies'], addresses: ['address', 'addresses'], cards: ['payment card', 'payment cards'], searchEngines: ['search engine', 'search engines'], extensions: ['extension', 'extensions'], totp: ['one-time code', 'one-time codes'] };
const count = (n, cat) => `${n.toLocaleString('en')} ${NOUN[cat][n === 1 ? 0 : 1]}`;
const status = (id, text, bad) => { const s = $(id); s.textContent = sentence(text || ''); s.classList.toggle('bad', !!bad); };
const fail = r => (r && r.message) || (r?.error === 'incognito' ? 'Import is unavailable in private windows' : r?.error === 'busy' ? 'An import is already running' : 'That did not work');

// A stray drop anywhere must never navigate the page.
for (const ev of ['dragover', 'drop']) root.addEventListener(ev, e => e.preventDefault());

function sample(cat, s, source) {
  const row = window.EpochImportSamples.describe(cat, s), text = el('span', 'sample-text');
  text.append(el('span', 'sample-title', row.title), el('span', 'sample-detail', cat === 'extensions' && source ? source : row.detail));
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
    if (p.limited?.[cat]) wrap.append(el('p', 'sub bad', 'More in the source · limit of ' + count(p.limited[cat], cat)));
    const rows = (p.samples && p.samples[cat]) || [], list = cat === 'history' ? window.EpochImportSamples.distinct(rows) : rows, extensionBoxes = [];
    if (cat === 'extensions') cb.addEventListener('change', () => { for (const pick of extensionBoxes) pick.checked = cb.checked; });
    if (list.length) {
      const ul = el('ul', 'samples');
      for (const s of list) {
        const li = el('li');
        if (cat === 'extensions') { const label = el('label'), pick = el('input'); pick.type = 'checkbox'; pick.dataset.extension = s.id; extensionBoxes.push(pick); pick.addEventListener('change', () => { cb.checked = extensionBoxes.some(n => n.checked); onChange?.(); }); label.append(pick, sample(cat, s, p.source?.name)); li.append(label); }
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
function clearSummary() {
  report = null;
  $('s-summary').hidden = true; $('trashCsv').hidden = true;
  $('backupPath').textContent = ''; $('reportRows').replaceChildren(); status('reportStatus', '');
}
function summary(r, want, fileName) {
  clearSummary();
  report = r; $('s-summary').hidden = false;
  $('backupPath').textContent = 'Local backup: ' + r.backup;
  const table = el('table', 'report-table'), head = el('tr');
  for (const title of ['Category', 'Imported', 'Updated', 'Skipped', 'Failed']) head.append(el('th', '', title));
  table.append(head);
  const failed = [], limited = [], keys = ['imported', 'updated', 'skipped', 'failed'];
  for (const cat of [...CATS, 'totp']) {
    if (!want[cat] && !r.errors?.[cat] && !keys.some(key => r[key]?.[cat])) continue;
    const label = NOUN[cat][1][0].toUpperCase() + NOUN[cat][1].slice(1);
    const row = el('tr'), title = el('th', '', label); title.scope = 'row'; row.append(title);
    if (r.failed?.[cat] || r.errors?.[cat]) failed.push(r.failed?.[cat] ? count(r.failed[cat], cat) : NOUN[cat][1]);
    if (r.limited?.[cat]) limited.push(count(r.limited[cat], cat));
    for (const key of keys) row.append(el('td', key === 'failed' && r.failed?.[cat] ? 'bad' : '', (r[key]?.[cat] || 0).toLocaleString('en')));
    table.append(row);
    if (r.errors?.[cat]) { const e = el('tr'), cell = el('td', 'sub', r.errors[cat]); cell.colSpan = 5; e.append(cell); table.append(e); }
  }
  $('reportRows').replaceChildren(table); $('trashCsv').hidden = !r.trashFileId;
  const messages = [];
  if (limited.length) messages.push('Partial import · limit of ' + limited.join(', '));
  if (failed.length) messages.push(failed.join(', ') + ' failed');
  const message = messages.join(' · ') || 'Import complete';
  $('importResult').textContent = fileName ? fileName + ' · ' + message : sentence(message);
  $('importResult').classList.toggle('bad', messages.length > 0);
  $('s-summary').scrollIntoView({ block: 'start' });
  $('importResult').focus({ preventScroll: true });
}
$('importDone').onclick = closeImport;
$('copyReport').onclick = async () => {
  const saved = report; if (!saved) return;
  const r = await api.copyReport(saved);
  if (saved === report) status('reportStatus', r.ok ? 'Report copied' : fail(r), !r.ok);
};
$('trashCsv').onclick = async () => {
  const saved = report; if (!saved?.trashFileId || $('trashCsv').disabled) return;
  $('trashCsv').disabled = true;
  const r = await api.trashCsv(saved.trashFileId);
  $('trashCsv').disabled = false;
  if (saved !== report) return;
  const bin = $('trashCsv').textContent.includes('Recycle Bin') ? 'Recycle Bin' : 'Trash';
  status('reportStatus', r.ok ? 'CSV moved to ' + bin : fail(r), !r.ok);
  if (r.ok) $('trashCsv').hidden = true;
};
$('safariAccess').onclick = () => api.safariAccess();

// ---- 01 import into: an Epoch profile (default this window's); main asks Touch ID first for a locked one ----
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
  $('intoNote').textContent = t?.locked ? 'Touch ID required' : '';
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
  clearSummary(); current = null; $('preview').hidden = true;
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
  return submit({ browserId: current.browserId, sourceProfile: current.profile, want,
    extensionIds: [...root.querySelectorAll('[data-extension]:checked')].map(n => n.dataset.extension), ...into() });
});

let applying = null;
function setApplying(job) {
  applying = job;
  for (const id of ['intoProfile','browsers','preview','drop','files']) $(id).inert = !!job;
  $('pGo').disabled = !!job;
}
async function submit(data, name) {
  if (applying) return;
  const job = { status: data.fileId ? 'stFiles' : 'stBrowser' };
  clearSummary();
  setApplying(job);
  status(job.status, !data.fileId && data.want.logins ? 'Importing… macOS may ask about the passwords' : 'Importing…');
  let result;
  try { result = await api.apply(data); } catch { result = null; }
  // An old tab's completion must not present a report or disposal action in a new tab.
  if (applying !== job) return;
  setApplying(null);
  if (!result?.ok) return status(job.status, fail(result), true);
  if (!data.fileId) { $('preview').hidden = true; current = null; }
  status(job.status, '');
  summary(result, data.want, name);
  if (data.fileId) await refreshFiles();
}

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
      return submit({ fileId: f.id, want: want(), ...into() }, f.name);
    });
    card.append(head, cats);
    box.append(card);
  }
}

async function refreshFiles() {
  const r = await api.detect();
  if (r && r.ok) renderFiles(r.files);
}

const drop = $('drop'), importFiles = $('importFiles');
let fileRequest = 0;
const fileIssues = { 'too-large': 'File exceeds 20 MB', read: 'Couldn’t read this file', format: 'Choose a password CSV or a bookmarks HTML file' };
async function previewFiles(list) {
  if (applying || !list.length || !api || typeof api.files !== 'function') return;
  clearSummary();
  const request = ++fileRequest;
  $('fileIssues').textContent = '';
  status('stFiles', 'Reading files…');
  const r = await api.files(list);
  if (request !== fileRequest) return;
  if (!r?.ok) return status('stFiles', fail(r), true);
  const issues = (r.issues || []).map(x => x.name + ' · ' + (fileIssues[x.reason] || fileIssues.read));
  if (r.overLimit) issues.push('Choose up to 20 files at once');
  if (!issues.length && !r.files.length) issues.push(fileIssues.format);
  status('stFiles', '');
  $('fileIssues').textContent = issues.join('\n');
  await refreshFiles();
}
$('chooseImport').onclick = () => importFiles.click();
importFiles.addEventListener('change', () => {
  const list = [...importFiles.files];
  importFiles.value = '';
  return previewFiles(list);
});
drop.addEventListener('dragenter', () => drop.classList.add('over'));
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => {
  e.preventDefault(); e.stopPropagation();
  drop.classList.remove('over');
  return previewFiles([...(e.dataTransfer?.files || [])]);
});

// ---- start ----
if (!api) { $('absent').hidden = false; return; }
on('import:update', d => renderFiles(d?.files));
on('profiles:update', setProfiles);
on('import:progress', d => applying && status(applying.status, d.backup ? 'Local backup: ' + d.backup : 'Importing ' + (NOUN[d.category]?.[1] || d.category) + (d.total ? ` · ${d.done.toLocaleString()} / ${d.total.toLocaleString()}` : '…')));
let refreshRequest = 0;
async function refresh() {
  const request = ++refreshRequest;
  const r = await api.detect();
  if (request !== refreshRequest) return;
  if (!r?.ok) return status('stBrowser', fail(r), true);
  setProfiles(r); renderBrowsers(r.browsers || []); renderFiles(r.files);
}
function reset() {
  ++previewRequest; ++fileRequest; ++refreshRequest;
  current = null; wantOf = null; target = null;
  setApplying(null); clearSummary();
  $('preview').hidden = true; $('pCats').replaceChildren(); $('safariAccess').hidden = true;
  $('fileIssues').textContent = ''; $('safariExport').open = false;
  status('stBrowser', ''); status('stFiles', '');
}
return { refresh, reset };
};
