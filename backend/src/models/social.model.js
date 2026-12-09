/**
 * models/social.model.js — posts, comments, discussions, collections,
 * library, follows, notifications, statuses, messaging, referrals, reading.
 */
const mongoose = require('mongoose');

const postSchema = new mongoose.Schema({
  authorId: { type: String, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['announcement', 'post', 'debate', 'shoutout', 'repost', 'poll', 'forum-poll', 'ama', 'review', 'recommendation', 'quote', 'chapter-drop'], required: true, index: true },
  title: { type: String, default: '' },
  text: { type: String, default: '' },
  note: { type: String, default: '' },
  heading: { type: String, default: '' }, // text posts: optional bold heading (post-card)
  image: { type: String, default: '' }, // upload or URL (post + announcement)
  pinned: { type: Boolean, default: false, index: true },
  // Which PAGE this post belongs to ('' = the general feed). The official
  // Droboard page owns its own posts, so its feed never shows the whole
  // platform's posts.
  page: { type: String, default: '', index: true },
  // For page posts: the staff member who published it (the author is @droboard).
  postedBy: { type: String, default: null, ref: 'User' },
  likesCount: { type: Number, default: 0 },
  likedBy: [{ type: String, ref: 'User' }],
  commentsCount: { type: Number, default: 0 },
  savedBy: [{ type: String, ref: 'User' }],
  // "See less of this" — the reader's own hide list. A post the reader hid
  // is dropped from their feed; the post itself stays for everyone else.
  hiddenBy: [{ type: String, ref: 'User' }],
  reactions: { type: Map, of: Number, default: {} }, // rid -> count (per-user state in Reaction)
  sharesCount: { type: Number, default: 0 },
  sharesByChannel: { type: Map, of: Number, default: {} }, // channel -> count
  // One record per voter, with the choice they made: the same user cannot vote
  // twice, and a retract knows which option/side to decrement. The counts stay
  // denormalized on the options for cheap reads.
  poll: { q: String, opts: [{ t: String, v: { type: Number, default: 0 } }], total: { type: Number, default: 0 }, votes: [{ user: { type: String, ref: 'User' }, opt: Number }] },
  // debate posts (feed/profile/droboard composers): droboard sends {motion},
  // feed sends {question,prompt,forText,againstText} — both stored; renderer
  // reads motion||question and forText/againstText defaults in post-card.
  debateData: { motion: String, question: String, prompt: String, forText: String, againstText: String, forV: { type: Number, default: 0 }, agV: { type: Number, default: 0 }, votes: [{ user: { type: String, ref: 'User' }, side: { type: String, enum: ['for', 'against'] } }] },
  shoutout: {
    userId: { type: String, ref: 'User' }, id: String, name: String, avatar: String,
    handle: String, tagline: String, role: String, stats: { type: mongoose.Schema.Types.Mixed, default: null },
    readingHours: Number, chaptersRead: Number, streak: Number, following: Boolean,
  },
  // quote posts (feed composer): quote + caption + bg hints (post-card styles)
  quote: { type: String, default: '' },
  caption: { type: String, default: '' },
  quoteBg: { type: String, default: '' },
  quoteBgCss: { type: String, default: '' },
  // author rank pill (post-card.js renders post.rank). Free label like
  // "#1 This Week"; empty means no pill. Server-owned, never a client counter.
  rank: { type: String, default: '' },
  // repost (quote-share) cards embed the source post they're resharing.
  // post-card.js:403 reads post.original; without it a repost renders blank.
  // `time` is a pre-rendered relative label (the source may be on another
  // board), so it is stored as a string, not a Date.
  original: {
    id: String, bookId: String, storyId: String, postId: String,
    // Where the repost came from — the card uses these to lead back.
    kind: String, url: String, collectionId: String, boardId: String,
    chapterId: String, chapterN: String, reader: String,
    link: String, name: String, avatar: String, time: String, text: String, cover: String, title: String,
  },
  // chapter-drop posts (feed composer): dropped-chapter story card
  chapterRef: { id: String, title: String, author: String, cover: String, ch: String, cat: String },
  storyRef: { id: String, title: String, cat: String, writer: String, cover: String },
  // review posts: star score + review body (post-card renders both)
  score: { type: Number, default: 0 },
  reviewText: { type: String, default: '' },
  amaData: { isLive: Boolean, viewers: Number, title: String, meta: String },
  // moderation (super-admin all-posts console; default keeps reader API unchanged)
  status: { type: String, enum: ['published', 'flagged', 'under-review', 'removed'], default: 'published', index: true },
}, { timestamps: true });
postSchema.index({ authorId: 1, createdAt: -1 });
postSchema.index({ type: 1, createdAt: -1 });
// The library page's Saved tab reads "posts this reader saved", which is an
// array match sorted by time — without this it collection-scans.
postSchema.index({ savedBy: 1, createdAt: -1 });
// The feed's main read: Post.find(filter).sort({ pinned: -1, createdAt: -1 }).
// No index matched that sort, so Mongo collection-scanned the whole posts
// collection and sorted it in memory on every feed load. This is the index the
// feed actually needs.
postSchema.index({ pinned: -1, createdAt: -1 });
// "See less of this": Post.find({ hiddenBy: viewerId }) ran unindexed, so it
// scanned every post on every feed load for a signed-in reader.
postSchema.index({ hiddenBy: 1 });

