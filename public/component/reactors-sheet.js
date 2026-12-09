/**
 * reactors-sheet.js — Droboard reusable "who reacted" sheet (Facebook-style)
 * ──────────────────────────────────────────────────────────────────────────
 * Open from anywhere a reaction summary is shown:
 *
 *   DroboardReactorsSheet.open({ targetType: 'post', targetId: '…' });
 *
 * Layout:
 *
 *   Reactions                                     3.3k  ✕
 *   [👥 All 3.3k] [❤️ 2.5k] [🔥 800] [😭 1]  ← ONE horizontal line: icon + count
 *   ─────────────────────────────────────
 *   👤 Lee                                ← name…
 *      @lee                               ← …then username below it
 *   [ Load more ]
 *
 * "All" is the default tab and lists every reactor (mixed, newest first).
 * Tapping an icon chip swaps the list to everyone with that reaction.
 * Names load 50 at a time ("Load more"), so a post with 10k reactors
 * stays instant — only what's been scrolled to is ever in the DOM.
 * Counts come from GET /api/reactions?…&countsOnly=1 (one group-by);
 * people come from the same endpoint with &rid=<icon>&page=N&limit=50.
 * Optional: open({ …, rid: 'savage' }) preselects that icon.
 *
 * reaction-picker.js lazy-loads this file the first time someone taps the
 * overlapping emoji badges, so pages only need their existing picker script.
 */
