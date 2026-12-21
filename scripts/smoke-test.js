#!/usr/bin/env node
'use strict';
/*
 * End-to-end smoke test. Starts a throwaway JustPlayGames server on ports 3190/3191 with its own
 * storage, then checks: live filesystem indexer (+ SSE), FTS search, auth + CSRF, change password
 * with session rotation, uploads (ZIP with wrapper folder, HTML, SWF, URL), Zip-Slip refusal,
 * metadata edit/replace/delete, ratings/favorites/comments/plays, SSRF guards, SSR/sitemap and
 * the separate game origin. Run with: npm test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jpg-test-'));
const PORT = 3190, GPORT = 3191;
const B = `http://127.0.0.1:${PORT}`, GB = `http://127.0.0.1:${GPORT}`;
const GAMES = path.join(TMP, 'games');
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  \u2714 ${name}`); } else { fail++; console.log(`  \u2718 ${name} ${extra}`); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Client {
  constructor() { this.cookie = ''; this.csrf = null; }
  async req(p, { method = 'GET', body, form, raw = false, base = B, redirect = 'follow' } = {}) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf && method !== 'GET') headers['x-csrf-token'] = this.csrf;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(base + p, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined), redirect });
    const sc = r.headers.getSetCookie?.() || [];
    for (const c of sc) { const v = c.split(';')[0]; if (v.startsWith('jpg_sid=')) this.cookie = /jpg_sid=;|jpg_sid=$/.test(v + ';') && v === 'jpg_sid=' ? '' : v; }
    if (raw) return r;
    const data = await r.json().catch(() => null);
    if (data && typeof data === 'object' && 'csrf_token' in data) this.csrf = data.csrf_token;
    return { status: r.status, data };
  }
}

function sse(events) {
  const ctl = new AbortController();
  (async () => {
    try {
      const r = await fetch(B + '/api/events', { signal: ctl.signal });
      const reader = r.body.getReader(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += Buffer.from(value).toString();
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const type = /event: (.+)/.exec(chunk)?.[1]; const data = /data: (.+)/.exec(chunk)?.[1];
          if (type && data) events.push({ type, data: JSON.parse(data) });
        }
      }
    } catch {}
  })();
  return () => ctl.abort();
}
async function waitFor(fn, ms = 4000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(100); } return null; }

async function main() {
  fs.mkdirSync(GAMES, { recursive: true });
  const env = { ...process.env, PORT, GAME_PORT: GPORT, HOST: '127.0.0.1', PUBLIC_BASE_URL: B, GAME_ORIGIN: GB, GAMES_DIR: GAMES,
    DB_PATH: path.join(TMP, 'db', 'test.sqlite'), TMP_DIR: path.join(TMP, 'tmp'), AVATAR_DIR: path.join(TMP, 'avatars'),
    ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'AdminPass123', SESSION_SECRET: 'test-secret-' + Date.now(), JPG_QUIET: '1', JPG_DISABLE_RATE_LIMIT: '1', NODE_ENV: 'test' };
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', d => (log += d)); srv.stderr.on('data', d => (log += d));
  const cleanup = () => { srv.kill(); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} };
  process.on('exit', cleanup);
  const up = await waitFor(async () => { try { return (await fetch(B + '/api/stats')).ok; } catch { return false; } }, 10000);
  if (!up) { console.log(log); throw new Error('server did not start'); }
  const events = []; const stopSse = sse(events);
  await sleep(1200);

  console.log('\nServer & seed');
  const stats = (await (await fetch(B + '/api/stats')).json());
  ok(stats.online >= 3, 'starter games seeded and indexed on startup', JSON.stringify(stats));
  ok(stats.indexer.active, 'live indexer reports active');

  console.log('\nLive filesystem indexer');
  const drop = path.join(GAMES, 'drop-test');
  fs.mkdirSync(drop);
  fs.writeFileSync(path.join(drop, 'index.html'), '<!doctype html><html><head><title>x</title></head><body><canvas></canvas></body></html>');
  const ev1 = await waitFor(() => events.find(e => e.type === 'game:indexed' && e.data.game.slug === 'drop-test'));
  ok(ev1, 'dropping /games/drop-test/index.html indexes it live (SSE game:indexed)');
  ok(ev1 && ev1.data.game.title === 'Drop Test' && ev1.data.game.format === 'html5', 'auto-generated clean title + detected HTML5 format');
  fs.writeFileSync(path.join(drop, 'meta.json'), JSON.stringify({ title: 'Renamed Drop Game', category: 'Puzzle', tags: ['zebra'] }));
  const ev2 = await waitFor(() => events.find(e => e.type === 'game:updated' && e.data.game.title === 'Renamed Drop Game'));
  ok(ev2, 'editing meta.json updates the index live');
  const search = await (await fetch(B + '/api/games?q=zebr')).json();
  ok(search.some(g => g.slug === 'drop-test'), 'FTS5 prefix search finds the new tag');
  const romDir = path.join(GAMES, 'tiny-rom'); fs.mkdirSync(romDir); fs.writeFileSync(path.join(romDir, 'game.nes'), Buffer.alloc(16));
  const ev3 = await waitFor(() => events.find(e => e.type === 'game:indexed' && e.data.game.slug === 'tiny-rom'));
  ok(ev3 && ev3.data.game.format === 'rom' && ev3.data.game.core === 'nes', 'ROM folder detected with the NES core');
  fs.rmSync(drop, { recursive: true });
  const ev4 = await waitFor(() => events.find(e => e.type === 'game:removed' && e.data.slug === 'drop-test'));
  ok(ev4, 'deleting the folder unlists it live');
  ok(!(await (await fetch(B + '/api/games')).json()).some(g => g.slug === 'drop-test'), 'removed game no longer listed');

  console.log('\nAuth, CSRF and change password');
  const u = new Client();
  let r = await u.req('/api/auth/register', { method: 'POST', body: { username: 'tester', email: 't@example.com', password: 'short' } });
  ok(r.status === 400, 'weak password rejected on register');
  r = await u.req('/api/auth/register', { method: 'POST', body: { username: 'tester', email: 't@example.com', password: 'GoodPass123' } });
  ok(r.status === 201 && r.data.user.username === 'tester', 'register logs the user in');
  ok(/HttpOnly/i.test((await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'tester', password: 'GoodPass123' }) })).headers.get('set-cookie')), 'session cookie is HttpOnly');
  const saved = u.csrf; u.csrf = null;
  r = await u.req('/api/account/profile', { method: 'PUT', body: { bio: 'x' } });
  ok(r.status === 403, 'state-changing request without CSRF token is refused');
  u.csrf = saved;
  r = await u.req('/api/account/profile', { method: 'PUT', body: { bio: 'I like **glossy** games', display_name: 'Tester T', avatar: 'preset:4' } });
  ok(r.status === 200 && r.data.user.bio_html.includes('<strong>glossy</strong>'), 'edit profile (rich bio + preset avatar)');
  const other = new Client();
  r = await other.req('/api/auth/login', { method: 'POST', body: { username: 'tester', password: 'GoodPass123' } });
  ok(r.status === 200, 'second session logs in');
  r = await u.req('/api/account/password', { method: 'POST', body: { current_password: 'wrong', new_password: 'NewPass456' } });
  ok(r.status === 400, 'change password rejects a wrong current password');
  r = await u.req('/api/account/password', { method: 'POST', body: { current_password: 'GoodPass123', new_password: 'abc' } });
  ok(r.status === 400, 'change password enforces strength rules');
  r = await u.req('/api/account/password', { method: 'POST', body: { current_password: 'GoodPass123', new_password: 'NewPass456' } });
  ok(r.status === 200, 'change password succeeds');
  ok((await u.req('/api/me')).data.user?.username === 'tester', 'current session survives (rotated)');
  ok((await other.req('/api/me')).data.user === null, 'other sessions are signed out after the change');
  r = await new Client().req('/api/auth/login', { method: 'POST', body: { username: 'tester', password: 'GoodPass123' } });
  ok(r.status === 401, 'old password no longer works');
  r = await new Client().req('/api/auth/login', { method: 'POST', body: { username: 'tester', password: 'NewPass456' } });
  ok(r.status === 200, 'new password works');

  console.log('\nUpload pipeline');
  const zip = new AdmZip();
  zip.addFile('MyGame/index.html', Buffer.from('<html><head></head><body>zip game</body></html>'));
  zip.addFile('MyGame/Build/game.wasm.gz', Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  zip.addFile('MyGame/Build/game.loader.js', Buffer.from('//unity loader'));
  let fd = new FormData();
  fd.append('title', 'Zip Wrapper Game'); fd.append('category', 'Action'); fd.append('tags', 'unity, test');
  fd.append('game', new Blob([zip.toBuffer()]), 'mygame.zip');
  r = await u.req('/api/games', { method: 'POST', form: fd });
  ok(r.status === 201 && r.data.slug === 'zip-wrapper-game', 'HTML5 ZIP upload with a wrapper folder', JSON.stringify(r.data));
  ok(r.data?.engine === 'unity', 'Unity WebGL build detected');
  ok(fs.existsSync(path.join(GAMES, 'zip-wrapper-game', 'index.html')), 'wrapper folder hoisted so index.html is at the root');
  let gr = await fetch(GB + '/games/zip-wrapper-game/Build/game.wasm.gz');
  ok(gr.headers.get('content-encoding') === 'gzip' && gr.headers.get('content-type') === 'application/wasm', '.wasm.gz served with Content-Encoding: gzip + application/wasm');
  const html = await (await fetch(GB + '/games/zip-wrapper-game/')).text();
  ok(html.includes('/js/game-shim.js'), 'runtime shim injected into hosted HTML');
  gr = await fetch(B + '/games/zip-wrapper-game/index.html', { redirect: 'manual' });
  ok(gr.status === 302 && gr.headers.get('location').startsWith(GB), 'portal origin never serves game HTML (redirects to the game origin)');

  const evil = new AdmZip();
  evil.addFile('index.html', Buffer.from('<html></html>'));
  evil.addFile('placeholder__/x.txt', Buffer.from('pwned'));
  let buf = evil.toBuffer();
  buf = Buffer.from(buf.toString('latin1').split('placeholder__/x.txt').join('../../../evilxx.txt'), 'latin1');
  fd = new FormData(); fd.append('title', 'Evil'); fd.append('game', new Blob([buf]), 'evil.zip');
  r = await u.req('/api/games', { method: 'POST', form: fd });
  ok(r.status === 400 && /unsafe path|invalid relative path/i.test(r.data.detail), 'Zip-Slip archive refused', JSON.stringify(r.data));
  ok(!fs.existsSync(path.join(TMP, 'evilxx.txt')) && !fs.existsSync(path.join(GAMES, '..', 'evilxx.txt')) && !fs.existsSync(path.join(GAMES, 'evil')), 'nothing was written outside the game folder');

  fd = new FormData(); fd.append('title', 'Single Page'); fd.append('game', new Blob(['<html><body>hi</body></html>']), 'page.html');
  r = await u.req('/api/games', { method: 'POST', form: fd });
  ok(r.status === 201 && r.data.format === 'html5', 'standalone HTML upload');
  fd = new FormData(); fd.append('title', 'Flashy'); fd.append('game', new Blob([Buffer.from('FWS\x08')]), 'movie.swf');
  r = await u.req('/api/games', { method: 'POST', form: fd });
  ok(r.status === 201 && r.data.format === 'flash' && fs.existsSync(path.join(GAMES, 'flashy', 'game.swf')), 'SWF upload stored as game.swf');
  fd = new FormData(); fd.append('title', 'Linked Game'); fd.append('kind', 'web'); fd.append('url', 'https://example.com/game/');
  r = await u.req('/api/games', { method: 'POST', form: fd });
  ok(r.status === 201 && r.data.format === 'web' && r.data.link_url === 'https://example.com/game/', 'Web URL game');
  fd = new FormData(); fd.append('title', 'Bad'); fd.append('kind', 'web'); fd.append('url', 'javascript:alert(1)');
  r = await u.req('/api/games', { method: 'POST', form: fd });
  ok(r.status === 400, 'javascript: URLs refused');
  ok((await new Client().req('/api/games', { method: 'POST', form: (() => { const f = new FormData(); f.append('title', 'x'); return f; })() })).status === 401, 'guests cannot upload');
  const ev5 = await waitFor(() => events.find(e => e.type === 'game:indexed' && e.data.game.slug === 'linked-game'));
  ok(ev5, 'uploads are broadcast to open tabs (SSE)');

  console.log('\nManage own uploads');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  fd = new FormData(); fd.append('title', 'Single Page Deluxe'); fd.append('description', 'Now *better*'); fd.append('thumbnail', new Blob([png]), 't.png');
  r = await u.req('/api/games/single-page', { method: 'PUT', form: fd });
  ok(r.status === 200 && r.data.title === 'Single Page Deluxe' && r.data.has_thumbnail, 'edit title/description/thumbnail');
  ok(JSON.parse(fs.readFileSync(path.join(GAMES, 'single-page', 'meta.json'))).title === 'Single Page Deluxe', 'edits written to meta.json');
  fd = new FormData(); fd.append('game', new Blob(['<html><body>v2</body></html>']), 'v2.html');
  r = await u.req('/api/games/single-page/replace', { method: 'POST', form: fd });
  ok(r.status === 200 && (await (await fetch(GB + '/games/single-page/')).text()).includes('v2'), 'replace game file');
  const stranger = new Client(); await stranger.req('/api/auth/register', { method: 'POST', body: { username: 'stranger', password: 'Xyzzy12345' } });
  r = await stranger.req('/api/games/single-page', { method: 'DELETE', body: {} });
  ok(r.status === 403, 'other users cannot delete your game');

  console.log('\nCommunity');
  r = await u.req('/api/games/single-page/play', { method: 'POST', body: {} });
  ok(r.status === 200 && r.data.entrypoint.startsWith(GB + '/games/single-page/'), 'play endpoint returns the game-origin entrypoint');
  ok((await u.req('/api/games/single-page')).data.plays === 1, 'play counter increments');
  r = await u.req('/api/games/single-page/rating', { method: 'PUT', body: { stars: 4 } });
  ok(r.status === 200 && r.data.rating.average === 4, 'star rating');
  r = await u.req('/api/games/single-page/favorite', { method: 'PUT', body: {} });
  ok((await u.req('/api/account/favorites')).data.some(g => g.slug === 'single-page'), 'favorites');
  ok((await u.req('/api/account/history')).data.some(g => g.slug === 'single-page'), 'play history');
  const gid = (await u.req('/api/games/single-page')).data.id;
  r = await u.req(`/api/game/${gid}/comments`, { method: 'POST', body: { body: 'Nice <script>x</script> **game**' } });
  ok(r.status === 201 && r.data.body.includes('&lt;script&gt;') && r.data.body.includes('<strong>game</strong>'), 'comments are escaped + formatted');
  ok((await u.req(`/api/game/${gid}/comments`)).data.length === 1, 'GET /api/game/:id/comments (coolminigames API)');
  r = await u.req(`/api/reactions/game/${gid}`, { method: 'PUT', body: { value: 1 } });
  ok(r.data.likes === 1, 'reactions (like)');

  console.log('\nForum: threads, votes, edit, delete');
  const top = (await u.req(`/api/game/${gid}/comments`)).data[0];
  ok(top.parent_id === null && top.can_edit && top.can_delete && top.reactions.score === 0, 'top-level comment has edit/delete rights and score 0');
  ok(top.is_owner === true, 'uploader of the game is flagged as Uploader/owner');
  const rep1 = (await u.req(`/api/game/${gid}/comments`, { method: 'POST', body: { body: 'first reply', parent_id: top.id } })).data;
  ok(rep1.parent_id === top.id, 'reply is attached to its parent');
  const evNew = await waitFor(() => events.find(e => e.type === 'comment:new' && e.data.comment.id === rep1.id));
  ok(evNew && evNew.data.comment.parent_id === top.id && evNew.data.comment.can_delete === false, 'replies are broadcast live (SSE comment:new, viewer-neutral)');
  // chain deeper than the nesting cap: depth is clamped
  let cur = rep1; for (let i = 0; i < 8; i++) cur = (await u.req(`/api/game/${gid}/comments`, { method: 'POST', body: { body: 'deep ' + i, parent_id: cur.id } })).data;
  const all = (await u.req(`/api/game/${gid}/comments`)).data; const byId = new Map(all.map(c => [c.id, c]));
  const depth = c => { let d = 0; while (c.parent_id) { c = byId.get(c.parent_id); d++; } return d; };
  ok(Math.max(...all.map(depth)) <= 5, 'reply nesting is capped at depth 5');
  r = await u.req(`/api/game/${gid}/comments`, { method: 'POST', body: { body: 'x', parent_id: 999999 } });
  ok(r.status === 400, 'replying to a comment from another thread is refused');
  // voting
  r = await stranger.req(`/api/reactions/comment/${top.id}`, { method: 'PUT', body: { value: 1 } });
  ok(r.status === 200 && r.data.score === 1 && r.data.viewer_reaction === 1, 'upvote a comment: score +1');
  r = await u.req(`/api/reactions/comment/${top.id}`, { method: 'PUT', body: { value: -1 } });
  ok(r.data.score === 0 && r.data.likes === 1 && r.data.dislikes === 1, 'downvote from another user: score nets to 0');
  r = await stranger.req(`/api/reactions/comment/${top.id}`, { method: 'PUT', body: { value: 1 } });
  ok(r.data.score === -1 && r.data.viewer_reaction === null, 'clicking the same vote again removes it');
  ok(!!(await waitFor(() => events.find(e => e.type === 'comment:score' && e.data.id === top.id && e.data.score === -1))), 'score changes are broadcast live (SSE comment:score)');
  ok((await new Client().req(`/api/reactions/comment/${top.id}`, { method: 'PUT', body: { value: 1 } })).status === 401, 'guests cannot vote');
  // edit
  r = await stranger.req(`/api/comments/${top.id}`, { method: 'PUT', body: { body: 'hijack' } });
  ok(r.status === 403, "cannot edit someone else's comment");
  r = await u.req(`/api/comments/${top.id}`, { method: 'PUT', body: { body: 'Edited **text**' } });
  ok(r.status === 200 && r.data.body.includes('<strong>text</strong>') && r.data.edited_at, 'edit own comment sets edited_at');
  ok(!!(await waitFor(() => events.find(e => e.type === 'comment:updated' && e.data.comment.id === top.id))), 'edits are broadcast live (SSE comment:updated)');
  // delete: soft when it has replies, hard (with ghost pruning) when it is a leaf
  r = await stranger.req(`/api/comments/${top.id}`, { method: 'DELETE', body: {} });
  ok(r.status === 403, "cannot delete someone else's comment");
  r = await u.req(`/api/comments/${top.id}`, { method: 'DELETE', body: {} });
  const afterSoft = (await u.req(`/api/game/${gid}/comments`)).data.find(c => c.id === top.id);
  ok(r.data.soft === true && afterSoft.deleted === true && afterSoft.body === '' && afterSoft.author === null, 'deleting a comment with replies keeps the thread ("[deleted]")');
  r = await u.req(`/api/game/${gid}/comments`, { method: 'POST', body: { body: 'reply to deleted', parent_id: top.id } });
  ok(r.status === 400, 'cannot reply to a deleted comment');
  r = await u.req(`/api/reactions/comment/${top.id}`, { method: 'PUT', body: { value: 1 } });
  ok(r.status === 404, 'cannot vote on a deleted comment');
  // remove the whole chain leaf-first: ghosts are pruned once nothing is left under them
  for (const c of [...(await u.req(`/api/game/${gid}/comments`)).data].filter(c => c.id !== top.id).sort((a, b) => b.id - a.id)) await u.req(`/api/comments/${c.id}`, { method: 'DELETE', body: {} });
  ok((await u.req(`/api/game/${gid}/comments`)).data.length === 0, 'deleting every reply prunes the "[deleted]" ancestors too');
  // profile wall + karma
  const myId = (await u.req('/api/me')).data.user.id;
  const myName = (await u.req('/api/me')).data.user.username;
  const wall = (await stranger.req(`/api/profile/${myId}/comments`, { method: 'POST', body: { body: 'Great profile!' } })).data;
  r = await u.req(`/api/profile/${myId}/comments`, { method: 'POST', body: { body: 'thanks!', parent_id: wall.id } });
  ok(r.status === 201 && r.data.is_owner === true, 'profile wall: owner can reply and is flagged Owner');
  await u.req(`/api/reactions/comment/${wall.id}`, { method: 'PUT', body: { value: 1 } });
  const prof = (await stranger.req('/api/users/stranger')).data;
  ok(prof.comment_count === 1 && prof.karma === 1, 'profile shows comment count and karma from votes');
  ok((await u.req(`/api/users/${myName}`)).data.comment_count === 1, 'profile comment_count counts the owner\'s own replies');
  await stranger.req(`/api/comments/${wall.id}`, { method: 'DELETE', body: {} });
  r = await u.req('/api/games/single-page', { method: 'DELETE', body: {} });
  ok(r.status === 200 && !fs.existsSync(path.join(GAMES, 'single-page')), 'delete own game removes the folder');

  console.log('\nProxy SSRF protection');
  for (const t of ['http://127.0.0.1/', 'http://localhost:3190/', 'http://10.0.0.5/', 'http://192.168.1.1/', 'http://172.16.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f000001/', 'file:///etc/passwd']) {
    const pr = await fetch(B + '/api/proxy/check?url=' + encodeURIComponent(t));
    ok(pr.status === 403 || pr.status === 400, `blocked ${t} (${pr.status})`);
  }
  const pr2 = await fetch(GB + '/proxy?url=' + encodeURIComponent(`http://127.0.0.1:${PORT}/api/me`));
  ok(pr2.status === 403, 'game-origin /proxy refuses loopback targets');
  const pr3 = await fetch(B + '/api/proxy?url=https%3A%2F%2Fexample.com', { redirect: 'manual' });
  ok(pr3.status === 302 && pr3.headers.get('location').startsWith(GB + '/proxy?url='), '/api/proxy hands off to the isolated game origin');

  console.log('\nSEO + SSR');
  const page = await (await fetch(B + '/game/zip-wrapper-game')).text();
  ok(page.includes('og:title" content="Zip Wrapper Game"') && page.includes('application/ld+json'), 'server-rendered OpenGraph + JSON-LD on /game/:slug');
  ok((await (await fetch(B + '/sitemap.xml')).text()).includes('/game/zip-wrapper-game'), 'sitemap.xml lists uploaded games');
  ok((await (await fetch(B + '/robots.txt')).text()).includes('Sitemap:'), 'robots.txt');

  console.log('\nAdmin');
  const admin = new Client();
  await admin.req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'AdminPass123' } });
  r = await admin.req('/api/admin/reindex', { method: 'POST', body: {} });
  ok(r.status === 200 && r.data.active, 'admin Re-index Now');
  ok((await u.req('/api/admin/reindex', { method: 'POST', body: {} })).status === 403, 'non-admins cannot re-index');

  stopSse();
  console.log(`\n${pass} passed, ${fail} failed`);
  srv.kill();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
