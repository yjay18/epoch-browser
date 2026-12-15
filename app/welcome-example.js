// Bundled tour page, isolated offline protocol and transient tab lifetime. Never an owner site style or model call.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const records = new WeakMap(), DIR = path.join(__dirname, 'pages', 'tour-example');
const restyleCSS = fs.readFileSync(path.join(DIR, 'restyled.css'), 'utf8');
const files = new Map(['article.html', 'plain.css'].map(name => [name, fs.readFileSync(path.join(DIR, name))]));
const CSP = "default-src 'none'; style-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
function response(base, request) {
  const name = request.url.startsWith(base) ? request.url.slice(base.length) : '';
  const body = files.get(name);
  return new Response(body || '', { status: body ? 200 : 403, headers: { 'Content-Type': name.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' } });
}
function release(s) {
  if (!s.session || s.released) return;
  s.released = true;
  for (const scheme of ['http','https']) { try { s.session.protocol.unhandle(scheme); } catch {} }
  require('./temp-tabs').wipe(s.session);
}
function begin(W) {
  end(W);
  const s = { origin:W.tabs.activeId(), settings:new Set(), id:null, demo:null };
  records.set(W,s); return s;
}
function current(W) { return records.get(W); }
function focusShell(W) { if (W.welcomeModal) W.shellView.webContents.focus(); }
async function removeStyles(d, wc) {
  const keys = [...d.styles]; d.styles.clear();
  await Promise.all(keys.map(key => wc && !wc.isDestroyed() ? wc.removeInsertedCSS(key).catch(()=>{}) : null));
}
function leave(W, restore = true) {
  const s=current(W), d=s?.demo; if (!d) return;
  s.demo=null; s.id=null; d.closed=true; d.generation++;
  clearTimeout(d.timer); clearTimeout(d.finishTimer);
  const wc=d.id!=null && W.tabs.wcOf(d.id);
  removeStyles(d,wc);
  if(wc && !wc.isDestroyed()) wc.once('destroyed',()=>release(d));
  else Promise.resolve(d.setup).then(()=>release(d),()=>release(d));
  if(restore && W.tabs.has(s.origin)) { W.tabs.activate(s.origin); focusShell(W); }
  if(d.id!=null && W.tabs.has(d.id)) W.tabs.close(d.id,{quiet:true});
}
function end(W, restore = true) {
  const s=current(W); if(!s) return;
  if(restore && W.tabs.has(s.origin)) { W.tabs.activate(s.origin); focusShell(W); }
  leave(W,false); records.delete(W);
  for(const id of s.settings) if(W.tabs.has(id)) W.tabs.close(id,{quiet:true});
}
async function page(W, route, navigate) {
  const s=current(W); if(!s) return {ok:false,error:'cancelled'};
  const d=s.demo ||= {id:null,session:null,styles:new Set(),generation:0,route:null,phase:'plain',closed:false};
  if(!d.setup) d.setup=(async()=>{
    // No server or bearer token: this allowlist exists only in this disposable session.
    d.base='http://127.0.0.1/epoch-tour/'; d.url=d.base+'article.html';
    d.session=require('./temp-tabs').session(W.profile);
    await d.session.protocol.handle('http',request=>response(d.base,request));
    await d.session.protocol.handle('https',()=>new Response('',{status:403}));
  })();
  if(navigate || route!==d.route) {
    d.generation++; d.route=route; d.phase='plain'; d.started=false;
    clearTimeout(d.timer); clearTimeout(d.finishTimer);
    // Back must drain an insertion already in flight before exposing the plain step.
    d.reset=Promise.resolve(d.insertion).then(()=>removeStyles(d,d.id!=null && W.tabs.wcOf(d.id)));
  }
  const generation=d.generation, valid=()=>current(W)===s && s.demo===d && !d.closed && generation===d.generation;
  await d.setup; await d.reset;
  if(!valid()) { if(d.closed) release(d); return {ok:false,error:'cancelled'}; }
  if(d.id==null || !W.tabs.has(d.id)) s.id=d.id=W.tabs.create({url:d.url,temporary:d.session,activate:false,tour:true,gate:url=>url===d.url});
  if(navigate) { W.tabs.activate(d.id); focusShell(W); }
  const wc=W.tabs.wcOf(d.id);
  if(!wc || wc.isDestroyed() || wc.isLoading() || wc.getURL()!==d.url) return {ok:true,ready:false,phase:d.phase};
  if(!await wc.executeJavaScript("document.readyState === 'complete'")) return {ok:true,ready:false,phase:d.phase};
  if(!valid()) return {ok:false,error:'cancelled'};
  if(route==='restyle' && !d.started) {
    d.started=true;
    d.timer=setTimeout(()=>d.insertion=(async()=>{
      if(!valid() || wc.isDestroyed() || wc.getURL()!==d.url || !require('./settings-store').aiOn()) return;
      const key=await wc.insertCSS(restyleCSS,{cssOrigin:'user'}).catch(()=>null);
      if(!key) return;
      d.styles.add(key);
      if(!valid()) { d.styles.delete(key); if(!wc.isDestroyed()) await wc.removeInsertedCSS(key).catch(()=>{}); return; }
      d.phase='styling';
      // The shipped transition is 300 ms. Publish completion only after it has ended.
      d.finishTimer=setTimeout(async()=>{
        if(!valid() || wc.isDestroyed()) return;
        // Hidden renderers can defer frames. Finish only this immutable example's transitions.
        await wc.executeJavaScript("document.getAnimations().forEach(animation => animation.finish()); true").catch(()=>{});
        if(valid()) d.phase='restyled';
      },350);
    })(),900);
  }
  return {ok:true,ready:true,phase:d.phase};
}
module.exports = { begin, end, current, page, leave, response, restyleCSS };
