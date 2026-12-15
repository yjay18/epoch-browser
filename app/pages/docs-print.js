// The same inert Markdown renderer; only validated local asset data gets an image element.
'use strict';
window.decodeNoteImage = async source => {
  const image = new Image(); image.src = source; await image.decode();
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40 * 1024 * 1024) throw Error('Invalid image');
  const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas.toDataURL('image/png');
};
window.renderNote = async ({ title, markdown, images }) => {
  document.querySelector('#title').textContent = title;
  const body = document.querySelector('#body'), pending = [], model = window.EpochDocsBlocks.parse(markdown);
  let blocks = [];
  const flush = trailing => { if (blocks.length) body.append(window.EpochChatMarkdown.render(window.EpochDocsBlocks.serialize({ blocks, trailing }), { notesSyntax: window.EpochNotesSyntax })); blocks = []; };
  body.replaceChildren();
  for (const b of model.blocks) {
    const id = b.type === 'image' && /^(?:epoch|dot)-asset:/.test(b.text) && b.text.replace(/^(?:epoch|dot)-asset:/, '');
    if (id && images[id]) {
      flush(b.before || '');
      const img = document.createElement('img'); img.alt = ''; img.src = images[id]; body.append(img); pending.push(img.decode().catch(() => {}));
    } else blocks.push(b);
  }
  flush(model.trailing);
  for (const link of body.querySelectorAll('[data-note-title]')) { link.textContent = link.dataset.noteTitle; link.removeAttribute('role'); link.removeAttribute('tabindex'); link.removeAttribute('data-note-title'); }
  await Promise.all(pending); await document.fonts.ready; return true;
};