const commentSchema = new mongoose.Schema({
  authorId: { type: String, ref: 'User', required: true, index: true },
  // When a page manager comments as @droboard, authorId is the page account so
  // the card reads @droboard; postedBy keeps the real human for the audit trail.
  postedBy: { type: String, ref: 'User', default: null, index: true },
  scope: { type: String, enum: ['story', 'chapter', 'post', 'discussion'], required: true },
  storyId: { type: String, ref: 'Book', index: true },
  chapterId: { type: String, ref: 'Chapter', index: true },
  postId: { type: String, ref: 'Post', index: true },
  discussionId: { type: String, ref: 'Discussion', default: null, index: true }, // scope=discussion target
  parentId: { type: String, ref: 'Comment', default: null, index: true },
  text: { type: String, required: true },
  likes: { type: Number, default: 0 },
  likedBy: [{ type: String, ref: 'User' }],
  reactions: { type: Map, of: Number, default: {} }, // rid -> count (per-user state in Reaction)
  team: { type: String, default: null },
  edited: { type: Boolean, default: false },
  repliesCount: { type: Number, default: 0 },
}, { timestamps: true });
commentSchema.index({ postId: 1, createdAt: -1 });
commentSchema.index({ chapterId: 1, createdAt: -1 });
// A thread page reads Comment.find({ scope, discussionId }).sort({ createdAt: -1 })
// and the reply batch reads Comment.find({ parentId: { $in } }).sort({ createdAt: 1 }).
// Both sorts were in-memory because only the single-column field index existed.
commentSchema.index({ discussionId: 1, createdAt: -1 });
commentSchema.index({ parentId: 1, createdAt: 1 });

const discussionSchema = new mongoose.Schema({
  genreId: { type: String, ref: 'Genre', required: true, index: true },
  authorId: { type: String, ref: 'User', required: true },
  // When a page manager posts a thread as @droboard, authorId is the page
  // account so the card reads @droboard; postedBy keeps the real human.
  postedBy: { type: String, ref: 'User', default: null, index: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  tag: { type: String, enum: ['discussion', 'recommendation', 'theory', 'question', 'controversial'], default: 'discussion', index: true },
  media: { type: String, default: '' },
  trope: { type: String, default: '' }, // genre-hub composer: optional trope
  story: { type: mongoose.Schema.Types.Mixed, default: null }, // genre-hub composer: optional linked story {id,title,writer,cover,cat}
  score: { type: Number, default: 0 },
  hot: { type: Boolean, default: false, index: true },
  // community-card flags the demo row renders (genre-card.js:362,364):
  // badge/badgeClass = "Top"/"Author" pill; controversy (0-100) drives the
  // ⚡ Controversial flag at >= 50. Feed never shows them until stored here.
  badge: { type: String, default: '' },
  badgeClass: { type: String, default: '' }, // 'author' → accent pill, else default
  controversy: { type: Number, default: 0 },
  likes: { type: Number, default: 0 }, // sum of reactions — kept in step on every reaction write
  likedBy: [{ type: String, ref: 'User' }], // legacy simple like toggle
  reactions: { type: Map, of: Number, default: {} }, // rid -> count (per-user state in Reaction)
  commentsCount: { type: Number, default: 0 },
  sharesCount: { type: Number, default: 0 },
  sharesByChannel: { type: Map, of: Number, default: {} },
  // The hub's sticky house-rules card (discussion-service.js renders a
  // title+body-only OP when this is set) — a demo field, so a real column.
  pinned: { type: Boolean, default: false },
}, { timestamps: true });
// The reader feed's "Trending in hubs" row sorts by
// { hot: -1, score: -1, likes: -1, createdAt: -1 } with NO genre filter, so a
// { genreId, createdAt } index never applied to it — this is the one that does.
discussionSchema.index({ hot: -1, score: -1, likes: -1, createdAt: -1 });

const collectionSchema = new mongoose.Schema({
  ownerId: { type: String, ref: 'User', required: true, index: true },
  title: { type: String, required: true, index: 'text' },
  sub: { type: String, default: '' },
  about: { type: String, default: '' },
  cover: { type: String, default: '' },
  icon: { type: String, default: '' }, // collection icon for save-modal display
  privacy: { type: String, enum: ['public', 'private', 'followers'], default: 'public', index: true },
  stories: [{ type: String, ref: 'Book' }],
  storiesCount: { type: Number, default: 0 },
  followers: { type: Number, default: 0 },
  visits: { type: Number, default: 0 },
  sharesCount: { type: Number, default: 0 },
  sharesByChannel: { type: Map, of: Number, default: {} }, // channel -> count
  genres: { type: [String], default: [] },
}, { timestamps: true });

// Follows on collections (separate from user Follow: collectionId refs Collection.id).
const collectionFollowSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  collectionId: { type: String, ref: 'Collection', required: true, index: true },
}, { timestamps: true });
collectionFollowSchema.index({ userId: 1, collectionId: 1 }, { unique: true });

const libraryItemSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  storyId: { type: String, ref: 'Book', required: true, index: true },
  list: { type: String, enum: ['library', 'saved', 'history', 'continue', 'later'], required: true, index: true },
  status: { type: String, enum: ['progress', 'finished', 'unread', 'saved'], default: 'unread', index: true },
  currentChN: { type: Number, default: 0 },
  pct: { type: Number, default: 0, min: 0, max: 100 },
}, { timestamps: true });
libraryItemSchema.index({ userId: 1, storyId: 1, list: 1 }, { unique: true });
// The library page lists by (userId, list) — "Continue reading", "Saved",
// "History". In the unique index above `list` is the THIRD key, so it could
// not be used as a filter after the userId+storyId equality.
libraryItemSchema.index({ userId: 1, list: 1 });

const followSchema = new mongoose.Schema({
  followerId: { type: String, ref: 'User', required: true, index: true },
  followingId: { type: String, ref: 'User', required: true, index: true },
}, { timestamps: true });
followSchema.index({ followerId: 1, followingId: 1 }, { unique: true });

const blockSchema = new mongoose.Schema({
  blockerId: { type: String, ref: 'User', required: true, index: true },
  blockedId: { type: String, ref: 'User', required: true, index: true },
}, { timestamps: true });
blockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });

const muteSchema = new mongoose.Schema({
  muterId: { type: String, ref: 'User', required: true, index: true },
  mutedId: { type: String, ref: 'User', required: true, index: true },
}, { timestamps: true });
muteSchema.index({ muterId: 1, mutedId: 1 }, { unique: true });

const notificationSchema = new mongoose.Schema({
  recipientId: { type: String, ref: 'User', required: true, index: true },
  actorId: { type: String, ref: 'User' },
  type: { type: String, required: true, index: true }, // like|chapter|reply|mention|coins|follow|contract|tip|payout|security…
  title: { type: String, required: true },
  desc: { type: String, default: '' },
  link: { type: String, default: '' },
  thumb: { type: String, default: '' },
  unread: { type: Boolean, default: true, index: true },
  // Renderer contract: kind/cat/audience drive which card, filter chip and role tab
  // a row lands in; key is the idempotency handle the server cron dedupes on;
  // payload carries the rich milestone/digest fields (metrics, chips, icon, …).
  key: { type: String, index: true },
  cat: { type: String },
  kind: { type: String },
  audience: { type: String },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });
notificationSchema.index({ recipientId: 1, unread: 1, createdAt: -1 });

const statusSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  bg: { type: String, required: true },
  quote: { type: String, default: '' },
  caption: { type: String, default: '' },
  likes: { type: Number, default: 0 },
  likedBy: [{ type: String, ref: 'User' }],
  viewedBy: [{ type: String, ref: 'User' }], // per-viewer read tracking (story ring)
  // Append-only view log behind the owner's "seen by" list. `user` is the
  // account id, `anon` the persistent guest id (localStorage) for signed-out
  // viewers; one record per viewer, capped so a viral story stays small.
  viewerRecords: [{
    user: { type: String, default: '' },
    anon: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  }],
  isLive: { type: Boolean, default: false },
  viewed: { type: Boolean, default: false },
  // Linked story chip on the slide ("Read ›"). Optional; only the id is
  // required to render it, cover is a validated delivery URL.
  storyRef: {
    id: { type: String, default: '' },
    title: { type: String, default: '' },
    author: { type: String, default: '' },
    cover: { type: String, default: '' },
  },
  // Rich share cards (Reader League rank / collection) render their own
  // dedicated layout in the status viewer instead of the generic book slide.
  kind: { type: String, default: '' },      // 'league' | 'collection' | ''
  card: { type: mongoose.Schema.Types.Mixed, default: null }, // card-specific data
  // no index here: the TTL index below is the only one this field gets
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
// No TTL index on purpose: an expired status is ARCHIVED, not deleted — it
// stays in the DB so the owner's "seen by" list survives. Every feed/ring read
// already hides it via expiresAt > now. The digest sends the one-time recap.
statusSchema.index({ userId: 1, createdAt: -1 });

const conversationSchema = new mongoose.Schema({
  participants: [{ type: String, ref: 'User', index: true }],
  preview: { type: String, default: '' },
  unreadBy: [{ type: String, ref: 'User' }],
  // Senior-editor inbox controls (persisted; previously write-only in memory).
  flagged: { type: Boolean, default: false },
  status: { type: String, enum: ['open', 'closed'], default: 'open' },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

const messageSchema = new mongoose.Schema({
  conversationId: { type: String, ref: 'Conversation', required: true, index: true },
  senderId: { type: String, ref: 'User', required: true, index: true },
  fromRole: { type: String, enum: ['author', 'editor', 'admin', 'user'], default: 'user' },
  text: { type: String, default: '' },
  image: { type: String, default: '' },
  edited: { type: Boolean, default: false },
  read: { type: Boolean, default: false },
  replyTo: { type: String, ref: 'Message', default: null },
}, { timestamps: true });
messageSchema.index({ conversationId: 1, createdAt: 1 });

// Referrals: inviter-only staged rewards (+3 on signup, +2 at 30-min read
// within 7 days). One doc per (inviter, invitee); code is the inviter's
// reusable User.referralCode (NOT unique here — many invitees share it).
const referralSchema = new mongoose.Schema({
  code: { type: String, required: true, index: true },
  ownerId: { type: String, ref: 'User', required: true, index: true }, // referrer
  referredUserId: { type: String, ref: 'User', default: null },
  referredHandle: { type: String, default: '' },
  status: { type: String, enum: ['invited', 'joined'], default: 'invited', index: true },
  signupRewarded: { type: Boolean, default: false }, // +3 done
  readRewarded: { type: Boolean, default: false }, // +2 done
  earnedCoins: { type: Number, default: 0 },
}, { timestamps: true });
referralSchema.index({ ownerId: 1, referredUserId: 1 }, { unique: true, sparse: true });
// One friend can only ever belong to one inviter. The app-level guard in
// referrals.service is the primary check; this index makes it impossible to
// double-credit the same invitee to two accounts.
referralSchema.index({ referredUserId: 1 }, { unique: true, partialFilterExpression: { referredUserId: { $type: 'string' } } });

// Per-chapter reading progress + sessions (powers subscriptions + streaks).
// secondsSpent backs the subscription rule: a chapter counts as "read" for
// pool distribution only when a premium subscriber spends >= 180s on it.
const readingProgressSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  storyId: { type: String, ref: 'Book', required: true, index: true },
  chapterId: { type: String, ref: 'Chapter', index: true },
  pct: { type: Number, default: 0, min: 0, max: 100 },
  finished: { type: Boolean, default: false, index: true },
  // True once this reader's first open of the chapter has been credited to
  // Chapter.views / Book.reads. Guarantees one read per reader per chapter.
  readCredited: { type: Boolean, default: false },
  // Last time this reader's open earned a real view for the chapter. The
  // credit window (env.readerViewCreditWindowMs) decides when another open
  // counts again; legacy rows fall back to their last read time.
  viewCreditedAt: { type: Date, default: null },
  wordsRead: { type: Number, default: 0 },
  secondsSpent: { type: Number, default: 0, min: 0 }, // accumulated read time
  lastReadAt: { type: Date, default: Date.now, index: true },
}, { timestamps: true });
readingProgressSchema.index({ userId: 1, storyId: 1, chapterId: 1 }, { unique: true });

