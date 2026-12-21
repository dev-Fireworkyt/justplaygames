'use strict';
// Format catalogue and folder auto-detection shared by the live indexer, upload
// pipeline and importer.
const fs = require('fs');
const path = require('path');

const ROM_CORES = {
  nes: 'nes', sfc: 'snes', smc: 'snes', gba: 'gba', gb: 'gb', gbc: 'gb',
  n64: 'n64', z64: 'n64', v64: 'n64', md: 'segaMD', gen: 'segaMD', smd: 'segaMD', nds: 'nds',
};
const ROM_EXT = Object.keys(ROM_CORES);
const THUMB_NAMES = ['thumbnail.png', 'thumbnail.jpg', 'thumbnail.jpeg', 'thumbnail.webp', 'thumbnail.gif'];

// Public format ids. "link" from coolminigames is mapped to "web".
const FORMATS = {
  flash: { label: 'Flash', badge: 'FLASH', runtime: 'Ruffle (WebAssembly)' },
  html5: { label: 'HTML5', badge: 'HTML5', runtime: 'Browser (iframe)' },
  web: { label: 'Web URL', badge: 'WEB', runtime: 'Direct / VPS proxy / Localhost proxy' },
  rom: { label: 'Retro ROM', badge: 'RETRO', runtime: 'EmulatorJS' },
  dos: { label: 'DOS', badge: 'DOS', runtime: 'js-dos' },
  scratch: { label: 'Scratch', badge: 'SCRATCH', runtime: 'TurboWarp' },
};

const CATEGORIES = ['Action', 'Adventure', 'Arcade', 'Puzzle', 'Racing', 'Shooter', 'Sports', 'Strategy', 'Multiplayer', 'Retro', 'Simulation', 'Tools', 'Other'];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm', '.data': 'application/octet-stream', '.mem': 'application/octet-stream',
  '.pck': 'application/octet-stream', '.unityweb': 'application/octet-stream', '.symbols.json': 'application/json',
  '.swf': 'application/x-shockwave-flash', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.zip': 'application/zip', '.jsdos': 'application/zip', '.sb3': 'application/x.scratch.sb3',
  '.p8': 'text/plain', '.nes': 'application/octet-stream', '.gba': 'application/octet-stream',
};

function mimeFor(file) {
  let f = file.toLowerCase();
  if (f.endsWith('.gz')) f = f.slice(0, -3); else if (f.endsWith('.br')) f = f.slice(0, -3);
  return MIME[path.extname(f)] || 'application/octet-stream';
}

function slugify(s) {
  return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
}

function titleFromSlug(slug) {
  return String(slug).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase());
}

const isSafeSlug = s => /^[a-z0-9][a-z0-9-]{0,63}$/.test(s);

function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function listFiles(dir, depth = 0, max = 400, out = [], base = dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (out.length >= max) break;
    if (e.name.startsWith('.') && e.name !== '.jsdos') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth < 3) listFiles(full, depth + 1, max, out, base); }
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/** Detect the playable format of a game folder. Returns null when nothing playable is present. */
function detectFolder(dir, meta = {}) {
  const files = listFiles(dir);
  const lower = files.map(f => f.toLowerCase());
  const has = n => lower.includes(n);
  const find = pred => files[lower.findIndex(pred)];
  const typeHint = String(meta.format || meta.type || '').toLowerCase();
  const url = meta.url || meta.link_url;
  let engine = meta.engine || null;

  if (/^(web|link|url)$/.test(typeHint) && url) return { format: 'web', entry: url, engine: 'web', files };
  if (meta.entry && files.includes(meta.entry)) {
    const ext = path.extname(meta.entry).toLowerCase().slice(1);
    const f = ext === 'swf' ? 'flash' : ROM_CORES[ext] ? 'rom' : ext === 'jsdos' ? 'dos' : ext === 'sb3' ? 'scratch' : 'html5';
    return { format: f, entry: meta.entry, core: ROM_CORES[ext] || meta.core, engine: engine || detectEngine(lower), files };
  }
  if (has('game.swf')) return { format: 'flash', entry: find(f => f === 'game.swf'), files };
  if (has('index.html')) return { format: 'html5', entry: find(f => f === 'index.html'), engine: engine || detectEngine(lower), files };
  // Single wrapper folder (e.g. MyGame/index.html or Build/WebGL/index.html)
  const nestedIndex = lower.filter(f => f.endsWith('/index.html')).sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (nestedIndex) return { format: 'html5', entry: files[lower.indexOf(nestedIndex)], engine: engine || detectEngine(lower), files };
  const swf = find(f => f.endsWith('.swf'));
  if (swf) return { format: 'flash', entry: swf, files };
  const jsdos = find(f => f.endsWith('.jsdos'));
  if (jsdos) return { format: 'dos', entry: jsdos, files };
  const sb3 = find(f => f.endsWith('.sb3'));
  if (sb3) return { format: 'scratch', entry: sb3, files };
  const rom = find(f => ROM_CORES[path.extname(f).slice(1)]);
  if (rom) return { format: 'rom', entry: rom, core: meta.core || ROM_CORES[path.extname(rom.toLowerCase()).slice(1)], files };
  if (typeHint === 'dos') { const z = find(f => f.endsWith('.zip')); if (z) return { format: 'dos', entry: z, files }; }
  const html = find(f => /\.html?$/.test(f) && !f.includes('/'));
  if (html) return { format: 'html5', entry: html, engine: engine || detectEngine(lower), files };
  if (url) return { format: 'web', entry: url, engine: 'web', files };
  return null;
}

function detectEngine(lowerFiles) {
  if (lowerFiles.some(f => /\.loader\.js$/.test(f) || /unityloader\.js$/.test(f) || /\.framework\.js(\.gz|\.br)?$/.test(f))) return 'unity';
  if (lowerFiles.some(f => f.endsWith('.pck'))) return 'godot';
  if (lowerFiles.some(f => f.endsWith('.p8') || f.endsWith('.p8.png'))) return 'pico8';
  return null;
}

function findThumbnail(dir) {
  for (const n of THUMB_NAMES) if (fs.existsSync(path.join(dir, n))) return n;
  return null;
}

module.exports = { ROM_CORES, ROM_EXT, THUMB_NAMES, FORMATS, CATEGORIES, MIME, mimeFor, slugify, titleFromSlug, isSafeSlug, readJsonSafe, detectFolder, findThumbnail, listFiles };
