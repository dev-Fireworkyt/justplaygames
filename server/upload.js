'use strict';
// Upload pipeline: zip-slip-safe extraction, entry detection, DOS bundles, thumbnails, meta.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const yauzl = require('yauzl');
const AdmZip = require('adm-zip');
const config = require('./config');
const { ROM_CORES, slugify, isSafeSlug, readJsonSafe } = require('./formats');

class UploadError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

/** Resolve an archive entry name inside dest, or return null if it escapes (Zip-Slip). */
function safeJoin(dest, entryName) {
  const name = entryName.replace(/\\/g, '/');
  if (!name || name.includes('\0') || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return null;
  const parts = name.split('/').filter(p => p && p !== '.');
  if (parts.some(p => p === '..')) return null;
  const target = path.resolve(dest, ...parts);
  const root = path.resolve(dest) + path.sep;
  return target.startsWith(root) ? target : null;
}

/** Extract a zip with entry-count and real decompressed-size caps. Symlinks are refused. */
function extractZip(zipPath, dest, { maxEntries = config.MAX_ZIP_ENTRIES, maxBytes = config.MAX_UNZIP_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, decodeStrings: true, validateEntrySizes: true }, (err, zip) => {
      if (err) return reject(new UploadError('That file is not a valid ZIP archive.'));
      let count = 0, total = 0, done = false;
      const fail = e => { if (done) return; done = true; zip.close(); reject(e); };
      zip.on('error', e => fail(new UploadError(`ZIP error: ${e.message}`)));
      zip.on('end', () => { if (!done) { done = true; resolve({ count, total }); } });
      zip.on('entry', entry => {
        if (++count > maxEntries) return fail(new UploadError(`ZIP has more than ${maxEntries} files.`));
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (mode === 0o120000) return fail(new UploadError('ZIP contains a symbolic link, which is not allowed.'));
        if (/(^|\/)__MACOSX\//.test(entry.fileName) || /(^|\/)\.DS_Store$/.test(entry.fileName)) return zip.readEntry();
        const target = safeJoin(dest, entry.fileName);
        if (!target) return fail(new UploadError(`Unsafe path in ZIP: ${entry.fileName}`));
        if (/\/$/.test(entry.fileName)) { fs.mkdirSync(target, { recursive: true }); return zip.readEntry(); }
        if (total + entry.uncompressedSize > maxBytes) return fail(new UploadError('ZIP is too large once extracted.'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        zip.openReadStream(entry, (e2, stream) => {
          if (e2) return fail(new UploadError(`Could not read ${entry.fileName}`));
          const out = fs.createWriteStream(target, { flags: 'wx' });
          stream.on('data', chunk => {
            total += chunk.length;
            if (total > maxBytes) { stream.destroy(); out.destroy(); fail(new UploadError('ZIP is too large once extracted.')); }
          });
          stream.on('error', e3 => fail(new UploadError(e3.message)));
          out.on('error', e4 => fail(new UploadError(e4.code === 'EEXIST' ? `Duplicate file in ZIP: ${entry.fileName}` : e4.message)));
          out.on('finish', () => { if (!done) zip.readEntry(); });
          stream.pipe(out);
        });
      });
      zip.readEntry();
    });
  });
}

/** List entry names without loading the archive into memory. */
function listZip(zipPath, max = config.MAX_ZIP_ENTRIES) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(new UploadError('That file is not a valid ZIP archive.'));
      const names = [];
      zip.on('entry', e => { names.push(e.fileName); if (names.length > max) { zip.close(); reject(new UploadError(`ZIP has more than ${max} files.`)); } else zip.readEntry(); });
      zip.on('end', () => resolve(names));
      zip.on('error', e => reject(new UploadError(`ZIP error: ${e.message}`)));
      zip.readEntry();
    });
  });
}

/** If the extracted tree is a single wrapper folder, hoist its content up one level. */
function hoistSingleFolder(dir) {
  for (let i = 0; i < 3; i++) {
    const entries = fs.readdirSync(dir).filter(n => n !== '__MACOSX' && n !== '.DS_Store');
    if (entries.length !== 1) return;
    const only = path.join(dir, entries[0]);
    if (!fs.statSync(only).isDirectory()) return;
    if (fs.existsSync(path.join(dir, 'index.html'))) return;
    const tmp = dir + '.hoist-' + crypto.randomBytes(4).toString('hex');
    fs.renameSync(only, tmp);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
  }
}