// Per-user reaction state (picker shows one active rid per user per target).
// Denormalized counts live on Post.reactions / Comment.reactions maps.
const reactionSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  targetType: { type: String, required: true, index: true }, // like|chapter|reply|mention|coins|follow|contract|tip|payout|security.
  targetId: { type: String, required: true, index: true },
  rid: { type: String, required: true },
}, { timestamps: true });
reactionSchema.index({ userId: 1, targetType: 1, targetId: 1 }, { unique: true });
// Target-first index so the counts aggregate ($match + $group by rid) is an
// index-only scan even on posts with thousands of reactors.
reactionSchema.index({ targetType: 1, targetId: 1, rid: 1 });

// Per-user share log (powers Sharers segment + share analytics).
// Counters stay denormalized on Post/Collection; this is the per-user trail.
const shareEventSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  targetType: { type: String, enum: ['post', 'discussion', 'comment', 'collection', 'story'], required: true, index: true },
  targetId: { type: String, required: true, index: true },
  channel: { type: String, default: '' },
}, { timestamps: { createdAt: true, updatedAt: false } });
shareEventSchema.index({ userId: 1, targetType: 1, targetId: 1 }, { unique: true });


// Per-user content impressions ("which posts did this reader see").
// One row per user+target+day with a repeat count — deduped daily so a
// scroll-past and a re-open both count once per view event.
const contentImpressionSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  targetType: { type: String, enum: ['post', 'discussion', 'story'], required: true, index: true },
  targetId: { type: String, required: true, index: true },
  day: { type: String, required: true }, // YYYY-MM-DD UTC
  count: { type: Number, default: 1 },
}, { timestamps: { createdAt: true, updatedAt: false } });
contentImpressionSchema.index({ userId: 1, targetType: 1, targetId: 1, day: 1 }, { unique: true });
contentImpressionSchema.index({ userId: 1, createdAt: -1 });

// Per-book star rating (rate-modal: stars + optional text + spoiler flag).
// One row per user per book; Book.rating/ratingCount are the denormalized avg.
const bookRatingSchema = new mongoose.Schema({
  bookId: { type: String, ref: 'Book', required: true, index: true },
  userId: { type: String, ref: 'User', required: true },
  stars: { type: Number, min: 1, max: 5, required: true },
  text: { type: String, default: '' },
  spoiler: { type: Boolean, default: false },
  // Denormalized "helpful" tally so the reviews list sorts without scanning
  // RatingHelpful per row. Kept in step by ratings.service.setHelpful.
  helpfulCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true });
bookRatingSchema.index({ bookId: 1, userId: 1 }, { unique: true });

// One "helpful" mark per (rating, user) — the reviews list's vote ledger.
// Deleting a mark never loses history; helpfulCount is reconciled by the write.
const ratingHelpfulSchema = new mongoose.Schema({
  ratingId: { type: String, ref: 'BookRating', required: true, index: true },
  userId: { type: String, ref: 'User', required: true },
}, { timestamps: true });
ratingHelpfulSchema.index({ ratingId: 1, userId: 1 }, { unique: true });

// Surface analytics hits (insights-service.js / shared/insights-tracker.js):
// hub|droboard|profile|collection per target, one row per (surface, target,
// day, user) so charts can bucket by day. Anonymous hits have userId null.
const insightHitSchema = new mongoose.Schema({
  surface: { type: String, required: true, index: true }, // hub|droboard|profile|collection
  targetId: { type: String, default: '', index: true },
  userId: { type: String, ref: 'User', default: null, index: true },
  country: { type: String, default: '' },
  // Hits per country inside the row — `country` alone only keeps the last
  // one, so a reader whose edge geo changes mid-day would lose the mix.
  countries: { type: Map, of: Number, default: {} },
  day: { type: String, required: true }, // YYYY-MM-DD (UTC)
  count: { type: Number, default: 0 },
  // Hits per UTC hour inside the day — the "Today" chart buckets in 4h
  // slices, which a day-level count alone cannot fill.
  hours: { type: Map, of: Number, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false } });
insightHitSchema.index({ surface: 1, targetId: 1, day: 1, userId: 1 }, { unique: true });

