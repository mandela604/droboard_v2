'use strict';
const { Notification } = require('../models/social.model');
const { TYPES, CATS, PAYLOAD_KEYS, LINK_LABELS } = require('./notification-types');

// Project a stored row into exactly the object the frontend renderer
// (component/notification-item.js) and store (services/notification-store.js)
// read. The DB keeps recipientId/type/title/desc/link/thumb/unread; the card
// needs cat/kind/audience/at and the milestone/digest fields from `payload`.
function shape(doc) {
  const t = TYPES[doc.type] || {};
  const cat = doc.cat || t.cat || 'system';
  const c = CATS[cat] || {};
  const p = doc.payload || {};
  const out = {
    id: doc.id,
    type: doc.type,
    cat,
    kind: doc.kind || t.kind || 'row',
    audience: doc.audience || t.audience || 'both',
    pushEligible: !!t.push,
    unread: !!doc.unread,
    at: new Date(doc.createdAt).getTime(),
    title: doc.title,
    desc: doc.desc || '',
    actorId: doc.actorId || undefined,
    thumb: doc.thumb || p.thumb || undefined,
    link: doc.link ? { href: doc.link, label: p.linkLabel || LINK_LABELS[doc.type] || undefined }
      : (p.link || (p.linkLabel || LINK_LABELS[doc.type] ? { href: '', label: p.linkLabel || LINK_LABELS[doc.type] } : null)),
  };
  if (doc.key != null) out.key = doc.key;
  PAYLOAD_KEYS.forEach(k => { if (p[k] !== undefined) out[k] = p[k]; });
  if (out.key === undefined) out.key = 'notif:' + doc.id;
  if (!out.icon && !out.avatar) out.icon = { name: c.icon || 'fa-bell', bg: c.bg, color: c.color };
  return out;
}

// Page rows are staff-only. Filter them out for everyone else (including
// legacy rows already stored) so ordinary followers never see them.
async function pageRowsAllowed(userId) {
  try { return await require('./posts.service').isPageManager(userId); }
  catch (e) { return false; }
}

// New @droboard post alerts are one story told many times: collapse them
// into a single "@droboard · N new posts" row at read time. Stored rows are
// untouched (audit kept); only the presentation groups them.
const PAGE_POST_NEW_RX = /^page-post:/;
function isPagePostNew(row) {
  return row && row.type === 'page_post' && PAGE_POST_NEW_RX.test(String(row.key || ''));
}
function groupPagePostNews(rows) {
  const out = [];
  let group = null;
  for (const raw of rows) {
    const row = Object.assign({}, raw, { payload: Object.assign({}, raw.payload || {}) });
    if (isPagePostNew(row)) {
      if (!group) {
        group = { row, count: 0, unread: false };
        out.push(row);
      }
      group.count += 1;
      group.unread = group.unread || !!row.unread;
      continue;
    }
    out.push(row);
  }
  if (group) {
    group.row.unread = group.unread;
    group.row.payload.count = group.count;
    if (group.count > 1) group.row.title = '@droboard · ' + group.count + ' new posts';
  }
  return out;
}
async function groupedUnreadCount(userId, allowed) {
  const base = { recipientId: userId, unread: true };
  if (!allowed) return Notification.countDocuments({ ...base, type: { $ne: 'page_post' } });
  const [total, newPosts] = await Promise.all([
    Notification.countDocuments(base),
    Notification.countDocuments({ ...base, type: 'page_post', key: PAGE_POST_NEW_RX }),
  ]);
  return total - newPosts + (newPosts > 0 ? 1 : 0);
}

async function list({ userId, unread, page, limit }) {
  const allowed = await pageRowsAllowed(userId);
  const filter = { recipientId: userId };
  if (!allowed) filter.type = { $ne: 'page_post' };
  if (unread === 'true' || unread === true) filter.unread = true;
  const pg = Math.max(1, parseInt(page, 10) || 1);
  const lim = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const [rows, totalRaw, groupedUnread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip((pg - 1) * lim).limit(lim).lean(),
    Notification.countDocuments(filter),
    groupedUnreadCount(userId, allowed),
  ]);
  let total = totalRaw;
  if (allowed) {
    const newTotal = await Notification.countDocuments({ ...filter, type: 'page_post', key: PAGE_POST_NEW_RX });
    if (newTotal > 1) total = Math.max(0, totalRaw - (newTotal - 1));
  }
  return { items: groupPagePostNews(rows).map(shape), total, unreadCount: groupedUnread, page: pg, limit: lim };
}

async function unreadCount(userId) {
  const allowed = await pageRowsAllowed(userId);
  const filter = { recipientId: userId, unread: true };
  if (!allowed) filter.type = { $ne: 'page_post' };
  // The bell paints its count blue when a chat is in there, so the split has to
  // come from the server — the client only holds the current page of rows.
  const [count, chats] = await Promise.all([
    groupedUnreadCount(userId, allowed),
    Notification.countDocuments({ recipientId: userId, unread: true, type: 'direct_message' }),
  ]);
  return { count, chats };
}

