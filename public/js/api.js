// JustPlayGames data layer.
// ServerBackend talks to the Node/Express API. StaticBackend powers the GitHub Pages
// demo build: the catalogue is a pre-built JSON snapshot of the live index, and accounts,
// ratings, comments, favourites and small uploads live in this browser (localStorage + IndexedDB).
const bootEl = document.getElementById('jpg-boot');
export const boot = bootEl ? JSON.parse(bootEl.textContent || '{}') : { static: true };
export const STATIC = !!boot.static;

export class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

/* ======================================================================= server */
class ServerBackend {
  constructor() { this.csrf = null; this.isStatic = false; }
  async req(path, { method = 'GET', body, form, onProgress } = {}) {
    if (form && onProgress) return this.xhr(path, method, form, onProgress);
    const headers = {};
    if (this.csrf && method !== 'GET') headers['X-CSRF-Token'] = this.csrf;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch('api' + path, { method, headers, credentials: 'same-origin', body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
    const data = r.status === 204 ? null : await r.json().catch(() => ({ detail: `Request failed (${r.status})` }));
    if (!r.ok) throw new ApiError(data?.detail || `Request failed (${r.status})`, r.status);
    if (data && typeof data === 'object' && 'csrf_token' in data) this.csrf = data.csrf_token;
    return data;
  }
  xhr(path, method, form, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open(method, 'api' + path);
      if (this.csrf) x.setRequestHeader('X-CSRF-Token', this.csrf);
      x.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded / e.total);
      x.onload = () => {
        let data; try { data = JSON.parse(x.responseText); } catch { data = { detail: `Upload failed (${x.status})` }; }
        x.status >= 200 && x.status < 300 ? resolve(data) : reject(new ApiError(data.detail || 'Upload failed', x.status));
      };
      x.onerror = () => reject(new ApiError('Network error during upload.', 0));
      x.send(form);
    });
  }
  me() { return this.req('/me'); }
  config() { return this.req('/config'); }
  login(username, password) { return this.req('/auth/login', { method: 'POST', body: { username, password } }); }
  register(username, email, password) { return this.req('/auth/register', { method: 'POST', body: { username, email, password } }); }
  logout() { return this.req('/auth/logout', { method: 'POST' }); }
  async listGames(p = {}) {
    const qs = new URLSearchParams({ envelope: '1' });
    for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
    return this.req('/games?' + qs);
  }
  suggest(q) { return this.req('/search/suggest?q=' + encodeURIComponent(q)); }
  game(slug) { return this.req('/games/' + encodeURIComponent(slug)); }
  play(slug) { return this.req('/games/' + encodeURIComponent(slug) + '/play', { method: 'POST', body: {} }); }
  rate(slug, stars) { return this.req(`/games/${slug}/rating`, { method: 'PUT', body: { stars } }); }
  favorite(slug, on) { return this.req(`/games/${slug}/favorite`, { method: on ? 'PUT' : 'DELETE', body: {} }); }
  comments(type, id) { return this.req(`/${type}/${id}/comments`); }
  postComment(type, id, body, parentId = null) { return this.req(`/${type}/${id}/comments`, { method: 'POST', body: { body, parent_id: parentId } }); }
  editComment(id, body) { return this.req(`/comments/${id}`, { method: 'PUT', body: { body } }); }
  deleteComment(id) { return this.req(`/comments/${id}`, { method: 'DELETE', body: {} }); }
  react(type, id, value) { return this.req(`/reactions/${type}/${id}`, { method: 'PUT', body: { value } }); }
  user(name) { return this.req('/users/' + encodeURIComponent(name)); }
  updateProfile(fields) { return this.req('/account/profile', { method: 'PUT', body: fields }); }
  uploadAvatar(file) { const f = new FormData(); f.append('avatar', file); return this.req('/account/avatar', { method: 'POST', form: f }); }
  changePassword(current_password, new_password) { return this.req('/account/password', { method: 'POST', body: { current_password, new_password } }); }
  myGames() { return this.req('/account/games'); }
  favorites() { return this.req('/account/favorites'); }
  history() { return this.req('/account/history'); }
  clearHistory() { return this.req('/account/history', { method: 'DELETE', body: {} }); }
  upload(form, onProgress) { return this.req('/games', { method: 'POST', form, onProgress }); }
  editGame(slug, form) { return this.req('/games/' + slug, { method: 'PUT', form }); }
  replaceGame(slug, form, onProgress) { return this.req(`/games/${slug}/replace`, { method: 'POST', form, onProgress }); }
  deleteGame(slug) { return this.req('/games/' + slug, { method: 'DELETE', body: {} }); }
  categories() { return this.req('/categories'); }
  stats() { return this.req('/stats'); }
  reindex() { return this.req('/admin/reindex', { method: 'POST', body: {} }); }
  indexStatus() { return this.req('/admin/index-status'); }
  users() { return this.req('/admin/users'); }
  setFeatured(slug, featured) { return this.req(`/admin/games/${slug}/feature`, { method: 'PUT', body: { featured } }); }
  proxyCheck(url) { return this.req('/proxy/check?url=' + encodeURIComponent(url)); }
  events(on) {
    let es, retry = 1000;
    const connect = () => {
      es = new EventSource('api/events');
      ['hello', 'game:indexed', 'game:updated', 'game:removed', 'game:stats', 'comment:new', 'comment:updated', 'comment:deleted', 'comment:score', 'index:status']
        .forEach(t => es.addEventListener(t, e => { retry = 1000; on(t, JSON.parse(e.data)); }));
      es.onerror = () => { on('disconnected', {}); es.close(); setTimeout(connect, retry = Math.min(retry * 2, 30000)); };
    };
    connect();
    return () => es && es.close();
  }
}

