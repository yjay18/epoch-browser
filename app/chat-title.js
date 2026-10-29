// Request-only chat titles: never part of the pinned prompt or retained transcript.
'use strict';
const INSTRUCTION = 'After your answer, on its own last line, write a 2–6 word sentence-case title for this conversation as <dot-title>…</dot-title>.';
const wanted = chat => chat.autoTitle === true && !chat.renamed && [0, 2].includes(chat.messages.filter(m => m.role === 'assistant').length);

function append(messages, anthropic) {
  const out = messages.map(m => ({ ...m }));
  const user = out.findLast(m => m.role === 'user');
  if (!user) return out;
  if (anthropic || Array.isArray(user.content)) user.content = [
    ...(typeof user.content === 'string' ? [{ type: 'text', text: user.content }] : user.content),
    { type: 'text', text: INSTRUCTION }
  ];
  else user.content += '\n\n' + INSTRUCTION;
  return out;
}

function clean(text) {
  let title = text.replace(/\s+/g, ' ').trim().replace(/^[\p{Quotation_Mark}`]+|[\p{P}\s]+$/gu, '').trim();
  if (title.split(/\s+/).length < 2 || title.split(/\s+/).length > 6) return '';
  title = title.toLowerCase().replace(/\p{L}/u, c => c.toUpperCase());
  return Array.from(title).slice(0, 60).join('').trim().replace(/[\p{P}\s]+$/gu, '');
}

function filter() {
  let pending = '', hidden = false, lineStart = true, ownLine = false;
  return {
    feed(chunk) {
      pending += chunk;
      if (hidden) return '';
      const match = /<\/?dot-title/i.exec(pending);
      let end = pending.length;
      if (match) { end = match.index; hidden = true; }
      else {
        for (let n = 1; n <= Math.min(pending.length, 11); n++) {
          const tail = pending.slice(-n).toLowerCase();
          if ('<dot-title'.startsWith(tail) || '</dot-title'.startsWith(tail)) end = Math.min(end, pending.length - n);
        }
      }
      const text = pending.slice(0, end).replace(/\s+$/, '');
      if (hidden) ownLine = (lineStart && !text) || /\r?\n\s*$/.test(pending.slice(0, end));
      pending = pending.slice(text.length);
      if (text) lineStart = /\n\s*$/.test(text);
      return text;
    },
    finish() {
      const match = hidden && ownLine && /^\s*<dot-title>([^<>\r\n]+)<\/dot-title>\s*$/.exec(pending);
      const title = match ? clean(match[1]) : '';
      const tail = pending.trim().toLowerCase();
      const partial = tail && ['<dot-title', '</dot-title'].some(tag => tag.startsWith(tail));
      const text = hidden || partial ? '' : pending;
      pending = '';
      return { text, title };
    }
  };
}
module.exports = { INSTRUCTION, wanted, append, clean, filter };
