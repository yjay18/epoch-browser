'use strict';
for (const op of ['back', 'reload', 'open']) document.getElementById(op).onclick = () => window.dotSiteApp.action(op);
window.dotSiteApp.onState(s => { document.getElementById('host').textContent = s.host; document.getElementById('back').disabled = !s.back; document.title = s.name; });
