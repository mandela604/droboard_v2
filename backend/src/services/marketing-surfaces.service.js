'use strict';
// Marketing console surfaces — the exact shapes marketing-data.js consumes
// (callBackend has NO demo gate: every marketing page hits these paths today
// and falls back only when they 404/timeout).
//
// Each function documents the frontend file:line it satisfies.
const { Campaign, LeagueConfig, LeagueActivity, LeagueBadge } = require('../models/marketing.model');
const { AdInventory, AdStat } = require('../models/platform.model');
const activityFeed = require('./activity-feed.service');
const { AdRevenueLedger } = require('../models/revenue.model');
const { LaunchCampaign, Promo } = require('../models/editorial.model');
const ads = require('./ads.service');
const registry = require('../config/adSurfaces');

function bad(msg, status) { const e = new Error(msg); e.status = status || 400; throw e; }

function compact(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(v >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'K';
  return String(v);
}
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function bold(s) { return '<b>' + esc(s) + '</b>'; }
function rel(d) {
  if (!d) return '';
  const t = new Date(d).getTime();
  if (isNaN(t)) return '';
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  const dd = Math.floor(h / 24);
  if (dd < 7) return dd + 'd ago';
  if (dd < 30) return Math.floor(dd / 7) + 'w ago';
  return Math.floor(dd / 30) + 'mo ago';
}
function dateLabel(d) {
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '';
  return 'Starts ' + dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
function pct(clicks, impressions) {
  if (!impressions) return '0%';
  return (Math.round((clicks / impressions) * 1000) / 10).toFixed(1) + '%';
}

/* ─────────────────────────────────────────────────────────────
 * GET /api/marketing/dashboard  (marketing-data.js:240 →
 * dashboard-page-service.js:69-80,142,159,173)
 * ───────────────────────────────────────────────────────────── */
const MK_ACT = {
  create: { icon: 'fa-circle-plus', color: 'green' },
  update: { icon: 'fa-pen', color: 'blue' },
  delete: { icon: 'fa-trash', color: 'red' },
  login: { icon: 'fa-right-to-bracket', color: 'amber' },
  payout: { icon: 'fa-money-check-dollar', color: 'accent' },
  review: { icon: 'fa-scale-balanced', color: 'purple' },
  approve: { icon: 'fa-circle-check', color: 'green' },
  reject: { icon: 'fa-triangle-exclamation', color: 'amber' },
};

async function adStatsMap() {
  const rows = await AdStat.aggregate([{ $group: { _id: '$adId', imp: { $sum: '$impressions' }, clk: { $sum: '$clicks' } } }]);
  const m = {};
  rows.forEach(r => { m[String(r._id)] = { imp: r.imp || 0, clk: r.clk || 0 }; });
  return m;
}

async function dashboard() {
  const now = new Date();

  const [camps, invRows, launches, promos, activity, adTotals] = await Promise.all([
    Campaign.find({}).lean(),
    AdInventory.find({}).lean().limit(500),
    LaunchCampaign.find({ status: { $in: ['scheduled', 'active'] } }).sort({ launchDate: 1 }).limit(8).lean(),
    Promo.find({ status: 'scheduled' }).sort({ startAt: 1 }).limit(8).lean(),
    activityFeed.recent({ limit: 20 }),
    // Real ad traffic lives in AdStat rows, not on campaign docs (a campaign
    // can be empty while its creatives still serve).
    AdStat.aggregate([{ $group: { _id: null, imp: { $sum: '$impressions' }, clk: { $sum: '$clicks' }, conv: { $sum: '$conversions' } } }]),
  ]);

  const active = camps.filter(c => ['live', 'scheduled'].includes(c.status)).length;
  const liveCamps = camps.filter(c => c.status === 'live').length;
  const liveAds = invRows.filter(a => a.active !== false).length;
  // Homepage banners = real active banner creatives. Counting placement rows
  // was wrong: every placement defaults promoSlider:true, so it read 6 with
  // zero banners actually running.
  const BANNER_FORMATS = ['banner', 'minibanner', 'promo'];
  const bannerPages = invRows.filter(a => a.active !== false && BANNER_FORMATS.includes(a.format)).length;

  const adTot = adTotals[0] || { imp: 0, clk: 0, conv: 0 };
  const totImp = adTot.imp || 0;
  const totClk = adTot.clk || 0;

  const upcomingEvents = [];
  launches.forEach(l => {
    if (!l.launchDate || new Date(l.launchDate) < now) return;
    upcomingEvents.push({
      name: l.campaignName, type: 'Event', date: dateLabel(l.launchDate),
      detail: esc(l.desc || l.cta || 'Scheduled platform launch'),
    });
  });
  promos.forEach(p => {
    if (!p.startAt || new Date(p.startAt) < now) return;
    upcomingEvents.push({
      name: p.title, type: p.type === 'flash' ? 'Contest' : 'Event', date: dateLabel(p.startAt),
      detail: esc(p.desc || (p.code ? 'Promo code ' + p.code : 'Scheduled promotion')),
    });
  });

  const recentActivity = activity.map(a => {
    const style = MK_ACT[a.type] || { icon: 'fa-circle-info', color: 'accent' };
    return {
      icon: style.icon, color: style.color,
      text: bold(a.userLabel || 'Platform') + (a.detail ? ' ' + esc(a.detail) : ''),
      time: rel(a.at),
    };
  });

  const analyticsSnapshot = {
    impressions: compact(totImp),
    clicks: compact(totClk),
    ctr: pct(totClk, totImp),
    conversions: compact(adTot.conv || 0),
    revenueLift: '+0%',
  };

  return {
    activeCampaigns: active,
    livePromotions: liveCamps,
    sponsoredPlacementsLive: liveAds,
    homepageBannersLive: bannerPages,
    avgEngagementRate: pct(totClk, totImp),
    upcomingEventsCount: upcomingEvents.length,
    quickActions: [
      { label: 'Launch New Campaign', icon: 'fa-bullhorn', cls: 'accent', href: 'campaigns.html?new=1' },
      { label: 'Create New Ad', icon: 'fa-ad', cls: 'blue', href: 'ad-setup.html' },
      { label: 'Manage Ad Placements', icon: 'fa-table-cells', cls: 'purple', href: 'ad-manager.html' },
      { label: 'Design Flyer Template', icon: 'fa-pen-ruler', cls: 'green', href: 'templates.html' },
    ],
    upcomingEvents,
    analyticsSnapshot,
    recentActivity,
  };
}

/* ─────────────────────────────────────────────────────────────
 * Campaigns CRUD (marketing-data.js:253-304 → campaigns-page-service.js
 * :67,115,134,466,488). Campaign stats are recomputed from the AdStat rows
 * of its linked creatives so cards show real numbers.
 * ───────────────────────────────────────────────────────────── */
const CAMPAIGN_FIELDS = ['name', 'status', 'type', 'objective', 'storyId', 'storyTitle', 'storyAuthor',
  'storyCover', 'storyGenre', 'placements', 'slots', 'audienceTargeting', 'startDate', 'endDate', 'hasBudget', 'budget', 'currency', 'spent',
  'owner', 'description', 'advertiserName', 'advertiserEmail', 'channel',
  'reach', 'impressions', 'clicks', 'ctr', 'conversions'];

/* The campaign's buy: which surfaces and which slots it paid for. An unknown
   id here would silently entitle nothing, so it is refused the same way ad
   targeting is. */
function cleanCampaignTargeting(b) {
  if (b.placements !== undefined) {
    b.placements = Array.isArray(b.placements) ? b.placements.map(String).slice(0, 20) : [];
    const badPages = b.placements.filter(p => String(p).indexOf(':') === -1 && !registry.isPage(registry.surfaceFromLegacy(p)));
    if (badPages.length) bad('unknown_page:' + badPages.join(','));
  }
  if (b.slots !== undefined) {
    b.slots = Array.isArray(b.slots) ? b.slots.map(String).slice(0, 60) : [];
    const badSlots = b.slots.filter(s => !registry.isSlot(s));
    if (badSlots.length) bad('unknown_slot:' + badSlots.join(','));
  }
  return b;
}

/* Spend is what the advertiser owes, and it is already measured: the ad
   revenue ledger books a rate per impression/click (impression $0.005,
   click $0.35) against each creative. Rolling those rows up per campaign
   is the whole of spend tracking — no second meter, no drifting counter. */
async function spendByCampaign(adsByCampaign) {
  const ids = [];
  Object.keys(adsByCampaign).forEach(k => { ids.push(...adsByCampaign[k]); });
  if (!ids.length) return {};
  const rows = await AdRevenueLedger.aggregate([
    { $match: { adId: { $in: ids } } },
    { $group: { _id: '$adId', spend: { $sum: '$revenue' } } },
  ]).catch(() => []);
  const perAd = {};
  rows.forEach(r => { perAd[String(r._id)] = r.spend || 0; });
  const out = {};
  Object.keys(adsByCampaign).forEach(k => {
    out[k] = Math.round(adsByCampaign[k].reduce((s, id) => s + (perAd[id] || 0), 0) * 100) / 100;
  });
  return out;
}

async function campaigns() {
  const [docs, linked, stats] = await Promise.all([
    Campaign.find({}).sort({ updatedAt: -1 }).limit(300).lean(),
    AdInventory.find({ campaign: { $ne: '' } }).select('campaign').lean(),
    adStatsMap(),
  ]);
  const adsByCampaign = {};
  linked.forEach(a => {
    const k = String(a.campaign);
    if (!adsByCampaign[k]) adsByCampaign[k] = [];
    adsByCampaign[k].push(String(a.id));
  });
  const spend = await spendByCampaign(adsByCampaign);
  return docs.map(c => {
    const row = Object.assign({}, c);
    const ids = adsByCampaign[String(c.id)] || [];
    if (spend[String(c.id)] != null) row.spent = spend[String(c.id)];
    if (ids.length) {
      // Only show live stats for ads that are actually serving.
      const imps = ids.reduce((s, id) => s + ((stats[id] && stats[id].imp) || 0), 0);
      const clks = ids.reduce((s, id) => s + ((stats[id] && stats[id].clk) || 0), 0);
      if (imps > 0) {
        row.impressions = imps;
        row.clicks = clks;
        row.ctr = Number(pct(clks, imps).replace('%', '')) || 0;
        row.reach = Math.max(Number(row.reach) || 0, imps);
      }
    }
    return row;
  });
}

async function createCampaign(payload) {
  const b = {};
  CAMPAIGN_FIELDS.forEach(k => { if (payload && payload[k] !== undefined) b[k] = payload[k]; });
  if (!b.name) bad('name_required');
  b.status = ['live', 'scheduled', 'draft', 'paused', 'ended'].includes(b.status) ? b.status : 'draft';
  cleanCampaignTargeting(b);
  const doc = await Campaign.create(b);
  return doc.toJSON();
}

async function loadCampaignOr404(id) {
  const doc = await Campaign.findOne({ id: String(id) });
  if (!doc) bad('not_found', 404);
  return doc;
}

// Pausing/ending/drafting a campaign switches its linked ads off (autoPaused),
// and going live restores ONLY those — an ad an operator switched off by hand
// stays off (marketing-data.js "Campaign ↔ ad connection" comment).
async function cascadeAds(campaignId, status) {
  const stopping = ['paused', 'ended', 'draft'].includes(status);
  if (stopping) {
    await AdInventory.updateMany(
      { campaign: String(campaignId), active: true, autoPaused: false },
      { $set: { active: false, autoPaused: true } });
  } else if (['live', 'scheduled'].includes(status)) {
    await AdInventory.updateMany(
      { campaign: String(campaignId), autoPaused: true },
      { $set: { active: true, autoPaused: false } });
  }
}

async function updateCampaign(id, payload) {
  const doc = await loadCampaignOr404(id);
  const b = {};
  CAMPAIGN_FIELDS.forEach(k => { if (payload && payload[k] !== undefined) b[k] = payload[k]; });
  if (b.status !== undefined && !['live', 'scheduled', 'draft', 'paused', 'ended'].includes(b.status)) bad('bad_status');
  cleanCampaignTargeting(b);
  Object.assign(doc, b);
  await doc.save();
  if (b.status !== undefined) await cascadeAds(doc.id, b.status);
  return doc.toJSON();
}

async function deleteCampaign(id) {
  const doc = await loadCampaignOr404(id);
  await doc.deleteOne();
  // Unlink creatives instead of orphaning a paused campaign state.
  await AdInventory.updateMany(
    { campaign: String(id) },
    { $set: { campaign: '', autoPaused: false, active: true } });
  return { id: String(id), deleted: true };
}

/* ── GET /api/marketing/ads?campaign=CMP-… (marketing-data.js:309-317) ── */
async function adsByCampaign(campaignId) {
  const rows = await AdInventory.find({ campaign: String(campaignId) }).lean().limit(200);
  const pools = {};
  rows.forEach(r => {
    if (!pools[r.format]) pools[r.format] = [];
    pools[r.format].push(r);
  });
  return { pools };
}

/* ── GET /api/marketing/ads/stats (marketing-data.js:455) —
 * ad-manager.js:645 renders [{id,format,title,active,impressions,clicks,ctr}]. */
async function adStats() {
  const [rows, stats] = await Promise.all([AdInventory.find({}).lean().limit(500), adStatsMap()]);
  return rows.map(a => {
    const s = stats[String(a.id)] || { imp: 0, clk: 0 };
    return {
      id: a.id,
      format: a.format,
      title: a.title || a.heading || a.brand || a.name || a.id,
      active: a.active !== false,
      impressions: s.imp,
      clicks: s.clk,
      ctr: s.imp ? ((s.clk / s.imp) * 100).toFixed(1) : '0.0',
    };
  });
}

/* ── POST /api/marketing/ads/reset (marketing-data.js:402-410) ──
 * The demo reset clears *localStorage* ad overrides. The backend keeps no
 * such override store (serving reads the DB directly), so the honest server
 * behaviour is: return the current inventory unchanged. */
async function resetAds() {
  return ads.inventoryAll();
}

/* ─────────────────────────────────────────────────────────────
 * Reader league (marketing-data.js:413-449; league-service.js:184 track)
 * ───────────────────────────────────────────────────────────── */
const DEFAULT_LEAGUE = {
  enabled: true,
  weights: { chapter: 10, hour: 5, reaction: 2, comment: 8, reply: 8, debate: 4, win: 25, streak: 6 },
  actionLabels: {},
  actionIcons: {},
  prizes: [
    { place: 1, badge: 'League Champion', icon: 'fa-crown', color: '#f59e0b', perks: ['Champion frame', 'Ad-free week', 'Shoutout spotlight'], adFreeDays: 7 },
    { place: 2, badge: 'League 2nd', icon: 'fa-medal', color: '#a0a0b0', perks: ['Ad-free week'], adFreeDays: 7 },
    { place: 3, badge: 'League 3rd', icon: 'fa-medal', color: '#a07040', perks: [], adFreeDays: 0 },
  ],
};

function leagueOut(doc) {
  return {
    enabled: doc.enabled !== false,
    weights: (doc.weights && typeof doc.weights === 'object') ? doc.weights : {},
    actionLabels: (doc.actionLabels && typeof doc.actionLabels === 'object') ? doc.actionLabels : {},
    actionIcons: (doc.actionIcons && typeof doc.actionIcons === 'object') ? doc.actionIcons : {},
    prizes: Array.isArray(doc.prizes) ? doc.prizes : [],
  };
}

async function leagueConfig() {
  const doc = await LeagueConfig.findOne({ key: 'league' }).catch(() => null);
  if (doc) return leagueOut(doc);
  const created = await LeagueConfig.create(Object.assign({ key: 'league' }, DEFAULT_LEAGUE));
  return leagueOut(created);
}

async function saveLeagueConfig(patch) {
  const doc = await LeagueConfig.findOne({ key: 'league' })
    || await LeagueConfig.create(Object.assign({ key: 'league' }, DEFAULT_LEAGUE));
  const b = patch || {};
  if (b.enabled !== undefined) doc.enabled = !!b.enabled;
  if (b.weights && typeof b.weights === 'object') {
    const w = Object.assign({}, doc.weights && typeof doc.weights === 'object' ? doc.weights : {});
    Object.keys(b.weights).forEach(k => { w[String(k).slice(0, 40)] = Number(b.weights[k]) || 0; });
    doc.weights = w;
  }
  if (b.actionLabels && typeof b.actionLabels === 'object') {
    doc.actionLabels = Object.assign({}, doc.actionLabels || {}, b.actionLabels);
  }
  if (b.actionIcons && typeof b.actionIcons === 'object') {
    doc.actionIcons = Object.assign({}, doc.actionIcons || {}, b.actionIcons);
  }
  if (Array.isArray(b.prizes) && b.prizes.length) doc.prizes = b.prizes.slice(0, 20);
  // console sends removeActions:[] when the operator deletes a tracked action
  const removes = Array.isArray(b.removeActions) ? b.removeActions : [];
  if (removes.length) {
    const w = Object.assign({}, doc.weights || {});
    const l = Object.assign({}, doc.actionLabels || {});
    const i = Object.assign({}, doc.actionIcons || {});
    removes.forEach(k => { delete w[k]; delete l[k]; delete i[k]; });
    doc.weights = w; doc.actionLabels = l; doc.actionIcons = i;
  }
  await doc.save();
  return leagueOut(doc);
}

async function resetLeague() {
  const doc = await LeagueConfig.findOne({ key: 'league' });
  if (doc) { Object.assign(doc, DEFAULT_LEAGUE); doc.key = 'league'; await doc.save(); return leagueOut(doc); }
  const created = await LeagueConfig.create(Object.assign({ key: 'league' }, DEFAULT_LEAGUE));
  return leagueOut(created);
}

// season id matches league-service.js seasonId(): ISO year + week number.
function seasonId(d) {
  const dt = d ? new Date(d) : new Date();
  const t = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((t - yearStart) / 864e5) + 1) / 7);
  return t.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
}

