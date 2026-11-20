// Authored hidden feedback acceptance; disposable config and loopback POST receiver only.
'use strict';
module.exports=async({S,check,until,tabs,loaded,P0,mainExports,invoke})=>{
  const {Menu}=require('electron'),F=require('../feedback'),owner=mainExports.windowOf(P0),shell=owner.shellView.webContents;
  const before=tabs.activeId(),oldEnv=process.env.DOT_RELEASE_CONFIG;let fixture,tab,IW;
  const shown=()=>S("!document.getElementById('feedbackOverlay').hidden");
  const ready=()=>S("!document.getElementById('feedbackOverlay').hidden&&document.getElementById('feedbackOverlay').dataset.ready==='true'");
  const closed=()=>until(async()=>!await shown()&&!owner.feedbackModal);
  try {
    delete process.env.DOT_RELEASE_CONFIG;mainExports.refreshTestMenu();
    check('feedback menu hidden without configuration',!Menu.getApplicationMenu().items.find(x=>x.label==='Help').submenu.items.some(x=>x.label==='Send feedback…'));
    fixture=await require('./release-fixture')();mainExports.refreshTestMenu();
    check('feedback menu shown when configured',Menu.getApplicationMenu().items.find(x=>x.label==='Help').submenu.items.some(x=>x.label==='Send feedback…'));
    F._setCapture(async()=>{const {nativeImage}=require('electron');return nativeImage.createFromBitmap(Buffer.alloc(800*500*4,200),{width:800,height:500});});
    tab=tabs.create({url:fixture.base+'/page'});tabs.activate(tab);await loaded(tab);
    await S("document.getElementById('commandButton').click();true");
    if(!await until(()=>S("commandRows.some(r=>r.c==='/feedback')")))throw Error('Feedback command did not become available');
    const opened=await S("closeCommands(false);run('/feedback')"),visible=opened?.ok&&await until(shown);
    check('feedback sheet opens from command',visible);
    if(!visible)throw Error('Feedback command did not open the sheet: '+(opened?.error||'not-visible'));
    if(!await until(ready))throw Error('Feedback preparation did not finish');
    check('feedback defaults show the thumbnail and no address',await S("document.getElementById('feedbackScreenshot').checked&&!document.getElementById('feedbackAddress').checked&&document.getElementById('feedbackThumb').src.startsWith('data:image/jpeg;base64,')"));
    check('nothing posts before Send',fixture.posts.length===0);
    check('feedback rejects renderer-owned image and URL',(await invoke('feedback:send',shell,{note:'fixture',screenshot:true,address:true,image:'forged',url:'https://forged.test'})).error==='bad-input');
    if(!await until(ready))throw Error('Feedback not ready to send');
    await S("document.getElementById('feedbackNote').value='Fixture feedback';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));document.getElementById('feedbackAddress').checked=true;document.getElementById('feedbackSend').click();true");
    const posted=await until(()=>fixture.posts.length===1);
    check('Send posts only selected fields',posted&&Object.keys(fixture.posts[0].body).sort().join(',')==='arch,image,note,os,url,version');
    if(!posted)throw Error('Send did not post feedback');
    const post=fixture.posts[0];check('Send uses main page and JPEG with feedback header',post.body.url===fixture.base+'/page'&&post.body.image.startsWith('/9j/')&&post.headers['x-dot-feedback']==='fixture-only'&&!post.headers.cookie);
    check('success closes feedback',await closed());
    fixture.fail(true);await F.open(owner);await until(shown);
    if(!await until(ready))throw Error('Feedback retry preparation did not finish');
    await S("document.getElementById('feedbackNote').value='Keep this note';document.getElementById('feedbackNote').dispatchEvent(new Event('input'));document.getElementById('feedbackSend').click();true");
    check('failed send retains note',await until(()=>S('document.getElementById("feedbackStatus").textContent===\"Couldn\'t send\"&&document.getElementById("feedbackNote").value===\"Keep this note\"')));
    shell.sendInputEvent({type:'keyDown',keyCode:'Escape'});shell.sendInputEvent({type:'keyUp',keyCode:'Escape'});check('Escape closes feedback',await closed());fixture.fail(false);
    await require('../incognito').open(P0);const Pi=require('../incognito').childOf(P0);IW=mainExports.windowOf(Pi);await IW.shellReady;
    const I=code=>IW.shellView.webContents.executeJavaScript(code);
    await F.open(IW);if(!await until(()=>I("!document.getElementById('feedbackOverlay').hidden&&document.getElementById('feedbackOverlay').dataset.ready==='true'")))throw Error('Private feedback preparation did not finish');
    check('private feedback hides screenshot and address',await I("document.getElementById('feedbackScreenshotRow').hidden&&document.getElementById('feedbackAddressRow').hidden"));
    const sent=await I("dot.feedback.send({note:'Private fixture',screenshot:true,address:true})");
    check('private sends strip image and URL',sent.ok&&Object.keys(fixture.posts.at(-1).body).sort().join(',')==='arch,note,os,version');
    check('feedback checks ran to the end',true);
  }finally{
    F._setCapture(null);
    await S('window.dotFeedback.close();true');
    if(IW&&!IW.win.isDestroyed())IW.win.close();
    if(tab&&tabs.has(tab))tabs.close(tab);if(tabs.has(before))tabs.activate(before);
    if(fixture)await fixture.close();if(oldEnv===undefined)delete process.env.DOT_RELEASE_CONFIG;else process.env.DOT_RELEASE_CONFIG=oldEnv;
    mainExports.refreshTestMenu();
  }
};
