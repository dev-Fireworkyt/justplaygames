// JustPlayGames single-page app: router, views, live index feed.
import { api, STATIC, ApiError } from './api.js';
import { $, $$, h, esc, L, A, icon, pill, stars, tile, grid, fmtNum, timeAgo, callout, toast, dialog, confirmBox, setStatus, debounce, newPill, engineSuffix } from './ui.js';
import { mountPlayer, loadSettings, saveSettings, routeUrl } from './player.js';

const view = $('#view');
const state = { me: null, cfg: null, cats: { categories: [], formats: [] }, counts: { online: 0, total: 0 }, player: null, route: null };
const FORMAT_NAMES = { flash: 'Flash', html5: 'HTML5', web: 'Web URL', rom: 'Retro ROM', dos: 'DOS', scratch: 'Scratch' };
const CATEGORIES = ['Action', 'Adventure', 'Arcade', 'Puzzle', 'Racing', 'Shooter', 'Sports', 'Strategy', 'Multiplayer', 'Retro', 'Simulation', 'Tools', 'Other'];

/* =================================================================== routing */
function currentPath() {
  if (STATIC) return (location.hash.replace(/^#/, '') || '/').split('?')[0];
  const base = new URL(document.baseURI).pathname;
  let p = location.pathname.startsWith(base) ? '/' + location.pathname.slice(base.length) : location.pathname;
  return p.replace(/\/+$/, '') || '/';
}
function currentQuery() { return new URLSearchParams(STATIC ? (location.hash.split('?')[1] || '') : location.search); }
export function go(path, replace = false) {
  if (STATIC) { const target = '#' + path; if (replace) history.replaceState(null, '', target); else location.hash = path; if (replace) route(); return; }
  const url = path === '/' ? './' : path.replace(/^\//, '');
  history[replace ? 'replaceState' : 'pushState'](null, '', url);
  route();
}
document.addEventListener('click', e => {
  const a = e.target.closest('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank' || STATIC) return;
  const url = new URL(a.href, document.baseURI);
  if (url.origin !== location.origin) return;
  const base = new URL(document.baseURI).pathname;
  const p = '/' + url.pathname.slice(base.length);
  if (/^\/(api|games|avatars|design-system|sitemap\.xml|robots\.txt|runtime|vendor|css|js|img)/.test(p)) return;
  e.preventDefault();
  history.pushState(null, '', url.pathname.slice(base.length) + url.search || './');
  route();
});
window.addEventListener('popstate', () => route());
window.addEventListener('hashchange', () => STATIC && route());

const ROUTES = [
  [/^\/$/, homeView, 'home'],
  [/^\/browse$/, () => browseView({}), 'browse'],
  [/^\/search$/, () => browseView({ q: currentQuery().get('q') || '' }), 'browse'],
  [/^\/category\/(.+)$/, m => browseView({ category: decodeURIComponent(m[1]) }), 'category'],
  [/^\/format\/(.+)$/, m => browseView({ format: decodeURIComponent(m[1]) }), 'format'],
  [/^\/game\/([a-z0-9-]+)$/, m => gameView(m[1]), 'game'],
  [/^\/u\/(.+)$/, m => profileView(decodeURIComponent(m[1])), 'profile'],
  [/^\/upload$/, uploadView, 'upload'],
  [/^\/edit\/([a-z0-9-]+)$/, m => editView(m[1]), 'account'],
  [/^\/account$/, accountView, 'account'],
  [/^\/web-loader$/, webLoaderView, 'web-loader'],
  [/^\/admin$/, adminView, 'admin'],
  [/^\/login$/, () => { showAuth('login'); return homeView(); }, 'home'],
  [/^\/register$/, () => { showAuth('register'); return homeView(); }, 'home'],
];

async function route() {
  if ($('#dialog')?.open) $('#dialog').close();
  state.player?.destroy(); state.player = null;
  const path = currentPath();
  const hit = ROUTES.map(([re, fn, nav]) => [path.match(re), fn, nav]).find(([m]) => m);
  $$('#nav .aero-nav__item').forEach(li => li.classList.toggle('is-current', !!hit && li.dataset.nav === hit[2]));
  try {
    if (!hit) { crumbs([['Page not found']]); view.innerHTML = `<div class="aero-content">${callout('warn', 'Page not found', `That page does not exist. <a href="${L('/')}" data-link>Go to the home page</a>.`)}</div>`; return; }
    await hit[1](hit[0]);
    view.focus({ preventScroll: true });
    if (!location.hash || !STATIC) window.scrollTo({ top: 0 });
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="aero-content">${callout('error', 'Something went wrong', esc(e.message || String(e)))}</div>`;
  }
}

function crumbs(items) {
  const all = [['Home', '/'], ...items];
  $('#crumbs').innerHTML = all.map(([label, href], i) => `<li class="aero-crumb"><a class="aero-crumb__link" ${href && i < all.length - 1 ? `href="${L(href)}" data-link` : 'aria-current="page"'}>${i === 0 ? '<span class="aero-icon aero-icon--home"></span>' : ''}${esc(label)}</a></li>`).join('');
  document.title = items.length ? `${items[items.length - 1][0]} - JustPlayGames` : 'JustPlayGames - Free Flash, HTML5 & Retro Games';
}

/* =================================================================== shell: nav, account, search, theme */
function renderAccountNav() {
  const li = $('#nav-account');
  const u = state.me?.user;
  li.innerHTML = u ? `<a class="aero-nav__link" href="${L('/account')}" data-link><img class="jpg-avatar" src="${esc(A(u.avatar_url))}" alt="">${esc(u.display_name || u.username)}<span class="aero-nav__caret"></span></a>
    <ul class="aero-menu">
      <li><a href="${L('/u/' + encodeURIComponent(u.username))}" data-link>My Public Profile</a></li>
      <li><a href="${L('/account')}" data-link>Account Settings</a></li>
      <li><a href="${L('/account')}?tab=games" data-link>My Uploaded Games</a></li>
      <li><a href="${L('/account')}?tab=favorites" data-link>Favorites</a></li>
      ${u.is_admin ? `<li><a href="${L('/admin')}" data-link>Admin &amp; Live Indexer</a></li>` : ''}
      <li><hr></li><li><a href="#" id="logout-link">Log Out</a></li></ul>`
    : `<a class="aero-nav__link" href="#" id="login-link">${icon('user')}&nbsp;Log In / Register</a>`;
  li.querySelector('#login-link')?.addEventListener('click', e => { e.preventDefault(); showAuth('login'); });
  li.querySelector('#logout-link')?.addEventListener('click', async e => { e.preventDefault(); await api.logout(); state.me = { user: null }; renderAccountNav(); toast({ kind: 'info', text: 'You have been logged out.' }); route(); });
}

function renderMenus() {
  $('#nav-categories').innerHTML = (state.cats.categories.length ? state.cats.categories : CATEGORIES.map(name => ({ name, count: 0 })))
    .map(c => `<li><a href="${L('/category/' + encodeURIComponent(c.name))}" data-link>${esc(c.name)}${c.count ? ` (${c.count})` : ''}</a></li>`).join('');
  $('#nav-formats').innerHTML = Object.entries(FORMAT_NAMES).map(([k, v]) => {
    const c = state.cats.formats.find(f => f.name === k);
    return `<li><a href="${L('/format/' + k)}" data-link>${pill(k)} ${esc(v)}${c ? ` (${c.count})` : ''}</a></li>`;
  }).join('');
}

function showAuth(mode = 'login') {
  const isLogin = mode === 'login';
  const d = dialog({
    title: isLogin ? 'Log On to JustPlayGames' : 'Create a JustPlayGames Account', icon: 'home',
    body: `<form class="aero-window__content jpg-form" id="auth-form" novalidate>
      ${STATIC ? callout('info', 'GitHub Pages demo', 'Accounts in this demo are stored only in this browser. Run the full server for real accounts.') : ''}
      <div class="aero-field"><label class="aero-label" for="au-user">${isLogin ? 'Username or e-mail' : 'Username'}</label><input class="aero-input" id="au-user" name="username" required minlength="3" maxlength="${isLogin ? 200 : 32}" autocomplete="username"></div>
      ${isLogin ? '' : `<div class="aero-field"><label class="aero-label" for="au-mail">E-mail</label><input class="aero-input" id="au-mail" name="email" type="email" maxlength="200" autocomplete="email"></div>`}
      <div class="aero-field"><label class="aero-label" for="au-pw">Password</label><input class="aero-input" id="au-pw" name="password" type="password" required minlength="8" autocomplete="${isLogin ? 'current-password' : 'new-password'}">
        ${isLogin ? '' : '<p class="aero-help">At least 8 characters with a letter and a number.</p>'}</div>
      <div id="auth-err"></div>
      <p class="jpg-muted">${isLogin ? 'New here?' : 'Already registered?'} <a href="#" id="auth-switch">${isLogin ? 'Create an account' : 'Log in instead'}</a></p>
    </form>
    <div class="aero-window__footer"><button class="aero-btn" data-close type="button">Cancel</button><button class="aero-btn aero-btn--primary aero-btn--default" form="auth-form" type="submit">${isLogin ? 'Log On' : 'Create Account'}</button></div>`,
  });
  d.querySelector('#auth-switch').onclick = e => { e.preventDefault(); showAuth(isLogin ? 'register' : 'login'); };
  d.querySelector('#au-user').focus();
  d.querySelector('#auth-form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    try {
      state.me = isLogin ? await api.login(f.username.value, f.password.value) : await api.register(f.username.value, f.email.value, f.password.value);
      d.close(); renderAccountNav();
      toast({ kind: 'ok', title: isLogin ? 'Welcome back' : 'Account created', text: `Signed in as ${state.me.user.username}` });
      if (/^\/(login|register)$/.test(currentPath())) go('/', true); else route();
    } catch (err) { d.querySelector('#auth-err').innerHTML = callout('error', isLogin ? 'Could not log on' : 'Could not create account', esc(err.message)); }
  };
}

function needLogin(text = 'Log in to continue.') {
  return `<div class="aero-content">${callout('info', 'Please log in', esc(text), `<p style="margin-top:6px"><button class="aero-btn aero-btn--primary" id="need-login">Log In</button> <button class="aero-btn" id="need-register">Register</button></p>`)}</div>`;
}
function wireNeedLogin() { $('#need-login')?.addEventListener('click', () => showAuth('login')); $('#need-register')?.addEventListener('click', () => showAuth('register')); }

/* ---------- search-as-you-type ---------- */
function setupSearch() {
  const input = $('#search'), box = $('#suggest');
  let active = -1;
  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 1) { box.hidden = true; return; }
    try {
      const list = await api.suggest(q);
      if (input.value.trim() !== q) return;
      active = -1;
      box.innerHTML = list.map(g => `<a role="option" href="${L('/game/' + g.slug)}" data-link><img src="${esc(A(g.thumbnail_url))}" alt="">${pill(g.format)}<span>${esc(g.title)}</span></a>`).join('') +
        `<a class="jpg-suggest__all" href="${L('/search')}?q=${encodeURIComponent(q)}" data-link>See all results for “${esc(q)}”</a>`;
      box.hidden = false;
      if (currentPath() === '/search' || currentPath() === '/browse') liveBrowseQuery(q);
    } catch {}
  }, 120);
  input.addEventListener('input', run);
  input.addEventListener('keydown', e => {
    const items = $$('a', box);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((a, i) => a.classList.toggle('is-active', i === active)); }
    else if (e.key === 'Enter' && active >= 0 && items[active]) { e.preventDefault(); items[active].click(); }
    else if (e.key === 'Escape') box.hidden = true;
  });
  box.addEventListener('click', () => { box.hidden = true; });
  document.addEventListener('click', e => { if (!e.target.closest('#search-form')) box.hidden = true; });
  $('#search-form').addEventListener('submit', e => { e.preventDefault(); box.hidden = true; go('/search?q=' + encodeURIComponent(input.value.trim())); });
}
let liveBrowseQuery = () => {};

function setupTheme() {
  const sel = $('#theme');
  sel.value = document.documentElement.dataset.theme || 'sky';
  sel.addEventListener('change', () => { document.documentElement.dataset.theme = sel.value; localStorage.setItem('jpg-theme', sel.value); setStatus(`Theme: ${sel.options[sel.selectedIndex].text}`); });
}

/* =================================================================== live index feed (SSE) */
function statusBar(indexer = {}) {
  const live = indexer.active !== false;
  $('#sb-indexer').innerHTML = `<span class="jpg-dot ${live ? '' : 'jpg-dot--off'}"></span> Live Indexer: ${STATIC ? 'Snapshot' : live ? 'Active' : 'Offline'} • ${fmtNum(state.counts.online)} Games Indexed`;
  $('#sb-counts').textContent = `${fmtNum(state.counts.online)} online / ${fmtNum(state.counts.total)} total games`;
  $('#sb-mode').textContent = STATIC ? 'GitHub Pages demo' : 'Server mode';
}
function setupEvents() {
  api.events((type, data) => {
    if (data?.counts) state.counts = data.counts;
    if (type === 'hello') { statusBar(data.indexer); return; }
    if (type === 'disconnected') { $('#sb-indexer').innerHTML = '<span class="jpg-dot jpg-dot--busy"></span> Live Indexer: reconnecting…'; return; }
    if (type === 'index:status') { state.counts = { online: data.online, total: data.total }; statusBar(data); return; }
    if (type === 'game:indexed') {
      statusBar();
      const g = data.game;
      toast({ kind: 'ok', title: 'Live Indexer', text: `New game indexed: ${g.title}`, image: g.thumbnail_url, href: L('/game/' + g.slug) });
      const feed = $('#recent-feed');
      if (feed && !feed.querySelector(`[data-slug="${CSS.escape(g.slug)}"]`)) {
        feed.querySelector('.jpg-empty')?.remove();
        let gridEl = feed.querySelector('.jpg-grid'); if (!gridEl) { gridEl = h('<div class="jpg-grid"></div>'); feed.appendChild(gridEl); }
        gridEl.prepend(h(tile(g, { fresh: true })));
        while (gridEl.children.length > 12) gridEl.lastElementChild.remove();
      }
      refreshCats();
    } else if (type === 'game:updated') {
      statusBar();
      const g = data.game;
      $$(`.jpg-tile[data-slug="${CSS.escape(g.slug)}"]`).forEach(t => t.replaceWith(h(tile(g, { fresh: true }))));
      setStatus(`Index updated: ${g.title}`);
    } else if (type === 'game:removed') {
      statusBar();
      $$(`.jpg-tile[data-slug="${CSS.escape(data.slug)}"]`).forEach(t => t.remove());
      toast({ kind: 'warn', title: 'Live Indexer', text: `Removed from index: ${data.title || data.slug}`, timeout: 4000 });
      refreshCats();
    } else if (type === 'game:stats') {
      if (data.plays != null) $$(`[data-plays="${CSS.escape(data.slug)}"]`).forEach(n => (n.textContent = `${fmtNum(data.plays)} plays`));
    } else if (type === 'comment:new') {
      const list = $('#comment-list');
      if (list && list.dataset.type === data.target_type && String(list.dataset.id) === String(data.target_id) && !list.querySelector(`[data-comment="${data.comment.id}"]`)) {
        list.querySelector('.jpg-empty')?.remove();
        list.prepend(h(commentHtml(data.comment)));
      }
    } else if (type === 'comment:deleted') $(`[data-comment="${data.id}"]`)?.remove();
  });
  if (!STATIC) setInterval(async () => { try { const s = await api.stats(); state.counts = { online: s.online, total: s.total }; statusBar(s.indexer); $('#sb-viewers').textContent = `${s.viewers} viewer${s.viewers === 1 ? '' : 's'} online`; } catch {} }, 30000);
}
async function refreshCats() { try { state.cats = await api.categories(); renderMenus(); const side = $('#side-cats'); if (side) side.innerHTML = catList(); } catch {} }
const catList = () => (state.cats.categories.length ? state.cats.categories : []).map(c => `<li><a href="${L('/category/' + encodeURIComponent(c.name))}" data-link><span class="aero-icon aero-icon--folder"></span>${esc(c.name)} <span class="jpg-muted">(${c.count})</span></a></li>`).join('') || '<li class="jpg-muted">No categories yet</li>';

/* =================================================================== home */
async function homeView() {
  crumbs([]);
  const [feat, recent, trending, top] = await Promise.all([
    api.listGames({ featured: 1, sort: 'plays', limit: 8 }), api.listGames({ sort: 'new', limit: 12 }),
    api.listGames({ sort: 'trending', limit: 8 }), api.listGames({ sort: 'top', limit: 8 }),
  ]);
  const featured = feat.games.length ? feat.games : recent.games.slice(0, 5);
  const recentPlayed = state.me?.user ? await api.history().catch(() => []) : [];
  view.innerHTML = `
  <div class="aero-columns">
    <aside class="aero-columns__side aero-columns__side--left">
      <section class="aero-module"><div class="aero-module__head">Categories</div><div class="aero-module__body"><ul class="aero-module__list" id="side-cats">${catList()}</ul></div></section>
      <section class="aero-module aero-module--silver"><div class="aero-module__head">Formats</div><div class="aero-module__body"><ul class="aero-module__list">
        ${Object.entries(FORMAT_NAMES).map(([k, v]) => `<li><a href="${L('/format/' + k)}" data-link>${pill(k)} ${esc(v)}</a></li>`).join('')}</ul></div></section>
      <section class="aero-module aero-module--silver"><div class="aero-module__head">Live Indexer</div><div class="aero-module__body">
        <p style="margin:0 0 6px"><span class="jpg-live">LIVE</span> ${STATIC ? 'Snapshot of the live index (GitHub Pages).' : 'Drop a folder into <code class="aero-code">storage/games/</code> and it appears here instantly.'}</p>
        <div class="aero-progress"><div class="aero-progress__bar" style="--value:100%"></div></div></div></section>
    </aside>
    <div>
      ${featured.length ? carousel(featured) : ''}
      <section class="jpg-section aero-content" id="recent-feed"><div class="jpg-section__head"><span class="aero-icon aero-icon--refresh"></span><h2>Recently Added</h2><span class="jpg-live">LIVE FEED</span><a href="${L('/browse')}" data-link>View all »</a></div>${grid(recent.games, 'No games yet. Upload one or drop a folder into storage/games/.')}</section>
      <section class="jpg-section aero-content"><div class="jpg-section__head"><span class="aero-icon aero-icon--globe"></span><h2>Trending This Week</h2><a href="${L('/browse')}?sort=trending" data-link>More »</a></div>${grid(trending.games)}</section>
      <section class="jpg-section aero-content"><div class="jpg-section__head"><span class="aero-icon aero-icon--star"></span><h2>Top Rated</h2><a href="${L('/browse')}?sort=top" data-link>More »</a></div>${grid(top.games)}</section>
    </div>
    <aside class="aero-columns__side aero-columns__side--right">
      <section class="aero-module"><div class="aero-module__head">Quick Web Loader</div><div class="aero-module__body">
        <form id="quick-web" class="aero-stack"><input class="aero-input" name="url" placeholder="https://example.com/game" aria-label="Web game URL" required>
        <button class="aero-btn aero-btn--green">Launch</button></form>
        <p class="jpg-muted" style="margin:6px 0 0">Direct, VPS proxy or localhost proxy routing.</p></div></section>
      ${recentPlayed.length ? `<section class="aero-module aero-module--silver"><div class="aero-module__head">Recently Played</div><div class="aero-module__body"><ul class="jpg-mini-list">${recentPlayed.slice(0, 5).map(miniItem).join('')}</ul></div></section>` : ''}
      <section class="aero-module aero-module--silver"><div class="aero-module__head">Most Played</div><div class="aero-module__body"><ul class="jpg-mini-list" id="most-played"></ul></div></section>
      <section class="aero-module aero-module--silver"><div class="aero-module__head">Share Your Game</div><div class="aero-module__body">
        <p style="margin:0 0 6px">Upload Flash, HTML5 ZIPs (Unity, Godot, PICO-8), ROMs, DOS, Scratch or a web link.</p>
        <a class="aero-btn aero-btn--primary" href="${L('/upload')}" data-link>${icon('upload')} Upload a Game</a></div></section>
    </aside>
  </div>`;
  api.listGames({ sort: 'plays', limit: 5 }).then(r => { const el = $('#most-played'); if (el) el.innerHTML = r.games.map(miniItem).join(''); });
  $('#quick-web').onsubmit = e => { e.preventDefault(); go('/web-loader?url=' + encodeURIComponent(e.target.url.value.trim())); };
  wireCarousel(featured);
  setStatus('Ready');
}
const miniItem = g => `<li><a href="${L('/game/' + g.slug)}" data-link><img src="${esc(A(g.thumbnail_url))}" alt=""><span>${esc(g.title)}<small><span data-plays="${esc(g.slug)}">${fmtNum(g.plays)} plays</span></small></span></a></li>`;

function carousel(list) {
  return `<div class="aero-glass aero-window jpg-carousel" id="carousel">
    <div class="aero-window__titlebar"><span class="aero-window__icon aero-icon aero-icon--star"></span><span class="aero-window__title">Featured Games</span>
      <div class="aero-window__controls"><button class="aero-wc aero-wc--min" aria-label="Minimize" data-min></button><button class="aero-wc aero-wc--max" aria-label="Browse all" data-max></button><button class="aero-wc aero-wc--close" aria-label="Hide featured" data-hide></button></div></div>
    <div class="aero-window__body"><div class="jpg-carousel__stage" id="car-stage"></div>
      <div class="jpg-carousel__nav"><button class="aero-orb aero-orb--nav" aria-label="Previous" data-prev><span>‹</span></button>
        <div class="jpg-dots">${list.map((g, i) => `<button aria-label="Show ${esc(g.title)}" data-dot="${i}"></button>`).join('')}</div>
        <button class="aero-orb aero-orb--nav" aria-label="Next" data-next><span>›</span></button></div></div></div>`;
}
function wireCarousel(list) {
  const root = $('#carousel'); if (!root) return;
  let i = 0, timer;
  const show = n => {
    i = (n + list.length) % list.length; const g = list[i];
    $('#car-stage').innerHTML = `<div><a class="jpg-carousel__img" href="${L('/game/' + g.slug)}" data-link><img src="${esc(A(g.thumbnail_url))}" alt=""></a><div class="jpg-carousel__reflect" aria-hidden="true"><img src="${esc(A(g.thumbnail_url))}" alt=""></div></div>
      <div class="jpg-carousel__info"><div>${pill(g.format)} ${g.is_new ? newPill() : ''} ${engineSuffix(g)} <span class="aero-badge aero-badge--silver">${esc(g.category)}</span></div>
        <h3>${esc(g.title)}</h3><div>${stars(g.rating?.average, g.rating?.count)} <span class="jpg-muted"><span data-plays="${esc(g.slug)}">${fmtNum(g.plays)} plays</span>${g.developer ? ' · by ' + esc(g.developer) : ''}</span></div>
        <p>${g.description_html || ''}</p><a class="aero-btn aero-btn--green" href="${L('/game/' + g.slug)}" data-link>${icon('play')} Play Now</a></div>`;
    $$('[data-dot]', root).forEach((d, k) => d.setAttribute('aria-current', String(k === i)));
  };
  const auto = () => { clearInterval(timer); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => { if (!document.contains(root)) return clearInterval(timer); show(i + 1); }, 6000); };
  root.addEventListener('click', e => {
    if (e.target.closest('[data-prev]')) { show(i - 1); auto(); }
    else if (e.target.closest('[data-next]')) { show(i + 1); auto(); }
    else if (e.target.closest('[data-dot]')) { show(Number(e.target.closest('[data-dot]').dataset.dot)); auto(); }
    else if (e.target.closest('[data-min]')) root.classList.toggle('is-minimized');
    else if (e.target.closest('[data-max]')) go('/browse');
    else if (e.target.closest('[data-hide]')) root.remove();
  });
  root.addEventListener('mouseenter', () => clearInterval(timer)); root.addEventListener('mouseleave', auto);
  show(0); auto();
}

/* =================================================================== browse / search / category / format */
async function browseView(init) {
  const qp = currentQuery();
  const f = { q: init.q ?? qp.get('q') ?? '', category: init.category || qp.get('category') || '', format: init.format || qp.get('format') || '', sort: qp.get('sort') || '' };
  const title = f.q ? `Search: ${f.q}` : f.category ? `${f.category} Games` : f.format ? `${FORMAT_NAMES[f.format] || f.format} Games` : 'All Games';
  crumbs(f.category ? [['Categories', '/browse'], [f.category]] : f.format ? [['Formats', '/browse'], [FORMAT_NAMES[f.format] || f.format]] : [[title]]);
  view.innerHTML = `<div class="aero-columns aero-columns--two">
    <aside class="aero-columns__side aero-columns__side--left">
      <section class="aero-module"><div class="aero-module__head">Categories</div><div class="aero-module__body"><ul class="aero-module__list" id="side-cats">${catList()}</ul></div></section>
    </aside>
    <section class="aero-content">
      <div class="jpg-section__head"><span class="aero-icon aero-icon--search"></span><h2 id="browse-title">${esc(title)}</h2><span class="jpg-muted" id="browse-count"></span></div>
      <div class="jpg-filters" role="toolbar" aria-label="Filters">
        <span class="aero-label">Format:</span>
        <button class="aero-btn jpg-chip" data-format="" aria-pressed="${!f.format}">All</button>
        ${Object.entries(FORMAT_NAMES).map(([k, v]) => `<button class="aero-btn jpg-chip" data-format="${k}" aria-pressed="${f.format === k}">${esc(v)}</button>`).join('')}
        <span class="jpg-spacer"></span>
        <select class="aero-select" id="f-cat" aria-label="Category"><option value="">All categories</option>${CATEGORIES.map(c => `<option ${f.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <select class="aero-select" id="f-sort" aria-label="Sort by">
          ${[['', f.q ? 'Best match' : 'Newest'], ['new', 'Newest'], ['trending', 'Trending'], ['top', 'Top rated'], ['plays', 'Most played'], ['title', 'A–Z']].map(([v, l]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <div id="browse-results"></div>
      <div style="text-align:center;margin-top:12px"><button class="aero-btn" id="more" hidden>Load More Games</button></div>
    </section></div>`;
  let offset = 0; const PAGE = 36;
  async function load(reset = true) {
    if (reset) offset = 0;
    const r = await api.listGames({ ...f, limit: PAGE, offset });
    const box = $('#browse-results');
    if (reset) box.innerHTML = grid(r.games, f.q ? `No games match “${f.q}”.` : 'No games in this list yet.');
    else box.querySelector('.jpg-grid')?.insertAdjacentHTML('beforeend', r.games.map(g => tile(g)).join(''));
    offset += r.games.length;
    $('#browse-count').textContent = `${fmtNum(r.total)} game${r.total === 1 ? '' : 's'}`;
    $('#more').hidden = offset >= r.total;
    setStatus(`${r.total} results from the live index`);
  }
  liveBrowseQuery = q => { f.q = q; $('#browse-title').textContent = q ? `Search: ${q}` : 'All Games'; load(); };
  $$('[data-format]').forEach(b => b.onclick = () => { f.format = b.dataset.format; $$('[data-format]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); load(); });
  $('#f-cat').onchange = e => { f.category = e.target.value; load(); };
  $('#f-sort').onchange = e => { f.sort = e.target.value; load(); };
  $('#more').onclick = () => load(false);
  if (f.q) $('#search').value = f.q;
  await load();
}

/* =================================================================== game page */
async function gameView(slug) {
  const g = await api.game(slug).catch(e => { if (e.status === 404) return null; throw e; });
  if (!g) { crumbs([['Game not found']]); view.innerHTML = `<div class="aero-content">${callout('warn', 'Game not found', 'This game does not exist or was removed from the index.')}</div>`; return; }
  crumbs([[g.category, '/category/' + encodeURIComponent(g.category)], [g.title]]);
  const more = await api.listGames({ category: g.category, sort: 'plays', limit: 7 }).catch(() => ({ games: [] }));
  const v = g.viewer || {};
  view.innerHTML = `
  <div id="player-slot"></div>
  ${g.missing ? callout('warn', 'Files missing', 'The playable files for this game are not on the server yet. Copy the game folder into storage/games/' + esc(g.slug) + '/ and the live indexer will bring it back.') : ''}
  <div class="aero-columns aero-columns--two" style="grid-template-columns:minmax(0,1fr) 230px">
    <div class="aero-content">
      <div class="jpg-section__head">${pill(g.format)}${engineSuffix(g)}<h2>About ${esc(g.title)}</h2>
        ${v.can_edit ? `<a class="aero-btn" href="${L('/edit/' + g.slug)}" data-link>${icon('edit')} Edit</a>` : ''}</div>
      <div class="jpg-badgecard" style="grid-template-columns:160px 1fr">
        <img class="jpg-thumbprev" style="width:160px" src="${esc(A(g.thumbnail_url))}" alt="">
        <div>
          <dl class="jpg-kv">
            <dt>Category</dt><dd><a href="${L('/category/' + encodeURIComponent(g.category))}" data-link>${esc(g.category)}</a></dd>
            ${g.developer ? `<dt>Developer</dt><dd>${esc(g.developer)}</dd>` : ''}
            <dt>Uploaded by</dt><dd>${g.uploader ? `<a href="${L('/u/' + encodeURIComponent(g.uploader.username))}" data-link>${esc(g.uploader.display_name || g.uploader.username)}</a>` : 'Live indexer'}</dd>
            <dt>Added</dt><dd>${esc(new Date(g.created_at).toLocaleDateString())} (${timeAgo(g.created_at)})</dd>
            <dt>Plays</dt><dd data-plays="${esc(g.slug)}">${fmtNum(g.plays)} plays</dd>
            <dt>Rating</dt><dd id="rating-avg">${stars(g.rating.average, g.rating.count)} ${g.rating.count ? `${g.rating.average} (${g.rating.count})` : 'not rated yet'}</dd>
            <dt>Your rating</dt><dd><span class="jpg-stars jpg-stars--input" id="rate" role="radiogroup" aria-label="Rate this game">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="${(v.rating || 0) >= n ? 'is-on' : ''}" data-stars="${n}" aria-label="${n} star${n > 1 ? 's' : ''}" role="radio" aria-checked="${v.rating === n}"></button>`).join('')}</span></dd>
          </dl>
          <div class="jpg-react" style="margin-top:6px" id="game-react">${reactButtons('game', g.id, g.reactions)}</div>
        </div>
      </div>
      <div class="aero-prose" style="margin-top:12px">${g.description_html || ''}</div>
      ${g.controls ? `<h3 class="aero-h3" style="margin-top:12px">Controls</h3><p>${esc(g.controls)}</p>` : ''}
      ${g.tags?.length ? `<div class="jpg-tags" style="margin-top:8px">${g.tags.map(t => `<a class="jpg-tag" href="${L('/search')}?q=${encodeURIComponent(t)}" data-link>${esc(t)}</a>`).join('')}</div>` : ''}
      ${state.me?.user?.is_admin && !STATIC ? `<p style="margin-top:12px"><label class="aero-check"><input type="checkbox" id="feat" ${g.featured ? 'checked' : ''}><span class="aero-check__box"></span>Featured on the home page (admin)</label></p>` : ''}
      ${commentsBlock('game', g.id)}
    </div>
    <aside class="aero-columns__side">
      <section class="aero-module"><div class="aero-module__head">More ${esc(g.category)} Games</div><div class="aero-module__body"><ul class="jpg-mini-list">${more.games.filter(x => x.slug !== g.slug).slice(0, 6).map(miniItem).join('') || '<li class="jpg-muted">Nothing else yet.</li>'}</ul></div></section>
      <section class="aero-module aero-module--silver"><div class="aero-module__head">Share</div><div class="aero-module__body">
        <input class="aero-input" readonly value="${esc(location.href)}" aria-label="Link to this game" id="share-url" style="width:100%"></div></section>
    </aside>
  </div>`;
  $('#share-url').addEventListener('focus', e => e.target.select());
  if (!g.missing) state.player = mountPlayer($('#player-slot'), g, state.cfg, { onClose: () => go('/') });
  $('#rate').addEventListener('click', async e => {
    const b = e.target.closest('[data-stars]'); if (!b) return;
    try {
      const n = Number(b.dataset.stars);
      const r = await api.rate(g.slug, n);
      $$('#rate [data-stars]').forEach(x => { x.classList.toggle('is-on', Number(x.dataset.stars) <= n); x.setAttribute('aria-checked', String(Number(x.dataset.stars) === n)); });
      $('#rating-avg').innerHTML = `${stars(r.rating.average, r.rating.count)} ${r.rating.average} (${r.rating.count})`;
      toast({ kind: 'ok', title: 'Thanks for rating', text: `You gave ${g.title} ${n} star${n > 1 ? 's' : ''}.`, timeout: 3000 });
    } catch (err) { if (err.status === 401) showAuth('login'); else toast({ kind: 'error', text: err.message }); }
  });
  $('#feat')?.addEventListener('change', async e => { await api.setFeatured(g.slug, e.target.checked); toast({ kind: 'ok', text: e.target.checked ? 'Featured on home page' : 'Removed from featured' }); });
  wireReactions($('#game-react'));
  await loadComments('game', g.id);
}

/* ---------- reactions + comments (carried over from coolminigames) ---------- */
function reactButtons(type, id, r = { likes: 0, dislikes: 0, viewer_reaction: null }) {
  return `<button class="aero-btn ${r.viewer_reaction === 1 ? 'is-on' : ''}" data-react="1" data-type="${type}" data-id="${id}" title="Like">▲ ${r.likes}</button><button class="aero-btn ${r.viewer_reaction === -1 ? 'is-on' : ''}" data-react="-1" data-type="${type}" data-id="${id}" title="Dislike">▼ ${r.dislikes}</button>`;
}
function wireReactions(root) {
  root?.addEventListener('click', async e => {
    const b = e.target.closest('[data-react]'); if (!b) return;
    try { const r = await api.react(b.dataset.type, isNaN(b.dataset.id) ? b.dataset.id : Number(b.dataset.id), Number(b.dataset.react)); b.parentElement.innerHTML = reactButtons(b.dataset.type, b.dataset.id, r); }
    catch (err) { if (err.status === 401) showAuth('login'); else toast({ kind: 'error', text: err.message }); }
  });
}
function commentsBlock(type, id) {
  return `<section class="jpg-section" style="margin-top:16px"><div class="jpg-section__head"><span class="aero-icon aero-icon--doc"></span><h2>Comments</h2><span class="jpg-live">LIVE</span></div>
    ${state.me?.user ? `<form id="comment-form" class="jpg-form"><textarea class="aero-input" name="body" required maxlength="2000" placeholder="Say something — **bold**, *italic* and [links](https://…) work."></textarea>
      <div class="aero-row"><div class="jpg-fmt-tools"><button type="button" class="aero-btn" data-fmt="**,**"><b>B</b></button><button type="button" class="aero-btn" data-fmt="*,*"><i>I</i></button><button type="button" class="aero-btn" data-fmt="[,](https://)">Link</button></div>
      <span class="jpg-spacer"></span><button class="aero-btn aero-btn--primary">Post Comment</button></div></form>` : `<p class="jpg-muted"><a href="#" id="comment-login">Log in</a> to join the conversation.</p>`}
    <div id="comment-list" data-type="${type}" data-id="${esc(id)}"></div></section>`;
}
function commentHtml(c) {
  return `<article class="jpg-comment" data-comment="${c.id}"><img class="jpg-comment__av" src="${esc(A(c.author.avatar_url))}" alt="">
    <div><div class="jpg-comment__head"><a href="${L('/u/' + encodeURIComponent(c.author.username))}" data-link><b>${esc(c.author.display_name || c.author.username)}</b></a>${c.author.is_admin ? '<span class="aero-badge aero-badge--red">Admin</span>' : ''}<time datetime="${esc(c.created_at)}" title="${esc(new Date(c.created_at).toLocaleString())}">${timeAgo(c.created_at)}</time>
      ${c.can_delete ? `<button class="aero-btn aero-btn--toolbar" data-del-comment="${c.id}" title="Delete comment">${icon('trash')}</button>` : ''}</div>
    <div class="jpg-comment__body">${c.body}</div><div class="jpg-react">${reactButtons('comment', c.id, c.reactions)}</div></div></article>`;
}
async function loadComments(type, id) {
  const list = $('#comment-list');
  const comments = await api.comments(type, id);
  list.innerHTML = comments.map(commentHtml).join('') || '<div class="jpg-empty">Be the first to comment.</div>';
  wireReactions(list);
  list.addEventListener('click', async e => {
    const b = e.target.closest('[data-del-comment]'); if (!b) return;
    if (!(await confirmBox('Delete comment', 'Delete this comment permanently?', 'Delete', true))) return;
    await api.deleteComment(Number(b.dataset.delComment)); b.closest('.jpg-comment').remove();
  });
  $('#comment-login')?.addEventListener('click', e => { e.preventDefault(); showAuth('login'); });
  const form = $('#comment-form');
  if (form) {
    form.addEventListener('click', e => {
      const b = e.target.closest('[data-fmt]'); if (!b) return;
      const [before, after] = b.dataset.fmt.split(','); const t = form.body;
      const sel = t.value.slice(t.selectionStart, t.selectionEnd) || 'text';
      t.setRangeText(before + sel + after, t.selectionStart, t.selectionEnd, 'select'); t.focus();
    });
    form.onsubmit = async e => {
      e.preventDefault();
      try { const c = await api.postComment(type, id, form.body.value); form.body.value = ''; list.querySelector('.jpg-empty')?.remove(); if (!list.querySelector(`[data-comment="${c.id}"]`)) list.prepend(h(commentHtml(c))); }
      catch (err) { toast({ kind: 'error', title: 'Comment', text: err.message }); }
    };
  }
}

/* =================================================================== web loader */
async function webLoaderView() {
  crumbs([['Web Game / Site Loader']]);
  const s = loadSettings();
  const recent = JSON.parse(localStorage.getItem('jpg-web-recent') || '[]');
  const initial = currentQuery().get('url') || '';
  view.innerHTML = `
  <div class="aero-glass aero-window" style="margin-bottom:12px">
    <div class="aero-window__titlebar"><span class="aero-window__icon aero-icon aero-icon--globe"></span><span class="aero-window__title">Web Game / Site Loader</span>
      <div class="aero-window__controls"><button class="aero-wc aero-wc--min" aria-label="Minimize" disabled></button><button class="aero-wc aero-wc--max" aria-label="Maximize" disabled></button><button class="aero-wc aero-wc--close" aria-label="Close" data-close-loader></button></div></div>
    <div class="aero-window__body"><form class="aero-window__content jpg-form" id="wl-form">
      <p style="margin:0">Load any web game or site inside the JustPlayGames player. If a site refuses to appear (it blocks framing), switch to a proxy route.</p>
      <div class="aero-row" style="flex-wrap:nowrap"><div class="aero-search" style="flex:1;height:26px"><input type="url" name="url" required placeholder="https://example.com/game" value="${esc(initial)}" aria-label="URL to load"><button aria-label="Go"><span class="aero-icon aero-icon--globe"></span></button></div>
        <button class="aero-btn aero-btn--green">Launch</button></div>
      <fieldset class="aero-fieldset"><legend>Routing mode</legend><div class="aero-row">
        <label class="aero-radio"><input type="radio" name="routing" value="direct" ${s.routing === 'direct' ? 'checked' : ''}><span class="aero-radio__dot"></span>Direct Embed</label>
        <label class="aero-radio"><input type="radio" name="routing" value="vps" ${s.routing === 'vps' ? 'checked' : ''} ${state.cfg.proxy_enabled ? '' : 'disabled'}><span class="aero-radio__dot"></span>VPS Built-in Proxy${state.cfg.proxy_enabled ? '' : ' (server only)'}</label>
        <label class="aero-radio"><input type="radio" name="routing" value="local" ${s.routing === 'local' ? 'checked' : ''}><span class="aero-radio__dot"></span>Localhost Proxy</label></div>
        <div class="aero-field" style="margin-top:6px"><label class="aero-label" for="wl-local">Localhost proxy URL (saved in this browser)</label><input class="aero-input" id="wl-local" name="localProxy" value="${esc(s.localProxy)}" style="width:100%"></div>
      </fieldset>
      <div class="jpg-muted">Recent: ${recent.length ? recent.map(u => `<a href="#" data-recent="${esc(u)}">${esc(u.replace(/^https?:\/\//, '').slice(0, 40))}</a>`).join(' · ') : 'none yet'}</div>
    </form></div></div>
  <div id="wl-player"></div>
  <div class="aero-content">${callout('info', 'How the routes work',
    `<b>Direct</b> embeds the site as-is. <b>VPS Proxy</b> fetches the page on the JustPlayGames server, removes <code>X-Frame-Options</code> and CSP <code>frame-ancestors</code>, and rewrites links so the site works inside the player (private and loopback addresses are blocked). <b>Localhost Proxy</b> does the same on your own computer: run <code class="aero-code">node local-proxy.js</code> and keep the URL above.`)}</div>`;
  const form = $('#wl-form');
  $('[data-close-loader]').onclick = () => go('/');
  form.addEventListener('click', e => { const a = e.target.closest('[data-recent]'); if (a) { e.preventDefault(); form.url.value = a.dataset.recent; form.requestSubmit(); } });
  form.addEventListener('change', () => { const st = loadSettings(); st.routing = form.routing.value; st.localProxy = form.localProxy.value; saveSettings(st); });
  form.onsubmit = e => {
    e.preventDefault();
    let url = form.url.value.trim(); if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    try { new URL(url); } catch { return toast({ kind: 'error', text: 'Enter a valid web address.' }); }
    const st = loadSettings(); st.routing = form.routing.value; st.localProxy = form.localProxy.value; saveSettings(st);
    localStorage.setItem('jpg-web-recent', JSON.stringify([url, ...recent.filter(u => u !== url)].slice(0, 6)));
    const host = new URL(url).host;
    const pseudo = { slug: 'web-' + host.replace(/[^a-z0-9]+/gi, '-').toLowerCase(), title: host, format: 'web', link_url: url, orientation: 'landscape', thumbnail_url: '' };
    state.player?.destroy();
    state.player = mountPlayer($('#wl-player'), pseudo, state.cfg, { autoplay: true, noFavorite: true, routing: st.routing, play: { format: 'web', entrypoint: url, game_origin: state.cfg.game_origin }, onClose: () => { state.player?.destroy(); $('#wl-player').innerHTML = ''; } });
    setStatus(`Web Loader: ${host} via ${st.routing}`);
  };
  if (initial) form.requestSubmit();
}

/* =================================================================== upload */
function gameFieldsHtml(g = {}) {
  return `<div class="jpg-form__row">
      <div class="aero-field"><label class="aero-label" for="gf-title">Title *</label><input class="aero-input" id="gf-title" name="title" required maxlength="120" value="${esc(g.title || '')}"></div>
      ${g.slug ? `<div class="aero-field"><span class="aero-label">Slug (address)</span><input class="aero-input" value="${esc(g.slug)}" disabled></div>` : `<div class="aero-field"><label class="aero-label" for="gf-slug">Slug (optional)</label><input class="aero-input" id="gf-slug" name="slug" maxlength="64" pattern="[a-z0-9-]*" placeholder="auto from title"></div>`}
    </div>
    <div class="aero-field"><label class="aero-label" for="gf-desc">Description</label><textarea class="aero-input" id="gf-desc" name="description" maxlength="5000">${esc(g.description || '')}</textarea></div>
    <div class="jpg-form__row">
      <div class="aero-field"><label class="aero-label" for="gf-cat">Category</label><select class="aero-select" id="gf-cat" name="category">${CATEGORIES.map(c => `<option ${g.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="aero-field"><label class="aero-label" for="gf-tags">Tags (comma separated)</label><input class="aero-input" id="gf-tags" name="tags" value="${esc((g.tags || []).join(', '))}" placeholder="platformer, physics"></div>
    </div>
    <div class="jpg-form__row">
      <div class="aero-field"><label class="aero-label" for="gf-dev">Developer</label><input class="aero-input" id="gf-dev" name="developer" maxlength="120" value="${esc(g.developer || '')}"></div>
      <div class="aero-field"><label class="aero-label" for="gf-or">Card shape</label><select class="aero-select" id="gf-or" name="orientation"><option value="landscape">Landscape</option><option value="vertical" ${g.orientation === 'vertical' ? 'selected' : ''}>Vertical (phone game)</option></select></div>
    </div>
    <div class="aero-field"><label class="aero-label" for="gf-ctl">Controls</label><input class="aero-input" id="gf-ctl" name="controls" maxlength="1000" value="${esc(g.controls || '')}" placeholder="Arrow keys to move, Space to jump"></div>
    <div class="aero-field"><span class="aero-label">Thumbnail ${g.slug ? '(leave empty to keep the current one)' : '(optional — a glossy one is generated if empty)'}</span>
      <div class="jpg-drop"><img class="jpg-thumbprev" id="thumb-prev" src="${esc(A(g.thumbnail_url || 'img/logo-orb.svg'))}" alt=""><div><input type="file" name="thumbnail" accept=".png,.jpg,.jpeg,.webp,.gif,image/*" id="gf-thumb"><p class="aero-help">PNG, JPEG, WebP or GIF · saved as <code>thumbnail.&lt;ext&gt;</code></p></div></div></div>`;
}
function wireThumbPreview(root) {
  root.querySelector('#gf-thumb')?.addEventListener('change', e => { const f = e.target.files[0]; if (f) root.querySelector('#thumb-prev').src = URL.createObjectURL(f); });
}

async function uploadView() {
  crumbs([['Upload a Game']]);
  if (!state.me?.user) { view.innerHTML = needLogin('You need an account to upload games. Anyone can browse and play without one.'); wireNeedLogin(); return; }
  view.innerHTML = `
  <div class="aero-columns aero-columns--two" style="grid-template-columns:minmax(0,1fr) 250px">
  <div class="aero-glass aero-window">
    <div class="aero-window__titlebar"><span class="aero-window__icon aero-icon aero-icon--disk"></span><span class="aero-window__title">Upload a Game — JustPlayGames</span>
      <div class="aero-window__controls"><button class="aero-wc aero-wc--min" disabled aria-label="Minimize"></button><button class="aero-wc aero-wc--max" disabled aria-label="Maximize"></button><button class="aero-wc aero-wc--close" aria-label="Close" data-cancel></button></div></div>
    <div class="aero-window__body">
      <div class="aero-tabs" style="padding:8px 8px 0">
        <div class="aero-tablist" role="tablist"><button class="aero-tab" role="tab" id="tab-file" aria-selected="true" aria-controls="src-file" type="button">Game File</button><button class="aero-tab" role="tab" id="tab-url" aria-selected="false" aria-controls="src-url" type="button">Web URL</button></div>
      </div>
      <form class="aero-window__content jpg-form" id="up-form">
        <div class="aero-tabpanel" role="tabpanel" id="src-file" aria-labelledby="tab-file">
          <div class="jpg-drop" id="drop"><span class="aero-icon aero-icon--24 aero-icon--disk"></span><div style="flex:1">
            <input type="file" name="game" id="up-file" accept=".zip,.html,.htm,.swf,.nes,.sfc,.smc,.gba,.gb,.gbc,.n64,.z64,.v64,.md,.gen,.smd,.nds,.jsdos,.sb3">
            <p class="aero-help">Drag a file here. ZIP (HTML5, Unity WebGL, Godot, PICO-8 or DOS), HTML, SWF, ROM, .jsdos or .sb3 · max ${state.cfg.max_upload_mb || 512} MB</p></div></div>
          <div class="jpg-form__row" style="margin-top:8px">
            <div class="aero-field"><label class="aero-label" for="up-kind">Package type</label><select class="aero-select" id="up-kind" name="kind">
              <option value="auto">Auto-detect</option><option value="zip">HTML5 ZIP bundle</option><option value="dos-zip">DOS game ZIP</option><option value="html">Single HTML file</option><option value="swf">Flash SWF</option><option value="rom">Console ROM</option><option value="jsdos">js-dos bundle</option><option value="sb3">Scratch project</option></select></div>
            <div class="aero-field"><label class="aero-label" for="up-entry">ZIP entry HTML (optional)</label><input class="aero-input" id="up-entry" name="entry" placeholder="e.g. build/index.html"></div>
          </div>
        </div>
        <div class="aero-tabpanel" role="tabpanel" id="src-url" aria-labelledby="tab-url" hidden>
          <div class="aero-field"><label class="aero-label" for="up-url">Game URL</label><input class="aero-input" type="url" id="up-url" name="url" placeholder="https://example.com/game/"></div>
          <p class="aero-help">Players can open it Direct, through the VPS proxy or a localhost proxy.</p>
        </div>
        ${gameFieldsHtml({})}
        <div id="up-progress" hidden><div class="aero-progress-label"><span id="up-label">Uploading…</span><span id="up-pct">0%</span></div><div class="aero-progress"><div class="aero-progress__bar" id="up-bar" style="--value:0%"></div></div></div>
        <div id="up-err"></div>
        <div class="jpg-form__actions"><button class="aero-btn" type="button" data-cancel>Cancel</button><button class="aero-btn aero-btn--green aero-btn--default">${icon('upload')} Upload Game</button></div>
      </form></div></div>
    <aside class="aero-columns__side">
      <section class="aero-module"><div class="aero-module__head">Supported Formats</div><div class="aero-module__body"><ul class="aero-module__list">
        <li>${pill('flash')} .swf via Ruffle</li><li>${pill('html5')} .zip / .html (Unity, Godot, PICO-8)</li><li>${pill('rom')} NES, SNES, GB/GBC/GBA, N64, Genesis, DS</li><li>${pill('dos')} .jsdos or DOS .zip</li><li>${pill('scratch')} .sb3 via TurboWarp</li><li>${pill('web')} any web URL</li></ul></div></section>
      <section class="aero-module aero-module--silver"><div class="aero-module__head">VPS Shortcut</div><div class="aero-module__body">Have SSH access? Copy a folder like <code class="aero-code">games/my-game/</code> with <code class="aero-code">index.html</code> or <code class="aero-code">game.swf</code>, an optional <code class="aero-code">meta.json</code> and <code class="aero-code">thumbnail.png</code> into <code class="aero-code">storage/games/</code>. The live indexer lists it within a second.</div></section>
    </aside></div>`;
  const form = $('#up-form');
  let mode = 'file';
  $$('.aero-tab').forEach(t => t.onclick = () => { mode = t.id === 'tab-url' ? 'url' : 'file'; $$('.aero-tab').forEach(x => x.setAttribute('aria-selected', String(x === t))); $('#src-file').hidden = mode !== 'file'; $('#src-url').hidden = mode !== 'url'; });
  $$('[data-cancel]').forEach(b => b.onclick = () => go('/'));
  wireThumbPreview(form);
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', e => { if (e.dataTransfer.files[0]) { $('#up-file').files = e.dataTransfer.files; $('#up-file').dispatchEvent(new Event('change')); } });
  $('#up-file').addEventListener('change', e => { const f = e.target.files[0]; if (f && !form.title.value) form.title.value = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); });
  form.onsubmit = async e => {
    e.preventDefault();
    $('#up-err').innerHTML = '';
    const fd = new FormData(form);
    if (mode === 'url') { fd.delete('game'); fd.set('kind', 'web'); if (!fd.get('url')) return $('#up-err').innerHTML = callout('error', 'Missing URL', 'Enter the address of the web game.'); }
    else { fd.delete('url'); if (!form.game.files.length) return $('#up-err').innerHTML = callout('error', 'No file chosen', 'Choose a game file to upload.'); }
    if (!form.thumbnail.files.length) fd.delete('thumbnail');
    const btn = form.querySelector('.aero-btn--green'); btn.disabled = true;
    $('#up-progress').hidden = false;
    const bar = $('#up-bar');
    try {
      const g = await api.upload(fd, p => { bar.style.setProperty('--value', Math.round(p * 100) + '%'); $('#up-pct').textContent = Math.round(p * 100) + '%'; if (p >= 1) $('#up-label').textContent = 'Processing and indexing…'; });
      bar.style.setProperty('--value', '100%');
      toast({ kind: 'ok', title: 'Upload complete', text: `${g.title} is live!`, image: g.thumbnail_url });
      go('/game/' + g.slug);
    } catch (err) {
      $('#up-progress').querySelector('.aero-progress').classList.add('aero-progress--error');
      $('#up-err').innerHTML = callout('error', 'Upload failed', esc(err.message));
      btn.disabled = false;
    }
  };
}

/* =================================================================== edit own game */
async function editView(slug) {
  if (!state.me?.user) { crumbs([['Edit']]); view.innerHTML = needLogin(); wireNeedLogin(); return; }
  const g = await api.game(slug);
  crumbs([['My Account', '/account'], [g.title, '/game/' + g.slug], ['Edit']]);
  if (!g.viewer?.can_edit) { view.innerHTML = `<div class="aero-content">${callout('error', 'Not allowed', 'Only the uploader or an admin can edit this game.')}</div>`; return; }
  view.innerHTML = `<div class="aero-glass aero-window">
    <div class="aero-window__titlebar"><span class="aero-window__icon">${icon('edit')}</span><span class="aero-window__title">Edit “${esc(g.title)}”</span>
      <div class="aero-window__controls"><button class="aero-wc aero-wc--min" disabled aria-label="Minimize"></button><button class="aero-wc aero-wc--max" disabled aria-label="Maximize"></button><button class="aero-wc aero-wc--close" aria-label="Close" data-back></button></div></div>
    <div class="aero-window__body">
      <form class="aero-window__content jpg-form" id="ed-form">${gameFieldsHtml(g)}
        <label class="aero-check"><input type="checkbox" name="listed" value="1" ${g.missing ? '' : 'checked'}><span class="aero-check__box"></span>Listed publicly</label>
        <div id="ed-msg"></div>
        <div class="jpg-form__actions"><button class="aero-btn" type="button" data-back>Cancel</button><button class="aero-btn aero-btn--primary aero-btn--default">Save Changes</button></div></form>
      <form class="aero-window__content jpg-form" id="rp-form" style="border-top:1px solid #c9d4e2">
        <h3 class="aero-h3">Replace game file or URL</h3>
        ${g.format === 'web' ? `<div class="aero-field"><label class="aero-label" for="rp-url">New URL</label><input class="aero-input" id="rp-url" name="url" type="url" value="${esc(g.link_url || '')}"></div>`
          : `<div class="jpg-drop"><input type="file" name="game" accept=".zip,.html,.htm,.swf,.nes,.sfc,.smc,.gba,.gb,.gbc,.n64,.z64,.v64,.md,.gen,.smd,.nds,.jsdos,.sb3"><select class="aero-select" name="kind"><option value="auto">Auto-detect</option><option value="zip">HTML5 ZIP</option><option value="dos-zip">DOS ZIP</option></select></div>
             <div class="aero-field"><label class="aero-label" for="rp-url2">…or switch to a web URL</label><input class="aero-input" id="rp-url2" name="url" type="url" placeholder="https://"></div>`}
        <div id="rp-msg"></div>
        <div class="jpg-form__actions"><button class="aero-btn aero-btn--green">Replace</button></div></form>
      <div class="aero-window__footer" style="justify-content:space-between"><span class="jpg-muted">Changes are written to <code>meta.json</code> and re-indexed live.</span><button class="aero-btn" id="ed-del">${icon('trash')} Delete Game…</button></div>
    </div></div>`;
  $$('[data-back]').forEach(b => b.onclick = () => go('/game/' + g.slug));
  const ef = $('#ed-form'); wireThumbPreview(ef);
  ef.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(ef); if (!ef.thumbnail.files.length) fd.delete('thumbnail');
    fd.set('listed', ef.listed.checked ? '1' : '0');
    try { await api.editGame(g.slug, fd); $('#ed-msg').innerHTML = callout('ok', 'Saved', 'Your changes are live in the index.'); toast({ kind: 'ok', text: 'Game updated' }); }
    catch (err) { $('#ed-msg').innerHTML = callout('error', 'Could not save', esc(err.message)); }
  };
  $('#rp-form').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get('game') && !fd.get('game').size) fd.delete('game');
    try { await api.replaceGame(g.slug, fd); $('#rp-msg').innerHTML = callout('ok', 'Replaced', 'The new version is live.'); }
    catch (err) { $('#rp-msg').innerHTML = callout('error', 'Could not replace', esc(err.message)); }
  };
  $('#ed-del').onclick = async () => {
    if (!(await confirmBox('Delete game', `Delete “${g.title}” and all of its files permanently?`, 'Delete', true))) return;
    try { await api.deleteGame(g.slug); toast({ kind: 'ok', text: `${g.title} deleted` }); go('/account?tab=games'); } catch (err) { toast({ kind: 'error', text: err.message }); }
  };
}

/* =================================================================== account */
async function accountView() {
  crumbs([['My Account']]);
  if (!state.me?.user) { view.innerHTML = needLogin(); wireNeedLogin(); return; }
  const u = state.me.user;
  const tab = currentQuery().get('tab') || 'profile';
  const tabs = [['profile', 'Profile'], ['password', 'Change Password'], ['games', 'My Uploaded Games'], ['favorites', 'Favorites'], ['history', 'Play History']];
  view.innerHTML = `<div class="aero-glass aero-window">
    <div class="aero-window__titlebar"><span class="aero-window__icon">${icon('user')}</span><span class="aero-window__title">Account Settings — ${esc(u.username)}</span>
      <div class="aero-window__controls"><button class="aero-wc aero-wc--min" disabled aria-label="Minimize"></button><button class="aero-wc aero-wc--max" disabled aria-label="Maximize"></button><button class="aero-wc aero-wc--close" aria-label="Close" id="acc-close"></button></div></div>
    <div class="aero-window__body"><div class="aero-tabs" style="padding:8px 8px 0"><div class="aero-tablist" role="tablist">
      ${tabs.map(([k, l]) => `<button class="aero-tab" role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div></div>
      <div class="aero-window__content" id="acc-panel"></div></div></div>`;
  $('#acc-close').onclick = () => go('/');
  const show = async k => {
    $$('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === k)));
    history.replaceState(null, '', STATIC ? '#/account?tab=' + k : 'account?tab=' + k);
    const p = $('#acc-panel');
    if (k === 'profile') return profileTab(p);
    if (k === 'password') return passwordTab(p);
    p.innerHTML = '<div class="aero-progress aero-progress--indeterminate"><div class="aero-progress__bar"></div></div>';
    if (k === 'games') {
      const games = await api.myGames();
      p.innerHTML = games.length ? `<div class="aero-table-wrap"><table class="aero-table"><thead><tr><th><span>Game</span></th><th><span>Format</span></th><th><span>Category</span></th><th><span>Plays</span></th><th><span>Rating</span></th><th><span>Actions</span></th></tr></thead><tbody>
        ${games.map(g => `<tr><td><a href="${L('/game/' + g.slug)}" data-link>${esc(g.title)}</a>${g.missing ? ' <span class="aero-badge aero-badge--amber">files missing</span>' : ''}</td><td>${pill(g.format)}</td><td>${esc(g.category)}</td><td class="is-num">${fmtNum(g.plays)}</td><td>${stars(g.rating.average, g.rating.count)}</td>
          <td><a class="aero-btn aero-btn--toolbar" href="${L('/edit/' + g.slug)}" data-link title="Edit">${icon('edit')}</a><button class="aero-btn aero-btn--toolbar" data-del="${esc(g.slug)}" data-title="${esc(g.title)}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}
        </tbody></table></div>` : `<div class="jpg-empty">You have not uploaded any games yet. <a href="${L('/upload')}" data-link>Upload one now</a>.</div>`;
      p.onclick = async e => {
        const b = e.target.closest('[data-del]'); if (!b) return;
        if (!(await confirmBox('Delete game', `Delete “${b.dataset.title}” permanently?`, 'Delete', true))) return;
        try { await api.deleteGame(b.dataset.del); b.closest('tr').remove(); toast({ kind: 'ok', text: 'Game deleted' }); } catch (err) { toast({ kind: 'error', text: err.message }); }
      };
    } else if (k === 'favorites') {
      p.innerHTML = grid(await api.favorites(), 'No favorites yet. Click the heart in any game player.');
    } else if (k === 'history') {
      const list = await api.history();
      p.innerHTML = (list.length ? `<div class="aero-row" style="margin-bottom:8px"><span class="jpg-spacer"></span><button class="aero-btn" id="clear-h">Clear History</button></div>
        <div class="aero-table-wrap"><table class="aero-table"><thead><tr><th><span>Game</span></th><th><span>Format</span></th><th><span>Last played</span></th><th><span>Times</span></th></tr></thead><tbody>
        ${list.map(g => `<tr><td><a href="${L('/game/' + g.slug)}" data-link>${esc(g.title)}</a></td><td>${pill(g.format)}</td><td>${timeAgo(g.last_played)}</td><td class="is-num">${g.times}</td></tr>`).join('')}</tbody></table></div>` : '<div class="jpg-empty">Nothing played yet.</div>');
      $('#clear-h')?.addEventListener('click', async () => { await api.clearHistory(); show('history'); });
    }
  };
  $$('[data-tab]').forEach(b => b.onclick = () => show(b.dataset.tab));
  show(tab);
}
function profileTab(p) {
  const u = state.me.user;
  const preset = /^preset:(\d)$/.exec(u.avatar || '')?.[1];
  p.innerHTML = `<form class="jpg-form" id="pf-form">
    <div class="jpg-badgecard"><img class="jpg-badgecard__av" id="pf-av" src="${esc(A(u.avatar_url))}" alt="">
      <div class="aero-stack"><span class="aero-label">Glossy Aero avatar</span>
        <div class="jpg-avatars">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<button type="button" data-av="${n}" aria-pressed="${preset === String(n)}" aria-label="Avatar ${n}"><img src="img/avatars/${n}.svg" alt=""></button>`).join('')}</div>
        <div class="aero-row"><span class="aero-label">…or upload your own:</span><input type="file" id="pf-upload" accept=".png,.jpg,.jpeg,.webp,.gif"></div></div></div>
    <div class="jpg-form__row">
      <div class="aero-field"><label class="aero-label" for="pf-name">Display name</label><input class="aero-input" id="pf-name" name="display_name" maxlength="40" value="${esc(u.display_name || '')}"></div>
      <div class="aero-field"><label class="aero-label" for="pf-mail">E-mail</label><input class="aero-input" id="pf-mail" name="email" type="email" value="${esc(u.email || '')}"></div></div>
    <div class="aero-field"><label class="aero-label" for="pf-bio">Bio</label><textarea class="aero-input" id="pf-bio" name="bio" maxlength="500" placeholder="Tell players about yourself — **bold** and *italic* work">${esc(u.bio || '')}</textarea></div>
    <div id="pf-msg"></div>
    <div class="jpg-form__actions"><a class="aero-btn" href="${L('/u/' + encodeURIComponent(u.username))}" data-link>View Public Profile</a><button class="aero-btn aero-btn--primary aero-btn--default">Save Profile</button></div></form>`;
  const f = $('#pf-form');
  let avatar;
  f.querySelector('.jpg-avatars').onclick = e => { const b = e.target.closest('[data-av]'); if (!b) return; avatar = 'preset:' + b.dataset.av; $$('[data-av]', f).forEach(x => x.setAttribute('aria-pressed', String(x === b))); $('#pf-av').src = `img/avatars/${b.dataset.av}.svg`; };
  $('#pf-upload').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try { state.me = await api.uploadAvatar(file); renderAccountNav(); $('#pf-av').src = A(state.me.user.avatar_url); $$('[data-av]', f).forEach(x => x.setAttribute('aria-pressed', 'false')); toast({ kind: 'ok', text: 'Avatar uploaded' }); }
    catch (err) { $('#pf-msg').innerHTML = callout('error', 'Avatar upload failed', esc(err.message)); }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    try { state.me = await api.updateProfile({ display_name: f.display_name.value, email: f.email.value, bio: f.bio.value, ...(avatar ? { avatar } : {}) }); renderAccountNav(); $('#pf-msg').innerHTML = callout('ok', 'Profile saved', 'Your profile has been updated.'); }
    catch (err) { $('#pf-msg').innerHTML = callout('error', 'Could not save', esc(err.message)); }
  };
}
function passwordTab(p) {
  p.innerHTML = `<form class="jpg-form" id="pw-form" style="max-width:380px">
    ${callout('info', 'Change your password', 'For your security, all of your other signed-in sessions are signed out after a change.')}
    <input type="text" name="username" value="${esc(state.me.user.username)}" autocomplete="username" hidden>
    <div class="aero-field"><label class="aero-label" for="pw-cur">Current password</label><input class="aero-input" id="pw-cur" name="current" type="password" required autocomplete="current-password"></div>
    <div class="aero-field"><label class="aero-label" for="pw-new">New password</label><input class="aero-input" id="pw-new" name="next" type="password" required minlength="8" autocomplete="new-password">
      <div class="aero-progress is-static" style="margin-top:4px"><div class="aero-progress__bar" id="pw-meter" style="--value:0%"></div></div><p class="aero-help" id="pw-hint">At least 8 characters, with a letter and a number.</p></div>
    <div class="aero-field"><label class="aero-label" for="pw-again">Confirm new password</label><input class="aero-input" id="pw-again" name="again" type="password" required autocomplete="new-password"></div>
    <div id="pw-msg"></div>
    <div class="jpg-form__actions"><button class="aero-btn aero-btn--primary aero-btn--default">Change Password</button></div></form>`;
  const f = $('#pw-form');
  f.next.addEventListener('input', () => {
    const v = f.next.value; let score = 0;
    if (v.length >= 8) score++; if (v.length >= 12) score++; if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++; if (/\d/.test(v)) score++; if (/[^A-Za-z0-9]/.test(v)) score++;
    const bar = $('#pw-meter'); bar.style.setProperty('--value', score * 20 + '%');
    bar.parentElement.classList.toggle('aero-progress--error', score <= 2); bar.parentElement.classList.toggle('aero-progress--paused', score === 3);
    $('#pw-hint').textContent = ['Too short', 'Weak', 'Weak', 'Fair', 'Strong', 'Very strong'][score];
  });
  f.onsubmit = async e => {
    e.preventDefault();
    if (f.next.value !== f.again.value) { $('#pw-msg').innerHTML = callout('error', 'Passwords do not match', 'Type the same new password twice.'); return; }
    try { const r = await api.changePassword(f.current.value, f.next.value); state.me = { user: r.user, csrf_token: r.csrf_token }; f.reset(); $('#pw-msg').innerHTML = callout('ok', 'Password changed', esc(r.message)); }
    catch (err) { $('#pw-msg').innerHTML = callout('error', 'Could not change password', esc(err.message)); }
  };
}

/* =================================================================== public profile */
async function profileView(name) {
  const p = await api.user(name).catch(e => { if (e.status === 404) return null; throw e; });
  if (!p) { crumbs([['Player not found']]); view.innerHTML = `<div class="aero-content">${callout('warn', 'Player not found', 'No player with that name.')}</div>`; return; }
  crumbs([['Players'], [p.display_name || p.username]]);
  view.innerHTML = `<div class="aero-columns aero-columns--two" style="grid-template-columns:250px minmax(0,1fr)">
    <aside class="aero-columns__side"><section class="aero-module"><div class="aero-module__head">${esc(p.display_name || p.username)}</div><div class="aero-module__body" style="text-align:center">
      <img class="jpg-badgecard__av" src="${esc(A(p.avatar_url))}" alt="" style="width:128px;height:128px">
      <p style="margin:8px 0 4px"><b>${esc(p.username)}</b> ${p.is_admin ? '<span class="aero-badge aero-badge--red">Admin</span>' : '<span class="aero-badge">Player</span>'}</p>
      <dl class="jpg-kv" style="text-align:left"><dt>Joined</dt><dd>${p.joined ? esc(new Date(p.joined).toLocaleDateString()) : '—'}</dd><dt>Uploads</dt><dd>${p.game_count}</dd><dt>Total plays</dt><dd>${fmtNum(p.total_plays)}</dd></dl>
      <div class="jpg-react" style="margin-top:6px" id="prof-react">${reactButtons('profile', p.id, p.reactions)}</div>
      ${p.is_self ? `<p><a class="aero-btn" href="${L('/account')}" data-link>Edit Profile</a></p>` : ''}</div></section></aside>
    <div class="aero-content"><div class="jpg-section__head"><span class="aero-icon aero-icon--doc"></span><h2>About</h2></div><div class="aero-prose">${p.bio_html || '<span class="jpg-muted">This player has not written a bio yet.</span>'}</div>
      <div class="jpg-section__head" style="margin-top:12px"><span class="aero-icon aero-icon--folder"></span><h2>Uploaded Games</h2><span class="jpg-muted">${p.game_count}</span></div>${grid(p.games, 'No uploads yet.')}
      ${commentsBlock('profile', p.id)}</div></div>`;
  wireReactions($('#prof-react'));
  await loadComments('profile', p.id);
}

/* =================================================================== admin */
async function adminView() {
  crumbs([['Admin & Live Indexer']]);
  if (!state.me?.user?.is_admin && !STATIC) { view.innerHTML = `<div class="aero-content">${callout('error', 'Administrator access required', 'Log in with the admin account set in .env (ADMIN_USERNAME).')}</div>`; return; }
  view.innerHTML = `<div class="aero-glass aero-window">
    <div class="aero-window__titlebar"><span class="aero-window__icon">${icon('shield')}</span><span class="aero-window__title">Live Indexer Control Panel</span>
      <div class="aero-window__controls"><button class="aero-wc aero-wc--min" disabled aria-label="Minimize"></button><button class="aero-wc aero-wc--max" disabled aria-label="Maximize"></button><button class="aero-wc aero-wc--close" aria-label="Close" id="ad-close"></button></div></div>
    <div class="aero-window__body"><div class="aero-window__toolbar"><button class="aero-btn aero-btn--green" id="reindex">${icon('reload')} Re-index Now</button><span class="jpg-spacer"></span><span id="ad-status" class="jpg-muted"></span></div>
      <div class="aero-window__content"><div id="ad-progress" hidden><div class="aero-progress aero-progress--indeterminate"><div class="aero-progress__bar"></div></div></div>
        <dl class="jpg-kv" id="ad-kv"></dl>
        <h3 class="aero-h3" style="margin-top:12px">Recent indexer events</h3><div class="aero-table-wrap" style="max-height:280px"><table class="aero-table"><thead><tr><th><span>Time</span></th><th><span>Event</span></th><th><span>Game</span></th><th><span>Details</span></th></tr></thead><tbody id="ad-log"></tbody></table></div>
        <h3 class="aero-h3" style="margin-top:12px">Import from coolminigames.duckdns.org</h3>
        <p>Run on the server: <code class="aero-code">npm run import:coolminigames -- /path/to/coolminigames.duckdns.org</code> (a site dump) or <code class="aero-code">npm run import:coolminigames -- https://coolminigames.duckdns.org</code> (live API). Imported folders land in <code class="aero-code">storage/games/</code> and are indexed live.</p>
        <h3 class="aero-h3" style="margin-top:12px">Users</h3><div class="aero-table-wrap" style="max-height:220px"><table class="aero-table"><thead><tr><th><span>ID</span></th><th><span>Username</span></th><th><span>E-mail</span></th><th><span>Role</span></th><th><span>Joined</span></th></tr></thead><tbody id="ad-users"></tbody></table></div>
      </div></div></div>`;
  $('#ad-close').onclick = () => go('/');
  const render = s => {
    $('#ad-kv').innerHTML = `<dt>Status</dt><dd><span class="jpg-dot ${s.active ? '' : 'jpg-dot--off'}" style="display:inline-block"></span> ${s.active ? 'Watching for changes' : 'Not watching'}</dd><dt>Folder</dt><dd><code class="aero-code">${esc(s.dir || 'catalog snapshot')}</code></dd>
      <dt>Games online</dt><dd>${fmtNum(s.online)} of ${fmtNum(s.total)}</dd><dt>Last full scan</dt><dd>${s.last_scan ? esc(new Date(s.last_scan).toLocaleString()) : '—'}</dd>`;
    $('#ad-log').innerHTML = (s.log || []).map(l => `<tr><td>${esc(new Date(l.at).toLocaleTimeString())}</td><td>${esc(l.kind)}</td><td>${l.slug ? `<a href="${L('/game/' + l.slug)}" data-link>${esc(l.slug)}</a>` : ''}</td><td>${esc(l.msg || '')}</td></tr>`).join('') || '<tr><td colspan="4">No events yet.</td></tr>';
    state.counts = { online: s.online, total: s.total }; statusBar(s);
  };
  render(await api.indexStatus());
  api.users().then(users => { $('#ad-users').innerHTML = users.map(u => `<tr><td class="is-num">${u.id}</td><td><a href="${L('/u/' + encodeURIComponent(u.username))}" data-link>${esc(u.username)}</a></td><td>${esc(u.email || '')}</td><td>${u.is_admin ? 'Admin' : 'Player'}</td><td>${esc(String(u.created_at).slice(0, 10))}</td></tr>`).join(''); }).catch(() => {});
  $('#reindex').onclick = async () => {
    $('#ad-progress').hidden = false; $('#reindex').disabled = true;
    try { const s = await api.reindex(); render(s); toast({ kind: 'ok', title: 'Live Indexer', text: `Re-index complete: ${s.online} games online` }); }
    catch (err) { toast({ kind: 'error', text: err.message }); }
    finally { $('#ad-progress').hidden = true; $('#reindex').disabled = false; }
  };
}

/* =================================================================== boot */
(async function main() {
  setupTheme(); setupSearch();
  if (STATIC) { $('#ds-link').href = 'design-system.html'; $('#sitemap-link').remove(); }
  try {
    [state.me, state.cfg, state.cats] = await Promise.all([api.me(), api.config(), api.categories()]);
  } catch (e) {
    view.innerHTML = `<div class="aero-content">${callout('error', 'Cannot reach the JustPlayGames server', esc(e.message))}</div>`; return;
  }
  const st = await api.stats().catch(() => null);
  if (st) state.counts = { online: st.online, total: st.total };
  renderAccountNav(); renderMenus(); statusBar(st?.indexer || {}); setupEvents();
  await route();
})();
