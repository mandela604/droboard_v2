'use strict';
const { AdInventory, AdPlacement, AdStat } = require('../models/platform.model');
const { Campaign } = require('../models/marketing.model');
const { Book } = require('../models/content.model');
const registry = require('../config/adSurfaces');

async function placement(page) {
  // Fail closed: no placement doc means NO ads. There is deliberately no
  // fallback default in production — marketing must program every page.
  const p = await AdPlacement.findOne({ page }).lean().catch(() => null);
  return p || null;
}

/* console inventory: all creatives grouped by format + placement map */
// Every format the ad-setup wizard can create must have a pool key here or
// the creative silently disappears from the console after save.
const AD_FORMATS = ['platform', 'book', 'native', 'follow', 'banner', 'embed', 'promo', 'minibanner', 'spotlight'];
function blankPools() {
  const o = {};
  AD_FORMATS.forEach(f => { o[f] = []; });
  return o;
}

async function inventoryAll() {
  const [ads, map] = await Promise.all([
    AdInventory.find({}).sort({ updatedAt: -1 }).limit(500).lean(),
    placements(),
  ]);
  const pools = blankPools();
  ads.forEach(a => {
    const row = a.toJSON ? a.toJSON() : a;
    if (pools[row.format]) pools[row.format].push(row);
    else pools[row.format] = [row];
  });
  return { pools, placements: map };
}

/* Keys serving logic or the document itself owns. Anything else the console
   sends is creative payload and must survive the round-trip. */
const AD_CORE_KEYS = new Set(['format', 'brand', 'title', 'heading', 'text', 'body', 'image',
  'code', 'cta', 'url', 'genre', 'pages', 'slots', 'active', 'startDate', 'endDate',
  'campaign', 'audience', 'offerRef', 'id', '_id', '__v', 'startAt', 'endAt',
  'autoPaused', 'createdAt', 'updatedAt', 'pool']);

function cleanAd(data) {
  const out = {};
  ['format', 'brand', 'title', 'heading', 'text', 'body', 'image', 'code', 'cta', 'url', 'genre'].forEach(k => {
    if (data[k] !== undefined) out[k === 'body' ? 'text' : k] = String(data[k]).slice(0, k === 'code' ? 20000 : k === 'body' || k === 'text' ? 5000 : 500);
  });
  if (data.format !== undefined && !AD_FORMATS.includes(data.format)) {
    const e = new Error('bad_format'); e.status = 400; throw e;
  }
  if (data.pages !== undefined) out.pages = Array.isArray(data.pages) ? data.pages.map(String).slice(0, 20) : [];
  if (data.slots !== undefined) out.slots = Array.isArray(data.slots) ? data.slots.map(String).slice(0, 40) : [];
  /* Fail loudly on a surface or slot no reader page will ever ask for. These
     ids are the join between the console checkbox and the `data-ad-slot`
     marker in the page — a typo used to save cleanly and serve nothing. */
  registry.assertTargeting({ pages: out.pages, slots: out.slots });
  if (data.active !== undefined) out.active = !!data.active;
  // The console round-trips 'YYYY-MM-DD' strings (it reads startDate back when
  // editing); serving filters on the parsed startAt/endAt — keep both in sync.
  if (data.startDate !== undefined) { out.startDate = String(data.startDate).slice(0, 30); out.startAt = out.startDate ? new Date(out.startDate) : null; }
  if (data.endDate !== undefined) { out.endDate = String(data.endDate).slice(0, 30); out.endAt = out.endDate ? new Date(out.endDate) : null; }
  // campaign link + targeting (ad-setup-service.js:642-655 payload)
  if (data.campaign !== undefined) out.campaign = String(data.campaign || '').slice(0, 120);
  if (data.audience !== undefined) out.audience = cleanAudience(data.audience);
  if (data.offerRef !== undefined && data.offerRef && data.offerRef.id) {
    out.offerRef = {
      kind: String(data.offerRef.kind || 'offer').slice(0, 40),
      id: String(data.offerRef.id).slice(0, 120),
      name: String(data.offerRef.name || data.offerRef.id).slice(0, 200),
    };
  } else if (data.offerRef !== undefined) out.offerRef = null;
  /* Per-format creative fields (img, sponsor, headline, sub, author, cover,
     avatar, name, handle, tagline, rating, chapters, preview, reads, likes,
     comments, isBook, kind, boardType, period, …). The card renderers read
     these, so dropping them meant a live ad passed every checkbox and then
     painted an empty frame. The model is strict:false; keep the values as
     sent so the wizard reads its own draft back. */
  Object.keys(data).forEach(k => {
    if (AD_CORE_KEYS.has(k) || k.startsWith('_')) return;
    const v = data[k];
    if (typeof v === 'string') out[k] = v.slice(0, 2000);
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (v === null) out[k] = null;
  });
  // never let a body overwrite the generated public id / internals
  if (data.id !== undefined) delete out.id;
  delete out._id; delete out.__v;
  return out;
}
function cleanAudience(a) {
  if (!a || typeof a !== 'object') return null;
  return {
    segments: Array.isArray(a.segments) ? a.segments.map(String).slice(0, 30) : [],
    genres: Array.isArray(a.genres) ? a.genres.map(String).slice(0, 30) : [],
    countries: Array.isArray(a.countries) ? a.countries.map(String).slice(0, 30) : [],
  };
}