async function markRead({ userId, id }) {
  if (id) {
    const one = await Notification.findOne({ id, recipientId: userId }).select('type key').lean();
    if (one && isPagePostNew(one)) {
      // Opening the grouped "@droboard · N new posts" row sees the whole bundle.
      await Notification.updateMany(
        { recipientId: userId, type: 'page_post', key: PAGE_POST_NEW_RX, unread: true },
        { unread: false }
      );
    } else {
      await Notification.updateOne({ id, recipientId: userId }, { unread: false });
    }
  } else await Notification.updateMany({ recipientId: userId, unread: true }, { unread: false });
  return { ok: true };
}

// notification-store.js contract: PATCH /api/notifications/:id — read flips
// unread, deleted removes the row. An absent read AND deleted is a no-op, never
// a silent delete (the old code deleted when read was omitted).
async function patchOne({ userId, id, read, deleted }) {
  if (deleted === true) { await Notification.deleteOne({ id, recipientId: userId }); return { ok: true, deleted: true }; }
  if (read === true || read === false) {
    if (read === true) {
      const one = await Notification.findOne({ id, recipientId: userId }).select('type key').lean();
      if (one && isPagePostNew(one)) {
        await Notification.updateMany(
          { recipientId: userId, type: 'page_post', key: PAGE_POST_NEW_RX, unread: true },
          { unread: false }
        );
        return { ok: true };
      }
    }
    await Notification.updateOne({ id, recipientId: userId }, { unread: !read });
    return { ok: true };
  }
  return { ok: true, changed: false };
}

// notification-store.js contract: PUT /api/notifications/settings — the full
// channel matrix from DroboardNotifStore.saveSettings, stored verbatim.
async function saveSettings({ userId, body }) {
  const { User } = require('../models/user.model');
  await User.updateOne({ id: userId }, { $set: { 'settings.notificationChannels': body } });
  return { ok: true, settings: body };
}

async function getSettings(userId) {
  const { User } = require('../models/user.model');
  const u = await User.findOne({ id: userId }).select('settings.notificationChannels').lean();
  return { settings: (u && u.settings && u.settings.notificationChannels) || null };
}

// The recipient's own channel matrix (DroboardNotifStore.settings()) decides
// whether an IN-APP row is allowed at all. A muted type, all=false, or a
// category switched off in-app suppresses the row the same way the client
// store would have — the server is the only writer now, so the gate has to
// live here too. Unknown shapes fail open (a row is better than silence).
async function inAppAllowed(recipientId, type) {
  const { User } = require('../models/user.model');
  const u = await User.findOne({ id: recipientId }).select('settings.notificationChannels').lean();
  const raw = u && u.settings && u.settings.notificationChannels;
  if (!raw || typeof raw !== 'object') return true;
  const t = TYPES[type] || {};
  if (Array.isArray(raw.mutedTypes) && raw.mutedTypes.indexOf(type) !== -1) return false;
  if (raw.all === false) return false;
  const chan = raw[t.cat || 'system'];
  if (chan && typeof chan === 'object' && chan.inapp === false) return false;
  return true;
}

// Resolve the display fields for an actor so a server-raised row renders with
// the actor's name/avatar exactly like a client one. Falls back to empty.
async function actorCard(actorId) {
  if (!actorId) return {};
  try {
    const { User } = require('../models/user.model');
    const u = await User.findOne({ id: String(actorId) }).select('username fullName avatar').lean();
    if (!u) return {};
    return { avatar: u.avatar || undefined, handle: u.username || '', name: u.fullName || u.username || '' };
  } catch (e) { return {}; }
}

// A server-raised row: { actorId, ... } resolves the actor's name/avatar and
// interpolates {@handle|Name} tokens in the title. This is the one helper
// every new notification call site uses, so titles read identically whether
// they were raised here or by the client store.
async function notifyActor({ actorId, title, ...rest }) {
  const a = await actorCard(actorId);
  const fill = (s) => String(s == null ? '' : s)
    .replace(/\{@([^}|]*)\|([^}]*)\}/g, (m, handle, label) => '{@' + (handle || a.handle || '') + '|' + (label || a.name || 'Someone') + '}');
  return notify({
    ...rest,
    actorId: actorId ? String(actorId) : undefined,
    title: fill(title),
    avatar: rest.avatar || a.avatar,
    thumb: rest.thumb || a.avatar,
  });
}

