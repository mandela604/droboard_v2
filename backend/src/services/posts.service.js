'use strict';
const { Post, Reaction } = require('../models/social.model');
const { User } = require('../models/user.model');
// users.service never requires back into posts, so this top-level import is safe.
const { relTime } = require('./users.service');
const counters = require('./user-counters');

const POST_TYPES = ['announcement', 'post', 'debate', 'shoutout', 'repost', 'poll', 'forum-poll', 'ama', 'review', 'recommendation', 'quote', 'chapter-drop'];

// Share channels: must match the 8 data-platform values in share-modal.js (line 422-450).
const SHARE_CHANNELS = ['whatsapp', 'twitter', 'instagram', 'telegram', 'facebook', 'threads', 'reddit', 'copy', 'status', 'profile'];

async function canWrite(post, user) {
  if (!user) return false;
  if ((user.roles || []).includes('admin')) return true;
  if (String(post.authorId) === String(user.id)) return true;
  // Page posts are authored by the pseudo @droboard account. The human who
  // published them is recorded in `postedBy` and may edit/delete them.
  if (post.page && String(post.postedBy || '') === String(user.id)) return true;
  // Remaining page moderation is role/roster based (async DB lookup).
  return !!post.page && await isPageManager(user.id);
}

// Composer payload → stored shape. Both dialects converge: poll opts strings
// or {label|t} objects → [{t,v}], q||question → q; debate headline (motion or
// question) → motion+question (post-card reads either); storyRef.author →
// writer; shoutout.id → userId. Client counters/votes are server-owned.
function normContent(data) {
  if (data.poll) {
    const p = data.poll;
    const opts = (Array.isArray(p.opts) ? p.opts : [])
      .map(o => (typeof o === 'string' ? { t: o, v: 0 } : { t: String((o && (o.t || o.label || o.text)) || ''), v: 0 }))
      .filter(o => o.t).slice(0, 4);
    data.poll = { q: String(p.q || p.question || ''), opts, total: 0 };
  }
  if (data.debateData) {
    const d = data.debateData;
    const head = String(d.motion || d.question || '').trim().slice(0, 500);
    data.debateData = {
      motion: head, question: head,
      prompt: String(d.prompt || '').slice(0, 300),
      forText: String(d.forText || '').slice(0, 60),
      againstText: String(d.againstText || '').slice(0, 60),
      forV: 0, agV: 0,
    };
  }
  if (data.storyRef && data.storyRef.author && !data.storyRef.writer) data.storyRef.writer = data.storyRef.author;
  if (data.shoutout) {
    const s = data.shoutout;
    data.shoutout = {
      userId: s.userId || s.id || null, id: s.id || s.userId || null,
      name: s.name || '', avatar: s.avatar || '', handle: s.handle || '',
      tagline: s.tagline || '', role: s.role || '', stats: s.stats || null,
      readingHours: s.readingHours, chaptersRead: s.chaptersRead, streak: s.streak,
      following: s.following === undefined ? undefined : !!s.following,
    };
  }
  // Repost card embeds the source post. `time` is a stored relative label, not
  // a server-derived one — the reshared post lives on another board/author and
  // the card reads the original author's name/avatar from this blob, not from
  // the resharing author.
  if (data.original) {
    const o = data.original;
    // A repost of a POST carries a post id; a repost of a STORY carries a
    // book id. Never write a post id into bookId — that made the embedded
    // card open /Pages/bridge.html?id=<post> and land on "not found".
    const isPost = o.type === 'post' || !!o.postId;
    const kind = String(o.kind || '').toLowerCase();
    const isBook = kind.indexOf('book') === 0 || kind.indexOf('stor') === 0;
    data.original = {
      id: o.id || o.bookId || o.storyId || '',
      // Only explicit ids from the share sheet are trusted. Inferring bookId
      // from a generic `id` turned a collection id into a story id and landed
      // on "not found".
      bookId: isBook && !o.bookId ? (o.id || '') : (o.bookId || o.storyId || ''),
      postId: o.postId || (isPost ? o.id : '') || '',
      // The share sheet also sends the destination and its type so the repost
      // card can lead back to a book, chapter, post, collection or board.
      kind: String(o.kind || ''),
      url: String(o.url || o.link || '').slice(0, 600),
      link: o.link || o.url || '',
      collectionId: String(o.collectionId || '').slice(0, 120),
      boardId: String(o.boardId || '').slice(0, 120),
      chapterId: String(o.chapterId || '').slice(0, 120),
      chapterN: o.chapterN != null ? o.chapterN : '',
      reader: String(o.reader || '').slice(0, 20),
      name: o.name || '', avatar: o.avatar || '', time: o.time || '',
      text: o.text || '', cover: o.cover || '', title: o.title || '',
    };
  }
  return data;
}

// Frontend rule: a story must have at least 3 chapters of reading history
// before it can be recommended (public/services/reading-history.js).
const RECOMMEND_MIN_CHAPTERS = 3;

