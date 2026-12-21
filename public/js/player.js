// Aero Game Window: player chrome + hamburger settings drawer. Every setting is wired to a
// real mechanism: the in-frame shim (FPS cap, counter, virtual GPU, render scale, pixelation,
// mute/pause), iframe CSS (aspect, brightness, contrast), runtime query options (Ruffle,
// EmulatorJS) or the routing URL (Direct / VPS proxy / Localhost proxy).
import { esc, icon, pill, stars, fmtNum, L, A, callout, toast, setStatus } from './ui.js';
import { api, STATIC } from './api.js';

const KEY = 'jpg-player-settings';
const DEFAULTS = {
  fps: 0, counter: false, gpu: 'auto', scale: 1, pixelated: false,
  routing: 'direct', localProxy: 'http://localhost:8080/proxy?url=',
  quality: 'high', letterbox: 'on', menu: 'on', bg: '', shader: 'none',
  aspect: 'fit', muted: false, paused: false, brightness: 100, contrast: 100,
};
export function loadSettings() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; } }
export function saveSettings(s) { localStorage.setItem(KEY, JSON.stringify(s)); }
const shimSettings = s => ({ fps: s.fps, counter: s.counter, gpu: s.gpu, scale: s.scale, pixelated: s.pixelated, muted: s.muted, paused: s.paused });

const RUNTIME = { flash: 'Ruffle (WebAssembly)', html5: 'Browser iframe', web: 'Web page', rom: 'EmulatorJS', dos: 'js-dos', scratch: 'TurboWarp' };
const abs = u => { try { return new URL(u, document.baseURI).href; } catch { return u; } };

/** Read the browser's real WebGL renderer and decide if hardware acceleration is on. */
export function gpuDiagnostics() {
  const out = { webgl: false, webgl2: false, renderer: 'unavailable', vendor: '', software: true, caveat: false };
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (gl) {
      out.webgl = true; out.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      out.renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      out.vendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      const strict = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true });
      out.caveat = !strict;
      out.software = out.caveat || /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i.test(out.renderer);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {}
  return out;
}

export function buildSrc(game, play, cfg, s) {
  const origin = play.game_origin ? play.game_origin + '/' : '';
  const runtime = (name, params) => `${origin || abs('./')}runtime/${name}.html?` + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString();
  const src = play.entrypoint ? abs(play.entrypoint) : '';
  switch (play.format) {
    case 'html5': return src;
    case 'flash': return runtime('flash', { src, quality: s.quality, letterbox: s.letterbox, menu: s.menu, bg: s.bg, ruffle_cdn: cfg.ruffle_fallback_cdn });
    case 'rom': return runtime('emulator', { src, core: play.core || game.core, cdn: cfg.emulatorjs_cdn, shader: s.shader, name: game.slug });
    case 'dos': return runtime('dos', { src, cdn: cfg.jsdos_cdn });
    case 'scratch': return runtime('scratch', { src, embed: cfg.turbowarp_embed });
    case 'web': return routeUrl(play.entrypoint, s.routing, cfg, s);
    default: return src;
  }
}
export function routeUrl(url, routing, cfg, s) {
  if (routing === 'vps' && cfg.proxy_enabled) return cfg.proxy_prefix + encodeURIComponent(url);
  if (routing === 'local') return (s.localProxy || DEFAULTS.localProxy) + encodeURIComponent(url);
  return url;
}

function seg(name, options, current) {
  return `<div class="jpg-seg" role="group" data-seg="${name}">${options.map(([v, label]) =>
    `<button type="button" class="aero-btn" data-v="${esc(v)}" aria-pressed="${String(v) === String(current)}">${esc(label)}</button>`).join('')}</div>`;
}

/**
 * Mount a player. game: serialized game (or a pseudo game for the Web Loader).
 * opts.autoplay: skip the splash. opts.onClose: titlebar close handler.
 */
