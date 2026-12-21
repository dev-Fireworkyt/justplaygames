'use strict';
// Game row helpers + the public JSON shape (compatible with coolminigames' /api/games).
const { db } = require('./db');
const { richText } = require('./text');
const { FORMATS } = require('./formats');

const LEGACY_TYPE = { flash: 'flash', html5: 'html', web: 'link', rom: 'rom', dos: 'dos', scratch: 'scratch' };
const WEEK = 7 * 24 * 3600 * 1000;

const userQ = db.prepare('SELECT id, username, display_name, avatar, is_admin, created_at, bio FROM users WHERE id = ?');

function avatarUrl(avatar) {
  if (!avatar) return '/img/avatars/1.svg';
  if (avatar.startsWith('preset:')) return `/img/avatars/${Number(avatar.slice(7)) || 1}.svg`;
  if (avatar.startsWith('upload:')) return `/avatars/${avatar.slice(7)}`;
  return '/img/avatars/1.svg';
}

function publicUser(u, viewer) {
  if (!u) return null;
  return {
    id: u.id, username: u.username, display_name: u.display_name || u.username,
    avatar_url: avatarUrl(u.avatar), is_admin: !!u.is_admin, joined: u.created_at,
    is_self: !!viewer && viewer.id === u.id,
  };
}

function thumbUrl(g) {
  return g.thumbnail ? `/games/${g.slug}/${g.thumbnail}` : `/api/thumb/${g.slug}.svg`;
}

function reactionsFor(type, id, viewer) {
  const r = db.prepare(`SELECT SUM(value = 1) likes, SUM(value = -1) dislikes FROM reactions WHERE target_type = ? AND target_id = ?`).get(type, id);
  const mine = viewer ? db.prepare('SELECT value FROM reactions WHERE target_type = ? AND target_id = ? AND user_id = ?').get(type, id, viewer.id) : null;
  return { likes: r.likes || 0, dislikes: r.dislikes || 0, viewer_reaction: mine ? mine.value : null };
}

function serializeGame(g, viewer, { full = false } = {}) {
  const uploader = g.uploader_id ? publicUser(userQ.get(g.uploader_id), viewer) : null;
  const avg = g.rating_count ? g.rating_sum / g.rating_count : 0;
  const isNew = Date.now() - Date.parse(g.created_at) < WEEK;
  const out = {
    id: g.id, slug: g.slug, title: g.title, description: g.description,
    description_html: richText(g.description), developer: g.developer || '',
    format: g.format, format_label: FORMATS[g.format]?.label || g.format, badge: FORMATS[g.format]?.badge || 'GAME',
    type: LEGACY_TYPE[g.format] || g.format, engine: g.engine || null, core: g.core || null,
    category: g.category, tags: g.tags ? g.tags.split(',').map(s => s.trim()).filter(Boolean) : [],
    controls: g.controls || '', thumbnail_url: thumbUrl(g), has_thumbnail: !!g.thumbnail,
    orientation: g.orientation, link_url: g.format === 'web' ? g.url : null,
    featured: !!g.featured, views: g.plays, plays: g.plays,
    rating: { average: Math.round(avg * 10) / 10, count: g.rating_count },
    is_new: isNew, missing: !!g.missing, source: g.source,
    created_at: g.created_at, updated_at: g.updated_at,
    uploader: uploader || (g.uploader_name ? { id: null, username: g.uploader_name, display_name: g.uploader_name, avatar_url: avatarUrl(null), is_admin: false, is_self: false } : null),
    fullscreen_crop: { x: 0, y: 0, width: 1, height: 1 },
  };
  if (full) {
    out.reactions = reactionsFor('game', g.id, viewer);
    if (viewer) {
      out.viewer = {
        rating: db.prepare('SELECT stars FROM ratings WHERE game_id = ? AND user_id = ?').get(g.id, viewer.id)?.stars || 0,
        favorite: !!db.prepare('SELECT 1 FROM favorites WHERE game_id = ? AND user_id = ?').get(g.id, viewer.id),
        can_edit: !!viewer.is_admin || g.uploader_id === viewer.id,
      };
    }
  }
  return out;
}

const getBySlug = slug => db.prepare('SELECT * FROM games WHERE slug = ?').get(slug);
const getById = id => db.prepare('SELECT * FROM games WHERE id = ?').get(id);
const countListed = () => db.prepare('SELECT count(*) c FROM games WHERE listed = 1 AND missing = 0').get().c;
const countAll = () => db.prepare('SELECT count(*) c FROM games').get().c;

function ftsQuery(q) {
  // Turn free text into a safe FTS5 prefix query: "red ba" -> "red"* "ba"*
  const terms = String(q).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return terms.slice(0, 8).map(t => `"${t}"*`).join(' ');
}

const SORTS = {
  new: 'g.created_at DESC',
  plays: 'g.plays DESC, g.created_at DESC',
  top: '(CASE WHEN g.rating_count = 0 THEN 0 ELSE (g.rating_sum * 1.0 / g.rating_count) END) DESC, g.rating_count DESC, g.plays DESC',
  trending: '(SELECT count(*) FROM plays_log p WHERE p.game_id = g.id AND p.played_at > @since) DESC, g.plays DESC',
  title: 'g.title COLLATE NOCASE ASC',
  updated: 'g.updated_at DESC',
};

function listGames({ q, category, format, sort = 'new', featured, uploaderId, limit = 60, offset = 0, includeMissing = false }) {
  const where = [includeMissing ? '1=1' : 'g.listed = 1 AND g.missing = 0'];
  const params = { since: Date.now() - 7 * 24 * 3600 * 1000, limit: Math.min(Math.max(Number(limit) || 60, 1), 500), offset: Math.max(Number(offset) || 0, 0) };
  let from = 'games g';
  let order = SORTS[sort] || SORTS.new;
  if (q && ftsQuery(q)) {
    from = 'games_fts f JOIN games g ON g.id = f.rowid';
    where.push('games_fts MATCH @fts');
    params.fts = ftsQuery(q);
    if (!sort || sort === 'relevance' || !SORTS[sort]) order = 'bm25(games_fts, 10.0, 6.0, 1.0, 3.0, 3.0, 2.0, 2.0)';
  }
  if (category) { where.push('g.category = @category COLLATE NOCASE'); params.category = category; }
  if (format) { where.push('g.format = @format'); params.format = format; }
  if (featured) where.push('g.featured = 1');
  if (uploaderId) { where.push('g.uploader_id = @uploader'); params.uploader = uploaderId; }
  const sql = `SELECT g.* FROM ${from} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT @limit OFFSET @offset`;
  const total = db.prepare(`SELECT count(*) c FROM ${from} WHERE ${where.join(' AND ')}`).get(params).c;
  return { rows: db.prepare(sql).all(params), total };
}

module.exports = { serializeGame, publicUser, avatarUrl, reactionsFor, getBySlug, getById, listGames, countListed, countAll, thumbUrl, LEGACY_TYPE };