// Roles allowed to publish into a platform page (the official Droboard page).
const PAGE_POST_ROLES = ['admin', 'senior_editor', 'chief_editor', 'marketing'];

// The official page account owns every page post so cards read @droboard on
// every surface. Managers are recorded on `postedBy` for the audit trail.
async function pageAccountId() {
  const { User } = require('../models/user.model');
  const u = await User.findOne({ username: 'droboard' }).select('id _id').lean().catch(() => null);
  return u ? String(u.id || u._id) : null;
}
async function isPageManager(userId) {
  if (!userId) return false;
  const { PageManager } = require('../models/social.model');
  const mgr = await PageManager.findOne({ userId: String(userId) }).select('role').lean().catch(() => null);
  if (mgr) return true;
  const { User: U } = require('../models/user.model');
  const u = await U.findOne({ id: String(userId) }).select('roles').lean().catch(() => null);
  return !!(u && (u.roles || []).some(r => PAGE_POST_ROLES.includes(String(r))));
}

// Shoutout numbers are hydrated on the SERVER from the shouted user's real
// data. The client used to send zeros for private profiles or before its
// async profile fetch resolved — which is why shoutouts showed 0 everywhere.
async function hydrateShoutout(s) {
  if (!s) return s;
  const { ReadingProgress } = require('../models/social.model');
  const { Book } = require('../models/content.model');
  const { User } = require('../models/user.model');
  const key = String(s.userId || s.id || s.handle || '').replace(/^@/, '');
  if (!key) return s;
  const user = await User.findOne({ $or: [{ id: key }, { username: key }] })
    .select('id username fullName avatar roles followerCount').lean().catch(() => null);
  if (!user) return s;
  const uid = String(user.id);
  const [books, progress] = await Promise.all([
    Book.find({ authorId: uid }).select('reads likes').lean().catch(() => []),
    ReadingProgress.find({ userId: uid }).select('secondsSpent finished').lean().catch(() => []),
  ]);
  const reads = books.reduce((n, b) => n + (Number(b.reads) || 0), 0);
  const followers = Number(user.followerCount) || 0;
  const hours = Math.round(progress.reduce((n, p) => n + (Number(p.secondsSpent) || 0), 0) / 3600);
  const finished = progress.filter(p => p.finished).length;
  const isWriter = (user.roles || []).includes('writer');
  return Object.assign({}, s, {
    id: uid, userId: uid,
    name: user.fullName || user.username || s.name || '',
    handle: user.username || s.handle || '',
    avatar: user.avatar || s.avatar || '',
    role: isWriter ? 'Writer' : 'Reader',
    stats: { reads, followers, books: books.length, likes: books.reduce((n, b) => n + (Number(b.likes) || 0), 0) },
    readingHours: hours,
    chaptersRead: finished,
  });
}

// A shoutout/recommendation is a social act: the person it is about should hear
// about it, not just the person who posted. Best-effort by design — a
// notification write must never stop the post itself from being saved.
// Reuses the existing `mention` type so no new client catalog entry is needed.
async function notifyPostTargets(post, fallbackAuthorId) {
  const actorId = String(post.authorId || fallbackAuthorId || '');
  if (!actorId) return;
  const { notifyActor } = require('./notifications.service');
  const { Book } = require('../models/content.model');
  const seen = new Set();

  // The row should name who shouted the user out, so resolve the actor's
  // display name once. (The existing "Someone" token is used for anonymous
  // likes/saves; a shoutout is meant to be attributable.)
  const actor = await User.findOne({ id: actorId }).select('username fullName').lean().catch(() => null);
  const clean = (v) => String(v || '').replace(/[|{}]/g, ' ').trim();
  const actorHandle = clean(actor && actor.username);
  const actorName = clean((actor && (actor.fullName || actor.username)) || 'Someone') || 'Someone';
  const actorTag = actorHandle ? '{@' + actorHandle + '|' + actorName + '}' : actorName;

  // Writer shoutout → the user named on the card. Only notify a real account:
  // the composer sends an id, but an edited/forged payload must not create a
  // dangling row for an id that does not exist.
  const shout = post.shoutout || {};
  const shoutId = String(shout.userId || shout.id || '').trim();
  if (shoutId && shoutId !== actorId) {
    const target = await User.findOne({ id: shoutId }).select('id').lean().catch(() => null);
    if (target) {
      await notifyActor({
        recipientId: shoutId, actorId, type: 'mention',
        title: actorTag + ' gave you a shoutout',
        desc: (post.text || shout.tagline || 'You got a shout-out on Droboard.').slice(0, 160),
        link: '/Pages/discussion.html?id=' + post.id, linkLabel: 'View post',
        key: 'shoutout:' + post.id,
      });
      seen.add(shoutId);
    }
  }

  // Story shoutout/recommendation → the book's owner. `storyRef.id` is the
  // public book id, but accept a raw Mongo id too so an older payload still
  // resolves to the right author.
  const story = post.storyRef || {};
  const storyId = String(story.id || '').trim();
  if (storyId) {
    const HEX24 = /^[a-f0-9]{24}$/i;
    const q = HEX24.test(storyId) ? { $or: [{ id: storyId }, { _id: storyId }] } : { id: storyId };
    const book = await Book.findOne(q).select('id authorId title').lean().catch(() => null);
    const ownerId = book ? String(book.authorId || '') : '';
    if (ownerId && ownerId !== actorId && !seen.has(ownerId)) {
      const title = (book && book.title) || story.title || 'your story';
      await notifyActor({
        recipientId: ownerId, actorId, type: 'mention',
        title: actorTag + ' recommended your story',
        desc: (post.note || ('"' + title + '"')).slice(0, 160),
        link: '/Pages/discussion.html?id=' + post.id, linkLabel: 'View post',
        key: 'story-shoutout:' + post.id,
      });
    }
  }
}

