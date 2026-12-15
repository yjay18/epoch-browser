// W6: real Chromium cookie migration, shared panel sign-ins and timer-driven sleep in hidden temporary windows.
'use strict';
const fs = require('node:fs'), path = require('node:path');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports, base }) => {
  const profiles = require('../profiles'), spaces = require('../spaces'), merge = require('../space-merge'), sleeper = require('../space-sleep');
  const sidebar = require('../sidebar'), settings = require('../settings-store'), incognito = require('../incognito');
  const { session, app } = require('electron'), previous = tabs.activeId(), root = app.getPath('userData');
  let P, Pi;
  try {
    const made = await profiles.create({ name: 'Space migration fixture' }); P = profiles.get(made.id);
    if (!P) throw Error('fixture profile missing');
    const sp = spaces.of(P), work = sp.create('Work'), personal = sp.create('Personal');
    const parts = [merge.legacyPartition(P, work), merge.legacyPartition(P, personal), `persist:panel-${P.id}-mail`, `persist:site-app-${P.id}-` + 'b'.repeat(32)];
    for (let i = 0; i < parts.length; i++) {
      fs.mkdirSync(path.join(root, 'Partitions', parts[i].slice(8)), { recursive: true });
      const ses = session.fromPartition(parts[i]);
      await ses.cookies.set({ url: base, name: 'w6legacy' + i, value: 'kept' + i, expirationDate: Date.now() / 1000 + 3600 });
      await ses.cookies.flushStore();
    }
    check('W6 migration waits until the profile opens', !fs.existsSync(path.join(P.dir, merge.FILE)));
    await profiles.open(P.id);
    const owner = mainExports.windowOf(P), m = owner.tabs;
    await owner.shellReady;
    check('W6 profile stays hidden and writes the migration marker before tabs load', !owner.win.isVisible() && fs.existsSync(path.join(P.dir, merge.FILE)));
    const ready = id => until(() => { const wc = m.wcOf(id); return wc && !wc.isLoading() && wc.getURL().startsWith(base); }, 10000);
    for (const id of sp.ids()) {
      const tab = m.create({ url: base + '/?w6=' + id, space: id }); await ready(tab);
      const sent = await m.wcOf(tab).executeJavaScript(`fetch('/?w6-cookie-echo').then(() => document.cookie)`);
      check('W6 migrated cookies are available in space ' + id, parts.every((_p, i) => sent.includes('w6legacy' + i + '=kept' + i)) && m.wcOf(tab).session === sp.sessionFor('home'));
    }
    const other = spaces.of(P0).sessionFor(tabs.currentSpace());
    check('W6 migrated cookies never cross into another profile', !(await other.cookies.get({})).some(c => c.name.startsWith('w6legacy')));
    await incognito.open(P); Pi = incognito.childOf(P);
    check('W6 migrated cookies never cross into private windows', !!Pi && !(await spaces.of(Pi).sessionFor('home').cookies.get({})).some(c => c.name.startsWith('w6legacy')));
    check('W6 private migration creates no marker', (await merge.run(Pi, { root })).state === 'private');
    settings.of(P).set('sidebar', { enabled: true, width: 760, panels: [{ id: 'mail', name: 'Mail', url: base + '/?w6-panel' }] });
    sidebar.open(owner, 'mail');
    const panel = owner.panels.get('mail').webContents;
    await until(() => !panel.isLoading() && panel.getURL().startsWith(base));
    check('W6 panel is signed in through the profile session', panel.session === sp.sessionFor('home') && /w6legacy0=kept0/.test(await panel.executeJavaScript('document.cookie')));
    check('W6 panel has no shell bridge', await panel.executeJavaScript(`typeof epoch === 'undefined' && typeof epochInternal === 'undefined'`));
    sidebar.close(owner);
    const ordinary = m.create({ url: base + '/?w6-sleep', space: 'home' }); await ready(ordinary);
    const audible = m.create({ url: base + '/?w6-audible', space: 'home' }); await ready(audible);
    const awc = m.wcOf(audible); awc.setAudioMuted(true); awc.emit('audio-state-changed', { audible: true });
    sleeper._setDelay(250); m.setSpace(work);
    check('W6 other-space tabs sleep after the grace period', !!await until(() => m.resourceTabs().find(t => t.id === ordinary)?.sleeping));
    check('W6 audible other-space tab stays awake', m.wcOf(audible) === awc && !awc.isDestroyed() && !m.resourceTabs().find(t => t.id === audible)?.sleeping);
    m.activate(ordinary); await ready(ordinary);
    m.setSpace(work); m.setSpace('home');
    await new Promise(resolve => setTimeout(resolve, 400));
    check('W6 returning to a space cancels pending sleep', !m.resourceTabs().find(t => t.id === ordinary)?.sleeping);
    awc.emit('audio-state-changed', { audible: false });
    const oldFiles = parts.map(p => path.join(root, 'Partitions', p.slice(8)));
    check('W6 old partitions remain on disk after migration', oldFiles.every(f => fs.existsSync(f)));
    await incognito.closeFor(P); Pi = null;
    const removed = await profiles.remove(P.id), queued = JSON.parse(fs.readFileSync(path.join(root, 'profiles.json'), 'utf8')).trash;
    check('W6 profile deletion queues every old space, panel and app partition', removed.ok && parts.every(p => queued.includes('Partitions/' + p.slice(8))));
    P = null;
    { const sh = mainExports.windowOf(P0).shellView.webContents, X = js => sh.executeJavaScript(js, true);
      await X('showSpaces();true');
      const row = await X(`(() => { const li = [...document.querySelectorAll('#listItems li')].find(n => n.querySelector('.more')); return li ? { meta: li.querySelector('.m')?.textContent || '', del: !!li.querySelector('[data-act="delete"]'), sub: !!li.querySelector('.s') } : null; })()`);
      await X(`document.querySelector('#listItems .more').click();true`);
      const items = await X(`[...(document.querySelector('#listItems .row-menu:not([hidden])')?.querySelectorAll('button') || [])].map(b => b.textContent)`);
      check('W6 space rows: tab count on the right, ⋮ menu with Rename (and Delete when there are others), no inline Delete', !!row && !row.del && !row.sub && items[0] === 'Rename', { row, items });
      await X('closeList();true'); }
  } finally {
    sleeper._setDelay(null);
    if (Pi) await incognito.closeFor(Pi.parent);
    if (P) await profiles.remove(P.id);
    if (tabs.has(previous)) { tabs.activate(previous); await loaded(previous); }
  }
};
