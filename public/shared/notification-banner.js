/* public/shared/notification-banner.js
   ────────────────────────────────────────────────────────────────────────────
   Facebook-style in-app toast for realtime notifications.

   Source of truth: socket-client.js dispatches `dro:notification` with the
   server-shaped row (the same object the bell/list already use). Every type —
   like, reaction, comment, follow, mention, direct_message, coins, payout,
   shoutout… — flows through that one event, so this file never needs a type
   list of its own.

   Rules:
   • purely additive: no store dependency, no API call needed to render;
   • at most 3 cards on screen, newest on top, older ones retire;
   • auto-dismiss while the tab is visible, paused on hover / hidden tab;
   • closing or clicking removes the card; clicking also marks the row read;
   • a DM for the conversation you already have open is not toasted.

   Loaded by theme-chrome.js next to socket-client.js, so it runs exactly on
   the pages that can receive the event. Every failure is swallowed.
   ──────────────────────────────────────────────────────────────────────────── */
(function () {
  'use strict';
  if (window.DroboardNotifBanner) return;

  var MAX = 3;
  var LIFE = 6500;
  var HOST_ID = 'dro-notif-host';
  var STYLE_ID = 'dro-notif-banner-style';
  var cards = [];
  var seen = Object.create(null);

  var TYPES = {
    like: 'fa-heart', reaction: 'fa-face-smile', comment: 'fa-comment',
    reply: 'fa-reply', mention: 'fa-at', follow: 'fa-user-plus',
    direct_message: 'fa-comment-dots', coins: 'fa-coins', tip: 'fa-hand-holding-dollar',
    contract: 'fa-file-signature', payout: 'fa-money-bill-transfer', security: 'fa-shield-halved',
    announcement: 'fa-bullhorn', shoutout: 'fa-bullhorn',
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* Titles may carry the actor token {@handle|Name} and occasional <b>.
     A toast shows the readable label only — no links inside a toast. */
  function plain(s) {
    return esc(String(s == null ? '' : s).replace(/<[^>]*>/g, ''))
      .replace(/\{@[^|}]*\|([^}]*)\}/g, '$1');
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent =
      '#dro-notif-host{position:fixed;top:calc(env(safe-area-inset-top,0px) + 10px);right:12px;' +
      'z-index:2147483000;display:flex;flex-direction:column;gap:10px;width:min(360px,calc(100vw - 24px));' +
      'pointer-events:none;font-family:inherit}' +
      '.dnb{pointer-events:auto;position:relative;display:flex;gap:11px;align-items:flex-start;' +
      'padding:12px 36px 12px 13px;border-radius:14px;background:var(--card,#fff);color:var(--tx-high,#111318);' +
      'border:1px solid var(--bd,rgba(0,0,0,.08));box-shadow:0 12px 34px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.08);' +
      'cursor:pointer;overflow:hidden;opacity:0;transform:translateY(-16px) scale(.97);' +
      'transition:opacity .22s ease,transform .26s cubic-bezier(.2,.9,.3,1.15),box-shadow .18s ease;will-change:transform,opacity}' +
      '.dnb::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--accent,#ff0050);opacity:.9}' +
      '.dnb.in{opacity:1;transform:none}' +
      '.dnb.out{opacity:0;transform:translateY(-12px) scale(.98)}' +
      '.dnb:hover{box-shadow:0 16px 42px rgba(0,0,0,.22),0 2px 6px rgba(0,0,0,.08)}' +
      '.dnb-av{width:42px;height:42px;border-radius:50%;object-fit:cover;flex:0 0 42px;' +
      'background:var(--l2,#f1f1f4);display:flex;align-items:center;justify-content:center;' +
      'font-size:17px;color:var(--accent,#ff0050);overflow:hidden}' +
      '.dnb-av img{width:100%;height:100%;object-fit:cover;display:block}' +
      '.dnb-body{min-width:0;flex:1}' +
      '.dnb-title{font-size:13.5px;font-weight:700;line-height:1.35;color:inherit;word-wrap:break-word}' +
      '.dnb-desc{font-size:12px;color:var(--tx-muted,#5a5f6b);margin-top:2px;line-height:1.4;' +
      'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-wrap:break-word}' +
      '.dnb-meta{font-size:10.5px;color:var(--tx-muted,#8a8f9a);margin-top:5px;font-weight:600;letter-spacing:.01em}' +
      '.dnb-x{position:absolute;top:5px;right:5px;width:27px;height:27px;border-radius:50%;border:0;' +
      'background:transparent;color:var(--tx-muted,#7b8090);font-size:15px;line-height:1;cursor:pointer;' +
      'display:flex;align-items:center;justify-content:center;font-family:inherit;padding:0}' +
      '.dnb-x:hover{background:rgba(127,127,127,.16);color:var(--tx-high,#111318)}' +
      'html[data-theme="dark"] .dnb{background:#1b1d24;color:#f4f5f7;border-color:rgba(255,255,255,.09)}' +
      'html[data-theme="dark"] .dnb-av{background:#262935}' +
      'html[data-theme="dark"] .dnb-desc,html[data-theme="dark"] .dnb-meta{color:#a3a8b5}' +
      'html[data-theme="dark"] .dnb-x:hover{background:rgba(255,255,255,.12)}' +
      '@media(max-width:520px){#dro-notif-host{left:10px;right:10px;width:auto;' +
      'top:calc(env(safe-area-inset-top,0px) + 8px)}}' +
      '@media(prefers-reduced-motion:reduce){.dnb{transition:opacity .12s linear;transform:none}}';
    (document.head || document.documentElement).appendChild(st);
  }

  function host() {
    var h = document.getElementById(HOST_ID);
    if (h) return h;
    h = document.createElement('div');
    h.id = HOST_ID;
    h.setAttribute('role', 'status');
    h.setAttribute('aria-live', 'polite');
    (document.body || document.documentElement).appendChild(h);
    return h;
  }

  function iconName(n) {
    if (n && n.icon && n.icon.name) return n.icon.name;
    return TYPES[(n && n.type) || ''] || 'fa-bell';
  }

  function avatarHtml(n) {
    var src = n && (n.avatar || n.thumb || n.cover);
    if (src) {
      return '<div class="dnb-av"><img src="' + esc(src) + '" alt="" loading="lazy" ' +
        'onerror="this.parentNode.innerHTML=\'<i class=\\\'fas ' + esc(iconName(n)) + '\\\'></i>\'"></div>';
    }
    return '<div class="dnb-av"><i class="fas ' + esc(iconName(n)) + '"></i></div>';
  }

  function isOpenConversation(n) {
    if (!n || n.type !== 'direct_message') return false;
    var href = (n.link && n.link.href) || '';
    var m = /[?&]contact=([^&]+)/.exec(href);
    if (!m) return false;
    if (!/\/chat\.html$/i.test(location.pathname)) return false;
    var cur = '';
    try { cur = new URLSearchParams(location.search).get('contact') || ''; } catch (e) {}
    return !!cur && decodeURIComponent(m[1]) === cur;
  }

  function markRead(id) {
    try {
      fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: id }),
      }).then(function () {
        /* Ask the bell to re-poll now instead of waiting for its minute tick. */
        try { window.dispatchEvent(new CustomEvent('dro:notification-count')); } catch (e) {}
      }).catch(function () {});
    } catch (e) {}
  }

  function clearTimer(el) {
    if (el && el._dnbTimer) { clearTimeout(el._dnbTimer); el._dnbTimer = null; }
  }

  function dismiss(el) {
    if (!el || el._dnbGone) return;
    el._dnbGone = true;
    clearTimer(el);
    // Drop it from the stack NOW: the DOM removal below is delayed by the exit
    // animation, and the max-3 trim loop must not wait for that.
    cards = cards.filter(function (c) { return c !== el; });
    el.classList.remove('in');
    el.classList.add('out');
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 240);
  }

  function arm(el, ms) {
    clearTimer(el);
    el._dnbTimer = setTimeout(function () {
      /* A hidden tab means the user did not see it — keep it until they do. */
      if (document.hidden) { arm(el, 1500); return; }
      dismiss(el);
    }, ms);
  }

  function show(n) {
    if (!n || !n.id || seen[n.id]) return false;
    if (isOpenConversation(n)) return false;
    seen[n.id] = 1;
    ensureStyle();

    var el = document.createElement('div');
    el.className = 'dnb';
    el.setAttribute('role', 'link');
    el.tabIndex = 0;
    el.innerHTML = avatarHtml(n) +
      '<div class="dnb-body">' +
        '<div class="dnb-title">' + plain(n.title) + '</div>' +
        (n.desc ? '<div class="dnb-desc">' + plain(n.desc) + '</div>' : '') +
        '<div class="dnb-meta">Droboard · now</div>' +
      '</div>' +
      '<button class="dnb-x" type="button" aria-label="Dismiss notification">&times;</button>';

    function open() {
      markRead(n.id);
      var href = n.link && n.link.href;
      location.href = href || ('/Pages/notifications.html?open=' + encodeURIComponent(n.id));
    }

    el.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.dnb-x')) { dismiss(el); return; }
      open();
    });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      if (e.key === 'Escape') { e.preventDefault(); dismiss(el); }
    });
    el.addEventListener('mouseenter', function () { clearTimer(el); });
    el.addEventListener('mouseleave', function () { arm(el, LIFE); });

    host().insertBefore(el, host().firstChild);
    cards.unshift(el);
    // Double rAF so the initial transform is committed before `.in`.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { el.classList.add('in'); });
    });
    arm(el, LIFE);

    while (cards.length > MAX) dismiss(cards[cards.length - 1]);
    return true;
  }

  window.addEventListener('dro:notification', function (e) {
    try { show(e && e.detail); } catch (err) { /* a toast must never break a page */ }
  });

  window.DroboardNotifBanner = {
    show: show,
    closeAll: function () { cards.slice().forEach(dismiss); },
  };
})();