// Page notifications are for the people who RUN the page, not every follower.
// Use the same authority as publishing (PageManager roster or staff roles).
async function pageManagerIds() {
  const { PageManager } = require('../models/social.model');
  const { User } = require('../models/user.model');
  const ids = new Set();
  const roster = await PageManager.find({}).select('userId').lean().catch(() => []);
  roster.forEach(r => { if (r.userId) ids.add(String(r.userId)); });
  const staff = await User.find({ roles: { $in: PAGE_POST_ROLES } }).select('id').lean().catch(() => []);
  staff.forEach(u => ids.add(String(u.id)));
  const pageId = await pageAccountId();
  if (pageId) ids.delete(String(pageId));
  return [...ids];
}

async function notifyPageManagers({ actorId, title, desc, link, key, cat, linkLabel, thumb }) {
  const notifications = require('./notifications.service');
  const ids = await pageManagerIds();
  for (const rid of ids) {
    if (!rid || String(rid) === String(actorId)) continue;
    if (!(await isPageManager(rid))) continue;
    try {
      await notifications.notify({
        recipientId: rid, actorId: actorId ? String(actorId) : undefined,
        type: 'page_post', cat: cat || 'system', kind: 'row', audience: 'both',
        title, desc: desc || '', link, key: key + ':' + rid, linkLabel, thumb: thumb || '',
      });
    } catch (e) { /* notifications never block the write */ }
  }
}

// Kept as a thin wrapper so existing callers don't change.
async function notifyPageFollowers(post, authorId) {
  if (!post.page) return;
  await notifyPageManagers({
    actorId: authorId,
    title: 'New post from @droboard',
    desc: String(post.title || post.heading || post.text || '').slice(0, 140),
    link: 'Pages/droboard-page.html',
    key: 'page-post:' + String(post.id),
    cat: 'system', linkLabel: 'View post', thumb: post.image || '',
  });
}

async function createPost({ authorId, data }) {
  if (data.type === 'recommendation' && data.storyRef && data.storyRef.id) {
    const { ReadingProgress } = require('../models/social.model');
    const read = await ReadingProgress.countDocuments({ userId: String(authorId), storyId: String(data.storyRef.id) });
    if (read < RECOMMEND_MIN_CHAPTERS) {
      const e = new Error('not_enough_reading'); e.status = 403; throw e;
    }
  }
  const payload = normContent(Object.assign({}, data));
  delete payload.id; // server assigns uuid — composers send demo p_<ts> ids
  // A post can belong to a platform PAGE (the official Droboard page). Only
  // staff may post into one — a reader cannot inject themselves into it.
  if (payload.page) {
    if (!await isPageManager(authorId)) {
      const e = new Error('page_post_forbidden'); e.status = 403; throw e;
    }
    payload.page = String(payload.page).slice(0, 40);
    if (payload.shoutout) payload.shoutout = await hydrateShoutout(payload.shoutout);
    // The page account is the author; the human manager is recorded separately.
    const pageId = await pageAccountId();
    if (pageId) { payload.postedBy = String(authorId); payload.authorId = pageId; }
  }
  const post = await Post.create(Object.assign({}, payload, { authorId: payload.authorId || authorId }));
  await counters.bump(post.authorId, 'postCount', 1);
  try { await notifyPostTargets(post, authorId); } catch (e) { /* non-fatal */ }
  try { await notifyPageFollowers(post, authorId); } catch (e) { /* non-fatal */ }
  return (await shape([post], authorId))[0];
}

// Card-ready authorship. A post row stores only authorId, and the feed renders
// the header from that row alone — with no name/avatar the card prints blank,
// and the shared status ring keys its seen-state off the handle, which only the
// server can supply. `verified` follows the app-wide rule: a verified email.
async function authorCards(ids) {
  const uniq = Array.from(new Set(ids.filter(Boolean).map(String)));
  if (!uniq.length) return {};
  const rows = await User.find({ id: { $in: uniq } })
    .select('id username fullName avatar emailVerified').lean();
  const m = {};
  rows.forEach(u => {
    m[String(u.id)] = {
      name: u.username || '', handle: '@' + (u.username || ''), fullName: /\p{L}/u.test(String(u.fullName || '')) ? u.fullName : '',
      avatar: u.avatar || '', verified: false,
    };
  });
  return m;
}