/* ======================================================================= static (GitHub Pages) */
const LS = 'jpg-static-db-v1';
const FORMAT_LABEL = { flash: 'Flash', html5: 'HTML5', web: 'Web URL', rom: 'Retro ROM', dos: 'DOS', scratch: 'Scratch' };
const BADGE = { flash: 'FLASH', html5: 'HTML5', web: 'WEB', rom: 'RETRO', dos: 'DOS', scratch: 'SCRATCH' };
const ROM_CORES = { nes: 'nes', sfc: 'snes', smc: 'snes', gba: 'gba', gb: 'gb', gbc: 'gb', n64: 'n64', z64: 'n64', v64: 'n64', md: 'segaMD', gen: 'segaMD', smd: 'segaMD', nds: 'nds' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function richText(src) {
  let s = esc(src);
  s = s.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,500})\)/g, (m, t, u) => `<a href="${u}" target="_blank" rel="noopener nofollow ugc">${t}</a>`);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  return s.replace(/\r?\n/g, '<br>');
}
const slugify = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
const nowIso = () => new Date().toISOString();

const idb = {
  open() { return this._db || (this._db = new Promise((res, rej) => { const r = indexedDB.open('jpg-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async put(k, v) { const d = await this.open(); return new Promise((res, rej) => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); },
  async get(k) { const d = await this.open(); return new Promise((res, rej) => { const r = d.transaction('files').objectStore('files').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async del(k) { const d = await this.open(); return new Promise(res => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').delete(k); t.oncomplete = res; }); },
};

async function hashPw(pw, salt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pw));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function pwProblem(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password needs at least one letter and one number.';
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return 'Password must not contain your username.';
  return null;
}

class StaticBackend {
  constructor() {
    this.isStatic = true;
    this.chan = 'BroadcastChannel' in window ? new BroadcastChannel('jpg-events') : null;
    this.listeners = [];
    if (this.chan) this.chan.onmessage = e => this.listeners.forEach(fn => fn(e.data.type, e.data.data));
  }
  emit(type, data) { this.listeners.forEach(fn => fn(type, data)); if (this.chan) this.chan.postMessage({ type, data }); }
  db() {
    if (!this._db) { try { this._db = JSON.parse(localStorage.getItem(LS)) || null; } catch { this._db = null; } }
    if (!this._db) this._db = { users: [], current: null, ratings: {}, favorites: {}, history: {}, comments: [], reactions: {}, uploads: [], plays: {}, nextId: 1 };
    return this._db;
  }
  save() { localStorage.setItem(LS, JSON.stringify(this._db)); }
  async catalog() {
    if (!this._cat) this._cat = fetch('data/catalog.json', { cache: 'no-cache' }).then(r => r.json());
    return this._cat;
  }
  get current() { const d = this.db(); return d.users.find(u => u.id === d.current) || null; }
  pubUser(u) { return u ? { id: u.id, username: u.username, display_name: u.display_name || u.username, avatar_url: u.avatar?.startsWith('data:') ? u.avatar : `img/avatars/${(u.avatar || 'preset:1').slice(7)}.svg`, is_admin: false, joined: u.created_at, is_self: this.current?.id === u.id } : null; }
  meOut() { const u = this.current; return { user: u ? { ...this.pubUser(u), email: u.email, bio: u.bio || '', bio_html: richText(u.bio || ''), avatar: u.avatar } : null, csrf_token: null }; }
  async allGames() {
    const cat = await this.catalog(); const d = this.db();
    const list = [...d.uploads, ...cat.games];
    return list.map(g => this.decorate(g));
  }
  decorate(g) {
    const d = this.db(); const r = d.ratings[g.slug] || {};
    const vals = Object.values(r); const extraCount = vals.length; const extraSum = vals.reduce((a, b) => a + b, 0);
    const baseCount = g.rating?.count || 0; const baseSum = (g.rating?.average || 0) * baseCount;
    const count = baseCount + extraCount; const avg = count ? (baseSum + extraSum) / count : 0;
    const plays = (g.plays || 0) + (d.plays[g.slug] || 0);
    const out = { ...g, plays, views: plays, rating: { average: Math.round(avg * 10) / 10, count } };
    const u = this.current;
    if (u) out.viewer = { rating: r[u.id] || 0, favorite: !!(d.favorites[u.id] || []).includes(g.slug), can_edit: g.local && g.uploader?.id === u.id };
    return out;
  }
  async me() { return this.meOut(); }
  async config() { const cat = await this.catalog(); return { ...cat.config, static: true }; }
  async register(username, email, password) {
    const d = this.db();
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) throw new ApiError('Username must be 3–32 letters, numbers, dots, dashes or underscores.', 400);
    const p = pwProblem(password, username); if (p) throw new ApiError(p, 400);
    if (d.users.some(u => u.username.toLowerCase() === username.toLowerCase())) throw new ApiError('That username is already taken.', 409);
    const salt = crypto.getRandomValues(new Uint32Array(2)).join('-');
    const u = { id: d.nextId++, username, email, salt, hash: await hashPw(password, salt), display_name: username, bio: '', avatar: `preset:${1 + Math.floor(Math.random() * 8)}`, created_at: nowIso() };
    d.users.push(u); d.current = u.id; this.save(); return this.meOut();
  }
  async login(username, password) {
    const d = this.db();
    const u = d.users.find(x => x.username.toLowerCase() === String(username).toLowerCase() || (x.email && x.email === username));
    if (!u || (await hashPw(password, u.salt)) !== u.hash) throw new ApiError('Wrong username or password. (Demo accounts only exist in this browser.)', 401);
    d.current = u.id; this.save(); return this.meOut();
  }
  async logout() { this.db().current = null; this.save(); return { user: null }; }
  needUser() { const u = this.current; if (!u) throw new ApiError('Please log in first.', 401); return u; }
  async changePassword(cur, next) {
    const u = this.needUser();
    if ((await hashPw(cur, u.salt)) !== u.hash) throw new ApiError('Your current password is not correct.', 400);
    const p = pwProblem(next, u.username); if (p) throw new ApiError(p, 400);
    u.salt = crypto.getRandomValues(new Uint32Array(2)).join('-'); u.hash = await hashPw(next, u.salt); this.save();
    return { ok: true, message: 'Password changed.', ...this.meOut() };
  }
  async updateProfile(f) {
    const u = this.needUser();
    if (f.display_name !== undefined) u.display_name = String(f.display_name).slice(0, 40) || u.username;
    if (f.bio !== undefined) u.bio = String(f.bio).slice(0, 500);
    if (f.avatar !== undefined) u.avatar = f.avatar;
    if (f.email !== undefined) u.email = f.email;
    this.save(); return this.meOut();
  }
  async uploadAvatar(file) {
    const u = this.needUser();
    if (file.size > 300 * 1024) throw new ApiError('In the GitHub Pages demo, avatars must be under 300 KB.', 400);
    u.avatar = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
    this.save(); return this.meOut();
  }
  async listGames({ q, category, format, sort, featured, limit = 60, offset = 0, uploader } = {}) {
    let list = (await this.allGames()).filter(g => !g.missing);
    if (format) list = list.filter(g => g.format === format);
    if (category) list = list.filter(g => g.category.toLowerCase() === String(category).toLowerCase());
    if (featured) list = list.filter(g => g.featured);
    if (uploader) list = list.filter(g => g.uploader?.username === uploader);
    if (q) {
      const terms = String(q).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
      list = list.map(g => {
        const fields = [[g.title, 10], [g.slug, 6], [g.description, 1], [g.category, 3], [(g.tags || []).join(' '), 3], [g.format, 2], [g.uploader?.username || '', 2]];
        let score = 0;
        for (const t of terms) { let hit = 0; for (const [f, w] of fields) { const words = String(f).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []; if (words.some(w2 => w2.startsWith(t))) hit += w; } if (!hit) return null; score += hit; }
        return { g, score };
      }).filter(Boolean).sort((a, b) => b.score - a.score).map(x => x.g);
    }
    const s = sort || (q ? 'relevance' : 'new');
    const cmp = { new: (a, b) => b.created_at.localeCompare(a.created_at), plays: (a, b) => b.plays - a.plays, trending: (a, b) => b.plays - a.plays,
      top: (a, b) => b.rating.average - a.rating.average || b.rating.count - a.rating.count || b.plays - a.plays, title: (a, b) => a.title.localeCompare(b.title) }[s];
    if (cmp) list.sort(cmp);
    return { total: list.length, games: list.slice(Number(offset), Number(offset) + Number(limit)) };
  }
  async suggest(q) { return (await this.listGames({ q, limit: 8 })).games; }
  async game(slug) { const g = (await this.allGames()).find(x => x.slug === slug); if (!g) throw new ApiError('Game not found.', 404); return { ...g, reactions: this.reactionsFor('game', g.id) }; }
  async play(slug) {
    const g = await this.game(slug);
    const d = this.db(); d.plays[slug] = (d.plays[slug] || 0) + 1;
    const u = this.current;
    if (u) { const h = d.history[u.id] || (d.history[u.id] = {}); h[slug] = { at: nowIso(), times: (h[slug]?.times || 0) + 1 }; }
    this.save();
    let entrypoint = g.play?.entrypoint;
    if (g.local) {
      if (g.format === 'web') entrypoint = g.link_url;
      else { const blob = await idb.get('game:' + slug); if (!blob) throw new ApiError('The uploaded file is missing from this browser.', 410); entrypoint = URL.createObjectURL(blob); }
    }
    const out = { type: g.type, format: g.format, entrypoint, core: g.core, engine: g.engine, slug, plays: g.plays + 1, game_origin: '', local_html: g.local && g.format === 'html5' };
    this.emit('game:stats', { slug, plays: g.plays + 1 });
    return out;
  }
  async rate(slug, stars) {
    const u = this.needUser(); const d = this.db(); (d.ratings[slug] || (d.ratings[slug] = {}))[u.id] = stars; if (!stars) delete d.ratings[slug][u.id]; this.save();
    const g = await this.game(slug); this.emit('game:stats', { slug, rating: g.rating }); return { rating: g.rating, viewer_rating: stars };
  }
  async favorite(slug, on) {
    const u = this.needUser(); const d = this.db(); const list = d.favorites[u.id] || (d.favorites[u.id] = []);
    const i = list.indexOf(slug); if (on && i < 0) list.unshift(slug); if (!on && i >= 0) list.splice(i, 1); this.save(); return { favorite: on };
  }
  reactionsFor(type, id) {
    const r = this.db().reactions[`${type}:${id}`] || {}; const vals = Object.entries(r);
    const likes = vals.filter(([, v]) => v === 1).length; const dislikes = vals.filter(([, v]) => v === -1).length;
    return { likes, dislikes, score: likes - dislikes, viewer_reaction: this.current ? r[this.current.id] ?? null : null };
  }
  async react(type, id, value) {
    const u = this.needUser(); const d = this.db(); const k = `${type}:${id}`; const r = d.reactions[k] || (d.reactions[k] = {});
    if (value === 0 || r[u.id] === value) delete r[u.id]; else r[u.id] = value; this.save();
    const out = this.reactionsFor(type, id);
    if (type === 'comment') this.emit('comment:score', { id, likes: out.likes, dislikes: out.dislikes, score: out.score });
    return out;
  }
  serializeComment(c, ownerId) {
    const d = this.db(); const author = d.users.find(u => u.id === c.user_id); const me = this.current;
    const gone = !!c.deleted;
    return {
      id: c.id, parent_id: c.parent_id || null, target_type: c.target_type, target_id: c.target_id,
      body: gone ? '' : richText(c.body), body_raw: gone ? '' : c.body, created_at: c.created_at, edited_at: c.edited_at || null, deleted: gone,
      author: gone ? null : (this.pubUser(author) || { username: 'deleted', display_name: 'deleted', avatar_url: 'img/avatars/7.svg' }),
      is_owner: !gone && ownerId != null && ownerId === c.user_id,
      can_edit: !gone && me?.id === c.user_id, can_delete: !gone && me?.id === c.user_id,
      reactions: gone ? { likes: 0, dislikes: 0, score: 0, viewer_reaction: null } : this.reactionsFor('comment', c.id),
    };
  }
  async ownerOf(type, id) { if (type === 'profile') return id; const g = (await this.allGames()).find(x => String(x.id) === String(id)); return g?.uploader?.id ?? null; }
  async comments(type, id) {
    const d = this.db(); const owner = await this.ownerOf(type, id);
    return d.comments.filter(c => c.target_type === type && String(c.target_id) === String(id)).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id).map(c => this.serializeComment(c, owner));
  }
  commentDepth(c) { const d = this.db(); let n = 0; let cur = c; while (cur?.parent_id && n < 50) { cur = d.comments.find(x => x.id === cur.parent_id); n++; } return n; }
  async postComment(type, id, body, parentId = null) {
    const u = this.needUser(); const d = this.db();
    if (!String(body).trim()) throw new ApiError('Write something first.', 400);
    let parent = null;
    if (parentId != null) {
      parent = d.comments.find(c => c.id === parentId);
      if (!parent || parent.target_type !== type || String(parent.target_id) !== String(id)) throw new ApiError('That comment is not part of this thread.', 400);
      if (parent.deleted) throw new ApiError('You cannot reply to a deleted comment.', 400);
      while (this.commentDepth(parent) >= 5 && parent.parent_id) parent = d.comments.find(c => c.id === parent.parent_id);
    }
    const c = { id: d.nextId++, target_type: type, target_id: id, user_id: u.id, body: String(body).trim().slice(0, 2000), parent_id: parent ? parent.id : null, created_at: nowIso(), deleted: false };
    d.comments.push(c); this.save();
    const out = this.serializeComment(c, await this.ownerOf(type, id));
    this.emit('comment:new', { target_type: type, target_id: id, comment: out }); return out;
  }
  async editComment(id, body) {
    const u = this.needUser(); const d = this.db(); const c = d.comments.find(x => x.id === id && !x.deleted);
    if (!c) throw new ApiError('Comment not found.', 404);
    if (c.user_id !== u.id) throw new ApiError('You can only edit your own comments.', 403);
    if (!String(body).trim()) throw new ApiError('Write something first.', 400);
    c.body = String(body).trim().slice(0, 2000); c.edited_at = nowIso(); this.save();
    return this.serializeComment(c, await this.ownerOf(c.target_type, c.target_id));
  }
  async deleteComment(id) {
    const u = this.needUser(); const d = this.db(); const c = d.comments.find(x => x.id === id);
    if (!c) throw new ApiError('Comment not found.', 404);
    if (c.user_id !== u.id) throw new ApiError('You can only delete your own comments.', 403);
    delete d.reactions[`comment:${id}`];
    if (d.comments.some(x => x.parent_id === id)) { c.deleted = true; c.body = ''; this.save(); return { ok: true, soft: true }; }
    d.comments = d.comments.filter(x => x.id !== id);
    let pid = c.parent_id;
    while (pid) { const p = d.comments.find(x => x.id === pid); if (!p || !p.deleted || d.comments.some(x => x.parent_id === p.id)) break; d.comments = d.comments.filter(x => x.id !== p.id); pid = p.parent_id; }
    this.save(); return { ok: true, soft: false };
  }
  async user(name) {
    const d = this.db(); const all = await this.allGames();
    const u = d.users.find(x => x.username.toLowerCase() === String(name).toLowerCase());
    const games = all.filter(g => g.uploader?.username?.toLowerCase() === String(name).toLowerCase());
    if (!u && !games.length) throw new ApiError('No player with that name.', 404);
    const pub = u ? this.pubUser(u) : { ...games[0].uploader, joined: games[games.length - 1].created_at, is_self: false };
    return { ...pub, id: pub.id ?? `remote-${name}`, bio: u?.bio || '', bio_html: richText(u?.bio || ''), game_count: games.length, total_plays: games.reduce((a, g) => a + g.plays, 0), games, reactions: this.reactionsFor('profile', pub.id ?? name), ...this.karmaOf(pub.id) };
  }
  karmaOf(uid) {
    const mine = this.db().comments.filter(c => c.user_id === uid && !c.deleted);
    return { comment_count: mine.length, karma: mine.reduce((a, c) => a + this.reactionsFor('comment', c.id).score, 0) };
  }
  async myGames() { const u = this.needUser(); return (await this.allGames()).filter(g => g.local && g.uploader?.id === u.id); }
  async favorites() { const u = this.needUser(); const all = await this.allGames(); return (this.db().favorites[u.id] || []).map(s => all.find(g => g.slug === s)).filter(Boolean); }
  async history() {
    const u = this.needUser(); const all = await this.allGames(); const h = this.db().history[u.id] || {};
    return Object.entries(h).sort((a, b) => b[1].at.localeCompare(a[1].at)).map(([s, v]) => { const g = all.find(x => x.slug === s); return g && { ...g, last_played: v.at, times: v.times }; }).filter(Boolean);
  }
  async clearHistory() { const u = this.needUser(); this.db().history[u.id] = {}; this.save(); return { ok: true }; }
  async upload(form, onProgress) {
    const u = this.needUser(); const d = this.db();
    const title = String(form.get('title') || '').trim(); if (!title) throw new ApiError('Give your game a title.', 400);
    const file = form.get('game'); const url = String(form.get('url') || '').trim();
    const all = await this.allGames();
    let slug = slugify(form.get('slug') || title) || 'game'; let n = 2; const base = slug;
    while (all.some(g => g.slug === slug)) slug = `${base}-${n++}`;
    let format, core = null;
    if (file && file.size) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (ext === 'zip') throw new ApiError('ZIP bundles need the full JustPlayGames server (npm start). The GitHub Pages demo accepts single HTML, SWF, ROM, .jsdos and .sb3 files.', 400);
      format = ext === 'swf' ? 'flash' : (ext === 'html' || ext === 'htm') ? 'html5' : ext === 'jsdos' ? 'dos' : ext === 'sb3' ? 'scratch' : ROM_CORES[ext] ? 'rom' : null;
      if (!format) throw new ApiError('Unsupported file type.', 400);
      if (format === 'rom') core = ROM_CORES[ext];
      onProgress && onProgress(0.5);
      await idb.put('game:' + slug, file);
    } else if (url) {
      try { const p = new URL(url); if (!/^https?:$/.test(p.protocol)) throw 0; } catch { throw new ApiError('Enter a full web address starting with https://', 400); }
      format = 'web';
    } else throw new ApiError('Choose a game file or enter a URL.', 400);
    const thumb = form.get('thumbnail');
    let thumbnail_url = null;
    if (thumb && thumb.size) { if (thumb.size > 400 * 1024) throw new ApiError('Thumbnail must be under 400 KB in the demo.', 400); thumbnail_url = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(thumb); }); }
    const tags = String(form.get('tags') || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
    const g = {
      id: 'local-' + d.nextId++, slug, title, description: String(form.get('description') || ''), description_html: richText(form.get('description') || ''),
      developer: String(form.get('developer') || ''), format, format_label: FORMAT_LABEL[format], badge: BADGE[format], type: format === 'web' ? 'link' : format === 'html5' ? 'html' : format,
      engine: null, core, category: String(form.get('category') || 'Other'), tags, controls: String(form.get('controls') || ''),
      thumbnail_url: thumbnail_url || svgThumb(title, format), has_thumbnail: !!thumbnail_url, orientation: form.get('orientation') === 'vertical' ? 'vertical' : 'landscape',
      link_url: format === 'web' ? url : null, featured: false, plays: 0, views: 0, rating: { average: 0, count: 0 }, is_new: true, missing: false, source: 'upload',
      created_at: nowIso(), updated_at: nowIso(), uploader: this.pubUser(u), local: true,
    };
    d.uploads.unshift(g); this.save(); onProgress && onProgress(1);
    this.emit('game:indexed', { game: this.decorate(g), counts: await this.counts() });
    return this.decorate(g);
  }
  async editGame(slug, form) {
    const u = this.needUser(); const d = this.db(); const g = d.uploads.find(x => x.slug === slug && x.uploader?.id === u.id);
    if (!g) throw new ApiError('In the demo you can only edit games you uploaded in this browser.', 403);
    for (const k of ['title', 'description', 'developer', 'category', 'controls', 'orientation']) if (form.has(k)) g[k] = String(form.get(k));
    if (form.has('tags')) g.tags = String(form.get('tags')).split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
    g.description_html = richText(g.description); g.updated_at = nowIso();
    const thumb = form.get('thumbnail'); if (thumb && thumb.size) g.thumbnail_url = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(thumb); });
    this.save(); this.emit('game:updated', { game: this.decorate(g), counts: await this.counts() }); return this.decorate(g);
  }
  async replaceGame(slug, form) {
    const u = this.needUser(); const d = this.db(); const g = d.uploads.find(x => x.slug === slug && x.uploader?.id === u.id);
    if (!g) throw new ApiError('In the demo you can only change games you uploaded in this browser.', 403);
    const file = form.get('game'); const url = String(form.get('url') || '').trim();
    if (file && file.size) { await idb.put('game:' + slug, file); }
    else if (url && g.format === 'web') g.link_url = url;
    else throw new ApiError('Choose a new file (same format) or a new URL.', 400);
    g.updated_at = nowIso(); this.save(); return this.decorate(g);
  }
  async deleteGame(slug) {
    const u = this.needUser(); const d = this.db(); const g = d.uploads.find(x => x.slug === slug && x.uploader?.id === u.id);
    if (!g) throw new ApiError('In the demo you can only delete games you uploaded in this browser.', 403);
    d.uploads = d.uploads.filter(x => x !== g); this.save(); await idb.del('game:' + slug);
    this.emit('game:removed', { slug, title: g.title, counts: await this.counts() }); return { ok: true };
  }
  async counts() { const all = await this.allGames(); return { online: all.filter(g => !g.missing).length, total: all.length }; }
  async categories() {
    const all = (await this.allGames()).filter(g => !g.missing); const by = (k) => Object.entries(all.reduce((m, g) => (m[g[k]] = (m[g[k]] || 0) + 1, m), {})).map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
    return { categories: by('category'), formats: by('format') };
  }
  async stats() { const c = await this.counts(); const cat = await this.catalog(); return { ...c, indexer: { active: true, last_scan: cat.generated_at, snapshot: true }, viewers: null }; }
  async reindex() { this._cat = null; await this.catalog(); return { ...(await this.counts()), active: true, last_scan: (await this.catalog()).generated_at, log: [{ at: nowIso(), kind: 'scan', msg: 'Reloaded catalog snapshot (static demo)' }] }; }
  async indexStatus() { return this.reindex(); }
  async users() { return this.db().users.map(u => ({ id: u.id, username: u.username, email: u.email, is_admin: 0, created_at: u.created_at })); }
  async setFeatured() { throw new ApiError('Featuring needs the full server.', 400); }
  async proxyCheck() { throw new ApiError('The VPS proxy is not available on GitHub Pages. Use Direct or Localhost Proxy.', 400); }
  events(on) {
    this.listeners.push(on);
    setTimeout(async () => on('hello', { counts: await this.counts(), indexer: { active: true, snapshot: true } }), 0);
    return () => { this.listeners = this.listeners.filter(f => f !== on); };
  }
}

function svgThumb(title, format) {
  const colors = { flash: ['#ffb36b', '#e8591a'], html5: ['#7fc0f2', '#1b4f94'], web: ['#9ce8d6', '#0f5c53'], rom: ['#d6a7ff', '#5b2192'], dos: ['#c9d3df', '#2e3d50'], scratch: ['#ffd27a', '#a86b05'] }[format] || ['#7fc0f2', '#1b4f94'];
  const initials = String(title).split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${colors[0]}"/><stop offset="1" stop-color="${colors[1]}"/></linearGradient></defs><rect width="320" height="200" fill="url(#b)"/><circle cx="160" cy="92" r="52" fill="#fff" fill-opacity=".25" stroke="#fff"/><text x="160" y="108" text-anchor="middle" font-family="Segoe UI,Tahoma,sans-serif" font-weight="700" font-size="44" fill="#fff">${esc(initials)}</text><rect width="320" height="100" fill="#fff" fill-opacity=".18"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

export const api = STATIC ? new StaticBackend() : new ServerBackend();
export { esc, richText, idb };
