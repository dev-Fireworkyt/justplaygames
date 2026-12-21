// Copies the Ruffle (Flash emulator, WebAssembly) build from node_modules into public/vendor/ruffle
// so Flash games play without any CDN. Runs automatically after `npm install`.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'node_modules', '@ruffle-rs', 'ruffle');
const dest = path.join(__dirname, '..', 'public', 'vendor', 'ruffle');
if (!fs.existsSync(src)) { console.log('[vendor] @ruffle-rs/ruffle not installed; Flash will use the unpkg CDN fallback.'); process.exit(0); }
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
for (const f of fs.readdirSync(src)) {
  if (/\.(js|wasm|map)$/.test(f) && !/\.d\.ts$/.test(f)) fs.copyFileSync(path.join(src, f), path.join(dest, f));
}
console.log('[vendor] Ruffle copied to public/vendor/ruffle');
