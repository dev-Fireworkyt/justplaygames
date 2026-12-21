# JustPlayGames

A Windows Vista / 7 Aero game portal: host and play Flash, HTML5, Unity/Godot WebGL, retro ROMs, DOS and Scratch games, plus a built-in web/site loader. Node.js + Express + SQLite (`better-sqlite3`, FTS5), with a live filesystem indexer and server-sent events.

## Run locally
```bash
npm install          # also vendors Ruffle into public/vendor/ruffle
cp .env.example .env # set ADMIN_PASSWORD and SESSION_SECRET
npm start            # portal http://localhost:3000, game origin http://localhost:3001
```
Log in as the admin account from `.env` (`ADMIN_USERNAME` / `ADMIN_PASSWORD`).

## Add a game (live, no restart)
Create `storage/games/<slug>/` and drop in any of:
- `game.swf` (Flash, played with Ruffle)
- `index.html` or a single `.html` file (HTML5), including nested folders from a zip
- Unity/Godot WebGL build files (`.wasm`, `.data`, `.framework.js`, `.br`/`.gz`)
- ROMs: `.nes .sfc .smc .gba .gb .gbc .n64 .z64 .md .nds`
- `.jsdos` bundle, or a DOS `.zip`
- `.sb3` (Scratch, via TurboWarp) or PICO-8 bundles
- `meta.json` (optional) and `thumbnail.(png|jpg|jpeg|webp)` (optional)

Within a second the indexer detects the format, builds the title, and updates the catalogue, search and the "Recently Added" feed. Editing `meta.json` or swapping a thumbnail re-indexes; deleting the folder unlists the game. The admin can also press **Re-index Now**.

Example `meta.json`:
```json
{ "title": "Glass Breakout", "description": "Smash the glass.", "category": "Arcade", "tags": ["breakout"], "controls": "Mouse / Space", "orientation": "landscape", "featured": true }
```
A `url` key makes it a web-link game: `{ "url": "https://example.com/game" }`.

## Migrate from coolminigames
```bash
npm run import:coolminigames -- /path/to/coolminigames.duckdns.org          # a folder dump
npm run import:coolminigames -- https://coolminigames.duckdns.org           # live /api/games
npm run import:coolminigames -- <path> --dry-run                            # report only
```
Games with files are copied into `storage/games/`. Games that only have a URL are indexed as web links. Games whose files are missing are listed as "waiting" in the report.

## Accounts and uploads
Register, log in, change your password, edit your profile and avatar, upload games from the **Upload** page, and manage your games from **My Uploaded Games**. Every game page and every user profile has a forum-style discussion: threaded replies (nested up to 5 levels), ▲/▼ votes with a net score, sorting (Best / Newest / Oldest), edit and delete (a comment with replies becomes "[deleted]" so the thread stays intact), collapsible threads, an Uploader/Owner badge, and live updates over SSE. Votes feed a per-user karma score shown on profiles. Guests can read; logging in is required to post, reply and vote. Passwords are bcrypt-hashed. Sessions use HttpOnly, SameSite=Lax cookies and a CSRF token.

Uploads accept a zip (Zip-Slip-safe, with file-count and size caps, nested `index.html` detection), a single HTML file, a `.swf`, a ROM, a `.jsdos`, an `.sb3`, or a web URL.

## Web Loader
`#/web-loader` (or **Web Loader** in the nav) opens any URL in three routing modes:
- **Direct**: a plain iframe.
- **VPS proxy**: `/proxy?url=…` strips frame-blocking headers, rewrites URLs, and refuses private, loopback, link-local and metadata addresses (SSRF guard).
- **Localhost proxy**: a URL you choose, stored in `localStorage`. Run `node local-proxy.js --port 8080` on your own computer.

## Player
The game window has a toolbar (favourite, open in new tab, reload, theatre, fullscreen) and a ☰ drawer with working controls:
- **FPS cap** (uncapped / 60 / 45 / 30 / 15) and a live FPS counter.
- **Graphics**: Auto, high-performance WebGL, or a software fallback. Ruffle also switches to its canvas renderer.
- **Render scale** 0.5× to 2×, and smooth or pixelated rendering.
- **GPU diagnostics** from `WEBGL_debug_renderer_info`.
- **Routing**: Direct, VPS proxy or localhost proxy, with Apply & Reload.
- **Format options**: Flash quality, letterbox, context menu, background; ROM shader.
- **Display**: aspect ratio, mute, brightness and contrast.

## Pages
- `/` home with featured games, trending, recently added, top rated, categories and formats.
- `/browse`, `/search?q=`, `/category/:name`, `/format/:name`.
- `/game/:slug` (discussion thread, server-rendered meta and JSON-LD for search engines), `/u/:username`.
- `/account`, `/upload`, `/edit/:slug`, `/web-loader`, `/admin`, `/design-system`.
- `/sitemap.xml`, `/robots.txt`.

## Scripts
| Command | What it does |
|---|---|
| `npm start` | run the server |
| `npm run dev` | run with auto-reload |
| `npm test` | full smoke test (spawns a server in a temp folder) |
| `npm run build:pages` | build the static GitHub Pages demo into `dist-pages/` |
| `npm run import:coolminigames -- <src>` | import games from a dump or live site |
| `node local-proxy.js --port 8080` | run the localhost proxy helper |

## Layout
```
server/   API routes, auth, upload pipeline, live indexer, proxy, DB, SSE
public/   portal HTML/CSS/JS, Aero design system, runtimes (Ruffle, EmulatorJS, js-dos, TurboWarp shims)
storage/  games/ (indexed folders), db/ (SQLite), tmp/, avatars/
seed/     starter games copied into storage/games on first start
scripts/  importer, Pages builder, smoke test, Ruffle vendoring
```

## Deploy
See [DEPLOY_VPS.md](DEPLOY_VPS.md) for PM2 (`ecosystem.config.cjs`), nginx (`nginx.conf.example`), HTTPS, the separate game origin and backups. The design rules are in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## Limits
- Upstream proxy fetching and the EmulatorJS, js-dos and TurboWarp CDNs depend on the network at runtime; they were not exercised against live upstreams in the build sandbox.
- The GitHub Pages demo is browser-only: accounts, ratings, comments and uploads are stored in each visitor's browser, and the catalogue is a snapshot.
