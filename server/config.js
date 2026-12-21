'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const ROOT = path.join(__dirname, '..');
const env = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
const abs = p => (path.isAbsolute(p) ? p : path.join(ROOT, p));
const bool = v => /^(1|true|yes|on)$/i.test(String(v));

const PORT = Number(env('PORT', 3000));
const GAME_PORT = Number(env('GAME_PORT', PORT + 1));

const config = {
  ROOT,
  PORT,
  GAME_PORT,
  HOST: env('HOST', '0.0.0.0'),
  PUBLIC_BASE_URL: env('PUBLIC_BASE_URL', `http://localhost:${PORT}`).replace(/\/$/, ''),
  GAME_ORIGIN: env('GAME_ORIGIN', `http://localhost:${GAME_PORT}`).replace(/\/$/, ''),
  SESSION_SECRET: env('SESSION_SECRET', 'dev-secret-change-me'),
  SESSION_DAYS: Number(env('SESSION_DAYS', 30)),
  COOKIE_SECURE: bool(env('COOKIE_SECURE', 'false')),
  TRUST_PROXY: Number(env('TRUST_PROXY', 0)),
  GAMES_DIR: abs(env('GAMES_DIR', './storage/games')),
  DB_PATH: abs(env('DB_PATH', './storage/db/justplaygames.sqlite')),
  TMP_DIR: abs(env('TMP_DIR', './storage/tmp')),
  AVATAR_DIR: abs(env('AVATAR_DIR', './storage/avatars')),
  PUBLIC_DIR: path.join(ROOT, 'public'),
  SEED_DIR: path.join(ROOT, 'seed', 'games'),
  MAX_UPLOAD_BYTES: Number(env('MAX_UPLOAD_MB', 512)) * 1024 * 1024,
  MAX_UNZIP_BYTES: Number(env('MAX_UNZIP_MB', 1024)) * 1024 * 1024,
  MAX_ZIP_ENTRIES: Number(env('MAX_ZIP_ENTRIES', 8000)),
  MAX_THUMB_BYTES: Number(env('MAX_THUMB_MB', 5)) * 1024 * 1024,
  ADMIN_USERNAME: env('ADMIN_USERNAME', 'admin'),
  ADMIN_PASSWORD: env('ADMIN_PASSWORD', ''),
  ADMIN_EMAIL: env('ADMIN_EMAIL', 'admin@localhost'),
  PROXY_ENABLED: bool(env('PROXY_ENABLED', 'true')),
  PROXY_TIMEOUT_MS: Number(env('PROXY_TIMEOUT_MS', 15000)),
  PROXY_MAX_BYTES: Number(env('PROXY_MAX_MB', 50)) * 1024 * 1024,
  PROXY_BLOCKLIST: env('PROXY_BLOCKLIST', '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  EMULATORJS_CDN: env('EMULATORJS_CDN', 'https://cdn.emulatorjs.org/stable/data/'),
  JSDOS_CDN: env('JSDOS_CDN', 'https://v8.js-dos.com/latest/'),
  TURBOWARP_EMBED: env('TURBOWARP_EMBED', 'https://turbowarp.org/embed'),
  RUFFLE_FALLBACK_CDN: env('RUFFLE_FALLBACK_CDN', 'https://unpkg.com/@ruffle-rs/ruffle'),
};

if (config.SESSION_SECRET === 'change-me-to-a-long-random-string' || config.SESSION_SECRET === 'dev-secret-change-me') {
  if (process.env.NODE_ENV === 'production') {
    console.error('[config] Refusing to start in production with the default SESSION_SECRET. Set it in .env.');
    process.exit(1);
  }
}

module.exports = config;
