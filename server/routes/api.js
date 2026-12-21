'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const config = require('../config');
const { db, now } = require('../db');
const auth = require('../auth');
const events = require('../events');
const indexer = require('../indexer');
const { richText } = require('../text');
const { FORMATS, CATEGORIES, isSafeSlug, slugify, readJsonSafe } = require('../formats');
const G = require('../games');
const U = require('../upload');
const { fallbackThumb } = require('../thumbs');
const { validateTarget, makeLookup } = require('../../local-proxy');

const router = express.Router();
fs.mkdirSync(config.TMP_DIR, { recursive: true });
fs.mkdirSync(config.AVATAR_DIR, { recursive: true });

const limiter = (windowMin, max, message) => rateLimit({
  windowMs: windowMin * 60 * 1000, limit: max, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { detail: message }, skip: () => process.env.JPG_DISABLE_RATE_LIMIT === '1',
});
const authLimit = limiter(15, 30, 'Too many login attempts. Wait a few minutes and try again.');
const uploadLimit = limiter(60, 40, 'Upload limit reached. Try again in an hour.');
const commentLimit = limiter(10, 40, 'You are commenting too fast. Slow down a little.');
const writeLimit = limiter(1, 120, 'Too many requests.');

const upload = multer({
  dest: config.TMP_DIR,
  limits: { fileSize: config.MAX_UPLOAD_BYTES, files: 2, fields: 40, fieldSize: 64 * 1024 },
});
const gameFiles = upload.fields([{ name: 'game', maxCount: 1 }, { name: 'archive', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }]);
const avatarUpload = multer({ dest: config.TMP_DIR, limits: { fileSize: 2 * 1024 * 1024, files: 1 } }).single('avatar');

const wrap = fn => async (req, res, next) => { try { await fn(req, res, next); } catch (e) { next(e); } };
const cleanupFiles = req => { for (const list of Object.values(req.files || {})) for (const f of list) fs.rm(f.path, { force: true }, () => {}); if (req.file) fs.rm(req.file.path, { force: true }, () => {}); };
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const fail = (res, status, detail) => res.status(status).json({ detail });

function mePayload(req) {
  if (!req.user) return { user: null, csrf_token: null };
  const u = req.user;
  return {
    user: { ...G.publicUser(u, u), email: u.email, bio: u.bio, bio_html: richText(u.bio), last_online: u.last_online, avatar: u.avatar },
    csrf_token: req.csrf,
  };
}

/* ------------------------------------------------------------ meta */
router.get('/me', (req, res) => res.json(mePayload(req)));

router.get('/config', (req, res) => res.json({
  static: false, game_origin: config.GAME_ORIGIN, public_base_url: config.PUBLIC_BASE_URL,
  proxy_enabled: config.PROXY_ENABLED, proxy_prefix: `${config.GAME_ORIGIN}/proxy?url=`,
  emulatorjs_cdn: config.EMULATORJS_CDN, jsdos_cdn: config.JSDOS_CDN, turbowarp_embed: config.TURBOWARP_EMBED,
  ruffle_fallback_cdn: config.RUFFLE_FALLBACK_CDN, categories: CATEGORIES, formats: FORMATS,
  max_upload_mb: Math.round(config.MAX_UPLOAD_BYTES / 1048576),
}));

router.get('/stats', (req, res) => res.json({ ...indexer.counts(), indexer: { active: indexer.getStatus().active, last_scan: indexer.getStatus().last_scan }, viewers: events.count() }));

router.get('/categories', (req, res) => {
  const rows = db.prepare(`SELECT category name, count(*) count FROM games WHERE listed = 1 AND missing = 0 GROUP BY category ORDER BY category`).all();
  const formats = db.prepare(`SELECT format name, count(*) count FROM games WHERE listed = 1 AND missing = 0 GROUP BY format`).all();
  res.json({ categories: rows, formats });
});

router.get('/events', (req, res) => {
  events.attach(req, res);
  res.write(`event: hello\ndata: ${JSON.stringify({ counts: indexer.counts(), indexer: { active: indexer.getStatus().active } })}\n\n`);
});

