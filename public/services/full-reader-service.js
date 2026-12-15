/* ===============================================================
   FULL READER SERVICE
   Full-chapter reader orchestration. Page calls FullReader.init().
=============================================================== */
(function () {
  "use strict";

  /* ══ UTILS ══ */
  function toast(m) {
    const t = document.getElementById("toastEl");
    if (!t) return;
    t.textContent = m;
    t.classList.add("show");
    clearTimeout(t._t);
    t._t = setTimeout(() => t.classList.remove("show"), 2500);
  }
  function fmtN(n) { return n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n); }
  function esc(s) { return (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  /* ══ CENTRAL DATA — populated by bootLive() ══ */
  let FS = { id: '', title: '', chapters: [], unlockedThrough: 0, author: {}, board: null, similar: [], shares: 0, tips: 0 };
  let TEAMS = [];
  let currentStoryId = '';
  let AUTHOR = { id: '', name: 'Writer', avatar: '', handle: '@writer' };

  /* ══ SEASONS + CHAPTER CONTENT — populated by bootLive() ══ */
  const SEASONS_DATA = [{ label: 'Season 1', chs: [] }];
  const CHAPTER_CONTENT = {};
  function genericParas(title) {
    return [
      'This chapter continues the story — "' + esc(title) + '." The details replay in fragments: a door left ajar, a name spoken too carefully, a silence that says more than the sentence that follows it.',
      "Every choice made here presses against the ones that came before it. Nothing is undone. Nothing is simple.",
      "By the final page, something has shifted — quietly, the way most important things do.",
    ];
  }
  function getChapterParas(seasonIdx, ch) {
    const key = "s" + (seasonIdx + 1) + "c" + ch.n;
    return CHAPTER_CONTENT[key] || genericParas(ch.title);
  }

  /* ══ PREMIUM + WORD COUNT (for 300-word ads) ══ */
  function isPremiumUser() {
    try {
      const raw = localStorage.getItem('droboard_premium') || localStorage.getItem('dro_premium');
      if (raw === 'true' || raw === '1') return true;
      if (D && D.USERS && D.USERS['You_Reader'] && D.USERS['You_Reader'].isPremium) return true;
      if (FS && FS.isPremium) return true;
    } catch(e){}
    return false;
  }
  function countWords(s){ return (s||'').trim().split(/\s+/).filter(Boolean).length; }

  /* ══ AD STATE — mirrors scroll reader: how each chapter was unlocked
     (free/coin/ads), the fullReader placement flags, and slot toggles.
     Coin-unlocked chapters stay ad-free unless marketing flips
     fullReader.paidUnlockAds. ══ */
  const ADST = { unlockMode: {}, paidUnlockAdsOn: false, adsEnabled: true, slots: {} };
  // Server-owned chapter ids. Seeded from read-state (Entitlements) and only
  // extended after a successful server unlock — never from localStorage.
  const OWNED_IDS = new Set();
  function chKey(si, ci) {
    const chs = (SEASONS_DATA[si] || {}).chs || [];
    return si + ':' + ((chs[ci] || {}).n || ci);
  }
  function markUnlockRange(si, fromIdx, howMany, mode) {
    const chs = (SEASONS_DATA[si] || {}).chs || [];
    const last = howMany === "all" ? chs.length - 1 : Math.min(chs.length - 1, fromIdx + howMany - 1);
    for (let i = fromIdx; i <= last; i++) {
      if (chs[i]) ADST.unlockMode[si + ':' + chs[i].n] = mode;
    }
  }
  function paidAdsOff() { return ADST.paidUnlockAdsOn !== true; }
  function chapterAdFree(si, ci) {
    const chs = (SEASONS_DATA[si] || {}).chs || [];
    const ch = chs[ci];
    if (!ch) return false;
    return paidAdsOff() && ADST.unlockMode[si + ':' + ch.n] === 'coin';
  }
  // Monetag popup: once per FREE chapter only — never locked/paid.
  let _monetagSeen = {};
  function maybeMonetagChapter(si, ci) {
    try {
      const chs = (SEASONS_DATA[si] || {}).chs || [];
      const ch = chs[ci];
      if (!ch || ch.state === 'locked' || chapterAdFree(si, ci)) return;
      if (ADST.adsEnabled === false || !slotOn('fullReader:vignette')) return;
      const key = String(currentStoryId || '') + ':' + ch.n;
      if (_monetagSeen[key]) return;
      const banners = window._fullReaderBanners || [];
      const item = banners.find(function (b) { return b && b.ad && /monetag/i.test(String(b.ad.brand || '')); });
      if (!item || !item.ad || !window.DroboardAdCard || !DroboardAdCard.renderEmbed) return;
      _monetagSeen[key] = true;
      const host = document.createElement('div');
      host.style.display = 'none';
      host.setAttribute('data-monetag-free', '1');
      host.innerHTML = DroboardAdCard.renderEmbed(item.ad);
      document.body.appendChild(host);
      try { DroboardAdCard.hydrateEmbeds && DroboardAdCard.hydrateEmbeds(host); } catch (e) {}
    } catch (e) {}
  }
  function slotOn(key) {
    const s = ADST.slots || {};
    if (!(key in s)) return true;
    const v = s[key];
    return v !== false && !(v && typeof v === 'object' && v.enabled === false);
  }

  /* ══ WALLET — owned by the shared DroboardReader sheet
     (component/reader.js). This page builds no purchase UI: on coin lock
     it opens the sheet; the unlock retries after purchase. ══ */
  function updateCoinPill(balance) {
    const el = document.getElementById("coinBalanceLbl");
    if (el) el.textContent = fmtN(balance != null ? balance : (window.DroboardReader ? DroboardReader.getBalance() : 0));
  }
  // Real purchase inside the app build, simulated locally in demo
  // (the sheet shows its own loading state either way).
  function buyCoinsViaSheet(p) {
    if (window.DroboardIAP) {
      return window.DroboardIAP.purchase(p.storeProductId).then(function (result) {
        const status = result && result.status;
        if (status === "success") return { ok: true, coins: (result.coins != null ? result.coins : p.coins) };
        if (status === "cancelled") return { ok: false, message: "Purchase cancelled" };
        return { ok: false, message: (result && result.message) || "Purchase failed. Please try again." };
      }).catch(function (err) {
        console.error("[Droboard IAP] purchase failed", err);
        return { ok: false, message: "Purchase failed. Please try again." };
      });
    }
    return Promise.resolve({ ok: false, message: "Payments are not available on this device. Use the official app to buy coins." });
  }

  /* ══ TEAMS (from central data) ══ */
  let teamCounts = {};
  TEAMS.forEach(t => { teamCounts[t.id] = t.count || 0; });
  let teamPicked = null;

  function renderTeams() {
    const grid = document.getElementById("teamGrid");
    if (!grid) return;
    grid.innerHTML = TEAMS.map(t =>
      '<div class="team-btn' + (teamPicked === t.id ? " selected" : "") + '" data-team="' + t.id + '" onclick="FullReader.pickTeam(\'' + t.id + '\')">' +
        '<div class="team-icon">' + t.icon + '</div>' +
        '<div class="team-info">' +
          '<div class="team-name">' + t.name + '</div>' +
          '<div class="team-count" id="tc-' + t.id + '">' + fmtN(teamCounts[t.id]) + '</div>' +
        '</div>' +
        '<div class="team-check" id="tck-' + t.id + '"><i class="' + (teamPicked === t.id ? "fas fa-check-circle" : "far fa-circle") + '"></i></div>' +
      '</div>'
    ).join("");
    const tot = Object.values(teamCounts).reduce((a, b) => a + b, 0) || 1;
    document.getElementById("teamBarsWrap").innerHTML = TEAMS.map(t =>
      '<div class="team-bar-seg" data-team="' + t.id + '" style="width:' + Math.round(teamCounts[t.id] / tot * 100) + '%"></div>'
    ).join("");
    document.getElementById("teamBarLabels").innerHTML = TEAMS.map(t => {
      const pct = Math.round(teamCounts[t.id] / tot * 100);
      return '<div class="team-bar-lbl" style="width:' + pct + '%"><span class="dot" style="background:' + t.col + '"></span><span style="color:' + t.col + ';font-size:8px;">' + pct + '%</span></div>';
    }).join("");
  }
  function pickTeam(t) {
    if (teamPicked === t) return;
    if (teamPicked) teamCounts[teamPicked]--;
    teamPicked = t;
    teamCounts[t]++;
    const team = TEAMS.find(x => x.id === t);
    toast(team.icon + " You're " + team.name + "!");
    renderTeams();
    const commentTeamChip = document.querySelector('.dcs-team-picker .dcs-team-chip[data-team="' + t + '"]');
    if (commentTeamChip) commentTeamChip.click();
    // open comment box and scroll there
    const sec = document.getElementById("commentsSection");
    if (sec) {
      try { if (window.DroboardComments && typeof DroboardComments.open === 'function') DroboardComments.open(); } catch(e){}
      sec.scrollIntoView({behavior:"smooth", block:"start"});
      setTimeout(()=>{ const inp=document.querySelector('#commentsPlaceholder textarea, .dcs-input, textarea[placeholder*="comment" i]'); if(inp) inp.focus(); }, 350);
    }
  }

  /* ══ REACTIONS — story-level state from the live book payload ══
     The reader's real per-chapter reaction surface lives at the chapter end
     (component/chapter-reactions.js). This binding only keeps any story-level
     trigger honest: no seeded counts, no ephemeral demo state. */
  function initReactions() {
    if (!window.DroboardReactionPicker) return;
    const phoneEl = document.querySelector(".phone");
    if (!phoneEl) return;

    const sid = "story-" + currentStoryId;
    const rxState = FS.reactions || { counts: {}, userRx: null };
    const seed = { userRx: rxState.userRx || null };
    Object.keys(rxState.counts || {}).forEach(k => { seed[k] = rxState.counts[k] || 0; });

    DroboardReactionPicker.attachCounters(phoneEl, {
      reactorsTargetType: "story",
      reactorsTargetId: (id) => String(id).replace(/^story-/, ""),
      getCounts: (id) => String(id) === sid ? seed : null,
      save: (_id, state) => {
        const base = "/api/books/" + encodeURIComponent(currentStoryId) + "/reaction";
        const req = state.userRx
          ? fetch(base, {
              method: "POST", credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ rid: state.userRx }),
            })
          : fetch(base, { method: "DELETE", credentials: "include" });
        req.then((r) => r.ok ? r.json() : null)
          .then((j) => { if (j) FS.reactions = { counts: j.counts || {}, userRx: j.userRx || null }; })
          .catch(() => {});
      },
    });

    // Replace bottom bar Like button with reaction-picker trigger (when the
    // host markup has one) using the real counts.
    const bbLike = document.getElementById("bbLike");
    if (bbLike) {
      bbLike.outerHTML = DroboardReactionPicker.renderTrigger(sid, {
        liked: rxState.userRx === "love",
        likeCount: Object.keys(seed).reduce((a, k) => k === "userRx" ? a : a + (Number(seed[k]) || 0), 0),
      });
    }
  }

  /* ══ SETTINGS ══ */
  let fsVal = 14; const FS_MIN = 11, FS_MAX = 24;
  function changeFontSize(d) {
    fsVal = Math.min(FS_MAX, Math.max(FS_MIN, fsVal + d));
    document.documentElement.style.setProperty("--fs", fsVal + "px");
    document.getElementById("fontSizeDisplay").textContent = fsVal + "px";
    document.getElementById("fontPreview").style.fontSize = Math.max(9, fsVal - 4) + "px";
  }
  function setLH(el, val) {
    document.querySelectorAll(".lh-opt").forEach(x => x.classList.remove("on"));
    el.classList.add("on");
    document.documentElement.style.setProperty("--lh", val);
  }
  function setFF(el, val) {
    document.querySelectorAll(".ff-opt").forEach(x => x.classList.remove("on"));
    el.classList.add("on");
    document.documentElement.style.setProperty("--font-story", val);
  }
  function setTheme(el, theme) {
    document.body.className = theme;
    document.documentElement.setAttribute('data-theme', theme === 'theme-white' ? 'light' : 'dark');
    try {
      localStorage.setItem('dro_reader_theme', theme);
      if (theme === 'theme-white') localStorage.setItem('droboardTheme', 'light');
      else if (theme === 'theme-dark') localStorage.setItem('droboardTheme', 'dark');
    } catch (e) {}
    document.querySelectorAll(".theme-opt").forEach(x => x.classList.remove("on"));
    el.classList.add("on");
  }
  // Readers honor the site theme: stored reader choice wins, otherwise the
  // shared light/dark setting (discussion + every other page use it).
  function applyStoredTheme() {
    let theme = null;
    try {
      theme = localStorage.getItem('dro_reader_theme');
      if (!theme || theme === 'theme-dark') {
        const site = localStorage.getItem('droboardTheme');
        if (site === 'light') theme = 'theme-white';
        else if (!theme) theme = 'theme-dark';
      }
    } catch (e) {}
    if (theme) {
      document.body.className = theme;
      document.documentElement.setAttribute('data-theme', theme === 'theme-white' ? 'light' : 'dark');
      document.querySelectorAll(".theme-opt").forEach(x => {
        const on = (x.getAttribute('data-theme') || '') === theme;
        x.classList.toggle("on", on);
      });
    }
  }
  function openSettings() {
    document.getElementById("settingsPanel").classList.add("open");
    document.getElementById("overlayBg").classList.add("show");
  }

  /* ══ CHAPTERS PANEL ══ */
  let curSeasonIdx = 0;
  let curChIdx = Math.max(0, (FS.unlockedThrough || 1) - 1);
  let panelActiveSeason = curSeasonIdx;

  /* ══ LIVE BOOK + READ TRACKING ══
     ?story=<bookId> loads the real book/chapters/read-state over the demo
     seed (demo stands on any failure). Tracking posts only for live books. */
  let LIVE_BOOK = null;
  function storyIdNow() { return (LIVE_BOOK && LIVE_BOOK.id) || currentStoryId; }
  function urlStoryId() { try { return new URLSearchParams(location.search).get('story') || ''; } catch (e) { return ''; } }
  function htmlToParas(html) {
    let t = String(html == null ? '' : html);
    t = t.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'");
    // Accept the div/br output of rich-text editors as paragraph breaks as
    // well as real <p> tags — otherwise whole chapters render as one block.
    t = t.replace(/<div>\s*<br\s*\/?>\s*<\/div>/gi, '\n\n');
    t = t.replace(/<br\s*\/?>/gi, '\n');
    t = t.replace(/<\/(?:div|p|h[1-6]|li|blockquote|section)>/gi, '\n\n');
    t = t.replace(/<[^>]+>/g, '');
    t = t.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n');
    let paras = t.split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
    if (paras.length <= 1 && t.indexOf('\n') !== -1) {
      paras = t.split(/\n+/).map(s => s.trim()).filter(Boolean);
    }
    return paras;
  }
  async function bootLive() {
    const sid = urlStoryId();
    if (!sid) throw new Error('No story ID in URL (?story=)');
    console.log('[full-reader] bootLive: loading story', sid);
    const [bRes, cRes] = await Promise.all([
      fetch('/api/books/' + encodeURIComponent(sid), { credentials: 'include' }),
      fetch('/api/books/' + encodeURIComponent(sid) + '/chapters', { credentials: 'include' }),
    ]);
    if (!bRes.ok) throw new Error('Story not found (' + bRes.status + ')');
    if (!cRes.ok) throw new Error('Chapters failed (' + cRes.status + ')');
    const book = await bRes.json();
    const cj = await cRes.json();
    console.log('[full-reader] Chapters response:', cj.length || cj.items?.length || 'unknown', 'items');
    const raw = Array.isArray(cj) ? cj : (cj.items || cj.chapters || []);
    console.log('[full-reader] Raw chapters:', raw.length, 'total');
    const live = (raw || []).filter(c => ['live', 'published'].includes(String(c.status || '')));
    console.log('[full-reader] Live chapters:', live.length, 'of', raw.length);
    if (!book || !book.id) throw new Error('Invalid story data');
    if (!live.length) throw new Error('No published chapters yet');
    let state = {};
    try {
      const sRes = await fetch('/api/stories/' + encodeURIComponent(book.id) + '/read-state', { credentials: 'include' });
      if (sRes.ok) state = await sRes.json();
    } catch (e) {}
    await applyLiveBook(book, live, state);
    LIVE_BOOK = book;
  }
  async function applyLiveBook(book, live, state) {
    // Populate FS + AUTHOR from real backend data
    currentStoryId = book.id;
    FS.id = book.id;
    FS.title = book.title || '';
    FS.category = book.genre || '';
    FS.cover = book.cover || '';
    FS.synopsis = book.synopsis || '';
    /* Live genre membership from the book payload — see books.service.js
       hubs.board. Null means this story has no board (no card to join). */
    FS.board = (book.hubs && book.hubs.board) || null;
    FS.shares = (book.stats && book.stats.shares) || book.sharesCount || 0;
    FS.tips = book.tipCount || 0;
    FS.reactions = book.reactions || { counts: {}, userRx: null };
    FS.similar = (book.similar || []).map(x => ({ id: x.id, cover: x.cover, title: x.title, author: (x.author && x.author.name) || '' }));
    const w = book.writer || {};
    AUTHOR.id = w.id || '';
    AUTHOR.name = w.name || w.username || 'Writer';
    AUTHOR.handle = w.handle || ('@' + (w.username || 'writer'));
    AUTHOR.avatar = w.avatar || '';

    (state.unlocked || []).forEach(function (id) { OWNED_IDS.add(String(id)); });
    const unlocked = OWNED_IDS;
    const prog = state.progress || {};
    // Subscribers (including Merge Pass) get every chapter open — no coin lock.
    let subscribed = false;
    try {
      if (window.ReaderTrack && ReaderTrack.entitlements) {
        const ent = await ReaderTrack.entitlements();
        subscribed = !!(ent && ent.plan);
      }
    } catch (e) {}
    const chs = live.map(c => {
      const key = String(c.id || c.n);
      const p = prog[key] || prog[String(c.n)] || null;
      const done = !!(p && p.finished);
      const gate = book.freeChapters != null ? Number(book.freeChapters) : 3;
      const open = subscribed || !book.vipLocked || +c.n <= gate || unlocked.has(key) || unlocked.has(String(c.n)) || done;
      return {
        n: c.n, title: c.title, words: c.words || 0, liveId: c.id, price: c.price || 0,
        meta: Math.max(1, Math.round((c.words || 600) / 200)) + ' min',
        state: done ? 'done' : (open ? 'current' : 'locked'),
        // Chapter-end reaction strip: counts + this reader's active rid come
        // from the chapters list, so switching chapters costs no extra call.
        reactions: c.reactionCounts || {},
        userRx: c.userRx || null,
      };
    });
    live.forEach(c => { 
      console.log('[full-reader] Chapter:', c.n, 'has content:', !!c.content, 'length:', (c.content || '').length);
      CHAPTER_CONTENT['s1c' + c.n] = htmlToParas(c.content).slice(0, 60); 
    });
    SEASONS_DATA.length = 0;
    SEASONS_DATA.push({ label: 'Season 1', chs });
    FS.unlockedThrough = chs.filter(c => c.state !== 'locked').length || 1;
    try {
      const urlCh = parseInt(new URLSearchParams(location.search).get('ch'), 10) || 0;
      if (!urlCh && state.lastChapterId) {
        const idx = chs.findIndex(c => String(c.liveId) === String(state.lastChapterId) || +c.n === +state.lastChapterId);
        if (idx > -1) { curSeasonIdx = 0; curChIdx = idx; panelActiveSeason = 0; return; }
      }
      const firstOpen = chs.findIndex(c => c.state !== 'locked');
      curSeasonIdx = 0; curChIdx = Math.max(0, firstOpen); panelActiveSeason = 0;
    } catch (e) {}
  }

  /* per-chapter read session: flushed on leave, finished at 85% scroll */
  let TrackSession = null, TrackScrollBound = false;
  function TrackLeave() { try { if (TrackSession) TrackSession.stop(); } catch (e) {} TrackSession = null; }
  function TrackScrollCheck() {
    if (!TrackSession) return;
    try {
      const sb = document.getElementById('scrollBody');
      const max = sb.scrollHeight - sb.clientHeight;
      // Measure whichever container actually scrolls (inner shell or window)
      // and forward the real position to the session so it is persisted.
      let pct = 0;
      if (max > 0) pct = Math.round(sb.scrollTop / max * 100);
      else {
        const doc = document.documentElement;
        const maxW = doc.scrollHeight - doc.clientHeight;
        if (maxW > 0) pct = Math.round(((window.scrollY || doc.scrollTop || 0) / maxW) * 100);
      }
      if (TrackSession.setPct) TrackSession.setPct(pct);
      if (max > 0 && (sb.scrollTop / max) >= 0.85) TrackSession.finish();
    } catch (e) {}
  }

  function renderSeasonTabs() {
    // Single flat chapter list — no seasons, so no tabs. Container hidden.
    try {
      document.getElementById("seasonTabs").innerHTML = "";
      document.getElementById("seasonTabs").style.display = "none";
    } catch (e) {}
  }
  function setPanelSeason(i) { panelActiveSeason = 0; renderSeasonTabs(); renderChList(); }
  function renderChList() {
    const chs = SEASONS_DATA[panelActiveSeason].chs;
    document.getElementById("chListPanel").innerHTML = chs.map((c, idx) => {
      const isCurrent = panelActiveSeason === curSeasonIdx && idx === curChIdx;
      const numEl = c.state === "done"
        ? '<div class="ch-num done"><i class="fas fa-check" style="font-size:9px"></i></div>'
        : c.state === "locked"
        ? '<div class="ch-num locked"><i class="fas fa-lock" style="font-size:9px"></i></div>'
        : '<div class="ch-num current">' + c.n + "</div>";
      let badge = "";
      if (c.state === "locked") badge = '<span class="ch-row-badge crb-locked">LOCKED</span>';
      else if (c.badge === "new") badge = '<span class="ch-row-badge crb-new">NEW</span>';
      else if (c.badge === "free") badge = '<span class="ch-row-badge crb-free">FREE</span>';
      const right = isCurrent ? '<span class="ch-current-badge">Reading</span>'
        : c.state === "done" ? '<i class="fas fa-check ch-done-check"></i>'
        : c.state === "locked" ? '<i class="fas fa-lock" style="color:var(--gold);font-size:12px"></i>'
        : "";
      return '<div class="ch-row' + (isCurrent ? " current" : "") + (c.state === "locked" ? " locked" : "") + '" onclick="FullReader.openChapterFromPanel(' + panelActiveSeason + "," + idx + ')">' +
        numEl +
        '<div class="ch-row-body"><div class="ch-row-title">Ch.' + c.n + " — " + esc(c.title) + '</div><div class="ch-row-meta">' + c.meta + " " + badge + "</div></div>" +
        '<div class="ch-row-right">' + right + "</div>" +
      "</div>";
    }).join("");
  }
  function openChapterFromPanel(seasonIdx, idx) {
    closeChPanel();
    const ch = ((SEASONS_DATA[seasonIdx] || {}).chs || [])[idx];
    if (!ch) return;
    TrackLeave();
    window.location.href = chapterUrl(ch.n);
  }
  function openChPanel() {
    panelActiveSeason = curSeasonIdx;
    renderSeasonTabs();
    renderChList();
    document.getElementById("chPanel").classList.add("open");
    document.getElementById("overlayBg").classList.add("show");
  }
  function closeChPanel() {
    document.getElementById("chPanel").classList.remove("open");
    document.getElementById("overlayBg").classList.remove("show");
  }

  /* ══ UNLOCK CARD + CHAPTER NAVIGATION ══ */
  function renderUnlockCard(seasonIdx, chIdx) {
    const chs = SEASONS_DATA[seasonIdx].chs;
    const ch = chs[chIdx];
    // Prices come from the chapter rows the server sent — no hardcoded demo
    // numbers. The server re-reads each chapter's price when we deduct.
    const sumFrom = function (from, count) {
      return chs.slice(from, count == null ? undefined : from + count)
        .reduce(function (s, c) { return s + (Number(c.price) || 0); }, 0);
    };
    const oneCost = Number(ch.price) || 0;
    const remaining = chs.length - chIdx;
    const storyCost = sumFrom(chIdx);
    // Only offer the bundle when there are MORE chapters than the bundle
    // covers — otherwise it is identical to "Full story" at the same price.
    const bundleCount = Math.min(5, remaining);
    const bundleCost = sumFrom(chIdx, bundleCount);
    const bundleOpt = remaining > 5
      ? '<div class="unlock-opt reco" onclick="FullReader.attemptUnlockChapter(' + seasonIdx + "," + chIdx + ",'bundle'," + bundleCost + ")\">" +
          '<div class="unlock-opt-lbl"><div class="unlock-opt-t">Next ' + bundleCount + ' chapters ⭐</div><div class="unlock-opt-s">Best value bundle</div></div>' +
          '<div class="unlock-opt-price"><i class="fas fa-coins" style="font-size:10px"></i> ' + bundleCost + '</div>' +
        "</div>"
      : '';
    const adsOn = (LIVE_BOOK && LIVE_BOOK.allowAdUnlock !== false);
    var html = '<div class="unlock-card" id="unlockCard">' +
      '<div class="unlock-icon"><i class="fas fa-lock"></i></div>' +
      '<div class="unlock-title">Unlock Chapter ' + ch.n + "</div>" +
      '<div class="unlock-sub">Continue with coins, or unlock the rest of the story.</div>' +
      '<div class="unlock-opts">' +
        '<div class="unlock-opt" onclick="FullReader.attemptUnlockChapter(' + seasonIdx + "," + chIdx + ",'one'," + oneCost + ")\">" +
          '<div class="unlock-opt-lbl"><div class="unlock-opt-t">This chapter only</div><div class="unlock-opt-s">Chapter ' + ch.n + "</div></div>" +
          '<div class="unlock-opt-price"><i class="fas fa-coins" style="font-size:10px"></i> ' + oneCost + '</div>' +
        "</div>" +
        bundleOpt +
        '<div class="unlock-opt' + (remaining > 5 ? '' : ' reco') + '" onclick="FullReader.attemptUnlockChapter(' + seasonIdx + "," + chIdx + ",'story'," + storyCost + ")\">" +
          '<div class="unlock-opt-lbl"><div class="unlock-opt-t">Full story</div><div class="unlock-opt-s">' + remaining + ' remaining chapter' + (remaining === 1 ? '' : 's') + '</div></div>' +
          '<div class="unlock-opt-price"><i class="fas fa-coins" style="font-size:10px"></i> ' + storyCost + '</div>' +
        "</div>" +
        (adsOn
          ? '<div class="unlock-opt" onclick="FullReader.watchAdsUnlock()">' +
              '<div class="unlock-opt-lbl"><div class="unlock-opt-t">Watch ads</div><div class="unlock-opt-s" id="adprogSub">Watch short ads to unlock free</div></div>' +
              '<div class="unlock-opt-price"><i class="fas fa-play" style="font-size:10px"></i> <span id="adprogNow">Ads</span></div>' +
            "</div>"
          : '') +
      "</div>" +
    "</div>";
    // Load the real required-ads count from the server for this chapter.
    // Guests read the book's configured count from LIVE_BOOK instead (the
    // progress endpoint needs an account and would otherwise mask it as 0/1).
    var guestLabelF = window.RequireAuth ? RequireAuth.isGuest()
      : (window.AuthSession ? AuthSession.isGuest() : false);
    if (adsOn && guestLabelF) {
      var freq = Math.max(1, Number((LIVE_BOOK && LIVE_BOOK.adsPerChapter) || 1));
      setTimeout(function () {
        var flbl = document.getElementById("adprogNow");
        var fsub = document.getElementById("adprogSub");
        if (flbl) flbl.textContent = "0/" + freq;
        if (fsub) fsub.textContent = freq + " ad" + (freq === 1 ? "" : "s") + " to unlock this chapter free";
      }, 0);
    } else if (adsOn && window.RewardedUnlock && ch.liveId) {
      window.RewardedUnlock.progress(storyIdNow(), ch.liveId).then(function (p) {
        var lbl = document.getElementById("adprogNow");
        var sub = document.getElementById("adprogSub");
        if (lbl) lbl.textContent = p.done + "/" + p.required;
        if (sub) sub.textContent = p.owned ? "Already unlocked" : (p.required + " ad" + (p.required === 1 ? "" : "s") + " to unlock this chapter free");
      });
    }
    if (adsOn && window.DroboardRewardedAd && window.DroboardRewardedAd.preload) {
      try { window.DroboardRewardedAd.preload(); } catch (e) {}
    }
    return html;
  }

  async function attemptUnlockChapter(seasonIdx, chIdx, mode, cost) {
    if (!window.DroboardReader) { toast("Reader unavailable — please reload"); return; }
    const bookId = storyIdNow();
    const chs = SEASONS_DATA[seasonIdx].chs;
    const last = mode === "one" ? chIdx : (mode === "story" ? chs.length - 1 : Math.min(chs.length - 1, chIdx + 4));
    const targets = [];
    for (let i = chIdx; i <= last; i++) if (chs[i]) targets.push(chs[i]);
    // Balance guard for the whole selection (server re-checks per chapter).
    if (DroboardReader.getBalance() < cost) {
      toast("Not enough coins — top up below");
      DroboardReader.openBuyCoins(function () { attemptUnlockChapter(seasonIdx, chIdx, mode, cost); });
      return;
    }
    // Persist each unlock to the DB (real Entitlement) before marking locally.
    let okAll = true;
    for (const ch of targets) {
      if (!ch.liveId) continue;
      const r = await DroboardReader.unlockChapter(bookId, ch.liveId);
      if (!r.ok) { okAll = false; toast("Unlock failed — " + (r.error || "try again")); break; }
      OWNED_IDS.add(String(ch.liveId));
    }
    if (!okAll) return;
    updateCoinPill(DroboardReader.getBalance());
    if (mode === "one") {
      markUnlockRange(seasonIdx, chIdx, 1, 'coin');
      chs[chIdx].state = "current";
    } else if (mode === "bundle") {
      markUnlockRange(seasonIdx, chIdx, 5, 'coin');
      for (let i = chIdx; i < Math.min(chs.length, chIdx + 5); i++) chs[i].state = "done";
      chs[chIdx].state = "current";
    } else if (mode === "story") {
      markUnlockRange(seasonIdx, chIdx, "all", 'coin');
      for (let i = chIdx; i < chs.length; i++) chs[i].state = "done";
      chs[chIdx].state = "current";
    }
    toast("Unlocked!");
    renderChapterView(seasonIdx, chIdx);
    renderChList();
  }

  /* Re-mount the thread when moving between paid and free chapters so
     the thread slot follows the same ad-free rule. */
  let _lastThreadAdFree = null;
  function syncThreadAds() {
    const free = ADST.adsEnabled === false || chapterAdFree(curSeasonIdx, curChIdx);
    if (free === _lastThreadAdFree) return;
    _lastThreadAdFree = free;
    try { initComments(); } catch (e) {}
  }

  function renderChapterView(seasonIdx, chIdx) {
    TrackLeave();
    curSeasonIdx = seasonIdx;
    curChIdx = chIdx;
    maybeMonetagChapter(seasonIdx, chIdx);
    try {
      const _chs = (SEASONS_DATA[seasonIdx] || {}).chs || [];
      if (window.ReadingHistory && _chs[chIdx]) ReadingHistory.touch(currentStoryId, _chs[chIdx].n);
    } catch (e) {}
    const season = SEASONS_DATA[seasonIdx];
    const ch = season.chs[chIdx];
    const locked = ch.state === "locked";
    if (!locked && window.ReaderTrack && LIVE_BOOK) {
      TrackSession = ReaderTrack.session(storyIdNow(), (ch.liveId || ch.n), ch.words || 0);
      if (!TrackScrollBound) {
        TrackScrollBound = true;
        try {
          document.getElementById('scrollBody').addEventListener('scroll', TrackScrollCheck, { passive: true });
          // The inner container only scrolls on a bounded shell; otherwise the
          // window does, so listen there too or progress would stay at 0.
          window.addEventListener('scroll', TrackScrollCheck, { passive: true });
        } catch (e) {}
      }
    }

    document.getElementById("chTitleEl").textContent = ch.title;
    document.getElementById("chMetaSC").innerHTML = '<i class="fas fa-book-open" style="font-size:8px"></i> Ch ' + ch.n;
    document.getElementById("tbChInfo").textContent = ch.title;
    document.getElementById("chNavCenter").textContent = "Ch " + ch.n + " of " + season.chs.length;
    // topbar + hero chrome (was hardcoded markup) rendered from story data
    // The hero uses this story's own cover — never a stock/demo image.
    try {
      const hero = document.getElementById("chHeroBg");
      if (hero) hero.style.backgroundImage = FS.cover ? 'url("' + String(FS.cover).replace(/"/g, '%22') + '")' : 'none';
    } catch (e) {}
    document.getElementById("tbStoryTitle").textContent = FS.title || "Story";
    var catBadge = document.querySelector(".ch-cat-badge");
    if (catBadge) {
      if (FS.category) { catBadge.textContent = FS.category; catBadge.style.display = ""; }
      else catBadge.style.display = "none";
    }
    var authorPill = document.getElementById("chMetaAuthor");
    if (authorPill) authorPill.innerHTML = "✍️ " + esc(AUTHOR.name);
    var readPill = document.getElementById("chMetaRead");
    if (readPill) readPill.innerHTML = '<i class="far fa-clock" style="font-size:8px"></i> ~' + Math.max(1, Math.round((ch.words || 600) / 200)) + " min read";

    const prevBtn = document.getElementById("prevChBtn");
    const nextBtn = document.getElementById("nextChBtn");
    const nextLbl = document.getElementById("nextChLabel");
    const nextIco = document.getElementById("nextChIcon");
    prevBtn.classList.toggle("disabled", chIdx <= 0);

    const hasNext = chIdx < season.chs.length - 1;
    nextBtn.classList.remove("disabled", "locked-next");
    if (!hasNext) {
      nextBtn.classList.add("disabled");
      nextLbl.textContent = "You're caught up";
      nextIco.className = "fas fa-check";
    } else {
      const nextCh = season.chs[chIdx + 1];
      if (nextCh.state === "locked") {
        nextBtn.classList.add("locked-next");
        nextLbl.textContent = "Unlock";
        nextIco.className = "fas fa-lock";
      } else {
        nextLbl.textContent = "Next";
        nextIco.className = "fas fa-chevron-right";
      }
    }

    const paras = getChapterParas(seasonIdx, ch);
    const storyTextEl = document.getElementById("storyText");
    if (locked) {
      storyTextEl.innerHTML = paras.map(p => "<p>" + p + "</p>").join("");
    } else {
      const mid = Math.floor(paras.length / 2);
      let htmlParas = '';
      paras.forEach((p, pi) => {
        // One center ad slot at the midpoint (marketing slot fullReader:center).
        // No per-N-words boxes: editors control cadence in the marketing console.
        if (pi === mid && !isPremiumUser() && ADST.adsEnabled !== false && slotOn('fullReader:center') && !chapterAdFree(seasonIdx, chIdx)) {
          htmlParas += '<div id="chCenterAd"><div id="chCenterAdSlot"></div></div>';
        }
        htmlParas += "<p>" + p + "</p>";
      });
      storyTextEl.innerHTML = htmlParas;
      try { fillCenterSlot(); } catch (e) {} 
    }
    storyTextEl.classList.toggle("locked-fade", locked);

    const existingCard = document.getElementById("unlockCard");
    if (existingCard) existingCard.remove();
    // engagement mount (polls + predictions) — reused across chapters.
    // Anchored after the bottom ad slot when present.
    let engMount = document.getElementById("readerEngMount");
    if (engMount) engMount.remove();
    if (!locked && window.ReaderEngagement) {
      const anchor = document.getElementById('chBottomAd') || storyTextEl;
      anchor.insertAdjacentHTML("afterend", '<div id="readerEngMount" style="max-width:680px;margin:0 auto;padding:0"></div>');
      engMount = document.getElementById("readerEngMount");
      try {
        const live = (ch.liveId && storyIdNow()) ? { bookId: storyIdNow(), chapterId: ch.liveId } : null;
        window.ReaderEngagement.renderInto("s" + (seasonIdx + 1) + "c" + ch.n, ch.n, engMount, ch.authorNote || ch.note || "", live ? { live: live, bookId: live.bookId, chapterId: live.chapterId } : null);
      } catch (e) {}
    }
    if (locked) {
      storyTextEl.insertAdjacentHTML("afterend", renderUnlockCard(seasonIdx, chIdx));
    }

    document.getElementById("teamSidingSection").style.display = locked ? "none" : "";
    document.getElementById("commentsSection").style.display = locked ? "none" : "";
    if (locked) {
      // Locked chapters carry NO ads anywhere (do not discourage unlocking).
      try { document.getElementById("adSlotWrap").style.display = "none"; } catch (e) {}
      try { const ch = document.getElementById('chCenterAd'); if (ch) ch.style.display = 'none'; } catch (e) {}
      try { const bh = document.getElementById('chBottomAd'); if (bh) { bh.style.display = 'none'; bh.innerHTML = ''; } } catch (e) {}
      try { document.querySelectorAll('#storyText [data-adid], #storyText .ad-slot').forEach(el => el.remove()); } catch (e) {}
    } else {
      try { fillTopSlot(); } catch (e) {}
      try { fillCenterSlot(); } catch (e) {}
      try { fillBottomSlot(); } catch (e) {}
    }
    if (!locked) { try { syncThreadAds(); } catch (e) {} }
    // Comments belong to the chapter on screen — reload them on every chapter.
    if (!locked) { try { initComments(); } catch (e) {} }
    document.getElementById("chEndSection").style.display = locked ? "none" : "";
    if (!locked) {
      document.getElementById("chEndTitle").textContent = "Chapter " + ch.n + " complete";
      // Per-chapter reaction strip — drives the chapter reaction, never the
      // whole-book total. Counts/active rid arrived with the chapters list.
      try {
        if (window.DroboardChapterReactions) {
          window.DroboardChapterReactions.mount(document.getElementById("chEndReactions"), {
            storyId: storyIdNow(),
            chapterId: ch.liveId || String(ch.n),
            chapterN: ch.n,
            counts: ch.reactions || {},
            userRx: ch.userRx || null,
          });
        }
      } catch (e) {}
      try {
        var shEl = document.getElementById("ebShareCount");
        if (shEl) shEl.textContent = fmtN(FS.shares || 0);
        var tpEl = document.getElementById("ebTipsCount");
        if (tpEl) tpEl.textContent = fmtN(FS.tips || 0) + " tips";
      } catch (e) {}
      const nextExists = chIdx < season.chs.length - 1;
      document.getElementById("chEndSub").innerHTML = nextExists
        ? "Ready for the next chapter?<br/>" + season.chs[chIdx + 1].title
        : "You're all caught up on " + esc(FS.title || "this story") + ".<br/>New chapters drop soon.";
    }

    scrollChapterTop();
    renderChList();
  }

  /* Chapter navigation always restarts at the top: instant jump + a
     next-frame re-pin (covers late layout shifts from loading images). */
  function scrollChapterTop() {
    try {
      const sb = document.getElementById("scrollBody");
      if (!sb) return;
      try { sb.scrollTo({ top: 0, behavior: "auto" }); } catch (e) { sb.scrollTop = 0; }
      sb.scrollTop = 0;
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(function () { try { sb.scrollTop = 0; } catch (e) {} });
      }
    } catch (e) {}
  }

  /* ══ WATCH ADS TO UNLOCK — server-backed. Every ad is started and
     claimed through /api/wallet/unlock-ad*; the Entitlement the server
     books is the only thing that opens the chapter. ══ */
  function fullAdInventory() {
    return (window._fullReaderBanners || []).filter(function (b) {
      return b && (b.type === "banner" || b.type === "native") && b.ad;
    });
  }
  function watchAdsUnlock() {
    const chs = SEASONS_DATA[curSeasonIdx].chs;
    const ch = chs[curChIdx];
    if (!ch) { toast("This chapter cannot be unlocked with ads"); return; }
    var guest = window.RequireAuth ? RequireAuth.isGuest()
      : (window.AuthSession ? AuthSession.isGuest() : false);
    if (guest) {
      // Ephemeral guest unlock (see scroll reader): watch -> read now ->
      // rewatch next visit. Nothing is saved server-side.
      if (!window.DroboardRewardedAd) { toast("Ads unavailable right now"); return; }
      var freqN = Math.max(1, Number((LIVE_BOOK && LIVE_BOOK.adsPerChapter) || 1));
      var fdone = 0;
      (function playNextF() {
        window.DroboardRewardedAd.show({
          ads: fullAdInventory(),
          seconds: 15,
          rewardLabel: 'Watch to the end (' + (fdone + 1) + ' of ' + freqN + ') to read this chapter now',
          onComplete: function () {
            fdone++;
            if (fdone < freqN) {
              var flbl2 = document.getElementById("adprogNow");
              var fsub2 = document.getElementById("adprogSub");
              if (flbl2) flbl2.textContent = fdone + "/" + freqN;
              if (fsub2) fsub2.textContent = fdone + " of " + freqN + " ads watched";
              playNextF();
              return;
            }
            if (ch.liveId) OWNED_IDS.add(String(ch.liveId));
            markUnlockRange(curSeasonIdx, curChIdx, 1, 'ads');
            ch.state = "current";
            toast("Unlocked!");
            renderChapterView(curSeasonIdx, curChIdx);
            renderChList();
            setTimeout(function () { toast('Guest unlock lasts this visit only — sign in to keep it forever.'); }, 2800);
          },
          onQuit: function () { toast('Ad not finished or unavailable — no unlock'); },
        });
      })();
      return;
    }
    if (!window.RewardedUnlock) { toast("Ads unavailable right now"); return; }
    if (!ch.liveId) { toast("This chapter cannot be unlocked with ads"); return; }
    RewardedUnlock.watchAndUnlock({
      bookId: storyIdNow(),
      chapterId: ch.liveId,
      ads: fullAdInventory(),
      onProgress: function (done, required) {
        var lbl = document.getElementById("adprogNow");
        var sub = document.getElementById("adprogSub");
        if (lbl) lbl.textContent = done + "/" + required;
        if (sub) sub.textContent = done + " of " + required + " ads watched";
      },
      onUnlocked: function () {
        OWNED_IDS.add(String(ch.liveId));
        markUnlockRange(curSeasonIdx, curChIdx, 1, 'ads');
        ch.state = "current";
        toast("Unlocked!");
        renderChapterView(curSeasonIdx, curChIdx);
        renderChList();
      },
      onError: function (msg) { toast(msg); },
    });
  }

  /* Chapter navigation = real navigation (?story=&ch=): a fresh page load
     always starts at the top — no scroll-position fights. */
  function chapterUrl(n) {
    return 'full-reader.html?story=' + encodeURIComponent(storyIdNow()) + '&ch=' + n;
  }
  function goChapter(dir) {
    const season = SEASONS_DATA[curSeasonIdx];
    const nextIdx = curChIdx + dir;
    if (nextIdx < 0) { toast("You're on the first chapter!"); return; }
    if (nextIdx >= season.chs.length) { toast("You're all caught up!"); return; }
    TrackLeave();
    window.location.href = chapterUrl(season.chs[nextIdx].n);
  }

  /* ══ CLOSE ALL ══ */
  function closeAllSheets() {
    document.getElementById("settingsPanel").classList.remove("open");
    document.getElementById("chPanel").classList.remove("open");
    document.getElementById("overlayBg").classList.remove("show");
  }

  /* ══ SHARE / SAVE / TIP / NOTIFY — all via components ══ */
  let notifyOn = false;
  function toggleNotify() {
    notifyOn = !notifyOn;
    const btn = document.getElementById("notifyBtn");
    const icon = document.getElementById("notifyIcon");
    const label = document.getElementById("notifyLabel");
    if (btn) btn.classList.toggle("notify-active", notifyOn);
    if (icon) icon.className = notifyOn ? "fas fa-bell" : "far fa-bell";
    if (label) label.textContent = notifyOn ? "Notified" : "Notify";
    toast(notifyOn ? "🔔 You'll be notified when new chapters drop!" : "Notification removed");
  }

  function initShareSaveTip() {
    // Tip picker
    if (window.DroboardTip) {
      DroboardTip.attach({
        getWriter: () => ({ id: AUTHOR.id, name: AUTHOR.name, avatar: AUTHOR.avatar, handle: AUTHOR.handle }),
        getAuthorId: () => AUTHOR.id || '',
        onSent: (id, amount, note, mode) => { console.log("tip sent", id, amount, note, mode); },
      });
    }
    // Save modal callback
    window.onDroboardSaveChange = function (storyId, saved) {
      const bbSave = document.getElementById("bbSave");
      if (bbSave) {
        bbSave.classList.toggle("saved", saved);
        bbSave.querySelector(".bb-icon").innerHTML = saved ? '<i class="fas fa-bookmark"></i>' : '<i class="far fa-bookmark"></i>';
        bbSave.querySelector(".bb-label").textContent = saved ? "Saved" : "Save";
      }
      const endSave = document.getElementById("ebSaveEnd");
      if (endSave) {
        endSave.classList.toggle("saved", !!saved);
        const ico = endSave.querySelector(".eb-icon");
        if (ico) ico.className = (saved ? "fas fa-bookmark eb-icon" : "far fa-bookmark eb-icon");
      }
    };
  }

  function openShare() {
    if (window.openShareModal) {
      window.openShareModal({
        title: FS.title || "Story",
        sub: "by " + AUTHOR.name,
        img: "",
        url: "https://droboard.app/story/" + currentStoryId,
        contentId: currentStoryId,
        contentType: 'books',
        // In-app destination for the repost: this chapter in THIS reader.
        targetUrl: "/Pages/full-reader.html?story=" + encodeURIComponent(currentStoryId)
          + "&ch=" + encodeURIComponent((chs && chs[curChIdx] && chs[curChIdx].n) || 1),
        target: {
          bookId: currentStoryId,
          chapterN: (chs && chs[curChIdx] && chs[curChIdx].n) || 1,
          reader: 'full',
        },
        // Server persisted the share; repaint the chapter-end counter from its
        // response so the number moves without a reload.
        onShared: function (res) {
          if (!res || typeof res.sharesCount !== 'number') return;
          FS.shares = res.sharesCount;
          try {
            var shEl = document.getElementById("ebShareCount");
            if (shEl) shEl.textContent = fmtN(FS.shares || 0);
          } catch (e) {}
        },
      });
    }
  }
  function openSave() {
    if (window.openSaveModal) {
      window.openSaveModal({
        title: FS.title || "Story",
        sub: "by " + AUTHOR.name,
        img: "",
        storyId: currentStoryId,
      });
    }
  }
  function openTip() {
    if (window.DroboardTip) {
      DroboardTip.open(currentStoryId, {
        id: AUTHOR.id,
        name: AUTHOR.name,
        avatar: AUTHOR.avatar,
        handle: AUTHOR.handle,
      });
    }
  }

  /* ══ COMMUNITIES — genre board via component, painted from live data ══ */
  let _joinBusy = false;
  function initCommunities() {
    if (!window.DroboardCommunityCards) return;
    const mount = document.getElementById("communitiesMount");
    if (!mount) return;
    const b = FS.board || {};
    const g = DroboardCommunityCards.genreInfo(b.name || FS.category);
    const state = { joined: !!b.joined, members: Number(b.members) || 0 };
    const boardId = b.id || b.slug || '';
    // Generate board href using ID if available, otherwise use slug
    const genreHref = boardId ? `genre-hub.html?id=${encodeURIComponent(boardId)}` : '';
    const paint = () => DroboardCommunityCards.mount(mount, {
      genre: { name: b.name || g.name, icon: b.icon || g.icon, members: state.members, joined: state.joined },
      showCircle: false, // genre board only — circle lives on the bridge page
      genreHref: genreHref,
      onJoin: (type, joined) => {
        if (type !== 'genre' || _joinBusy) return;
        if (!boardId) { toast('This story has no board yet'); return; }
        _joinBusy = true;
        const joinUrl = b.id ? `/api/categories/${encodeURIComponent(b.id)}/join` : `/api/genres/${encodeURIComponent(b.slug)}/join`;
        fetch(joinUrl, {
          method: joined ? 'POST' : 'DELETE',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }).then((res) => {
          if (res.status === 401 || res.status === 403) {
            toast('Sign in to join this board');
            if (window.RequireAuth) RequireAuth.wall('join this board');
            else location.href = 'login.html?next=' + encodeURIComponent(location.pathname + location.search);
            return null;
          }
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        }).then((j) => {
          if (!j) return;
          state.joined = !!j.joined;
          if (j.membersCount != null) state.members = Number(j.membersCount) || 0;
          if (FS.board) { FS.board.joined = state.joined; FS.board.members = state.members; }
          paint();
          toast(j.joined ? '✅ Joined ' + (b.name || g.name) : 'Left ' + (b.name || g.name));
        }).catch(() => {
          toast('Could not update membership. Please try again.');
        }).then(() => {
          _joinBusy = false;
        });
      },
    });
    paint();
  }

  /* ══ COMMENTS — via component ══ */
  function initComments() {
    const mount = document.getElementById("commentsPlaceholder");
    const fail = (msg) => {
      try {
        if (mount) mount.innerHTML = '<div style="text-align:center;padding:20px;font-size:12px;color:var(--muted)">💬 ' + msg + '</div>';
        console.error('[FullReader] comments:', msg);
      } catch (e) {}
    };
    if (!window.DroboardComments) { fail('Comments failed to load — hard-refresh (Ctrl+Shift+R).'); return; }
    if (!mount) { fail('Comment mount missing on this page.'); return; }
    const storyId = storyIdNow();
    const ch = ((SEASONS_DATA[curSeasonIdx] || {}).chs || [])[curChIdx] || {};
    const chapterId = ch.liveId || (ch.n ? String(ch.n) : '');
    if (!storyId) { fail('No story loaded yet.'); return; }
    mount.innerHTML = '<div style="text-align:center;padding:20px;font-size:12px;color:var(--muted)"><i class="fas fa-spinner fa-spin"></i> Loading comments…</div>';
    const API = window.DroboardComments.api;
    API.fetchComments({ storyId: storyId, chapterId: chapterId })
      .then(function (live) {
        const trueTotal = (function countAll(list) {
          return (list || []).reduce(function (n, c) { return n + 1 + countAll(c.replies || []); }, 0);
        })(live);
        DroboardComments.attach("#commentsPlaceholder", {
          storyId: storyId,
          title: fmtN(trueTotal) + " comments",
          comments: live,
          teams: TEAMS,
          currentUser: { name: "You", avatar: null, team: null },
          requireTeam: false,
          collapsible: true,
          startOpen: false,
          adsRepeat: false, // no repeating slots, same as scroll reader
          adsFirst: false, // reading comments never start with an ad
          scrollBox: 420, // bounded inner-scroll list + pinned composer
          fullCommentsUrl: function () {
            return 'comments.html?story=' + encodeURIComponent(storyIdNow()) + '&ch=' + chapterId;
          },
          ads: (ADST.adsEnabled === false || chapterAdFree(curSeasonIdx, curChIdx)) ? false : undefined,
          getCommentUrl: (c) => "comments.html?story=" + encodeURIComponent(storyIdNow()) + "&ch=" + chapterId + "#comment-" + (c && c.id),
          onPost: (c) => API.postComment({ scope: chapterId ? 'chapter' : 'story', storyId: storyId, chapterId: chapterId, text: c.text, team: c.team }),
          onReply: (parentId, c) => API.postComment({ scope: chapterId ? 'chapter' : 'story', storyId: storyId, chapterId: chapterId, text: c.text, parentId: parentId, team: c.team }),
          onEdit: (c, oldText, newText) => API.editComment(c.id, newText),
          onDotsAction: (action) => { if (action === "delete") toast("Comment deleted."); },
          onCountChange: (total) => {
            // Update the toggle-label "N comments" text too
            const lbl = document.querySelector('#commentsPlaceholder .dcs-toggle-label');
            if (lbl) lbl.textContent = fmtN(total) + ' comment' + (total === 1 ? '' : 's');
          },
        });
      })
      .catch(function (err) {
        fail('Could not load comments (' + ((err && err.message) || err) + ').');
      });
  }

  /* ══ SPONSORED AD — via component ══
     Three marketing-programmed slots: top (above chapter), per-N-words
     inline, bottom (after chapter, before engagement). Gap N comes from
     placement.wordsPerSlot (default 300). */
  let READER_WORDS = 300;
  function readerWords() { return Math.min(2000, Math.max(50, parseInt(READER_WORDS, 10) || 300)); }
  function ensureBottomAd() {
    let el = document.getElementById('chBottomAd');
    if (!el) {
      const st = document.getElementById('storyText');
      if (!st || !st.parentNode) return null;
      el = document.createElement('div');
      el.id = 'chBottomAd'; el.className = 'ad-slot';
      el.setAttribute('data-slot', 'fullReader:bottom');
      el.style.display = 'none';
      st.parentNode.insertBefore(el, st.nextSibling);
    }
    return el;
  }
  function initAdSlot() {
    function track(id, ev, ctx) { try { if (id && window.AdService) AdService.track(id, ev, ctx); } catch (e) {} }
    async function managedPool(slot) {
      const out = [];
      const p = await AdService.getAds({ page: "fullReader", slot: slot || "fullReader:per-300-words" });
      let fmt = 'auto';
      try {
        const pl = await AdService.getPlacement("fullReader");
        fmt = (pl && pl.format) || 'auto';
        if (pl && pl.wordsPerSlot) READER_WORDS = Math.min(2000, Math.max(50, parseInt(pl.wordsPerSlot, 10) || 300));
        ADST.paidUnlockAdsOn = !!(pl && pl.paidUnlockAds);
        ADST.adsEnabled = !(pl && pl.enabled === false);
        ADST.slots = (pl && pl.slots) || {};
      } catch (e) {}
      const allow = function (t) {
        if (!fmt || fmt === 'auto') return true;
        if (fmt === 'book') return t === 'storyPromo';
        return t === fmt;
      };
      (p.embed || []).filter(function (ad) { return ad && ad.code; }).forEach(ad => out.push({ type: "embed", ad }));
      (p.native || []).forEach(ad => out.push({ type: "native", ad }));
      (p.book || []).forEach(ad => out.push({ type: "storyPromo", ad }));
      // Same edge recipe as scroll reader: embed + native + book only
      // (no platform/house banners), so both readers show the same card.
      return out.filter(function (item) { return item.type !== "platform" && item.type !== "banner" && allow(item.type); });
    }
    (window.AdService ? managedPool("fullReader:per-300-words").catch(() => []) : Promise.resolve([])).then(function (pool) {
      window._fullReaderBanners = (pool || []).filter(function (p) { return p && p.ad; });
      // pool arrived after first paint: re-render current chapter once so
      // in-chapter slots fill with real ads instead of staying empty.
      try {
        if (window._fullReaderBanners.length && !document.querySelector('#storyText .ad-slot')) {
          renderChapterView(curSeasonIdx, curChIdx);
        }
      } catch (e) {}
      fillTopSlot();
      fillBottomSlot();
    });
    // In-chapter clicks: delegate once on #storyText (creatives are rendered
    // as innerHTML, so DroboardAdCard.attach never runs for them). storyPromo
    // tracks via its inline onclick — skip it here to avoid double-counting.
    try {
      const stEl = document.getElementById('storyText');
      if (stEl && !stEl.__adClickBound) {
        stEl.__adClickBound = true;
        stEl.addEventListener('click', function (e) {
          const item = e.target.closest('[data-adid]');
          if (!item || e.target.closest('.dac-story-promo')) return;
          const adid = item.getAttribute('data-adid');
          if (adid) track(adid, 'click', { page: 'full-reader', slot: 'fullReader:per-300-words', storyId: storyIdNow() });
        });
      }
    } catch (e) {}
  }
  function currentChNum() {
    const chs = (SEASONS_DATA[curSeasonIdx] || {}).chs || [];
    return (chs[curChIdx] || {}).n || 1;
  }
  // Top edge slot. Reader gates (premium / ad-free chapter / slot toggle)
  // are checked here; the creative itself is filled by DroboardAdSlot.
  // The component is mounted explicitly (no data-ad-slot attribute) so its
  // auto-scanner never bypasses the chapter-level gates below.
  function fillCenterSlot() {
    if (lockedChapterNow()) return;
    const host = document.getElementById('chCenterAd');
    if (!host) return;
    const allowed = ADST.adsEnabled !== false && slotOn('fullReader:center') && !chapterAdFree(curSeasonIdx, curChIdx);
    if (!allowed || !window.DroboardAdSlot) { host.style.display = 'none'; return; }
    DroboardAdSlot.mount(document.getElementById('chCenterAdSlot') || host, { slot: 'fullReader:center', page: 'fullReader', storyId: storyIdNow(), max: 1 }).then(function (filled) {
      host.style.display = filled ? '' : 'none';
    });
  }
    function lockedChapterNow() {
    const chs = (SEASONS_DATA[curSeasonIdx] || {}).chs || [];
    const ch = chs[curChIdx];
    return !!(ch && ch.state === "locked");
  }
  function fillTopSlot() {
    if (lockedChapterNow()) return;
    const wrap = document.getElementById("adSlotWrap");
    const slot = document.getElementById("adSlot");
    if (!wrap || !slot) return;
    const allowed = ADST.adsEnabled !== false && slotOn('fullReader:top')
      && !chapterAdFree(curSeasonIdx, curChIdx);
    if (!allowed || !window.DroboardAdSlot) { wrap.style.display = "none"; return; }
    DroboardAdSlot.mount(slot, { slot: 'fullReader:top', page: 'fullReader', storyId: storyIdNow(), max: 1 }).then(function (filled) {
      wrap.style.display = filled ? "" : "none";
    });
  }
  // Bottom edge slot, refilled for every chapter view. Same gate + mount
  // pattern as the top slot.
  function fillBottomSlot() {
    if (lockedChapterNow()) return;
    let host = null;
    try { host = ensureBottomAd(); } catch (e) { host = null; }
    if (!host) return;
    const allowed = ADST.adsEnabled !== false && slotOn('fullReader:bottom')
      && !chapterAdFree(curSeasonIdx, curChIdx);
    if (!allowed || !window.DroboardAdSlot) { host.style.display = 'none'; return; }
    DroboardAdSlot.mount(host, { slot: 'fullReader:bottom', page: 'fullReader', storyId: storyIdNow(), max: 1 }).then(function (filled) {
      host.style.display = filled ? '' : 'none';
      if (filled) host.dataset.filled = '1';
    });
  }

  /* ══ YOU MAY ALSO LIKE — from central data ══ */
  function initYML() {
    const similar = FS.similar || [];
    if (!similar.length) { document.querySelector(".yml-section").style.display = "none"; return; }
    document.getElementById("ymlScroll").innerHTML = similar.map(s =>
      '<div class="yml-card" onclick="location.href=\'scroll-reader.html?story=' + (s.id || "") + '\'">' +
        '<div class="yml-cover"><img src="' + (s.cover || "") + '" loading="lazy" alt=""/><div class="yml-cover-scrim"></div>' +
        '<div class="yml-cover-views"><i class="fas fa-eye" style="font-size:7px"></i></div></div>' +
        '<div class="yml-text-title">' + esc(s.title || "") + "</div>" +
        '<div class="yml-text-author">@' + esc(s.author || "") + "</div>" +
      "</div>"
    ).join("");
  }

  /* ══ SCROLL + TOPBAR — same wiring as scroll-reader floating
     controls: tap anywhere toggles the top bar, scroll hides it,
     tap-show auto-hides after 3s. ══ */
  function wireScroll() {
    const sb = document.getElementById("scrollBody");
    const topbar = document.getElementById("topbar");
    if (!sb || !topbar) return;
    // Progress follows the real page scroll: the inner container only
    // scrolls when the phone shell is height-bounded, otherwise the
    // window does — measure whichever one actually moves.
    function paintProgress() {
      const fill = document.getElementById("readProgressFill");
      if (!fill) return;
      let pct = 0;
      const maxSb = sb.scrollHeight - sb.clientHeight;
      if (maxSb > 0) {
        pct = Math.round(sb.scrollTop / maxSb * 100);
      } else {
        const doc = document.documentElement;
        const maxW = doc.scrollHeight - doc.clientHeight;
        if (maxW > 0) pct = Math.round(((window.scrollY || doc.scrollTop || 0) / maxW) * 100);
      }
      fill.style.width = Math.min(100, Math.max(0, pct)) + "%";
    }
    sb.addEventListener("scroll", paintProgress, { passive: true });

    let hideTimer = null;
    const toTop = document.getElementById("toTopArrow");
    let topScrolling = false;
    function showTopbar() {
      topbar.classList.remove("hidden");
      if (toTop) toTop.classList.add("show");
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { topbar.classList.add("hidden"); if (toTop) toTop.classList.remove("show"); }, 3000);
    }
    function hideTopbarNow() {
      topbar.classList.add("hidden");
      if (toTop) toTop.classList.remove("show");
      clearTimeout(hideTimer);
    }
    sb.addEventListener("click", (e) => {
      if (e.target.closest(".eb-btn, .unlock-opt, .team-btn, .ch-row, .dcs-wrap, .dac-banner, a, button, input, textarea, select")) return;
      topbar.classList.contains("hidden") ? showTopbar() : hideTopbarNow();
    });
    sb.addEventListener("scroll", () => { if (!topScrolling) hideTopbarNow(); }, { passive: true });
    window.addEventListener("scroll", () => { paintProgress(); if (!topScrolling) hideTopbarNow(); }, { passive: true });
    if (toTop) {
      if (topbar.classList.contains("hidden")) toTop.classList.remove("show");
      else toTop.classList.add("show");
      toTop.addEventListener("click", function () {
        topScrolling = true;
        showTopbar();
        try { sb.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { sb.scrollTop = 0; }
        try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) {}
        const end = function () { topScrolling = false; };
        sb.addEventListener("scrollend", end, { once: true });
        window.addEventListener("scrollend", end, { once: true });
        setTimeout(end, 900);
      });
    }
  }

  /* ══ PUBLIC API (called by service-rendered templates) ══ */
  window.FullReader = {
    pickTeam,
    setPanelSeason,
    openChapterFromPanel,
    attemptUnlockChapter,
    watchAdsUnlock,
    toggleNotify,
  };
  // Page toast doubles as the shared-component toast target (reader sheet, etc.)
  window.toast = toast;
  /* Static shell controls — HTML carries data-act attributes only, no
     inline handlers. Wired here on init. */
  function goBack() {
    if (window.history.length > 1) window.history.back();
    else window.location.href = "discover.html";
  }
  function goScrollMode() {
    var ch = (SEASONS_DATA[curSeasonIdx] && SEASONS_DATA[curSeasonIdx].chs[curChIdx] || {}).n || 1;
    window.location.href = "scroll-reader.html?story=" + encodeURIComponent(storyIdNow())
      + "&ch=" + encodeURIComponent(ch);
  }
  function wireStaticChrome() {
    const qa = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
    qa('[data-act="go-back"]').forEach(function (b) { b.addEventListener("click", goBack); });    qa('[data-act="open-settings"]').forEach(function (b) { b.addEventListener("click", openSettings); });
    var tbLogo = document.getElementById("tbLogo");
    if (tbLogo) tbLogo.addEventListener("click", function () { window.location.href = "discover.html"; });
    qa('[data-act="open-chapters"]').forEach(function (b) { b.addEventListener("click", openChPanel); });
    qa('[data-act="close-panels"]').forEach(function (b) { b.addEventListener("click", closeAllSheets); });
    qa('[data-act="ch-prev"]').forEach(function (b) { b.addEventListener("click", function () { goChapter(-1); }); });
    qa('[data-act="ch-next"]').forEach(function (b) { b.addEventListener("click", function () { goChapter(1); }); });
    qa('[data-act="toggle-notify"]').forEach(function (b) { b.addEventListener("click", toggleNotify); });
    qa('[data-act="open-share"]').forEach(function (b) { b.addEventListener("click", openShare); });
    qa('[data-act="open-save"]').forEach(function (b) { b.addEventListener("click", openSave); });
    qa('[data-act="open-tip"]').forEach(function (b) { b.addEventListener("click", openTip); });
    qa('[data-act="coin-pill"]').forEach(function (b) { b.addEventListener("click", function () { window.location.href = "store.html"; }); });
    qa('[data-act="scroll-mode"]').forEach(function (b) { b.addEventListener("click", goScrollMode); });
    qa('[data-act="fs-dec"]').forEach(function (b) { b.addEventListener("click", function () { changeFontSize(-1); }); });
    qa('[data-act="fs-inc"]').forEach(function (b) { b.addEventListener("click", function () { changeFontSize(1); }); });
    qa('[data-lh]').forEach(function (el) { el.addEventListener("click", function () { setLH(el, el.getAttribute("data-lh")); }); });
    qa('[data-ff]').forEach(function (el) { el.addEventListener("click", function () { setFF(el, el.getAttribute("data-ff")); }); });
    qa('.theme-opt').forEach(function (el) { el.addEventListener("click", function () { setTheme(el, el.getAttribute("data-theme")); }); });
  }

  /* ══ INIT ══ */
  async function init() {
    applyStoredTheme();
    try {
      if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
      window.scrollTo(0, 0);
      const sb0 = document.getElementById('scrollBody');
      if (sb0) sb0.scrollTop = 0;
    } catch (e) {}
    if (window.DroboardReader) {
      DroboardReader.attach({ onBalanceChange: updateCoinPill, onBuyCoins: buyCoinsViaSheet });
    }
    try {
      const wrap = document.getElementById('adSlotWrap'), st = document.getElementById('storyText');
      if (wrap && st && st.parentNode) st.parentNode.insertBefore(wrap, st);
    } catch (e) {}
    wireStaticChrome();
    // Boot from live API — no demo fallback
    try {
      await bootLive();
    } catch (err) {
      const sb = document.getElementById('scrollBody');
      if (sb) sb.innerHTML = '<div style="padding:60px 20px;text-align:center;color:var(--muted,#888);font-size:14px"><i class="fas fa-exclamation-circle" style="font-size:32px;margin-bottom:12px;display:block;color:var(--acc,#ff0050)"></i>' + (err.message || 'Failed to load story') + '</div>';
      hidePageSkeleton();
      return;
    }
    if (window.ReaderTrack) { try { ReaderTrack.entitlements().catch(function () {}); } catch (e) {} }
    renderTeams();
    renderSeasonTabs();
    wireScroll();
    initShareSaveTip();
    initReactions();
    initComments();
    try { _lastThreadAdFree = (ADST.adsEnabled === false || chapterAdFree(curSeasonIdx, curChIdx)); } catch (e) {}
    initCommunities();
    initAdSlot();
    updateCoinPill();
    applyReaderDeepLink();
    renderChapterView(curSeasonIdx, curChIdx);
    hidePageSkeleton();
  }

  function hidePageSkeleton() {
    try {
      window.__pageReady = true;
      var sk = document.getElementById('pageSkeleton');
      if (!sk) return;
      sk.style.transition = 'opacity .3s';
      sk.style.opacity = '0';
      sk.style.pointerEvents = 'none';
      setTimeout(function () { if (sk.parentNode) sk.parentNode.removeChild(sk); }, 350);
    } catch (e) {}
  }

  // Deep link (?story=&ch=): jump straight to a chapter (e.g. from a
  // moderation report). Unknown chapters fall back to current position.
  // ?story= is reserved for the multi-story backend; the loaded story wins.
  function applyReaderDeepLink(){
    var chN = 0;
    try { chN = parseInt(new URLSearchParams(location.search).get('ch'), 10) || 0; } catch (e) {}
    if (!chN) return;
    for (var s = 0; s < SEASONS_DATA.length; s++) {
      var idx = (SEASONS_DATA[s].chs || []).findIndex(function(c){ return +c.n === chN; });
      if (idx > -1) { curSeasonIdx = s; curChIdx = idx; panelActiveSeason = s; return; }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