// Unique page visits (tracking.service.touchUnique). One row per visitor per
// surface+target, so "the same reader reloading the page" cannot inflate the
// counter: a hit only counts again once UNIQUE_WINDOW_MS has passed since
// lastSeenAt. `days` keeps the counted visits per UTC day, which is what lets
// a period window slice one row into today / 7d / month buckets.
// visitorKey = 'u:'+userId when signed in, 'd:'+deviceId when anonymous —
// a hit with neither has no way to tell two people apart, so it stays in
// InsightHit only.
const insightVisitorSchema = new mongoose.Schema({
  surface: { type: String, required: true }, // hub|droboard|profile|collection
  targetId: { type: String, default: '' },
  visitorKey: { type: String, required: true },
  lastSeenAt: { type: Date, required: true },
  visits: { type: Number, default: 0 },
  days: { type: Map, of: Number, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false } });
insightVisitorSchema.index({ surface: 1, targetId: 1, visitorKey: 1 }, { unique: true });

// Debate argument rows (debate-args.js). Each row is one argument posted under
// a `for` or `against` side of a debate Post; replies share the parent's side.
// `votedBy` maps userId -> 'up' | 'down'; `up`/`down` are the tallies the card
// renders. Author must have picked a side on the parent Post.debateData before
// posting (enforced in debate-args.service).
const debateArgSchema = new mongoose.Schema({
  postId: { type: String, ref: 'Post', required: true, index: true },
  authorId: { type: String, ref: 'User', required: true, index: true },
  parentId: { type: String, ref: 'DebateArg', default: null, index: true },
  side: { type: String, enum: ['for', 'against'], required: true },
  text: { type: String, required: true, maxlength: 2000 },
  up: { type: Number, default: 0 },
  down: { type: Number, default: 0 },
  votedBy: { type: Map, of: String, default: {} },
  repliesCount: { type: Number, default: 0 },
  edited: { type: Boolean, default: false },
}, { timestamps: true });
debateArgSchema.index({ postId: 1, parentId: 1, createdAt: 1 });
debateArgSchema.index({ postId: 1, side: 1, up: -1 });

// The official @droboard page has its own manager roster. Only these users
// (plus admins) may publish to /api/posts with page:'droboard'. `editor` may
// post; `admin` may also add/remove managers and edit page info.
const pageManagerSchema = new mongoose.Schema({
  handle: { type: String, required: true, lowercase: true, trim: true, unique: true, index: true },
  userId: { type: String, default: null, ref: 'User' },
  role: { type: String, enum: ['admin', 'editor'], default: 'editor' },
  addedBy: { type: String, default: null, ref: 'User' },
}, { timestamps: true });

// Editable page copy (bio / links / rules). One row, keyed by `page`.
const pageSettingsSchema = new mongoose.Schema({
  page: { type: String, required: true, unique: true, default: 'droboard' },
  bio: { type: String, default: '' },
  blurb: { type: String, default: '' },
  links: { type: [String], default: [] },
  rules: { type: [String], default: [] },
  updatedBy: { type: String, default: null, ref: 'User' },
}, { timestamps: true });

module.exports = {
  Post: mongoose.model('Post', postSchema),
  Comment: mongoose.model('Comment', commentSchema),
  Discussion: mongoose.model('Discussion', discussionSchema),
  Collection: mongoose.model('Collection', collectionSchema),
  CollectionFollow: mongoose.model('CollectionFollow', collectionFollowSchema),
  LibraryItem: mongoose.model('LibraryItem', libraryItemSchema),
  Follow: mongoose.model('Follow', followSchema),
  Block: mongoose.model('Block', blockSchema),
  Mute: mongoose.model('Mute', muteSchema),
  Notification: mongoose.model('Notification', notificationSchema),
  Status: mongoose.model('Status', statusSchema),
  Conversation: mongoose.model('Conversation', conversationSchema),
  Message: mongoose.model('Message', messageSchema),
  Referral: mongoose.model('Referral', referralSchema),
  ReadingProgress: mongoose.model('ReadingProgress', readingProgressSchema),
  Reaction: mongoose.model('Reaction', reactionSchema),
  ShareEvent: mongoose.model('ShareEvent', shareEventSchema),
  ContentImpression: mongoose.model('ContentImpression', contentImpressionSchema),
  BookRating: mongoose.model('BookRating', bookRatingSchema),
  RatingHelpful: mongoose.model('RatingHelpful', ratingHelpfulSchema),
  InsightHit: mongoose.model('InsightHit', insightHitSchema),
  InsightVisitor: mongoose.model('InsightVisitor', insightVisitorSchema),
  DebateArg: mongoose.model('DebateArg', debateArgSchema),
  PageManager: mongoose.model('PageManager', pageManagerSchema),
  PageSettings: mongoose.model('PageSettings', pageSettingsSchema),
};
