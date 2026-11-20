// One hidden sheet capture with a disposable local page and main's actual masked preview.
'use strict';
module.exports=async({p,profile,tabs,loaded,until,fit,unfit,shoot,sleep,settle,owner})=>{
  const fixture=await require('./release-fixture')(),before=tabs.activeId(),shell=owner.shellView.webContents;
  let id;
  try{
    id=tabs.create({url:fixture.base+'/page'});tabs.activate(id);await loaded(id);
    await require('../feedback').open(owner);
    await until('feedback sheet and thumbnail ready',()=>shell.executeJavaScript("!document.getElementById('feedbackOverlay').hidden&&document.getElementById('feedbackOverlay').dataset.ready==='true'&&document.getElementById('feedbackThumb').src.startsWith('data:image/jpeg;base64,')"));
    await shell.executeJavaScript("document.getElementById('feedbackNote').value='The page stopped responding after I opened a new tab.';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));true");
    await fit(shell,owner.shellView.getBounds());await sleep(settle);await shoot(p+'feedback',[],{on:owner});
    if(fixture.posts.length)throw Error('Feedback capture submitted a request');
  }finally{
    await shell.executeJavaScript('window.dotFeedback.close();true');await until('feedback capture modal released',()=>!owner.feedbackModal&&!owner.overlayOpen);
    await unfit(shell);if(id&&tabs.has(id))tabs.close(id);if(tabs.has(before))tabs.activate(before);await fixture.close();
  }
};