// The viewer's own reaction per post, one query for the whole page.
async function viewerRx(ids, viewerId) {
  if (!viewerId || !ids.length) return {};
  const rows = await Reaction.find({
    userId: String(viewerId), targetType: 'post', targetId: { $in: ids },
  }).lean();
  const m = {};
  rows.forEach(r => { m[String(r.targetId)] = r.rid; });
  return m;
}

// Stored doc → post-card shape. Voter lists (likedBy, savedBy, poll.votes,
// debateData.votes) are reader ids and never leave the server: the card only
// needs the viewer's own flag, which is what the counts already summarize.
function toCard(p, author, viewerId, userRx) {
  const v = viewerId ? String(viewerId) : '';
  const has = (arr) => !!v && (arr || []).map(String).includes(v);
  const c = Object.assign({}, p, author || { name: '', handle: '', fullName: '', avatar: '', verified: false }, {
    time: relTime(p.createdAt),
    likes: p.likesCount || 0,
    comments: p.commentsCount || 0,
    liked: has(p.likedBy),
    saved: has(p.savedBy),
    hidden: has(p.hiddenBy),
    // Page posts belong to @droboard, but the human publisher in `postedBy`
    // is the owner for UI actions (Edit/Delete/Pin).
    mine: !!v && (String(p.authorId) === v || (!!p.page && String(p.postedBy || '') === v)),
    reactions: reactionCounts(p),
    userRx: userRx || null,
  });
  // Story picks saved as type 'repost' with a storyRef but no original embed:
  // the repost card reads `original` (empty → blank "by @" box), while the
  // recommendation card reads `storyRef`. Normalize here — the one place
  // every card-serving list passes through — so feed/page/profile all render
  // the book card. Genuine reposts (with an original) are untouched.
  if (c.type === 'repost' && p.storyRef && p.storyRef.title &&
      !(p.original && (p.original.title || p.original.text || p.original.kind))) {
    c.type = 'recommendation';
    if (!c.note && c.text) c.note = c.text;
  }
  delete c.likedBy; delete c.savedBy; delete c.hiddenBy;
  if (p.poll) {
    const mine = v && (p.poll.votes || []).find(x => String(x.user) === v);
    c.poll = Object.assign({}, p.poll, { voted: mine ? mine.opt : -1 });
    delete c.poll.votes;
  }
  if (p.debateData) {
    const mine = v && (p.debateData.votes || []).find(x => String(x.user) === v);
    c.debateData = Object.assign({}, p.debateData, { userVote: mine ? mine.side : null });
    delete c.debateData.votes;
  }
  return c;
}

// Docs (lean or hydrated) + one viewer → the shapes the card consumes.
// Shoutout numbers are a point-in-time snapshot in the post. Refresh them on
// every read from the current user/book data, once per distinct person, and
// REPLACE the nested object (a shallow mutation would edit the source doc).
async function freshShoutouts(list) {
  const pending = new Map();
  for (const p of list) {
    if (!p || p.type !== 'shoutout' || !p.shoutout) continue;
    const key = String(p.shoutout.userId || p.shoutout.id || p.shoutout.handle || '').replace(/^@/, '');
    if (key && !pending.has(key)) pending.set(key, hydrateShoutout({ userId: key }));
  }
  if (!pending.size) return list;
  const live = new Map();
  await Promise.all([...pending].map(async ([k, pr]) => {
    try { live.set(k, await pr); } catch (e) { /* keep stored snapshot */ }
  }));
  return list.map(p => {
    if (!p || p.type !== 'shoutout' || !p.shoutout) return p;
    const key = String(p.shoutout.userId || p.shoutout.id || p.shoutout.handle || '').replace(/^@/, '');
    const f = live.get(key);
    if (!f) return p;
    return Object.assign({}, p, {
      shoutout: Object.assign({}, p.shoutout, f, {
        following: p.shoutout.following,
        tagline: p.shoutout.tagline || f.tagline,
        streak: p.shoutout.streak,
      }),
    });
  });
}

async function shape(docs, viewerId) {
  const list = await freshShoutouts(docs.map(d => (d && typeof d.toJSON === 'function' ? d.toJSON() : d)));
  const [am, rx] = await Promise.all([
    authorCards(list.map(p => p.authorId)),
    viewerRx(list.map(p => String(p.id)), viewerId),
  ]);
  return list.map(p => toCard(p, am[String(p.authorId)], viewerId, rx[String(p.id)]));
}