async function track(action, n, userId) {
  const cfg = await leagueConfig();
  if (!cfg.enabled) return { ok: true, points: 0, enabled: false };
  const weight = Number(cfg.weights && cfg.weights[action]) || 0;
  if (!weight) return { ok: true, points: 0, enabled: true };
  const count = Math.max(1, Math.min(500, Number(n) || 1));
  const points = weight * count;
  if (userId) {
    await LeagueActivity.create({
      userId: String(userId), season: seasonId(), action: String(action).slice(0, 40),
      n: count, points,
    }).catch(() => null);
  }
  return { ok: true, points, enabled: true };
}

/* ── GET /api/league/board (league-service.js:7) —
   entries: [{ handle, name, avatar, points, parts }] ranked desc. */
async function leagueBoard({ season, scope, userId }) {
  const s = (season && /^(\d{4})-W\d{1,2}$/.test(String(season))) ? String(season) : seasonId();
  // League week ends Sunday; compute endsIn for this week's Monday→Sunday.
  const now = new Date();
  const d = now.getUTCDay() || 7;
  const endOfWeek = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + (8 - d)));
  const endsIn = Math.max(0, Math.round((endOfWeek.getTime() - now.getTime()) / 3600000));
  const filter = scope === 'alltime' ? {} : { season: s };
  const rows = await LeagueActivity.aggregate([
    { $match: filter },
    { $group: { _id: '$userId', points: { $sum: '$points' }, parts: { $push: '$action' } } },
    { $sort: { points: -1 } },
    { $limit: 100 },
  ]);
  const { User } = require('../models/user.model');
  const ids = rows.map(r => r._id);
  const users = ids.length
    ? await User.find({ id: { $in: ids } }).select('id fullName username avatar').lean() : [];
  const byId = {};
  users.forEach(u => { byId[u.id] = u; });
  const entries = rows.map(r => {
    const u = byId[r._id] || {};
    const parts = {};
    (r.parts || []).forEach(a => { parts[a] = (parts[a] || 0) + 1; });
    return {
      userId: r._id,
      handle: u.username || 'reader',
      name: u.fullName || u.username || 'Reader',
      avatar: u.avatar || '',
      points: r.points || 0,
      parts,
    };
  });
  let me = null;
  if (userId) {
    const mine = entries.findIndex(e => String(e.userId) === String(userId));
    if (mine >= 0) me = { rank: mine + 1, points: entries[mine].points };
  }
  // The reader page renders weights, action labels and prizes off this same
  // payload: the only config endpoint is staff-gated, so without these a
  // reader would score and read prizes from their own localStorage instead of
  // what Marketing actually saved.
  const cfg = await leagueConfig();
  return {
    season: s, scope: scope === 'alltime' ? 'alltime' : 'weekly', endsIn, entries, me,
    enabled: cfg.enabled, weights: cfg.weights,
    actionLabels: cfg.actionLabels, actionIcons: cfg.actionIcons, prizes: cfg.prizes,
  };
}

