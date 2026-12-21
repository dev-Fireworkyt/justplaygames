# Deploying JustPlayGames on a Linux VPS

JustPlayGames is one Node process (Express + SQLite) plus a separate **game content origin**.
Nothing else is required: no external database, no Redis.

## 1. Requirements
- Ubuntu 22.04/24.04 (or any systemd Linux), Node.js 18.17+ (20 LTS recommended), build tools for `better-sqlite3` (`build-essential python3`), nginx, certbot, PM2.
- Two DNS records pointing at the VPS: `games.example.com` (portal) and `play.example.com` (game content).

## 2. Install
```bash
sudo apt-get update && sudo apt-get install -y build-essential python3 nginx certbot python3-certbot-nginx
sudo npm install -g pm2
sudo adduser --system --group --home /srv/justplaygames jpg
sudo -u jpg git clone https://github.com/<you>/justplaygames.git /srv/justplaygames/app
cd /srv/justplaygames/app
sudo -u jpg npm ci --omit=dev
sudo -u jpg cp .env.example .env
```

## 3. Configure `.env`
```bash
NODE_ENV=production
PORT=3000
GAME_PORT=3001
PUBLIC_BASE_URL=https://games.example.com
GAME_ORIGIN=https://play.example.com
SESSION_SECRET=<openssl rand -hex 48>
COOKIE_SECURE=true
TRUST_PROXY=1
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<a strong password>
MAX_UPLOAD_MB=512
```
The server refuses to start in production with the default `SESSION_SECRET`.

Put games in `storage/games/<slug>/`. Copying a folder from `coolminigames.duckdns.org` works unchanged (`thumbnail.*`, `game.swf`, `index.html`, `meta.json`, ROMs, `.jsdos`, `.sb3`). The live indexer picks it up within a second; no restart.

To migrate from the old site: `npm run import:coolminigames -- /path/to/dump` (or `-- https://coolminigames.duckdns.org`).

## 4. Start with PM2
```bash
cd /srv/justplaygames/app
pm2 start ecosystem.config.cjs --env production
pm2 save
pm2 startup systemd   # run the printed command as root
```
Logs: `pm2 logs justplaygames`. Restart after upgrades: `pm2 restart justplaygames`.

## 5. nginx + HTTPS
```bash
sudo cp nginx.conf.example /etc/nginx/sites-available/justplaygames
sudo cp deploy-snippet-proxy-headers.conf /etc/nginx/snippets/jpg-proxy-headers.conf
sudo ln -s /etc/nginx/sites-available/justplaygames /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d games.example.com -d play.example.com
```
Then uncomment the `return 301` lines (or let certbot add them).

What the config does:
- `client_max_body_size 512m` matches `MAX_UPLOAD_MB`.
- `/api/events` has `proxy_buffering off`, so live "New game indexed" toasts arrive immediately.
- `.wasm`, `.data`, `.br`, `.gz` get correct types and `Content-Encoding` (Unity/Godot WebGL).
- `X-Forwarded-*` headers reach Express; `TRUST_PROXY=1` makes `Secure` cookies and rate limits see the real client.

## 6. Why two origins?
Uploaded HTML/JS runs on `play.example.com`. It cannot read the `games.example.com` session cookie, so a malicious game cannot take over an account. Do not point `GAME_ORIGIN` at the portal host. For a quick single-host test set `GAME_ORIGIN=PUBLIC_BASE_URL`; the server then serves games under the portal, which is less safe.

## 7. Web Loader / proxy
- `PROXY_ENABLED=true` turns on the built-in proxy (`/proxy?url=`) with SSRF protection: loopback, private, link-local and metadata addresses are refused, and DNS is pinned to the checked address.
- Add hosts to abuse-block with `PROXY_BLOCKLIST=example.com,bad.example`.
- Users who want their own routing can run `node local-proxy.js --port 8080` on their computer and choose "Custom Localhost Proxy" in the player drawer.

## 8. Backups
The whole state is two folders: `storage/db/` (SQLite, WAL) and `storage/games/`. Back up both, e.g. nightly:
```bash
sqlite3 storage/db/justplaygames.sqlite ".backup '/backups/jpg-$(date +%F).sqlite'"
tar czf /backups/games-$(date +%F).tgz storage/games storage/avatars
```

## 9. Upgrading
```bash
cd /srv/justplaygames/app && git pull && npm ci --omit=dev && pm2 restart justplaygames
```

## 10. Smoke test on the VPS
```bash
curl -s https://games.example.com/api/stats
curl -sI https://play.example.com/js/game-shim.js | head -1   # 200
```
Also open `/design-system` and drop a test folder into `storage/games/` to see the live toast.

## GitHub Pages demo
`npm run build:pages` writes `dist-pages/`: a static, browser-only snapshot (accounts and uploads live in the visitor's browser). It is not a substitute for the VPS deployment.
