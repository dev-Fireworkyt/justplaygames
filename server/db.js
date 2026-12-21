'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');

fs.mkdirSync(path.dirname(config.DB_PATH), { recursive: true });
const db = new Database(config.DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  bio TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT 'preset:1',
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_online TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  tags TEXT NOT NULL DEFAULT '',
  controls TEXT NOT NULL DEFAULT '',
  developer TEXT NOT NULL DEFAULT '',
  format TEXT,
  entry TEXT,
  core TEXT,
  engine TEXT,
  url TEXT,
  thumbnail TEXT,
  orientation TEXT NOT NULL DEFAULT 'landscape',
  featured INTEGER NOT NULL DEFAULT 0,
  uploader_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploader_name TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'folder',
  listed INTEGER NOT NULL DEFAULT 1,
  missing INTEGER NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  indexed_at TEXT
);
CREATE INDEX IF NOT EXISTS games_listed ON games(listed, missing);
CREATE TABLE IF NOT EXISTS ratings (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  PRIMARY KEY (game_id, user_id)
);
CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, game_id)
);
CREATE TABLE IF NOT EXISTS history (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  played_at TEXT NOT NULL,
  times INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, game_id)
);
CREATE TABLE IF NOT EXISTS plays_log (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  played_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS plays_log_game ON plays_log(game_id, played_at);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS comments_target ON comments(target_type, target_id);
CREATE TABLE IF NOT EXISTS reactions (
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value INTEGER NOT NULL,
  PRIMARY KEY (target_type, target_id, user_id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS games_fts USING fts5(
  title, slug, description, category, tags, format, uploader,
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS games_ai AFTER INSERT ON games BEGIN
  INSERT INTO games_fts(rowid, title, slug, description, category, tags, format, uploader)
  VALUES (new.id, new.title, new.slug, new.description, new.category, new.tags, new.format, new.uploader_name);
END;
CREATE TRIGGER IF NOT EXISTS games_ad AFTER DELETE ON games BEGIN
  DELETE FROM games_fts WHERE rowid = old.id;
END;
CREATE TRIGGER IF NOT EXISTS games_au AFTER UPDATE OF title, slug, description, category, tags, format, uploader_name ON games BEGIN
  DELETE FROM games_fts WHERE rowid = old.id;
  INSERT INTO games_fts(rowid, title, slug, description, category, tags, format, uploader)
  VALUES (new.id, new.title, new.slug, new.description, new.category, new.tags, new.format, new.uploader_name);
END;
`);

// Rebuild FTS if it is out of sync (e.g. database copied from an older build).
const ftsCount = db.prepare('SELECT count(*) c FROM games_fts').get().c;
const gameCount = db.prepare('SELECT count(*) c FROM games').get().c;
if (ftsCount !== gameCount) {
  db.exec(`DELETE FROM games_fts; INSERT INTO games_fts(rowid, title, slug, description, category, tags, format, uploader)
    SELECT id, title, slug, description, category, tags, format, uploader_name FROM games;`);
}

// Forum-style comments: threaded replies, edits and soft deletes (added after v1).
{
  const cols = db.prepare('PRAGMA table_info(comments)').all().map(c => c.name);
  if (!cols.includes('parent_id')) db.exec('ALTER TABLE comments ADD COLUMN parent_id INTEGER REFERENCES comments(id) ON DELETE SET NULL');
  if (!cols.includes('edited_at')) db.exec('ALTER TABLE comments ADD COLUMN edited_at TEXT');
  if (!cols.includes('deleted')) db.exec('ALTER TABLE comments ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE INDEX IF NOT EXISTS comments_parent ON comments(parent_id)');
}

const now = () => new Date().toISOString();

module.exports = { db, now };