// A server cron owns the same `key` dedupe the client store uses, so emit() is
// idempotent: re-running a milestone backfill cannot create a second row.
async function notify({ recipientId, actorId, type, title, desc, link, key, audience, cat, kind, metrics, chips, icon, badge, medal, cover, avatar, rank, rankNote, iconName, tier, tierClass, color, count, linkLabel, thumb }) {
  const { User } = require('../models/user.model');
  const t = TYPES[type] || {};
  // Page rows are manager-only even if another emitter tries to send one.
  if (type === 'page_post' && !(await pageRowsAllowed(recipientId))) {
    return { skipped: true, reason: 'not_page_manager' };
  }
  const recipient = await User.findOne({ id: recipientId }).select('settings.notifications').lean();
  if (recipient && recipient.settings && recipient.settings.notifications === false) {
    return { skipped: true };
  }
  if (!(await inAppAllowed(recipientId, type))) return { skipped: true, reason: 'channel_off' };
  if (key) {
    const dup = await Notification.findOne({ recipientId, key });
    if (dup) return dup.toJSON();
  }
  const payload = {};
  if (metrics) payload.metrics = metrics;
  if (chips) payload.chips = chips;
  if (icon) payload.icon = icon;
  if (badge) payload.badge = badge;
  if (medal) payload.medal = medal;
  if (cover) payload.cover = cover;
  if (avatar) payload.avatar = avatar;
  if (rank != null) payload.rank = rank;
  if (rankNote) payload.rankNote = rankNote;
  if (iconName) payload.iconName = iconName;
  if (tier) payload.tier = tier;
  if (tierClass) payload.tierClass = tierClass;
  if (color) payload.color = color;
  if (count != null) payload.count = count;
  if (linkLabel) payload.linkLabel = linkLabel;
  if (thumb) payload.thumb = thumb;
  const n = await Notification.create({
    recipientId, actorId, type, title, desc: desc || '', link: link || '',
    thumb: thumb || '',
    key: key || undefined,
    cat: cat || t.cat, kind: kind || t.kind, audience: audience || t.audience,
    payload,
  });
  try {
    const { emitToUser } = require('../socket');
    emitToUser(recipientId, 'notify', shape(n.toJSON()));
  } catch (e) {}
  // Browser/PWA push — fire-and-forget and fully gated inside the service
  // (push-eligible type, recipient channel matrix, VAPID configured). An
  // unreachable push service must never delay or fail the stored row.
  if (t.push) {
    try { require('./push.service').sendToUser(recipientId, n).catch(() => {}); } catch (e) {}
  }
  return shape(n.toJSON());
}

// Types a client may legitimately raise about ITSELF — deadlines it can
// detect (a poll closed, a debate settled), milestones of the user's own
// catalogue, and the account's own security events. Activity rows
// (like/comment/reply/mention/follow/direct_message) are raised by the server
// when the OTHER party acts, so a client can never fake them.
const SELF_TYPES = new Set([
  'debate_verdict', 'poll_closed', 'prediction_settled', 'status_24h', 'reading_streak',
  'league_finish', 'reader_weekly', 'weekly_stats', 'weekly_earnings',
  'trending_enter', 'top_ten', 'editor_pick', 'featured',
  'new_chapter', 'chapter_live', 'schedule_failed',
  'payout', 'tip', 'coins', 'save', 'share', 'repost',
  'achievement', 'security', 'announcement', 'status_expired',
  'contract_update', 'book_change_result', 'review_result', 'verification',
]);
const URL_OK = /^https?:\/\//i;
function _img(v) {
  const s = String(v || '').trim();
  return URL_OK.test(s) ? s.slice(0, 2800) : '';
}

// POST /api/notifications — the signed-in user raises a notification about
// their own account. The recipient is always the caller.
async function createSelf({ userId, body }) {
  const b = body || {};
  if (!SELF_TYPES.has(b.type)) { const e = new Error('type_not_allowed'); e.status = 400; throw e; }
  if (!b.title && !b.desc) { const e = new Error('empty_notification'); e.status = 400; throw e; }
  const t = TYPES[b.type] || {};
  return notify({
    recipientId: userId,
    type: b.type,
    title: String(b.title || '').slice(0, 300),
    desc: String(b.desc || '').slice(0, 600),
    link: String(b.link || '').slice(0, 400),
    key: b.key ? String(b.key).slice(0, 160) : undefined,
    audience: b.audience || t.audience,
    metrics: b.metrics, chips: b.chips,
    badge: b.badge, medal: b.medal, icon: b.icon,
    cover: _img(b.cover), avatar: _img(b.avatar), thumb: _img(b.thumb),
    rank: b.rank, rankNote: b.rankNote,
    iconName: b.iconName, tier: b.tier, tierClass: b.tierClass, color: b.color,
    count: b.count, linkLabel: b.linkLabel,
  });
}

module.exports = { list, unreadCount, markRead, patchOne, saveSettings, getSettings, inAppAllowed, actorCard, notifyActor, notify, createSelf };
