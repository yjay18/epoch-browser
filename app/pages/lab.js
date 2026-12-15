'use strict';
const api = window.epochLab,
  $ = id => document.getElementById(id),
  el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };
let selected = '',
  loading = false,
  again = false;
const workspace = () => $('workspace').value,
  button = (text, fn) => {
    const b = el('button', text);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
async function call(p) {
  try {
    const r = await p;
    $('status').textContent = r.ok ? '' : r.message || r.error || 'Could not complete';
    return r;
  } catch (e) {
    $('status').textContent = e.message;
    return { ok: false };
  }
}
function tab(files) {
  $('filesView').hidden = !files;
  $('jobsView').hidden = files;
  $('filesTab').setAttribute('aria-pressed', String(files));
  $('jobsTab').setAttribute('aria-pressed', String(!files));
  if (files) loadFiles();
}
async function loadFiles() {
  const r = await call(api.files(workspace()));
  if (!r.ok) return;
  $('files').replaceChildren(
    ...r.files.map(f => {
      const li = el('li');
      const b = button('', () => open(f.path));
      b.append(
        el('span', f.path),
        el('small', f.size < 1024 ? f.size + ' B' : (f.size / 1024).toFixed(1) + ' KB', 'meta')
      );
      b.dataset.path = f.path;
      b.setAttribute('aria-current', String(selected === f.path));
      li.append(b);
      return li;
    })
  );
  window.EpochPageMotion?.rows($('files'));
}
async function open(n) {
  const r = await call(api.read(workspace(), n));
  if (!r.ok) return;
  selected = n;
  for (const b of $('files').querySelectorAll('button'))
    b.setAttribute('aria-current', String(b.dataset.path === n));
  for (const id of ['save', 'trash', 'export', 'text']) $(id).disabled = false;
  $('filename').textContent = n;
  $('image').hidden = !r.image;
  $('text').hidden = !!r.image;
  $('save').hidden = !!r.image;
  if (r.image) $('image').src = r.image;
  else $('text').value = r.text;
}
async function load() {
  if (loading) {
    again = true;
    return;
  }
  loading = true;
  try {
    const r = await call(api.list());
    if (!r.ok) return;
    $('kill').disabled = !r.jobs.some(j => ['running', 'paused'].includes(j.status));
    $('cost').textContent =
      'Cost ' +
      new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(
        r.jobs.reduce((s, j) => s + (j.cost || 0), 0)
      );
    $('jobs').replaceChildren(
      ...r.jobs
        .slice()
        .reverse()
        .map(j => {
          const li = el('li'),
            head = el('div', null, 'job-head');
          head.append(
            el(
              'strong',
              j.layer === 'javascript' ? 'JavaScript' : j.layer === 'python' ? 'Python' : 'Command'
            ),
            el('span', j.status, 'badge ' + j.status),
            el('span', new Date(j.at).toLocaleString() + ' · ' + j.workspace, 'meta')
          );
          if (j.status === 'running') head.append(button('Stop', () => call(api.stop(j.id))));
          li.append(head, el('pre', j.code, 'job-code'), el('pre', j.output));
          if (j.result != null) li.append(el('pre', JSON.stringify(j.result, null, 2)));
          if (j.error) li.append(el('p', j.error));
          return li;
        })
    );
    const t = await call(api.tasks());
    $('tasks').replaceChildren(
      ...(t.tasks || [])
        .filter(t => t.owner !== 'Lab' || t.state === 'paused')
        .map(t => {
          const row = el('div', null, 'task-row');
          row.append(el('span', t.label || t.owner), el('small', t.state, 'meta'));
          if (t.state === 'running')
            row.append(
              button('Pause the agent', () => call(api.pause(t.id, 'pause'))),
              button('Show the agent what I do', () => call(api.pause(t.id, 'see')))
            );
          else if (t.state === 'paused')
            row.append(button('Hand back', () => call(api.handBack(t.id, 'Workspace reviewed in Lab'))));
          return row;
        })
    );
    window.EpochPageMotion?.rows($('jobs'));window.EpochPageMotion?.rows($('tasks'));
  } finally {
    loading = false;
    if (again) {
      again = false;
      load();
    }
  }
}
function card(p) {
  if (!p.kind?.startsWith('lab') || document.querySelector('[data-prompt="' + p.id + '"]')) return;
  const at = performance.now();
  const c = el('div', null, 'lab-card');
  c.dataset.prompt = p.id;
  c.append(
    el('p', p.text),
    ...p.choices.map(x =>
      button(x.label, () => {
        if (performance.now() - at >= 500) call(api.reply(p.id, x.id));
      })
    )
  );
  $('cards').append(c);
}
$('jobsTab').onclick = () => tab(false);
$('filesTab').onclick = () => tab(true);
$('reload').onclick = () => {
  load();
  loadFiles();
};
$('workspace').onchange = () => {
  selected = '';
  $('filename').textContent = 'Select a file';
  for (const id of ['save', 'trash', 'export', 'text']) $(id).disabled = true;
  $('text').value = '';
  $('text').hidden = false;
  $('image').hidden = true;
  $('save').hidden = false;
  loadFiles();
};
$('kill').onclick = () => call(api.stop());
$('run').onsubmit = async e => {
  e.preventDefault();
  await call(api.run({ workspace: workspace(), layer: $('layer').value, code: $('code').value }));
  load();
};
$('save').onclick = async () => {
  if (selected) await call(api.write(workspace(), selected, $('text').value));
  loadFiles();
};
$('trash').onclick = async () => {
  if (selected) {
    const r = await call(api.trash(workspace(), selected));
    if (r.ok) {
      selected = '';
      $('filename').textContent = 'Select a file';
      for (const id of ['save', 'trash', 'export', 'text']) $(id).disabled = true;
      $('text').value = '';
      $('image').hidden = true;
    }
    loadFiles();
  }
};
$('export').onclick = () => selected && call(api.export(workspace(), selected));
$('newFile').onsubmit = async e => {
  e.preventDefault();
  const n = $('newPath').value;
  if ((await call(api.write(workspace(), n, ''))).ok) {
    loadFiles();
    open(n);
  }
};
$('computed').onsubmit = async e => {
  e.preventDefault();
  if (!selected) return;
  $('widgetTitle').value ||= selected;
  await call(
    api.widget({
      workspace: workspace(),
      script: selected,
      layer: $('widgetLayer').value,
      type: $('widgetType').value,
      title: $('widgetTitle').value,
      schedule: Number($('schedule').value)
    })
  );
};
api.on('lab:update', () => {
  load();
  if (!$('filesView').hidden) loadFiles();
});
api.on('takeover:update', load);
api.on('prompt:ask', card);
api.on('prompt:settled', p => document.querySelector('[data-prompt="' + p.id + '"]')?.remove());
api.prompts().then(r => (r.prompts || []).forEach(card));
load();
