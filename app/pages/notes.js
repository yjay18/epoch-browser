// Model and transcript content always render as text, never HTML.
'use strict';
(() => {
 const api=window.dotNotes,$=id=>document.getElementById(id),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(text,fn)=>{const n=el('button',text,'btn');n.type='button';n.onclick=fn;return n;};let selected;
 async function show(id){selected=id;const r=await api.get(id);if(selected!==id)return;if(!r.ok){$('notesStatus').textContent='Note unavailable';return;}
  const n=r.note,view=$('noteView');view.hidden=false;view.replaceChildren(el('h2',n.title),el('p',new Date(n.date).toLocaleString()+' · '+n.host+' · '+Math.round(n.duration/60000)+' min','sub'));
  if(n.incomplete)view.append(el('p','Automatic summary unavailable. Captured excerpts are shown below.','sub'));
  const actions=el('div',undefined,'actions');actions.append(button('Copy as Markdown',()=>api.copy(r.markdown).then(()=>{$('notesStatus').textContent='Copied';})),button('Delete',async()=>{const result=await api.remove(n.id);if(result.ok){view.hidden=true;selected=null;load();}}));
  if(n.actionItems.length)actions.append(button('Add action items to a checklist widget',async()=>{const result=await api.checklist(n.id);$('notesStatus').textContent=result.ok?'Added to dashboard':result.message||'Could not add checklist';}));view.append(actions);
  for(const [title,rows]of [['Summary',n.summary],['Decisions',n.decisions],['Action items',n.actionItems.map(a=>a.text+(a.owner?' · '+a.owner:'')+(a.date?' · '+a.date:''))],['Open questions',n.openQuestions]]){const section=el('section');section.append(el('h3',title));if(rows.length){const list=el('ul');rows.forEach(row=>list.append(el('li',row)));section.append(list);}else section.append(el('p','None stated.','sub'));view.append(section);}
  if(n.transcript){const details=el('details'),summary=el('summary','Transcript'),text=el('pre',n.transcript);details.append(summary,text);view.append(details);}
 }
 async function load(){const r=await api.list();if(!r.ok){$('notesStatus').textContent=r.message||'Notes unavailable';return;}$('noteList').replaceChildren(...r.notes.map(n=>{const b=button(n.title,()=>show(n.id));b.dataset.id=n.id;return b;}));if(!r.notes.length)$('notesStatus').textContent='No meeting notes yet';if(r.selected&&r.notes.some(n=>n.id===r.selected))show(r.selected);}
 api.onChange(load);load();
})();
