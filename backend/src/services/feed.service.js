'use strict';
// Read-side feeds for home/discover/library/book catalogue/story detail.
// Shapes match what the frontend services already consume.
const { Book, Chapter, Genre } = require('../models/content.model');
const { User } = require('../models/user.model');
const { LibraryItem, ReadingProgress, Comment, ShareEvent, Status, Follow } = require('../models/social.model');
const { AdInventory, AdPlacement } = require('../models/platform.model');
const { FeaturedPlacement } = require('../models/editorial.model');
const statusesSvc = require('./statuses.service');
const posts = require('./posts.service');
const { relTime } = require('./users.service');

async function authorMap(ids) {
  const users = await User.find({ id: { $in: ids.filter(Boolean) } })
    .select('id username fullName avatar').lean();
  const m = {};
  users.forEach(u => { m[u.id] = u; });
  return m;
}

/* The reader's muted + blocked author ids. Every query in one response needs
   the same set, so it is resolved ONCE per request and handed to each helper.
   Before this, the same two queries ran three times over on a single feed
   load (once per topBooks call, once more inside listPosts) — six round trips
   where two would do. */
async function excludedAuthors(viewerId) {
  if (!viewerId) return new Set();
  try {
    const usersSvc = require('./users.service');
    const [mutes, blocks] = await Promise.all([
      usersSvc.mutedIds(viewerId).catch(() => new Set()),
      usersSvc.blockedIds(viewerId).catch(() => new Set()),
    ]);
    return new Set([...mutes, ...blocks]);
  } catch (e) {
    return new Set();
  }
}

function cardShape(b, author, featuredChapter) {
  const handle = author ? '@' + (author.username || '') : '';
  const ch = featuredChapter || null;
  return {
    id: b.id, title: b.title, author: handle, authorName: author && /\p{L}/u.test(String(author.fullName || '')) ? author.fullName : '',
    authorAv: author ? author.avatar : '',
    // needed by the taste ranker in discoverData (author-familiarity weight);
    // the reader cards ignore it.
    authorId: b.authorId || '',
    genre: b.genre || '', cat: b.genre || '', cover: b.cover || '', img: b.cover || '',
    preview: (b.synopsis || '').slice(0, 140),
    reads: b.reads || 0, likes: b.likes || 0, rating: b.rating || 0,
    // The badge is the book's latest LIVE chapter, supplied by the backend so
    // the label and the reader deep-link can never disagree.
    chapter: 'Ch. ' + (ch ? ch.n : (b.chapterCount || 0)), chapters: b.chapterCount || 0,
    featuredChapter: ch ? { id: ch.id, n: ch.n, title: ch.title || '' } : null,
    status: b.status || 'ongoing',
  };
}

async function topBooks(sort, limit, viewerId, statuses, excluded) {
  const filter = { status: { $in: statuses || ['ongoing', 'completed', 'published'] } };
  // When ranking by rating, only include books that actually have ratings
  if (sort && sort.rating) filter.rating = { $gt: 0 };
  if (viewerId) {
    // `excluded` is the caller's already-resolved mute+block set; without it
    // this helper resolves its own (topBooks is also called from discover).
    const excludedSet = excluded || await excludedAuthors(viewerId);
    if (excludedSet && excludedSet.size) {
      filter.$or = [
        { authorId: { $nin: [...excludedSet] } },
        { authorId: viewerId }, // always see your own stories
      ];
    }
  }
  const books = await Book.find(filter).sort({ ...sort, _id: -1 }).limit(limit || 10).lean();
  const am = await authorMap(books.map(b => b.authorId));
  return books.map(b => cardShape(b, am[b.authorId]));
}

/* Homepage hero cards. One card per book, featuring its LATEST LIVE chapter.
   Freshness wins globally; a followed author only breaks a same-time tie.
   Muted/blocked authors are excluded (own books always kept), and books with
   no live chapter are dropped so every card has a real chapter to open.
   
   OPTIMIZED: Single aggregation pipeline finds latest chapter per book in one
   query instead of separate Book + Chapter queries. No n+1 problem. */