/* Award the finished week's top-3 from its real points. Idempotent: one badge
   per reader per season, written with $setOnInsert so a later prize edit never
   rewrites a badge somebody already earned. Runs from the scheduler; the
   season argument defaults to the week that just ended. */
async function awardLeagueBadges({ season } = {}) {
  const s = season || seasonId(new Date(Date.now() - 7 * 864e5));
  const cfg = await leagueConfig();
  const prizes = (cfg.prizes || []).filter(p => p && Number(p.place) > 0);
  if (!prizes.length) return { season: s, awarded: 0 };
  const top = await LeagueActivity.aggregate([
    { $match: { season: s } },
    { $group: { _id: '$userId', points: { $sum: '$points' } } },
    { $sort: { points: -1 } },
    { $limit: prizes.length },
  ]);
  let awarded = 0;
  for (let i = 0; i < top.length; i++) {
    const prize = prizes.find(p => Number(p.place) === i + 1);
    if (!prize || !top[i].points) continue;
    const r = await LeagueBadge.updateOne(
      { userId: String(top[i]._id), season: s },
      { $setOnInsert: {
        place: i + 1,
        label: String(prize.badge || ('League #' + (i + 1))).slice(0, 80),
        icon: String(prize.icon || '').slice(0, 60),
        color: String(prize.color || '').slice(0, 24),
      } },
      { upsert: true },
    ).catch(() => null);
    if (r && r.upsertedCount) awarded++;
  }
  // Every ranked reader gets their final position, not only the top three —
  // "your position at the end of the week" is the whole point of the recap.
  // Keyed per (user, season) so the hourly retry cannot double-send.
  try {
    const { notify } = require('./notifications.service');
    const standings = await LeagueActivity.aggregate([
      { $match: { season: s } },
      { $group: { _id: '$userId', points: { $sum: '$points' } } },
      { $sort: { points: -1 } },
      { $limit: 100 },
    ]);
    for (let i = 0; i < standings.length; i++) {
      const uid = String(standings[i]._id);
      if (!uid || uid === 'undefined' || uid === 'null') continue;
      const place = i + 1;
      const prize = prizes.find(p => Number(p.place) === place);
      try {
        await notify({
          recipientId: uid, type: 'league_finish',
          title: 'You finished the week at #' + place,
          desc: 'Season ' + s + ' is settled — you earned ' + (standings[i].points || 0) + ' points.'
            + (prize ? ' You won ' + String(prize.badge || ('League #' + place)) + '!' : ''),
          link: 'leaderboard.html', linkLabel: 'Open leaderboard',
          key: 'league-finish:' + uid + ':' + s,
          rank: place, rankNote: 'of ' + standings.length + ' readers', medal: 'rank',
          iconName: (prize && prize.icon) || 'fa-trophy',
          color: (prize && prize.color) || '',
          metrics: [
            { label: 'Rank', value: '#' + place },
            { label: 'Points', value: String(standings[i].points || 0) },
          ],
        });
      } catch (e) { /* one bad row never blocks the rollover */ }
    }
  } catch (e) { /* league notifications are best-effort */ }
  return { season: s, awarded };
}

