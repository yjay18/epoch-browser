'use strict';
const $ = id => document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const api = window.epochResume, query = $('resumeQuery'), timeline = $('states'), picker = $('sessionPicker');
const matches = new WeakMap(), picked = new Set();
const clock = new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
const day = new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short'});
const count = n => n.toLocaleString() + (n === 1 ? ' tab' : ' tabs');
const fold = text => String(text).normalize('NFKC').toLowerCase();
const today = new Date().toDateString();
const dateLabel = row => new Date(row.at).toDateString() === today ? 'Today' : day.format(row.at);
const place = row => row.name + (row.window ? ' · Window ' + row.window : '');
const sourceName = row => row.kind === 'closed' ? 'Closed' : row.kind === 'archived' ? 'Archived' : '';
const sources = $('resumeSources');
let source = 'all', recentRequest = 0, recentDirty = false;
function filters() {
  const present = new Set(items.map(r => r.kind || 'sessions'));
  if (!present.has(source) || present.size < 2) source = 'all';
  sources.hidden = present.size < 2;
  for (const b of sources.children) {
    b.hidden = b.dataset.source !== 'all' && !present.has(b.dataset.source);
    b.setAttribute('aria-pressed',String(b.dataset.source === source));
  }
}
const canOpen = t => !t.url.startsWith('file:');
let items = [], results = [], active, review, pending = false, request = 0, visible = 40;
function say(message, err = false) {
  $('resumeStatus').classList.toggle('err', err);
  $('resumeStatus').textContent = message;
}
function matchRows() {
  const words = fold(query.value).split(/\s+/).filter(Boolean);
  results = [];
  for (const row of items) {
    if (source !== 'all' && source !== (row.kind || 'sessions')) continue;
    // The label for an ungrouped batch may be its first title. A match on
    // that title alone should never make all its siblings part of Reopen.
    const ids = [], prefix = words.length && fold(row.kind ? row.spaceLabel : place(row));
    row.state.tabs.forEach((tab, i) => {
      if (words.length) {
        if (!matches.has(tab)) matches.set(tab, fold([tab.title, tab.url, tab.groupName, row.state.groups?.[tab.group]?.name].join(' ')));
        if (!words.every(w => prefix.includes(w) || matches.get(tab).includes(w))) return;
      }
      ids.push(i); // original snapshot positions, including after filtering
    });
    if (ids.length) results.push({ row, ids });
  }
}
function highlight(focus, reveal = true) {
  const old = timeline.querySelector('[aria-current=true]');
  if (old) { old.removeAttribute('aria-current'); old.tabIndex = -1; }
  const current = timeline.querySelector('[data-id="' + active.row.id + '"]');
  current.setAttribute('aria-current','true'); current.tabIndex = 0;
  picker.value = active.row.id;
  if (focus) current.focus({preventScroll:true});
  if (reveal) current.scrollIntoView({block:'nearest'});
}
function select(item, focus = false) {
  active = item; review = null; picked.clear(); say('');
  highlight(focus);
  showSession();
}
function showTimeline() {
  if (active) visible = Math.max(visible, results.indexOf(active) + 1);
  const oldTop = timeline.scrollTop;
  timeline.replaceChildren(); picker.replaceChildren();
  let label, group;
  for (const item of results.slice(0,visible)) {
    const {row, ids} = item;
    const heading = row.interrupted ? 'Interrupted' : dateLabel(row);
    if (label !== heading) {
      label = heading;
      timeline.append(node('h2', label, row.interrupted ? 'interrupted' : ''));
      group = node('optgroup'); group.label = label; picker.append(group);
    }
    const b = node('button');
    b.type = 'button'; b.dataset.id = row.id; b.tabIndex = -1;
    const name = node('b', place(row)); name.dir = 'auto';
    const meta = [sourceName(row), clock.format(row.at), count(ids.length)].filter(Boolean).join(' · ');
    b.append(name, node('span', meta));
    b.title = [...new Set([row.interrupted ? 'Interrupted' : '', place(row), dateLabel(row), meta].filter(Boolean))].join(' · ');
    b.onclick = () => select(item);
    timeline.append(b);
    const short = row.interrupted ? 'Interrupted · ' + place(row) :
      [sourceName(row),place(row),day.format(row.at),clock.format(row.at)].filter(Boolean).join(' · ');
    const option = node('option', short); option.value = row.id; group.append(option);
  }
  if (visible < results.length) {
    const more = node('button','Show more');
    more.onclick = () => {
      const firstMore = results[visible]; visible += 40;
      showTimeline(); select(firstMore, true);
    };
    timeline.append(more);
    const option = node('option','Show more'); option.value = 'more'; picker.append(option);
  }
  timeline.scrollTop = oldTop;
}
function draw(keep = false) {
  filters(); matchRows();
  // A tab may close in another window while the owner picks a few pages
  // here. Refresh the index without disturbing that selection or review.
  const index = keep === true && active ? results.findIndex(item => item.row.id === active.row.id) : -1;
  if (index >= 0) {
    const focused = timeline.contains(document.activeElement);
    const {row, ids} = results[index];
    const same = ids.length === active.ids.length && ids.every((id,i)=>active.ids[i]===id);
    Object.assign(active, {row,ids});
    results[index] = active;
    showTimeline(); highlight(focused, false);
    if (same) displayWhen();
    else {
      for (const id of picked) if (!ids.includes(id)) picked.delete(id);
      review = null; showSession();
    }
    return;
  }
  visible = 40;
  active = results[0];
  review = null; picked.clear(); say('');
  $('sessions').hidden = !active;
  $('empty').hidden = !!active;
  $('empty').textContent = items.length ? 'No matching tabs' : 'No recent tabs or sessions';
  showTimeline();
  if (active) select(active);
  else {
    $('sessionTabs').replaceChildren(); $('sessionName').textContent = ''; $('sessionWhen').textContent = '';
    $('question').textContent = '';
  }
}
function displayWhen() {
  const {row,ids} = active;
  $('sessionWhen').textContent = [sourceName(row),row.spaceLabel,dateLabel(row),clock.format(row.at),count(ids.length)].filter(Boolean).join(' · ');
}
function showSession() {
  const {row, ids} = active, state = row.state, list = $('sessionTabs');
  $('sessionName').textContent = place(row);
  displayWhen();
  list.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const i of ids) {
    const tab = state.tabs[i], li = node('li'), label = node('label'), check = node('input');
    check.type = 'checkbox'; check.disabled = !canOpen(tab); check.value = i; check.checked = picked.has(i);
    check.onchange = () => {
      if (check.checked) picked.add(i); else picked.delete(i);
      review = null; say(''); controls();
    };
    label.append(check);
    if (tab.favicon?.startsWith('data:image/')) {
      const img = node('img'); img.src = tab.favicon; img.alt = ''; img.onerror = () => img.remove(); label.append(img);
    }
    const copy = node('span', '', 'copy');
    let host = '';
    try { host = new URL(tab.url).host; } catch {}
    const title = node('span', tab.title || (row.kind && host) || tab.url, 'title'); title.dir = 'auto'; copy.append(title);
    if (check.disabled) copy.append(node('small', 'Reopen from disk'));
    else if (host && tab.title && host !== tab.title) copy.append(node('small', host));
    label.title = tab.url;
    label.append(copy);
    const group = tab.groupName || state.groups?.[tab.group]?.name;
    if (group && group !== row.name) label.append(node('span',group,'group'));
    if (tab.active) label.append(node('span','Active','current'));
    li.append(label); frag.append(li);
  }
  list.append(frag); list.scrollTop = 0;
  controls();
}
const openIds = () => active.ids.filter(i => canOpen(active.row.state.tabs[i]) && (!picked.size || picked.has(i)));
function controls() {
  if (!active) return;
  const ids = openIds(), all = ids.length === active.row.state.tabs.length;
  $('review').hidden = !review; $('openActions').hidden = !!review;
  $('question').textContent = review ? 'Replace ' + count(review.count) + ' in “' + review.name + '” with ' + count(ids.length) + '?' : '';
  $('clearPicks').hidden = !picked.size;
  $('openPicks').textContent = (active.row.kind ? 'Reopen ' : 'Open ') + count(ids.length);
  $('openPicks').hidden = !ids.length;
  $('openSpace').hidden = $('replace').hidden = !!active.row.kind || !all || !!picked.size;
  for (const id of ['openPicks','openSpace','replace','replaceNow']) $(id).disabled = pending;
}
async function apply(mode) {
  if (!active || pending || (mode === 'replace' && !review)) return;
  const item = active, ticket = review?.key;
  pending = true; say(''); controls();
  try {
    const result = await api.apply(item.row.id, item.row.kind ? 'reopen' : mode, mode === 'selected' ? openIds() : undefined, ticket);
    if (active !== item) return;
    review = null;
    if (result.ok && mode === 'review' && !picked.size) {
      review = result;
      controls(); $('cancel').focus(); return;
    }
    if (result.ok && mode === 'review') return;
    if (!result.ok && result.error === 'not-found') await loadResume();
    say(result.message || (result.ok ? 'Tabs opened' : 'Could not open tabs'), !result.ok);
  } catch { if (active === item) say('Could not open tabs', true); }
  finally { pending = false; controls(); }
}
function cancelReview() {
  review = null; controls(); $('replace').focus();
}
$('openPicks').onclick = () => apply('selected');
$('openSpace').onclick = () => apply('new');
$('replace').onclick = () => apply('review');
$('cancel').onclick = cancelReview;
$('replaceNow').onclick = () => apply('replace');
$('clearPicks').onclick = () => { picked.clear(); showSession(); $('openPicks').focus(); };
timeline.addEventListener('keydown', e => {
  if (e.isComposing || !active) return;
  const i = results.indexOf(active);
  const move = {ArrowDown:i+1,ArrowUp:i-1,Home:0,End:results.length-1};
  if (!Object.hasOwn(move, e.key)) return;
  e.preventDefault();
  const next = Math.min(results.length-1,Math.max(0,move[e.key]));
  if (next >= visible) { visible = next+1; showTimeline(); }
  select(results[next],true);
});
picker.onchange = () => {
  if (picker.value === 'more') {
    const item = results[visible]; visible += 40;
    showTimeline(); select(item);
  } else select(results.find(item => item.row.id === picker.value));
};
for (const b of sources.children) b.onclick = () => {
  if (source !== b.dataset.source) { source = b.dataset.source; draw(); }
};
query.oninput = () => draw();
query.addEventListener('keydown', e => {
  if (e.isComposing || !active || !['ArrowDown','Enter'].includes(e.key)) return;
  e.preventDefault(); $('sessionTabs').querySelector('input:enabled')?.focus();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing) return;
  if (review) { e.preventDefault(); cancelReview(); }
  else if (query.value) { e.preventDefault(); query.value = ''; draw(); query.focus(); }
});
async function loadResume(cleared = false) {
  const version = ++request, recent = ++recentRequest;
  recentDirty = false;
  if (cleared) { items = []; source = 'all'; query.value = ''; draw(); return; }
  try {
    const result = await api.list();
    if (version !== request) return;
    if (!result.ok) { say(result.message || 'Could not load sessions',true); return; }
    const live = recent === recentRequest ? result.recent : items.filter(r => r.kind);
    items = [...result.items, ...live].sort(newest);
    draw();
  } catch { if (version === request) say('Could not load sessions',true); }
}
function newest(a,b) { return Number(!!b.interrupted) - Number(!!a.interrupted) || b.at - a.at; }
async function updateRecent() {
  if (document.hidden) { recentDirty = true; return; }
  recentDirty = false;
  const version = ++recentRequest;
  try {
    const result = await api.list(true);
    if (version !== recentRequest || !result.ok) return;
    items = [...items.filter(r => !r.kind), ...result.recent].sort(newest);
    draw(true);
  } catch { if (version === recentRequest) say('Could not refresh recent tabs', true); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && recentDirty) updateRecent(); });
api.onChanged((cleared, recent) => {
  if (recent && !cleared) return updateRecent();
  query.value = ''; source = 'all'; loadResume(cleared);
});
loadResume();