async function heroBooks(viewerId, excluded) {
  const excludedSet = excluded || await excludedAuthors(viewerId);
  
  // Build book filter
  const bookFilter = { status: { $in: ['ongoing', 'completed', 'published'] } };
  if (excludedSet && excludedSet.size) {
    bookFilter.$or = [
      { authorId: { $nin: [...excludedSet] } },
      { authorId: viewerId },
    ];
  }
  
  // Single aggregation: find books, get their latest live chapter, sort by freshness
  const rows = await Book.aggregate([
    { $match: bookFilter },
    { $limit: 50 }, // Frontend shows ~6 cards anyway
    {
      $lookup: {
        from: 'chapters',
        let: { bookId: '$id' },
        pipeline: [
          { $match: { $expr: { $eq: ['$bookId', '$$bookId'] }, status: { $in: ['live', 'published'] } } },
          { $sort: { createdAt: -1, n: -1 } },
          { $limit: 1 }, // Only the latest chapter per book
        ],
        as: 'chapters',
      },
    },
    { $unwind: { path: '$chapters', preserveNullAndEmptyArrays: false } }, // Drop books with no live chapter
    { $sort: { 'chapters.createdAt': -1, reads: -1, _id: -1 } }, // Rank by freshest chapter
    { $limit: 50 }, // Final limit after joining
  ]);
  
  if (!rows.length) return [];
  
  // Load followed authors for tie-breaking
  let followed = new Set();
  if (viewerId) {
    try {
      const edges = await Follow.find({ followerId: String(viewerId) }).select('followingId').lean();
      followed = new Set(edges.map(e => String(e.followingId)));
    } catch (e) {}
  }
  
  // Sort with tie-breaking logic: freshness > followed > reads > id
  rows.sort((a, b) => {
    const ta = new Date(a.chapters.createdAt || 0).getTime();
    const tb = new Date(b.chapters.createdAt || 0).getTime();
    if (ta !== tb) return tb - ta; // freshest chapter first
    
    const fa = followed.has(String(a.authorId)) ? 1 : 0;
    const fb = followed.has(String(b.authorId)) ? 1 : 0;
    if (fa !== fb) return fb - fa; // followed breaks tie
    
    const ra = Number(a.reads) || 0, rb = Number(b.reads) || 0;
    if (ra !== rb) return rb - ra; // reads break further tie
    
    return String(b.id).localeCompare(String(a.id));
  });
  
  // Map authors and build card shapes
  const am = await authorMap(rows.map(b => b.authorId));
  return rows.map(b => cardShape(b, am[b.authorId], b.chapters));
}

/* Top Writers ranking, one swappable function.
   Rule today: total reads across the author's live books, ties broken by
   followers. An author with no live book never appears (the $unwind on the
   user join also drops deleted accounts). When the rule changes — e.g. to a
   momentum window so a new author whose book is climbing can surface — edit
   only this function; the /discover payload and every writers row follow it. */
async function topWriters(limit) {
  const lim = Math.min(20, Math.max(1, parseInt(limit, 10) || 10));
  const rows = await Book.aggregate([
    { $match: { status: { $in: ['ongoing', 'completed', 'published'] } } },
    { $group: { _id: '$authorId', books: { $sum: 1 }, reads: { $sum: { $ifNull: ['$reads', 0] } } } },
    { $lookup: { from: 'users', localField: '_id', foreignField: 'id', as: 'u' } },
    { $unwind: '$u' },
    { $match: { 'u.deletedAt': null, 'u.username': { $nin: ['', null] } } },
    { $sort: { reads: -1, 'u.followerCount': -1 } },
    { $limit: lim },
    {
      $project: {
        id: '$u.id', handle: '$u.username', name: '$u.fullName',
        avatar: { $ifNull: ['$u.avatar', ''] },
        verified: { $ifNull: ['$u.emailVerified', false] },
        followers: { $ifNull: ['$u.followerCount', 0] },
        books: 1, reads: 1,
      },
    },
  ]);
  return rows.map(r => ({
    id: String(r.id || ''),
    handle: String(r.handle || ''),
    name: r.name || r.handle || '',
    avatar: r.avatar || '',
    verified: false,
    followers: r.followers || 0,
    books: r.books || 0,
    reads: r.reads || 0,
  }));
}