// The reader's own badges, newest week first — league-service.js renders the
// same { label, icon, color, season, place } shape the demo stored locally.
async function badgesFor(userId) {
  const rows = await LeagueBadge.find({ userId: String(userId) })
    .sort({ season: -1, place: 1 }).limit(12).lean();
  return rows.map(b => ({
    label: b.label + ' · ' + b.season,
    icon: b.icon, color: b.color, season: b.season, place: b.place,
  }));
}

/* ── GET /api/league/me (league-service.js:10) —
   { rank, points, gapToNext } for the caller's current season. */
async function leagueMe(userId) {
  const s = seasonId();
  const rows = await LeagueActivity.aggregate([
    { $match: { season: s } },
    { $group: { _id: '$userId', points: { $sum: '$points' } } },
    { $sort: { points: -1 } },
  ]);
  const mine = rows.findIndex(r => String(r._id) === String(userId));
  const myPoints = mine >= 0 ? rows[mine].points : 0;
  const above = mine > 0 ? rows[mine - 1].points - myPoints : 0;
  return {
    season: s, rank: mine >= 0 ? mine + 1 : 0, points: myPoints,
    gapToNext: mine > 0 ? above : 0,
    badges: await badgesFor(userId),
  };
}

module.exports = {
  dashboard,
  campaigns, createCampaign, updateCampaign, deleteCampaign,
  adsByCampaign, adStats, resetAds,
  leagueConfig, saveLeagueConfig, resetLeague, track, seasonId,
  leagueBoard, leagueMe, awardLeagueBadges, badgesFor,
};