/* The campaign is the buy, the ad is the delivery — so the buy constrains the
   delivery here, not only in the console UI:
     - slots outside the campaign's entitlement are refused (400);
     - a campaign that isn't live/scheduled saves the creative paused,
       autoPaused, so setting the campaign live switches it on (cascadeAds);
     - legs outside the campaign window are refused.
   No campaign = a Droboard house ad, bounded only by the placement kill
   switches. */
async function gateToCampaign(data) {
  const id = String(data.campaign || '');
  if (!id) return;
  const c = await Campaign.findOne({ id }).lean();
  if (!c) { const e = new Error('unknown_campaign:' + id); e.status = 400; throw e; }
  if (Array.isArray(c.slots) && c.slots.length && Array.isArray(data.slots)) {
    const outside = data.slots.filter(s => c.slots.indexOf(s) === -1);
    if (outside.length) { const e = new Error('slot_not_in_campaign:' + outside.join(',')); e.status = 400; throw e; }
  }
  if (data.startDate && c.startDate && data.startDate < c.startDate) { const e = new Error('before_campaign_window'); e.status = 400; throw e; }
  if (data.endDate && c.endDate && data.endDate > c.endDate) { const e = new Error('after_campaign_window'); e.status = 400; throw e; }
  if (['live', 'scheduled'].indexOf(String(c.status)) === -1) { data.active = false; data.autoPaused = true; }
}

async function createAd(data) {
  if (!data.format) { const e = new Error('format_required'); e.status = 400; throw e; }
  const cleaned = cleanAd(data);
  await gateToCampaign(cleaned);
  const doc = await AdInventory.create(cleaned);
  return doc.toJSON();
}

async function updateAd({ id, data }) {
  const doc = await AdInventory.findOne({ id: String(id) });
  if (!doc) { const e = new Error('not_found'); e.status = 404; throw e; }
  const patch = cleanAd(data);
  delete patch.id; delete patch._id; delete patch.__v;
  await gateToCampaign(Object.assign({
    campaign: doc.campaign, slots: doc.slots, startDate: doc.startDate,
    endDate: doc.endDate, active: doc.active, autoPaused: doc.autoPaused,
  }, patch));
  Object.assign(doc, patch);
  if (data.active !== undefined || data.autoPaused !== undefined) {
    doc.active = patch.active; doc.autoPaused = patch.autoPaused;
  }
  if (data.format !== undefined) doc.format = data.format;
  await doc.save();
  return doc.toJSON();
}

async function deleteAd(id) {
  const doc = await AdInventory.findOne({ id: String(id) });
  if (!doc) { const e = new Error('not_found'); e.status = 404; throw e; }
  await doc.deleteOne();
  return { ok: true, id: String(id) };
}

