#!/usr/bin/env node
'use strict';
/**
 * Build a static GitHub Pages demo of JustPlayGames.
 *
 *   npm run build:pages                       -> dist-pages/ from seed/games
 *   npm run build:pages -- --games ./storage/games --out ./docs
 *
 * The Pages build has no server: the catalogue is a JSON snapshot of the live index
 * (data/catalog.json, produced by the real indexer), routing uses #hashes, and accounts,
 * ratings, comments and uploads live in this browser only (localStorage + IndexedDB).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const GAMES = path.resolve(opt('--games', path.join(ROOT, 'seed', 'games')));
const OUT = path.resolve(opt('--out', path.join(ROOT, 'dist-pages')));

if (!fs.existsSync(GAMES)) { console.error(`Games folder not found: ${GAMES}`); process.exit(1); }

// Run the real indexer against a throwaway database so the snapshot matches the server's JSON.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jpg-pages-'));
Object.assign(process.env, {
  GAMES_DIR: GAMES, DB_PATH: path.join(tmp, 'pages.sqlite'), TMP_DIR: path.join(tmp, 'tmp'),
  AVATAR_DIR: path.join(tmp, 'avatars'), JPG_QUIET: '1', NODE_ENV: 'build',
});
const indexer = require('../server/indexer');
const G = require('../server/games');
const { db } = require('../server/db');
const { FORMATS, CATEGORIES } = require('../server/formats');
const config = require('../server/config');

indexer.fullScan();
const rows = db.prepare('SELECT * FROM games WHERE listed = 1 AND missing = 0 ORDER BY created_at DESC').all();

const rel = u => (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? u.slice(1) : u);
const games = rows.map(row => {
  const g = G.serializeGame(row, null, { full: true });
  g.thumbnail_url = row.thumbnail ? `games/${row.slug}/${row.thumbnail}` : `img/thumbs/${row.slug}.svg`;
  if (g.uploader) g.uploader.avatar_url = rel(g.uploader.avatar_url);
  const entry = row.format === 'web' ? row.url : `games/${row.slug}/${row.entry.split('/').map(encodeURIComponent).join('/')}`;
  g.play = { type: G.LEGACY_TYPE[row.format] || row.format, format: row.format, entrypoint: entry, core: row.core, engine: row.engine, slug: row.slug, game_origin: '' };
  return g;
});

// Fresh output folder.
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });

// Fallback thumbnails become static SVG files.
const { fallbackThumb } = require('../server/thumbs');
fs.mkdirSync(path.join(OUT, 'img', 'thumbs'), { recursive: true });
for (const r of rows) if (!r.thumbnail) fs.writeFileSync(path.join(OUT, 'img', 'thumbs', `${r.slug}.svg`), fallbackThumb(r));

// Game folders, with the player shim injected into every HTML page (the server does this on the fly).
const shimFor = depth => `<script src="${'../'.repeat(depth)}js/game-shim.js"></script>`;
function copyGame(src, dst, depth) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name); const d = path.join(dst, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) { copyGame(s, d, depth + 1); continue; }
    if (/\.html?$/i.test(e.name)) {
      let html = fs.readFileSync(s, 'utf8');
      if (!html.includes('game-shim.js')) {
        const tag = shimFor(depth);
        if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, m => m + tag);
        else if (/<html[^>]*>/i.test(html)) html = html.replace(/<html[^>]*>/i, m => m + tag);
        else html = tag + html;
      }
      fs.writeFileSync(d, html);
    } else fs.copyFileSync(s, d);
  }
}
for (const r of rows) if (r.format !== 'web') copyGame(path.join(GAMES, r.slug), path.join(OUT, 'games', r.slug), 2);

// Catalogue snapshot.
fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'data', 'catalog.json'), JSON.stringify({
  generated_at: new Date().toISOString(),
  config: {
    static: true, game_origin: '', public_base_url: '', proxy_enabled: false, proxy_prefix: '',
    emulatorjs_cdn: config.EMULATORJS_CDN, jsdos_cdn: config.JSDOS_CDN, turbowarp_embed: config.TURBOWARP_EMBED,
    ruffle_fallback_cdn: config.RUFFLE_FALLBACK_CDN, categories: CATEGORIES, formats: FORMATS, max_upload_mb: 25,
  },
  games,
}, null, 1));

// Shell: relative base, no server placeholders (no boot JSON => the client runs in static mode).
const meta = [
  '<title>JustPlayGames — Free Flash, HTML5 &amp; Retro Games (Aero demo)</title>',
  '<meta name="description" content="JustPlayGames: a Windows Vista / 7 Aero arcade portal. Static GitHub Pages demo.">',
  '<meta property="og:title" content="JustPlayGames">',
  '<meta property="og:image" content="img/og-default.png">',
].join('\n  ');
const shell = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8')
  .replace(/<base href="[^"]*">/, '<base href="./">')
  .replace('<!--META-->', meta).replace('<!--BOOT-->', '').replace('<!--SSR-->', '');
fs.writeFileSync(path.join(OUT, 'index.html'), shell);
// Deep links like /repo/game/x land on 404.html: forward them to the hash route.
fs.writeFileSync(path.join(OUT, '404.html'), `<!DOCTYPE html><html><head><meta charset="utf-8"><title>JustPlayGames</title>
<script>(function(){var p=location.pathname;
var base=location.pathname.replace(/\\/(game|u|category|format|browse|search|upload|account|web-loader|admin|login|register|edit)(\\/.*)?$/,'/');
var route=p.slice(base.length-1)||'/';location.replace(base+'#'+route+location.search);})();</script></head><body>Redirecting…</body></html>`);
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`Built GitHub Pages demo -> ${path.relative(process.cwd(), OUT) || OUT}`);
console.log(`  ${games.length} game(s): ${games.map(g => g.slug).join(', ')}`);
process.exit(0);
