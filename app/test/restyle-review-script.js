// Scripted review responses for hidden loopback providers; never used by the product.
'use strict';
const isReview = body => String(body.messages?.[0]?.content || '').includes('Critique and revise a live page restyle');
// The chat-completions edge sends a text-only review as a string, and joins every text block (evidence JSON first) when images follow.
const evidenceOf = body => { const c = body.messages.at(-1).content; return JSON.parse((typeof c === 'string' ? c : c.find(b => b.type === 'text').text).split('\n')[0]); };
function send(res, review) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(review) }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
}
function respond(body, res) {
  if (!isReview(body)) return false;
  const evidence = evidenceOf(body);
  // Legacy fixtures keep their intended CSS while making body text readable on dark backgrounds.
  send(res, evidence.audit.ok ? { critique: 'All rubric items pass.', done: true } : { critique: 'Repair the sampled text contrast.', done: false, css: evidence.currentCSS + (evidence.currentCSS.includes('.ad{') ? '.ad{display:block}' : evidence.currentCSS.includes('p{color:orange}') ? 'p{color:#111}' : 'body{color:#fafafa}button{color:#111;background:#eee}') });
  return true;
}
module.exports = { isReview, evidenceOf, send, respond };