/* full placement map for consoles: page -> {enabled, slots, interval, ...} */
async function placements() {
  const rows = await AdPlacement.find({}).lean();
  const map = {};
  rows.forEach(r => {
    /* cfg first, canonical keys after: a stray config entry must never be able
       to shadow the kill switch or the slot map the serving path reads. */
    map[r.page] = Object.assign({}, r.cfg || {}, {
      enabled: r.enabled !== false, slots: r.slots || {},
      interval: r.interval, cycle: r.cycle || [], format: r.format || 'auto',
      topPromo: !!r.topPromo, promoSlider: r.promoSlider !== false,
      wordsPerSlot: r.wordsPerSlot || 300, repeat: !!r.repeat,
      paidUnlockAds: !!r.paidUnlockAds,
      rewardedUnlock: !!r.rewardedUnlock,
    });
  });
  return map;
}

/* Platform switch for "watch an ad to unlock a paid chapter". It lives on the
   reader placements in the marketing console (either reader can own it), so no
   deployment env var is involved: turn it on in Ad Manager when inventory is
   live, off when it is not. Missing rows/fields mean OFF. */
async function rewardedUnlockEnabled() {
  const rows = await AdPlacement.find({ page: { $in: ['fullReader', 'scrollReader'] } })
    .select('page rewardedUnlock cfg').lean().catch(() => []);
  return rows.some(r => r.rewardedUnlock === true || !!(r.cfg && r.cfg.rewardedUnlock === true));
}

const PLACEMENT_RESERVED = new Set(['page', 'slots', 'cfg', 'enabled', 'interval', 'cycle',
  'format', 'topPromo', 'promoSlider', 'wordsPerSlot', 'repeat', 'paidUnlockAds', 'rewardedUnlock']);

/* Per-slot frequency cap, set in the marketing console and read by the shared
   ad slot before an ad renders:
     cap      off | session | daily      (window the counter lives in)
     capCount 1..100                     (showings allowed in that window)
     capScope slot | target | global     (what one "place" means: this slot,
        this slot for one board/post, or this creative anywhere)
   Nothing about the numbers lives in code — an unset cap is unlimited. */
const AD_CAPS = new Set(['off', 'session', 'daily']);
const AD_CAP_SCOPES = new Set(['slot', 'target', 'global']);

function cleanSlotCfg(v) {
  const cfg = {};
  if (v.enabled !== undefined) cfg.enabled = !!v.enabled;
  if (Array.isArray(v.formats)) cfg.formats = v.formats.map(String).slice(0, 10);
  if (Array.isArray(v.adIds)) cfg.adIds = v.adIds.map(String).slice(0, 20);
  if (v.cap !== undefined) cfg.cap = AD_CAPS.has(String(v.cap)) ? String(v.cap) : 'off';
  if (v.capCount !== undefined) cfg.capCount = Math.min(100, Math.max(1, parseInt(v.capCount, 10) || 1));
  if (v.capScope !== undefined) cfg.capScope = AD_CAP_SCOPES.has(String(v.capScope)) ? String(v.capScope) : 'slot';
  return cfg;
}

function jsonSafe(v, depth) {
  const d = depth || 0;
  if (d > 4) return null;
  if (typeof v === 'string') return v.slice(0, 500);
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (v === null) return null;
  if (Array.isArray(v)) return v.slice(0, 40).map(x => jsonSafe(x, d + 1));
  if (typeof v === 'object') {
    const o = {};
    Object.keys(v).slice(0, 40).forEach(k => { if (!k.startsWith('_')) o[k] = jsonSafe(v[k], d + 1); });
    return o;
  }
  return null;
}

