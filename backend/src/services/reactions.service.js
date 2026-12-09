'use strict';
// Public "who reacted" read model for the reusable reactors sheet.
//
// One endpoint serves every surface that uses the reaction picker: posts,
// comments, stories/books, chapters and debate/discussion posts all store
// their per-user vote in the same `Reaction` collection, keyed by
// {targetType, targetId, userId, rid}. Counts are grouped straight from those
// rows so the sheet can show sections (❤️ Love 4, 😂 Laughing 2, …) without
// trusting a denormalized counter.
const { Reaction } = require('../models/social.model');
const { User } = require('../models/user.model');

function err(msg, status) { const e = new Error(msg); e.status = status; throw e; }

const TARGET_TYPES = ['post', 'comment', 'story', 'chapter', 'discussion'];
const RIDS = ['love', 'crying', 'angry', 'shocked', 'broken', 'emotional', 'savage', 'sus', 'twist', 'laughing'];

async function people({ targetType, targetId, page, limit, countsOnly, rid }) {
  const type = String(targetType || '');
  const id = String(targetId || '');
  if (!TARGET_TYPES.includes(type)) err('bad_target', 400);
  if (!id) err('bad_target', 400);

  const pg = Math.max(1, parseInt(page, 10) || 1);
  const lim = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
  const filter = { targetType: type, targetId: id };
  // Counts-only mode (the reactors sheet): the UI shows one line per
  // reaction type with its total — no names needed. Skip fetching rows
  // and user docs entirely, so the cost stays flat whether a post has
  // 3 reactors or 3 million: one count + one $group into <=10 buckets.
  const onlyCounts = countsOnly === '1' || countsOnly === 1 || countsOnly === true;
  // Optional single-reaction filter (the sheet's icon chips): counts/total
  // always describe ALL reactions; items + filteredTotal describe just the
  // tapped icon, paginated so 10k reactors load 50 at a time.
  const onlyRid = RIDS.includes(String(rid || '')) ? String(rid) : '';
  const itemFilter = onlyRid ? { ...filter, rid: onlyRid } : filter;

  const [total, filteredTotal, rows, grouped] = await Promise.all([
    Reaction.countDocuments(filter),
    Reaction.countDocuments(itemFilter),
    onlyCounts
      ? Promise.resolve([])
      : Reaction.find(itemFilter).sort({ createdAt: -1 }).skip((pg - 1) * lim).limit(lim)
        .select('userId rid createdAt').lean(),
    Reaction.aggregate([
      { $match: filter },
      { $group: { _id: '$rid', n: { $sum: 1 } } },
    ]),
  ]);

  const counts = {};
  grouped.forEach(g => { counts[String(g._id)] = g.n || 0; });

  const ids = Array.from(new Set(rows.map(r => String(r.userId))));
  const users = ids.length
    ? await User.find({ id: { $in: ids }, deletedAt: null })
      .select('id username fullName avatar').lean()
    : [];
  const byId = {};
  users.forEach(u => { byId[String(u.id)] = u; });

  const items = rows.map(r => {
    const u = byId[String(r.userId)];
    if (!u) return null; // soft-deleted account
    const handle = u.username || '';
    return {
      id: u.id,
      handle,
      name: u.fullName || handle,
      fullName: u.fullName || '',
      avatar: u.avatar || '',
      rid: r.rid,
      at: r.createdAt,
    };
  }).filter(Boolean);

  return {
    targetType: type,
    targetId: id,
    counts,
    total,
    filteredTotal,
    rid: onlyRid || null,
    items,
    page: pg,
    limit: lim,
    countsOnly: onlyCounts,
    hasMore: !onlyCounts && pg * lim < filteredTotal,
  };
}

module.exports = { people };
