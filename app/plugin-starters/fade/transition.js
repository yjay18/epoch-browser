let started=false;
epochPlugin.onContext(c=>{if(started)return;started=true;const d=Math.min(10,Math.max(.1,c.settings.duration||.1))*1000;document.querySelector('p').textContent=c.to||'';document.body.animate([{opacity:1},{opacity:0}],{duration:d,fill:'forwards'}).finished.then(()=>epochPlugin.done());});
epochPlugin.ready();