async function savePlacement({ page, patch }) {
  /* The console PUTs one bulk map built from every panel on the placements
     card. Rejecting the whole call over one unknown key used to mean the
     marketer's change never left their browser, so unrecognised-but-safe
     config is stored (in cfg) instead of dropped, and only an unknown page
     or slot — which can never render — is refused. */
  registry.assertPlacementPage(page);
  registry.assertPlacementSlots(page, patch && patch.slots);
  const allowed = ['enabled', 'interval', 'cycle', 'format', 'topPromo', 'promoSlider', 'wordsPerSlot', 'repeat', 'paidUnlockAds', 'rewardedUnlock'];
  const set = {};
  allowed.forEach(k => { if (patch[k] !== undefined) set[k] = patch[k]; });
  if (set.wordsPerSlot !== undefined) {
    set.wordsPerSlot = Math.min(5000, Math.max(50, parseInt(set.wordsPerSlot, 10) || 300));
  }
  if (patch.slots && typeof patch.slots === 'object') {
    Object.keys(patch.slots).slice(0, 50).forEach(k => {
      const v = patch.slots[k];
      const key = 'slots.' + String(k).slice(0, 80);
      if (typeof v === 'boolean') { set[key] = v; return; }
      if (v && typeof v === 'object') {
        set[key] = cleanSlotCfg(v);
      }
    });
  }
  const extras = {};
  Object.keys(patch).forEach(k => {
    if (PLACEMENT_RESERVED.has(k) || k.startsWith('_')) return;
    extras[k] = jsonSafe(patch[k]);
  });
  if (Object.keys(extras).length) {
    const cur = await AdPlacement.findOne({ page: String(page) }).lean().catch(() => null);
    set.cfg = Object.assign({}, (cur && cur.cfg) || {}, extras);
  }
  const doc = await AdPlacement.findOneAndUpdate(
    { page: String(page) },
    { $set: set, $setOnInsert: { page: String(page) } },
    { upsert: true, new: true }
  ).lean();
  return Object.assign({}, doc.cfg || {}, {
    page: doc.page, enabled: doc.enabled !== false, slots: doc.slots || {},
    interval: doc.interval, repeat: !!doc.repeat,
  });
}

function slotCfg(placement, slot) {
  if (!slot || !placement || !placement.slots) return null;
  const raw = typeof placement.slots.get === 'function' ? placement.slots.get(slot) : placement.slots[slot];
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'boolean') return { enabled: raw };
  if (typeof raw === 'object') return raw;
  return null;
}

/* A campaign that has spent its budget stops serving — every creative under
   it drops out of every pool. Cached for half a minute: pools() runs on every
   ad request and the counter only moves as impressions land. */
let budgetGate = { at: 0, ids: {} };
const BUDGET_GATE_MS = 30 * 1000;
async function overBudget() {
  if (Date.now() - budgetGate.at < BUDGET_GATE_MS) return budgetGate.ids;
  let ids = {};
  try {
    const rows = await Campaign.find({ hasBudget: true, budget: { $gt: 0 } }).select('id budget spent').lean();
    rows.forEach(c => { if (Number(c.spent || 0) >= Number(c.budget || 0)) ids[String(c.id)] = true; });
  } catch (e) { ids = budgetGate.ids; }
  budgetGate = { at: Date.now(), ids };
  return ids;
}

/* Audience enforcement: an ad's stored audience {segments, genres,
   countries} (collected by the setup wizard) is matched against the viewer
   here, server-side — the console picker alone never constrained serving.
   Empty audience = everyone (all pre-existing ads). Guests match only
   untargeted ads: the server cannot know their behaviour. Viewer profiles
   are cached 5 minutes; segment rules are windowed in days, so the lag is
   invisible, and pools() is on every page load. */
