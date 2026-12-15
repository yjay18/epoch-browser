'use strict';
for (const op of ['back', 'reload', 'open']) document.getElementById(op).onclick = () => window.epochSiteApp.action(op);
window.epochSiteApp.onState(s => { document.getElementById('host').textContent = s.host; document.getElementById('back').disabled = !s.back; document.title = s.name; });
