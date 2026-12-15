// 70: epoch://recall. Results are the owner's own text from main; every string is a text node, highlights are <mark>.
'use strict';
const api = window.epochRecall, $ = id => document.getElementById(id);
const node = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
const KIND = { page: 'Page', chat: 'Chat', history: 'History', notes: 'Meeting notes', highlight: 'Highlight' };
function marked(tag, cls, text, ranges) {
  const box = node(tag, '', cls); let at = 0;
  for (const r of Array.isArray(ranges) ? ranges : []) {
    const [a, b] = Array.isArray(r) ? r : [];
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < at || b <= a || b > text.length) continue;
    box.append(text.slice(at, a), node('mark', text.slice(a, b))); at = b;
  }
  box.append(text.slice(at)); return box;
}
let seq = 0, timer = 0;
async function search() {
  const n = ++seq, q = $('recallQuery').value.trim(), r = await api.search(q);
  if (n !== seq) return;
  $('recallOff').hidden = !r.ok || r.enabled; $('recallPaused').hidden = !r.ok || !r.enabled || !r.paused;
  const list = $('recallResults'); list.replaceChildren();
  $('recallStatus').textContent = !r.ok ? r.message || 'Could not search' : r.enabled && q && !r.items.length ? 'Nothing found' : '';
  for (const item of r.ok ? r.items : []) {
    const li = node('li', '', 'recall-row'), open = node('button', '', 'recall-open'); open.type = 'button';
    const meta = node('span', '', 'recall-meta');
    meta.append(node('span', KIND[item.kind] || '', 'recall-kind'), node('span', item.url ? new URL(item.url).host : '', 'recall-host'), node('time', new Date(item.at).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })));
    open.append(marked('span', 'recall-title', item.title, item.titleMarks), meta);
    if (item.snippet) open.append(marked('p', 'recall-snippet', item.snippet, item.marks));
    open.onclick = async () => { const x = await api.open(item.kind, item.id); if (!x.ok) $('recallStatus').textContent = x.message || 'That result is gone'; };
    open.title=item.title;li.append(open); list.append(li);
  }
  window.EpochPageMotion?.rows(list);
}
$('recallForm').onsubmit = e => { e.preventDefault(); clearTimeout(timer); search(); };
$('recallQuery').oninput = () => { clearTimeout(timer); timer = setTimeout(search, 150); };
$('recallTurnOn').onclick = () => api.settings();
api.state().then(r => { if (r.ok && r.query) $('recallQuery').value = r.query; $('recallQuery').focus(); search(); });
