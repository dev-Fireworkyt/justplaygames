// Shared UI helpers: routing links, glossy icons, tiles, stars, pills, toasts, dialogs.
import { STATIC, esc } from './api.js';
export { esc };

/** Internal link: history paths on the server, hash routes on GitHub Pages. */
export const L = path => (STATIC ? '#' + (path.startsWith('/') ? path : '/' + path) : (path.startsWith('/') ? path.slice(1) || './' : path));
/** Asset URL from the API: strip the leading slash so <base href> applies (works under /repo/ on Pages). */
export const A = u => (!u ? u : /^(data:|blob:|https?:)/.test(u) ? u : u.replace(/^\//, ''));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

/* ---------- glossy layered SVG icons (gradient fill + dark outline + white highlight) ---------- */
const G = (id, a, b, c) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".49" stop-color="${b}"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
let iconSeq = 0;
const ICONS = {
  play: k => `<defs>${G(k, '#c9f5a0', '#68c938', '#3fa424')}</defs><circle cx="8" cy="8" r="6.6" fill="url(#${k})" stroke="#1d5f0e" stroke-width=".9"/><path d="M6.4 4.8l4.4 3.2-4.4 3.2z" fill="#fff" stroke="#1d5f0e" stroke-width=".5"/><ellipse cx="8" cy="4.6" rx="4.4" ry="2" fill="#fff" opacity=".5"/>`,
  reload: k => `<defs>${G(k, '#c9f5a0', '#68c938', '#2e8b17')}</defs><circle cx="8" cy="8" r="6.7" fill="url(#${k})" stroke="#1d5f0e" stroke-width=".8"/><path d="M11.3 6.1A3.8 3.8 0 0 0 4.6 6M4.7 9.9A3.8 3.8 0 0 0 11.4 10" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/><path d="M12.4 3.9v3.4H9zM3.6 12.1V8.7H7z" fill="#fff"/>`,
  newtab: k => `<defs>${G(k, '#ffffff', '#eef3f9', '#d4deea')}${G(k + 'b', '#7fc0f2', '#2f7fcb', '#1b4f94')}</defs><rect x="1.5" y="3.5" width="11" height="11" rx="1" fill="url(#${k})" stroke="#5c6f86" stroke-width=".8"/><rect x="1.5" y="3.5" width="11" height="2.5" fill="url(#${k}b)" stroke="#1b4f94" stroke-width=".6"/><path d="M8 1.5h6.5V8" fill="none" stroke="#0d2c55" stroke-width="2.6"/><path d="M8 1.5h6.5V8M14.3 1.7L7.5 8.5" fill="none" stroke="#7cc3f6" stroke-width="1.4"/>`,
  theater: k => `<defs>${G(k, '#bfe6ff', '#3c99dc', '#1e5799')}</defs><rect x="1" y="3" width="14" height="10" rx="1.5" fill="url(#${k})" stroke="#0f3566" stroke-width=".9"/><rect x="3" y="5" width="10" height="6" fill="#0b1e33" stroke="#fff" stroke-width=".6"/><path d="M2 4h12" stroke="#fff" stroke-opacity=".7"/>`,
  fullscreen: k => `<defs>${G(k, '#ffffff', '#e8edf4', '#c2ccd8')}</defs><rect x="1.5" y="1.5" width="13" height="13" rx="1.5" fill="url(#${k})" stroke="#4a5c70" stroke-width=".9"/><path d="M3.5 6.5v-3h3M12.5 6.5v-3h-3M3.5 9.5v3h3M12.5 9.5v3h-3" fill="none" stroke="#1e5799" stroke-width="1.6"/>`,
  heart: k => `<defs>${G(k, '#ffc4bc', '#e04343', '#b82424')}</defs><path d="M8 14S1.5 10 1.5 5.6A3.3 3.3 0 0 1 8 4.2a3.3 3.3 0 0 1 6.5 1.4C14.5 10 8 14 8 14z" fill="url(#${k})" stroke="#7f1f18" stroke-width=".9"/><ellipse cx="5" cy="5" rx="1.8" ry="1.1" fill="#fff" opacity=".75"/>`,
  heartOff: k => `<defs>${G(k, '#ffffff', '#e8edf4', '#c2ccd8')}</defs><path d="M8 14S1.5 10 1.5 5.6A3.3 3.3 0 0 1 8 4.2a3.3 3.3 0 0 1 6.5 1.4C14.5 10 8 14 8 14z" fill="url(#${k})" stroke="#6d7f95" stroke-width=".9"/><ellipse cx="5" cy="5" rx="1.8" ry="1.1" fill="#fff" opacity=".9"/>`,
  menu: k => `<defs>${G(k, '#ffffff', '#e8edf4', '#c2ccd8')}</defs>${[3, 7, 11].map(y => `<rect x="2" y="${y}" width="12" height="2.6" rx="1.2" fill="url(#${k})" stroke="#2e3d50" stroke-width=".8"/>`).join('')}`,
  gear: k => `<defs><radialGradient id="${k}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#b7c3d1"/><stop offset="1" stop-color="#5c6f86"/></radialGradient></defs><path d="M8 1.5l1.2 1.6 2-.5.4 2 1.9.8-.8 1.9 1 1.7-1.8 1.1.1 2-2 .2-.9 1.8L8 13.4l-1.7.9-.9-1.8-2-.2.1-2L1.7 9.2l1-1.7-.8-1.9 1.9-.8.4-2 2 .5z" fill="url(#${k})" stroke="#2e3d50" stroke-width=".7"/><circle cx="8" cy="8" r="2.2" fill="#fff" stroke="#2e3d50" stroke-width=".7"/>`,
  user: k => `<defs>${G(k, '#bfe6ff', '#3c99dc', '#1e5799')}</defs><circle cx="8" cy="5" r="3" fill="url(#${k})" stroke="#0f3566" stroke-width=".8"/><path d="M2.5 14.5c0-3.5 2.5-5 5.5-5s5.5 1.5 5.5 5z" fill="url(#${k})" stroke="#0f3566" stroke-width=".8"/><ellipse cx="7" cy="3.8" rx="1.4" ry=".8" fill="#fff" opacity=".8"/>`,
  trash: k => `<defs>${G(k, '#ffffff', '#d6dde7', '#a9b6c6')}</defs><rect x="3.5" y="4.5" width="9" height="10" rx="1" fill="url(#${k})" stroke="#4a5c70" stroke-width=".8"/><rect x="2.5" y="2.5" width="11" height="2" rx=".8" fill="#e04343" stroke="#7f1f18" stroke-width=".7"/><path d="M6 6.5v6M8 6.5v6M10 6.5v6" stroke="#4a5c70" stroke-width=".8"/>`,
  edit: k => `<defs>${G(k, '#fff7b5', '#ffd23c', '#f0a313')}</defs><path d="M2 14l1-4 8-8 3 3-8 8z" fill="url(#${k})" stroke="#8a5f0c" stroke-width=".8"/><path d="M2 14l1-4 3 3z" fill="#f4dcb0" stroke="#8a5f0c" stroke-width=".6"/><path d="M10 3l3 3" stroke="#e04343" stroke-width="1.6"/>`,
  upload: k => `<defs>${G(k, '#c9f5a0', '#68c938', '#3fa424')}</defs><path d="M8 1.5l5 5.5H10v4.5H6V7H3z" fill="url(#${k})" stroke="#1d5f0e" stroke-width=".9" stroke-linejoin="round"/><rect x="2" y="12.5" width="12" height="2" rx=".8" fill="#5c6f86" stroke="#2e3d50" stroke-width=".6"/>`,
  key: k => `<defs>${G(k, '#fff7b5', '#ffd23c', '#c98a06')}</defs><circle cx="5" cy="8" r="3.4" fill="url(#${k})" stroke="#8a5f0c" stroke-width=".9"/><circle cx="4.4" cy="8" r="1" fill="#fff" stroke="#8a5f0c" stroke-width=".6"/><path d="M8 7h6.5v2H13v2h-1.6V9H8z" fill="url(#${k})" stroke="#8a5f0c" stroke-width=".7"/>`,
  shield: k => `<defs>${G(k, '#bfe6ff', '#3c99dc', '#1e5799')}</defs><path d="M8 1.5l5.5 2v4c0 3.5-2.5 6-5.5 7-3-1-5.5-3.5-5.5-7v-4z" fill="url(#${k})" stroke="#0f3566" stroke-width=".9"/><path d="M5.2 8l2 2 3.6-4" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`,
  mute: k => `<defs>${G(k, '#ffffff', '#e8edf4', '#c2ccd8')}</defs><path d="M2 6h3l4-3.5v11L5 10H2z" fill="url(#${k})" stroke="#2e3d50" stroke-width=".8"/><path d="M11 5.5l4 5M15 5.5l-4 5" stroke="#e04343" stroke-width="1.8" stroke-linecap="round"/>`,
  sound: k => `<defs>${G(k, '#ffffff', '#e8edf4', '#c2ccd8')}</defs><path d="M2 6h3l4-3.5v11L5 10H2z" fill="url(#${k})" stroke="#2e3d50" stroke-width=".8"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.6a6 6 0 0 1 0 8.8" fill="none" stroke="#1e5799" stroke-width="1.4" stroke-linecap="round"/>`,
  back: k => `<defs><radialGradient id="${k}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#bfe6ff"/><stop offset=".5" stop-color="#3c99dc"/><stop offset="1" stop-color="#1e5799"/></radialGradient></defs><circle cx="8" cy="8" r="6.7" fill="url(#${k})" stroke="#0f3566" stroke-width=".8"/><path d="M9.5 4.5L6 8l3.5 3.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  controller: k => `<defs>${G(k, '#e6c9ff', '#9a5ad6', '#6a2fa6')}</defs><path d="M3 5h10a2.5 2.5 0 0 1 2.4 3l-.7 3.5a1.6 1.6 0 0 1-2.8.6L10.5 10h-5l-1.4 2.1a1.6 1.6 0 0 1-2.8-.6L.6 8A2.5 2.5 0 0 1 3 5z" fill="url(#${k})" stroke="#4a1880" stroke-width=".8"/><path d="M4 7v2.4M2.8 8.2h2.4" stroke="#fff" stroke-width="1.1"/><circle cx="11" cy="7.4" r=".8" fill="#fff"/><circle cx="12.6" cy="8.8" r=".8" fill="#fff"/>`,
};
export function icon(name, size = 16) {
  const k = 'gi' + (++iconSeq);
  return `<svg class="jpg-svgicon" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${ICONS[name](k)}</svg>`;
}

/* ---------- pills, stars, tiles ---------- */
const PILL = { flash: 'FLASH', html5: 'HTML5', web: 'WEB', rom: 'RETRO', dos: 'DOS', scratch: 'SCRATCH' };
export const pill = f => `<span class="jpg-pill jpg-pill--${esc(f)}">${PILL[f] || esc(String(f).toUpperCase())}</span>`;
export const newPill = () => '<span class="jpg-pill jpg-pill--new">NEW!</span>';
export function engineSuffix(g) { return g.engine && !['web'].includes(g.engine) ? `<span class="jpg-pill jpg-pill--engine">${esc(g.engine.toUpperCase())}</span>` : ''; }

export function stars(avg = 0, count = null) {
  let s = '<span class="jpg-stars" role="img" aria-label="' + (count ? `${avg} out of 5 stars from ${count} ratings` : 'Not rated yet') + '">';
  for (let i = 1; i <= 5; i++) s += `<span class="jpg-star ${avg >= i - 0.25 ? 'is-on' : avg >= i - 0.75 ? 'is-half' : ''}"></span>`;
  return s + '</span>';
}

export const fmtNum = n => Number(n || 0).toLocaleString();
export function timeAgo(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!isFinite(s)) return '';
  if (s < 60) return 'just now';
  const units = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [604800, 'week'], [2629800, 'month'], [31557600, 'year']];
  let u = units[0];
  for (const x of units) if (s >= x[0]) u = x;
  const n = Math.floor(s / u[0]);
  return `${n} ${u[1]}${n > 1 ? 's' : ''} ago`;
}

export function tile(g, { fresh = false } = {}) {
  return `<a class="jpg-tile${fresh ? ' is-fresh' : ''}" href="${L('/game/' + g.slug)}" data-link data-slug="${esc(g.slug)}" title="${esc(g.title)}">
    <span class="jpg-tile__thumb"><span class="jpg-tile__pills">${pill(g.format)}${g.is_new ? newPill() : ''}${engineSuffix(g)}</span>
      <img src="${esc(A(g.thumbnail_url))}" alt="" loading="lazy" decoding="async"></span>
    <span class="jpg-tile__title">${esc(g.title)}</span>
    <span class="jpg-tile__meta">${stars(g.rating?.average || 0, g.rating?.count)}<span data-plays="${esc(g.slug)}">${fmtNum(g.plays)} plays</span></span>
  </a>`;
}
export const grid = (games, empty = 'No games here yet.') => games.length ? `<div class="jpg-grid">${games.map(g => tile(g)).join('')}</div>` : `<div class="jpg-empty">${esc(empty)}</div>`;

/* ---------- callouts ---------- */
export function callout(kind, title, text, extra = '') {
  const glyph = { info: 'i', ok: '✓', warn: '!', error: '×' }[kind];
  const label = { info: 'Information', ok: 'Success', warn: 'Warning', error: 'Error' }[kind];
  return `<div class="aero-callout aero-callout--${kind}"><span class="aero-orb aero-orb--${kind} aero-orb--sm" role="img" aria-label="${label}"><span>${glyph}</span></span>
    <div><p class="aero-callout__title">${esc(title)}</p><p class="aero-callout__text">${text}</p>${extra}</div></div>`;
}

/* ---------- Windows 7 tray toasts ---------- */
export function toast({ title = 'JustPlayGames', text = '', image = null, href = null, kind = 'info', timeout = 6000 }) {
  const tray = $('#tray');
  const el = h(`<div class="aero-glass aero-window jpg-toast" role="status">
    <div class="aero-window__titlebar"><span class="aero-window__icon aero-icon aero-icon--${kind === 'ok' ? 'refresh' : kind === 'error' ? 'doc' : 'globe'}"></span>
      <span class="aero-window__title">${esc(title)}</span><div class="aero-window__controls"><button class="aero-wc aero-wc--close" aria-label="Close"></button></div></div>
    <div class="jpg-toast__body">${image ? `<img src="${esc(A(image))}" alt="">` : `<span class="aero-orb aero-orb--${kind} aero-orb--sm"><span>${{ info: 'i', ok: '✓', warn: '!', error: '×' }[kind]}</span></span>`}
      <div>${href ? `<a href="${esc(href)}" data-link>${esc(text)}</a>` : esc(text)}</div></div></div>`);
  const close = () => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 300); };
  el.querySelector('.aero-wc--close').onclick = close;
  tray.appendChild(el);
  while (tray.children.length > 4) tray.firstElementChild.remove();
  if (timeout) setTimeout(close, timeout);
  return el;
}

/* ---------- Aero modal dialog ---------- */
export function dialog({ title, body, icon: ic = 'doc', onOpen }) {
  const d = $('#dialog');
  d.innerHTML = `<div class="aero-glass aero-window aero-window--modal">
    <div class="aero-window__titlebar"><span class="aero-window__icon aero-icon aero-icon--${ic}"></span><span class="aero-window__title">${esc(title)}</span>
      <div class="aero-window__controls"><button class="aero-wc aero-wc--close" aria-label="Close" data-close></button></div></div>
    <div class="aero-window__body">${body}</div></div>`;
  d.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => d.close()));
  if (!d.open) d.showModal();
  onOpen && onOpen(d);
  return d;
}

export function confirmBox(title, text, okLabel = 'OK', danger = false) {
  return new Promise(resolve => {
    const d = dialog({ title, icon: 'doc', body: `<div class="aero-window__content">${callout(danger ? 'warn' : 'info', title, esc(text))}</div>
      <div class="aero-window__footer"><button class="aero-btn" data-close>Cancel</button><button class="aero-btn aero-btn--default ${danger ? '' : 'aero-btn--primary'}" id="cb-ok">${esc(okLabel)}</button></div>` });
    let done = false;
    d.querySelector('#cb-ok').onclick = () => { done = true; d.close(); resolve(true); };
    d.addEventListener('close', () => { if (!done) resolve(false); }, { once: true });
  });
}

export function setStatus(msg) { const el = $('#sb-msg'); if (el) el.textContent = msg; }
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
