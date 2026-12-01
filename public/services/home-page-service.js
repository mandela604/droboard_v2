/* ═══════════════════════════════════════════════════════════════
   HOME PAGE SERVICE — call-and-render only for Pages/index.html
   Pages/index.html owns markup only. This file owns fetch + render.
   Data comes from the API via HomeData (GET /api/feed/home).
   Ads render via component/ad-card.js + services/ad-service.js.
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  function toast(m, d) {
    d = d || 2200;
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = m;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(function () { t.classList.remove('show'); }, d);
  }
  window.toast = toast;

  function handleSaveClick(btn, item) {
    event.stopPropagation();
    // Open save component (collections sheet). Backend-ready via DroboardSaveAPI.
    if (typeof window.openSaveModal === 'function') {
      window.openSaveModal({ storyId: item.id, title: item.title, img: item.cover, sub: item.author ? 'by @' + item.author : '' });
      return;
    }
    if (window.DroboardSave && typeof DroboardSave.toggle === 'function') {
      var saved = DroboardSave.toggle(item);
      btn.classList.toggle('saved', saved);
      var icon = btn.querySelector('i');
      if (icon) icon.className = saved ? 'fas fa-bookmark' : 'far fa-bookmark';
      toast(saved ? '📌 Saved to library' : 'Removed from library');
    } else {
      toast('📌 Saved to library');
    }
  }
  window.handleSaveClick = handleSaveClick;

  function isItemSaved(id) {
    return !!(window.DroboardSave && typeof DroboardSave.isSaved === 'function' && DroboardSave.isSaved(id));
  }

  /* ── Status Row — one solid round ring per author ────────────────────
     The ring is NOT split into segments to show how many statuses an
     author has; every border here stays a plain round ring. */
  function renderStatusRow(statuses) {
    var STATUSES = statuses || [];
    try {
      if (window.DroboardStatus && DroboardStatus.registerStories) {
        STATUSES = DroboardStatus.registerStories(STATUSES);
      }
    } catch (e) {}
    document.getElementById('statusRow').innerHTML = STATUSES.map(function (s) {
      var live = s.isLive ? '<div class="s-live-dot"><i class="fas fa-signal"></i></div>' : '';
      var R = window.DroboardStatusRing;
      if (s.isYou) return '<div class="s-item" onclick="openStatusComposer()">' +
        R.html({ name: 'You', key: 'you' }, {
          size: 62, own: true, extraHtml: live,
          innerHtml: '<i class="fas fa-plus s-add-icon"></i>',
        }) +
        '<div class="s-name">You</div>' +
        '</div>';
      var ringKey = s.name || s.handle || s.id;
      return '<div class="s-item" data-status-id="' + s.id + '">' +
        R.html(s, { size: 62, key: ringKey, extraHtml: live }) +
        '<div class="s-name">@' + s.name.split('_')[0] + '</div>' +
        '</div>';
    }).join('');

    document.querySelectorAll('#statusRow [data-status-id]').forEach(function (el) {
      el.addEventListener('click', function () {
        var wid = el.dataset.statusId;
        var list = STATUSES.filter(function (s) { return !s.isYou; });
        window.DroboardStatusRing.open(list, wid, {
          onMissing: function () { toast('👁 Viewing status…'); },
        });
      });
    });
  }
  window.onStatusViewerChange = function (wid, ring, name) {
    // re-render on viewer change — keep statuses in closure via DOM re-read
    var cur = window.__homeStatuses || [];
    var k = String(name || wid || '').toLowerCase();
    var w = cur.find(function (s) {
      return s.id === wid || String(s.name || s.handle || '').toLowerCase() === k;
    });
    if (w) w.ring = ring;
    renderStatusRow(cur);
  };

  /* ── My statuses (status-service localStorage) merged over the row ── */
  function mergeMyStatuses(list) {
    var out = (list || []).slice();
    var i = -1;
    for (var k = 0; k < out.length; k++) { if (out[k] && (out[k].isYou || out[k].you)) { i = k; break; } }
    var mine = null;
    if (window.DroboardStatus && typeof window.DroboardStatus.myEntry === 'function') {
      try { mine = window.DroboardStatus.myEntry(); } catch (e) {}
    }
    if (!mine) return out;
    var base = i >= 0 ? out[i] : { id: 'you', name: 'Your Story', isYou: true };
    var merged = Object.assign({}, base, {
      isYou: true, name: 'You',
      avatar: mine.avatar || base.avatar,
      statuses: mine.statuses || [],
      isLive: !!(mine.statuses && mine.statuses.length),
      ring: mine.ring || ''
    });
    if (i >= 0) out[i] = merged; else out.unshift(merged);
    return out;
  }

  /* Plus circle on the status row → our status composer (status type) */
  function openStatusComposer() {
    if (typeof window.openPostComposer !== 'function') { toast('✏️ Add to your story'); return; }
    openPostComposer({
      type: 'status',
      onStatusSlide: async function (slide) {
        if (!window.DroboardStatus) throw new Error('Status service missing');
        await window.DroboardStatus.post(slide);
        window.__homeStatuses = mergeMyStatuses(window.__homeStatuses || []);
        renderStatusRow(window.__homeStatuses);
        toast('🟢 Status posted to your story!');
      }
    });
  }
  window.openStatusComposer = openStatusComposer;

  /* ── Hero slides — stories + FULLSCREEN swipe ads via ad-card ── */
  function heroSlideHTML(s) {
    // ad-droboard → FULLSCREEN swipe slide (gradient + icon), not small banner card
    if (s.type === 'ad-droboard') {
      if (window.AdService) AdService.track(s.id || s.headline, 'impression', { page: 'home', slot: 'home:swipe-card' });
      // still use ad-card helper for esc consistency if needed, but layout is fullscreen hero-slide
      var esc = (window.AdCard && AdCard.esc) ? AdCard.esc : function(v){ return String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;'); };
      return '<div class="hero-slide ad-drobrand-slide" onclick="if(window.AdService)AdService.track(\''+esc(s.id||'ad-droboard')+'\',\'click\',{page:\'home\',slot:\'home:swipe-card\'});toast(\'🌟 Opening Droboard Premium…\')">' +
        '<div class="ad-drobrand-glow1"></div><div class="ad-drobrand-glow2"></div>' +
        '<div class="hero-badges-top"><span class="badge-ad">Ad · Droboard</span><span></span></div>' +
        '<div class="hero-content" style="display:flex;flex-direction:column;align-items:flex-start">' +
        '<div class="ad-drobrand-icon"><i class="fas ' + (s.icon||'fa-crown') + '"></i></div>' +
        '<div class="hero-title" style="font-size:25px">' + esc(s.headline) + '</div>' +
        '<div class="hero-synopsis" style="-webkit-line-clamp:3">' + esc(s.sub) + '</div>' +
        '<div class="hero-cta-row"><button class="btn-start" onclick="event.stopPropagation();if(window.AdService)AdService.track(\''+esc(s.id||'ad-droboard')+'\',\'click\',{page:\'home\',slot:\'home:swipe-card\'});toast(\'🌟 Here we go!\')"><i class="fas fa-arrow-right" style="font-size:12px"></i> ' + esc(s.cta) + '</button></div>' +
        '</div></div>';
    }
    // ad-story → FULLSCREEN swipe slide (cover + scrim + badges), book ad rendered fullscreen, not small dac-story-promo card
    if (s.type === 'ad-story') {
      if (window.AdService) AdService.track(s.id || s.brand, 'impression', { page: 'home', slot: 'home:swipe-card' });
      var esc2 = (window.AdCard && AdCard.esc) ? AdCard.esc : function(v){ return String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;'); };
      var href = (window.AdCard && AdCard.storyHref) ? AdCard.storyHref({id:s.brand,title:s.brand}) : 'bridge.html?id='+encodeURIComponent(s.brand||'');
      return '<div class="hero-slide ad-frame" style="background-image:url(\'' + esc2(s.cover) + '\')" onclick="if(window.AdService)AdService.track(\''+esc2(s.id||s.brand)+'\',\'click\',{page:\'home\',slot:\'home:swipe-card\'});location.href=\''+href+'\'">' +
        '<div class="hero-scrim"></div>' +
        '<div class="hero-badges-top"><span class="badge-ad">Ad</span><span class="badge-genre">' + esc2(s.genre) + '</span></div>' +
        '<div class="hero-content">' +
        '<div class="hero-title">' + esc2(s.brand) + '</div>' +
        '<div class="hero-author-row"><span class="hero-author-name">By ' + esc2(s.author) + '</span></div>' +
        '<div class="hero-synopsis">' + esc2(s.sub) + '</div>' +
        '<div class="hero-cta-row"><button class="btn-start" onclick="event.stopPropagation();if(window.AdService)AdService.track(\''+esc2(s.id||s.brand)+'\',\'click\',{page:\'home\',slot:\'home:swipe-card\'});location.href=\''+href+'\'"><i class="fas fa-book-open" style="font-size:12px"></i> Read Now</button></div>' +
        '</div></div>';
    }
    var saved = isItemSaved(s.id);
    /* Inline-onclick safe JSON: apostrophes in titles (e.g. "Uncle's Will")
       must not terminate the single-quoted onclick attribute. */
    var escAttrJson = function (o) {
      return JSON.stringify(o).replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;');
    };
    /* The home feed's hero cards carry `preview`, not `synopsis`. Interpolating
       the missing field printed a literal "undefined" under every hero title.
       Escape + default every value so a partial API row can never leak it. */
    var h = function (v) {
      return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    var author = String(s.author || '').replace(/^@/, '');
    // The chapter is supplied by the backend (featuredChapter = the book's
    // latest live chapter). Fall back to the badge only for old cached rows.
    var openCh = (s.featuredChapter && parseInt(s.featuredChapter.n, 10)) || 0;
    if (!openCh) {
      var chMatch = String(s.chapter || '').match(/(\d+)/);
      openCh = chMatch ? parseInt(chMatch[1], 10) : (parseInt(s.chapters, 10) || 0);
    }
    var readerHref = 'full-reader.html?story=' + encodeURIComponent(s.id)
      + (openCh > 0 ? '&ch=' + encodeURIComponent(openCh) : '');
    var profileHref = 'profile.html?u=' + encodeURIComponent(author);
    return '<div class="hero-slide" style="background-image:url(\'' + h(s.cover) + '\')" onclick="location.href=\'' + readerHref + '\'">' +
      '<div class="hero-scrim"></div>' +
      '<div class="hero-badges-top"><span class="badge-genre">' + h(s.genre || s.cat) + '</span></div>' +
      '<div class="hero-content">' +
      '<div class="hero-stats-row">' +
      '<span class="hero-stat rating"><i class="fas fa-star"></i> ' + h(s.rating) + '</span>' +
      '<span class="hero-stat"><i class="far fa-eye"></i> ' + h(s.reads != null ? s.reads : 0) + ' reads</span>' +
      '<span class="hero-stat chapter"><i class="fas fa-bookmark"></i> ' + h(s.chapter) + '</span>' +
      '</div>' +
      '<div class="hero-title" onclick="event.stopPropagation();location.href=\'' + readerHref + '\'">' + h(s.title) + '</div>' +
      '<div class="hero-author-row" onclick="event.stopPropagation();location.href=\'' + profileHref + '\'">' +
      '<img class="hero-av" src="' + h(s.authorAv) + '" loading="lazy" alt=""/>' +
      '<span class="hero-author-name">@' + h(author) + (s.verified ? ' <i class="fas fa-circle-check"></i>' : '') + '</span>' +
      '</div>' +
      '<div class="hero-synopsis">' + h(s.synopsis || s.preview) + '</div>' +
      '<div class="hero-cta-row">' +
      '<button class="btn-start" onclick="event.stopPropagation();location.href=\'' + readerHref + '\'"><i class="fas fa-play" style="font-size:12px"></i> Start Reading</button>' +
      '<button class="btn-icon-only' + (saved ? ' saved' : '') + '" onclick=\'handleSaveClick(this,' + escAttrJson({ id: s.id, title: s.title, cover: s.cover, author: s.author }) + ')\'><i class="' + (saved ? 'fas' : 'far') + ' fa-bookmark"></i></button>' +
      '</div>' +
      '</div>' +
      '</div>';
  }

  function renderHero(heroStories) {
    var dotsEl = document.getElementById('swipeDots');
    dotsEl.innerHTML = heroStories.map(function (_, i) {
      return '<div class="swipe-dot' + (i === 0 ? ' on' : '') + '"></div>';
    }).join('');
    document.getElementById('heroSlides').innerHTML = heroStories.map(heroSlideHTML).join('');
    // impressions tracked inside heroSlideHTML per ad slide via AdService.track
  }

  function bindHeroScroll() {
    var heroScroll = document.getElementById('heroScroll');
    if (!heroScroll) return;
    var heroTicking = false;
    heroScroll.addEventListener('scroll', function () {
      if (heroTicking) return;
      heroTicking = true;
      requestAnimationFrame(function () {
        var idx = Math.round(heroScroll.scrollTop / heroScroll.clientHeight);
        document.querySelectorAll('.swipe-dot').forEach(function (d, i) {
          d.classList.toggle('on', i === idx);
        });
        heroTicking = false;
      });
    }, { passive: true });
  }

  /* ── Public init — render skeleton immediately, load data async ── */
  async function init() {
    console.log('[home-page] init starting');
    if (window.DroboardNav) DroboardNav.configure({ active: 'home', localTheme: 'dark' });
    
    // Render skeleton immediately (empty state)
    console.log('[home-page] rendering skeleton');
    renderSkeleton();
    console.log('[home-page] skeleton rendered');
    
    bindHeroScroll();
    console.log('[home-page] hero scroll bound');
    
    // Load data in background — no await here
    console.log('[home-page] starting async data load');
    loadDataAsync();
  }

  function renderSkeleton() {
    console.log('[home-page] renderSkeleton called');
    // Show empty status row with loading indicator
    var statusRow = document.getElementById('statusRow');
    console.log('[home-page] statusRow element:', statusRow ? 'found' : 'NOT FOUND');
    if (statusRow) {
      statusRow.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tx-muted);font-size:12px"><i class="fas fa-spinner fa-spin"></i></div>';
      console.log('[home-page] statusRow rendered');
    }
    
    // Show empty hero with loading indicator
    var heroSlides = document.getElementById('heroSlides');
    console.log('[home-page] heroSlides element:', heroSlides ? 'found' : 'NOT FOUND');
    if (heroSlides) {
      heroSlides.innerHTML = '<div class="hero-slide" style="display:flex;align-items:center;justify-content:center;background:#0a0a0d"><i class="fas fa-spinner fa-spin" style="font-size:32px;color:var(--tx-muted)"></i></div>';
      console.log('[home-page] heroSlides rendered');
    }
    
    var swipeDots = document.getElementById('swipeDots');
    console.log('[home-page] swipeDots element:', swipeDots ? 'found' : 'NOT FOUND');
    if (swipeDots) {
      swipeDots.innerHTML = '<div class="swipe-dot on"></div>';
      console.log('[home-page] swipeDots rendered');
    }
  }

  async function loadDataAsync() {
    console.log('[home-page] loadDataAsync started');
    try {
      console.log('[home-page] calling HomeData.getHomeData');
      var data = await HomeData.getHomeData();
      console.log('[home-page] HomeData received:', data);
      
      // User's own statuses now come from the same response
      var myStatuses = data.myStatuses || [];
      var allStatuses = data.statuses || [];
      
      // If backend didn't return myStatuses, fall back to old method
      var mineReady = myStatuses.length > 0;
      if (!mineReady && window.DroboardStatus) {
        try {
          console.log('[home-page] refreshing my statuses (fallback)');
          await window.DroboardStatus.refreshMine();
          mineReady = true;
          console.log('[home-page] my statuses refreshed (fallback)');
        } catch (e) {
          console.log('[home-page] status refresh error:', e);
          toast('Could not load your story ring — refresh to retry.');
        }
      }
      
      // Update global state
      window.__homeStatuses = mineReady ? mergeMyStatuses(allStatuses) : allStatuses;
      window.__homeHero = data.heroStories || [];
      console.log('[home-page] global state updated');
      
      // Re-render with real data
      console.log('[home-page] re-rendering with real data');
      renderStatusRow(window.__homeStatuses);
      renderHero(window.__homeHero);
      console.log('[home-page] UI updated with data');
      
      // Update notification badge
      var nc = data.notifCount;
      var el = document.querySelector('.notif-count');
      if (el && typeof nc === 'number') el.textContent = nc;
      console.log('[home-page] load complete');
    } catch (err) {
      console.error('[home-page] load failed:', err);
      toast('Could not load feed. Pull down to retry.');
    }
  }

  window.HomePageService = { init, renderStatusRow, renderHero, renderSkeleton, loadDataAsync, heroSlideHTML };
  // auto-init when DOM ready (Pages/index.html just includes this file)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
