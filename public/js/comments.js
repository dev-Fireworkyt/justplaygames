// Forum-style discussion: threaded replies, up/down votes with a net score, sorting,
// edit, delete (soft when replies exist), collapsible threads and live updates.
// Works on game pages and user profile walls, on the server and in the GitHub Pages demo.
import { api, esc } from './api.js';
import { A, L, h, icon, timeAgo, toast, confirmBox, fmtNum } from './ui.js';

const SORT_KEY = 'jpg-comment-sort';
const LOW_SCORE = -5;                 // comments at or below this start collapsed
const MAX_LEN = 2000;

const SORTS = { best: 'Best', new: 'Newest', old: 'Oldest' };
const byDate = (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id;
const byScore = (a, b) => (b.reactions.score - a.reactions.score) || byDate(a, b);

export function mountComments(root, { type, id, heading = 'Comments', me, onLogin }) {
  const items = new Map();            // id -> comment
  const collapsed = new Set();        // ids the viewer collapsed
  const opened = new Set();           // ids the viewer expanded although they are low-score
  let sort = localStorage.getItem(SORT_KEY);
  if (!SORTS[sort]) sort = 'best';
  let destroyed = false;

  root.innerHTML = `<section class="jpg-section jpg-forum" style="margin-top:16px" data-forum="${esc(type)}:${esc(id)}">
    <div class="jpg-section__head"><span class="aero-icon aero-icon--doc"></span><h2>${esc(heading)} <span class="jpg-forum__count" data-count></span></h2><span class="jpg-live">LIVE</span>
      <span class="jpg-spacer"></span>
      <label class="jpg-forum__sort">Sort by <select class="aero-select" data-sort>${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <div data-compose></div>
    <div class="jpg-forum__list" data-list></div></section>`;
  const $ = sel => root.querySelector(sel);
  const listEl = $('[data-list]');

  /* ---------- composer (top level, replies and edits share it) ---------- */
  function composer({ placeholder, submitLabel, value = '', onSubmit, onCancel }) {
    const form = h(`<form class="jpg-form jpg-compose" novalidate>
      <textarea class="aero-input" name="body" required maxlength="${MAX_LEN}" rows="3" placeholder="${esc(placeholder)}">${esc(value)}</textarea>
      <div class="aero-row"><div class="jpg-fmt-tools"><button type="button" class="aero-btn" data-fmt="**,**" title="Bold"><b>B</b></button><button type="button" class="aero-btn" data-fmt="*,*" title="Italic"><i>I</i></button><button type="button" class="aero-btn" data-fmt="[,](https://)" title="Link">Link</button></div>
      <span class="jpg-compose__count" data-len>0/${MAX_LEN}</span><span class="jpg-spacer"></span>
      ${onCancel ? '<button type="button" class="aero-btn" data-cancel>Cancel</button>' : ''}<button type="submit" class="aero-btn aero-btn--primary">${esc(submitLabel)}</button></div></form>`);
    const t = form.body; const len = form.querySelector('[data-len]');
    const upd = () => { len.textContent = `${t.value.length}/${MAX_LEN}`; };
    t.addEventListener('input', upd); upd();
    form.addEventListener('click', e => {
      const b = e.target.closest('[data-fmt]');
      if (b) { const [before, after] = b.dataset.fmt.split(','); const sel = t.value.slice(t.selectionStart, t.selectionEnd) || 'text'; t.setRangeText(before + sel + after, t.selectionStart, t.selectionEnd, 'select'); t.focus(); upd(); }
      if (e.target.closest('[data-cancel]')) onCancel();
    });
    t.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); form.requestSubmit(); } if (e.key === 'Escape' && onCancel) onCancel(); });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const text = t.value.trim(); if (!text) { t.focus(); return; }
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try { await onSubmit(text, form); }
      catch (err) { if (err.status === 401) onLogin(); else toast({ kind: 'error', title: 'Comment', text: err.message }); }
      finally { btn.disabled = false; }
    });
    return form;
  }
  function renderCompose() {
    const slot = $('[data-compose]');
    if (!me()?.user) { slot.innerHTML = `<p class="jpg-muted">You are browsing as a guest. <a href="#" data-login>Log in</a> to post, reply and vote.</p>`; slot.querySelector('[data-login]').onclick = e => { e.preventDefault(); onLogin(); }; return; }
    slot.innerHTML = '';
    slot.append(composer({ placeholder: 'Join the discussion. **bold**, *italic* and [links](https://…) work. Ctrl+Enter posts.', submitLabel: 'Post Comment',
      onSubmit: async (text, form) => { const c = await api.postComment(type, id, text); form.body.value = ''; form.querySelector('[data-len]').textContent = `0/${MAX_LEN}`; add(c, true); } }));
  }

  /* ---------- tree ---------- */
  const childrenOf = pid => [...items.values()].filter(c => (c.parent_id || null) === pid);
  const sortList = (list, top) => list.sort(top ? (sort === 'new' ? (a, b) => -byDate(a, b) : sort === 'old' ? byDate : byScore) : (sort === 'best' ? byScore : byDate));
  const depthOf = c => { let d = 0; let cur = c; while (cur && cur.parent_id && items.has(cur.parent_id) && d < 20) { cur = items.get(cur.parent_id); d++; } return d; };
  const descendants = pid => { let n = 0; for (const c of childrenOf(pid)) n += 1 + descendants(c.id); return n; };
  const liveCount = () => [...items.values()].filter(c => !c.deleted).length;
  const isLow = c => !c.deleted && c.reactions.score <= LOW_SCORE && !opened.has(c.id);
  const isCollapsed = c => collapsed.has(c.id) || isLow(c);

  /* ---------- rendering ---------- */
  function scoreClass(s) { return s > 0 ? 'is-pos' : s < 0 ? 'is-neg' : ''; }
  function voteHtml(c) {
    if (c.deleted) return '<div class="jpg-cm__vote jpg-cm__vote--gone"></div>';
    const r = c.reactions;
    return `<div class="jpg-cm__vote"><button type="button" class="jpg-vote jpg-vote--up ${r.viewer_reaction === 1 ? 'is-on' : ''}" data-vote="1" aria-pressed="${r.viewer_reaction === 1}" aria-label="Upvote" title="Upvote"></button>
      <span class="jpg-cm__score ${scoreClass(r.score)}" data-score title="${r.likes} up, ${r.dislikes} down">${r.score > 0 ? '+' : ''}${r.score}</span>
      <button type="button" class="jpg-vote jpg-vote--down ${r.viewer_reaction === -1 ? 'is-on' : ''}" data-vote="-1" aria-pressed="${r.viewer_reaction === -1}" aria-label="Downvote" title="Downvote"></button></div>`;
  }
  function contentHtml(c) {
    const a = c.author;
    const n = descendants(c.id);
    const toggle = `<button type="button" class="jpg-cm__toggle" data-toggle title="Collapse or expand this thread" aria-label="Collapse thread"></button>`;
    if (c.deleted) {
      return `<div class="jpg-cm__head">${toggle}<span class="jpg-cm__gone">[deleted]</span><time datetime="${esc(c.created_at)}">${timeAgo(c.created_at)}</time></div>
        <div class="jpg-cm__body jpg-cm__body--gone">This comment was removed.</div>`;
    }
    const low = isLow(c) ? `<span class="aero-badge">Low score</span>` : '';
    return `<div class="jpg-cm__head">${toggle}<img class="jpg-cm__av" src="${esc(A(a.avatar_url))}" alt="">
        <a href="${L('/u/' + encodeURIComponent(a.username))}" data-link class="jpg-cm__name"><b>${esc(a.display_name || a.username)}</b></a>
        ${a.is_admin ? '<span class="aero-badge aero-badge--red">Admin</span>' : ''}${c.is_owner ? `<span class="aero-badge aero-badge--green">${type === 'profile' ? 'Owner' : 'Uploader'}</span>` : ''}${low}
        <time datetime="${esc(c.created_at)}" title="${esc(new Date(c.created_at).toLocaleString())}">${timeAgo(c.created_at)}</time>${c.edited_at ? `<span class="jpg-cm__edited" title="${esc(new Date(c.edited_at).toLocaleString())}">edited</span>` : ''}
        <span class="jpg-cm__points">${fmtNum(c.reactions.score)} point${Math.abs(c.reactions.score) === 1 ? '' : 's'}</span><span class="jpg-cm__hidden-note">${n ? `${n + 1} comments hidden` : 'hidden'}</span></div>
      <div class="jpg-cm__body">${c.body}</div>
      <div class="jpg-cm__actions"><button type="button" class="jpg-link" data-reply>Reply</button>
        ${c.can_edit ? '<button type="button" class="jpg-link" data-edit>Edit</button>' : ''}${c.can_delete ? '<button type="button" class="jpg-link jpg-link--danger" data-delete>Delete</button>' : ''}</div>`;
  }
  function nodeHtml(c) {
    const depth = depthOf(c);
    const kids = sortList(childrenOf(c.id), false);
    return `<article class="jpg-cm ${isCollapsed(c) ? 'is-collapsed' : ''} ${c.deleted ? 'is-deleted' : ''}" data-comment="${c.id}" data-depth="${depth}">${voteHtml(c)}
      <div class="jpg-cm__main"><div class="jpg-cm__content">${contentHtml(c)}</div><div class="jpg-cm__slot"></div>
      <div class="jpg-cm__children">${kids.map(nodeHtml).join('')}</div></div></article>`;
  }
  function renderAll() {
    updateCount();
    const tops = sortList(childrenOf(null), true);
    listEl.innerHTML = tops.map(nodeHtml).join('') || '<div class="jpg-empty">No comments yet. Start the discussion!</div>';
  }
  const nodeEl = cid => listEl.querySelector(`[data-comment="${cid}"]`);
  const updateCount = () => { $('[data-count]').textContent = items.size ? `(${liveCount()})` : ''; };
  function refreshNode(cid) {
    const c = items.get(cid); const el = nodeEl(cid); if (!c || !el) return;
    updateCount();
    el.querySelector(':scope > .jpg-cm__vote').outerHTML = voteHtml(c);
    el.querySelector(':scope > .jpg-cm__main > .jpg-cm__content').innerHTML = contentHtml(c);
    el.classList.toggle('is-deleted', !!c.deleted);
    el.classList.toggle('is-collapsed', isCollapsed(c));
  }
  function refreshAncestors(c) { let cur = c; while (cur && cur.parent_id) { cur = items.get(cur.parent_id); if (cur) refreshNode(cur.id); } }

  /* ---------- data ---------- */
  function add(c, mine = false) {
    const known = items.has(c.id);
    if (known) { const old = items.get(c.id); items.set(c.id, { ...old, ...c, reactions: mine ? c.reactions : old.reactions }); refreshNode(c.id); return; }
    if (c.parent_id && !items.has(c.parent_id)) { load(); return; }
    items.set(c.id, c);
    listEl.querySelector('.jpg-empty')?.remove();
    updateCount();
    const html = nodeHtml(c);
    if (c.parent_id) {
      const host = nodeEl(c.parent_id)?.querySelector(':scope > .jpg-cm__main > .jpg-cm__children');
      host?.insertAdjacentHTML('beforeend', html);
      collapsed.delete(c.parent_id); nodeEl(c.parent_id)?.classList.remove('is-collapsed');
      refreshAncestors(c);
    } else if (sort === 'new' || mine) listEl.insertAdjacentHTML('afterbegin', html);
    else listEl.insertAdjacentHTML('beforeend', html);
    if (mine) nodeEl(c.id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  async function load() {
    const list = await api.comments(type, id);
    items.clear(); list.forEach(c => items.set(c.id, c));
    renderAll();
  }

  /* ---------- interactions ---------- */
  root.querySelector('[data-sort]').addEventListener('change', e => { sort = e.target.value; localStorage.setItem(SORT_KEY, sort); renderAll(); });
  function closeSlots(except) { listEl.querySelectorAll('.jpg-cm__slot').forEach(s => { if (s !== except) s.innerHTML = ''; }); }
  listEl.addEventListener('click', async e => {
    const art = e.target.closest('.jpg-cm'); if (!art) return;
    const cid = Number(art.dataset.comment); const c = items.get(cid); if (!c) return;
    const slot = art.querySelector(':scope > .jpg-cm__main > .jpg-cm__slot');
    if (e.target.closest('[data-toggle]')) {
      const hide = !art.classList.contains('is-collapsed');
      if (hide) collapsed.add(cid); else { collapsed.delete(cid); opened.add(cid); }
      refreshNode(cid); return;
    }
    if (art.classList.contains('is-collapsed') && e.target.closest('.jpg-cm__content')) { collapsed.delete(cid); opened.add(cid); refreshNode(cid); return; }
    const vote = e.target.closest('[data-vote]');
    if (vote) {
      if (!me()?.user) { onLogin(); return; }
      try {
        const r = await api.react('comment', cid, Number(vote.dataset.vote));
        c.reactions = { ...c.reactions, ...r }; refreshNode(cid);
      } catch (err) { if (err.status === 401) onLogin(); else toast({ kind: 'error', text: err.message }); }
      return;
    }
    if (e.target.closest('[data-reply]')) {
      if (!me()?.user) { onLogin(); return; }
      closeSlots(slot);
      if (slot.firstChild) { slot.innerHTML = ''; return; }
      const form = composer({ placeholder: `Reply to ${c.author?.display_name || c.author?.username}…`, submitLabel: 'Post Reply', onCancel: () => { slot.innerHTML = ''; },
        onSubmit: async text => { const r = await api.postComment(type, id, text, cid); slot.innerHTML = ''; add(r, true); } });
      slot.append(form); form.body.focus(); return;
    }
    if (e.target.closest('[data-edit]')) {
      closeSlots(slot);
      if (slot.firstChild) { slot.innerHTML = ''; return; }
      const form = composer({ placeholder: 'Edit your comment', submitLabel: 'Save', value: c.body_raw, onCancel: () => { slot.innerHTML = ''; },
        onSubmit: async text => { const r = await api.editComment(cid, text); items.set(cid, { ...c, ...r, reactions: c.reactions }); slot.innerHTML = ''; refreshNode(cid); } });
      slot.append(form); form.body.focus(); return;
    }
    if (e.target.closest('[data-delete]')) {
      const n = childrenOf(cid).length;
      if (!(await confirmBox('Delete comment', n ? 'This comment has replies, so it will be replaced by "[deleted]" and the replies stay.' : 'Delete this comment permanently?', 'Delete', true))) return;
      try { await api.deleteComment(cid); await load(); }
      catch (err) { toast({ kind: 'error', text: err.message }); }
    }
  });

  /* ---------- live events (SSE or BroadcastChannel) ---------- */
  function handle(evt, data) {
    if (destroyed || !data) return;
    if (evt !== 'comment:score' && (data.target_type !== type || String(data.target_id) !== String(id))) return;
    if (evt === 'comment:new') add({ ...data.comment, can_edit: false, can_delete: false });
    else if (evt === 'comment:updated') {
      const c = items.get(data.comment.id); if (!c) return;
      items.set(c.id, { ...c, body: data.comment.body, body_raw: data.comment.body_raw, edited_at: data.comment.edited_at, deleted: data.comment.deleted, author: data.comment.deleted ? null : c.author });
      refreshNode(c.id);
    } else if (evt === 'comment:deleted') {
      const c = items.get(data.id); if (!c) return;
      items.delete(c.id); nodeEl(c.id)?.remove(); refreshAncestors(c);
      updateCount();
      if (!items.size) renderAll();
    } else if (evt === 'comment:score') {
      const c = items.get(data.id); if (!c) return;
      c.reactions = { ...c.reactions, likes: data.likes, dislikes: data.dislikes, score: data.score }; refreshNode(c.id);
    }
  }

  renderCompose();
  load().catch(err => { listEl.innerHTML = `<div class="jpg-empty">Could not load comments: ${esc(err.message)}</div>`; });
  return { handle, reload: load, renderCompose, destroy() { destroyed = true; } };
}