(function () {
  'use strict';
  if (window.__droboardReactorsSheet) return;
  window.__droboardReactorsSheet = true;

  var RX = {
    love: { emoji: '❤️', label: 'Love' },
    crying: { emoji: '😭', label: 'Crying' },
    angry: { emoji: '😡', label: 'Angry' },
    shocked: { emoji: '😱', label: 'Shocked' },
    broken: { emoji: '💔', label: 'Heartbroken' },
    emotional: { emoji: '🥹', label: 'Emotional' },
    savage: { emoji: '🔥', label: 'Savage' },
    sus: { emoji: '👀', label: 'Suspicious' },
    twist: { emoji: '🫢', label: 'Plot Twist' },
    laughing: { emoji: '😂', label: 'Laughing' },
  };
  var PAGE_SIZE = 50;

  var CSS = [
    '.rxs-overlay{position:fixed;inset:0;z-index:12000;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;animation:rxsFade .18s ease}',
    '@keyframes rxsFade{from{opacity:0}to{opacity:1}}',
    '.rxs-sheet{width:100%;max-width:480px;max-height:78vh;background:var(--card,#fff);color:var(--tx-body,#3a3a3a);border-radius:20px 20px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.25);display:flex;flex-direction:column;overflow:hidden;animation:rxsUp .22s cubic-bezier(.22,.9,.3,1);padding-bottom:env(safe-area-inset-bottom,0px)}',
    '@keyframes rxsUp{from{transform:translateY(100%)}to{transform:translateY(0)}}',
    '.rxs-grab{width:38px;height:4px;border-radius:4px;background:var(--bd,rgba(0,0,0,.18));margin:9px auto 0;flex-shrink:0}',
    '.rxs-head{display:flex;align-items:center;gap:10px;padding:12px 16px 10px;flex-shrink:0}',
    '.rxs-title{flex:1;font-size:15px;font-weight:800;color:var(--tx-high,#161616);font-family:var(--font-ui,system-ui,sans-serif)}',
    '.rxs-total{font-size:11px;font-weight:700;color:var(--tx-muted,#666);background:var(--l2,#f1f1f1);border-radius:20px;padding:3px 9px}',
    '.rxs-close{width:32px;height:32px;border-radius:50%;border:none;background:var(--l2,#f1f1f1);color:var(--tx-muted,#666);font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0}',
    '.rxs-close:active{transform:scale(.92)}',
    // Icon chips — a SINGLE horizontal line (scrolls sideways if needed)
    '.rxs-chips{display:flex;align-items:center;gap:8px;padding:4px 16px 12px;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;-webkit-overflow-scrolling:touch;flex-shrink:0;border-bottom:1px solid var(--bd2,rgba(0,0,0,.06))}',
    '.rxs-chips::-webkit-scrollbar{display:none}',
    '.rxs-chip{display:inline-flex;align-items:center;gap:5px;padding:6px 12px;border-radius:999px;border:1px solid var(--bd,rgba(0,0,0,.12));background:transparent;color:var(--tx-high,#161616);font-family:inherit;font-size:14px;line-height:1;cursor:pointer;flex-shrink:0;user-select:none}',
    '.rxs-chip:active{transform:scale(.94)}',
    '.rxs-chip-n{font-size:12px;font-weight:800;color:var(--tx-muted,#666)}',
    '.rxs-chip.sel{background:var(--acc,#ff0050);border-color:transparent;color:#fff}',
    '.rxs-chip.sel .rxs-chip-n{color:rgba(255,255,255,.85)}',
    '.rxs-body{overflow-y:auto;overscroll-behavior:contain;padding:6px 0 14px;min-height:80px;-webkit-overflow-scrolling:touch}',
    '.rxs-person{display:flex;align-items:center;gap:11px;padding:8px 16px;text-decoration:none;color:inherit;cursor:pointer}',
    '.rxs-person:active{background:var(--l2,#f1f1f1)}',
    '[data-theme="dark"] .rxs-person:active{background:rgba(255,255,255,.06)}',
    '.rxs-av{width:40px;height:40px;border-radius:50%;object-fit:cover;flex-shrink:0;background:var(--l2,#f1f1f1)}',
    '.rxs-av-i{display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:800;color:var(--tx-muted,#666)}',
    '.rxs-meta{flex:1;min-width:0}',
    '.rxs-name{display:block;font-size:13px;font-weight:700;color:var(--tx-high,#161616);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.rxs-handle{display:block;font-size:11px;color:var(--tx-muted,#666);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}',
    '.rxs-more{display:flex;justify-content:center;padding:14px 16px 4px}',
    '.rxs-more-btn{padding:9px 22px;border-radius:999px;border:1px solid var(--bd,rgba(0,0,0,.14));background:transparent;color:var(--tx-high,#161616);font-size:12.5px;font-weight:800;cursor:pointer;font-family:inherit}',
    '.rxs-more-btn:active{transform:scale(.96)}',
    '.rxs-more-btn[disabled]{opacity:.5}',
    '.rxs-shown{text-align:center;font-size:11px;color:var(--tx-muted,#666);padding:10px 16px 0}',
    '.rxs-empty{padding:36px 22px;text-align:center;color:var(--tx-muted,#666);font-size:12.5px;line-height:1.5}',
    '.rxs-empty i{display:block;font-size:24px;opacity:.45;margin-bottom:9px}',
    '.rxs-error{padding:30px 22px;text-align:center;font-size:12.5px;color:var(--tx-muted,#666)}',
    '.rxs-retry{display:inline-flex;margin-top:12px;padding:9px 18px;border-radius:20px;border:none;background:var(--acc,#ff0050);color:#fff;font-size:12px;font-weight:800;cursor:pointer;font-family:inherit}',
    '.rxs-skel{display:flex;align-items:center;gap:11px;padding:9px 16px}',
    '.rxs-skel .a{width:40px;height:40px;border-radius:50%;background:var(--l2,#f1f1f1);flex-shrink:0;animation:rxsPulse 1.1s ease-in-out infinite}',
    '.rxs-skel .b{flex:1;height:10px;border-radius:6px;background:var(--l2,#f1f1f1);animation:rxsPulse 1.1s ease-in-out infinite}',
    '.rxs-skel .c{width:26px;height:10px;border-radius:6px;background:var(--l2,#f1f1f1);animation:rxsPulse 1.1s ease-in-out infinite}',
    '@keyframes rxsPulse{0%,100%{opacity:.55}50%{opacity:1}}',
    '.rxs-chipskel{display:inline-block;width:64px;height:30px;border-radius:999px;background:var(--l2,#f1f1f1);flex-shrink:0;animation:rxsPulse 1.1s ease-in-out infinite}',
    '@media (min-width:481px){.rxs-overlay{align-items:center}.rxs-sheet{border-radius:20px;max-height:70vh;animation:rxsPop .2s ease}@keyframes rxsPop{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}}',
  ].join('\n');

  function ensureStyle() {
    if (document.getElementById('rxs-style')) return;
    var s = document.createElement('style');
    s.id = 'rxs-style';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  // 999 -> "999", 12,499 -> "12.5k", 2,400,000 -> "2.4M" (exact in title tooltips)
  function fmt(n) {
    n = Number(n) || 0;
    if (n >= 1000000) return trim1(n / 1000000) + 'M';
    if (n >= 1000) return trim1(n / 1000) + 'k';
    return String(n);
  }
  function trim1(v) {
    var s = v.toFixed(1);
    return s.slice(-2) === '.0' ? s.slice(0, -2) : s;
  }
  function full(n) {
    return String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function profileHref(handle) {
    var h = String(handle || '').replace(/^@/, '');
    if (!h) return '';
    if (h.toLowerCase() === 'droboard') return '/Pages/droboard-page.html';
    return '/Pages/profile.html?u=' + encodeURIComponent(h);
  }
  function rxOf(rid) {
    return RX[rid] || { emoji: '🙂', label: 'Reaction' };
  }
  function fetchJson(url) {
    return fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('http_' + res.status);
        return res.json();
      });
  }

  var _overlay = null;
  var _prevOverflow = '';
  var _onKey = null;
  var _gen = 0; // bumped on open/close/chip-switch to invalidate stale renders

  function close() {
    if (!_overlay) return;
    _gen++;
    try { if (_onKey) document.removeEventListener('keydown', _onKey); } catch (e) {}
    _onKey = null;
    try { _overlay.remove(); } catch (e) {}
    _overlay = null;
    document.body.style.overflow = _prevOverflow;
  }

  function personRow(p) {
    var href = profileHref(p.handle);
    var name = p.name || p.fullName || p.handle || 'Member';
    var handle = p.handle ? '@' + String(p.handle).replace(/^@/, '') : '';
    var av = p.avatar
      ? '<img class="rxs-av" src="' + esc(p.avatar) + '" alt="" loading="lazy"/>'
      : '<span class="rxs-av rxs-av-i">' + esc(String(name).charAt(0).toUpperCase()) + '</span>';
    var inner = av +
      '<span class="rxs-meta"><span class="rxs-name">' + esc(name) + '</span>' +
      (handle ? '<span class="rxs-handle">' + esc(handle) + '</span>' : '') +
      '</span>';
    if (!href) return '<div class="rxs-person">' + inner + '</div>';
    return '<a class="rxs-person" href="' + esc(href) + '">' + inner + '</a>';
  }

  function skeleton() {
    var rows = '';
    for (var i = 0; i < 5; i++) rows += '<div class="rxs-skel"><span class="a"></span><span class="b"></span><span class="c"></span></div>';
    return rows;
  }

  function open(opts) {
    opts = opts || {};
    var targetId = String(opts.targetId || '');
    if (!targetId) return;
    var targetType = String(opts.targetType || 'post');
    var preselect = RX[String(opts.rid || '')] ? String(opts.rid) : '';
    close();
    ensureStyle();

    _prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    var gen = _gen; // close() bumped it; capture the live generation

    var overlay = document.createElement('div');
    overlay.className = 'rxs-overlay';
    overlay.innerHTML =
      '<div class="rxs-sheet" role="dialog" aria-modal="true" aria-label="People who reacted">' +
        '<div class="rxs-grab"></div>' +
        '<div class="rxs-head">' +
          '<div class="rxs-title">Reactions</div>' +
          '<span class="rxs-total">0</span>' +
          '<button type="button" class="rxs-close" aria-label="Close"><i class="fas fa-xmark"></i></button>' +
        '</div>' +
        '<div class="rxs-chips"><span class="rxs-chipskel"></span><span class="rxs-chipskel"></span><span class="rxs-chipskel"></span></div>' +
        '<div class="rxs-body"><div class="rxs-list"></div><div class="rxs-foot"></div></div>' +
      '</div>';

    var chipsEl = overlay.querySelector('.rxs-chips');
    var bodyEl = overlay.querySelector('.rxs-body');
    var listEl = overlay.querySelector('.rxs-list');
    var footEl = overlay.querySelector('.rxs-foot');
    var totalEl = overlay.querySelector('.rxs-total');

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    overlay.querySelector('.rxs-close').addEventListener('click', close);

    _onKey = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', _onKey);

    document.body.appendChild(overlay);
    _overlay = overlay;

    var state = { selected: '', page: 0, loaded: 0, filteredTotal: 0, loading: false, loadingGen: -1 };

    function isLive() { return gen === _gen && _overlay === overlay; }

    function selectChip(rid, scrollListTop) {
      if (state.selected === rid && state.page > 0) return;
      state.selected = rid;
      state.page = 0;
      state.loaded = 0;
      gen = ++_gen; // invalidate any in-flight people page
      chipsEl.querySelectorAll('.rxs-chip').forEach(function (c) {
        c.classList.toggle('sel', c.getAttribute('data-rid') === rid);
      });
      listEl.innerHTML = skeleton();
      footEl.innerHTML = '';
      if (scrollListTop !== false) bodyEl.scrollTop = 0;
      loadPage(rid, 1, true);
    }

    function loadPage(rid, page, replace) {
      // Block only a duplicate fetch for the current generation; a stale
      // in-flight page from a previous chip must not block the new one.
      if (state.loading && state.loadingGen === _gen) return;
      state.loading = true;
      var myGen = _gen;
      state.loadingGen = myGen;
      // rid='' is the All tab: no rid param → backend returns every reactor.
      var url = '/api/reactions?targetType=' + encodeURIComponent(targetType) +
        '&targetId=' + encodeURIComponent(targetId) +
        (rid ? '&rid=' + encodeURIComponent(rid) : '') +
        '&page=' + page + '&limit=' + PAGE_SIZE;

      fetchJson(url)
        .then(function (data) {
          if (state.loadingGen === myGen) state.loading = false;
          if (!isLive() || myGen !== _gen) return;
          data = data || {};
          state.page = page;
          state.filteredTotal = Number(data.filteredTotal != null ? data.filteredTotal : (rid ? (data.counts || {})[rid] : data.total)) || 0;
          var items = data.items || [];
          state.loaded = replace ? items.length : state.loaded + items.length;

          var rowsHtml = items.map(personRow).join('');
          if (replace) listEl.innerHTML = rowsHtml;
          else listEl.insertAdjacentHTML('beforeend', rowsHtml);

          if (!state.loaded && !items.length) {
            listEl.innerHTML = '<div class="rxs-empty"><i class="far fa-face-smile"></i>No one has reacted with this yet.</div>';
            footEl.innerHTML = '';
          } else if (data.hasMore) {
            footEl.innerHTML = '<div class="rxs-more"><button type="button" class="rxs-more-btn" id="rxsMore">Load more</button></div>' +
              '<div class="rxs-shown">Showing ' + full(state.loaded) + ' of ' + full(state.filteredTotal) + '</div>';
          } else {
            footEl.innerHTML = state.filteredTotal > PAGE_SIZE
              ? '<div class="rxs-shown">Showing all ' + full(state.loaded) + '</div>' : '';
          }

          var moreBtn = footEl.querySelector('#rxsMore');
          if (moreBtn) moreBtn.addEventListener('click', function () { loadPage(state.selected, state.page + 1, false); });
        })
        .catch(function () {
          if (state.loadingGen === myGen) state.loading = false;
          if (!isLive() || myGen !== _gen) return;
          var retryRid = rid;
          var retryPage = page;
          if (replace) listEl.innerHTML = '';
          footEl.innerHTML =
            '<div class="rxs-error">Could not load more.<br/>Check your connection and try again.' +
            '<br/><button type="button" class="rxs-retry" id="rxsRetry">Retry</button></div>';
          var retry = footEl.querySelector('#rxsRetry');
          if (retry) retry.addEventListener('click', function () { loadPage(retryRid, retryPage, replace); });
        });
    }

    function paintChips(counts, total) {
      var rids = Object.keys(counts).filter(function (rid) { return counts[rid] > 0; });
      rids.sort(function (a, b) { return counts[b] - counts[a]; }); // biggest first
      if (!rids.length) {
        chipsEl.innerHTML = '';
        listEl.innerHTML = '<div class="rxs-empty"><i class="far fa-face-smile"></i>No reactions yet.</div>';
        footEl.innerHTML = '';
        return;
      }
      // "All" tab first (data-rid="") — the default view: every reactor.
      chipsEl.innerHTML =
        '<button type="button" class="rxs-chip" data-rid="" title="All reactions: ' + full(total) + '">' +
          '<span>👥</span><span class="rxs-chip-n">' + fmt(total) + '</span></button>' +
        rids.map(function (rid) {
          var r = rxOf(rid);
          var n = counts[rid] || 0;
          return '<button type="button" class="rxs-chip" data-rid="' + esc(rid) + '" title="' + esc(r.label) + ': ' + full(n) + '">' +
            '<span>' + r.emoji + '</span><span class="rxs-chip-n">' + fmt(n) + '</span></button>';
        }).join('');
      chipsEl.querySelectorAll('.rxs-chip').forEach(function (chip) {
        chip.addEventListener('click', function () { selectChip(chip.getAttribute('data-rid') || ''); });
      });
      // Default = All, unless the caller preselected a specific icon.
      var first = (preselect && counts[preselect] > 0) ? preselect : '';
      selectChip(first, false);
    }

    function loadCounts() {
      var myGen = _gen;
      var url = '/api/reactions?targetType=' + encodeURIComponent(targetType) +
        '&targetId=' + encodeURIComponent(targetId) + '&countsOnly=1';
      fetchJson(url)
        .then(function (data) {
          if (!isLive() || myGen !== _gen) return;
          data = data || {};
          totalEl.textContent = fmt(data.total || 0);
          totalEl.title = full(data.total || 0);
          paintChips(data.counts || {}, data.total || 0);
        })
        .catch(function () {
          if (!isLive() || myGen !== _gen) return;
          chipsEl.innerHTML = '';
          footEl.innerHTML = '';
          listEl.innerHTML = '<div class="rxs-error">Could not load reactions.<br/>Check your connection and try again.' +
            '<br/><button type="button" class="rxs-retry" id="rxsRetryAll">Retry</button></div>';
          var retry = listEl.querySelector('#rxsRetryAll');
          if (retry) retry.addEventListener('click', loadCounts);
        });
    }

    listEl.innerHTML = skeleton();
    loadCounts();
  }

  window.DroboardReactorsSheet = { open: open, close: close };
})();