async function listPosts({ tab, type, authorId, page, limit, viewerId, excluded, skipTotal, surface }) {
  const filter = {};
  if (type) filter.type = type;
  if (authorId) filter.authorId = authorId;
  // `surface` = the platform page that owns these posts (e.g. 'droboard').
  // Without it the list is the general feed.
  if (surface) filter.page = String(surface);
  // FIX 6: hide blocked/muted authors from feeds.
  // `excluded` is the mute+block set the caller already resolved for the whole
  // request (the feed resolves it once and hands it to every query). Without
  // it this helper resolves its own, which meant the same two queries ran a
  // third time on every feed load.
  if (!authorId) {
    let hidden = excluded;
    if (!hidden && viewerId) {
      try {
        const usersSvc = require('./users.service');
        const [mutes, blocks] = await Promise.all([
          usersSvc.mutedIds(viewerId).catch(() => new Set()),
          usersSvc.blockedIds(viewerId).catch(() => new Set()),
        ]);
        hidden = new Set([...mutes, ...blocks]);
      } catch (e) { hidden = new Set(); }
    }
    if (hidden && hidden.size) filter.authorId = { $nin: [...hidden] };
  }
  const pg = Math.max(1, parseInt(page, 10) || 1);
  const lim = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  // "See less of this": posts this reader hid never come back in their feed.
  if (viewerId) {
    const hidden = await Post.find({ hiddenBy: String(viewerId) }).select('id').lean();
    if (hidden.length) filter.id = { $nin: hidden.map(h => h.id) };
  }
  const [docs, total] = await Promise.all([
    Post.find(filter).sort({ pinned: -1, createdAt: -1 }).skip((pg - 1) * lim).limit(lim).lean(),
    // countDocuments is a full-collection scan on this filter. The paged
    // /api/posts list needs it for pagination; the home feed only reads
    // `.items`, so it asks us to skip it.
    skipTotal ? Promise.resolve(0) : Post.countDocuments(filter),
  ]);
  return { items: await shape(docs, viewerId), total, page: pg, limit: lim };
}

/* The library page's Saved tab: everything this reader saved that is NOT a
   story — chapter drops, reposts, polls, debates, quotes, AMAs, reviews. They
   are all Post docs with the saver in `savedBy`, so this is one query, and it
   goes through the same `shape()` the feed row uses: the card renders a saved
   chapter-drop exactly like the one it just came from. */
async function savedPosts({ userId, page, limit }) {
  const filter = { savedBy: String(userId) };
  const pg = Math.max(1, parseInt(page, 10) || 1);
  const lim = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const [docs, total] = await Promise.all([
    Post.find(filter).sort({ createdAt: -1 }).skip((pg - 1) * lim).limit(lim).lean(),
    Post.countDocuments(filter),
  ]);
  return { items: await shape(docs, userId), total, page: pg, limit: lim };
}

async function getPost(id, viewerId) {
  const post = await Post.findOne({ id }).lean();
  if (!post) { const e = new Error('not_found'); e.status = 404; throw e; }
  const [card] = await shape([post], viewerId);
  return card;
}

async function updatePost({ post, data, viewerId }) {
  ['title', 'text', 'note', 'image', 'pinned', 'heading', 'quote', 'caption', 'quoteBg', 'quoteBgCss'].forEach(k => {
    if (data[k] !== undefined) post[k] = data[k];
  });
  // Engagement rewrites reset server-owned counts (votes were for the old content).
  if (data.poll !== undefined) {
    normContent(data);
    post.poll = data.poll;
    post.poll.votes = [];
  }
  if (data.debateData !== undefined) {
    normContent(data);
    post.debateData = data.debateData;
    post.debateData.votes = [];
  }
  if (data.shoutout !== undefined) {
    post.shoutout = await hydrateShoutout(data.shoutout);
  }
  await post.save();
  // Editing a post to add/change its shoutout should notify the new target too.
  // The per-post key makes this idempotent, so a plain text edit is a no-op.
  if (data.shoutout !== undefined) {
    try { await notifyPostTargets(post, viewerId); } catch (e) { /* non-fatal */ }
  }
  return (await shape([post], viewerId))[0];
}

async function deletePost({ post }) {
  const { Comment } = require('../models/social.model');
  // The post's comments go with it, so their authors lose those counts too.
  const gone = await Comment.find({ postId: post.id }).select('authorId').lean();
  await Comment.deleteMany({ postId: post.id });
  await post.deleteOne();
  await Promise.all([
    counters.bump(post.authorId, 'postCount', -1),
    counters.bumpByAuthor(gone, 'commentCount', -1),
  ]);
  return { ok: true };
}

async function toggleLike({ post, userId }) {
  const uid = String(userId);
  const i = (post.likedBy || []).map(String).indexOf(uid);
  const liked = i === -1;
  if (liked) { post.likedBy.push(userId); post.likesCount = (post.likesCount || 0) + 1; }
  else { post.likedBy.splice(i, 1); post.likesCount = Math.max(0, (post.likesCount || 0) - 1); }
  await post.save();
  // The author is told when someone likes their post (first like only, never self).
  if (liked && String(post.authorId) !== uid) {
    try {
      const actor = await User.findOne({ id: uid }).select('username').lean();
      const { notifyActor } = require('./notifications.service');
      await notifyActor({
        recipientId: String(post.authorId), actorId: uid, type: 'like',
        title: '{@' + ((actor && actor.username) || '') + '|Someone} liked your post',
        desc: (post.text || post.quote || post.note || '').slice(0, 60),
        link: '/Pages/discussion.html?id=' + post.id, linkLabel: 'View post',
        key: 'like:' + uid + ':' + post.id,
      });
    } catch (e) { /* non-fatal */ }
  }
  return { liked, likesCount: post.likesCount };
}