export function mountPlayer(container, game, cfg, opts = {}) {
  const s = loadSettings();
  if (opts.routing) s.routing = opts.routing;
  const isWeb = game.format === 'web';
  let play = null, frame = null, lastStats = null, blobUrl = null;
  const viewer = game.viewer || {};
  const el = document.createElement('div');
  el.className = 'aero-glass aero-window jpg-player';
  el.innerHTML = `
  <div class="aero-window__titlebar">
    <span class="aero-window__icon">${icon('controller')}</span>
    <span class="aero-window__title">${esc(game.title)} — JustPlayGames Player</span>
    <div class="aero-window__controls">
      <button class="aero-wc aero-wc--min" aria-label="Minimize player" data-act="min"></button>
      <button class="aero-wc aero-wc--max" aria-label="Theater mode" data-act="theater"></button>
      <button class="aero-wc aero-wc--close" aria-label="Close player" data-act="close"></button>
    </div>
  </div>
  <div class="aero-window__body">
    <div class="jpg-player__toolbar">
      ${pill(game.format)}
      <span class="jpg-player__meta">
        ${game.uploader ? `by <a href="${L('/u/' + encodeURIComponent(game.uploader.username))}" data-link>${esc(game.uploader.display_name || game.uploader.username)}</a>` : ''}
        ${game.id != null ? `<span data-plays="${esc(game.slug)}">${fmtNum(game.plays)} plays</span> ${stars(game.rating?.average || 0, game.rating?.count)}` : `<span>${esc(hostOf(game.link_url))}</span>`}
      </span>
      <span class="jpg-spacer"></span>
      ${game.id != null && !opts.noFavorite ? `<button class="aero-btn aero-btn--toolbar ${viewer.favorite ? 'is-on' : ''}" data-act="fav" aria-pressed="${!!viewer.favorite}" title="Favorite">${icon(viewer.favorite ? 'heart' : 'heartOff')}</button>` : ''}
      <button class="aero-btn aero-btn--toolbar" data-act="newtab" title="Open in New Tab">${icon('newtab')}</button>
      <button class="aero-btn aero-btn--toolbar" data-act="reload" title="Reload game">${icon('reload')}</button>
      <button class="aero-btn aero-btn--toolbar ${s.muted ? 'is-on' : ''}" data-act="mute" title="Mute" aria-pressed="${s.muted}">${icon(s.muted ? 'mute' : 'sound')}</button>
      <span class="jpg-sep"></span>
      <button class="aero-btn aero-btn--toolbar" data-act="theater" title="Theater Mode">${icon('theater')}</button>
      <button class="aero-btn aero-btn--toolbar" data-act="fullscreen" title="Fullscreen">${icon('fullscreen')}</button>
      <button class="aero-btn aero-btn--toolbar" data-act="drawer" title="Player settings" aria-expanded="false" aria-controls="jpg-drawer">${icon('menu')}</button>
    </div>
    <div class="jpg-player__stage" data-aspect="${esc(s.aspect)}" data-orientation="${esc(game.orientation || 'landscape')}" data-pixelated="${s.pixelated ? 1 : 0}">
      <div class="jpg-player__splash" style="background-image:url('${esc(A(game.thumbnail_url || ''))}')">
        <button class="jpg-play-orb" data-act="start" aria-label="Play ${esc(game.title)}"></button>
        <div class="jpg-splash-title">${esc(game.title)}</div>
        <div class="jpg-muted" style="color:#dfefff">${esc(RUNTIME[game.format] || '')}${isWeb ? ' · routing: ' + routingLabel(s.routing) : ''}</div>
      </div>
    </div>
    <div class="jpg-player__status">
      <span id="ps-runtime">${esc(RUNTIME[game.format] || game.format)}</span>
      <span id="ps-fps">FPS: ${s.fps ? 'cap ' + s.fps : 'uncapped'}</span>
      <span id="ps-gpu">GPU: ${esc(s.gpu)}</span>
      ${isWeb ? `<span id="ps-route">Route: ${routingLabel(s.routing)}</span>` : ''}
      <span id="ps-state" class="jpg-spacer" style="text-align:right">Ready</span>
    </div>
    <aside class="aero-glass jpg-drawer" id="jpg-drawer" aria-label="Player settings" aria-hidden="true">
      <div class="aero-window__titlebar"><span class="aero-window__icon">${icon('gear')}</span><span class="aero-window__title">Player Settings</span>
        <div class="aero-window__controls"><button class="aero-wc aero-wc--close" aria-label="Close settings" data-act="drawer"></button></div></div>
      <div class="jpg-drawer__scroll">${drawerHtml(game, cfg, s)}</div>
    </aside>
  </div>`;
  container.replaceChildren(el);
  const stage = el.querySelector('.jpg-player__stage');
  const drawer = el.querySelector('.jpg-drawer');
  const state = t => { el.querySelector('#ps-state').textContent = t; };

  function frameName() { return 'jpg:' + JSON.stringify(shimSettings(s)); }
  function applyFilters() { if (frame) frame.style.filter = `brightness(${s.brightness}%) contrast(${s.contrast}%)`; }
  function postSettings() { if (frame?.contentWindow) { try { frame.contentWindow.postMessage({ type: 'jpg:settings', settings: shimSettings(s) }, '*'); } catch {} } if (frame) frame.name = frameName(); }
  function persist() { saveSettings(s); }

  async function start() {
    if (play && frame) return reload();
    state('Starting…');
    try {
      play = opts.play || await api.play(game.slug);
      if (play.plays != null) document.querySelectorAll(`[data-plays="${CSS.escape(game.slug)}"]`).forEach(n => (n.textContent = `${fmtNum(play.plays)} plays`));
    } catch (e) { state('Error'); stage.querySelector('.jpg-player__splash').insertAdjacentHTML('beforeend', `<div style="max-width:420px">${callout('error', 'Could not start the game', esc(e.message))}</div>`); return; }
    load();
  }

  async function srcdocFor() {
    // Uploaded single-file HTML in the GitHub Pages demo: inject the shim and run as srcdoc.
    const html = await (await fetch(play.entrypoint)).text();
    const shim = `<script src="${abs('js/game-shim.js')}"><\/script>`;
    return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + shim) : shim + html;
  }

  async function load() {
    stage.querySelector('.jpg-player__splash')?.remove();
    frame?.remove();
    frame = document.createElement('iframe');
    frame.name = frameName();
    frame.title = game.title;
    frame.allow = 'autoplay; fullscreen; gamepad; clipboard-write; screen-wake-lock; cross-origin-isolated';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-orientation-lock allow-presentation');
    frame.referrerPolicy = 'no-referrer-when-downgrade';
    applyFilters();
    if (play.local_html) frame.srcdoc = await srcdocFor();
    else frame.src = buildSrc(game, play, cfg, s);
    stage.appendChild(frame);
    frame.addEventListener('load', () => { state('Running'); postSettings(); });
    state('Loading…');
    setStatus(`Playing ${game.title}`);
  }
  function reload() { if (!play) return start(); load(); }

  function toggleTheater(force) {
    const on = force ?? !el.classList.contains('is-theater');
    el.classList.toggle('is-theater', on);
    document.querySelector('.jpg-theater-backdrop')?.remove();
    if (on) { const b = document.createElement('div'); b.className = 'jpg-theater-backdrop'; b.onclick = () => toggleTheater(false); document.body.appendChild(b); }
  }
  const onKey = e => { if (e.key === 'Escape' && el.classList.contains('is-theater')) toggleTheater(false); };
  document.addEventListener('keydown', onKey);

  function setDrawer(open) {
    drawer.classList.toggle('is-open', open);
    drawer.setAttribute('aria-hidden', String(!open));
    el.querySelector('[data-act="drawer"][aria-expanded]').setAttribute('aria-expanded', String(open));
    if (open) refreshDiag();
  }

  function openInNewTab() {
    if (!play) { api.play(game.slug).then(p => { play = p; openInNewTab(); }).catch(e => toast({ kind: 'error', title: 'Open in New Tab', text: e.message })); return; }
    if (play.local_html) { fetch(play.entrypoint).then(r => r.blob()).then(b => window.open(URL.createObjectURL(new Blob([b], { type: 'text/html' })), '_blank', 'noopener')); return; }
    window.open(buildSrc(game, play, cfg, s), '_blank', 'noopener');
  }

  async function toggleFav(btn) {
    try {
      const on = btn.getAttribute('aria-pressed') !== 'true';
      await api.favorite(game.slug, on);
      btn.setAttribute('aria-pressed', String(on)); btn.classList.toggle('is-on', on); btn.innerHTML = icon(on ? 'heart' : 'heartOff');
      toast({ kind: 'ok', title: 'Favorites', text: on ? `${game.title} added to your favorites` : `${game.title} removed from favorites`, timeout: 3000 });
    } catch (e) { toast({ kind: 'error', title: 'Favorites', text: e.status === 401 ? 'Log in to save favorites.' : e.message }); }
  }

  el.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'start') start();
    else if (act === 'reload') reload();
    else if (act === 'theater') toggleTheater();
    else if (act === 'fullscreen') { (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.() || el.webkitRequestFullscreen?.())?.catch?.(() => toast({ kind: 'warn', text: 'Fullscreen was blocked by the browser.' })); }
    else if (act === 'drawer') setDrawer(!drawer.classList.contains('is-open'));
    else if (act === 'newtab') openInNewTab();
    else if (act === 'fav') toggleFav(b);
    else if (act === 'mute') { s.muted = !s.muted; persist(); postSettings(); b.classList.toggle('is-on', s.muted); b.setAttribute('aria-pressed', s.muted); b.innerHTML = icon(s.muted ? 'mute' : 'sound'); syncDrawer(); }
    else if (act === 'min') el.classList.toggle('is-minimized');
    else if (act === 'close') { toggleTheater(false); opts.onClose ? opts.onClose() : history.back(); }
    else if (act === 'apply') { persist(); reload(); setDrawer(false); }
    else if (act === 'reset') { Object.assign(s, DEFAULTS, { localProxy: s.localProxy }); persist(); syncDrawer(); applyLive(); }
    else if (act === 'proxycheck') checkProxy();
  });

  /* ----- drawer wiring ----- */
  function applyLive() {
    stage.dataset.aspect = s.aspect; stage.dataset.pixelated = s.pixelated ? 1 : 0;
    applyFilters(); postSettings();
    el.querySelector('#ps-fps').textContent = `FPS: ${lastStats ? lastStats + ' · ' : ''}${s.fps ? 'cap ' + s.fps : 'uncapped'}`;
    el.querySelector('#ps-gpu').textContent = `GPU: ${s.gpu}`;
    const r = el.querySelector('#ps-route'); if (r) r.textContent = `Route: ${routingLabel(s.routing)}`;
  }
  function syncDrawer() { drawer.querySelector('.jpg-drawer__scroll').innerHTML = drawerHtml(game, cfg, s); refreshDiag(); }
  drawer.addEventListener('click', e => {
    const btn = e.target.closest('[data-seg] [data-v]'); if (!btn) return;
    const name = btn.closest('[data-seg]').dataset.seg; let v = btn.dataset.v;
    if (['fps', 'scale'].includes(name)) v = Number(v);
    s[name] = name === 'pixelated' ? v === '1' : v;
    btn.parentElement.querySelectorAll('[data-v]').forEach(x => x.setAttribute('aria-pressed', String(x === btn)));
    persist(); applyLive();
    if (name === 'gpu' || name === 'scale') state('Reload to apply GPU / scale');
  });
  drawer.addEventListener('input', e => {
    const t = e.target; const k = t.name; if (!k) return;
    if (t.dataset.map === 'menu') { s.menu = t.checked ? 'on' : 'off'; persist(); return; }
    if (t.type === 'checkbox') s[k] = t.checked;
    else if (t.type === 'range') { s[k] = Number(t.value); const o = drawer.querySelector(`output[for="${t.id}"]`); if (o) o.textContent = t.value + '%'; }
    else if (t.type === 'radio') { if (t.checked) s[k] = t.value; }
    else s[k] = t.type === 'number' ? Number(t.value) : t.value;
    if (k === 'scale') s.scale = Number(t.value);
    persist(); applyLive();
    if (k === 'muted') { const mb = el.querySelector('[data-act="mute"]'); mb.classList.toggle('is-on', s.muted); mb.innerHTML = icon(s.muted ? 'mute' : 'sound'); }
  });
  async function checkProxy() {
    const out = drawer.querySelector('#proxy-result');
    out.innerHTML = 'Checking…';
    try {
      if (s.routing === 'local') {
        const base = new URL(s.localProxy); const r = await fetch(base.origin + '/health').then(x => x.json());
        out.innerHTML = callout('ok', 'Localhost proxy is running', esc(r.name || base.origin));
      } else {
        const r = await api.proxyCheck(game.link_url || play?.entrypoint);
        out.innerHTML = callout('ok', 'VPS proxy can reach this site', esc(r.url));
      }
    } catch (e) {
      out.innerHTML = callout('error', 'Proxy check failed', esc(s.routing === 'local' ? `Could not reach ${s.localProxy}. Start it with: node local-proxy.js` : e.message));
    }
  }
  function refreshDiag() {
    const box = drawer.querySelector('#gpu-diag'); if (!box) return;
    const d = gpuDiagnostics();
    box.innerHTML = `<div class="jpg-diag">Renderer: ${esc(d.renderer)}<br>Vendor: ${esc(d.vendor || 'n/a')}<br>WebGL: ${d.webgl ? (d.webgl2 ? 'WebGL 2' : 'WebGL 1') : 'not available'} · Hardware acceleration: <b>${d.software ? 'OFF / software' : 'ON'}</b>${lastGl ? `<br>Game context: ${esc(lastGl.type)} on ${esc(lastGl.renderer || '?')}` : ''}</div>` +
      (d.software ? callout('warn', 'Hardware acceleration looks turned off',
        'Your browser is drawing with a software renderer, so 3D games will be slow. In Chrome/Edge open <b>Settings → System</b> and turn on <b>Use graphics acceleration when available</b>, then restart the browser. In Firefox open <b>Settings → General → Performance</b> and tick <b>Use recommended performance settings</b>. Until then, pick <b>Virtual / Software GPU</b> above.') :
        callout('ok', 'GPU acceleration is on', 'Pick <b>High-Performance</b> for 3D games on laptops with two GPUs.'));
  }
  let lastGl = null;
  const onMsg = e => {
    if (!frame || e.source !== frame.contentWindow) return;
    const d = e.data;
    if (d?.type === 'jpg:stats') { lastStats = `${d.fps} fps`; if (d.gl) lastGl = d.gl; el.querySelector('#ps-fps').textContent = `FPS: ${d.fps}${s.fps ? ' / cap ' + s.fps : ''}`; }
  };
  window.addEventListener('message', onMsg);

  if (opts.autoplay) start();
  return {
    el, start, reload,
    destroy() { window.removeEventListener('message', onMsg); document.removeEventListener('keydown', onKey); toggleTheater(false); if (blobUrl) URL.revokeObjectURL(blobUrl); },
  };
}