const viewerCache = new Map();
async function viewerProfile(userId) {
  const hit = viewerCache.get(userId);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.v;
  const audience = require('./audience.service');
  const { User } = require('../models/user.model');
  const [segments, profile, me] = await Promise.all([
    audience.segmentsForUser(userId).catch(() => []),
    audience.readingProfile(userId).catch(() => null),
    User.findOne({ $or: [{ id: String(userId) }, { _id: /^[0-9a-fA-F]{24}$/.test(String(userId)) ? String(userId) : null }] })
      .select('genres').lean().catch(() => null),
  ]);
  const genres = new Set();
  const addG = (g) => { if (g) { genres.add(String(g)); genres.add(String(g).toLowerCase()); } };
  (me && Array.isArray(me.genres) ? me.genres : []).forEach(addG);
  ((profile && profile.topGenres) || []).forEach(t => addG(t && t.name));
  const v = { segments: new Set(segments.map(String)), genres };
  if (viewerCache.size > 500) viewerCache.clear();
  viewerCache.set(userId, { at: Date.now(), v });
  return v;
}

async function pools(page, slot, viewer) {
  const place = page ? await AdPlacement.findOne({ page }).lean().catch(() => null) : null;
  const empty = blankPools();
  if (place && place.enabled === false) return empty; // page kill switch
  const cfg = slotCfg(place, slot);
  if (cfg && cfg.enabled === false) return empty; // slot kill switch
  const formats = Array.isArray(cfg && cfg.formats) && cfg.formats.length ? cfg.formats : null;
  const pinned = Array.isArray(cfg && cfg.adIds) ? cfg.adIds.map(String).filter(Boolean) : [];
  const [all, broke] = await Promise.all([
    AdInventory.find({ active: true }).lean(),
    overBudget(),
  ]);
  const now = new Date();
  let live = all.filter(a => {
    if (a.campaign && broke[String(a.campaign)]) return false; // budget spent
    if (a.startAt && new Date(a.startAt) > now) return false;
    if (a.endAt && new Date(a.endAt) < now) return false;
    if (page && Array.isArray(a.pages) && a.pages.length && !a.pages.includes(page)) return false;
    if (slot && Array.isArray(a.slots) && a.slots.length && !a.slots.includes(slot)) return false;
    if (formats && !formats.includes(a.format)) return false;
    return true;
  });
  // Audience gate — only computed when some surviving ad actually targets
  // someone, so untargeted traffic pays nothing.
  const targeted = live.some(a => {
    const aud = a.audience || {};
    return (aud.segments || []).length || (aud.genres || []).length || (aud.countries || []).length;
  });
  if (targeted) {
    const userId = viewer && viewer.userId ? String(viewer.userId) : '';
    const prof = userId ? await viewerProfile(userId).catch(() => null) : null;
    const segs = prof ? prof.segments : new Set();
    const genres = prof ? prof.genres : new Set();
    const country = String((viewer && viewer.country) || '').toUpperCase();
    live = live.filter(a => {
      const aud = a.audience || {};
      const aSegs = Array.isArray(aud.segments) ? aud.segments.map(String) : [];
      if (aSegs.length && !aSegs.some(s => segs.has(s))) return false;
      const aGenres = Array.isArray(aud.genres) ? aud.genres.map(String) : [];
      if (aGenres.length && !aGenres.some(g => genres.has(g) || genres.has(g.toLowerCase()))) return false;
      const aCountries = Array.isArray(aud.countries) ? aud.countries.map(c => String(c).toUpperCase()) : [];
      if (aCountries.length && !aCountries.includes(country)) return false;
      return true;
    });
  }
  // Book-promo creatives store reads/chapters as a snapshot from creation
  // time, so the popup freezes while the book keeps growing. Refresh from the
  // live Book on every serve (same pattern as shoutout hydration).
  const storyIds = [...new Set(live.map(a => String(a.storyId || '')).filter(Boolean))];
  if (storyIds.length) {
    const books = await Book.find({ id: { $in: storyIds } }).select('id reads chapterCount').lean().catch(() => []);
    const byStory = {};
    books.forEach(b => { byStory[String(b.id)] = b; });
    live = live.map(a => {
      const b = a.storyId && byStory[String(a.storyId)];
      if (!b) return a;
      return Object.assign({}, a, {
        reads: Number(b.reads) || 0,
        chapters: Number(b.chapterCount) || 0,
      });
    });
  }
  const out = blankPools();
  live.forEach(a => { if (out[a.format]) out[a.format].push(a); });
  if (pinned.length) {
    const rank = {};
    pinned.forEach((id, i) => { rank[id] = i; });
    Object.keys(out).forEach(k => {
      out[k].sort((x, y) => {
        const ax = rank[String(x.id)] !== undefined ? rank[String(x.id)] : 1e9;
        const bx = rank[String(y.id)] !== undefined ? rank[String(y.id)] : 1e9;
        return ax - bx;
      });
    });
  }
  return out;
}

