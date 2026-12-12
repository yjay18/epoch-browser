// R4 hidden app checks. Voice uses a text-only fake host; native dictation remains unavailable.
'use strict';
module.exports = async ({ check, until, sleep, P0, mainExports, invoke, base }) => {
  const spaces = require('../spaces'), profiles = require('../profiles'), settings = require('../settings-store');
  const W = mainExports.windowOf(P0), tabs = W.tabs, shell = W.shellView.webContents, S = js => shell.executeJavaScript(js);
  const oldActive = tabs.activeId(), savedAI = settings.of(P0).get('ai');
  let cid, controls;
  try {
    controls = tabs.create({ url: base + '/?r4-controls' });
    await until(() => !tabs.wcOf(controls).isLoading() && S(`activeId===${controls} && !!window.dotWave2`));
    check('R4: command fixture shows the slash button', !!await until(() => S(`document.getElementById('commandButton').getClientRects().length>0`)));
    check('R4: Start page button is absent', await S(`!document.getElementById('startpage')`));
    await S(`document.getElementById('commandButton').click(); true`);
    check('R4: slash button opens a compact catalog with a filter', !!await until(() => S(`!document.getElementById('commandPopover').hidden && document.querySelectorAll('#commandGroups details').length > 3 && document.activeElement.id === 'commandFilter'`)));
    check('R4: uncommon categories begin collapsed', await S(`[...document.querySelectorAll('#commandGroups details')].filter(d => !['Recent'].includes(d.querySelector('summary').textContent)).every(d => !d.open)`));
    await S(`document.getElementById('commandFilter').value='translate'; document.getElementById('commandFilter').dispatchEvent(new Event('input')); true`);
    check('R4: filtering finds commands inside collapsed groups', await S(`document.querySelector('#commandGroups details').open && document.querySelector('#commandGroups button').textContent.includes('/translate')`));
    await S(`document.getElementById('commandFilter').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})); true`);
    check('R4: catalog arrows reach a category', await S(`document.activeElement.tagName === 'SUMMARY'`));
    await S(`onEscape(); true`);
    check('R4: Escape returns focus to slash', !!await until(() => S(`document.getElementById('commandPopover').hidden && document.activeElement.id==='commandButton'`)), await S(`({focus:document.activeElement.id,commands:document.getElementById('commandPopover').hidden,cheat:document.getElementById('shortcutSheet')?.hidden})`));
    await S(`document.getElementById('commandButton').click(); true`);
    await until(() => S(`document.querySelectorAll('#commandGroups button').length > 0`));
    await S(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); true`);
    check('R4: outside click closes catalog', await S(`document.getElementById('commandPopover').hidden`));
    await S(`run('/usage')`); await S(`document.getElementById('commandButton').click();true`);
    check('W1 catalog opens only Recent and remembers the executed command', !!await until(()=>S(`document.querySelector('#commandGroups details[open] > summary')?.textContent==='Recent' && document.querySelector('#commandGroups details[open]').textContent.includes('/usage') && document.querySelectorAll('#commandGroups details[open]').length===1`)));
    check('W1 catalog shows actual shortcuts at the row end',await S(`[...document.querySelectorAll('.command-entry')].some(b=>b.firstElementChild.textContent==='/reload' && b.lastElementChild.tagName==='KBD' && b.lastElementChild.textContent.endsWith('R'))`));
    await S(`closeCommands();true`);
    await S(`focusCmd('/tra'); true`);
    check('R4: typing slash retains the existing completion menu', !!await until(() => S(`!document.getElementById('menu').hidden && document.getElementById('commandPopover').hidden`)), await S(`({focus:document.activeElement.id,value:document.getElementById('cmd').value,menu:document.getElementById('menu').hidden,commands:document.getElementById('commandPopover').hidden})`));
    await S(`closeMenu(); document.getElementById('cmd').blur(); true`);
    cid = tabs.openChat(); const cw = tabs.wcOf(cid), C = js => cw.executeJavaScript(js);
    await until(() => !cw.isLoading() && C(`typeof voice === 'object' && !!window.dotChat`));
    await C(`newChat(); $('input').value='A draft'; $('input').dispatchEvent(new Event('input')); true`);
    check('R4: full composer is one box with tools left and actions right', await C(`(() => { const b=$('input').closest('.composer-box').getBoundingClientRect(), t=$('input').getBoundingClientRect(), r=document.querySelector('.composer-box .row').getBoundingClientRect(); return t.bottom<=r.top+1 && r.bottom<=b.bottom && $('addAttachment').getBoundingClientRect().right<$('modelBtn').getBoundingClientRect().left && !$('send').hidden && $('voice').hidden && document.querySelectorAll('#addAttachment').length===1; })()`));
    check('motion chat Stop shares Send geometry and uses a stop glyph', await C(`['send','stop'].every(id=>{const s=getComputedStyle($(id));return s.width==='28px'&&s.height==='28px'&&s.borderRadius==='50%';}) && $('stop').getAttribute('aria-label')==='Stop' && !!$('stop').querySelector('svg rect')`));
    const picked = await C(`({provider:S.provider,model:S.model,cat:S.cat})`);
    await C(`S.cat={providers:[]};S.provider='';S.model='';renderPick();true`);
    check('W1 keyless composer makes Add a key primary and disables Send', await C(`$('send').disabled && $('modelBtn').classList.contains('nokey') && $('modelBtn').textContent.includes('Add a key') && $('newTop').getAttribute('aria-label')==='New chat'`));
    await C(`S.cat.paidKey=true;S.cat.providers.push({id:'ollama',label:'Ollama',keySet:true,local:true,models:[{id:'local-test',free:true}]});renderPick();true`);
    check('346 a saved paid key offers a model choice without using a bundled local suggestion', await C(`$('send').disabled && $('send').title===$('modelBtn').title && $('modelBtn').textContent.includes('Choose a paid model') && !S.provider`));
    await C(`S.cat.providers[0].refreshedAt=Date.now();renderPick();$('modelBtn').click();true`);
    check('346 a local-only list opens without asking for a key or choosing a model automatically', await C(`!$('modelMenu').hidden && $('modelPane').textContent.includes('local-test') && $('send').disabled && !S.provider && !S.model`));
    await C(`closeMenu();true`);
    await C(`Object.assign(S,${JSON.stringify(picked)});renderPick();true`);
    await C(`$('addAttachment').click(); true`);
    check('R4: plus menu owns attachments and toggles', await C(`['selectPage','attachPanel','addPage','labFiles','lab','bg'].every(id=>$('attachmentMenu').contains($(id))) && !$('attachmentMenu').hidden`));
    const capability = await C('dotChat.dictationState()');
    check('R4: test modes keep native dictation and voice hidden', !capability.supported && await C(`$('mic').hidden && $('voice').hidden`));
    check('R4: shell and web content cannot start dictation', (await invoke('chat:dictation', shell, {})).error === 'forbidden');
    // Drive the real loop with local fakes, rather than starting a system microphone in a hidden window.
    await C(`window.r4Voice = DotVoice.create({input:()=>$('input').value,listen:async()=>true,stopListening(){},send:async()=>'',speak:async()=>true,cancelSpeech(){},state:on=>{$('voiceState').hidden=!on;}}); r4Voice.start(); true`);
    check('R4: voice shows the stop state with dot art', await C(`!$('voiceState').hidden && $('voiceState').textContent.includes('Voice mode · tap to stop') && !!$('voiceState').querySelector('.dots')`));
    await C(`r4Voice.stop(); true`);
    await C(`dotChat.ai.setModel('anthropic','claude-sonnet-5-5')`);
    check('R4: chat choice becomes the profile default and translation stays separate', settings.of(P0).get('ai').model === 'claude-sonnet-5-5' && settings.of(P0).get('translation').model === 'claude-haiku-5-5');
    settings.of(P0).set('ai', savedAI);
    // The dock uses the same page; exercise its actual narrow bounds.
    await S('dot.chat.open()');
    const dock = W.dock?.webContents;
    await until(() => dock && !dock.isLoading() && dock.executeJavaScript(`!!window.dotChat && typeof renderAction === 'function'`));
    check('R4: dock owns the same composer and one plus', await dock.executeJavaScript(`document.body.classList.contains('dock') && document.querySelectorAll('.composer-box').length===1 && document.querySelectorAll('#addAttachment').length===1`));
    await S('dot.chat.toggle()');
    const id = spaces.of(P0).create('R4 delete'), target = spaces.of(P0).ids().find(s => s !== id);
    const tid = tabs.create({ url: base + '/?r4-space', space: id, activate: false, lazy: true });
    const remove = async choice => {
      const work = invoke('spaces:delete', shell, { name: id });
      await until(() => [...W.prompts.values()].some(p => p.ask.kind === 'space-delete'));
      const card = [...W.prompts.values()].find(p => p.ask.kind === 'space-delete');
      check('R4: deletion card names the space and exact tab count', /R4 delete.*1 tab/.test(card.ask.text) && card.ask.safe === 'cancel');
      await invoke('prompt:reply', shell, { id: card.ask.id, choice }); return work;
    };
    check('R4: cancel keeps space and tabs', (await remove('cancel')).cancelled && tabs.has(tid) && spaces.of(P0).has(id));
    const moved = await remove('move:' + target);
    check('R4: moving removes the old tabs and opens them in the target space', moved.ok && !tabs.has(tid) && !spaces.of(P0).has(id) && tabs.listAll().spaces[target].tabs.some(t => t.url.includes('r4-space')));
    const registry = JSON.parse(require('node:fs').readFileSync(require('node:path').join(P0.dir, '..', '..', 'profiles.json')));
    check('R4: a deleted space queues only its tab archive for Trash, never the shared profile session (§85)', registry.trash.includes(`Profiles/${P0.id}/Deleted-space-${id}`) && !registry.trash.includes('Partitions/' + spaces.partitionFor(P0, id).slice(8)), registry.trash);
    for (const t of tabs.listAll().spaces[target].tabs) if (t.url.includes('r4-space')) tabs.close(t.id, { quiet: true });
    const fresh = await profiles.create({ name: 'R4 last space' }); await profiles.open(fresh.id);
    const BW = mainExports.windowOf(profiles.get(fresh.id)); await BW.shellReady;
    check('R4: the final space cannot be deleted', (await invoke('spaces:delete', BW.shellView.webContents, { name: 'home' })).error === 'bad-input');
    BW.win.close(); await until(() => BW.win.isDestroyed()); await profiles.remove(fresh.id); profiles.setLast(P0);
    const page = tabs.create({ url: base + '/?r4-web' });
    await until(() => !tabs.wcOf(page).isLoading());
    check('R4: web content cannot delete spaces or list commands', (await invoke('spaces:delete', tabs.wcOf(page), { name: target })).error === 'forbidden' && (await invoke('commands:menu', tabs.wcOf(page), {})).error === 'forbidden');
    const pw = tabs.wcOf(page), source = require('../reading-page').readingPage;
    await pw.executeJavaScript(`(() => { document.body.style.overflow='visible'; const p=document.createElement('p'); p.id='r4-dissolve'; p.textContent='Bonjour du navigateur'; p.style.cssText='position:fixed;top:20px;left:20px;color:#111;background:#fff;font:20px sans-serif'; document.body.append(p); window.r4OriginalNode=p.firstChild; p.onclick=()=>p.dataset.clicked='yes'; return true; })()`);
    const attached = pw.debugger.isAttached(); if (!attached) pw.debugger.attach();
    const media = value => pw.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
    const iso = code => pw.executeJavaScriptInIsolatedWorld(1009, [{ code }]);
    try {
      await media('no-preference');
      const animated = await iso(`(() => { (${source})('start'); const batch=(${source})('batch'); const row=batch.find(r=>r.text==='Bonjour du navigateur'); (${source})('apply',[{id:row.id,text:'Hello from the browser'}]); return !!document.querySelector('[data-dot-dissolve]'); })()`);
      check('R4: changed text has a dot overlay in isolated world', animated);
      check('R4: translation keeps the original node and handler', await pw.executeJavaScript(`document.getElementById('r4-dissolve').click(); document.getElementById('r4-dissolve').firstChild===r4OriginalNode && document.getElementById('r4-dissolve').dataset.clicked==='yes'`));
      await sleep(650);
      // The 600 ms cleanup is a setTimeout: a page in the hidden test window has its timers aligned to 1 s, so allow that.
      check('R4: overlays are removed after the 600 ms dissolve', !!await until(() => iso(`!document.querySelector('[data-dot-dissolve]') && CSS.highlights.get('dot-translate').size===0`), 1200));
      await iso(`(${source})('stop')`); await sleep(650);
      check('R4: Show original restores exact text', await pw.executeJavaScript(`r4OriginalNode.nodeValue==='Bonjour du navigateur'`));
      await media('reduce');
      const instant = await iso(`(() => { (${source})('start'); const row=(${source})('batch').find(r=>r.text==='Bonjour du navigateur'); (${source})('apply',[{id:row.id,text:'Hello again'}]); return !document.querySelector('[data-dot-dissolve]') && document.getElementById('r4-dissolve').textContent==='Hello again'; })()`);
      check('R4: reduced motion swaps instantly', instant); await iso(`(${source})('stop')`);
    } finally { await media(''); if (!attached) pw.debugger.detach(); }
    tabs.close(page, { quiet: true });
  } finally {
    settings.of(P0).set('ai', savedAI);
    await S(`closeCommands(); closeMenu(); closeList(); true`).catch(() => {});
    if (controls && tabs.has(controls)) tabs.close(controls, { quiet: true });
    if (oldActive && tabs.has(oldActive)) tabs.activate(oldActive);
  }
};
