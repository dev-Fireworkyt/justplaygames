'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');
const config = require('./config');
const { db, now } = require('./db');
const auth = require('./auth');
const indexer = require('./indexer');
const G = require('./games');
const { esc } = require('./text');
const { mimeFor, isSafeSlug, FORMATS } = require('./formats');
const { safeJoin } = require('./upload');
const { handleProxy } = require('../local-proxy');

/* ------------------------------------------------------------ bootstrap */
function seedGames() {
  fs.mkdirSync(config.GAMES_DIR, { recursive: true });
  const marker = path.join(path.dirname(config.DB_PATH), '.seeded');
  if (fs.existsSync(marker) || !fs.existsSync(config.SEED_DIR)) return;
  for (const name of fs.readdirSync(config.SEED_DIR)) {
    const dest = path.join(config.GAMES_DIR, name);
    if (!fs.existsSync(dest)) fs.cpSync(path.join(config.SEED_DIR, name), dest, { recursive: true });
  }
  fs.writeFileSync(marker, now());
  console.log('[seed] starter games copied into', config.GAMES_DIR);
}

function ensureAdmin() {
  const name = config.ADMIN_USERNAME;
  const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(name);
  if (existing) { if (!existing.is_admin) db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(existing.id); return; }
  let pw = config.ADMIN_PASSWORD;
  let generated = false;
  if (!pw || auth.passwordProblem(pw)) { pw = crypto.randomBytes(9).toString('base64url') + '7a'; generated = true; }
  db.prepare('INSERT INTO users (username, email, password_hash, display_name, is_admin, avatar, last_online) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(name, config.ADMIN_EMAIL || null, auth.hashPassword(pw), name, 'preset:3', now());
  console.log(`[auth] admin account "${name}" created${generated ? ` with generated password: ${pw}` : ' (password from ADMIN_PASSWORD)'}`);
}

/* ------------------------------------------------------------ shared */
const securityHeaders = (req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
};

const SHIM_TAG = '<script src="/js/game-shim.js"></script>';
function injectShim(html) {
  if (html.includes('/js/game-shim.js')) return html;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, m => m + SHIM_TAG);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, m => m + SHIM_TAG);
  return SHIM_TAG + html;
}

/** Static file server for /games/<slug>/... with Unity/Godot friendly headers. */
function gameFiles({ imagesOnly = false } = {}) {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel;
    try { rel = decodeURIComponent(req.path); } catch { return res.status(400).end(); }
    const parts = rel.split('/').filter(Boolean);
    if (!parts.length || !isSafeSlug(parts[0])) return res.status(404).end();
    if (imagesOnly) {
      if (parts.length === 2 && /^(thumbnail\.(png|jpe?g|webp|gif)|meta\.json)$/i.test(parts[1])) {
        const f = safeJoin(config.GAMES_DIR, parts.join('/'));
        if (f && fs.existsSync(f)) { res.set('Cache-Control', 'public, max-age=86400'); return res.sendFile(f); }
        return res.status(404).end();
      }
      // Anything playable is served from the isolated game origin.
      return res.redirect(302, config.GAME_ORIGIN + '/games' + req.url);
    }
    let file = safeJoin(config.GAMES_DIR, parts.join('/'));
    if (!file) return res.status(400).end();
    let stat = fs.existsSync(file) ? fs.statSync(file) : null;
    if (stat && stat.isDirectory()) {
      if (!req.path.endsWith('/')) return res.redirect(301, req.baseUrl + req.path + '/' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
      file = path.join(file, 'index.html'); stat = fs.existsSync(file) ? fs.statSync(file) : null;
    }
    const acceptEnc = String(req.get('accept-encoding') || '');
    if (!stat) {
      // Pre-compressed sibling (game.wasm -> game.wasm.br / .gz)
      if (acceptEnc.includes('br') && fs.existsSync(file + '.br')) { res.set('Content-Encoding', 'br'); res.set('Content-Type', mimeFor(file)); res.set('Vary', 'Accept-Encoding'); return res.sendFile(file + '.br'); }
      if (acceptEnc.includes('gzip') && fs.existsSync(file + '.gz')) { res.set('Content-Encoding', 'gzip'); res.set('Content-Type', mimeFor(file)); res.set('Vary', 'Accept-Encoding'); return res.sendFile(file + '.gz'); }
      return res.status(404).type('text/plain').send('Not found');
    }
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    const lower = file.toLowerCase();
    if (/\.html?$/.test(lower)) {
      res.set('Cache-Control', 'no-cache');
      res.type('html');
      return res.send(injectShim(fs.readFileSync(file, 'utf8')));
    }
    if (lower.endsWith('.gz')) res.set('Content-Encoding', 'gzip');
    else if (lower.endsWith('.br')) res.set('Content-Encoding', 'br');
    res.set('Content-Type', mimeFor(file));
    res.set('Cache-Control', 'public, max-age=3600');
    res.sendFile(file, { dotfiles: 'allow' });
  };
}