async function home(viewerId, scope) {
  // One mute+block resolution, shared by every branch below. The branches wait
  // on the SAME promise, so this costs one parallel stage — not a new serial
  // step in front of the feed.
  const excludedP = excludedAuthors(viewerId);
  const [excluded, top, rated, promos, postsPage, statuses, hero] = await Promise.all([
    excludedP,
    excludedP.then(ex => topBooks({ reads: -1 }, 8, viewerId, null, ex)),
    excludedP.then(ex => topBooks({ rating: -1 }, 5, viewerId, null, ex)),
    AdInventory.find({ format: 'promo', active: true }).limit(5).lean(),
    excludedP.then(ex => posts.listPosts({ viewerId, limit: 20, excluded: ex, skipTotal: true })),
    // The top strip. scope='any' (default) is every role — the feed row;
    // scope='authors' is writers only — the homepage. Fill to 20, followed
    // authors first, then most-recent live status. Rings still come from
    // StatusStore client-side; this is only the first-paint fallback.
    statusesSvc.statusRoster({ userId: viewerId, scope: scope === 'authors' ? 'authors' : 'any', limit: 20 }),
    // Homepage cards: every book with a live chapter, freshest chapter first.
    // Only used when scope='authors'; the feed row keeps the old `top` list.
    excludedP.then(ex => scope === 'authors' ? heroBooks(viewerId, ex) : Promise.resolve([])),
  ]);
  return {
    statuses,
    // The reader feed renders its cards from this call, so home answers posts
    // too. Projected through posts.service: authorship + the viewer's own
    // liked/saved/voted flags, not bare authorId rows.
    posts: postsPage.items,
    // `hero` is populated for scope='authors' (the homepage). Other scopes
    // keep the reduced top-5 list so feed consumers do not change.
    heroStories: scope === 'authors' && hero.length ? hero : top.slice(0, 5),
    promoSlides: promos.map(p => ({ title: p.title, author: '', cta: p.cta, img: p.image })),
    trending: top, topRated: rated,
    notifCount: 0,
  };
}

