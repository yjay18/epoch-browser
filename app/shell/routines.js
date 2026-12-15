// Teach and routine entry points are owner controls in the agent strip.
'use strict';
(async () => {
  async function refresh() {
    const s = await call(epoch.teach.state()), r = await call(epoch.routines.list());
    if (s.ok) {
      const b = $('#teachRecord'); b.hidden = !s.enabled; b.setAttribute('aria-pressed', String(s.recording));
      b.querySelector('span').textContent = s.recording ? 'Stop recording' : s.pending ? 'Making draft…' : 'Record';
      b.disabled = s.pending === true; b.setAttribute('aria-label', s.recording ? 'Stop recording' : 'Record a routine');
    }
    routineCmds = r.ok ? r.routines.map(v => ({ c: '/run ' + v.name.toLowerCase(), d: v.goal, run: () => run(v.id) })) : [];
  }
  async function teach() { const r = await call(epoch.teach.toggle()); if (!r.ok) echo(r.message || r.error, 4000); refresh(); return r; }
  async function run(name) { const r = await call(epoch.routines.run(name)); echo(r.ok ? r.summary || 'Routine finished' : r.message || r.error, 4000); return r; }
  $('#teachRecord').onclick = teach;
  epoch.on('routines:update', refresh); window.epochRoutines = { teach, run, refresh }; refresh();
})();
