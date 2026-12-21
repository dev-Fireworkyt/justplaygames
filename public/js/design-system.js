// Interactive bits of the live styleguide (theme switcher, tabs, seg buttons, toasts, modal).
import { icon, stars, tile, toast, dialog, callout } from './ui.js';
const $ = s => document.querySelector(s);
const sel = $('#theme');
sel.value = document.documentElement.dataset.theme || 'sky';
sel.onchange = () => { document.documentElement.dataset.theme = sel.value; localStorage.setItem('jpg-theme', sel.value); };
$('#ds-icons').innerHTML = ['folder', 'doc', 'star', 'home', 'globe', 'disk', 'refresh', 'search'].map(n => `<span class="aero-icon aero-icon--24 aero-icon--${n}" title="aero-icon--${n}"></span>`).join('') +
  ['play', 'reload', 'newtab', 'theater', 'fullscreen', 'heart', 'menu', 'gear', 'user', 'trash', 'edit', 'upload', 'key', 'shield', 'sound', 'mute', 'back', 'controller'].map(n => `<span title="${n}">${icon(n, 24)}</span>`).join('');
$('#ds-toolbar').innerHTML = ['heart', 'newtab', 'reload', 'sound', 'theater', 'fullscreen', 'menu'].map((n, i) => `<button class="aero-btn aero-btn--toolbar ${i === 3 ? 'is-on' : ''}" aria-label="${n}">${icon(n)}</button>`).join('') + '<button class="aero-btn aero-btn--toolbar" disabled aria-label="disabled">' + icon('trash') + '</button>';
$('#ds-ptools').innerHTML = ['heartOff', 'newtab', 'reload', 'sound', 'theater', 'fullscreen', 'menu'].map(n => `<button class="aero-btn aero-btn--toolbar" aria-label="${n}">${icon(n)}</button>`).join('');
$('#ds-stars').innerHTML = [0, 1.5, 3, 4.5, 5].map(v => `${stars(v, 10)} <span class="aero-caption">${v}</span>`).join('&nbsp;&nbsp;');
const demo = (t, f, extra = {}) => ({ slug: t.toLowerCase().replace(/\s+/g, '-'), title: t, format: f, plays: 1234, rating: { average: 4, count: 9 }, thumbnail_url: 'img/logo-orb.svg', ...extra });
$('#ds-tiles').innerHTML = [demo('Bubble Pop Aero', 'html5', { is_new: true }), demo('Chess', 'flash'), demo('Orb Snake', 'rom', { engine: 'nes' })].map(g => tile(g)).join('');
document.querySelectorAll('#ds-tiles a').forEach(a => a.addEventListener('click', e => e.preventDefault()));
for (const id of ['#ds-seg', '#ds-chips']) $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $(id).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
$('#ds-tabs').addEventListener('click', e => { const t = e.target.closest('[role=tab]'); if (!t) return; $('#ds-tabs').querySelectorAll('[role=tab]').forEach(x => { x.setAttribute('aria-selected', String(x === t)); document.getElementById(x.getAttribute('aria-controls')).hidden = x !== t; }); });
$('#d4').oninput = e => { $('#d4o').textContent = e.target.value + '%'; };
$('#ds-prog').oninput = e => { $('#ds-bar').style.setProperty('--value', e.target.value + '%'); $('#ds-pct').textContent = e.target.value + '%'; };
$('#ds-rate').addEventListener('click', e => { const bs = [...$('#ds-rate').children]; const i = bs.indexOf(e.target); bs.forEach((b, k) => b.classList.toggle('is-on', k <= i)); });
$('#ds-min').onclick = () => $('#ds-min').closest('.aero-window').classList.toggle('is-minimized');
$('#ds-toast').onclick = () => toast({ kind: 'ok', title: 'Live Indexer', text: 'New game indexed: Glass Breakout', image: 'img/logo-orb.svg' });
$('#ds-modal').onclick = () => dialog({ title: 'Delete game', icon: 'doc', body: `<div class="aero-window__content">${callout('warn', 'Delete game', 'Delete “Orb Snake” and all of its files permanently?')}</div><div class="aero-window__footer"><button class="aero-btn" data-close>Cancel</button><button class="aero-btn aero-btn--default" data-close>Delete</button></div>` });