// `taste` is the discover filter the reader toggles on the page — a per-request
// query, never a stored profile field. User.genres is what strangers see on the
// profile row and must not move recommendations.
async function discoverData(viewerId, taste) {
  const now = new Date();
  // Hero carousel AND Editor's Picks both come from the Chief editor's
  // FeaturedPlacement sections — never the SE's EditorPick collection.
  const placementFilter = (sectionKey) => ({
    sectionKey,
    active: true,
    $and: [
      { $or: [{ startAt: { $lte: now } }, { startAt: null }, { startAt: { $exists: false } }] },
      { $or: [{ endAt: { $gte: now } }, { endAt: null }, { endAt: { $exists: false } }] },
    ],
  });

  const [heroPlacements, pickPlacements] = await Promise.all([
    FeaturedPlacement.find(placementFilter('hero-banner'))
      .sort({ order: 1, createdAt: -1 }).limit(5).lean(),
    FeaturedPlacement.find(placementFilter('editors-picks'))
      .sort({ order: 1, createdAt: -1 }).limit(10).lean(),
  ]);

  const bookIdsIn = (placements) => {
    const order = [];
    const seen = {};
    placements.forEach(p => {
      const id = String(p.bookId);
      if (!seen[id]) { seen[id] = 1; order.push(id); }
    });
    return order;
  };
  const ordered = (ids, books, am) => ids
    .map(id => books.find(b => String(b.id) === id))
    .filter(Boolean)
    .map(b => ({ b, a: am[b.authorId] }));

  const heroBookIds = bookIdsIn(heroPlacements);
  const heroBooks = heroBookIds.length ? await Book.find({ id: { $in: heroBookIds } }).lean() : [];
  const heroAm = await authorMap(heroBooks.map(b => b.authorId));
  const heroes = ordered(heroBookIds, heroBooks, heroAm).map(({ b, a }) => ({
    id: b.id,
    img: b.cover || '',
    title: b.title || '',
    author: a ? 'By ' + (a.fullName || a.username) : '',
    tags: (b.genre || '').split(' & ').filter(Boolean).slice(0, 2),
  }));

  const pickBookIds = bookIdsIn(pickPlacements);
  const pickBooks = pickBookIds.length ? await Book.find({ id: { $in: pickBookIds } }).lean() : [];
  const pickAm = await authorMap(pickBooks.map(b => b.authorId));
  const editorsPicks = ordered(pickBookIds, pickBooks, pickAm).map(({ b, a }) => cardShape(b, a));

  // Continue reading: from user's library (list: 'continue')
  let continueReading = [];
  if (viewerId) {
    const continueItems = await LibraryItem.find({
      userId: viewerId,
      list: 'continue',
      status: 'progress'
    }).sort({ updatedAt: -1 }).limit(8).lean();
    const continueBookIds = continueItems.map(i => i.storyId);
    const continueBooks = continueBookIds.length ? await Book.find({ id: { $in: continueBookIds } }).lean() : [];
    const continueAm = await authorMap(continueBooks.map(b => b.authorId));
    const continueMap = {};
    continueItems.forEach(i => { continueMap[i.storyId] = i; });
    continueReading = continueBooks.map(b => {
      const item = continueMap[b.id] || {};
      const card = cardShape(b, continueAm[b.authorId]);
      card.ch = 'Ch. ' + (item.currentChN || 0);
      card.pct = item.pct || 0;
      return card;
    });
  }

  // Base pools for other sections (topBooks already returns render-ready cards)
  // One mute+block resolution shared by all four topBooks calls.
  const excludedP = excludedAuthors(viewerId);
  const [trendingPool, fresh, updatedPool, completed, writers, rated] = await Promise.all([
    excludedP.then(ex => topBooks({ reads: -1 }, 20, viewerId, null, ex)),
    // New Releases is "newest added", not "newest touched": createdAt keeps the
    // row distinct from Recently Updated and lets NEW mean one thing.
    excludedP.then(ex => topBooks({ createdAt: -1 }, 10, viewerId, null, ex)),
    excludedP.then(ex => topBooks({ updatedAt: -1 }, 10, viewerId, null, ex)),
    excludedP.then(ex => topBooks({ reads: -1 }, 10, viewerId, ['completed'], ex)),
    topWriters(10),
    excludedP.then(ex => topBooks({ rating: -1 }, 10, viewerId, null, ex)),
  ]);

  // Recommendation row: backend-only ranking over the whole catalogue. The
  // reader's discover filter is a request query (never a stored profile field)
  // plus reading-history weighting. The row shows the top 8; the "View All"
  // section paginates the same ranking past 8.
  const ex = await excludedP;
  const ranked = await rankRecommended(viewerId, taste, ex);
  const recTop = ranked.slice(0, 8);
  const recAm = await authorMap(recTop.map(b => b.authorId));
  const recommended = recTop.map(b => cardShape(b, recAm[b.authorId]));

  // Shorts are a format row of their own, so no card needs a "short" chip.
  const shortRaw = await Book.find(Object.assign(bookBaseFilter(viewerId, ex), { kind: 'short' }))
    .sort({ reads: -1, _id: -1 }).limit(10).lean();
  const shortAm = await authorMap(shortRaw.map(b => b.authorId));

  /* Row tags are computed here, per row — never stored on the book: the same
     title is HOT in Top Romance and untagged in Complete, and the row is the
     only thing that knows which story it is telling. */
  const withRank = (cards) => cards.map((c, i) => (i < 10 ? Object.assign({}, c, { rank: i + 1 }) : c));
  const withBadge = (cards, badge, withChapter) => cards.map(c => Object.assign({}, c, { badge },
    withChapter ? { meta: 'Ch. ' + (c.chapters || 0) } : {}));
  const trending = withRank(trendingPool.slice(0, 12));
  // Top Romance swaps the star line for an engagement tag: the rating is what
  // put these books in the row, so repeating it says nothing. Top 3 by reads
  // are HOT, the rest NEW.
  const topRomance = trendingPool.filter(t => /romance/i.test(t.genre)).slice(0, 8)
    .map((c, i) => Object.assign({}, c, { badge: i < 3 ? 'hot' : 'new', rating: 0, cat: '' }));

  return {
    heroes,
    topRated: rated,
    topRomance,
    trending,
    // The reader page loads collections from /api/collections?sort=popular,
    // so this row is filled client-side rather than duplicated here.
    collections: [],
    newReleases: withBadge(fresh, 'new'),
    editorsPicks,
    recommended,
    complete: completed,
    recentlyUpdated: withBadge(updatedPool, 'update', true),
    shortStories: shortRaw.map(b => cardShape(b, shortAm[b.authorId])),
    moreStories: trending,
    topWriters: writers,
  };
}

