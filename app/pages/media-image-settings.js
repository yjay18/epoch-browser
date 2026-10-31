// Image lane owns only this registry slot; model/key controls remain in the foundation.
'use strict';
DotMediaSettings.register('media-image', (container, { settings, capabilities, save }) => {
  container.replaceChildren();
  const heading = document.createElement('h3'); heading.textContent = 'Images';
  const label = document.createElement('label'); label.className = 'switch-row';
  const text = document.createElement('span'); text.textContent = 'Describe images without alt text for VoiceOver';
  const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.className = 'switch'; toggle.setAttribute('role', 'switch'); toggle.checked = settings.describeMissingAlt === true;
  toggle.onchange = () => save({ describeMissingAlt: toggle.checked }); label.append(text, toggle);
  const note = document.createElement('p'); note.className = 'sub'; note.textContent = 'Off by default. Run “Describe images on this page” when needed. Private pages are never sent.';
  const art = document.createElement('button'); art.type = 'button'; art.className = 'btn'; art.textContent = 'Make art'; art.onclick = () => window.dotInternal.imageArt();
  const key = document.createElement('p'); key.className = 'sub'; key.textContent = capabilities?.imageGen ? 'Art and AI edits use your OpenAI key · estimates shown before each request' : 'Add an OpenAI key in Settings › AI';
  container.append(heading, label, note, art, key);
  const looks = document.getElementById('makeArt'); if (looks) looks.onclick = art.onclick;
});
