'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, now } = require('./db');
const config = require('./config');

const COOKIE = 'jpg_sid';
const SESSION_MS = config.SESSION_DAYS * 24 * 3600 * 1000;

const q = {
  session: db.prepare(`SELECT s.id sid, s.csrf, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`),
  insertSession: db.prepare('INSERT INTO sessions (id, user_id, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  purge: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
  touch: db.prepare('UPDATE users SET last_online = ? WHERE id = ?'),
};

function createSession(res, userId) {
  const id = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const t = Date.now();
  q.insertSession.run(id, userId, csrf, t, t + SESSION_MS);
  res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: config.COOKIE_SECURE, signed: true, maxAge: SESSION_MS, path: '/' });
  return { id, csrf };
}

function destroySession(req, res) {
  if (req.sessionId) q.deleteSession.run(req.sessionId);
  res.clearCookie(COOKIE, { path: '/' });
}

/** Rotate: kill every session of the user and issue a fresh one (used after a password change). */
function rotateSessions(res, userId) {
  q.deleteUserSessions.run(userId);
  return createSession(res, userId);
}

let lastTouch = new Map();
function sessionMiddleware(req, res, next) {
  req.user = null;
  const sid = req.signedCookies && req.signedCookies[COOKIE];
  if (sid) {
    const row = q.session.get(sid);
    if (row && row.expires_at > Date.now()) {
      req.sessionId = row.sid;
      req.csrf = row.csrf;
      delete row.sid; delete row.csrf; delete row.expires_at;
      req.user = row;
      const lt = lastTouch.get(row.id) || 0;
      if (Date.now() - lt > 60000) { lastTouch.set(row.id, Date.now()); q.touch.run(now(), row.id); }
    } else if (row) q.deleteSession.run(sid);
  }
  next();
}

// CSRF: every state-changing API call from a logged-in browser must echo the
// per-session token in X-CSRF-Token. Custom headers also force a CORS preflight,
// which this server never approves for other origins.
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.user) return next();
  const token = req.get('x-csrf-token');
  if (!token || token.length !== req.csrf.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.csrf))) {
    return res.status(403).json({ detail: 'Security token missing or expired. Reload the page and try again.' });
  }
  next();
}

const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ detail: 'Please log in first.' }));
const requireAdmin = (req, res, next) => (req.user?.is_admin ? next() : res.status(403).json({ detail: 'Administrator access required.' }));

function passwordProblem(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password needs at least one letter and one number.';
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return 'Password must not contain your username.';
  return null;
}

const hashPassword = pw => bcrypt.hashSync(pw, 11);
const checkPassword = (pw, hash) => { try { return bcrypt.compareSync(String(pw || ''), hash); } catch { return false; } };

setInterval(() => q.purge.run(Date.now()), 3600 * 1000).unref();

module.exports = { COOKIE, createSession, destroySession, rotateSessions, sessionMiddleware, csrfGuard, requireUser, requireAdmin, passwordProblem, hashPassword, checkPassword };
