'use strict';
// Auto-fallback thumbnail: a glossy 2007-style tile with the game's initials and format pill.
const { esc } = require('./text');

const PALETTES = {
  flash: ['#ffb36b', '#e8591a', '#a8340b'], html5: ['#7fc0f2', '#2f7fcb', '#1b4f94'], web: ['#9ce8d6', '#1a8a7d', '#0f5c53'],
  rom: ['#d6a7ff', '#8a3fd1', '#5b2192'], dos: ['#c9d3df', '#5c6f86', '#2e3d50'], scratch: ['#ffd27a', '#f0a313', '#a86b05'],
};

function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

function fallbackThumb(game) {
  const [a, b, c] = PALETTES[game.format] || PALETTES.html5;
  const initials = String(game.title || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
  const badge = { flash: 'FLASH', html5: 'HTML5', web: 'WEB', rom: 'RETRO', dos: 'DOS', scratch: 'SCRATCH' }[game.format] || 'GAME';
  const h = hash(game.slug);
  const bx = 40 + (h % 200), by = 30 + (h % 90);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">
<defs>
 <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>
 <linearGradient id="gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".49" stop-color="#fff" stop-opacity=".18"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
 <radialGradient id="orb" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".5" stop-color="${a}"/><stop offset="1" stop-color="${c}"/></radialGradient>
 <linearGradient id="pill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".49" stop-color="#eef3f9"/><stop offset=".5" stop-color="#d4deea"/><stop offset="1" stop-color="#e6edf5"/></linearGradient>
</defs>
<rect width="320" height="200" fill="url(#bg)"/>
<circle cx="${bx}" cy="${by}" r="46" fill="#fff" fill-opacity=".12"/><circle cx="${300 - (h % 80)}" cy="${150 - (h % 40)}" r="70" fill="#fff" fill-opacity=".09"/>
<path d="M-20 150 C 80 110, 200 190, 340 120 L340 200 L-20 200Z" fill="#fff" fill-opacity=".12"/>
<circle cx="160" cy="92" r="52" fill="url(#orb)" stroke="${c}" stroke-width="2"/>
<ellipse cx="148" cy="66" rx="34" ry="18" fill="#fff" fill-opacity=".55"/>
<text x="160" y="108" text-anchor="middle" font-family="Segoe UI, Tahoma, Verdana, sans-serif" font-weight="700" font-size="44" fill="#fff" stroke="${c}" stroke-width="1.5" paint-order="stroke">${esc(initials)}</text>
<rect x="8" y="166" width="304" height="26" rx="4" fill="#000" fill-opacity=".35"/>
<text x="16" y="184" font-family="Segoe UI, Tahoma, Verdana, sans-serif" font-size="13" font-weight="700" fill="#fff">${esc(String(game.title).slice(0, 34))}</text>
<rect x="${312 - badge.length * 8 - 14}" y="10" width="${badge.length * 8 + 14}" height="18" rx="9" fill="url(#pill)" stroke="#5c6f86"/>
<text x="${312 - (badge.length * 8 + 14) / 2}" y="23" text-anchor="middle" font-family="Segoe UI, Tahoma, sans-serif" font-size="10" font-weight="700" fill="#1e1e1e">${badge}</text>
<rect width="320" height="100" fill="url(#gl)"/>
</svg>`;
}

module.exports = { fallbackThumb };
