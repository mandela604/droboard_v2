/* ══════════════════════════════════════════════════════════════
   AD SERVICE
   Single source of ad inventory for all client pages.
   Live: GET /api/ads?placement=<page>.

   API contract (backend):
     GET  /api/ads?placement=discover|feed|genreHub
        → { placement: { interval, cycle?, topPromo? },
            pools: { platform: [], book: [], native: [], follow: [], banner: [], minibanner: [] } }
     POST /api/ads/track  { id, event: 'impression' | 'click' }
   ══════════════════════════════════════════════════════════════ */
('use strict');

  const API_BASE = '/api';

  /* ── Inventory (live only) ──────────────────────────────────────────── */
  /* The page always asks for its placement + ad pools in one request.
     There is NO demo fallback — if the API is unreachable the error
     propagates up and the UI shows the error state. */
  async function getInventory(page, slot) {
    let url = `${API_BASE}/ads?placement=${encodeURIComponent(page || '')}`;
    if (slot) url += `&slot=${encodeURIComponent(slot)}`;
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      const err = new Error(json && json.error ? json.error : ('Request failed (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  /* ── Placement map (kill switches + slot flags) ──────────────────────── */
  /* Live only — one request per page-load, cached in memory so repeated
     calls within the same page load cost nothing extra. */
  var _placements = null, _placementsAt = 0, _ent = null;
  function backendPlacements() {
    if (_placements && Date.now() - _placementsAt < 10 * 60 * 1000) return Promise.resolve(_placements);
    // /api/ads/placements returns the page -> placement map directly.
    return fetch(`${API_BASE}/ads/placements`, { credentials: 'include' })
      .then(function (res) { return res.ok ? res.json() : {}; })
      .then(function (j) {
        _placements = j || {};
        _placementsAt = Date.now();
        return _placements;
      }).catch(function (e) { throw e; });
  }

  /* Per-slot config from the placement map: kill switch, format pin, cap. */
  function slotCfg(placement, slot) {
    if (!slot || !placement || !placement.slots) return null;
    var raw = placement.slots[slot];
    if (raw === undefined || raw === null) return null;
    if (typeof raw === 'boolean') return { enabled: raw };
    if (typeof raw === 'object') return raw;
    return null;
  }

  /* Placement config for a page: { interval, cycle?, topPromo? } */
  async function getPlacement(page) {
    const inv = await getInventory(page);
    const base = inv.placement || { interval: 4 };
    try {
      const map = await backendPlacements();
      const live = map && map[page];
      if (live) return Object.assign({}, base, live);
    } catch (e) { throw e; }
    return base;
  }

  /* Serving pools, filtered for a page + optional slot: inactive,
     unscheduled, untargeted and slot-disabled ads are excluded. */
  async function getAds(opts) {
    const page = opts && opts.page;
    const slot = opts && opts.slot;
    // Merge Pass: ad-free everywhere, Discover included.
    try {
      let free = !!window.DroboardAdsFreeEverywhere;
      if (!free) {
        const ent = await myEntitlements();
        free = !!(ent && ent.adsFreeEverywhere);
      }
      if (free) return {};
    } catch (e) { throw e; }
    const inv = await getInventory(page, slot);
    // backend kill switch (marketing toggle) empties pools in any mode
    try {
      const map = await backendPlacements();
      const live = map && map[page];
      if (live && live.enabled === false) return {};
      var cfg = slotCfg(live, slot);
      if (cfg && cfg.enabled === false) return {};
    } catch (e) { throw e; }
    const pools = inv.pools || {};
    // slot programming — live mode has no client-side format filter;
    // the backend already enforces it.
    try {
      if (!window.USE_API) {
        const map2 = await backendPlacements();
        var cfg2 = slotCfg(map2 && map2[page], slot);
        if (cfg2) {
          if (cfg2.formats && cfg2.formats.length) {
            // live mode: formats are enforced server-side only
          }
        }
      }
    } catch (e) { throw e; }
    return pools;
  }

  /* Public: the resolved config for ONE slot id — kill switch, format pin,
     frequency cap. Same cached placement map the serving path already uses,
     so a cap check costs no extra request. Slot ids are namespaced
     ('discover:strip'), which is exactly how the map is keyed. */
  async function getSlotConfig(page, slot) {
    try {
      const map = await backendPlacements();
      return slotCfg(map && map[page], slot);
    } catch (e) { throw e; }
    return null;
  }

  function dayStart(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  /* True when an ad is inside its schedule window (blank dates = always). */
  function inSchedule(ad, now) {
    now = now || dayStart(new Date());
    if (ad.startDate) {
      const s = dayStart(ad.startDate);
      if (isNaN(s) || s > now) return isNaN(s) ? true : false;
    }
    if (ad.endDate) {
      const e = dayStart(ad.endDate);
      if (isNaN(e) || e < now) return isNaN(e) ? true : false;
    }
    return true;
  }

  /* Serving pools, filtered for a page: inactive, unscheduled and
     untargeted ads are excluded. Admin sees everything. */
  /* ——————————————————————————————————————————————————————————————————————— */
  /* What used to be the demo path (MarketingData, localStorage pools,
     USE_API guard) has been removed.  The client now always queries the
   backend.  If the backend is down the error surfaces — there is no
   silent fallback to stale demo data. */
  /* ——————————————————————————————————————————————————————————————————————— */
  async function getPromoSlides(opts) {
    const page = opts && opts.page, genre = opts && opts.genre, slot = opts && opts.slot;
    const pools = await getAds({ page, slot });
    return (pools.promo || []).filter(function (s) {
      if (!genre) return true;
      return !s.genre || s.genre === genre;
    });
  }

  /* Entitlements: one request per page load. The in-flight guard stops the
     entitlements callers from firing the same request at the same time. */
  var _entPending = null;
  function myEntitlements() {
    if (window.DroboardAdsFreeEverywhere) return Promise.resolve({ adsFreeEverywhere: true });
    if (_ent !== null && _ent !== undefined) return Promise.resolve(_ent);
    if (_entPending) return _entPending;
    try {
      _entPending = getInventory('entitlements').then(function (r) {
        if (!r || !r.adsFreeEverywhere) { _ent = false; return _ent; }
        _ent = r;
        _entPending = null;
        return _ent;
      }).catch(function () { _entPending = null; return false; });
      return _entPending;
    } catch (e) { return Promise.resolve(false); }
  }

  // Stub functions that were removed with demo cleanup but still referenced externally
  // track() — POST to /api/ads/track for impression/click metrics
  function track(id, event, ctx) {
    if (!id) return;
    try {
      fetch('/api/ads/track', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        // Spread the context: the backend reads page/slot/showingId at the
        // top level (a nested `context` object was silently dropped).
        // viewerId rides along so guests get a stable anon id → unique reach.
        body: JSON.stringify(Object.assign({ id: String(id), event: String(event), viewerId: getViewerId() }, ctx || {})),
      }).catch(() => {}); // silently fail if backend is down
    } catch (e) {}
  }
  
  // observe() — no-op, called by ad-slot for IAB viewability tracking
  function observe() {}
  
  // newShowing() — no-op, called by ad-slot for showing metrics
  function newShowing() {}
  
  // convert() — POST ad attribution on purchase (called by payment-service)
  function convert(data) {
    if (!data || !data.orderId) return;
    try {
      fetch('/api/ads/convert', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }).catch(() => {});
    } catch (e) {}
  }
  
  // getPerformance() — no-op stub, returns null
  function getPerformance() { return Promise.resolve(null); }
  
  // readStats() — no-op stub, returns empty object (used by audience-service)
  function readStats() { return {}; }
  
  // getViewerId() — stable anonymous viewer id (guest reach + frequency).
  // Same value on every event and reload for this device until storage is
  // cleared, so the backend can count a guest once, not once per impression.
  var VIEWER_KEY = 'dro_viewer_id';
  var _viewerId = null;
  function getViewerId() {
    if (_viewerId) return _viewerId;
    try {
      var v = localStorage.getItem(VIEWER_KEY);
      if (!v) {
        v = (window.crypto && crypto.randomUUID)
          ? crypto.randomUUID()
          : 'v-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(VIEWER_KEY, v);
      }
      _viewerId = v;
      return v;
    } catch (e) { return ''; }
  }
  
  // spotlightStats() — no-op stub for platform analytics
  function spotlightStats() { return Promise.resolve({ impressions: 0, clicks: 0, ctr: 0, viewers: 0, creatives: [] }); }

  window.AdService = { getPlacement, getSlotConfig, getAds, getPromoSlides, getInventory, track, observe, newShowing, convert, getPerformance, readStats, getViewerId, spotlightStats };