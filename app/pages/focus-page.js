'use strict';
const at=Number(new URLSearchParams(location.search).get('until'));
if(Number.isFinite(at)&&at>0)document.getElementById('until').textContent='Back at '+new Date(at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hour12:false});
