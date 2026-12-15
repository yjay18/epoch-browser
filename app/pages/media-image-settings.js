// Image lane owns only this registry slot; model/key controls remain in the foundation.
'use strict';
EpochMediaSettings.register('media-image', (container, { settings, capabilities, save }) => {
  container.replaceChildren();
  const label = document.createElement('label'); label.className = 'switch-row';
  const text = document.createElement('span'); text.textContent = 'Describe images without alt text for VoiceOver';
  const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.className = 'switch'; toggle.setAttribute('role', 'switch'); toggle.checked = settings.describeMissingAlt === true;
  toggle.onchange = () => save({ describeMissingAlt: toggle.checked }); label.append(text, toggle);
  const art = document.createElement('button'); art.type = 'button'; art.className = 'btn'; art.textContent = 'Make art'; art.onclick = () => window.epochInternal.imageArt();
  const row = document.createElement('div'); row.className = 'media-art-row'; const name = document.createElement('span'); name.textContent = 'Make art'; row.append(name, art);
  container.append(label, row);
  const looks = document.getElementById('makeArt'); if (looks) looks.onclick = art.onclick;
});