async function inventory(page, slot, viewer) {
  const [place, p] = await Promise.all([placement(page), pools(page, slot, viewer)]);
  return { placement: place, pools: p };
}

async function promos(page, genre) {
  const p = await pools(page);
  let slides = p.promo || [];
  if (genre) slides = slides.filter(s => !s.genre || s.genre === genre);
  return slides.map(s => ({ title: s.title, author: '', cta: s.cta, img: s.image }));
}

// POST /api/ads/track — lifecycle events from clients. Guests count too
// (anonId); conversions are idempotent on orderId; only impression/click
// reach the revenue ledger. An impression is one rendered ad instance
// (showingId) — the same creative shown again is a new impression; only
// retries of the same instance dedupe (eventKey unique index).
const TRACK_EVENTS = ['impression', 'viewable', 'click', 'complete', 'skip', 'conversion'];
const EVENT_INC = { impression: 'impressions', viewable: 'viewables', click: 'clicks', complete: 'completes', skip: 'skips', conversion: 'conversions' };
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function track({ id, event, userId, anonId, page, slot, storyId, showingId, value, currency, orderId, source, country }) {
  if (!id) { const e = new Error('no_id'); e.status = 400; throw e; }
  if (!TRACK_EVENTS.includes(event)) { const e = new Error('bad_event'); e.status = 400; throw e; }
  const { AdEvent, AdConversion } = require('../models/platform.model');
  const adId = String(id);
  const who = userId ? String(userId) : '';
  const guest = who ? '' : String(anonId || '').slice(0, 80);
  const pageStr = String(page || '').slice(0, 80);
  const slotStr = String(slot || '').slice(0, 120);
  const storyStr = String(storyId || '').slice(0, 120);
  const showStr = String(showingId || '').slice(0, 80);
  const eventKey = (event === 'impression' || event === 'viewable') && showStr
    ? event + ':' + adId + ':' + showStr
    : null;

  if (event === 'conversion') {
    const oid = orderId ? String(orderId).slice(0, 120) : '';
    if (oid) {
      const exists = await AdConversion.findOne({ orderId: oid }).lean().catch(() => null);
      if (exists) return { ok: true, deduped: true };
    }
    const row = {
      adId, userId: who, anonId: guest,
      value: Math.max(0, Number(value) || 0),
      currency: String(currency || 'USD').slice(0, 8),
      page: pageStr, slot: slotStr, storyId: storyStr,
      source: source === 'postback' ? 'postback' : 'client',
    };
    if (oid) row.orderId = oid;
    try { await AdConversion.create(row); }
    catch (e) {
      if (e && e.code === 11000) return { ok: true, deduped: true };
      throw e;
    }
  }

  const day = new Date();
  day.setHours(0, 0, 0, 0);

  // Insert the raw row first for deduped events so a retry that races this
  // request loses on the unique index instead of double-counting AdStat.
  const eventRow = {
    adId, event, page: pageStr, slot: slotStr, storyId: storyStr,
    showingId: showStr, userId: who, anonId: guest,
  };
  if (eventKey) eventRow.eventKey = eventKey;
  if (eventKey) {
    try { await AdEvent.create(eventRow); }
    catch (e) {
      if (e && e.code === 11000) return { ok: true, deduped: true };
      throw e;
    }
  }

  const inc = {};
  inc[EVENT_INC[event]] = 1;
  if (event === 'conversion') {
    const v = Math.max(0, Number(value) || 0);
    if (v) inc.conversionValue = round2(v);
  }
  await AdStat.updateOne({ adId, day }, { $inc: inc }, { upsert: true });

  // Raw stream, fire-and-forget (TTL'd 90 days).
  if (!eventKey) {
    try { AdEvent.create(eventRow).catch(() => {}); } catch (e) { /* lifecycle never breaks tracking */ }
  }

  if (event === 'impression' || event === 'click') {
    try {
      await require('./ad-revenue.service').record({ id: adId, event, page: pageStr, slot: slotStr, storyId: storyStr, ts: Date.now(), country });
    } catch (e) { /* revenue ledger never breaks tracking */ }
  }
  if (who && event === 'click') {
    try { await AdClick.create({ userId: who, adId }); } catch (e) { /* analytics never break tracking */ }
  } else if (who && event === 'impression') {
    try {
      const d = new Date().toISOString().slice(0, 10);
      await AdView.updateOne(
        { userId: who, adId, day: d },
        { $setOnInsert: { userId: who, adId, day: d } },
        { upsert: true }
      );
    } catch (e) { /* analytics never break tracking */ }
  }
  return { ok: true };
}