function findFiles(dir, pred, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) findFiles(full, pred, base, out);
    else if (pred(e.name.toLowerCase())) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/** Wrap a plain DOS zip into a js-dos .jsdos bundle with an autoexec that launches the main executable. */
function buildJsdosBundle(zipPath, outPath, exeHint) {
  const zip = new AdmZip(zipPath);
  const names = zip.getEntries().filter(e => !e.isDirectory).map(e => e.entryName);
  for (const n of names) if (!safeJoin('/x', n)) throw new UploadError(`Unsafe path in ZIP: ${n}`);
  if (names.some(n => n.startsWith('.jsdos/'))) { fs.copyFileSync(zipPath, outPath); return; }
  const exes = names.filter(n => /\.(exe|com|bat)$/i.test(n)).sort((a, b) => a.split('/').length - b.split('/').length || /setup|install/i.test(a) - /setup|install/i.test(b));
  const exe = (exeHint && names.find(n => n.toLowerCase() === exeHint.toLowerCase())) || exes[0];
  if (!exe) throw new UploadError('No .EXE, .COM or .BAT file found in the DOS ZIP.');
  const parts = exe.split('/');
  const file = parts.pop();
  const conf = `[sdl]\nautolock=true\n[cpu]\ncycles=auto\n[autoexec]\nmount c .\nc:\n${parts.length ? `cd ${parts.join('\\')}\n` : ''}${file}\n`;
  zip.addFile('.jsdos/dosbox.conf', Buffer.from(conf));
  zip.writeZip(outPath);
}

function uniqueSlug(base, exists) {
  let slug = slugify(base) || 'game';
  if (!isSafeSlug(slug)) slug = 'game-' + crypto.randomBytes(3).toString('hex');
  let s = slug, i = 2;
  while (exists(s)) s = `${slug}-${i++}`.slice(0, 64);
  return s;
}

const THUMB_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
function sniffImage(file) {
  const b = Buffer.alloc(12);
  const fd = fs.openSync(file, 'r'); fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
  if (b[0] === 0x89 && b[1] === 0x50) return '.png';
  if (b[0] === 0xff && b[1] === 0xd8) return '.jpg';
  if (b.toString('ascii', 0, 3) === 'GIF') return '.gif';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  return null;
}

/** Move an uploaded image into the game folder as thumbnail.<ext>, removing older thumbnails. */
function placeThumbnail(tmpFile, gameDir) {
  const ext = sniffImage(tmpFile);
  if (!ext) throw new UploadError('Thumbnail must be a PNG, JPEG, GIF or WebP image.');
  for (const e of THUMB_EXT) fs.rmSync(path.join(gameDir, 'thumbnail' + e), { force: true });
  fs.rmSync(path.join(gameDir, 'thumbnail.jpeg'), { force: true });
  fs.copyFileSync(tmpFile, path.join(gameDir, 'thumbnail' + ext));
  fs.rmSync(tmpFile, { force: true });
}

/**
 * Build a game folder in a staging dir from an uploaded file or URL.
 * kind: zip | swf | html | rom | jsdos | dos-zip | sb3 | web
 */
