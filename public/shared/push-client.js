/* public/shared/push-client.js
   ────────────────────────────────────────────────────────────────────────────
   Browser / installed-PWA push registration.

   The page only ever *registers* a subscription; delivery happens server-side
   in backend/src/services/push.service.js. That service is inert until the
   deployment has VAPID keys, and this file is inert until GET
   /api/notifications/push/public-key says it is configured — so shipping it
   with no keys changes nothing for anyone.

   Behaviour:
   • signed-in, top-level, secure browser only (never the Capacitor WebView —
     a WebView has no Web Push; the APK needs native FCM);
   • permission already granted → (re)subscribe silently, no UI;
   • permission undecided → one small "Turn on" card, at most every 30 days;
   • "Turn on" is a real user gesture, so the browser permission prompt works;
   • every failure is swallowed — push must never break a page.

   Exposes window.DroboardPush = { enable, disable, status, supported } so a
   future settings toggle can call it directly.
   ──────────────────────────────────────────────────────────────────────────── */
(function () {
  'use strict';
  if (window.DroboardPush) return;

  var KEY_API = '/api/notifications/push/public-key';
  var SUB_API = '/api/notifications/push/subscribe';
  var UNSUB_API = '/api/notifications/push/unsubscribe';
  var LS_OFF = 'dro_push_off_until';
  var LS_SEEN = 'dro_push_prompt_seen';
  var OFF_DAYS = 30;

  var _regPromise = null;
  var _prompt = null;
  var _booting = false;
  var _lastSync = 0;

  function supported() {
    return !!(window.isSecureContext && 'serviceWorker' in navigator &&
      'PushManager' in window && 'Notification' in window);
  }

  // The APK is a WebView pointed at the live site: no Push API there.
  function isNativeShell() {
    try {
      return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform());
    } catch (e) { return false; }
  }

  function signedIn() {
    try { return !!localStorage.getItem('droboard_session'); } catch (e) { return false; }
  }

  function topLevel() {
    try { return window.top === window.self; } catch (e) { return false; }
  }

  function b64ToU8(base64) {
    var pad = '='.repeat((4 - (base64.length % 4)) % 4);
    var s = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(s);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  }

  // sw.js focuses an existing tab and asks it to open the notification target.
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
      navigator.serviceWorker.addEventListener('message', function (e) {
        var d = e && e.data;
        if (d && d.type === 'dro:navigate' && d.url) location.href = d.url;
      });
    }
  } catch (e) { /* older browsers: openWindow in the worker still works */ }

  function register() {
    if (!_regPromise) {
      _regPromise = navigator.serviceWorker.register('/sw.js', { scope: '/' })
        .catch(function () { return null; });
    }
    return _regPromise;
  }

  function fetchConfig() {
    return fetch(KEY_API, { credentials: 'include' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function postSubscription(sub) {
    var json = sub && sub.toJSON ? sub.toJSON() : null;
    var keys = (json && json.keys) || {};
    if (!json || !json.endpoint || !keys.p256dh || !keys.auth) return Promise.resolve(false);
    return fetch(SUB_API, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
        ua: String(navigator.userAgent || '').slice(0, 380),
      }),
    }).then(function (r) {
      if (r && r.ok) _lastSync = Date.now();
      return !!(r && r.ok);
    }).catch(function () { return false; });
  }

  // Registers the worker and returns the current subscription, creating one
  // only when `allowCreate` is set (permission is already granted).
  function subscription(cfg, allowCreate) {
    return register().then(function (reg) {
      if (!reg || !reg.pushManager) return null;
      return reg.pushManager.getSubscription().then(function (existing) {
        if (existing) return existing;
        if (!allowCreate || !cfg || !cfg.configured || !cfg.key) return null;
        return reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: b64ToU8(cfg.key),
        }).catch(function () { return null; });
      });
    }).catch(function () { return null; });
  }

  function requestPermission() {
    return new Promise(function (resolve) {
      try {
        var r = Notification.requestPermission(resolve);
        if (r && typeof r.then === 'function') r.then(resolve, function () { resolve('denied'); });
      } catch (e) { resolve('denied'); }
    });
  }

  /* ── one-time prompt card ──────────────────────────────────────────── */
  function style() {
    if (document.getElementById('dro-push-style')) return;
    var st = document.createElement('style');
    st.id = 'dro-push-style';
    st.textContent =
      '#dro-push-prompt{position:fixed;left:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);' +
      'z-index:2147482900;width:min(370px,calc(100vw - 24px));display:flex;gap:11px;align-items:flex-start;' +
      'padding:13px 14px;border-radius:14px;background:var(--card,#fff);color:var(--tx-high,#111318);' +
      'border:1px solid var(--bd,rgba(0,0,0,.08));box-shadow:0 14px 38px rgba(0,0,0,.2),0 2px 6px rgba(0,0,0,.08);' +
      'font-family:inherit;opacity:0;transform:translateY(14px);transition:opacity .22s ease,transform .26s cubic-bezier(.2,.9,.3,1.1)}' +
      '#dro-push-prompt.in{opacity:1;transform:none}' +
      '.dpp-ico{width:38px;height:38px;flex:0 0 38px;border-radius:50%;display:flex;align-items:center;justify-content:center;' +
      'background:var(--accent,#ff0050);color:#fff;font-size:16px}' +
      '.dpp-body{flex:1;min-width:0}' +
      '.dpp-title{font-size:13.5px;font-weight:800;line-height:1.3}' +
      '.dpp-desc{font-size:12px;line-height:1.4;color:var(--tx-muted,#5a5f6b);margin-top:2px}' +
      '.dpp-acts{display:flex;gap:8px;margin-top:9px}' +
      '.dpp-acts button{font-family:inherit;font-size:12px;font-weight:700;border-radius:9px;padding:7px 13px;cursor:pointer;' +
      'border:1px solid var(--bd,rgba(0,0,0,.12));background:transparent;color:inherit}' +
      '.dpp-acts button[data-act="on"]{background:var(--accent,#ff0050);border-color:transparent;color:#fff}' +
      '.dpp-x{position:absolute;top:4px;right:4px;width:24px;height:24px;border:0;background:transparent;border-radius:50%;' +
      'color:var(--tx-muted,#7b8090);font-size:14px;line-height:1;cursor:pointer}' +
      '.dpp-x:hover{background:rgba(127,127,127,.16)}' +
      'html[data-theme="dark"] #dro-push-prompt{background:#1b1d24;color:#f4f5f7;border-color:rgba(255,255,255,.09)}' +
      'html[data-theme="dark"] .dpp-desc{color:#a3a8b5}' +
      'html[data-theme="dark"] .dpp-acts button{border-color:rgba(255,255,255,.14)}' +
      '@media(prefers-reduced-motion:reduce){#dro-push-prompt{transition:opacity .12s linear;transform:none}}';
    (document.head || document.documentElement).appendChild(st);
  }

  function hidePrompt() {
    if (!_prompt) return;
    var el = _prompt;
    _prompt = null;
    el.classList.remove('in');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
  }

  function snooze() {
    try { localStorage.setItem(LS_OFF, String(Date.now() + OFF_DAYS * 864e5)); } catch (e) {}
  }

  function showPrompt() {
    if (_prompt || document.getElementById('dro-push-prompt')) return;
    style();
    var el = document.createElement('div');
    el.id = 'dro-push-prompt';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Enable Droboard notifications');
    el.innerHTML =
      '<div class="dpp-ico"><i class="fas fa-bell"></i></div>' +
      '<div class="dpp-body">' +
        '<div class="dpp-title">Stay in the loop</div>' +
        '<div class="dpp-desc">Get likes, comments, messages and payment alerts even when Droboard is closed.</div>' +
        '<div class="dpp-acts">' +
          '<button type="button" data-act="on">Turn on</button>' +
          '<button type="button" data-act="off">Not now</button>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="dpp-x" data-act="off" aria-label="Dismiss">&times;</button>';
    el.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'off') { snooze(); hidePrompt(); return; }
      b.disabled = true;
      b.textContent = 'Turning on…';
      enable().then(function (ok) {
        hidePrompt();
        if (!ok) snooze();
      });
    });
    (document.body || document.documentElement).appendChild(el);
    _prompt = el;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { el.classList.add('in'); });
    });
  }

  /* ── public actions ───────────────────────────────────────────────── */
  // Must be called from a user gesture for the permission prompt to appear.
  function enable() {
    if (!supported() || isNativeShell()) return Promise.resolve(false);
    var current = Notification.permission;
    var perm = current === 'granted' ? Promise.resolve('granted') : requestPermission();
    return perm.then(function (p) {
      if (p !== 'granted') return false;
      try { localStorage.removeItem(LS_OFF); localStorage.removeItem(LS_SEEN); } catch (e) {}
      return fetchConfig().then(function (cfg) {
        if (!cfg || !cfg.configured || !cfg.key) return false;
        return subscription(cfg, true).then(function (sub) {
          if (!sub) return false;
          return postSubscription(sub);
        });
      }).catch(function () { return false; });
    }).catch(function () { return false; });
  }

  function disable() {
    return register().then(function (reg) {
      if (!reg || !reg.pushManager) return false;
      return reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) return true;
        var endpoint = sub.endpoint;
        return fetch(UNSUB_API, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: endpoint }),
        }).catch(function () {}).then(function () { return sub.unsubscribe(); })
          .catch(function () { return false; });
      });
    }).catch(function () { return false; });
  }

  function status() {
    if (!supported()) return Promise.resolve({ supported: false, permission: 'unsupported' });
    return register().then(function (reg) {
      var perm = Notification.permission;
      return reg && reg.pushManager ? reg.pushManager.getSubscription()
        .then(function (sub) { return { supported: true, permission: perm, subscribed: !!sub }; })
        .catch(function () { return { supported: true, permission: perm, subscribed: false }; })
        : { supported: true, permission: perm, subscribed: false };
    });
  }

  /* ── boot ─────────────────────────────────────────────────────────── */
  function syncSubscription() {
    if (!supported() || isNativeShell() || !topLevel() || !signedIn()) return;
    if (Notification.permission !== 'granted') return;
    // A focus can fire many times a minute; the server row is an upsert, so
    // one refresh per 10 minutes is plenty.
    if (Date.now() - _lastSync < 600000) return;
    fetchConfig().then(function (cfg) {
      if (!cfg || !cfg.configured) return;
      subscription(cfg, true).then(function (sub) { if (sub) postSubscription(sub); });
    });
  }

  function boot() {
    if (_booting) return;
    _booting = true;
    if (!supported() || isNativeShell() || !topLevel() || !signedIn()) return;

    // Permission can be granted from the settings page (or the browser's own
    // UI) while push-client is already loaded — re-check when the tab returns.
    window.addEventListener('focus', syncSubscription);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) syncSubscription();
    });

    if (Notification.permission === 'granted') {
      // Already allowed on this device: keep the server row in sync silently.
      syncSubscription();
      return;
    }
    if (Notification.permission !== 'default') return;

    var until = 0;
    try { until = Number(localStorage.getItem(LS_OFF) || 0); } catch (e) {}
    if (until && Date.now() < until) return;
    try {
      if (sessionStorage.getItem(LS_SEEN)) return;
      sessionStorage.setItem(LS_SEEN, '1');
    } catch (e) {}

    fetchConfig().then(function (cfg) {
      if (cfg && cfg.configured && cfg.key) showPrompt();
    });
  }

  window.DroboardPush = { enable: enable, disable: disable, status: status, supported: supported };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