router.get('/thumb/:file', (req, res) => {
  const slug = req.params.file.replace(/\.svg$/, '');
  const g = isSafeSlug(slug) ? G.getBySlug(slug) : null;
  res.set('Cache-Control', 'public, max-age=300').type('image/svg+xml')
    .send(fallbackThumb(g || { slug, title: slug.replace(/-/g, ' '), format: 'html5' }));
});

/* ------------------------------------------------------------ auth */
router.post('/auth/register', authLimit, (req, res) => {
  const username = str(req.body.username, 32);
  const email = str(req.body.email, 200).toLowerCase();
  const password = String(req.body.password || '');
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) return fail(res, 400, 'Username must be 3–32 letters, numbers, dots, dashes or underscores.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid e-mail address.');
  const problem = auth.passwordProblem(password, username);
  if (problem) return fail(res, 400, problem);
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return fail(res, 409, 'That username is already taken.');
  if (email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return fail(res, 409, 'An account with that e-mail already exists.');
  const preset = 1 + (crypto.randomInt(8));
  const info = db.prepare('INSERT INTO users (username, email, password_hash, display_name, avatar, last_online) VALUES (?, ?, ?, ?, ?, ?)')
    .run(username, email || null, auth.hashPassword(password), username, `preset:${preset}`, now());
  const s = auth.createSession(res, info.lastInsertRowid);
  req.user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  req.csrf = s.csrf;
  res.status(201).json(mePayload(req));
});

router.post('/auth/login', authLimit, (req, res) => {
  const login = str(req.body.username, 200);
  const u = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login, login.toLowerCase());
  if (!u || !auth.checkPassword(req.body.password, u.password_hash)) return fail(res, 401, 'Wrong username or password.');
  if (req.sessionId) auth.destroySession(req, res);
  const s = auth.createSession(res, u.id);
  db.prepare('UPDATE users SET last_online = ? WHERE id = ?').run(now(), u.id);
  req.user = u; req.csrf = s.csrf;
  res.json(mePayload(req));
});

router.post('/auth/logout', (req, res) => { auth.destroySession(req, res); res.json({ user: null, csrf_token: null }); });

/* ------------------------------------------------------------ account */
router.post('/account/password', authLimit, auth.requireUser, (req, res) => {
  const { current_password, new_password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!auth.checkPassword(current_password, u.password_hash)) return fail(res, 400, 'Your current password is not correct.');
  const problem = auth.passwordProblem(new_password, u.username);
  if (problem) return fail(res, 400, problem);
  if (auth.checkPassword(new_password, u.password_hash)) return fail(res, 400, 'The new password must be different from the old one.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(new_password), u.id);
  const s = auth.rotateSessions(res, u.id);
  req.csrf = s.csrf;
  res.json({ ok: true, message: 'Password changed. Other sessions were signed out.', ...mePayload(req) });
});

function updateProfile(req, res) {
  const b = req.body || {};
  const fields = {};
  if (b.display_name !== undefined) fields.display_name = str(b.display_name, 40) || req.user.username;
  if (b.bio !== undefined) fields.bio = str(b.bio, 500);
  if (b.avatar !== undefined) {
    const m = /^preset:([1-8])$/.exec(String(b.avatar));
    if (!m) return fail(res, 400, 'Pick one of the preset avatars or upload an image.');
    fields.avatar = b.avatar;
  }
  if (b.email !== undefined) {
    const email = str(b.email, 200).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid e-mail address.');
    if (email && db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(email, req.user.id)) return fail(res, 409, 'That e-mail is used by another account.');
    fields.email = email || null;
  }
  const keys = Object.keys(fields);
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...fields, id: req.user.id });
  req.user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json(mePayload(req));
}
router.put('/account/profile', writeLimit, auth.requireUser, updateProfile);
router.put('/profiles/me', writeLimit, auth.requireUser, updateProfile); // coolminigames compatibility