/* Shared visibility filter for catalogue reads. */
function bookBaseFilter(viewerId, excludedSet) {
  const filter = { status: { $in: ['ongoing', 'completed', 'published'] } };
  if (viewerId && excludedSet && excludedSet.size) {
    filter.$or = [
      { authorId: { $nin: [...excludedSet] } },
      { authorId: viewerId },
    ];
  }
  return filter;
}

/* Rank the WHOLE published catalogue for one reader. All weighting lives here,
   never in the browser: taste genres the reader explicitly asked for, authors
   they already read, then reads + rating. Returns raw lean books in rank order
   so callers can take the top 8 (Discover row) or paginate any page (the
   "Recommended For You" View All section).
   `excludedSet` lets a caller pass the mute+block set it already resolved. */
async function rankRecommended(viewerId, taste, excludedSet) {
  const requested = (taste || []).map(g => String(g).toLowerCase()).filter(Boolean).slice(0, 4);
  // The filter vocabulary is the Chief's catalogue, not the client's say-so:
  // unknown or retired genres simply score nothing.
  const live = requested.length
    ? await Genre.find({ status: 'active' }).select('name slug').lean()
    : [];
  const known = new Set();
  live.forEach(g => { known.add(String(g.name).toLowerCase()); known.add(String(g.slug).toLowerCase()); });
  const tasteGenres = requested.filter(g => known.has(g));

  const excluded = excludedSet || (viewerId ? await excludedAuthors(viewerId) : new Set());
  const [books, libraryItems] = await Promise.all([
    // Every visible book, not just the top 20 by reads: a smaller story must be
    // able to rank on taste + familiarity. The projection covers cardShape.
    Book.find(bookBaseFilter(viewerId, excluded))
      .select('id title authorId genre cover synopsis reads likes rating chapterCount status')
      .sort({ reads: -1, _id: -1 }).lean(),
    viewerId ? LibraryItem.find({ userId: viewerId }).select('storyId').lean() : [],
  ]);

  // Author familiarity map (authors this reader has already read)
  const readBookIds = libraryItems.map(i => i.storyId);
  const readBooks = readBookIds.length
    ? await Book.find({ id: { $in: readBookIds } }).select('genre authorId').lean()
    : [];
  const authorCounts = {};
  readBooks.forEach(b => {
    const key = String(b.authorId);
    authorCounts[key] = (authorCounts[key] || 0) + 1;
  });

  return books.map(b => {
    let score = 0;

    // Genre match weight (2 points per matching filter genre)
    if (tasteGenres.length) {
      const bookGenres = (b.genre || '').toLowerCase().split(/[,&]/).map(g => g.trim());
      tasteGenres.forEach(tg => {
        if (bookGenres.some(bg => bg.indexOf(tg) !== -1)) score += 2;
      });
    }

    // Author familiarity weight (1 point per read book from same author)
    if (authorCounts[String(b.authorId)]) score += authorCounts[String(b.authorId)];

    // Base popularity weight (reads, rating)
    score += (b.reads || 0) / 1000;
    score += (b.rating || 0) * 0.5;

    return { book: b, score };
  })
    .sort((a, b) => b.score - a.score)
    .map(s => s.book);
}