async function toggleSave({ post, userId }) {
  const uid = String(userId);
  const i = (post.savedBy || []).map(String).indexOf(uid);
  const saved = i === -1;
  if (saved) post.savedBy.push(userId);
  else post.savedBy.splice(i, 1);
  await post.save();
  // "Someone saved your post" — a save is private, so only the count matters
  // and it dedupes per user for the day.
  if (saved && String(post.authorId) !== uid) {
    try {
      const { notifyActor } = require('./notifications.service');
      await notifyActor({
        recipientId: String(post.authorId), actorId: uid, type: 'save',
        title: '{@|Someone} saved your post',
        desc: (post.text || post.quote || post.note || '').slice(0, 60),
        link: '/Pages/discussion.html?id=' + post.id, linkLabel: 'View post',
        key: 'save:' + uid + ':' + post.id,
      });
    } catch (e) { /* non-fatal */ }
  }
  return { saved };
}

// "See less of this" — the reader's own hide list. The post row keeps the
// reader id, so hiding is reversible and scoped to that one reader.
async function toggleHide({ post, userId }) {
  const i = (post.hiddenBy || []).map(String).indexOf(String(userId));
  if (i === -1) post.hiddenBy.push(userId);
  else post.hiddenBy.splice(i, 1);
  await post.save();
  return { hidden: i === -1 };
}

// "Clear saved" on the library page: the reader drops every saved post at once.
async function clearSaved({ userId }) {
  const rows = await Post.find({ savedBy: String(userId) }).select('id savedBy').lean();
  await Promise.all(rows.map(r => Post.updateOne({ id: r.id }, { $pull: { savedBy: String(userId) } })));
  return { ok: true, cleared: rows.length };
}

async function votePoll({ post, idx, userId }) {
  if (!post.poll) { const e = new Error('no_poll'); e.status = 400; throw e; }
  post.poll.votes = post.poll.votes || [];
  if (post.poll.votes.some(x => String(x.user) === String(userId))) {
    const e = new Error('already_voted'); e.status = 409; throw e;
  }
  const opts = post.poll.opts || [];
  if (idx < 0 || idx >= opts.length) { const e = new Error('bad_option'); e.status = 400; throw e; }
  opts[idx].v = (opts[idx].v || 0) + 1;
  post.poll.total = (post.poll.total || 0) + 1;
  post.poll.votes.push({ user: String(userId), opt: idx });
  await post.save();
  return (await shape([post], userId))[0];
}

// Pulling a vote back restores exactly the option that reader chose.
async function retractPollVote({ post, userId }) {
  if (!post.poll) { const e = new Error('no_poll'); e.status = 400; throw e; }
  const i = (post.poll.votes || []).findIndex(x => String(x.user) === String(userId));
  if (i === -1) return (await shape([post], userId))[0];
  const idx = post.poll.votes[i].opt;
  if (post.poll.opts[idx]) post.poll.opts[idx].v = Math.max(0, (post.poll.opts[idx].v || 0) - 1);
  post.poll.total = Math.max(0, (post.poll.total || 0) - 1);
  post.poll.votes.splice(i, 1);
  await post.save();
  return (await shape([post], userId))[0];
}

async function voteDebate({ post, side, userId }) {
  if (!post.debateData) { const e = new Error('no_debate'); e.status = 400; throw e; }
  if (side !== 'for' && side !== 'against') { const e = new Error('bad_side'); e.status = 400; throw e; }
  post.debateData.votes = post.debateData.votes || [];
  if (post.debateData.votes.some(x => String(x.user) === String(userId))) {
    const e = new Error('already_voted'); e.status = 409; throw e;
  }
  if (side === 'for') post.debateData.forV += 1; else post.debateData.agV += 1;
  post.debateData.votes.push({ user: String(userId), side });
  await post.save();
  if (String(post.authorId) !== String(userId)) {
    try {
      const { notifyActor } = require('./notifications.service');
      await notifyActor({
        recipientId: String(post.authorId), actorId: String(userId), type: 'debate_vote',
        title: '{@|Someone} voted on your debate',
        desc: 'Took the ' + (side === 'for' ? 'For' : 'Against') + ' side · ' + (post.debateData.motion || post.text || '').slice(0, 60),
        link: '/Pages/discussion.html?id=' + post.id, linkLabel: 'See debate',
        key: 'debate-vote:' + String(userId) + ':' + post.id,
      });
    } catch (e) { /* non-fatal */ }
  }
  return (await shape([post], userId))[0];
}

