#!/usr/bin/env node
'use strict';
/*
 * Import games from a coolminigames.duckdns.org site dump or its live API into JustPlayGames.
 *
 *   npm run import:coolminigames -- /path/to/coolminigames.duckdns.org      (folder with api/ + games/)
 *   npm run import:coolminigames -- https://coolminigames.duckdns.org        (live /api/games)
 *   options: --dry-run   --overwrite   --no-users
 *
 * Every game becomes /storage/games/<slug>/ with meta.json, thumbnail and any playable files that
 * were present. The running server's live indexer picks the folders up immediately.
 */
const fs = require('fs');
const path = require('path');
const config = require('../server/config');
const { isSafeSlug, slugify, detectFolder } = require('../server/formats');

const args = process.argv.slice(2);
const source = args.find(a => !a.startsWith('--'));
const DRY = args.includes('--dry-run');
const OVERWRITE = args.includes('--overwrite');
const USERS = !args.includes('--no-users');
if (!source) { console.error('Usage: npm run import:coolminigames -- <dump-folder | https://site>'); process.exit(1); }

const TYPE_MAP = { flash: 'flash', html: 'html5', link: 'web', rom: 'rom', dos: 'dos', scratch: 'scratch' };

function parseLooseJson(text) {
  // Saved pages may be line-wrapped by the browser; JSON never contains raw newlines, so drop them.
  try { return JSON.parse(text); } catch {}
  return JSON.parse(text.replace(/\r?\n/g, ' '));
}

async function fetchBuf(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'JustPlayGames-Importer/1.0' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d); else if (e.isFile() && (OVERWRITE || !fs.existsSync(d))) fs.copyFileSync(s, d);
  }
}

function metaFor(g) {
  return {
    title: g.title, description: g.description || '', developer: g.developer || '',
    format: TYPE_MAP[g.type] || undefined, url: g.type === 'link' ? g.link_url : undefined,
    orientation: g.orientation === 'vertical' ? 'vertical' : 'landscape', featured: !!g.featured,
    views: g.views || 0, created_at: g.created_at ? new Date(g.created_at.endsWith('Z') || /[+-]\d\d:\d\d$/.test(g.created_at) ? g.created_at : g.created_at + 'Z').toISOString() : undefined,
    uploader: g.uploader?.username, category: 'Other', imported_from: 'coolminigames', imported_id: g.id,
  };
}

function ensureUsers(games) {
  if (!USERS || DRY) return;
  const { db } = require('../server/db');
  const crypto = require('crypto');
  const names = [...new Set(games.map(g => g.uploader?.username).filter(Boolean))];
  for (const n of names) {
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(n)) continue;
    const u = games.find(g => g.uploader?.username === n).uploader;
    // Locked placeholder: the random hash can never match, the owner resets it via an admin.
    db.prepare('INSERT INTO users (username, password_hash, display_name, bio, avatar, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(n, '!locked:' + crypto.randomBytes(16).toString('hex'), n, u.bio || '', 'preset:' + (1 + (n.length % 8)), u.joined ? new Date(u.joined + (u.joined.endsWith('Z') ? '' : 'Z')).toISOString() : new Date().toISOString());
    console.log(`  + created profile for uploader "${n}" (locked, no password)`);
  }
}

async function main() {
  const isUrl = /^https?:\/\//i.test(source);
  let games;
  if (isUrl) {
    const base = source.replace(/\/+$/, '');
    games = parseLooseJson((await fetchBuf(base + '/api/games')).toString('utf8'));
    games.__base = base;
  } else {
    const root = path.resolve(source);
    const cand = ['api/games.html', 'api/games.json', 'api/games', 'games.json'].map(f => path.join(root, f)).find(f => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!cand) throw new Error(`No api/games(.html|.json) found in ${root}`);
    games = parseLooseJson(fs.readFileSync(cand, 'utf8'));
    games.__root = root;
  }
  if (!Array.isArray(games)) throw new Error('Unexpected /api/games format (expected an array).');
  console.log(`Importing ${games.length} games from ${source} into ${config.GAMES_DIR}${DRY ? ' (dry run)' : ''}`);
  ensureUsers(games);
  const report = { playable: [], waiting: [], skipped: [] };
  for (const g of games) {
    const slug = isSafeSlug(g.slug) ? g.slug : slugify(g.slug || g.title);
    const dest = path.join(config.GAMES_DIR, slug);
    if (fs.existsSync(path.join(dest, 'meta.json')) && !OVERWRITE) { report.skipped.push(slug); continue; }
    if (DRY) { console.log(`  · ${slug} (${g.type})`); continue; }
    fs.mkdirSync(dest, { recursive: true });
    if (games.__root) {
      const srcDir = path.join(games.__root, 'games', g.slug);
      if (fs.existsSync(srcDir)) copyDir(srcDir, dest);
    } else {
      const base = games.__base;
      if (g.thumbnail_url) {
        try { const ext = path.extname(new URL(g.thumbnail_url, base).pathname) || '.png'; fs.writeFileSync(path.join(dest, 'thumbnail' + ext.toLowerCase()), await fetchBuf(new URL(g.thumbnail_url, base).href)); }
        catch (e) { console.warn(`  ! thumbnail for ${slug}: ${e.message}`); }
      }
      if (g.type !== 'link') {
        try {
          let play;
          try { play = parseLooseJson((await fetchBuf(`${base}/api/games/${g.slug}/play`)).toString()); } catch { play = null; }
          const entry = play?.entrypoint || (g.type === 'flash' ? `/games/${g.slug}/game.swf` : `/games/${g.slug}/index.html`);
          const name = path.basename(new URL(entry, base).pathname) || 'index.html';
          fs.writeFileSync(path.join(dest, g.type === 'flash' ? 'game.swf' : name), await fetchBuf(new URL(entry, base).href));
        } catch (e) { console.warn(`  ! game file for ${slug}: ${e.message}`); }
      }
    }
    const meta = metaFor(g);
    for (const k of Object.keys(meta)) if (meta[k] === undefined) delete meta[k];
    fs.writeFileSync(path.join(dest, 'meta.json'), JSON.stringify(meta, null, 2));
    (detectFolder(dest, meta) ? report.playable : report.waiting).push(slug);
  }
  console.log(`\nDone. ${report.playable.length} playable now, ${report.waiting.length} waiting for game files, ${report.skipped.length} skipped (already imported; use --overwrite).`);
  if (report.waiting.length) {
    console.log('\nThese folders have metadata + thumbnails but no playable file yet. Copy the matching');
    console.log(`folders from your VPS (/games/<slug>/) into ${config.GAMES_DIR} and they go live instantly:`);
    console.log('  ' + report.waiting.join(', '));
  }
}

main().catch(e => { console.error('Import failed:', e.message); process.exit(1); });
