// The owner's autofill list (ARCHITECTURE.md 42). Main sends { items: [{title, sub}], sel } and moves the selection from
// the page's arrow keys; a click picks. textContent only.
'use strict';
const list = document.getElementById('list');
const row = (it, i) => {
  const li = document.createElement('li'), t = document.createElement('span'), s = document.createElement('span');
  li.setAttribute('role', it.divider ? 'separator' : 'option'); li.dataset.i = String(i);
  t.className = 't'; t.textContent = String(it && it.title || '');
  s.className = 's'; s.textContent = String(it && it.sub || '');
  li.append(t, s);
  return li;
};
window.epochFill.on(d => {
  if (Array.isArray(d && d.items)) list.replaceChildren(...d.items.map(row));
  for (const li of list.children) li.setAttribute('aria-selected', String(Number(li.dataset.i) === d.sel));
  list.children[d.sel]?.scrollIntoView({ block: 'nearest' });
});
list.addEventListener('mousedown', e => {
  const li = e.target.closest('li');
  if (!li || li.getAttribute('role') === 'separator' || e.button !== 0) return;
  e.preventDefault();
  window.epochFill.pick(Number(li.dataset.i));
});