async function retractDebateVote({ post, userId }) {
  if (!post.debateData) { const e = new Error('no_debate'); e.status = 400; throw e; }
  const i = (post.debateData.votes || []).findIndex(x => String(x.user) === String(userId));
  if (i === -1) return (await shape([post], userId))[0];
  const { side } = post.debateData.votes[i];
  if (side === 'for') post.debateData.forV = Math.max(0, post.debateData.forV - 1);
  else post.debateData.agV = Math.max(0, post.debateData.agV - 1);
  post.debateData.votes.splice(i, 1);
  await post.save();
  return (await shape([post], userId))[0];
}

async function loadOr404(id) {
  const post = await Post.findOne({ id });
  if (!post) { const e = new Error('not_found'); e.status = 404; throw e; }
  return post;
}

function reactionCounts(doc) {
  const out = {};
  const m = doc.reactions instanceof Map ? Object.fromEntries(doc.reactions) : (doc.reactions || {});
  Object.keys(m).forEach(k => { out[k] = m[k] || 0; });
  return out;
}

// One active rid per user per post; changing rid moves the count.
async function reactToPost({ post, userId, rid }) {
  const uid = String(userId);
  const prev = await Reaction.findOne({ userId: uid, targetType: 'post', targetId: post.id });
  let isNew = false;
  if (prev && prev.rid === rid) return { counts: reactionCounts(post), userRx: rid };
  if (prev) {
    const pc = Math.max(0, (post.reactions.get(prev.rid) || 0) - 1);
    if (pc) post.reactions.set(prev.rid, pc); else post.reactions.delete(prev.rid);
    prev.rid = rid;
    await prev.save();
  } else {
    await Reaction.create({ userId: uid, targetType: 'post', targetId: post.id, rid });
    isNew = true;
  }
  post.reactions.set(rid, (post.reactions.get(rid) || 0) + 1);
  await post.save();
  if (isNew && String(post.authorId) !== uid) {
    try {
      const actor = await User.findOne({ id: uid }).select('username fullName avatar').lean();
      const actorName = (actor && (actor.fullName || actor.username)) || 'Someone';
      const actorHandle = (actor && actor.username) || '';
      const postSnippet = (post.text || post.quote || post.note || '').slice(0, 60);
      const { notifyActor } = require('./notifications.service');
      await notifyActor({
        recipientId: String(post.authorId), actorId: uid, type: 'like',
        title: `{@${actorHandle}|${actorName}} reacted to your post`,
        desc: postSnippet ? `"${postSnippet}${postSnippet.length === 60 ? '…' : ''}"` : '',
        link: '/Pages/discussion.html?id=' + post.id,
        linkLabel: 'View post',
        key: 'like:' + uid + ':' + post.id,
      });
    } catch (e) {}
  }
  return { counts: reactionCounts(post), userRx: rid };
}
async function unreactPost({ post, userId }) {
  const prev = await Reaction.findOneAndDelete({ userId: String(userId), targetType: 'post', targetId: post.id });
  if (!prev) return { counts: reactionCounts(post), userRx: null };
  const pc = Math.max(0, (post.reactions.get(prev.rid) || 0) - 1);
  if (pc) post.reactions.set(prev.rid, pc); else post.reactions.delete(prev.rid);
  await post.save();
  return { counts: reactionCounts(post), userRx: null };
}
async function reactionState({ post, userId }) {
  const prev = userId ? await Reaction.findOne({ userId: String(userId), targetType: 'post', targetId: post.id }).lean() : null;
  return { counts: reactionCounts(post), userRx: prev ? prev.rid : null };
}
async function sharePost({ post, channel, userId }) {
  if (!SHARE_CHANNELS.includes(channel)) { const e = new Error('bad_channel'); e.status = 400; throw e; }
  // ShareEvent keeps one row per user per post (unique index). Only collapse a
  // double-tap on the same channel inside 10s; every genuine share increments.
  const { ShareEvent } = require('../models/social.model');
  const prev = userId ? await ShareEvent.findOne({ userId: String(userId), targetType: 'post', targetId: String(post.id) }).select('channel createdAt').lean() : null;
  if (prev && prev.channel === channel && prev.createdAt && new Date(prev.createdAt).getTime() >= Date.now() - 10000) {
    const same = {};
    (post.sharesByChannel || new Map()).forEach((v, k) => { same[k] = v; });
    return { counted: false, sharesCount: post.sharesCount || 0, byChannel: same };
  }
  post.sharesCount = (post.sharesCount || 0) + 1;
  const ch = post.sharesByChannel || (post.sharesByChannel = new Map());
  ch.set(channel, (ch.get(channel) || 0) + 1);
  await post.save();
  // The author is told their post was shared to a channel. Shares are
  // anonymous in the UI, so the row names no one and dedupes per channel.
  if (String(post.authorId) !== String(userId || '')) {
    try {
      const { notify } = require('./notifications.service');
      const LABELS = { whatsapp: 'WhatsApp', twitter: 'X', instagram: 'Instagram', telegram: 'Telegram', facebook: 'Facebook', threads: 'Threads', reddit: 'Reddit', copy: 'a link', status: 'their status', profile: 'their profile' };
      await notify({
        recipientId: String(post.authorId), type: 'share',
        title: 'Someone shared your post',
        desc: 'Shared to ' + (LABELS[channel] || channel) + ' · ' + (post.text || post.quote || post.note || '').slice(0, 60),
        link: '/Pages/discussion.html?id=' + post.id, linkLabel: 'View post',
        key: 'share:' + String(post.id) + ':' + channel,
      });
    } catch (e) { /* non-fatal */ }
  }
  if (userId) {
    try {
      await ShareEvent.updateOne(
        { userId: String(userId), targetType: 'post', targetId: String(post.id) },
        { $set: { channel: String(channel || '') }, $currentDate: { createdAt: true }, $setOnInsert: { userId: String(userId), targetType: 'post', targetId: String(post.id) } },
        { upsert: true }
      );
    } catch (e) { /* analytics never break sharing */ }
  }
  const byChannel = {};
  ch.forEach((v, k) => { byChannel[k] = v; });
  return { counted: true, sharesCount: post.sharesCount, byChannel };
}

