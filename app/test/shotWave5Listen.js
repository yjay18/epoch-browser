// Seven frames in the hidden shot profile. Synthetic transcripts only; no real media or sound.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, base, settle }) => {
  const C = require('../captions'), N = require('../meeting-notes'), fs = require('node:fs'), path = require('node:path'), plugins = require('../plugins').of(profile), theme = plugins.data.theme, wr = require('../profiles').windowOf(profile), settings = require('../settings-store').of(profile), saved = settings.get('media'), previous = tabs.activeId(), fixture = await require('./listen-fixture').create();
  const prefFile = path.join(profile.dir, 'captions.json'), priorPrefs = fs.existsSync(prefFile) ? fs.readFileSync(prefFile) : null;
  let tab, noteTab, noteId; const fitted = new Set();
  const overlay = async () => { await until('Listen overlay loaded', () => { const s = C.states.get(wr); return s?.view && !s.view.webContents.isLoading(); }); const s = C.states.get(wr); await until('Listen plate painted', () => s.view.webContents.executeJavaScript("!!document.getElementById('captionPlate')")); await fit(s.view.webContents, s.view.getBounds()); fitted.add(s.view.webContents); return s; };
  try {
    settings.set('media', { ...saved, translateTo: '' }); tab = tabs.create({ url: base }); await loaded(tab); const web = tabs.wcOf(tab); await fit(web, tabs.viewOf(tab).getBounds()); fitted.add(web);
    await C.begin(wr, 'captions', { tabId: tab }); let s = await overlay();
    s.lines = [{ at: Date.now(), text: 'Let’s review the launch on Friday.\nThe copy and art are ready.', original: 'Let’s review the launch on Friday. The copy and art are ready.' }];
    for (const mode of ['dark','light']) { plugins.configure({ theme: 'dot-' + mode }); await web.executeJavaScript(`document.body.style.background=${JSON.stringify(mode==='dark'?'#101014':'#f2f0e9')};document.body.style.color=${JSON.stringify(mode==='dark'?'#eeece5':'#252527')};true`); s.view.webContents.send('listen:update', C.state(wr)); await sleep(settle); await shoot(p+'w5-listen-captions-'+mode,[s.view]); }
    await s.view.webContents.executeJavaScript("document.getElementById('captionMenuButton').click();true"); await until('Caption menu expanded', () => s.menuView && !s.menuView.webContents.isLoading()); await until('Caption options painted', () => s.menuView.webContents.executeJavaScript("!!document.getElementById('captionTranslate')")); await fit(s.menuView.webContents,s.menuView.getBounds()); fitted.add(s.menuView.webContents); await sleep(settle); await shoot(p+'w5-listen-captions-menu',[s.view,s.menuView]); await C.stop(wr);
    await C.begin(wr,'sheet',{tabId:tab}); s=await overlay(); await sleep(settle); await shoot(p+'w5-listen-notes-start',[s.view]); await C.stop(wr);
    await C.begin(wr,'notes',{tabId:tab,includeMic:false,saveTranscript:true}); s=await overlay(); s.started=Date.now()-724000;s.transcript='Ada: The copy is ready.\nSam: Let’s review it on Friday.\nAda: I’ll review the copy before then.';s.view.webContents.send('listen:update',C.state(wr));wr.shellView.webContents.send('listen:update',C.state(wr));await sleep(settle);await shoot(p+'w5-listen-recording-chip',[s.view]); C.closeWindow(wr, { save: false });
    const note={id:require('node:crypto').randomBytes(8).toString('hex'),date:Date.now(),duration:724000,tabTitle:'Launch review',host:'meet.example.test',...fixture.summary,transcript:'Ada: The copy is ready.\nSam: Let’s review it on Friday.'};N.of(profile).add(note);noteId=note.id;noteTab=N.open(wr,note.id).tabId;await loaded(noteTab);const nw=tabs.wcOf(noteTab);await fit(nw,tabs.viewOf(noteTab).getBounds());fitted.add(nw);
    await until('Saved meeting note rendered',()=>nw.executeJavaScript("document.getElementById('noteView').textContent.includes('Launch review')"));
    for(const mode of ['dark','light']){plugins.configure({theme:'dot-'+mode});await sleep(settle);await shoot(p+'w5-listen-saved-note-'+mode);}
  } finally {
    C.closeWindow(wr, { save: false });for(const wc of fitted)if(!wc.isDestroyed())await unfit(wc);if(noteId)N.of(profile).remove(noteId);await fixture.close();settings.set('media',saved);plugins.configure({theme});
    if(priorPrefs)require('../store').writePrivate(prefFile,priorPrefs);else fs.rmSync(prefFile,{force:true});
    for(const id of [noteTab,tab])if(id&&tabs.has(id))tabs.close(id);if(tabs.has(previous))tabs.activate(previous);
  }
};