const proxyLimit = rateLimit({ windowMs: 60 * 1000, limit: 900, standardHeaders: 'draft-7', legacyHeaders: false, message: 'Proxy rate limit reached. Wait a minute.', skip: () => process.env.JPG_DISABLE_RATE_LIMIT === '1' });
function proxyRoute(origin) {
  return (req, res) => {
    if (!config.PROXY_ENABLED) return res.status(503).type('text/plain').send('The VPS proxy is disabled on this server.');
    const target = req.query.url;
    if (!target) return res.status(400).type('text/plain').send('Missing ?url=');
    handleProxy(req, res, String(target), {
      prefix: `${origin}/proxy?url=`, blocklist: config.PROXY_BLOCKLIST, timeoutMs: config.PROXY_TIMEOUT_MS,
      maxBytes: config.PROXY_MAX_BYTES, injectHead: `<script src="${origin}/js/game-shim.js"></script>`,
    });
  };
}

/* ------------------------------------------------------------ game-content origin */
function createGameApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(securityHeaders);
  app.use((req, res, next) => {
    res.set('Content-Security-Policy', `frame-ancestors 'self' ${config.PUBLIC_BASE_URL} ${config.GAME_ORIGIN}`);
    next();
  });
  app.use('/games', gameFiles());
  app.get('/proxy', proxyLimit, proxyRoute(config.GAME_ORIGIN));
  app.use('/runtime', express.static(path.join(config.PUBLIC_DIR, 'runtime'), { maxAge: '1h' }));
  app.use('/vendor', express.static(path.join(config.PUBLIC_DIR, 'vendor'), { maxAge: '7d', setHeaders: res => res.set('Access-Control-Allow-Origin', '*') }));
  app.get('/js/game-shim.js', (req, res) => { res.set('Access-Control-Allow-Origin', '*'); res.sendFile(path.join(config.PUBLIC_DIR, 'js', 'game-shim.js')); });
  app.use('/img', express.static(path.join(config.PUBLIC_DIR, 'img'), { maxAge: '7d' }));
  app.get('/', (req, res) => res.redirect(config.PUBLIC_BASE_URL + '/'));
  app.use((req, res) => res.status(404).type('text/plain').send('Not found'));
  return app;
}

/* ------------------------------------------------------------ portal origin */
const TEMPLATE_FILE = path.join(config.PUBLIC_DIR, 'index.html');
let templateCache = null;
function template() {
  if (!templateCache || process.env.NODE_ENV !== 'production') templateCache = fs.readFileSync(TEMPLATE_FILE, 'utf8');
  return templateCache;
}

