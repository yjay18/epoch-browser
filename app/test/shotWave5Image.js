// Seven frames in the hidden shot profile. Model output and the page are entirely synthetic/loopback.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, shell }) => {
  const fixture = await require('./image-fixture').create(), owner = require('../profiles').windowOf(profile), actions = require('../image-actions'), selection = require('../page-selection'), art = require('../art'), plugins = require('../plugins').of(profile), store = require('../settings-store').of(profile), theme = plugins.data.theme, saved = store.get('media'), previous = tabs.activeId();
  const run = js => shell.executeJavaScript(js, true), fitted = new Set(); let web, artTab, settings, edit, pick;
  const restoreArt = require('./image-fixture').snapshotLibrary(profile), beforeTabs = new Set(Object.values(tabs.listAll().spaces).flatMap(s => s.tabs.map(t => t.id)));
  async function frame(id, name) { const wc = tabs.wcOf(id); await fit(wc, tabs.viewOf(id).getBounds()); fitted.add(wc); await sleep(settle); await shoot(p + name); await unfit(wc); fitted.delete(wc); }
  try {
    plugins.configure({ theme: 'dot-dark' });
    web = tabs.create({ url: fixture.base + '/' }); await loaded(web); const wc = tabs.wcOf(web); wc.setZoomFactor(1);
    await until('image card module', () => run('!!window.epochImages'));
    pick = actions.screenshot(owner); await until('masked region picker', () => selection.pending.has(owner)); const picker = selection.pending.get(owner);
    await until('picker loaded', () => !picker.view.webContents.isLoading());
    await picker.view.webContents.executeJavaScript('epochSelection.pick({x:60,y:130,rect:{x:20,y:70,width:640,height:350},commit:true})').catch(e => { if (!/disposed|destroyed/i.test(e.message)) throw e; });
    await pick; pick = null; const state = actions.states.get(owner); await actions.ask(owner, state.token, 'Describe the composition');
    await until('screenshot result card', () => run("!document.getElementById('imagePopover').hidden && document.getElementById('imageAnswer').textContent.includes('quiet coast')"));
    await sleep(settle); await shoot(p + 'w5-image-01-screenshot-card'); actions.close(owner);
    await actions.contextAction(owner, web, { srcURL: fixture.base + '/image.png', x: 180, y: 180 }, 'explain');
    await until('context result card', () => run("!document.getElementById('imagePopover').hidden && document.getElementById('imageAnswer').textContent.includes('quiet coast')"));
    await sleep(settle); await shoot(p + 'w5-image-02-context-card'); actions.close(owner);
    const generated = await Promise.all([require('../media-ai').generateImage(profile, { prompt: 'A quiet coast', size: '1536x1024', feature: 'image' }), require('../media-ai').generateImage(profile, { prompt: 'A coastal study', size: '1536x1024', feature: 'image' })]);
    for (const [i, result] of generated.entries()) { if (!result.ok) throw Error('Fake art failed'); art.library(profile).add(result.png, i ? 'A quiet coast · study two' : 'A quiet coast · study one'); }
    artTab = art.open(owner).id; await loaded(artTab); tabs.wcOf(artTab).setBackgroundThrottling(false); const awc = tabs.wcOf(artTab), A = js => awc.executeJavaScript(js, true);
    await until('two art results', () => A("document.querySelectorAll('.art-result[data-state=ready]').length>=2"));
    await A("(()=>{const modes=document.querySelectorAll('.art-result [aria-label=\"Image style\"]');modes[0].value='Original';modes[1].value='Epoch style';modes[1].dispatchEvent(new Event('change'));return true})()");
    if (await A("!!document.getElementById('estimate') || !!document.querySelector('.art-caption')")) throw Error('Art contains helper copy');
    await A("document.getElementById('results').scrollIntoView({block:'start',behavior:'instant'});true");
    for (const mode of ['dark', 'light']) { plugins.configure({ theme: 'dot-' + mode }); await frame(artTab, 'w5-image-03-art-' + mode); }
    settings = tabs.openSettings(); await loaded(settings); tabs.openInternal('chat'); tabs.openInternal('recall'); tabs.openInternal('lab'); tabs.activate(settings);
    await until('settings glyph favicon', () => run(`!!document.querySelector('#tabs .tab[data-id="${settings}"] .ico svg circle')`));
    await frame(settings, 'w5-image-04-page-glyphs');
    tabs.activate(web); store.set('media', { ...saved, describeMissingAlt: false }); await actions.describe(owner);
    await until('description list', () => run("document.querySelectorAll('#imageRows li').length===2"));
    await sleep(settle); await shoot(p + 'w5-image-05-describe-labels'); actions.close(owner);
    edit = art.openEditor(owner, fixture.image).id; await loaded(edit); const ewc = tabs.wcOf(edit); ewc.setBackgroundThrottling(false);
    await until('image editor canvas', () => ewc.executeJavaScript("document.getElementById('width').value==='640' && document.getElementById('canvas').getContext('2d').getImageData(410,118,1,1).data[3]===255 && document.getElementById('editorLoading').hidden"));
    await frame(edit, 'w5-image-06-editor');
  } finally {
    selection.pending.get(owner)?.end(); if (pick) await pick.catch(() => {}); actions.close(owner);
    for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    for (const tab of tabs.list().tabs) if (!beforeTabs.has(tab.id)) tabs.close(tab.id);
    restoreArt(); plugins.configure({ theme }); store.set('media', saved); if (tabs.has(previous)) tabs.activate(previous); await fixture.close();
  }
};