function hostOf(u) { try { return new URL(u).host; } catch { return ''; } }
function routingLabel(r) { return { direct: 'Direct', vps: 'VPS Proxy', local: 'Localhost Proxy' }[r] || r; }

function drawerHtml(game, cfg, s) {
  const fmt = game.format;
  const formatSection = fmt === 'flash' ? `
    <details open><summary>${icon('play')} Flash (Ruffle)</summary><div class="jpg-drawer__body">
      <div class="aero-field"><label class="aero-label" for="d-q">Quality</label><select class="aero-select" id="d-q" name="quality">${['low', 'medium', 'high', 'best'].map(q => `<option ${s.quality === q ? 'selected' : ''}>${q}</option>`).join('')}</select></div>
      <div class="aero-field"><label class="aero-label">Letterbox</label>${seg('letterbox', [['on', 'On'], ['off', 'Off']], s.letterbox)}</div>
      <label class="aero-check"><input type="checkbox" name="menu_on" ${s.menu !== 'off' ? 'checked' : ''} data-map="menu"><span class="aero-check__box"></span>Right-click context menu</label>
      <div class="aero-field"><label class="aero-label" for="d-bg">Background color (blank = movie default)</label><input class="aero-input" id="d-bg" name="bg" placeholder="#000000" value="${esc(s.bg)}"></div>
      <p class="jpg-muted">Renderer follows the GPU mode: Software → Ruffle <b>canvas</b>, High-Performance → <b>webgl</b>.</p>
      <button class="aero-btn aero-btn--primary" data-act="apply">Apply &amp; Reload</button></div></details>` :
    fmt === 'rom' ? `
    <details open><summary>${icon('controller')} Retro (EmulatorJS)</summary><div class="jpg-drawer__body">
      <div class="aero-field"><label class="aero-label" for="d-sh">Video shader</label><select class="aero-select" id="d-sh" name="shader">
        ${[['none', 'None (sharp)'], ['crt-easymode.glslp', 'CRT Easymode'], ['crt-aperture.glslp', 'CRT Aperture'], ['crt-geom.glslp', 'CRT Geom'], ['crt-mattias.glslp', 'CRT Mattias'], ['2xScaleHQ.glslp', '2xScaleHQ'], ['4xScaleHQ.glslp', '4xScaleHQ'], ['sabr', 'SABR']].map(([v, l]) => `<option value="${v}" ${s.shader === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <p class="jpg-muted"><b>Save states:</b> use the Save State / Load State buttons in the EmulatorJS bar at the bottom of the game (states are kept in this browser).<br>
      <b>Default keys:</b> Arrows = D-pad, X = A, Z = B, A/S = X/Y, Q/W = L/R, Enter = Start, Shift = Select. Change them in the EmulatorJS <i>Controls</i> menu. Gamepads work automatically.</p>
      <button class="aero-btn aero-btn--primary" data-act="apply">Apply &amp; Reload</button></div></details>` :
    fmt === 'dos' ? `<details><summary>DOS (js-dos)</summary><div class="jpg-drawer__body"><p class="jpg-muted">Click inside the game to capture the mouse. js-dos has its own sidebar for keyboard, save files and fullscreen.</p></div></details>` :
    fmt === 'scratch' ? `<details><summary>Scratch (TurboWarp)</summary><div class="jpg-drawer__body"><p class="jpg-muted">An FPS cap of 30 or lower runs the project at 30 FPS; Uncapped turns on TurboWarp's 60 FPS mode. High-Performance GPU enables high-quality pen.</p><button class="aero-btn aero-btn--primary" data-act="apply">Apply &amp; Reload</button></div></details>` : '';
  const proxyOk = !!cfg.proxy_enabled;
  return `
    <details open><summary>${icon('play')} Performance &amp; FPS Cap</summary><div class="jpg-drawer__body">
      <div class="aero-field"><span class="aero-label">FPS limiter</span>${seg('fps', [[0, 'Uncapped'], [60, '60'], [45, '45'], [30, '30'], [15, '15']], s.fps)}</div>
      <label class="aero-check"><input type="checkbox" name="counter" ${s.counter ? 'checked' : ''}><span class="aero-check__box"></span>Show FPS counter overlay</label>
      <p class="jpg-muted">Throttles <code>requestAnimationFrame</code> inside hosted, proxied and Ruffle games. Applies instantly.</p></div></details>
    <details open><summary>${icon('gear')} Virtual GPU &amp; Renderer</summary><div class="jpg-drawer__body">
      <div class="aero-field"><span class="aero-label">Graphics / Virtual GPU mode</span>
        <label class="aero-radio"><input type="radio" name="gpu" value="auto" ${s.gpu === 'auto' ? 'checked' : ''}><span class="aero-radio__dot"></span>Auto (browser default)</label>
        <label class="aero-radio"><input type="radio" name="gpu" value="high" ${s.gpu === 'high' ? 'checked' : ''}><span class="aero-radio__dot"></span>High-Performance Hardware WebGL</label>
        <label class="aero-radio"><input type="radio" name="gpu" value="software" ${s.gpu === 'software' ? 'checked' : ''}><span class="aero-radio__dot"></span>Virtual / Software GPU fallback</label></div>
      <div class="aero-field"><label class="aero-label" for="d-scale">Internal render scale</label>
        <select class="aero-select" id="d-scale" name="scale">${[0.5, 0.75, 1, 1.25, 1.5, 2].map(v => `<option value="${v}" ${Number(s.scale) === v ? 'selected' : ''}>${v.toFixed(2).replace(/0$/, '')}x</option>`).join('')}</select></div>
      <div class="aero-field"><span class="aero-label">Pixel rendering</span>${seg('pixelated', [['0', 'Smooth (default)'], ['1', 'Crisp / Pixelated']], s.pixelated ? '1' : '0')}</div>
      <button class="aero-btn aero-btn--primary" data-act="apply">Apply &amp; Reload</button>
      <div id="gpu-diag"></div></div></details>
    <details ${game.format === 'web' ? 'open' : ''}><summary>${icon('newtab')} Proxy &amp; Network Routing</summary><div class="jpg-drawer__body">
      ${game.format !== 'web' ? '<p class="jpg-muted">Routing applies to Web URL games and the Web Loader. Hosted games always load from the game server.</p>' : ''}
      <label class="aero-radio"><input type="radio" name="routing" value="direct" ${s.routing === 'direct' ? 'checked' : ''}><span class="aero-radio__dot"></span>Direct embed (iframe)</label>
      <label class="aero-radio"><input type="radio" name="routing" value="vps" ${s.routing === 'vps' ? 'checked' : ''} ${proxyOk ? '' : 'disabled'}><span class="aero-radio__dot"></span>VPS built-in proxy${proxyOk ? '' : ' (needs the server)'}</label>
      <label class="aero-radio"><input type="radio" name="routing" value="local" ${s.routing === 'local' ? 'checked' : ''}><span class="aero-radio__dot"></span>Custom localhost proxy</label>
      <div class="aero-field"><label class="aero-label" for="d-lp">Localhost proxy URL</label><input class="aero-input" id="d-lp" name="localProxy" value="${esc(s.localProxy)}"></div>
      <div class="aero-row"><button class="aero-btn aero-btn--primary" data-act="apply">Apply &amp; Reload</button><button class="aero-btn" data-act="proxycheck">Test Route</button></div>
      <div id="proxy-result"></div>
      <p class="jpg-muted">Run your own proxy with <code>node local-proxy.js</code> (included with JustPlayGames).</p></div></details>
    ${formatSection}
    <details open><summary>${icon('sound')} Display &amp; Audio</summary><div class="jpg-drawer__body">
      <div class="aero-field"><span class="aero-label">Aspect ratio</span>${seg('aspect', [['fit', 'Fit'], ['16:9', '16:9'], ['4:3', '4:3'], ['stretch', 'Stretch']], s.aspect)}</div>
      <label class="aero-check"><input type="checkbox" name="muted" ${s.muted ? 'checked' : ''}><span class="aero-check__box"></span>Master mute</label>
      <label class="aero-check"><input type="checkbox" name="paused" ${s.paused ? 'checked' : ''}><span class="aero-check__box"></span>Pause game loop &amp; audio</label>
      <div class="jpg-range"><label for="d-br">Brightness</label><input class="jpg-slider" type="range" id="d-br" name="brightness" min="50" max="150" value="${s.brightness}"><output for="d-br">${s.brightness}%</output></div>
      <div class="jpg-range"><label for="d-ct">Contrast</label><input class="jpg-slider" type="range" id="d-ct" name="contrast" min="50" max="150" value="${s.contrast}"><output for="d-ct">${s.contrast}%</output></div>
      <button class="aero-btn" data-act="reset">Reset All Settings</button></div></details>`;
}