/* ── Official page: manager roster + editable copy ─────────────────────── */
async function listManagers() {
  const { PageManager, User } = require('../models/social.model');
  const { User: U } = require('../models/user.model');
  const rows = await PageManager.find({}).sort({ createdAt: -1 }).lean().catch(() => []);
  const users = await U.find({ id: { $in: rows.map(r => String(r.userId)).filter(Boolean) } })
    .select('id username fullName avatar').lean().catch(() => []);
  const byId = {}; users.forEach(u => { byId[String(u.id)] = u; });
  return rows.map(r => {
    const u = byId[String(r.userId)] || {};
    return {
      handle: String(r.handle).replace(/^@/, ''),
      userId: r.userId || '', role: r.role,
      name: u.fullName || u.username || r.handle,
      avatar: u.avatar || '',
    };
  });
}
async function addManager({ handle, role }, actorId) {
  const { PageManager } = require('../models/social.model');
  const { User } = require('../models/user.model');
  const h = String(handle || '').replace(/^@/, '').trim().toLowerCase();
  if (!h) { const e = new Error('bad_handle'); e.status = 400; throw e; }
  const u = await User.findOne({ username: h }).select('id').lean().catch(() => null);
  const doc = await PageManager.findOneAndUpdate(
    { handle: h },
    { $set: { role: role === 'admin' ? 'admin' : 'editor', userId: u ? String(u.id) : '', addedBy: String(actorId || '') } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return { handle: doc.handle, role: doc.role, userId: doc.userId || '' };
}
async function updateManagerRole(handle, role) {
  const { PageManager } = require('../models/social.model');
  const h = String(handle || '').replace(/^@/, '');
  const doc = await PageManager.findOneAndUpdate({ handle: h }, { $set: { role: role === 'admin' ? 'admin' : 'editor' } }, { new: true });
  if (!doc) { const e = new Error('not_found'); e.status = 404; throw e; }
  return { handle: doc.handle, role: doc.role };
}
async function removeManager(handle) {
  const { PageManager } = require('../models/social.model');
  await PageManager.deleteOne({ handle: String(handle || '').replace(/^@/, '') });
  return { ok: true };
}
async function canManagePage(userId) { return isPageManager(userId); }
async function getPageSettings() {
  const { PageSettings } = require('../models/social.model');
  let doc = await PageSettings.findOne({ page: 'droboard' }).lean().catch(() => null);
  if (!doc) doc = await PageSettings.create({ page: 'droboard' });
  return { bio: doc.bio || '', blurb: doc.blurb || '', links: doc.links || [], rules: doc.rules || [] };
}
async function savePageSettings(data, actorId) {
  const { PageSettings } = require('../models/social.model');
  const patch = {};
  ['bio', 'blurb'].forEach(k => { if (data[k] !== undefined) patch[k] = String(data[k]).slice(0, 5000); });
  if (Array.isArray(data.links)) patch.links = data.links.map(String).slice(0, 30);
  if (Array.isArray(data.rules)) patch.rules = data.rules.map(String).slice(0, 50);
  patch.updatedBy = String(actorId || '');
  const doc = await PageSettings.findOneAndUpdate({ page: 'droboard' }, { $set: patch }, { upsert: true, new: true, setDefaultsOnInsert: true });
  return { bio: doc.bio || '', blurb: doc.blurb || '', links: doc.links || [], rules: doc.rules || [] };
}

module.exports = {
  POST_TYPES, createPost, listPosts, savedPosts, getPost, updatePost, deletePost,
  shape,
  toggleLike, toggleSave, toggleHide, clearSaved, votePoll, retractPollVote, voteDebate, retractDebateVote, loadOr404, canWrite,
  reactToPost, unreactPost, reactionState, sharePost,
  listManagers, addManager, updateManagerRole, removeManager, canManagePage,
  pageAccountId, isPageManager, pageManagerIds, notifyPageManagers,
  getPageSettings, savePageSettings,
};
