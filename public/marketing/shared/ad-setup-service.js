/* ===============================================================
   AD SETUP SERVICE — full-page ad setup (call-and-render).
   Page (ad-setup.html) is markup + mounts only; all logic lives here.
   Steps: 1 Format → 2 Creative → 3 Placement → 4 Audience →
   5 Schedule → 6 Review, with a sticky live preview fed by the same
   ad-card / promo-slider components client pages use.
   ?edit=<format>:<id> edits an existing ad. Save goes through
   MarketingData.saveAd (dro_ads_override in demo, API when live).
   =============================================================== */
(function () {
  'use strict';

  var STEPS = ['Campaign', 'Creative', 'Placement', 'Audience', 'Schedule', 'Review'];
  var D = window.AdSetupData || {};
  var GOALS = D.GOALS || [];
  var FORMATS = D.FORMATS || [];
  var PAGES = D.PAGES || [];
  var FIELDS = D.FIELDS || {};
  /* Segments come from the shared audience-rules store (editable in Ad
     Manager). Cached per page load — the picker and labels read the same
     list the editor writes, so nothing here holds its own copy. */
  var _segs = null;
  function segments() {
    if (!_segs) _segs = (typeof D.segments === 'function' && D.segments()) || [];
    return _segs;
  }
  var _segMap = null;
  /* Labels and validation see retired segments too: an ad saved before a
     retirement keeps its targeting (and its wording) instead of silently
     losing the segment when the wizard is reopened. */
  function SEG_MAP() {
    if (!_segMap) {
      _segMap = {};
      (window.DroboardAudienceRules ? DroboardAudienceRules.all({ includeRetired: true }) : segments())
        .forEach(function (s) { _segMap[s.id] = s; });
    }
    return _segMap;
  }
  var GENRES = D.GENRES || [];
  var COUNTRIES = D.TRACKED_COUNTRIES || [];
  var SPOT_KINDS = D.SPOT_KINDS || [];
  var BOARD_TYPES = D.SPOT_BOARD_TYPES || [];
  var BOARD_PERIODS = D.SPOT_PERIODS || [];

  /* Slot registry per surface — shared with the ad manager (ad-setup-data).
     An ad with an empty slots list serves on every slot of its pages. */
  var PAGE_SLOTS = D.PAGE_SLOTS || {
    feed: [{ id: 'feed:in-feed', label: 'In-feed' }],
    discover: [{ id: 'discover:strip', label: 'Strip' }],
    fullReader: [{ id: 'fullReader:top', label: 'Top' }, { id: 'fullReader:center', label: 'Center (mid-chapter)' }, { id: 'fullReader:bottom', label: 'Bottom' }],
    scrollReader: [{ id: 'scrollReader:top', label: 'Top' }, { id: 'scrollReader:center', label: 'Center (mid-chapter)' }, { id: 'scrollReader:bottom', label: 'Bottom' }],
  }; /* profile has page-level targeting only — no ad slot renders there */
  function pageSlots(pageId) { return PAGE_SLOTS[pageId] || []; }
  function pageLabel(pageId) {
    for (var i = 0; i < PAGES.length; i++) if (PAGES[i].id === pageId) return PAGES[i].label;
    return pageId;
  }

  var _step = 0;
  var _draft = null;
  var _slotsDirty = false;
  var _campaigns = [];
  var _editId = null;
  var _imgDataUrl = '';
  var _promoHandle = null;
  var _saving = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtN(n) { return Number(n || 0).toLocaleString('en-US'); }
  function curSym(cur) { return { NGN: '₦', GBP: '£' }[cur] || '$'; }
  function billingCur() { return (window.DroboardAdPricing && DroboardAdPricing.active()) || 'NGN'; }
  function $(id) { return document.getElementById(id); }
  function toast(m) {
    var t = $('suToast');
    if (!t) return;
    t.textContent = m;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }
  function setErr(m) { var el = $('suErr'); if (el) el.textContent = m || ''; }
  function adTitleOf(f) { return (f && (f.title || f.heading || f.headline || f.brand || f.name)) || ''; }

  function blankDraft(format) {
    _slotsDirty = false;
    return {
      format: format || 'platform', fields: {}, campaign: '',
      /* One flow owns the buy too: the campaign is created here, from the
         objective + surfaces + dates + budget this form already holds.
         campNew=false is the Facebook "add to existing campaign" case. */
      campNew: true, campName: '', campHasBudget: false, campBudget: 0,
      kind: format === 'spotlight' ? 'story' : '',
      pages: PAGES.map(function (p) { return p.id; }),
      slots: [],
      segments: [], genres: [], countries: [], offerRef: null,
      startDate: '', endDate: '', active: true,
    };
  }
  function draftFromAd(ad, format) {
    var d = blankDraft(format);
    if (!ad) return d;
    (FIELDS[d.format] || []).forEach(function (f) {
      if (ad[f[0]] != null) d.fields[f[0]] = String(ad[f[0]]);
    });
    if (ad.url != null) d.fields.url = String(ad.url);
    if (d.format === 'spotlight') {
      d.kind = (ad.kind === 'user' || ad.promoKind === 'user') ? 'user'
        : (ad.kind === 'board' || ad.boardType) ? 'board'
          : ad.kind === 'promo' ? 'promo' : 'story';
      if (ad.boardType != null) d.fields.boardType = String(ad.boardType);
      if (ad.period != null) d.fields.period = String(ad.period);
    }
    d.campaign = ad.campaign || '';
    d.campNew = !d.campaign;
    d.campName = (d.campaign && campOf(d.campaign) && campOf(d.campaign).name) || '';
    d.pages = Array.isArray(ad.pages) && ad.pages.length ? ad.pages.slice() : PAGES.map(function (p) { return p.id; });
    d.slots = Array.isArray(ad.slots) ? ad.slots.slice() : [];
    _slotsDirty = d.slots.length > 0;
    var aud = ad.audience || {};
    d.segments = Array.isArray(aud.segments) ? aud.segments.filter(function (id) { return !!SEG_MAP()[id]; }) : [];
    d.genres = Array.isArray(aud.genres) ? aud.genres.slice() : [];
    d.countries = Array.isArray(aud.countries) ? aud.countries.slice() : [];
    d.offerRef = (ad.offerRef && ad.offerRef.id) ? { kind: ad.offerRef.kind || 'offer', id: String(ad.offerRef.id), name: ad.offerRef.name || ad.offerRef.id } : null;
    d.startDate = ad.startDate || '';
    d.endDate = ad.endDate || '';
    d.active = ad.active !== false;
    return d;
  }

  /* ── Step bodies ── */
  function goalForFormat(fmt) {
    var kind = fmt === 'spotlight' ? (_draft.kind || 'story') : '';
    var fallback = '';
    for (var i = 0; i < GOALS.length; i++) {
      if (GOALS[i].format !== fmt) continue;
      if (!GOALS[i].spotKind) { if (!fallback) fallback = GOALS[i].id; continue; }
      if (kind && GOALS[i].spotKind === kind) return GOALS[i].id;
    }
    return fallback;
  }
  /* The goal picked below IS the campaign objective — the old Campaigns
     wizard asked for it twice, which is why the two pages were confusing. */
  var OBJ_FOR = {
    story: 'story-reads', author: 'followers', offer: 'inner-circle',
    sponsored: 'brand-awareness', brand: 'brand-awareness', miniBanner: 'brand-awareness',
    slider: 'brand-awareness', spotlight: 'story-reads', leaderboard: 'engagement',
    referral: 'engagement', network: 'brand-awareness',
  };

  function objectiveOf(goalId) { return OBJ_FOR[goalId] || 'brand-awareness'; }
  function currentGoalId() { return goalForFormat(_draft.format) || ''; }
  function objectiveLine() {
    return 'Objective: <b>' + esc(objectiveOf(currentGoalId()).replace(/-/g, ' ')) + '</b> · the surfaces you tick in Placement and the dates in Schedule become this campaign\'s buy.';
  }

  function bodyCampaignBuy() {
    var d = _draft;
    var obj = objectiveOf(currentGoalId());
    var html = '<div style="border-top:1px solid var(--input-border);margin:18px 0 0;padding-top:16px">' +
      '<label class="f-lbl">Campaign' +
      '<div class="fmt-grid" style="grid-template-columns:1fr 1fr;margin-top:6px">' +
      '<button type="button" class="fmt-card' + (d.campNew ? ' on' : '') + '" data-campnew="1"><i class="fas fa-plus"></i><div><div class="fmt-t">New campaign</div><div class="fmt-d">This ad is its own buy</div></div></button>' +
      '<button type="button" class="fmt-card' + (!d.campNew ? ' on' : '') + '" data-campnew="0"><i class="fas fa-link"></i><div><div class="fmt-t">Add to existing</div><div class="fmt-d">Share a buy already paid for</div></div></button>' +
      '</div></label>';
    if (d.campNew) {
      html += '<label class="f-lbl">Campaign name<input class="f-inp" id="suCampName" placeholder="e.g. October story push" maxlength="80" value="' + esc(d.campName) + '"/></label>' +
        '<div id="suObj" style="font-size:11px;color:var(--text-faint);margin:-4px 0 12px">' + objectiveLine() + '</div>' +
        '<label class="pg-check" style="display:inline-flex;margin-bottom:12px"><input type="checkbox" id="suCampBudgetOn"' + (d.campHasBudget ? ' checked' : '') + '/> Set a budget</label>' +
        (d.campHasBudget
          ? '<label class="f-lbl">Budget (' + billingCur() + ')<input class="f-inp" id="suCampBudget" type="number" min="0" step="500" value="' + (+d.campBudget || 0) + '"/></label>'
          : '<div style="font-size:11px;color:var(--text-faint);margin:-4px 0 12px">No budget — nothing is charged for this campaign.</div>');
    } else {
      html += '<label class="f-lbl">Existing campaign' +
        '<select class="f-inp" id="suCampaign"><option value="">Choose a campaign…</option>' +
        _campaigns.map(function (c) {
          return '<option value="' + esc(c.id) + '"' + (String(c.id) === String(d.campaign || '') ? ' selected' : '') + '>' + esc((c.name || c.id) + ' · ' + (c.status || 'draft')) + '</option>';
        }).join('') + '</select></label>' +
        '<div style="font-size:11px;color:var(--text-faint);margin:-4px 0 12px">Its bought surfaces and dates are enforced in the next steps — you cannot overspend someone else\'s buy.</div>';
    }
    return html + '</div>';
  }

  function bodyGoal() {
    var sel = goalForFormat(_draft.format);
    return '<div class="fmt-grid">' + GOALS.map(function (g) {
      return '<button type="button" class="fmt-card' + (sel === g.id ? ' on' : '') + '" data-goal="' + g.id + '">' +
        '<i class="fas ' + g.icon + '"></i>' +
        '<div><div class="fmt-t">' + esc(g.label) + '</div><div class="fmt-d">' + esc(g.desc) + '</div></div>' +
      '</button>';
    }).join('') + '</div>' +
    '<div style="font-size:11px;color:var(--text-faint);margin-top:10px">Each goal picks the right card — you can still switch format here, creative adapts.</div>' +
    bodyCampaignBuy();
  }
  function bodyCreative() {
    var fmt = _draft.format;
    var kind = _draft.kind || 'story';
    // Search boxes are tied to format: stories on book, offers on
    // platform, users on follow. Spotlight can promote either.
    var html = '';
    if (fmt === 'spotlight') {
      html += '<label class="f-lbl">What are you promoting?' +
        '<div class="fmt-grid" style="grid-template-columns:1fr 1fr;margin-top:6px">' +
          SPOT_KINDS.map(function (k) {
            return '<button type="button" class="fmt-card' + (kind === k.id ? ' on' : '') + '" data-spot-kind="' + k.id + '"><i class="fas ' + k.icon + '"></i><div><div class="fmt-t">' + esc(k.label) + '</div><div class="fmt-d">' + esc(k.desc) + '</div></div></button>';
          }).join('') +
        '</div></label>';
    }
    if (fmt === 'book' || (fmt === 'spotlight' && kind === 'story')) {
      html += '<label class="f-lbl">Promote a platform story (fills the form)' +
        '<input class="f-inp" id="suStorySearch" placeholder="Search title or author…" value=""/></label>' +
        '<div class="story-hits" id="suStoryHits"></div>';
    }
    if (fmt === 'platform') {
      html += '<label class="f-lbl">Promote a Finance offer (fills the form — coin package, bundle or subscription)' +
        '<input class="f-inp" id="suOfferPickSearch" placeholder="Search offers…" value=""/></label>' +
        '<div class="story-hits" id="suOfferPickHits"></div>';
    }
    if (fmt === 'follow' || (fmt === 'spotlight' && kind === 'user')) {
      html += '<label class="f-lbl">Promote a user (fills the form)' +
        '<input class="f-inp" id="suUserSearch" placeholder="Search name or handle…" value=""/></label>' +
        '<div class="story-hits" id="suUserHits"></div>';
    }
    if (fmt === 'spotlight' && kind === 'board') {
      html += '<div style="display:flex;gap:10px">' +
        '<label class="f-lbl" style="flex:1">Board<select class="f-inp" data-k="boardType" style="margin-top:5px">' +
          BOARD_TYPES.map(function (t) { return '<option value="' + t.id + '"' + ((_draft.fields.boardType || 'writers') === t.id ? ' selected' : '') + '>' + esc(t.label) + '</option>'; }).join('') +
        '</select></label>' +
        '<label class="f-lbl" style="flex:1">Period<select class="f-inp" data-k="period" style="margin-top:5px">' +
          BOARD_PERIODS.map(function (p) { return '<option value="' + p.id + '"' + ((_draft.fields.period || 'last_week') === p.id ? ' selected' : '') + '>' + esc(p.label) + '</option>'; }).join('') +
        '</select></label>' +
      '</div>' +
      '<div style="font-size:11px;color:var(--text-faint);margin:-2px 0 10px">Runs like a status: one top-3 spot at a time, auto-advancing with Next and a podium picker.</div>';
    }
    if (fmt === 'spotlight' && kind === 'promo') {
      html += '<div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">' +
        '<button type="button" class="btn-ghost" id="suReferPreset" style="padding:8px 12px;font-size:11px"><i class="fas fa-user-plus"></i> Refer a friend preset</button>' +
        '<button type="button" class="btn-ghost" id="suCoinsPreset" style="padding:8px 12px;font-size:11px"><i class="fas fa-coins"></i> Coin offer preset</button>' +
      '</div>';
    }
    var defs = fmt === 'spotlight'
      ? (kind === 'user' ? (FIELDS.spotlightUser || [])
        : kind === 'board' ? (FIELDS.spotlightBoard || [])
          : kind === 'promo' ? (FIELDS.spotlightPromo || [])
            : (FIELDS.spotlightStory || []))
      : (FIELDS[fmt] || []);
    html += defs.map(function (f) {
      var key = f[0], label = f[1], type = f[2];
      var val = _draft.fields[key] || '';
      if (type === 'area') return '<label class="f-lbl">' + esc(label) + '<textarea class="f-inp" data-k="' + key + '" rows="2">' + esc(val) + '</textarea></label>';
      if (type === 'img') {
        return '<label class="f-lbl">' + esc(label) +
          '<input class="f-inp" data-k="' + key + '" value="' + esc(val) + '" placeholder="https://…"/>' +
          '<span class="f-row"><input type="file" id="suFile" accept="image/*" class="f-file"/>' +
          '<img id="suImgPreview" class="f-preview" src="' + esc(val) + '" style="' + (val ? '' : 'display:none') + '"/></span></label>';
      }
      return '<label class="f-lbl">' + esc(label) + '<input class="f-inp" data-k="' + key + '" value="' + esc(val) + '"/></label>';
    }).join('');
    var urlPlaceholder = fmt === 'spotlight'
      ? (kind === 'user' ? 'profile.html?u=handle'
        : kind === 'board' ? 'leaderboard.html (default)'
          : kind === 'promo' ? 'refer.html — or any link / https://…'
            : 'bridge.html?id=story-id')
      : 'https://…';
    html += '<label class="f-lbl">Destination URL — where readers go when they tap the card or CTA' +
      '<input class="f-inp" data-k="url" value="' + esc(_draft.fields.url || '') + '" placeholder="' + esc(urlPlaceholder) + '"/></label>';
    if (fmt === 'embed') {
      html += '<div style="font-size:11px;line-height:1.5;color:#b45309;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3);border-radius:8px;padding:8px 10px;margin-top:8px">Only paste from ad networks you trust. Async tags work; legacy document.write tags do not.</div>' +
        '<div style="margin-top:10px"><div style="font-size:11px;font-weight:800;color:var(--text-muted);margin-bottom:6px">Live preview (sandboxed)</div>' +
        '<iframe id="suEmbedPreview" title="Ad preview" sandbox="allow-scripts" style="width:100%;min-height:120px;border:1px solid var(--input-border);border-radius:8px;background:#fff"></iframe></div>';
    }
    return html;
  }
  /* ── Campaign ↔ ad ──
     The campaign is the buy (objective, surfaces, budget, window); this form
     is the delivery. When one is attached, Placement and Schedule are
     narrowed to what was bought — so the two can never disagree about a slot. */
  function campOf(id) {
    if (!id) return null;
    for (var i = 0; i < _campaigns.length; i++) {
      if (String(_campaigns[i].id) === String(id)) return _campaigns[i];
    }
    return null;
  }
  function campPages(c) {
    if (!c || !c.placements || !c.placements.length) return null; // null = unconstrained
    var out = [];
    c.placements.forEach(function (raw) {
      var pid = D.surfaceFromLegacy ? D.surfaceFromLegacy(raw) : raw;
      if (String(raw).indexOf(':') !== -1) pid = String(raw).split(':')[0];
      if (out.indexOf(pid) === -1) out.push(pid);
    });
    return out;
  }
  function campSlots(c) {
    if (!c) return null;
    if (c.slots && c.slots.length) return c.slots.slice();
    if (c.placements && c.placements.length && D.campaignSlotIds) return D.campaignSlotIds(c.placements);
    return null;
  }
  function campWindow(c) {
    if (!c) return null;
    if (!c.startDate && !c.endDate) return null;
    return { start: c.startDate || '', end: c.endDate || '' };
  }
  function campStatusLine(c) {
    if (!c) return '';
    var bits = [c.status || 'draft'];
    if (c.hasBudget || c.budget) bits.push(curSym(c.currency) + fmtN(c.budget || 0) + ' · spent ' + fmtN(c.spent || 0));
    if (c.startDate || c.endDate) bits.push((c.startDate || '…') + ' → ' + (c.endDate || '…'));
    return bits.join(' · ');
  }
  function bodyPlacement() {
    var camp = campOf(_draft.campaign);
    var allowed = campPages(camp);
    /* The campaign is chosen back in step 1, so this step is only about
       surfaces — and they mean different things depending on that choice:
       a new campaign buys exactly what is ticked here, an existing one has
       already bought its slots and cannot be overspent. */
    var html = '';
    if (!_draft.campNew && camp) {
      var blocked = ['draft', 'pending', 'rejected', 'paused', 'ended'].indexOf(String(camp.status)) !== -1;
      html += '<div style="font-size:11px;line-height:1.5;padding:8px 10px;border-radius:8px;margin:2px 0 10px;' +
        (blocked ? 'color:#b45309;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3)'
          : 'color:var(--text-muted);background:var(--input-bg,rgba(0,0,0,.03));border:1px solid var(--input-border)') + '">' +
        '<b>' + esc(camp.name || camp.id) + '</b> — ' + esc(campStatusLine(camp)) +
        (allowed ? '<br>Buying ' + allowed.length + ' surface' + (allowed.length === 1 ? '' : 's') + '; slots below are its entitlement.'
          : '<br>No surfaces recorded on this campaign — placement is unconstrained.') +
        (blocked ? '<br><b>This campaign is ' + esc(camp.status) + '</b> — the ad can be saved, but it will not serve until the campaign is live.' : '') +
        '</div>';
    } else if (!_draft.campNew) {
      html += '<div style="font-size:11px;color:#b45309;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3);border-radius:8px;padding:8px 10px;margin:2px 0 10px">No campaign picked in step 1 yet — go back and choose one, or this saves as a house ad.</div>';
    } else {
      html += '<div style="font-size:11px;color:var(--text-faint);margin:2px 0 10px">These surfaces are what <b>' + esc(_draft.campName || 'the new campaign') + '</b> buys. Bounded by the Placements kill-switches.</div>';
    }
    html += '<div class="f-lbl" style="margin-bottom:6px">Shows on</div><div class="pg-row">' +
      PAGES.map(function (p) {
        var on = _draft.pages.indexOf(p.id) !== -1;
        var offLimits = allowed && allowed.indexOf(p.id) === -1;
        return '<label class="pg-check"' + (offLimits ? ' style="opacity:.38" title="not bought by ' + esc(camp ? camp.name || camp.id : '') + '"' : '') + '>' +
          '<input type="checkbox" data-pg="' + p.id + '"' + (on ? ' checked' : '') + (offLimits ? ' disabled' : '') + '/> ' + esc(p.label) + '</label>';
      }).join('') + '</div>';
    html += '<div id="suSlots" style="margin-top:4px">' + slotRowsHtml() + '</div>';
    return html;
  }
  function slotAllowed(sid) {
    var camp = campOf(_draft.campaign);
    var bought = campSlots(camp);
    return !bought || bought.indexOf(sid) !== -1;
  }
  function camp() { return campOf(_draft.campaign); }
  function slotOn(sid) {
    if (!_draft.slots.length && !_slotsDirty) return true; // default: every slot
    return _draft.slots.indexOf(sid) !== -1;
  }
  function slotRowsHtml() {
    var html = '<div class="f-lbl" style="margin:10px 0 6px">Slots — per checked surface (leave all ticked for every slot)</div>';
    var any = false;
    _draft.pages.forEach(function (pid) {
      var slots = pageSlots(pid);
      if (!slots.length) return;
      any = true;
      html += '<div style="margin-bottom:8px"><div style="font-size:11px;font-weight:800;margin-bottom:4px">' + esc(pageLabel(pid)) + '</div><div class="pg-row">' +
        slots.map(function (s) {
          var offLimits = !slotAllowed(s.id);
          return '<label class="pg-check"' + (offLimits ? ' style="opacity:.38" title="slot not bought by the campaign"' : '') + '>' +
            '<input type="checkbox" data-slot="' + esc(s.id) + '"' + (slotOn(s.id) && !offLimits ? ' checked' : '') + (offLimits ? ' disabled' : '') + '/> ' + esc(s.label) + '</label>';
        }).join('') + '</div></div>';
    });
    if (!any) html += '<div style="font-size:11px;color:var(--text-faint)">Check a surface above to pick its slots.</div>';
    return html;
  }
  function ensureExplicitSlots() {
    if (_slotsDirty) return;
    _slotsDirty = true;
    var all = [];
    _draft.pages.forEach(function (pid) {
      pageSlots(pid).forEach(function (s) { if (all.indexOf(s.id) === -1 && slotAllowed(s.id)) all.push(s.id); });
    });
    _draft.slots = all;
  }
  /* Attach a campaign -> drop anything outside its entitlement, so what the
     wizard shows and what the ad will actually do can't diverge. */
  function pruneToCampaign() {
    var pages = campPages(camp());
    if (pages) _draft.pages = _draft.pages.filter(function (p) { return pages.indexOf(p) !== -1; });
    var bought = campSlots(camp());
    if (bought) {
      _draft.slots = _draft.slots.filter(function (s) { return bought.indexOf(s) !== -1; });
      if (_draft.slots.length) _slotsDirty = true;
    }
    /* Dates travel with the campaign: a stale window from the previous one
       would fail the Schedule validator the moment it renders. */
    var win = campWindow(camp());
    if (win) {
      if (!_draft.startDate || _draft.startDate < win.start || _draft.startDate > win.end) _draft.startDate = win.start;
      if (!_draft.endDate || _draft.endDate > win.end || _draft.endDate < win.start) _draft.endDate = win.end;
    }
  }
  function reachLabel(est) {
    var bits = [];
    if (est.sets) bits.push(est.sets + ' targeting set' + (est.sets === 1 ? '' : 's'));
    if (_draft.countries.length) bits.push(_draft.countries.join(', '));
    return 'Estimated reach' + (bits.length ? ' · ' + bits.join(' · ') : ' · everyone (no targeting)');
  }
  function bodyAudience() {
    var est = D.estimateAudience({ segments: _draft.segments, genres: _draft.genres, countries: _draft.countries });
    var html = '<div class="f-lbl" style="margin-bottom:6px">Behavior segments (multi-select)</div>' +
      '<div class="seg-grid">' + segments().map(function (s) {
        var on = _draft.segments.indexOf(s.id) !== -1;
        return '<button type="button" class="seg-card' + (on ? ' on' : '') + '" data-seg="' + s.id + '">' +
          '<div class="seg-top"><i class="fas ' + s.icon + '" style="color:' + s.color + '"></i>' +
          '<span class="seg-t">' + esc(s.label) + '</span>' +
          '<span class="seg-r">' + (s.reach > 0 ? '~' + fmtN(s.reach) : '—') + '</span></div>' +
          '<div class="seg-d">' + esc(s.desc) + '</div>' +
        '</button>';
      }).join('') + '</div>';
    html += '<div class="f-lbl" style="margin:12px 0 6px">Genre audiences (multi-select, optional)</div>' +
      '<div class="chips">' + GENRES.map(function (g) {
        var on = _draft.genres.indexOf(g.name) !== -1;
        return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-gen="' + esc(g.name) + '">' + esc(g.name) + ' · ' + fmtN(g.count) + '</button>';
      }).join('') + '</div>';
    html += '<div class="f-lbl" style="margin:12px 0 6px">Countries (tracked only — scales reach, empty = all)</div>' +
      '<div class="chips">' + COUNTRIES.map(function (c) {
        var on = _draft.countries.indexOf(c.code) !== -1;
        return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-country="' + c.code + '">' + esc(c.name) + '</button>';
      }).join('') + '</div>';
    html += '<div class="f-lbl" style="margin:12px 0 6px">Promoted offer</div>' +
      '<div id="suOfferPicked">' + offerPickedHtml() + '</div>' +
      '<div style="font-size:10.5px;color:var(--text-faint);margin-top:2px">Offers attach in Step 2 Creative — bundles live under the Platform format, never here.</div>';
    html += '<div class="reach"><div class="reach-n">' + (est.reach > 0 ? '~' + fmtN(est.reach) : '—') + '</div>' +
      '<div class="reach-l">' + esc(reachLabel(est)) + '</div></div>';
    return html;
  }
  function offerPickedHtml() {
    var r = _draft.offerRef;
    if (!r) return '<div style="font-size:11px;color:var(--text-faint)">No offer attached — pick one in Step 2 (Platform format).</div>';
    return '<span class="picked-chip">' + esc(r.name) +
      ' <span style="opacity:.75">(' + esc(r.kind) + ')</span>' +
      ' <button type="button" data-offer-clear="1">Remove</button></span>';
  }
  function bodySchedule() {
    var win = campWindow(camp());
    var html = '<div style="display:flex;gap:10px">' +
        '<label class="f-lbl" style="flex:1">Start date<input type="date" class="f-inp" id="suStart" value="' + esc(_draft.startDate) + '"' +
          (win ? ' min="' + esc(win.start || '') + '" max="' + esc(win.end || '') + '"' : '') + '/></label>' +
        '<label class="f-lbl" style="flex:1">End date<input type="date" class="f-inp" id="suEnd" value="' + esc(_draft.endDate) + '"' +
          (win ? ' min="' + esc(win.start || '') + '" max="' + esc(win.end || '') + '"' : '') + '/></label>' +
      '</div>';
    if (win) {
      html += '<div style="font-size:11px;color:var(--text-muted);margin-top:6px">Campaign window: ' +
        esc((win.start || '…') + ' → ' + (win.end || '…')) + ' — legs outside it will not serve.</div>';
    }
    html += '<label class="pg-check" style="margin-top:4px"><input type="checkbox" id="suActive"' + (_draft.active ? ' checked' : '') + '/> Live immediately</label>' +
      '<div style="font-size:11px;color:var(--text-faint);margin-top:8px">A dated schedule means “not live right now” — Live gets unchecked automatically.</div>';
    return html;
  }
  function offerText() {
    var r = _draft.offerRef;
    if (!r) return 'None';
    return r.name + ' (' + r.kind + ')';
  }
  function bodyReview() {
    var f = { label: _draft.format };
    FORMATS.forEach(function (x) { if (x.id === _draft.format) f = x; });
    var title = adTitleOf(_draft.fields);
    if (!title && _draft.format === 'spotlight' && _draft.kind === 'board') {
      var bt = _draft.fields.boardType || 'writers';
      title = 'Auto — top 3 ' + bt + ' (' + (_draft.fields.period || 'last_week').replace(/_/g, ' ') + ')';
    }
    if (_draft.format === 'spotlight') title = title || '(untitled)';
    var c = camp();
    var campName = _draft.campNew
      ? (_draft.campName || 'New campaign') + ' — created by this save · objective ' + objectiveOf(currentGoalId()).replace(/-/g, ' ') +
        (_draft.campHasBudget ? ' · budget ' + curSym(billingCur()) + fmtN(_draft.campBudget) : ' · no budget')
      : 'None';
    if (c) campName = (c.name || c.id) + ' — ' + campStatusLine(c);
    if (c && !c.budget) campName += ' · no budget set';
    var est = D.estimateAudience({ segments: _draft.segments, genres: _draft.genres, countries: _draft.countries });
    var audLine = !_draft.segments.length && !_draft.genres.length
      ? 'Everyone (no targeting)'
      : _draft.segments.map(function (id) { return SEG_MAP()[id] ? SEG_MAP()[id].label : id; })
        .concat(_draft.genres.map(function (g) { return g + ' readers'; })).join(', ');
    if (_draft.countries.length) audLine += ' · ' + _draft.countries.join(', ');
    var sched = (_draft.startDate || _draft.endDate) ? ((_draft.startDate || '…') + ' → ' + (_draft.endDate || '…')) : 'Always on';
    return '<div class="rev">' +
      '<div><b>Format:</b> ' + esc(f.label) + '</div>' +
      '<div><b>Creative:</b> ' + esc(title || '(untitled)') + '</div>' +
      '<div><b>Destination:</b> ' + esc(_draft.fields.url || '—') + '</div>' +
      '<div><b>Shows on:</b> ' + esc(_draft.pages.join(', ') || '—') + '</div>' +
      '<div><b>Slots:</b> ' + esc(_draft.slots.length ? _draft.slots.join(', ') : 'All slots on checked surfaces') + '</div>' +
      '<div><b>Audience:</b> ' + esc(audLine) + (est.reach > 0 ? ' (~' + fmtN(est.reach) + ')' : '') + '</div>' +
      '<div><b>Offer:</b> ' + esc(offerText()) + '</div>' +
      '<div><b>Campaign:</b> ' + esc(campName) + '</div>' +
      '<div><b>Schedule:</b> ' + esc(sched) + (_draft.active ? ' · Live' : ' · Off') + '</div>' +
    '</div>';
  }

  /* ── Live preview (sticky aside, updates on every change) ── */
  function esc2(s) { return esc(s == null ? '' : s); }
  function fallbackCard(ad, format) {
    var img = esc2(ad.img || ad.cover || ad.image || ad.avatar);
    var imgHtml = img ? '<img src="' + img + '" loading="lazy" alt="" style="width:100%;height:100%;object-fit:cover"/>' : '';
    var open = '<div style="display:flex;gap:12px;background:#fff;border:1px solid #e5e5ea;border-radius:12px;padding:12px;margin:8px 0">';
    if (format === 'book' || format === 'spotlight') {
      return '<div style="display:flex;gap:12px;background:#fdf7e6;border:1.5px solid #c9a227;border-radius:12px;padding:12px;margin:8px 0">' +
        '<div style="width:80px;height:110px;border-radius:8px;overflow:hidden;flex-shrink:0;border:1.5px solid #c9a227;background:#eee">' + imgHtml + '</div>' +
        '<div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:4px;min-width:0">' +
          '<div style="font-size:9px;font-weight:800;color:#c9a227;text-transform:uppercase">' + esc2(ad.genre || ad.cat || 'Story') + '</div>' +
          '<div style="font-size:14px;font-weight:700;color:#1a1a1a;line-height:1.3">' + esc2(ad.title || 'Untitled') + '</div>' +
          (ad.preview ? '<div style="font-size:11px;color:#666">' + esc2(ad.preview) + '</div>' : '') +
          '<div style="font-size:10px;color:#888">by ' + esc2(ad.author || '') +
          (ad.rating ? ' · ★ ' + esc2(ad.rating) : '') + (ad.chapters ? ' · ' + esc2(ad.chapters) + ' ch' : '') + '</div>' +
          '<div><span style="display:inline-block;background:#c9a227;color:#fff;font-size:10px;font-weight:800;padding:6px 14px;border-radius:16px">' + esc2(ad.cta || 'Read Now') + '</span></div>' +
        '</div></div>';
    }
    if (format === 'platform') {
      return open +
        '<div style="width:76px;height:102px;border-radius:9px;overflow:hidden;flex-shrink:0;background:#f5f5f5;position:relative">' + imgHtml + '</div>' +
        '<div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:4px;min-width:0">' +
          '<div style="font-size:9px;font-weight:800;color:#999;text-transform:uppercase">' + esc2(ad.sponsor || 'DroBoard') + '</div>' +
          '<div style="font-size:13.5px;font-weight:700;color:#1a1a1a">' + esc2(ad.title || 'Untitled') + '</div>' +
          '<div><span style="display:inline-block;font-size:10.5px;font-weight:800;color:#fff;background:#ff2d55;padding:5px 12px;border-radius:14px">' + esc2(ad.cta || 'Learn More') + '</span></div>' +
        '</div></div>';
    }
    if (format === 'banner') {
      return '<div style="background:linear-gradient(135deg,#ff2d55,#d6165A);border-radius:12px;padding:16px;color:#fff;margin:8px 0">' +
        '<div style="font-size:10px;font-weight:800;opacity:.8;text-transform:uppercase;margin-bottom:6px">' + esc2(ad.brand || 'DroBoard') + '</div>' +
        '<div style="font-size:16px;font-weight:800;margin-bottom:4px">' + esc2(ad.headline || ad.title || 'Untitled') + '</div>' +
        (ad.sub ? '<div style="font-size:11px;opacity:.8;margin-bottom:12px">' + esc2(ad.sub) + '</div>' : '') +
        '<div><span style="display:inline-block;background:#fff;color:#d6165a;font-size:11px;font-weight:800;padding:8px 18px;border-radius:20px">' + esc2(ad.cta || 'Learn More') + '</span></div></div>';
    }
    if (format === 'minibanner') {
      return '<div style="position:relative;height:74px;border-radius:12px;overflow:hidden;background:linear-gradient(135deg,#221027,#3b0f22)' + (img ? ';background-image:url(' + img + ');background-size:cover;background-position:center' : '') + ';margin:8px 0">' +
        '<div style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(8,4,12,.88) 0%,rgba(8,4,12,.55) 55%,rgba(8,4,12,.12) 100%)"></div>' +
        '<div style="position:absolute;top:7px;right:9px;font-size:8px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;background:rgba(255,255,255,.22);color:#fff;padding:2px 7px;border-radius:6px">Ad</div>' +
        '<div style="position:relative;display:flex;align-items:center;gap:10px;height:100%;padding:0 12px;color:#fff">' +
        '<div style="flex:1;min-width:0">' +
          (ad.brand ? '<div style="font-size:8.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;opacity:.8;margin-bottom:2px">' + esc2(ad.brand) + '</div>' : '') +
          '<div style="font-size:13px;font-weight:800;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc2(ad.headline || ad.title || 'Untitled') + '</div>' +
          (ad.sub ? '<div style="font-size:9.5px;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px">' + esc2(ad.sub) + '</div>' : '') +
        '</div>' +
        '<span style="flex-shrink:0;display:inline-block;background:#fff;color:#d6165a;font-size:11px;font-weight:800;padding:8px 18px;border-radius:20px">' + esc2(ad.cta || 'Learn More') + '</span>' +
        '</div></div>';
    }
    if (format === 'follow') {
      var avHtml = '<div style="width:48px;height:48px;border-radius:50%;overflow:hidden;flex-shrink:0;background:#eee">' + (ad.avatar ? '<img src="' + esc2(ad.avatar) + '" loading="lazy" alt="" style="width:100%;height:100%;object-fit:cover"/>' : '') + '</div>';
      var infoHtml = '<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:700;color:#1a1a1a">' + esc2(ad.name || 'Untitled') + '</div>' +
        '<div style="font-size:10px;color:#888">' + esc2(ad.tagline || ad.handle || '') + '</div>' +
        (ad.headline ? '<div style="font-size:12px;font-weight:700;color:#1a1a1a;margin-top:4px">' + esc2(ad.headline) + '</div>' : '') +
        (ad.body ? '<div style="font-size:11px;color:#666;margin-top:2px">' + esc2(ad.body) + '</div>' : '') + '</div>';
      var ctaHtml = '<div><span style="display:inline-block;background:#ff2d55;color:#fff;font-size:10px;font-weight:800;padding:6px 14px;border-radius:16px">' + esc2(ad.cta || 'Follow') + '</span></div>';
      if (ad.cover) {
        return '<div style="background:#fff;border:1px solid #e5e5ea;border-radius:12px;overflow:hidden;margin:8px 0">' +
          '<div style="height:110px;background-size:cover;background-position:center;background-color:#1a0a14;background-image:url(' + esc2(ad.cover) + ')"></div>' +
          '<div style="display:flex;gap:12px;padding:12px;align-items:center">' + avHtml + infoHtml + ctaHtml + '</div></div>';
      }
      return open + avHtml + infoHtml + ctaHtml + '</div>';
    }
    if (format === 'native') {
      return '<div style="background:#fff;border:1px solid #e5e5ea;border-radius:12px;padding:12px;margin:8px 0">' +
        '<div style="font-size:12px;font-weight:700;color:#1a1a1a;margin-bottom:8px">' + esc2(ad.brand || 'Sponsored') + '</div>' +
        (img && (ad.image || ad.img) ? '<div style="width:100%;height:180px;border-radius:8px;overflow:hidden;margin-bottom:10px;background:#f5f5f5">' + imgHtml + '</div>' : '') +
        '<div style="font-size:14px;font-weight:700;color:#1a1a1a;margin-bottom:4px">' + esc2(ad.heading || ad.title || 'Untitled') + '</div>' +
        (ad.body ? '<div style="font-size:12px;color:#666;margin-bottom:10px">' + esc2(ad.body) + '</div>' : '') +
        '<div><span style="display:inline-block;background:#ff2d55;color:#fff;font-size:11px;font-weight:800;padding:8px 16px;border-radius:20px">' + esc2(ad.cta || 'Learn More') + '</span></div></div>';
    }
    if (format === 'promo') {
      return '<div style="position:relative;border-radius:14px;overflow:hidden;background-size:cover;background-position:center;background-color:#1a0a14' + (ad.img ? ';background-image:url(' + esc2(ad.img) + ')' : '') + '">' +
        '<div style="background:linear-gradient(90deg,rgba(10,6,14,.85) 0%,rgba(10,6,14,.45) 60%,rgba(10,6,14,.1) 100%);display:flex;align-items:center;gap:10px;padding:14px 12px">' +
        '<div style="flex:1;min-width:0"><div style="font-size:8.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#ff9db8;margin-bottom:3px">Promoted</div>' +
        '<div style="font-size:12.5px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc2(ad.title || 'Untitled') + '</div>' +
        '<div style="font-size:10px;color:rgba(255,255,255,.72)">' + (ad.author ? 'by ' + esc2(ad.author) : '') + '</div></div>' +
        '<div><span style="display:inline-block;background:#fff;color:#D6165A;font-size:10px;font-weight:800;padding:7px 13px;border-radius:16px">' + esc2(ad.cta || 'Read Now') + '</span></div>' +
        '</div></div>';
    }
    return '';
  }
  function boardPreviewHtml(ad) {
    var data = null;
    try {
      if (window.DroboardSpotlightBoard) {
        data = DroboardSpotlightBoard.get({ type: ad.boardType, period: ad.period, title: ad.title, sub: ad.sub });
      }
    } catch (e) {}
    var entries = (data && data.entries) || [];
    var rows = entries.map(function (e, i) {
      return '<div style="display:flex;align-items:center;gap:8px;padding:7px 0;border-top:1px solid rgba(255,255,255,.08)">' +
        (e.avatar ? '<img src="' + esc(e.avatar) + '" alt="" style="width:30px;height:30px;border-radius:50%;object-fit:cover"/>' : '') +
        '<div style="flex:1;min-width:0"><div style="font-size:12px;font-weight:800">' + esc(e.name) + '</div>' +
        '<div style="font-size:10px;color:rgba(255,255,255,.55)">@' + esc(String(e.handle || '').replace(/^@/, '')) + '</div></div>' +
        '<span style="font-size:11px;font-weight:800;color:#fbbf24">#' + (i + 1) + '</span></div>';
    }).join('');
    return '<div style="background:linear-gradient(160deg,#23102b,#0d0812);border-radius:14px;padding:14px;color:#fff">' +
      '<div style="font-size:9px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#f0a800">' + esc((data && data.label) || 'Top 3') + '</div>' +
      '<div style="font-size:14px;font-weight:800;margin:5px 0 8px;line-height:1.25">' + esc((data && data.lead) || ad.title || 'Meet the top three') + '</div>' +
      (rows || '<div style="font-size:11px;color:rgba(255,255,255,.6)">Top-three data loads on the client page.</div>') +
      '<div style="margin-top:10px"><span style="display:inline-block;background:#ff2d55;color:#fff;font-size:10px;font-weight:800;padding:7px 14px;border-radius:16px">' + esc(ad.cta || 'View leaderboard') + '</span></div>' +
      '<div style="font-size:9.5px;color:rgba(255,255,255,.45);margin-top:8px">Status-style: auto-advances through #1 → #3, tappable podium + Next.</div>' +
    '</div>';
  }
  function promoPreviewHtml(ad) {
    return '<div style="border-radius:14px;overflow:hidden;background:linear-gradient(150deg,#2b0f1c,#120811);color:#fff;padding:14px;text-align:center">' +
      (ad.img
        ? '<div style="height:96px;border-radius:10px;overflow:hidden;margin-bottom:10px;background:#1a0a14"><img src="' + esc(ad.img) + '" alt="" style="width:100%;height:100%;object-fit:cover"/></div>'
        : '<div style="font-size:30px;color:#ff9db8;margin-bottom:6px"><i class="fas fa-gift"></i></div>') +
      '<div style="font-size:9px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:rgba(255,255,255,.55)">' + esc(ad.brand || 'Promotion') + '</div>' +
      '<div style="font-size:15px;font-weight:800;line-height:1.25;margin:5px 0">' + esc(ad.title || 'Untitled') + '</div>' +
      (ad.badge ? '<div style="display:inline-block;background:rgba(240,168,0,.16);border:1px solid rgba(240,168,0,.4);color:#fbbf24;font-size:10px;font-weight:800;padding:3px 10px;border-radius:999px;margin-bottom:6px">' + esc(ad.badge) + '</div>' : '') +
      (ad.sub ? '<div style="font-size:11px;color:rgba(255,255,255,.7);line-height:1.5">' + esc(ad.sub) + '</div>' : '') +
      '<div style="margin-top:11px"><span style="display:inline-block;background:#ff2d55;color:#fff;font-size:10.5px;font-weight:800;padding:8px 18px;border-radius:16px">' + esc(ad.cta || 'Learn more') + '</span></div>' +
    '</div>';
  }
  function previewCardHtml() {
    var ad = Object.assign({ id: 'su-preview' }, _draft.fields);
    if (_draft.format === 'spotlight' && _draft.kind === 'board') return boardPreviewHtml(ad);
    if (_draft.format === 'spotlight' && _draft.kind === 'promo') return promoPreviewHtml(ad);
    var C = window.DroboardAdCard;
    var html = '';
    if (C && typeof C.renderBanner === 'function') {
      try {
        if (_draft.format === 'platform') html = C.renderPlatform(ad) || '';
        else if (_draft.format === 'spotlight' && _draft.kind === 'user') html = (C.renderFollowPromo && C.renderFollowPromo(ad)) || '';
        else if (_draft.format === 'book' || _draft.format === 'spotlight') html = C.renderListBook(ad) || '';
        else if (_draft.format === 'native') html = C.renderNative(ad) || '';
        else if (_draft.format === 'banner') html = C.renderBanner(ad) || '';
        else if (_draft.format === 'minibanner') html = C.renderMiniBanner(ad) || '';
        else if (_draft.format === 'follow') html = C.renderFollowPromo(ad) || '';
        else if (_draft.format === 'embed') html = C.renderEmbed(ad) || '';
      } catch (e) { html = ''; }
    }
    if (!html && _draft.format !== 'promo') html = fallbackCard(ad, _draft.format);
    if (_draft.format === 'promo') html = '<div id="suPromoMount">' + fallbackCard(ad, 'promo') + '</div>';
    if (!html) html = '<div style="font-size:12px;color:#b91c1c">Nothing to preview yet.</div>';
    return html;
  }
  function forPillsHtml() {
    var bits = _draft.segments.map(function (id) { return SEG_MAP()[id] ? SEG_MAP()[id].label : id; })
      .concat((_draft.genres || []).map(function (g) { return g; }));
    var c = (_draft.countries || []).slice();
    return '<span class="pv-pill">For: ' + esc(bits.length ? bits.join(' · ') : 'Everyone') + '</span>' +
      (c.length ? ' <span class="pv-pill">' + esc(c.join(', ')) + '</span>' : '');
  }
  function updatePreview() {
    try {
      if (_promoHandle && _promoHandle.stop) { try { _promoHandle.stop(); } catch (e) {} _promoHandle = null; }
      var forEl = $('pvFor');
      if (forEl) forEl.innerHTML = forPillsHtml();
      var spotBtn = $('suSpotPreview');
      if (spotBtn) spotBtn.style.display = _draft.format === 'spotlight' ? 'flex' : 'none';
      var card = $('pvCard');
      if (!card) return;
      card.innerHTML = previewCardHtml();
      var C = window.DroboardAdCard;
      if (_draft.format === 'embed' && C && C.hydrateEmbeds) C.hydrateEmbeds(card);
      if (_draft.format === 'promo' && window.DroboardPromoSlider) {
        var ad = Object.assign({ id: 'su-preview' }, _draft.fields);
        var mount = document.getElementById('suPromoMount');
        if (mount) {
          _promoHandle = DroboardPromoSlider.mount('#suPromoMount', {
            slides: [{ title: ad.title || 'Untitled', author: ad.author || '', cta: ad.cta || 'Read Now', img: ad.img || '', eyebrow: 'Promoted' }],
            onSelect: function () {},
          });
        }
      }
      if (C && typeof C.attach === 'function') C.attach(card, { onCta: function () { openPreviewUrl(); } });
    } catch (err) {
      try { console.error('[AdSetup] preview failed:', err); } catch (e2) {}
    }
  }
  function openPreviewUrl() {
    var url = (_draft && _draft.fields && _draft.fields.url) || '';
    if (url) { try { window.open(url, '_blank', 'noopener'); } catch (e) {} return; }
    try {
      var note = $('pvNote');
      if (note) note.textContent = 'Add a destination URL in Step 2 and this card will open it.';
    } catch (e2) {}
  }

  /* ── Finance offers + story library ── */
  function financeOffers() {
    var out = [];
    var seen = {};
    var push = function (kind, arr) {
      (arr || []).forEach(function (o) {
        if (!o || !o.id || seen[kind + ':' + o.id]) return;
        seen[kind + ':' + o.id] = true;
        /* An offer is bought, not reported: the advertiser sees the reader-price
           leg for their own location, never the staff currency and never an FX guess. */
        var price = (window.DroboardCurrency && DroboardCurrency.priceFor)
          ? DroboardCurrency.priceFor(o)
          : (o.prices && (o.prices.USD || o.prices.NGN || o.prices.GBP))
            || (o.priceUSD != null ? '$' + Number(o.priceUSD).toFixed(2) : null)
            || o.price || '';
        out.push({
          kind: kind, id: String(o.id),
          name: o.name || o.id,
          detail: [o.coins != null ? Number(o.coins).toLocaleString('en-US') + ' coins' : null,
                   o.durationDays ? o.durationDays + ' days' : null, price].filter(Boolean).join(' · '),
        });
      });
    };
    try {
      push('pack', JSON.parse(localStorage.getItem('dro_finance_packs') || '[]'));
      push('bundle', JSON.parse(localStorage.getItem('dro_finance_bundles') || '[]'));
      push('sub', JSON.parse(localStorage.getItem('dro_finance_subs') || '[]'));
    } catch (e) {}
    return out;
  }
  /* Platform-wide catalogue search for "Promote a platform story".
     Live /api/books — the console never invents a story, and the pick carries
     the real story id so the creative links to the book, not to itself. */
  async function searchStories(q) {
    const res = await fetch('/api/books?q=' + encodeURIComponent(q) + '&limit=8', { credentials: 'include' });
    if (!res.ok) return [];
    const j = await res.json().catch(() => ({}));
    return (j.items || []).map(function (b) {
      return {
        id: b.id,
        title: b.title || '',
        author: b.author || (b.handle ? '@' + b.handle : ''),
        cat: b.genre || '',
        genre: b.genre || '',
        cover: b.cover || b.img || '',
        rating: b.rating || 0,
        reads: compactN(b.reads),
        chapters: b.chapterCount || 0,
        desc: b.synopsis || '',
        authorAv: b.authorAv || b.authorAvatar || (window.DroboardPeople && DroboardPeople.avatarFor ? DroboardPeople.avatarFor(b.author) : ''),
      };
    });
  }
  function fillFromStory(s) {
    var set = function (key, val) {
      var el = document.querySelector('#suBody [data-k="' + key + '"]');
      if (el && val != null) el.value = val;
    };
    set('title', s.title);
    set('author', s.author);
    set('genre', (s.cat || s.genre || '').replace(/^[^\s]+\s/, ''));
    /* Rating has no input by design — it belongs to the story, not the ad.
       Written straight onto the draft so a re-pick replaces it (and a story
       with no rating yet clears it) instead of leaving the last one behind.
       Live, this arrives on the story row from the backend. */
    _draft.fields.rating = s.rating == null ? '' : String(s.rating);
    set('reads', s.reads);
    set('preview', s.desc || s.preview);
    set('chapters', s.chapters);
    set('img', s.cover);
    set('authorAvatar', s.authorAv || (window.DroboardPeople && DroboardPeople.avatarFor ? DroboardPeople.avatarFor(s.author) : ''));
    if (_draft.format === 'spotlight') _draft.kind = 'story';
    if (_draft.format === 'spotlight' || _draft.format === 'book') {
      _draft.fields.url = 'bridge.html?id=' + encodeURIComponent(s.id || '');
      set('url', _draft.fields.url);
      /* The story link is structural, not just a URL string: the ad card
         builds its destination from the attached story, so a pick here is
         what makes "Read Now" open the real book. */
      if (s.id) _draft.offerRef = { kind: 'story', id: String(s.id), name: s.title || '' };
    }
    _imgDataUrl = '';
    collect();
    render();
  }
  function compactN(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(n);
  }
  function userSource() {
    return [];
  }
  function fillFromUser(u) {
    var set = function (key, val) {
      var el = document.querySelector('#suBody [data-k="' + key + '"]');
      if (el && val != null) el.value = val;
    };
    set('name', u.name);
    set('handle', String(u.handle || '').replace(/^@/, ''));
    set('tagline', (u.tagline || '').slice(0, 160));
    set('avatar', u.avatar);
    if (_draft.format === 'spotlight') {
      _draft.kind = 'user';
      set('followers', u.followers);
      set('books', u.books);
      set('reads', u.reads);
      set('cta', 'Follow ' + String(u.name || 'creator').split(' ')[0]);
    }
    var handle = String(u.handle || '').replace(/^@/, '');
    if (handle && (_draft.format === 'spotlight' || _draft.format === 'follow')) {
      _draft.fields.url = 'profile.html?u=' + encodeURIComponent(handle);
      set('url', _draft.fields.url);
    }
    _imgDataUrl = '';
    collect();
    render();
  }
  /* One-tap promo creatives for the spotlight "promotion / link" kind. */
  function applySpotPreset(which) {
    collect();
    _draft.kind = 'promo';
    var fill = which === 'coins'
      ? {
        brand: 'DroBoard', title: 'Get 1,000 coins + 200 bonus',
        sub: 'Top up your wallet and unlock chapters instantly.',
        badge: 'Limited offer', cta: 'Get coins', url: 'store.html',
      }
      : {
        brand: 'DroBoard', title: 'Refer a friend, earn 250 coins',
        sub: 'Share your invite link — you both get coins when they finish their first chapter.',
        badge: '250 coins each', cta: 'Invite a friend', url: 'refer.html',
      };
    Object.keys(fill).forEach(function (k) { _draft.fields[k] = fill[k]; });
    render();
    toast(which === 'coins' ? 'Coin offer filled — tweak anything' : 'Referral preset filled — tweak anything');
  }
  function firstFieldKey(candidates) {
    var keys = (FIELDS[_draft.format] || []).map(function (f) { return f[0]; });
    for (var i = 0; i < candidates.length; i++) {
      if (keys.indexOf(candidates[i]) !== -1) return candidates[i];
    }
    return null;
  }
  function fillFromOffer(o) {
    // Coin/sub offers promote on PLATFORM format — never on a story card.
    if (_draft.format !== 'platform') {
      _draft.format = 'platform';
      toast('Switched to Platform format for this offer');
    }
    var set = function (key, val) {
      var el = document.querySelector('#suBody [data-k="' + key + '"]');
      if (el && val != null) el.value = val;
    };
    var titleKey = firstFieldKey(['title', 'heading', 'headline', 'name']);
    var detailKey = firstFieldKey(['preview', 'body', 'sub', 'tagline']);
    var ctaKey = firstFieldKey(['cta']);
    _draft.fields.sponsor = o.name;
    if (titleKey) _draft.fields[titleKey] = o.name;
    if (detailKey) _draft.fields[detailKey] = o.detail || '';
    if (ctaKey) _draft.fields[ctaKey] = 'Get Offer';
    _draft.fields.url = 'store.html';
    _draft.offerRef = { kind: o.kind, id: o.id, name: o.name };
    collect();
    render();
  }
  function renderHits(boxId, hits, kind) {
    var box = $(boxId);
    if (!box) return;
    box.innerHTML = hits.length ? hits.map(function (o, i) {
      var img = o.cover || o.avatar || '';
      var t = (kind === 'story' || kind === 'user')
        ? '<div style="font-size:12px;font-weight:800">' + esc(kind === 'story' ? o.title : o.name) + '</div>' +
          '<div style="font-size:10.5px;color:var(--text-faint)">' + esc(kind === 'story' ? (o.author || '') : (o.handle || '')) +
          (kind === 'story' && o.rating ? ' · ★ ' + esc(o.rating) : '') + '</div>'
        : '<div style="font-size:12px;font-weight:800">' + esc(o.name) + '</div>' +
          '<div style="font-size:10.5px;color:var(--text-faint)">' + esc(o.kind) + (o.detail ? ' · ' + esc(o.detail) : '') + '</div>';
      return '<button type="button" class="story-hit" data-hit="' + i + '">' +
        (img ? '<img src="' + esc(img) + '" loading="lazy" alt=""/>' : '') + '<div style="flex:1;min-width:0">' + t + '</div></button>';
    }).join('') : '<div style="font-size:11.5px;color:var(--text-faint);padding:6px 2px">No matches' +
      (kind !== 'story' && kind !== 'user' ? ' — create one in Finance → Coin Transactions.' : '.') + '</div>';
    box._hits = hits;
    box.querySelectorAll('[data-hit]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var hit = (box._hits || [])[+btn.dataset.hit];
        if (!hit) return;
        if (kind === 'story') { fillFromStory(hit); return; }
        if (kind === 'user') {
          fillFromUser(hit);
          var usi = $('suUserSearch');
          if (usi) usi.value = hit.name || '';
          var uob = $('suUserHits');
          if (uob) uob.innerHTML = '';
          return;
        }
        if (kind === 'attach') {
          _draft.offerRef = { kind: hit.kind, id: hit.id, name: hit.name };
          render();
          return;
        }
        fillFromOffer(hit);
        var si = $('suOfferPickSearch');
        if (si) si.value = hit.name || '';
        var ob = $('suOfferPickHits');
        if (ob) ob.innerHTML = '';
      });
    });
  }

  /* ── Render + wire ── */
  var BODIES = [bodyGoal, bodyCreative, bodyPlacement, bodyAudience, bodySchedule, bodyReview];
  function render() {
    $('suTitle').textContent = (_editId ? 'Edit ad' : 'New ad') + ' · ' + (_step + 1) + ' of ' + STEPS.length;
    $('suSteps').innerHTML = STEPS.map(function (s, i) {
      return '<div class="su-step' + (i === _step ? ' on' : '') + (i < _step ? ' done' : '') + '" data-goto="' + i + '">' + s + '</div>';
    }).join('');
    $('suSteps').querySelectorAll('[data-goto]').forEach(function (el) {
      el.addEventListener('click', function () {
        var t = +el.dataset.goto;
        if (t < _step) { collect(); _step = t; render(); }
        else if (t === _step + 1) next();
      });
    });
    $('suStepLbl').textContent = 'Step ' + (_step + 1) + ': ' + STEPS[_step];
    $('suBody').innerHTML = BODIES[_step]();
    $('suBackBtn').style.visibility = _step === 0 ? 'hidden' : 'visible';
    $('suNextBtn').textContent = _step === STEPS.length - 1 ? 'Save ad' : 'Continue';
    setErr('');
    wireStep();
    updatePreview();
  }
  function collect() {
    var body = $('suBody');
    if (_step === 0) {
      var cn = $('suCampName'); if (cn) _draft.campName = cn.value.trim();
      var cbo = $('suCampBudgetOn'); if (cbo) _draft.campHasBudget = cbo.checked;
      var cb = $('suCampBudget'); if (cb) _draft.campBudget = Math.max(0, +cb.value || 0);
      var cs = $('suCampaign'); if (cs) _draft.campaign = cs.value;
    }
    if (_step === 1) {
      body.querySelectorAll('[data-k]').forEach(function (el) { _draft.fields[el.dataset.k] = el.value.trim(); });
    }
    if (_step === 2) {
      _draft.pages = Array.prototype.map.call(
        body.querySelectorAll('[data-pg]:checked'), function (el) { return el.dataset.pg; });
      if (_slotsDirty) {
        _draft.slots = Array.prototype.map.call(
          body.querySelectorAll('[data-slot]:checked'), function (el) { return el.dataset.slot; });
      } else {
        _draft.slots = [];
      }
    }
    if (_step === 4) {
      _draft.startDate = $('suStart').value || '';
      _draft.endDate = $('suEnd').value || '';
      _draft.active = $('suActive').checked;
    }
    // steps 0/3/5 mutate the draft live; nothing to collect.
  }
  function validate() {
    var autoTitle = _draft.format === 'spotlight' && _draft.kind === 'board';
    if (_step === 0) {
      if (_draft.campNew && _draft.campName.trim().length < 3) { setErr('Name the campaign — 3 characters or more.'); return false; }
      if (!_draft.campNew && !_draft.campaign) { setErr('Pick the campaign this ad joins, or go back and make a new one.'); return false; }
    }
    if (_step === 1 && !adTitleOf(_draft.fields) && !autoTitle) { setErr('Give the ad a title first.'); return false; }
    if (_step === 2 && !_draft.pages.length) { setErr('Pick at least one surface.'); return false; }
    if (_step === 2 && _slotsDirty && !_draft.slots.length) { setErr('Pick at least one slot.'); return false; }
    if (_step === 2) {
      var bought = campSlots(camp());
      var outside = bought ? _draft.slots.filter(function (s) { return bought.indexOf(s) === -1; }) : [];
      if (outside.length) { setErr('This campaign only bought: ' + bought.join(', ')); return false; }
    }
    if (_step === 4) {
      var win = campWindow(camp());
      if (win) {
        if (_draft.startDate && win.start && _draft.startDate < win.start) { setErr('Start is before the campaign window (' + win.start + ').'); return false; }
        if (_draft.endDate && win.end && _draft.endDate > win.end) { setErr('End is after the campaign window (' + win.end + ').'); return false; }
      }
    }
    return true;
  }
  function next() {
    collect();
    if (!validate()) return;
    if (_step < STEPS.length - 1) { _step++; render(); return; }
    submit();
  }
  function submit() {
    if (_saving) return;
    _saving = true;
    var btn = $('suNextBtn');
    btn.textContent = 'Saving…';
    btn.disabled = true;
    var payload = {
      format: _draft.format,
      campaign: '',
      pages: _draft.pages.slice(),
      slots: _draft.slots.slice(),
      startDate: _draft.startDate,
      endDate: _draft.endDate,
      active: _draft.active,
      audience: { segments: _draft.segments.slice(), genres: _draft.genres.slice(), countries: (_draft.countries || []).slice() },
    };
    if (_draft.offerRef && _draft.offerRef.id) {
      payload.offerRef = { kind: _draft.offerRef.kind, id: _draft.offerRef.id, name: _draft.offerRef.name };
    }
    Object.keys(_draft.fields).forEach(function (k) { payload[k] = _draft.fields[k]; });
    var imgField = (FIELDS[_draft.format] || []).filter(function (f) { return f[2] === 'img'; })[0];
    if (imgField && _imgDataUrl) payload[imgField[0]] = _imgDataUrl;
    if (_draft.format === 'book') payload.isBook = true;
    if (_draft.format === 'spotlight') {
      payload.kind = _draft.kind || 'story';
      if (payload.kind !== 'board') { delete payload.boardType; delete payload.period; }
    }
    if (_editId) payload.id = _editId;
    /* The campaign gates the ad: not live yet -> saved paused and flagged
       autoPaused, so setting the campaign live in Campaigns switches it on
       for you (MarketingData.cascadeCampaignStatus). */
    var attached = camp();
    /* A campaign created in this same save starts live, so it must not
       pause the ad it was made for. */
    if (attached && attached.id !== _draft.campaign &&
        ['live', 'scheduled'].indexOf(String(attached.status)) === -1) {
      payload.active = false;
      payload.autoPaused = true;
    }
    payload.campaign = _draft.campaign || '';
    var reset = function () { _saving = false; btn.textContent = 'Save ad'; btn.disabled = false; };
    var reset = function () { _saving = false; btn.textContent = 'Save ad'; btn.disabled = false; };
    var attach = function (done) {
      if (!_draft.campNew) { done(); return; }
      /* One flow, one save: the campaign is built from what this form
         already holds, so a bought surface and a delivered creative can
         never disagree — they were ticked in the same place. */
      MarketingData.createCampaign({
        name: _draft.campName,
        objective: objectiveOf(currentGoalId()),
        type: _draft.format === 'book' || _draft.format === 'follow' ? 'story' : 'business',
        placements: _draft.pages.slice(),
        slots: _draft.slots.slice(),
        startDate: _draft.startDate,
        endDate: _draft.endDate,
        hasBudget: !!_draft.campHasBudget,
        budget: _draft.campHasBudget ? (+_draft.campBudget || 0) : 0,
        // The rate card's active currency: budget and spend are denominated
        // in it, so the two are compared without any exchange rate.
        currency: (window.DroboardAdPricing && DroboardAdPricing.active()) || 'NGN',
        status: _draft.active ? 'live' : 'draft',
        audienceTargeting: payload.audience,
      }).then(function (c) {
        if (!c || c.id == null) { reset(); setErr('Campaign was not created — ad not saved.'); return; }
        payload.campaign = c.id;
        _draft.campaign = c.id;
        _campaigns.push(c);
        done();
      }).catch(function () { reset(); setErr('Campaign was not created — ad not saved.'); });
    };
    attach(function () {
      MarketingData.saveAd(payload.format, payload).then(function () {
        toast(payload.active
          ? '✅ Ad saved — serving on client pages'
          : '✅ Ad saved — ' + (attached ? 'paused until campaign ' + (attached.name || attached.id) + ' goes live' : 'paused (Live was off)'));
        setTimeout(function () { window.location.href = 'ad-manager.html'; }, 500);
      }).catch(function () {
        reset();
        setErr('Could not save ad.');
      });
    });
  }

  function wireStep() {
    var body = $('suBody');
    if (_step === 0) {
      body.querySelectorAll('[data-goal]').forEach(function (b) {
        b.addEventListener('click', function () {
          var g = null;
          GOALS.forEach(function (x) { if (x.id === b.dataset.goal) g = x; });
          if (!g) return;
          _draft.format = g.format;
          if (g.spotKind) {
            _draft.kind = g.spotKind;
            if (g.spotKind === 'board') {
              if (!_draft.fields.boardType) _draft.fields.boardType = 'writers';
              if (!_draft.fields.period) _draft.fields.period = 'last_week';
            }
          }
          body.querySelectorAll('[data-goal]').forEach(function (x) { x.classList.toggle('on', x === b); });
          var o = $('suObj'); if (o) o.innerHTML = objectiveLine();
          updatePreview();
        });
      });
      body.querySelectorAll('[data-campnew]').forEach(function (b) {
        b.addEventListener('click', function () {
          collect();
          _draft.campNew = b.dataset.campnew === '1';
          if (_draft.campNew) _draft.campaign = '';
          render();
        });
      });
      var cbo = $('suCampBudgetOn');
      if (cbo) cbo.addEventListener('change', function () { collect(); render(); });
      var cs = $('suCampaign');
      if (cs) cs.addEventListener('change', function () {
        _draft.campaign = cs.value || '';
        pruneToCampaign();
        setErr('');
      });
    }
    if (_step === 1) {
      body.querySelectorAll('[data-spot-kind]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (_draft.kind === b.dataset.spotKind) return;
          collect();
          _draft.kind = b.dataset.spotKind;
          render();
        });
      });
      body.querySelectorAll('[data-k]').forEach(function (el) {
        el.addEventListener('input', function () {
          _draft.fields[el.dataset.k] = el.value.trim();
          updatePreview();
          if (el.dataset.k === 'code') renderEmbedPreview();
        });
      });
      var si = $('suStorySearch');
      if (si) {
        var storySeq = 0;
        si.addEventListener('input', function () {
          var q = si.value.trim();
          var box = $('suStoryHits');
          if (!q) { if (box) box.innerHTML = ''; return; }
          var seq = ++storySeq;
          searchStories(q).then(function (hits) {
            if (seq !== storySeq) return; // a newer keystroke won
            renderHits('suStoryHits', hits, 'story');
          }).catch(function () {
            if (seq === storySeq) renderHits('suStoryHits', [], 'story');
          });
        });
      }
      var opSi = $('suOfferPickSearch');
      if (opSi) opSi.addEventListener('input', function () {
        var q = opSi.value.trim().toLowerCase();
        if (!q) { $('suOfferPickHits').innerHTML = ''; return; }
        renderHits('suOfferPickHits', financeOffers().filter(function (o) {
          return o.name.toLowerCase().indexOf(q) !== -1 || o.id.toLowerCase().indexOf(q) !== -1;
        }).slice(0, 6), 'offer');
      });
      var refBtn = $('suReferPreset');
      if (refBtn) refBtn.addEventListener('click', function () { applySpotPreset('refer'); });
      var coinBtn = $('suCoinsPreset');
      if (coinBtn) coinBtn.addEventListener('click', function () { applySpotPreset('coins'); });
      var usSi = $('suUserSearch');
      if (usSi) usSi.addEventListener('input', function () {
        var q = usSi.value.trim().toLowerCase();
        if (!q) { $('suUserHits').innerHTML = ''; return; }
        renderHits('suUserHits', userSource().filter(function (u) {
          return ((u.name || '').toLowerCase().indexOf(q) !== -1) || ((u.handle || '').toLowerCase().indexOf(q) !== -1);
        }).slice(0, 6), 'user');
      });
      var file = $('suFile');
      if (file) file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        var r = new FileReader();
        r.onload = function () {
          _imgDataUrl = r.result;
          var pv = $('suImgPreview');
          if (pv) { pv.src = r.result; pv.style.display = 'block'; }
          updatePreview();
        };
        r.readAsDataURL(f);
      });
      renderEmbedPreview();
    }
    if (_step === 2) {
      var rerenderSlots = function () {
        var host = $('suSlots');
        if (host) {
          host.innerHTML = slotRowsHtml();
          bindSlotBoxes();
        }
      };
      var bindSlotBoxes = function () {
        body.querySelectorAll('[data-slot]').forEach(function (el) {
          el.addEventListener('change', function () {
            ensureExplicitSlots();
            var id = el.dataset.slot;
            var i = _draft.slots.indexOf(id);
            if (el.checked && i === -1) _draft.slots.push(id);
            if (!el.checked && i !== -1) _draft.slots.splice(i, 1);
          });
        });
      };
      bindSlotBoxes();
      body.querySelectorAll('[data-pg]').forEach(function (el) {
        el.addEventListener('change', function () {
          ensureExplicitSlots();
          var pid = el.dataset.pg;
          var ids = pageSlots(pid).map(function (s) { return s.id; });
          if (el.checked) {
            if (_draft.pages.indexOf(pid) === -1) _draft.pages.push(pid);
            ids.forEach(function (sid) { if (_draft.slots.indexOf(sid) === -1 && slotAllowed(sid)) _draft.slots.push(sid); });
          } else {
            _draft.pages = _draft.pages.filter(function (x) { return x !== pid; });
            _draft.slots = _draft.slots.filter(function (sid) { return ids.indexOf(sid) === -1; });
          }
          rerenderSlots();
        });
      });
    }
    if (_step === 3) {
      var toggle = function (list, v) {
        var i = list.indexOf(v);
        if (i === -1) list.push(v);
        else list.splice(i, 1);
        render();
      };
      body.querySelectorAll('[data-seg]').forEach(function (b) {
        b.addEventListener('click', function () { toggle(_draft.segments, b.dataset.seg); });
      });
      body.querySelectorAll('[data-gen]').forEach(function (b) {
        b.addEventListener('click', function () { toggle(_draft.genres, b.dataset.gen); });
      });
      body.querySelectorAll('[data-country]').forEach(function (b) {
        b.addEventListener('click', function () { toggle(_draft.countries, b.dataset.country); });
      });
      var clear = body.querySelector('[data-offer-clear]');
      if (clear) clear.addEventListener('click', function () {
        _draft.offerRef = null;
        render();
      });
    }
    if (_step === 4) {
      var syncLive = function () {
        var dated = !!($('suStart').value || $('suEnd').value);
        if (dated) $('suActive').checked = false;
      };
      $('suStart').addEventListener('change', syncLive);
      $('suEnd').addEventListener('change', syncLive);
    }
  }
  function renderEmbedPreview() {
    var codeArea = document.querySelector('#suBody textarea[data-k="code"]');
    var fr = $('suEmbedPreview');
    if (!codeArea || !fr) return;
    fr.srcdoc = '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:8px;font-family:sans-serif}</style></head><body>' + (codeArea.value || '') + '</body></html>';
  }

  /* ── Boot ── */
  async function init() {
    if (window.MarketingSidebar) {
      MarketingSidebar.attach('#setupRoot', {
        activeItem: 'ad-manager',
        title: 'Ad setup',
        subtitle: 'Create or edit an ad — preview updates live',
        user: { name: 'Tari Benson', role: 'Marketing Lead', avatar: 'https://i.pravatar.cc/100?img=32' },
        notifCount: 5,
      });
    }
    try {
      var params = new URLSearchParams(location.search);
      var edit = params.get('edit') || '';
      var m = edit.match(/^([^:]+):(.+)$/);
      if (m) {
        var inv = await MarketingData.getAdInventory();
        var found = ((inv.pools || {})[m[1]] || []).find(function (a) { return String(a.id) === String(m[2]); });
        if (found) {
          _editId = found.id;
          _draft = draftFromAd(Object.assign({ format: m[1] }, JSON.parse(JSON.stringify(found))), m[1]);
        }
      }
    } catch (e) {}
    if (!_draft) {
      var fmt = 'platform';
      try {
        var f0 = new URLSearchParams(location.search).get('format');
        if (f0 && FIELDS[f0]) fmt = f0;
      } catch (e2) {}
      _draft = blankDraft(fmt);
    }
    try { _campaigns = await MarketingData.getCampaigns(); } catch (e3) { _campaigns = []; }
    /* /campaigns.html "Add creative" lands here with the campaign already
       picked — the ad inherits its entitlement and window. */
    try {
      var fromCamp = new URLSearchParams(location.search).get('campaign') || '';
      if (fromCamp && campOf(fromCamp)) {
        _draft.campaign = fromCamp;
        pruneToCampaign();
        var w = campWindow(campOf(fromCamp));
        if (w) { _draft.startDate = _draft.startDate || w.start; _draft.endDate = _draft.endDate || w.end; }
      }
    } catch (e4) {}
    render();
    $('suBackBtn').addEventListener('click', function () {
      collect();
      if (_step > 0) { _step--; render(); }
    });
    $('suCancelBtn').addEventListener('click', function () { window.location.href = 'ad-manager.html'; });
    $('suExitBtn').addEventListener('click', function () { window.location.href = 'ad-manager.html'; });
    $('suNextBtn').addEventListener('click', next);
    var veil = $('pvVeil');
    if (veil) veil.addEventListener('click', openPreviewUrl);
    var spotPrev = $('suSpotPreview');
    if (spotPrev) spotPrev.addEventListener('click', function () {
      if (!window.DroboardSpotlight) { toast('Preview unavailable'); return; }
      collect();
      var ad = Object.assign({ id: 'ad-preview', kind: _draft.kind || 'story' }, _draft.fields);
      DroboardSpotlight.show({
        story: DroboardSpotlight.fromAd(ad),
        seconds: 6,
        allowSkip: true,
        sponsored: true,
        preview: true,
        onCta: function () {
          toast(_draft.fields.url ? 'Preview only — readers would open ' + _draft.fields.url : 'Preview only — add a destination URL');
        },
      });
    });
  }

  window.AdSetupPage = { init: init };
})();
