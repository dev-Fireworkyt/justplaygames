'use strict';
// Tiny, safe formatter carried over from coolminigames: **bold**, *italic*, [text](https://link).
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function richText(src) {
  let s = esc(src);
  s = s.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,500})\)/g, (m, t, u) => `<a href="${u}" target="_blank" rel="noopener nofollow ugc">${t}</a>`);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  return s.replace(/\r?\n/g, '<br>');
}

module.exports = { esc, richText };
