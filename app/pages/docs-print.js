// The same inert Markdown renderer; only validated local asset data gets an image element.
'use strict';
window.renderNote = async ({ title, markdown, images }) => {
  document.querySelector('#title').textContent = title;
  const body = document.querySelector('#body'), pending = [];
  for (const b of window.DotDocsBlocks.parse(markdown).blocks) {
    const id = b.type === 'image' && b.text.slice(10);
    if (id && images[id]) {
      const img = document.createElement('img'); img.alt = ''; img.src = images[id]; body.append(img); pending.push(img.decode().catch(() => {}));
    } else body.append(window.DotChatMarkdown.render(window.DotDocsBlocks.format(b)));
  }
  await Promise.all(pending); await document.fonts.ready; return true;
};