function renderShell(req, res, { title, description, image, url, ssr = '', status = 200, extraMeta = '' }) {
  const fullTitle = title ? `${title} - JustPlayGames` : 'JustPlayGames - Free Flash, HTML5 & Retro Games';
  const desc = (description || 'Play free Flash, HTML5, retro console, DOS and Scratch games in your browser on JustPlayGames, the 2007-style Aero arcade.').replace(/\s+/g, ' ').slice(0, 300);
  const abs = u => (u && u.startsWith('/') ? config.PUBLIC_BASE_URL + u : u);
  const canonical = config.PUBLIC_BASE_URL + (url || req.path);
  const meta = [
    `<title>${esc(fullTitle)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:site_name" content="JustPlayGames">`,
    `<meta property="og:title" content="${esc(title || 'JustPlayGames')}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:type" content="${extraMeta ? 'video.other' : 'website'}">`,
    `<meta property="og:image" content="${esc(abs(image || '/img/og-default.png'))}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    extraMeta,
  ].join('\n  ');
  const boot = { static: false, base: '/' };
  const html = template()
    .replace(/<title>[\s\S]*?<\/title>/, '')
    .replace('<!--META-->', meta)
    .replace('<!--BOOT-->', `<script type="application/json" id="jpg-boot">${JSON.stringify(boot).replace(/</g, '\\u003c')}</script>`)
    .replace('<!--SSR-->', ssr);
  res.status(status).set('Cache-Control', 'no-cache').type('html').send(html);
}

function createPortalApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(securityHeaders);
  app.use((req, res, next) => {
    res.set('X-Frame-Options', 'SAMEORIGIN');
    res.set('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https: http:",
      "media-src 'self' data: blob: https:", `connect-src 'self' ${config.GAME_ORIGIN}`, "frame-src * data: blob:", "font-src 'self' data:",
      "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
    ].join('; '));
    next();
  });
  app.use(cookieParser(config.SESSION_SECRET));
  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(auth.sessionMiddleware);
  app.use('/api', auth.csrfGuard, require('./routes/api'));

  const sameOrigin = config.GAME_ORIGIN === config.PUBLIC_BASE_URL;
  app.use('/games', gameFiles({ imagesOnly: !sameOrigin }));
  if (sameOrigin) app.get('/proxy', proxyLimit, proxyRoute(config.PUBLIC_BASE_URL));
  app.use('/avatars', express.static(config.AVATAR_DIR, { maxAge: '7d', fallthrough: false }));

  // Search-engine endpoints
  app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /account\nDisallow: /upload\nSitemap: ${config.PUBLIC_BASE_URL}/sitemap.xml\n`));
  app.get('/sitemap.xml', (req, res) => {
    const games = db.prepare('SELECT slug, updated_at FROM games WHERE listed = 1 AND missing = 0 ORDER BY updated_at DESC').all();
    const users = db.prepare('SELECT DISTINCT u.username FROM users u JOIN games g ON g.uploader_id = u.id WHERE g.listed = 1').all();
    const cats = db.prepare('SELECT DISTINCT category FROM games WHERE listed = 1 AND missing = 0').all();
    const B = config.PUBLIC_BASE_URL;
    const urls = [`<url><loc>${B}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>`, `<url><loc>${B}/web-loader</loc></url>`]
      .concat(games.map(g => `<url><loc>${B}/game/${g.slug}</loc><lastmod>${g.updated_at.slice(0, 10)}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`))
      .concat(cats.map(c => `<url><loc>${B}/category/${encodeURIComponent(c.category)}</loc><changefreq>daily</changefreq></url>`))
      .concat(users.map(u => `<url><loc>${B}/u/${encodeURIComponent(u.username)}</loc></url>`));
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
  });

  app.get('/design-system', (req, res) => res.sendFile(path.join(config.PUBLIC_DIR, 'design-system.html')));
  app.use(express.static(config.PUBLIC_DIR, { index: false, maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));

  // Server-rendered shells (OpenGraph + crawlable content) for the SPA routes
  app.get('/game/:slug', (req, res) => {
    const g = isSafeSlug(req.params.slug) ? G.getBySlug(req.params.slug) : null;
    if (!g || g.missing) return renderShell(req, res, { title: 'Game not found', status: 404 });
    const s = G.serializeGame(g, null);
    const ld = { '@context': 'https://schema.org', '@type': 'VideoGame', name: g.title, description: g.description, url: `${config.PUBLIC_BASE_URL}/game/${g.slug}`,
      image: config.PUBLIC_BASE_URL + s.thumbnail_url, genre: g.category, gamePlatform: FORMATS[g.format]?.label, playMode: 'SinglePlayer',
      ...(g.rating_count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: s.rating.average, ratingCount: g.rating_count } } : {}) };
    renderShell(req, res, {
      title: g.title, description: g.description, image: s.thumbnail_url, url: `/game/${g.slug}`,
      extraMeta: `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
      ssr: `<article class="ssr"><h1>${esc(g.title)}</h1><img src="${esc(s.thumbnail_url)}" alt="" width="320"><p>${esc(g.description)}</p><p>${esc(FORMATS[g.format]?.label)} · ${esc(g.category)} · ${g.plays} plays</p></article>`,
    });
  });
  app.get('/u/:username', (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(req.params.username);
    if (!u) return renderShell(req, res, { title: 'Player not found', status: 404 });
    renderShell(req, res, { title: `${u.display_name || u.username}'s profile`, description: u.bio || `Games uploaded by ${u.username} on JustPlayGames.`, image: G.avatarUrl(u.avatar) });
  });
  app.get('/category/:name', (req, res) => renderShell(req, res, { title: `${req.params.name} Games`, description: `Play free ${req.params.name} games online.` }));
  app.get(['/', '/search', '/account', '/upload', '/web-loader', '/admin', '/browse', '/format/:f', '/edit/:slug', '/login', '/register'], (req, res) => {
    const titles = { '/upload': 'Upload a Game', '/web-loader': 'Web Game / Site Loader', '/account': 'My Account', '/admin': 'Admin', '/search': 'Search', '/browse': 'All Games' };
    renderShell(req, res, { title: titles[req.path] || '' });
  });
  app.use((req, res) => renderShell(req, res, { title: 'Page not found', status: 404 }));
  return app;
}

/* ------------------------------------------------------------ start */
function start() {
  fs.mkdirSync(config.TMP_DIR, { recursive: true });
  seedGames();
  ensureAdmin();
  indexer.start();
  const portal = createPortalApp();
  const servers = [portal.listen(config.PORT, config.HOST, () => console.log(`[http] JustPlayGames portal  → ${config.PUBLIC_BASE_URL}  (port ${config.PORT})`))];
  if (config.GAME_PORT !== config.PORT) {
    servers.push(createGameApp().listen(config.GAME_PORT, config.HOST, () => console.log(`[http] Game content origin → ${config.GAME_ORIGIN}  (port ${config.GAME_PORT})`)));
  }
  const shutdown = () => { indexer.stop(); servers.forEach(s => s.close()); setTimeout(() => process.exit(0), 300).unref(); };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  return servers;
}

if (require.main === module) start();
module.exports = { start, createPortalApp, createGameApp };