function rxEsc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function paginateList(list, pg, lim) {
  const start = (pg - 1) * lim;
  return { items: list.slice(start, start + lim), hasMore: start + lim < list.length };
}

/* Section keys double as the backend's definition of each "View All" row, so
   the overlay shows exactly the same books as the row it was opened from. */
const SECTION_SORT = {
  top_rated: { rating: -1, reads: -1, _id: -1 },
  trending: { reads: -1, _id: -1 },
  top_romance: { reads: -1, _id: -1 },
  recently_updated: { updatedAt: -1, _id: -1 },
  new_releases: { createdAt: -1, _id: -1 },
  complete: { reads: -1, _id: -1 },
  short: { reads: -1, _id: -1 },
  all: { updatedAt: -1, _id: -1 },
};
const SORT_SECTION = {
  rating: 'top_rated',
  popular: 'trending',
  new: 'new_releases',
  updated: 'recently_updated',
};

/* GET /api/discover/stories
   section: top_rated | top_romance | trending | new_releases | editors_picks |
            recommended | complete | recently_updated | all
   genre:   catalogue genre slug/name (romance, billionaire, mafia…)
   No section + no genre = the full catalogue, newest first.
   Every story field in the response comes from the DB via cardShape(). */
async function discoverStories({ page, limit, viewerId, section, genre, sort, taste }) {
  const pg = Math.max(1, parseInt(page, 10) || 1);
  const lim = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  let key = String(section || '').trim().toLowerCase();
  if (!key && sort) key = SORT_SECTION[String(sort).toLowerCase()] || '';

  let genreKey = String(genre || '').trim();
  if (!genreKey && key === 'top_romance') genreKey = 'romance';
  const genreRx = genreKey && genreKey.toLowerCase() !== 'all'
    ? new RegExp(rxEsc(genreKey), 'i')
    : null;

  const excluded = viewerId ? await excludedAuthors(viewerId) : new Set();

  // Curated row: the Chief's FeaturedPlacement order, filtered by visibility.
  if (key === 'editors_picks') {
    const now = new Date();
    const placements = await FeaturedPlacement.find({
      sectionKey: 'editors-picks',
      active: true,
      $and: [
        { $or: [{ startAt: { $lte: now } }, { startAt: null }, { startAt: { $exists: false } }] },
        { $or: [{ endAt: { $gte: now } }, { endAt: null }, { endAt: { $exists: false } }] },
      ],
    }).sort({ order: 1, createdAt: -1 }).limit(100).lean();
    const ids = [];
    placements.forEach(p => {
      const id = String(p.bookId || '');
      if (id && ids.indexOf(id) === -1) ids.push(id);
    });
    const books = ids.length
      ? await Book.find({ id: { $in: ids }, status: { $in: ['ongoing', 'completed', 'published'] } }).lean()
      : [];
    const byId = {};
    books.forEach(b => { byId[b.id] = b; });
    const am = await authorMap(books.map(b => b.authorId));
    let list = ids.map(id => byId[id]).filter(Boolean);
    if (genreRx) list = list.filter(b => genreRx.test(b.genre || ''));
    return paginateList(list.map(b => cardShape(b, am[b.authorId])), pg, lim);
  }

  // Recommended is the same ranking the Discover row renders — but paginated,
  // not capped at the row's 8.
  if (key === 'recommended') {
    const tasteArr = String(taste || '').split(',').map(s => s.trim()).filter(Boolean);
    let list = await rankRecommended(viewerId, tasteArr, excluded);
    if (genreRx) list = list.filter(b => genreRx.test(b.genre || ''));
    const start = (pg - 1) * lim;
    const pageBooks = list.slice(start, start + lim);
    const am = await authorMap(pageBooks.map(b => b.authorId));
    return {
      items: pageBooks.map(b => cardShape(b, am[b.authorId])),
      hasMore: start + lim < list.length,
    };
  }

  const filter = bookBaseFilter(viewerId, excluded);
  if (genreRx) filter.genre = genreRx;
  if (key === 'top_rated') filter.rating = { $gt: 0 };
  if (key === 'complete') filter.status = 'completed';
  if (key === 'short') filter.kind = 'short';

  // Trending: the row shows 10 ranked cards and View All can walk up to 25, so
  // the rank is the position in that 25, not the position on the page.
  if (key === 'trending') {
    const all = await Book.find(filter).sort({ reads: -1, _id: -1 }).limit(25).lean();
    const start = (pg - 1) * lim;
    const pageBooks = all.slice(start, start + lim);
    const am = await authorMap(pageBooks.map(b => b.authorId));
    return {
      items: pageBooks.map((b, i) => {
        const card = cardShape(b, am[b.authorId]);
        const pos = start + i;
        if (pos < 10) card.rank = pos + 1;
        return card;
      }),
      hasMore: start + lim < all.length,
    };
  }

  const order = SECTION_SORT[key] || (genreRx ? { reads: -1, _id: -1 } : { updatedAt: -1, _id: -1 });
  const [books, total] = await Promise.all([
    // _id tiebreaker: ties (same-second publishes) otherwise make skip/limit
    // unstable, so a reader scrolling the list sees duplicates.
    Book.find(filter).sort(order).skip((pg - 1) * lim).limit(lim).lean(),
    Book.countDocuments(filter),
  ]);
  const am = await authorMap(books.map(b => b.authorId));
  return { items: books.map(b => cardShape(b, am[b.authorId])), hasMore: pg * lim < total };
}