async function stageGameFiles({ file, originalName, url, kind, entryHint, exeHint }) {
  const staging = path.join(config.TMP_DIR, 'stage-' + crypto.randomBytes(8).toString('hex'));
  fs.mkdirSync(staging, { recursive: true });
  try {
    const ext = path.extname(originalName || '').toLowerCase();
    if (!kind || kind === 'auto') {
      if (url && !file) kind = 'web';
      else if (ext === '.zip') kind = 'zip';
      else if (ext === '.swf') kind = 'swf';
      else if (ext === '.html' || ext === '.htm') kind = 'html';
      else if (ext === '.jsdos') kind = 'jsdos';
      else if (ext === '.sb3') kind = 'sb3';
      else if (ROM_CORES[ext.slice(1)]) kind = 'rom';
      else throw new UploadError('Unsupported file type. Use ZIP, HTML, SWF, a ROM, .jsdos or .sb3.');
    }
    const meta = {};
    if (kind === 'web') {
      let u;
      try { u = new URL(url); } catch { throw new UploadError('Enter a full web address starting with https://'); }
      if (!/^https?:$/.test(u.protocol)) throw new UploadError('Only http and https links are allowed.');
      meta.format = 'web'; meta.url = u.href;
    } else if (!file) throw new UploadError('Choose a game file to upload.');
    else if (kind === 'zip') {
      // Peek: a ZIP with HTML is an HTML5 bundle (Unity, Godot, PICO-8 ...); with only EXE/COM it is a DOS game.
      const peek = (await listZip(file)).map(n => n.toLowerCase());
      const hasHtml = peek.some(n => /\.html?$/.test(n));
      const hasDos = peek.some(n => /\.(exe|com|bat)$/.test(n)) || peek.some(n => n.startsWith('.jsdos/'));
      if (!hasHtml && hasDos) { buildJsdosBundle(file, path.join(staging, 'game.jsdos'), exeHint); meta.format = 'dos'; }
      else {
        await extractZip(file, staging);
        hoistSingleFolder(staging);
        let entry = null;
        if (entryHint) {
          const clean = entryHint.replace(/^\/+/, '');
          if (safeJoin(staging, clean) && fs.existsSync(path.join(staging, clean))) entry = clean.split(path.sep).join('/');
          else throw new UploadError(`Entry file "${entryHint}" was not found in the ZIP.`);
        } else if (!fs.existsSync(path.join(staging, 'index.html'))) {
          const htmls = findFiles(staging, n => /\.html?$/.test(n)).sort((a, b) => a.split('/').length - b.split('/').length || (/index\.html$/.test(b) - /index\.html$/.test(a)));
          if (!htmls.length) {
            const inner = findFiles(staging, n => n.endsWith('.swf') || n.endsWith('.sb3') || n.endsWith('.jsdos') || !!ROM_CORES[path.extname(n).slice(1)]);
            if (!inner.length) throw new UploadError('No index.html (or other playable file) found in the ZIP.');
          } else entry = htmls[0];
        }
        if (entry) meta.entry = entry;
        meta.format = 'html5';
      }
    } else if (kind === 'dos-zip') { buildJsdosBundle(file, path.join(staging, 'game.jsdos'), exeHint); meta.format = 'dos'; }
    else if (kind === 'swf') { fs.copyFileSync(file, path.join(staging, 'game.swf')); meta.format = 'flash'; }
    else if (kind === 'html') { fs.copyFileSync(file, path.join(staging, 'index.html')); meta.format = 'html5'; }
    else if (kind === 'jsdos') { fs.copyFileSync(file, path.join(staging, 'game.jsdos')); meta.format = 'dos'; }
    else if (kind === 'sb3') { fs.copyFileSync(file, path.join(staging, 'game.sb3')); meta.format = 'scratch'; }
    else if (kind === 'rom') {
      const e = ext.slice(1);
      if (!ROM_CORES[e]) throw new UploadError('Unknown ROM type.');
      fs.copyFileSync(file, path.join(staging, 'game.' + e)); meta.format = 'rom'; meta.core = ROM_CORES[e]; meta.entry = 'game.' + e;
    } else throw new UploadError('Unknown upload type.');
    return { staging, meta };
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw e;
  }
}

/** Replace the playable files of dir with the staged ones, keeping thumbnail + meta.json. */
function commitStaging(staging, dir, { replace = false } = {}) {
  if (!replace) { fs.renameSync(staging, dir); return; }
  const keep = new Set(['meta.json', 'thumbnail.png', 'thumbnail.jpg', 'thumbnail.jpeg', 'thumbnail.webp', 'thumbnail.gif']);
  for (const n of fs.readdirSync(dir)) if (!keep.has(n)) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  for (const n of fs.readdirSync(staging)) if (!keep.has(n) || !fs.existsSync(path.join(dir, n))) fs.renameSync(path.join(staging, n), path.join(dir, n));
  fs.rmSync(staging, { recursive: true, force: true });
}

function writeMeta(dir, meta) {
  const file = path.join(dir, 'meta.json');
  const prev = readJsonSafe(file) || {};
  const next = { ...prev, ...meta };
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  fs.writeFileSync(file + '.tmp', JSON.stringify(next, null, 2));
  fs.renameSync(file + '.tmp', file);
  return next;
}

module.exports = { UploadError, safeJoin, extractZip, stageGameFiles, commitStaging, writeMeta, placeThumbnail, uniqueSlug, sniffImage, buildJsdosBundle };