router.post('/account/avatar', uploadLimit, auth.requireUser, avatarUpload, (req, res) => {
  if (!req.file) return fail(res, 400, 'Choose an image.');
  const ext = U.sniffImage(req.file.path);
  if (!ext) { cleanupFiles(req); return fail(res, 400, 'Avatar must be PNG, JPEG, GIF or WebP.'); }
  const name = `${req.user.id}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  fs.copyFileSync(req.file.path, path.join(config.AVATAR_DIR, name));
  cleanupFiles(req);
  const old = req.user.avatar;
  if (old && old.startsWith('upload:')) fs.rm(path.join(config.AVATAR_DIR, path.basename(old.slice(7))), { force: true }, () => {});
  db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(`upload:${name}`, req.user.id);
  req.user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json(mePayload(req));
});

router.get('/account/games', auth.requireUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM games WHERE uploader_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json(rows.map(g => G.serializeGame(g, req.user, { full: true })));
});
router.get('/account/favorites', auth.requireUser, (req, res) => {
  const rows = db.prepare('SELECT g.* FROM favorites f JOIN games g ON g.id = f.game_id WHERE f.user_id = ? AND g.missing = 0 ORDER BY f.created_at DESC').all(req.user.id);
  res.json(rows.map(g => G.serializeGame(g, req.user)));
});
router.get('/account/history', auth.requireUser, (req, res) => {
  const rows = db.prepare('SELECT g.*, h.played_at last_played, h.times FROM history h JOIN games g ON g.id = h.game_id WHERE h.user_id = ? ORDER BY h.played_at DESC LIMIT 100').all(req.user.id);
  res.json(rows.map(g => ({ ...G.serializeGame(g, req.user), last_played: g.last_played, times: g.times })));
});
router.delete('/account/history', auth.requireUser, (req, res) => { db.prepare('DELETE FROM history WHERE user_id = ?').run(req.user.id); res.json({ ok: true }); });

/* ------------------------------------------------------------ profiles */
function profilePayload(req, u) {
  const games = db.prepare('SELECT * FROM games WHERE uploader_id = ? AND listed = 1 AND missing = 0 ORDER BY created_at DESC').all(u.id);
  const stats = db.prepare('SELECT COALESCE(SUM(plays),0) plays FROM games WHERE uploader_id = ?').get(u.id);
  return {
    ...G.publicUser(u, req.user), bio: u.bio, bio_html: richText(u.bio), last_online: u.last_online,
    game_count: games.length, total_plays: stats.plays, games: games.map(g => G.serializeGame(g, req.user)),
    comment_count: db.prepare(`SELECT count(*) c FROM comments WHERE user_id = ? AND deleted = 0`).get(u.id).c,
    karma: db.prepare(`SELECT COALESCE(SUM(r.value),0) k FROM reactions r JOIN comments c ON r.target_type = 'comment' AND r.target_id = c.id WHERE c.user_id = ? AND c.deleted = 0`).get(u.id).k,
    reactions: G.reactionsFor('profile', u.id, req.user),
  };
}
router.get(['/users/:username', '/profiles/:username'], (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(req.params.username);
  if (!u) return fail(res, 404, 'No player with that name.');
  res.json(profilePayload(req, u));
});

/* ------------------------------------------------------------ catalogue */
router.get('/games', (req, res) => {
  const { q, category, format, sort, featured, limit, offset, uploader } = req.query;
  let uploaderId;
  if (uploader) { const u = db.prepare('SELECT id FROM users WHERE username = ?').get(String(uploader)); uploaderId = u ? u.id : -1; }
  const fmt = format === 'html' ? 'html5' : format === 'link' ? 'web' : format;
  const { rows, total } = G.listGames({ q, category, format: fmt, sort: sort || (q ? 'relevance' : 'new'), featured: featured === '1' || featured === 'true', limit, offset, uploaderId });
  res.set('X-Total-Count', String(total));
  if (req.query.envelope === '1') return res.json({ total, games: rows.map(g => G.serializeGame(g, req.user)) });
  res.json(rows.map(g => G.serializeGame(g, req.user)));
});

router.get('/search/suggest', (req, res) => {
  const { rows } = G.listGames({ q: req.query.q, limit: 8, sort: 'relevance' });
  res.json(rows.map(g => ({ slug: g.slug, title: g.title, format: g.format, category: g.category, thumbnail_url: G.thumbUrl(g) })));
});

const loadGame = (req, res, next) => {
  const g = isSafeSlug(req.params.slug) ? G.getBySlug(req.params.slug) : null;
  if (!g) return fail(res, 404, 'Game not found.');
  req.game = g; next();
};
const canEdit = (req, res, next) => (req.user && (req.user.is_admin || req.game.uploader_id === req.user.id) ? next() : fail(res, 403, 'Only the uploader or an admin can change this game.'));

router.get('/games/:slug', loadGame, (req, res) => {
  if ((req.game.missing || !req.game.listed) && !(req.user && (req.user.is_admin || req.user.id === req.game.uploader_id)) && req.game.missing) return fail(res, 404, 'This game is no longer available.');
  res.json(G.serializeGame(req.game, req.user, { full: true }));
});

function playPayload(g) {
  const base = `${config.GAME_ORIGIN}/games/${g.slug}/`;
  const entrypoint = g.format === 'web' ? g.url : base + g.entry.split('/').map(encodeURIComponent).join('/');
  return { type: G.LEGACY_TYPE[g.format] || g.format, format: g.format, entrypoint, core: g.core, engine: g.engine, game_origin: config.GAME_ORIGIN, slug: g.slug };
}
router.post('/games/:slug/play', writeLimit, loadGame, (req, res) => {
  const g = req.game;
  if (g.missing) return fail(res, 410, 'The files for this game are missing on the server.');
  db.prepare('UPDATE games SET plays = plays + 1 WHERE id = ?').run(g.id);
  db.prepare('INSERT INTO plays_log (game_id, played_at) VALUES (?, ?)').run(g.id, Date.now());
  if (req.user) db.prepare(`INSERT INTO history (user_id, game_id, played_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id, game_id) DO UPDATE SET played_at = excluded.played_at, times = times + 1`).run(req.user.id, g.id, now());
  const plays = g.plays + 1;
  events.broadcast('game:stats', { slug: g.slug, plays });
  res.json({ ...playPayload(g), plays });
});
router.get('/games/:slug/play', loadGame, (req, res) => res.json(playPayload(req.game)));

router.put('/games/:slug/rating', writeLimit, auth.requireUser, loadGame, (req, res) => {
  const stars = Number(req.body.stars);
  if (!Number.isInteger(stars) || stars < 0 || stars > 5) return fail(res, 400, 'Rating must be 1 to 5 stars.');
  if (stars === 0) db.prepare('DELETE FROM ratings WHERE game_id = ? AND user_id = ?').run(req.game.id, req.user.id);
  else db.prepare('INSERT INTO ratings (game_id, user_id, stars) VALUES (?, ?, ?) ON CONFLICT(game_id, user_id) DO UPDATE SET stars = excluded.stars').run(req.game.id, req.user.id, stars);
  const agg = db.prepare('SELECT COALESCE(SUM(stars),0) s, count(*) c FROM ratings WHERE game_id = ?').get(req.game.id);
  db.prepare('UPDATE games SET rating_sum = ?, rating_count = ? WHERE id = ?').run(agg.s, agg.c, req.game.id);
  const rating = { average: agg.c ? Math.round((agg.s / agg.c) * 10) / 10 : 0, count: agg.c };
  events.broadcast('game:stats', { slug: req.game.slug, rating });
  res.json({ rating, viewer_rating: stars });
});

router.put('/games/:slug/favorite', writeLimit, auth.requireUser, loadGame, (req, res) => {
  db.prepare('INSERT OR IGNORE INTO favorites (user_id, game_id) VALUES (?, ?)').run(req.user.id, req.game.id);
  res.json({ favorite: true });
});
router.delete('/games/:slug/favorite', writeLimit, auth.requireUser, loadGame, (req, res) => {
  db.prepare('DELETE FROM favorites WHERE user_id = ? AND game_id = ?').run(req.user.id, req.game.id);
  res.json({ favorite: false });
});

/* ------------------------------------------------------------ uploads */
function metaFromBody(body, isAdmin) {
  const m = {};
  if (body.title !== undefined) m.title = str(body.title, 120);
  if (body.description !== undefined) m.description = str(body.description, 5000);
  if (body.developer !== undefined) m.developer = str(body.developer, 120);
  if (body.controls !== undefined) m.controls = str(body.controls, 1000);
  if (body.category !== undefined) m.category = CATEGORIES.includes(body.category) ? body.category : 'Other';
  if (body.tags !== undefined) m.tags = String(body.tags).split(',').map(t => t.trim().toLowerCase().replace(/[^a-z0-9 +#.-]/g, '')).filter(Boolean).slice(0, 12);
  if (body.orientation !== undefined) m.orientation = body.orientation === 'vertical' ? 'vertical' : 'landscape';
  if (isAdmin && body.featured !== undefined) m.featured = ['1', 'true', 'on', true].includes(body.featured);
  if (body.listed !== undefined) m.listed = !['0', 'false', 'off', false].includes(body.listed);
  return m;
}

async function handleUpload(req, res) {
  try {
    const gameFile = (req.files?.game || req.files?.archive || [])[0];
    const thumb = (req.files?.thumbnail || [])[0];
    const title = str(req.body.title, 120);
    if (!title) throw new U.UploadError('Give your game a title.');
    const kind = req.body.kind || req.body.source || 'auto';
    const url = str(req.body.url || req.body.link_url, 2000);
    const { staging, meta: fileMeta } = await U.stageGameFiles({
      file: gameFile?.path, originalName: gameFile?.originalname, url: (kind === 'web' || (!gameFile && url)) ? url : null,
      kind: gameFile ? kind === 'web' ? 'auto' : kind : (url ? 'web' : kind), entryHint: str(req.body.entry || req.body.root_html, 300), exeHint: str(req.body.exe, 200),
    });
    const wanted = slugify(req.body.slug || title);
    const slug = U.uniqueSlug(wanted, s => fs.existsSync(path.join(config.GAMES_DIR, s)) || !!G.getBySlug(s));
    const dir = path.join(config.GAMES_DIR, slug);
    U.commitStaging(staging, dir);
    if (thumb) U.placeThumbnail(thumb.path, dir);
    U.writeMeta(dir, { ...fileMeta, ...metaFromBody(req.body, req.user.is_admin), title, uploader: req.user.username, created_at: now() });
    const row = indexer.indexFolder(slug, { source: 'upload', uploaderId: req.user.id });
    if (!row) throw new U.UploadError('The upload did not contain a playable game.');
    res.status(201).json(G.serializeGame(row, req.user, { full: true }));
  } finally { cleanupFiles(req); }
}
router.post(['/games', '/admin/games'], uploadLimit, auth.requireUser, gameFiles, wrap(handleUpload));

router.put('/games/:slug', writeLimit, auth.requireUser, gameFiles, loadGame, canEdit, wrap(async (req, res) => {
  try {
    const dir = path.join(config.GAMES_DIR, req.game.slug);
    if (!fs.existsSync(dir)) return fail(res, 410, 'This game folder no longer exists on disk.');
    const thumb = (req.files?.thumbnail || [])[0];
    if (thumb) U.placeThumbnail(thumb.path, dir);
    if (req.body.remove_thumbnail === '1' && !thumb) for (const e of ['png', 'jpg', 'jpeg', 'webp', 'gif']) fs.rmSync(path.join(dir, `thumbnail.${e}`), { force: true });
    const meta = metaFromBody(req.body, req.user.is_admin);
    if (meta.title === '') delete meta.title;
    U.writeMeta(dir, meta);
    const row = indexer.indexFolder(req.game.slug);
    res.json(G.serializeGame(row || G.getBySlug(req.game.slug), req.user, { full: true }));
  } finally { cleanupFiles(req); }
}));

router.post('/games/:slug/replace', uploadLimit, auth.requireUser, gameFiles, loadGame, canEdit, wrap(async (req, res) => {
  try {
    const gameFile = (req.files?.game || req.files?.archive || [])[0];
    const url = str(req.body.url, 2000);
    if (!gameFile && !url) throw new U.UploadError('Choose a new game file or enter a new URL.');
    const { staging, meta } = await U.stageGameFiles({ file: gameFile?.path, originalName: gameFile?.originalname, url: gameFile ? null : url, kind: gameFile ? (req.body.kind || 'auto') : 'web', entryHint: str(req.body.entry, 300), exeHint: str(req.body.exe, 200) });
    const dir = path.join(config.GAMES_DIR, req.game.slug);
    fs.mkdirSync(dir, { recursive: true });
    U.commitStaging(staging, dir, { replace: true });
    U.writeMeta(dir, { format: meta.format, url: meta.url, entry: meta.entry, core: meta.core, type: undefined, link_url: undefined });
    const row = indexer.indexFolder(req.game.slug);
    if (!row) throw new U.UploadError('The new file is not playable.');
    res.json(G.serializeGame(row, req.user, { full: true }));
  } finally { cleanupFiles(req); }
}));

function deleteGame(req, res) {
  const dir = path.join(config.GAMES_DIR, req.game.slug);
  fs.rmSync(dir, { recursive: true, force: true });
  db.prepare('DELETE FROM games WHERE id = ?').run(req.game.id);
  db.prepare(`DELETE FROM comments WHERE target_type = 'game' AND target_id = ?`).run(req.game.id);
  db.prepare(`DELETE FROM reactions WHERE target_type = 'game' AND target_id = ?`).run(req.game.id);
  events.broadcast('game:removed', { slug: req.game.slug, title: req.game.title, counts: indexer.counts() });
  res.json({ ok: true });
}
router.delete('/games/:slug', writeLimit, auth.requireUser, loadGame, canEdit, deleteGame);
router.delete('/admin/games/:slug', auth.requireUser, auth.requireAdmin, loadGame, deleteGame);

/* ------------------------------------------------------------ comments + reactions */
const MAX_DEPTH = 5;           // visual nesting cap; deeper replies attach to the capped ancestor
const MAX_COMMENTS = 600;
function commentTotals(id) {
  const r = db.prepare(`SELECT COALESCE(SUM(value = 1),0) likes, COALESCE(SUM(value = -1),0) dislikes FROM reactions WHERE target_type = 'comment' AND target_id = ?`).get(id);
  return { likes: r.likes, dislikes: r.dislikes, score: r.likes - r.dislikes };
}
function serializeComment(c, viewer, owner) {
  const author = db.prepare('SELECT * FROM users WHERE id = ?').get(c.user_id);
  const gone = !!c.deleted;
  const isMine = !!viewer && viewer.id === c.user_id;
  return {
    id: c.id, parent_id: c.parent_id || null, target_type: c.target_type, target_id: c.target_id,
    body: gone ? '' : richText(c.body), body_raw: gone ? '' : c.body,
    created_at: c.created_at, edited_at: c.edited_at || null, deleted: gone,
    author: gone ? null : G.publicUser(author, viewer),
    is_owner: !gone && !!owner && owner === c.user_id,
    can_edit: !gone && isMine, can_delete: !gone && !!viewer && (viewer.is_admin || isMine),
    reactions: gone ? { likes: 0, dislikes: 0, score: 0, viewer_reaction: null } : { ...G.reactionsFor('comment', c.id, viewer), ...commentTotals(c.id) },
  };
}
function targetExists(type, id) {
  if (type === 'game') return !!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id);
  if (type === 'profile') return !!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id);
  return false;
}
/** The page owner (game uploader or profile owner) gets an "Author" badge on their comments. */
function targetOwner(type, id) {
  if (type === 'profile') return id;
  return db.prepare('SELECT uploader_id FROM games WHERE id = ?').get(id)?.uploader_id || null;
}
function depthOf(c) { let d = 0; let cur = c; while (cur && cur.parent_id && d < 50) { cur = db.prepare('SELECT parent_id FROM comments WHERE id = ?').get(cur.parent_id); d++; } return d; }
/** Remove soft-deleted ancestors that no longer have any children. */
function pruneGhosts(parentId) {
  while (parentId) {
    const p = db.prepare('SELECT * FROM comments WHERE id = ?').get(parentId);
    if (!p || !p.deleted) return;
    if (db.prepare('SELECT 1 FROM comments WHERE parent_id = ?').get(p.id)) return;
    db.prepare('DELETE FROM comments WHERE id = ?').run(p.id);
    events.broadcast('comment:deleted', { id: p.id, target_type: p.target_type, target_id: p.target_id });
    parentId = p.parent_id;
  }
}
const commentPaths = ['/game/:id/comments', '/profile/:id/comments'];
const ctype = req => req.path.split('/')[1];
router.get(commentPaths, (req, res) => {
  const type = ctype(req); const id = Number(req.params.id);
  const owner = targetOwner(type, id);
  const rows = db.prepare('SELECT * FROM comments WHERE target_type = ? AND target_id = ? ORDER BY created_at ASC, id ASC LIMIT ?').all(type, id, MAX_COMMENTS);
  res.json(rows.map(c => serializeComment(c, req.user, owner)));
});
router.post(commentPaths, commentLimit, auth.requireUser, (req, res) => {
  const type = ctype(req); const id = Number(req.params.id);
  if (!targetExists(type, id)) return fail(res, 404, 'Nothing to comment on here.');
  const body = str(req.body.body, 2000);
  if (body.length < 1) return fail(res, 400, 'Write something first.');
  let parentId = null;
  if (req.body.parent_id !== undefined && req.body.parent_id !== null && req.body.parent_id !== '') {
    let parent = db.prepare('SELECT * FROM comments WHERE id = ?').get(Number(req.body.parent_id));
    if (!parent || parent.target_type !== type || parent.target_id !== id) return fail(res, 400, 'That comment is not part of this thread.');
    if (parent.deleted) return fail(res, 400, 'You cannot reply to a deleted comment.');
    while (depthOf(parent) >= MAX_DEPTH && parent.parent_id) parent = db.prepare('SELECT * FROM comments WHERE id = ?').get(parent.parent_id);
    parentId = parent.id;
  }
  if (db.prepare('SELECT count(*) c FROM comments WHERE target_type = ? AND target_id = ?').get(type, id).c >= MAX_COMMENTS) return fail(res, 400, 'This thread is full.');
  const info = db.prepare('INSERT INTO comments (target_type, target_id, user_id, body, parent_id) VALUES (?, ?, ?, ?, ?)').run(type, id, req.user.id, body, parentId);
  const row = db.prepare('SELECT * FROM comments WHERE id = ?').get(info.lastInsertRowid);
  const owner = targetOwner(type, id);
  const c = serializeComment(row, req.user, owner);
  events.broadcast('comment:new', { target_type: type, target_id: id, comment: serializeComment(row, null, owner) });
  res.status(201).json(c);
});
router.put('/comments/:id', writeLimit, auth.requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM comments WHERE id = ?').get(Number(req.params.id));
  if (!c || c.deleted) return fail(res, 404, 'Comment not found.');
  if (c.user_id !== req.user.id) return fail(res, 403, 'You can only edit your own comments.');
  const body = str(req.body.body, 2000);
  if (body.length < 1) return fail(res, 400, 'Write something first.');
  db.prepare("UPDATE comments SET body = ?, edited_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(body, c.id);
  const out = serializeComment(db.prepare('SELECT * FROM comments WHERE id = ?').get(c.id), req.user, targetOwner(c.target_type, c.target_id));
  events.broadcast('comment:updated', { target_type: c.target_type, target_id: c.target_id, comment: { ...out, can_edit: false, can_delete: false, reactions: { ...out.reactions, viewer_reaction: null } } });
  res.json(out);
});
router.delete('/comments/:id', writeLimit, auth.requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM comments WHERE id = ?').get(Number(req.params.id));
  if (!c) return fail(res, 404, 'Comment not found.');
  if (!req.user.is_admin && c.user_id !== req.user.id) return fail(res, 403, 'You can only delete your own comments.');
  const hasReplies = !!db.prepare('SELECT 1 FROM comments WHERE parent_id = ?').get(c.id);
  if (hasReplies) {
    // Keep the thread intact: blank the comment, drop its votes, and show "[deleted]".
    db.prepare("UPDATE comments SET deleted = 1, body = '' WHERE id = ?").run(c.id);
    db.prepare("DELETE FROM reactions WHERE target_type = 'comment' AND target_id = ?").run(c.id);
    events.broadcast('comment:updated', { target_type: c.target_type, target_id: c.target_id, comment: serializeComment(db.prepare('SELECT * FROM comments WHERE id = ?').get(c.id), null, null) });
    return res.json({ ok: true, soft: true });
  }
  db.prepare('DELETE FROM comments WHERE id = ?').run(c.id);
  db.prepare("DELETE FROM reactions WHERE target_type = 'comment' AND target_id = ?").run(c.id);
  events.broadcast('comment:deleted', { id: c.id, target_type: c.target_type, target_id: c.target_id });
  pruneGhosts(c.parent_id);
  res.json({ ok: true, soft: false });
});
router.put('/reactions/:type/:id', writeLimit, auth.requireUser, (req, res) => {
  if (!['game', 'comment', 'profile'].includes(req.params.type)) return fail(res, 404, 'Unknown reaction target.');
  const value = Number(req.body.value);
  if (![1, -1, 0].includes(value)) return fail(res, 400, 'Reaction must be 1, -1 or 0.');
  const { type } = req.params; const id = Number(req.params.id);
  if (type === 'comment') { const c = db.prepare('SELECT deleted FROM comments WHERE id = ?').get(id); if (!c || c.deleted) return fail(res, 404, 'Comment not found.'); }
  const cur = db.prepare('SELECT value FROM reactions WHERE target_type = ? AND target_id = ? AND user_id = ?').get(type, id, req.user.id);
  if (value === 0 || (cur && cur.value === value)) db.prepare('DELETE FROM reactions WHERE target_type = ? AND target_id = ? AND user_id = ?').run(type, id, req.user.id);
  else db.prepare('INSERT INTO reactions (target_type, target_id, user_id, value) VALUES (?, ?, ?, ?) ON CONFLICT(target_type, target_id, user_id) DO UPDATE SET value = excluded.value').run(type, id, req.user.id, value);
  const out = G.reactionsFor(type, id, req.user);
  if (type === 'comment') {
    const t = commentTotals(id);
    events.broadcast('comment:score', { id, likes: t.likes, dislikes: t.dislikes, score: t.score });
    return res.json({ ...out, score: t.score });
  }
  res.json({ ...out, score: out.likes - out.dislikes });
});

/* ------------------------------------------------------------ proxy helpers */
router.get('/proxy', (req, res) => {
  if (!config.PROXY_ENABLED) return fail(res, 503, 'The VPS proxy is turned off on this server.');
  const url = String(req.query.url || '');
  res.redirect(302, `${config.GAME_ORIGIN}/proxy?url=${encodeURIComponent(url)}`);
});
router.get('/proxy/check', wrap(async (req, res) => {
  try {
    const u = validateTarget(String(req.query.url || ''), { blocklist: config.PROXY_BLOCKLIST });
    await new Promise((resolve, reject) => makeLookup(false)(u.hostname, {}, err => (err ? reject(err) : resolve())));
    res.json({ ok: true, url: u.href, proxied: `${config.GAME_ORIGIN}/proxy?url=${encodeURIComponent(u.href)}` });
  } catch (e) { res.status(e.status || 400).json({ ok: false, detail: e.message }); }
}));

/* ------------------------------------------------------------ admin */
router.post('/admin/reindex', auth.requireUser, auth.requireAdmin, (req, res) => res.json(indexer.fullScan()));
router.get('/admin/index-status', auth.requireUser, auth.requireAdmin, (req, res) => res.json(indexer.getStatus()));
router.get('/index/status', (req, res) => { const s = indexer.getStatus(); res.json({ active: s.active, scanning: s.scanning, online: s.online, total: s.total, last_scan: s.last_scan, last_event: s.last_event }); });
router.put('/admin/games/:slug/feature', auth.requireUser, auth.requireAdmin, loadGame, (req, res) => {
  const dir = path.join(config.GAMES_DIR, req.game.slug);
  U.writeMeta(dir, { featured: !!req.body.featured });
  res.json(G.serializeGame(indexer.indexFolder(req.game.slug) || req.game, req.user));
});
router.get('/admin/users', auth.requireUser, auth.requireAdmin, (req, res) => {
  res.json(db.prepare('SELECT id, username, email, is_admin, created_at, last_online FROM users ORDER BY id').all());
});

/* ------------------------------------------------------------ errors */
router.use((req, res) => fail(res, 404, 'Unknown API endpoint.'));
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  cleanupFiles(req);
  if (err instanceof multer.MulterError) return fail(res, err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, err.code === 'LIMIT_FILE_SIZE' ? `File is too large (limit ${Math.round(config.MAX_UPLOAD_BYTES / 1048576)} MB).` : err.message);
  if (err instanceof U.UploadError) return fail(res, err.status, err.message);
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'Malformed JSON.');
  console.error('[api]', err);
  fail(res, 500, 'Something went wrong on the server.');
});

module.exports = router;