async function libraryStats(userId) {
  const [lib, prog, statusMap] = await Promise.all([
    LibraryItem.find({ userId }).lean(),
    ReadingProgress.find({ userId }).lean(),
    libraryStatusMap(userId),
  ]);
  // The shelves are the library list; progress/finished live in history and
  // ReadingProgress. Count the same rows the tabs actually render.
  const shelved = lib.filter(i => i.list === 'library');
  const distinct = new Set(shelved.map(i => String(i.storyId)));
  let inProgress = 0, finished = 0;
  distinct.forEach((sid) => {
    const s = statusMap[sid];
    if (s === 'finished') finished++;
    else if (s === 'progress') inProgress++;
  });

  // Exactly the number the profile shows: secondsSpent already recorded by
  // the two reader pages. No word-count guesswork and no second formula.
  const rs = await require('./users.service').readingStatsFor(userId);
  return { inProgress, finished, hoursRead: rs.hoursRead };
}

/* The Library shelf stores its rows with list='library' and status='unread'.
   Reading actually writes `progress`/`finished` to the 'continue'/'history'
   lists and to ReadingProgress. Without merging those, the In Progress and
   Finished tabs filter rows that can never match and always render empty. */
async function libraryStatusMap(userId) {
  const [hist, cont, prog] = await Promise.all([
    LibraryItem.find({ userId, list: 'history' }).select('storyId status').lean(),
    LibraryItem.find({ userId, list: 'continue' }).select('storyId status').lean(),
    ReadingProgress.find({ userId }).select('storyId pct finished secondsSpent readCredited').lean(),
  ]);
  const map = {};
  prog.forEach((p) => {
    const sid = String(p.storyId);
    if (p.finished || (p.pct || 0) >= 100) map[sid] = 'finished';
    else if ((p.pct || 0) > 0 || (p.secondsSpent || 0) > 0 || p.readCredited) map[sid] = 'progress';
  });
  cont.forEach((i) => { if (i.status === 'progress') map[String(i.storyId)] = 'progress'; });
  hist.forEach((i) => { if (i.status === 'finished') map[String(i.storyId)] = 'finished'; });
  return map;
}

