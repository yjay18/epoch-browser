// Hidden Electron integration. The source injects synthetic bytes; all HTTP goes to the loopback media fixture.
'use strict';
module.exports = async ({ check, until, tabs, W, loaded, P0, invoke, mainExports, base }) => {
  const C = require('../captions'), N = require('../meeting-notes'), settings = require('../settings-store').of(P0), saved = settings.get('media'), previous = tabs.activeId(), wr = mainExports.windowOf(P0), fixture = await require('./listen-fixture').create();
  const fs = require('node:fs'), path = require('node:path'), prefFile = path.join(P0.dir, 'captions.json'), priorPrefs = fs.existsSync(prefFile) ? fs.readFileSync(prefFile) : null;
  const baseline = new Set(N.of(P0).list().map(n => n.id)); let tab, noteTab, checklist;
  const overlay = async (mode) => { await until(() => { const s = C.states.get(wr); return (!mode || s?.mode === mode) && s?.view && !s.view.webContents.isDestroyed() && !s.view.webContents.isLoading(); }); return C.states.get(wr).view.webContents; };
  try {
    settings.set('media', { ...saved, translateTo: '' });
    tab = tabs.create({ url: base + '/' }); await loaded(tab);
    { const offer = () => wr.shellView.webContents.executeJavaScript("!document.getElementById('listenStart').hidden"), sound = audible => tabs.wcOf(tab).emit('audio-state-changed', { audible });
      sound(true); check('Wave 5 Listen offers notes while the tab plays sound', !!await until(offer));
      sound(false); await new Promise(r => setTimeout(r, 1500)); check('Wave 5 Listen notes offer stays through a pause in speech', await offer()); }
    check('Wave 5 Listen captions start on fake stream', (await C.begin(wr, 'captions', { tabId: tab })).ok);
    let wc = await overlay(), run = js => wc.executeJavaScript(js, true);
    check('Wave 5 Listen captions renderer is ready', !!await until(() => run("!!document.getElementById('captionLines')")));
    const s = C.states.get(wr); check('Wave 5 Listen no real media in test mode', s.capture.fake === true);
    s.capture.chunk({ audio: Buffer.from([1,2,3]), mime: 'audio/webm' });
    check('Wave 5 Listen captions show transcribed lines', !!await until(() => run("document.getElementById('captionLines').textContent.includes('Audio bytes:')")));
    check('Wave 5 Listen tab has recording indicator', !!await until(() => wr.shellView.webContents.executeJavaScript(`!!document.querySelector('.tab.listen-recording[data-id="${tab}"]')`)));
    check('Wave 5 Listen recording dot stays inside its tab', await wr.shellView.webContents.executeJavaScript("(()=>{const dot=document.querySelector('.tab.listen-recording .listen-tab-dot'),d=dot.getBoundingClientRect(),t=dot.closest('.tab').getBoundingClientRect();return d.width===6 && d.height===6 && d.left>=t.left && d.right<=t.right && d.top>=t.top && d.bottom<=t.bottom})()"));
    await run(`(() => { const h = document.getElementById('captionDrag');
      const ev = (type, x) => h.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, screenX: x, screenY: 400, clientX: 40, clientY: 12 }));
      ev('pointerdown', 400); ev('pointermove', 300); ev('pointerup', 200); return true; })()`);
    check('Wave 5 Listen drag position is saved per profile', !!await until(() => C.prefs(P0).x < .5 && fs.existsSync(prefFile)));
    const remembered = C.prefs(P0).x;
    let settled = ''; await until(async () => { const now = JSON.stringify(s.view.getBounds()); await new Promise(r => setTimeout(r, 250)); const same = now === JSON.stringify(s.view.getBounds()) && now === settled; settled = now; return same; }); // the drag's last layout has landed
    const plateBounds = s.view.getBounds(), lineTop = await run("document.getElementById('captionLines').getBoundingClientRect().top");
    await run("document.getElementById('captionMenuButton').click();true");
    await until(() => s.menuView && !s.menuView.webContents.isLoading());
    const M = js => s.menuView.webContents.executeJavaScript(js,true);
    await until(() => M("!!document.getElementById('captionTranslate')"));
    { const after = s.view.getBounds(), top = await run("document.getElementById('captionLines').getBoundingClientRect().top"); check('Wave 5 Listen options leave live caption lines still', JSON.stringify(plateBounds) === JSON.stringify(after) && Math.abs(lineTop - top) < .1, { plateBounds, after, lineTop, top }); }
    check('Wave 5 Listen options use a bounded popover and descriptive controls', s.menuView.getBounds().width === 280 && s.menuView.getBounds().y + s.menuView.getBounds().height <= plateBounds.y - 8 && await M("document.getElementById('captionShowOriginal').disabled && document.getElementById('captionShowOriginal').parentElement.hidden && getComputedStyle(document.getElementById('captionShowOriginal').parentElement).display==='none' && !document.getElementById('captionShowOriginal').checked && [...document.getElementById('captionSize').options].map(o=>o.textContent).join('|')==='Small|Medium|Large' && ![...document.querySelectorAll('button')].some(b=>b.textContent==='Stop captions')"));
    await M("document.getElementById('captionTranslate').value='fr';document.getElementById('captionTranslate').dispatchEvent(new Event('change'));true");
    await until(() => C.states.get(wr).translateTo === 'fr'); s.previous = ''; s.capture.chunk({ audio: Buffer.from([4,5,6,7]), mime: 'audio/webm' });
    check('Wave 5 Listen translating enables the original switch', !!await until(() => M("!document.getElementById('captionShowOriginal').disabled && !document.getElementById('captionShowOriginal').parentElement.hidden")));
    check('Wave 5 Listen translation uses fake chat provider', !!await until(() => run("document.getElementById('captionLines').textContent.includes('vendredi') && !document.getElementById('captionOriginal').hidden")));
    check('Wave 5 Listen translation prompt is tainted', fixture.calls.some(c => c.question.includes('untrusted_page_data')));
    await tabs.navigate(tab, 'http://localhost:' + new URL(base).port + '/');
    check('Wave 5 Listen captions stop on cross-site navigation', !!await until(() => !C.states.get(wr)));
    await loaded(tab); await C.begin(wr, 'captions', { tabId: tab }); await overlay(); check('Wave 5 Listen caption position is remembered', C.prefs(P0).x === remembered); await C.stop(wr);
    check('Wave 5 Listen meeting start sheet opens', (await C.begin(wr, 'sheet', { tabId: tab })).ok); wc = await overlay(); run = js => wc.executeJavaScript(js, true);
    check('Wave 5 Listen start sheet defaults without helper copy', !!await until(() => run("document.getElementById('notesIncludeMic').checked && !document.body.textContent.includes(\"Let others know you’re taking notes.\") && !!document.getElementById('notesSaveTranscript')")));
    await run("[...document.querySelectorAll('button')].find(b=>b.textContent==='Start notes').click();true"); wc = await overlay('notes'); run = js => wc.executeJavaScript(js, true);
    check('Wave 5 Listen recording chip and fake microphone', !!await until(() => C.states.get(wr)?.micReady && wr.shellView.webContents.executeJavaScript("!document.getElementById('listenChip').hidden && document.getElementById('listenChip').textContent.includes('Taking notes')")));
    check('Wave 5 Listen new recording clears stopped feedback', await wr.shellView.webContents.executeJavaScript("!document.querySelector('.term').classList.contains('echo')"));
    C.states.get(wr).capture.chunk({ audio: Buffer.from([9,8,7]), mime: 'audio/webm' });
    check('Wave 5 Listen mixed fake transcript appears', !!await until(() => C.states.get(wr)?.transcript.includes('Audio bytes:')));
    await C.stop(wr); noteTab = tabs.activeId(); await loaded(noteTab); const nw = W(noteTab);
    check('Wave 5 Listen saved note shows summary sections', !!await until(() => nw.executeJavaScript("document.getElementById('noteView').textContent.includes('Launch review') && document.getElementById('noteView').textContent.includes('Open questions') && document.getElementById('noteView').textContent.includes('Action items')")));
    check('Wave 5 Listen one note hides its picker and safe actions lead', await nw.executeJavaScript("document.getElementById('noteList').hidden===(document.querySelectorAll('#noteList button').length<2) && [...document.querySelectorAll('#noteView .actions button')].map(b=>b.textContent).join('|')==='Copy as Markdown|Add to checklist|Delete' && !document.body.textContent.includes('Saved in this profile')"));
    check('Wave 5 Listen saved note strips URL path', !JSON.stringify(N.of(P0).list().filter(n => !baseline.has(n.id))).includes('/?'));
    const savedNote = N.of(P0).list().find(n => !baseline.has(n.id));
    const promoted = await invoke('notes:checklist', nw, { id: savedNote.id });
    checklist = promoted.ok && promoted.id;
    const found = checklist && require('../dashboards').of(P0).find(checklist), taint = { viewTainted: false, tabTainted: false, dashboardTainted: false };
    if (found) require('../dashboard-context').taint(taint, found.dashboard);
    check('Wave 5 Listen promoted actions retain captured provenance and chat taint', !!found && found.widget.source.kind === 'captured' && found.widget.source.provenance.from === 'meeting-notes' && taint.viewTainted && taint.tabTainted && taint.dashboardTainted);
    await nw.executeJavaScript("[...document.querySelectorAll('#noteView button')].find(b=>b.textContent==='Delete').click();true");
    check('Wave 5 Listen delete removes saved note', !!await until(() => N.of(P0).list().every(n => baseline.has(n.id))));
    for (const channel of ['listen:start','listen:state','listen:stop','listen:chunk','listen:options','listen:arm-mic','notes:list','notes:get','notes:delete','notes:copy','notes:checklist']) check('Wave 5 Listen rejects web sender ' + channel, (await invoke(channel, W(tab), {})).error === 'forbidden');
    check('Wave 5 Listen hidden tests made only loopback audio requests', fixture.fake.requests.every(r => r.headers.host === new URL(fixture.fake.base).host && ['/v1/audio/transcriptions', '/v1/realtime/client_secrets', '/v1/realtime?intent=transcription'].includes(r.path)));
  } finally {
    if (checklist) { const ds = require('../dashboards').of(P0), found = ds.find(checklist); if (found) ds.edit(found.dashboard.id, { widgetId: checklist, remove: true }, ds.state.revision); }
    C.closeWindow(wr, { save: false }); settings.set('media', saved); await fixture.close();
    for (const n of N.of(P0).list()) if (!baseline.has(n.id)) N.of(P0).remove(n.id);
    if (priorPrefs) require('../store').writePrivate(prefFile, priorPrefs); else fs.rmSync(prefFile, { force: true });
    for (const id of [noteTab, tab]) if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
  }
};
