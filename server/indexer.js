'use strict';
// Live Indexing Engine: watches GAMES_DIR with chokidar and keeps SQLite (+FTS5) in step
// with the folders on disk. Drop /games/<slug>/ in, it is playable within a second.
const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');
const config = require('./config');
const { db, now } = require('./db');
const events = require('./events');
const { detectFolder, findThumbnail, readJsonSafe, titleFromSlug, isSafeSlug, FORMATS, CATEGORIES } = require('./formats');
const { serializeGame, countListed, countAll } = require('./games');

const status = {
  active: false, dir: config.GAMES_DIR, lastScan: null, lastEvent: null, scanning: false,
  log: [], // ring buffer of recent indexer events
};
function log(kind, slug, msg) {
  status.lastEvent = now();
  status.log.unshift({ at: status.lastEvent, kind, slug, msg });
  status.log.length = Math.min(status.log.length, 60);
  if (process.env.JPG_QUIET !== '1') console.log(`[indexer] ${kind} ${slug || ''} ${msg || ''}`.trim());
}

const q = {
  bySlug: db.prepare('SELECT * FROM games WHERE slug = ?'),
  userByName: db.prepare('SELECT id, username FROM users WHERE username = ?'),
  insert: db.prepare(`INSERT INTO games (slug, title, description, category, tags, controls, developer, format, entry, core, engine, url, thumbnail,
    orientation, featured, uploader_id, uploader_name, source, listed, missing, created_at, updated_at, indexed_at, plays)
    VALUES (@slug, @title, @description, @category, @tags, @controls, @developer, @format, @entry, @core, @engine, @url, @thumbnail,
    @orientation, @featured, @uploader_id, @uploader_name, @source, @listed, 0, @created_at, @updated_at, @indexed_at, @plays)`),
  update: db.prepare(`UPDATE games SET title=@title, description=@description, category=@category, tags=@tags, controls=@controls, developer=@developer,
    format=@format, entry=@entry, core=@core, engine=@engine, url=@url, thumbnail=@thumbnail, orientation=@orientation, featured=@featured,
    uploader_id=@uploader_id, uploader_name=@uploader_name, listed=@listed, missing=0, updated_at=@updated_at, indexed_at=@indexed_at WHERE slug=@slug`),
  markMissing: db.prepare('UPDATE games SET missing = 1, indexed_at = ? WHERE slug = ?'),
  all: db.prepare('SELECT slug, missing FROM games'),
};

function guessCategory(format, meta) {
  if (meta.category) {
    const hit = CATEGORIES.find(c => c.toLowerCase() === String(meta.category).toLowerCase());
    return hit || String(meta.category).slice(0, 40);
  }
  if (format === 'rom' || format === 'dos') return 'Retro';
  return 'Other';
}

function tagsOf(meta, det) {
  let tags = Array.isArray(meta.tags) ? meta.tags : String(meta.tags || '').split(',');
  tags = tags.map(t => String(t).trim().toLowerCase()).filter(Boolean);
  if (det.engine && det.engine !== 'web' && !tags.includes(det.engine)) tags.push(det.engine);
  return [...new Set(tags)].slice(0, 16).join(',');
}