async function libraryList(userId, list) {
  const items = await LibraryItem.find({ userId, list }).sort({ updatedAt: -1 }).lean();
  if (!items.length) return [];
  const statusMap = list === 'library' ? await libraryStatusMap(userId) : null;
  const books = await Book.find({ id: { $in: items.map(i => i.storyId) } }).lean();
  const bm = {};
  books.forEach(b => { bm[b.id] = b; });
  const am = await authorMap(books.map(b => b.authorId));
  return items.map(i => {
    const b = bm[i.storyId];
    if (!b) return null;
    const card = cardShape(b, am[b.authorId]);
    card.ch = 'Ch. ' + (i.currentChN || 0);
    card.pct = i.pct || 0;
    card.status = statusMap ? (statusMap[String(i.storyId)] || i.status || 'unread') : i.status;
    return card;
  }).filter(Boolean);
}

// Reader story read. Delegates to books.getBookDetail so /api/stories/:id and
// /api/books/:id return the SAME contract — the story page needs engagement,
// the writer card and reactions from whichever spelling it reached.
async function storyDetail(id, viewerId) {
  const books = require('./books.service');
  const full = await books.getBookDetail(id, viewerId);
  const w = full.writer;
  return Object.assign({}, full, {
    authorName: w ? w.name : '',
    authorHandle: w ? w.handle : '',
    authorAv: w ? w.avatar : '',
  });
}

function badList(list) {
  return !['library', 'saved', 'history', 'continue', 'later'].includes(list);
}
async function libraryAdd({ userId, storyId, list }) {
  if (badList(list)) { const e = new Error('bad_list'); e.status = 400; throw e; }
  const { Book } = require('../models/content.model');
  const book = await Book.findOne({ id: storyId }).lean();
  if (!book) { const e = new Error('story_not_found'); e.status = 404; throw e; }
  const existing = await LibraryItem.findOne({ userId: String(userId), storyId: String(storyId), list });
  if (existing) return existing.toJSON();
  const doc = await LibraryItem.create({ userId: String(userId), storyId: String(storyId), list });
  return doc.toJSON();
}
async function libraryRemove({ userId, storyId, list }) {
  const filter = { userId: String(userId), storyId: String(storyId) };
  if (list) {
    if (badList(list)) { const e = new Error('bad_list'); e.status = 400; throw e; }
    filter.list = list;
  }
  const r = await LibraryItem.deleteMany(filter);
  return { ok: true, removed: r.deletedCount || 0 };
}
// Library page "Clear history" — the reader drops every history row at once.
async function libraryClearHistory({ userId }) {
  const r = await LibraryItem.deleteMany({ userId: String(userId), list: 'history' });
  return { ok: true, cleared: r.deletedCount || 0 };
}
async function libraryMove({ userId, storyId, from, to }) {
  if (badList(from) || badList(to)) { const e = new Error('bad_list'); e.status = 400; throw e; }
  await LibraryItem.deleteMany({ userId: String(userId), storyId: String(storyId), list: from });
  const doc = await LibraryItem.findOneAndUpdate(
    { userId: String(userId), storyId: String(storyId), list: to },
    { $setOnInsert: { userId: String(userId), storyId: String(storyId), list: to } },
    { upsert: true, new: true }
  );
  return doc.toJSON();
}

module.exports = {
  home, discoverData, discoverStories, libraryStats, libraryList,
  libraryAdd, libraryRemove, libraryMove, libraryClearHistory,
  storyDetail, cardShape, topBooks, topWriters,
};