/* Real per-slot performance for the marketing console: counts come from the
   raw event stream (guests included), value from attributed conversions.
   The window is either the last `days` days (default 30) or an explicit
   `from`/`to` date range (YYYY-MM-DD) so a campaign flight's reach can be
   read separately from the rolling total. Capped at 90 days (event TTL). */
async function performance({ days, page, from: fromRaw, to: toRaw }) {
  const { AdEvent, AdConversion } = require('../models/platform.model');
  const MAX = 90;
  const parseDay = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    // UTC day boundaries: the event grouping below is UTC ($dateToString
    // timezone UTC), so the range labels and the buckets stay aligned.
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return isNaN(d.getTime()) ? null : d;
  };
  const fromD = parseDay(fromRaw);
  const toD = parseDay(toRaw);
  let n, from, toEnd;
  if (fromD || toD) {
    from = fromD || new Date(toD.getTime() - (MAX - 1) * 86400000);
    toEnd = toD ? new Date(toD.getTime() + 86399999) : new Date();
    if (toEnd < from) { const t = from; from = toEnd; toEnd = t; }
    from.setUTCHours(0, 0, 0, 0);
    if ((toEnd - from) / 86400000 > MAX) {
      from = new Date(toEnd.getTime() - (MAX - 1) * 86400000);
      from.setUTCHours(0, 0, 0, 0);
    }
    n = Math.ceil((toEnd - from) / 86400000);
  } else {
    n = Math.min(Math.max(parseInt(days, 10) || 30, 1), MAX);
    const nowD = new Date();
    toEnd = nowD;
    const today = new Date(Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate()));
    from = new Date(today.getTime() - (n - 1) * 86400000);
  }
  const evMatch = { at: { $gte: from, $lte: toEnd } };
  if (page) evMatch.page = String(page);
  const convMatch = { createdAt: { $gte: from, $lte: toEnd } };
  if (page) convMatch.page = String(page);
  const viewerKey = { $cond: [{ $gt: ['$userId', ''] }, '$userId', '$anonId'] };
  const [counts, convs, daily, uniques, reach] = await Promise.all([
    AdEvent.aggregate([
      { $match: evMatch },
      { $group: { _id: { adId: '$adId', page: '$page', slot: '$slot', event: '$event' }, n: { $sum: 1 } } },
    ]),
    AdConversion.aggregate([
      { $match: convMatch },
      { $group: { _id: { adId: '$adId', page: '$page', slot: '$slot' }, n: { $sum: 1 }, value: { $sum: '$value' } } },
    ]),
    AdEvent.aggregate([
      { $match: evMatch },
      { $group: {
        _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: 'UTC' } }, event: '$event' },
        n: { $sum: 1 },
      } },
    ]),
    // Unique reach per creative+slot: distinct logged-in users / guests.
    AdEvent.aggregate([
      { $match: Object.assign({}, evMatch, { event: 'impression' }) },
      { $group: { _id: { adId: '$adId', page: '$page', slot: '$slot' }, viewers: { $addToSet: viewerKey } } },
      { $project: { n: { $size: { $setDifference: ['$viewers', ['']] } } } },
    ]),
    // Unique reach overall: union of viewer ids, not a sum of per-slot sets.
    AdEvent.aggregate([
      { $match: Object.assign({}, evMatch, { event: 'impression' }) },
      { $group: { _id: null, viewers: { $addToSet: viewerKey } } },
      { $project: { n: { $size: { $setDifference: ['$viewers', ['']] } } } },
    ]),
  ]);
  const rows = {};
  const row = (p, s, a) => {
    const k = String(p) + '\u0000' + String(s) + '\u0000' + String(a);
    if (!rows[k]) {
      rows[k] = {
        adId: String(a), page: String(p), slot: String(s),
        impressions: 0, viewables: 0, clicks: 0, completes: 0, skips: 0,
        conversions: 0, value: 0, uniqueViewers: 0,
      };
    }
    return rows[k];
  };
  // AdEvent stores the singular lifecycle name ('impression', 'click', …)
  // while the rollups read plural fields ('impressions', …). Map explicitly —
  // writing r[event] left every total at 0.
  const EVENT_FIELD = { impression: 'impressions', viewable: 'viewables', click: 'clicks', complete: 'completes', skip: 'skips', conversion: 'conversions' };
  counts.forEach(c => {
    const r = row(c._id.page, c._id.slot, c._id.adId);
    const f = EVENT_FIELD[c._id.event] || c._id.event;
    r[f] = (r[f] || 0) + c.n;
  });
  convs.forEach(c => {
    const r = row(c._id.page, c._id.slot, c._id.adId);
    r.conversions = c.n;
    r.value = round2(c.value);
  });
  uniques.forEach(u => {
    row(u._id.page, u._id.slot, u._id.adId).uniqueViewers = u.n || 0;
  });
  const pct = (n, d) => (d ? Math.min(100, round2((n / d) * 100)) : 0);
  const slots = Object.keys(rows).map(k => {
    const r = rows[k];
    return Object.assign(r, {
      ctr: pct(r.clicks, r.impressions),
      viewabilityRate: pct(r.viewables, r.impressions),
      completionRate: pct(r.completes, r.impressions),
      conversionRate: pct(r.conversions, r.clicks),
    });
  }).sort((a, b) => b.impressions - a.impressions);
  const totals = { impressions: 0, viewables: 0, clicks: 0, completes: 0, skips: 0, conversions: 0, value: 0 };
  slots.forEach(r => Object.keys(totals).forEach(k => { totals[k] += r[k] || 0; }));
  totals.value = round2(totals.value);
  totals.uniqueViewers = (reach[0] && reach[0].n) || 0;
  totals.ctr = pct(totals.clicks, totals.impressions);
  totals.viewabilityRate = pct(totals.viewables, totals.impressions);
  totals.completionRate = pct(totals.completes, totals.impressions);
  totals.conversionRate = pct(totals.conversions, totals.clicks);

  // Daily series for the trend chart + CSV (zero-filled so the axis is even).
  const byDay = {};
  daily.forEach(d => {
    const day = d._id.day;
    if (!byDay[day]) byDay[day] = { date: day, impressions: 0, viewables: 0, clicks: 0, completes: 0, skips: 0, conversions: 0 };
    byDay[day][d._id.event] = d.n;
  });
  const series = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    const key = d.toISOString().slice(0, 10);
    series.push(byDay[key] || { date: key, impressions: 0, viewables: 0, clicks: 0, completes: 0, skips: 0, conversions: 0 });
  }
  return { days: n, from: from.toISOString().slice(0, 10), to: toEnd.toISOString().slice(0, 10), totals, slots, series };
}

module.exports = { placement, placements, rewardedUnlockEnabled, savePlacement, pools, inventory, promos, track, performance, inventoryAll, createAd, updateAd, deleteAd, surfaces: registry.surfaces };