/** Index (or re-index) a single /games/<slug>/ folder. Returns the stored row or null. */
function indexFolder(slug, opts = {}) {
  if (!isSafeSlug(slug)) return null;
  const dir = path.join(config.GAMES_DIR, slug);
  const existing = q.bySlug.get(slug);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    if (existing && !existing.missing) {
      q.markMissing.run(now(), slug);
      log('removed', slug, 'folder deleted, game unlisted');
      events.broadcast('game:removed', { slug, title: existing.title, counts: counts() });
    }
    return null;
  }
  const meta = readJsonSafe(path.join(dir, 'meta.json')) || {};
  const det = detectFolder(dir, meta);
  if (!det) {
    if (existing && !existing.missing) {
      q.markMissing.run(now(), slug);
      log('waiting', slug, 'no playable file yet');
      events.broadcast('game:removed', { slug, title: existing.title, counts: counts() });
    } else if (!existing) log('waiting', slug, 'folder has no playable file yet');
    return null;
  }
  const thumb = findThumbnail(dir);
  let thumbnail = null;
  if (thumb) {
    const v = Math.floor(fs.statSync(path.join(dir, thumb)).mtimeMs).toString(36);
    thumbnail = `${thumb}?v=${v}`;
  }
  let uploaderId = opts.uploaderId ?? existing?.uploader_id ?? null;
  let uploaderName = meta.uploader || meta.uploader_name || existing?.uploader_name || '';
  if (!uploaderId && uploaderName) { const u = q.userByName.get(uploaderName); if (u) uploaderId = u.id; }
  if (uploaderId) {
    const u = db.prepare('SELECT username FROM users WHERE id = ?').get(uploaderId);
    if (u) uploaderName = u.username;
  }
  const title = String(meta.title || existing?.title || titleFromSlug(slug)).slice(0, 120);
  const row = {
    slug, title,
    description: String(meta.description ?? existing?.description ?? `${title} is a ${FORMATS[det.format].label} game on JustPlayGames.`).slice(0, 5000),
    category: guessCategory(det.format, meta),
    tags: tagsOf(meta, det),
    controls: String(meta.controls || '').slice(0, 1000),
    developer: String(meta.developer || '').slice(0, 120),
    format: det.format, entry: det.entry, core: det.core || null, engine: det.engine || null,
    url: det.format === 'web' ? det.entry : null,
    thumbnail,
    orientation: meta.orientation === 'vertical' ? 'vertical' : 'landscape',
    featured: meta.featured ? 1 : 0,
    uploader_id: uploaderId, uploader_name: uploaderName,
    source: opts.source || existing?.source || (meta.imported_from ? 'import' : 'folder'),
    listed: meta.listed === false ? 0 : 1,
    created_at: existing?.created_at || meta.created_at || now(),
    updated_at: now(), indexed_at: now(),
    plays: Number(meta.views || meta.plays || 0) || 0,
  };
  if (existing) q.update.run(row); else q.insert.run(row);
  const stored = q.bySlug.get(slug);
  const changed = !existing || existing.missing || existing.format !== row.format || existing.title !== row.title ||
    existing.thumbnail !== row.thumbnail || existing.description !== row.description || existing.listed !== row.listed || existing.category !== row.category;
  if (changed) {
    log(existing && !existing.missing ? 'updated' : 'indexed', slug, `${FORMATS[det.format].label} → ${det.entry}`);
    events.broadcast(existing && !existing.missing ? 'game:updated' : 'game:indexed', { game: serializeGame(stored), counts: counts() });
  }
  return stored;
}

function counts() { return { online: countListed(), total: countAll() }; }

function fullScan() {
  status.scanning = true;
  fs.mkdirSync(config.GAMES_DIR, { recursive: true });
  const seen = new Set();
  for (const e of fs.readdirSync(config.GAMES_DIR, { withFileTypes: true })) {
    if (!e.isDirectory() || !isSafeSlug(e.name)) continue;
    seen.add(e.name);
    try { indexFolder(e.name); } catch (err) { log('error', e.name, err.message); }
  }
  for (const g of q.all.all()) if (!seen.has(g.slug) && !g.missing) indexFolder(g.slug);
  status.scanning = false;
  status.lastScan = now();
  log('scan', null, `full scan complete: ${countListed()} games online`);
  events.broadcast('index:status', getStatus());
  return getStatus();
}

const timers = new Map();
function schedule(slug, delay = 350) {
  if (!isSafeSlug(slug)) return;
  clearTimeout(timers.get(slug));
  timers.set(slug, setTimeout(() => { timers.delete(slug); try { indexFolder(slug); } catch (err) { log('error', slug, err.message); } }, delay));
}

let watcher = null;
function start() {
  fs.mkdirSync(config.GAMES_DIR, { recursive: true });
  // Debounced startup scan so a burst of copies at boot is folded into one pass.
  setTimeout(fullScan, 50);
  watcher = chokidar.watch(config.GAMES_DIR, {
    ignoreInitial: true, depth: 4, persistent: true,
    ignored: p => /(^|[\\/])\.(?!jsdos)[^\\/]+$/.test(p) && !p.endsWith('.jsdos'),
    awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
    usePolling: process.env.CHOKIDAR_USEPOLLING === 'true',
  });
  const onPath = p => {
    const rel = path.relative(config.GAMES_DIR, p);
    if (!rel || rel.startsWith('..')) return;
    schedule(rel.split(path.sep)[0]);
  };
  watcher.on('add', onPath).on('change', onPath).on('unlink', onPath).on('addDir', onPath).on('unlinkDir', onPath)
    .on('ready', () => { status.active = true; log('watch', null, `watching ${config.GAMES_DIR}`); events.broadcast('index:status', getStatus()); })
    .on('error', err => log('error', null, err.message));
}

function stop() { if (watcher) return watcher.close(); }

function getStatus() {
  return { active: status.active, scanning: status.scanning, dir: status.dir, last_scan: status.lastScan, last_event: status.lastEvent, ...counts(), log: status.log.slice(0, 30) };
}

module.exports = { start, stop, fullScan, indexFolder, getStatus, counts };
