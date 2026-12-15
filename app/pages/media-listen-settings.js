// Listen lane owns only this settings registry slot. No keys or capture in Settings.
'use strict';
EpochMediaSettings.register('media-listen',(container,{settings,save})=>{
 const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};container.replaceChildren(el('h3','Captions and meeting notes'));
 const controls=el('div');controls.className='media-controls';container.append(controls);
 const langs=[['en','English'],['es','Spanish'],['fr','French'],['de','German'],['it','Italian'],['pt','Portuguese'],['ga','Irish'],['ar','Arabic'],['hi','Hindi'],['ja','Japanese'],['zh','Chinese'],['ko','Korean']];
 for(const [key,label,choices]of [['captionsLanguage','Caption language',[['auto','Auto'],...langs]],['translateTo','Translate captions to',[['','Off'],...langs]]]){
  const row=el('label',label),select=el('select');select.className='field';select.id=key;select.setAttribute('aria-label',label);
  if(!choices.some(([v])=>v===settings[key]))choices.push([settings[key],settings[key]]);
  for(const [v,label]of choices){const option=el('option',label);option.value=v;select.append(option);}select.value=settings[key];select.onchange=()=>save({[key]:select.value});row.append(select);controls.append(row);
 }
 const siteRow=el('label','Epoch style for site captions'),site=el('input');site.type='checkbox';site.className='switch';site.setAttribute('role','switch');site.checked=settings.siteCaptions;site.id='siteCaptions';site.onchange=()=>save({siteCaptions:site.checked});siteRow.className='switch-row';siteRow.append(site);container.append(siteRow);
 const row=el('label','Save meeting transcripts'),toggle=el('input');toggle.type='checkbox';toggle.className='switch';toggle.setAttribute('role','switch');toggle.checked=settings.notesSaveTranscript;toggle.id='notesSaveTranscript';toggle.onchange=()=>save({notesSaveTranscript:toggle.checked});row.className='switch-row';row.append(toggle);container.append(row);
});
