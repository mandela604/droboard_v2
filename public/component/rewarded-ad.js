/* ===============================================================
   REWARDED AD — fullscreen sponsored interstitial with countdown.
   A completed view (countdown reaches zero + close) earns the caller
   one reward credit (e.g. 1 of 2 ad-views toward a free chapter).

   Usage:
     DroboardRewardedAd.show({
       ads: [{ type:'banner'|'native', ad:{...} }], // manually configured house inventory;
                                                // no inventory = no show, no credit
       seconds: 5,                             // countdown length
       rewardLabel: 'Watch to the end to earn your unlock',
       onComplete: function () {},             // full view watched
       onQuit: function () {},                 // closed early, no credit
     });

   Impressions/clicks tracked through AdService when available.
   =============================================================== */
(function () {
  'use strict';

  /* ── AdMob (native app only) ────────────────────────────────────────
     The website/PWA keeps the house overlay below. Inside the Capacitor
     APK this file shows a real Google AdMob rewarded video instead, and
     falls back to a manually configured house overlay only, never a free credit.

     ADMOB_TEST=true swaps in Google's sample units (they show a "Test Ad"
     label and pay nothing) — use it on a debug build. Production uses the
     Droboard app's real units. The App ID also lives in
     android/app/src/main/res/values/strings.xml and must be the same app. */
  var ADMOB_TEST = true; // TEMPORARY TESTING — flip back to false BEFORE Play release
  var ADMOB_REWARDED_ID = ADMOB_TEST
    ? 'ca-app-pub-3940256099942544/5224354917'      // Google test rewarded ad
    : 'ca-app-pub-2005931781386288/1126738505';     // Droboard "Chapter Unlock Reward"

  var CSS = [
    '.rwd-ov{position:fixed;inset:0;z-index:1200;background:#000;display:none;flex-direction:column}',
    '.rwd-ov.show{display:flex}',
    '.rwd-bg{position:absolute;inset:0;background-size:cover;background-position:center;filter:brightness(.5)}',
    '.rwd-grad{position:absolute;inset:0;background:linear-gradient(0deg,rgba(0,0,0,.96) 8%,rgba(0,0,0,.25) 60%)}',
    '.rwd-flag{position:absolute;top:calc(env(safe-area-inset-top,10px) + 14px);left:0;right:0;display:flex;justify-content:center;z-index:3}',
    '.rwd-flag-inner{background:#ff0050;padding:5px 16px;border-radius:24px;font-size:10px;font-weight:800;color:#fff;letter-spacing:.04em}',
    '.rwd-quit{position:absolute;top:calc(env(safe-area-inset-top,10px) + 12px);right:14px;z-index:4;color:rgba(255,255,255,.65);font-size:11px;font-weight:700;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.16);border-radius:999px;padding:7px 13px;cursor:pointer;font-family:inherit}',
    '.rwd-body{position:relative;z-index:2;flex:1;display:flex;flex-direction:column;justify-content:flex-end;padding:0 22px calc(env(safe-area-inset-bottom,14px) + 26px)}',
    '.rwd-creative{margin-bottom:16px}',
    '.rwd-creative .dac-banner,.rwd-creative .dac-native{border-radius:14px}',
    '.rwd-house{border-radius:16px;padding:22px 20px;background:linear-gradient(160deg,#2a0a1e 0%,#5c0f3a 45%,#ff0050 100%);border:1px solid rgba(255,255,255,.2);text-align:center}',
    '.rwd-house-brand{font-family:Georgia,serif;font-size:18px;font-weight:900;color:#fff;margin-bottom:6px}',
    '.rwd-house-sub{font-size:12px;color:rgba(255,255,255,.8);line-height:1.5}',
    '.rwd-reward{font-size:11px;font-weight:700;color:#fbbf24;margin-bottom:14px;display:flex;align-items:center;gap:6px}',
    '.rwd-actions{display:flex;align-items:center;gap:10px}',
    '.rwd-cta{flex:1;background:#ff0050;color:#fff;font-weight:800;font-size:13px;padding:13px 20px;border-radius:14px;cursor:pointer;text-align:center;font-family:inherit;border:none}',
    '.rwd-cta:disabled{opacity:.55;cursor:default}',
    '.rwd-count{width:48px;height:48px;border-radius:50%;background:rgba(255,255,255,.12);border:2px solid #ff0050;display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;font-weight:800;flex-shrink:0}',
    '.rwd-count.done{background:#ff0050;border-color:#ff0050}',
  ].join('\n');

  var _built = false;
  var _timer = null;
  var _opts = null;

  function _esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function _ensure() {
    if (_built) return;
    _built = true;
    var st = document.createElement('style');
    st.id = 'rwd-style';
    st.textContent = CSS;
    document.head.appendChild(st);
    var wrap = document.createElement('div');
    wrap.innerHTML =
      '<div class="rwd-ov" id="rwdOv">' +
        '<div class="rwd-bg" id="rwdBg"></div>' +
        '<div class="rwd-grad"></div>' +
        '<div class="rwd-flag"><div class="rwd-flag-inner">SPONSORED</div></div>' +
        '<button class="rwd-quit" id="rwdQuit">No thanks</button>' +
        '<div class="rwd-body">' +
          '<div class="rwd-creative" id="rwdCreative"></div>' +
          '<div class="rwd-reward"><i class="fas fa-gift"></i><span id="rwdRewardLbl"></span></div>' +
          '<div class="rwd-actions">' +
            '<button class="rwd-cta" id="rwdCta" disabled>Watching…</button>' +
            '<div class="rwd-count" id="rwdCount">5</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    while (wrap.firstChild) document.body.appendChild(wrap.firstChild);
    document.getElementById('rwdQuit').addEventListener('click', function () {
      _finish(false);
    });
    document.getElementById('rwdCta').addEventListener('click', function () {
      var cta = document.getElementById('rwdCta');
      if (cta.disabled) return;
      _finish(true);
    });
  }

  function _pickCreative(ads) {
    ads = ads || [];
    var i, item;
    // Prefer banner, then native, then anything renderable.
    var order = ['banner', 'native', 'platform', 'storyPromo'];
    for (var o = 0; o < order.length; o++) {
      for (i = 0; i < ads.length; i++) {
        item = ads[i];
        if (item && item.type === order[o] && item.ad) return item;
      }
    }
    return null;
  }
  function _renderCreative(item) {
    var box = document.getElementById('rwdCreative');
    if (!item) {
      box.innerHTML =
        '<div class="rwd-house">' +
          '<div class="rwd-house-brand">Droboard</div>' +
          '<div class="rwd-house-sub">Stories worth staying up for.<br/>Thanks for supporting free chapters.</div>' +
        '</div>';
      document.getElementById('rwdBg').style.backgroundImage = '';
      return;
    }
    var ad = item.ad;
    var html = '';
    try {
      if (window.DroboardAdCard) {
        if (item.type === 'native') html = DroboardAdCard.renderNative(ad);
        else if (item.type === 'storyPromo') html = DroboardAdCard.renderStoryPromo(ad);
        else if (item.type === 'platform') html = DroboardAdCard.renderPlatform(ad);
        else html = DroboardAdCard.renderBanner(ad);
      }
    } catch (e) { html = ''; }
    if (!html) {
      box.innerHTML =
        '<div class="rwd-house">' +
          '<div class="rwd-house-brand">' + _esc(ad.brand || 'Droboard') + '</div>' +
          '<div class="rwd-house-sub">' + _esc(ad.headline || ad.title || 'Thanks for supporting free chapters.') + '</div>' +
        '</div>';
    } else {
      box.innerHTML = html;
    }
    try {
      if (ad.cover || ad.image) document.getElementById('rwdBg').style.backgroundImage = "url('" + (ad.cover || ad.image) + "')";
      else document.getElementById('rwdBg').style.backgroundImage = '';
    } catch (e) {}
    var adCtx = { page: 'rewarded', slot: 'rewarded:overlay' };
    try { if (window.AdService && ad.id) AdService.track(ad.id, 'impression', adCtx); } catch (e) {}
    box.onclick = function () {
      try { if (window.AdService && ad.id) AdService.track(ad.id, 'click', adCtx); } catch (e) {}
    };
  }

  function _finish(completed) {
    clearInterval(_timer);
    _timer = null;
    try { document.getElementById('rwdOv').classList.remove('show'); } catch (e) {}
    var cb = _opts && (completed ? _opts.onComplete : _opts.onQuit);
    _opts = null;
    if (typeof cb === 'function') {
      try { cb(); } catch (e) {}
    }
  }

  function webShow(opts) {
    _ensure();
    if (document.getElementById('rwdOv').classList.contains('show')) return;
    _opts = opts || {};
    var seconds = Math.max(3, Math.min(30, +(_opts.seconds || 5)));
    document.getElementById('rwdRewardLbl').textContent = _opts.rewardLabel || 'Watch to the end to earn your reward';
    _renderCreative(_pickCreative(_opts.ads));
    var cta = document.getElementById('rwdCta');
    var count = document.getElementById('rwdCount');
    cta.disabled = true;
    cta.textContent = 'Watching…';
    count.classList.remove('done');
    var left = seconds;
    count.textContent = left;
    document.getElementById('rwdOv').classList.add('show');
    clearInterval(_timer);
    _timer = setInterval(function () {
      left--;
      if (left <= 0) {
        clearInterval(_timer);
        _timer = null;
        count.innerHTML = '<i class="fas fa-check"></i>';
        count.classList.add('done');
        cta.disabled = false;
        cta.textContent = 'Done — claim reward';
        // Auto-claim: reaching zero IS the completed view. No second tap.
        setTimeout(function () { if (_opts) _finish(true); }, 600);
      } else {
        count.textContent = left;
      }
    }, 1000);
  }

  /* ── native AdMob rewarded video ──────────────────────────────────── */
  /* Temporary debug badge (test mode only): shows which branch ran and the
     last SDK error, so a phone screenshot settles plugin/no-fill problems. */
  var _dbgEl = null;
  function _dbg(msg) {
    if (!ADMOB_TEST) return;
    try {
      if (!_dbgEl) {
        _dbgEl = document.createElement('div');
        _dbgEl.id = 'admobDbg';
        _dbgEl.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;background:#000;color:#0f0;font:12px monospace;padding:6px 8px;border-radius:6px;max-width:80vw';
        (document.body || document.documentElement).appendChild(_dbgEl);
      }
      _dbgEl.textContent = 'AdMobDBG test=' + ADMOB_TEST + ' | ' + msg;
    } catch (e) {}
  }

  function admobPlugin() {
    try {
      var C = window.Capacitor;
      if (!C || typeof C.isNativePlatform !== 'function' || !C.isNativePlatform()) return null;
      if (C.Plugins && C.Plugins.AdMob) return C.Plugins.AdMob;
      if (typeof C.registerPlugin === 'function') return C.registerPlugin('AdMob');
    } catch (e) {}
    return null;
  }

  var _admobReady = null;
  function admobReady(P) {
    if (!_admobReady) {
      _admobReady = P.initialize({ initializeForTesting: ADMOB_TEST }).catch(function (e) {
        _admobReady = null;
        throw e;
      });
    }
    return _admobReady;
  }

  function showNative(opts, P) {
    var handles = [];
    var done = false;
    var rewarded = false;

    function cleanup() {
      handles.forEach(function (h) { try { h.remove(); } catch (e) {} });
      handles = [];
    }
    function finish(ok) {
      if (done) return;
      done = true;
      cleanup();
      var cb = ok ? opts.onComplete : opts.onQuit;
      if (typeof cb === 'function') { try { cb(); } catch (e) {} }
    }
    // No fill or SDK error: fall back to the house overlay ONLY when the
    // caller supplied a manually configured creative. With no inventory
    // configured there is no free credit — the view quits without reward.
    function fallback() {
      if (done) return;
      _dbg('no-fill fallback, inventory=' + !!_pickCreative(opts.ads));
      if (!_pickCreative(opts.ads)) { finish(false); return; }
      done = true;
      cleanup();
      webShow(opts);
    }
    function listen(name, fn) {
      try {
        var p = P.addListener(name, fn);
        if (p && typeof p.then === 'function') {
          p.then(function (h) {
            if (done) { try { h.remove(); } catch (e) {} } else handles.push(h);
          }).catch(function () {});
        } else if (p) {
          handles.push(p);
        }
      } catch (e) {}
    }

    listen('onRewardedVideoAdReward', function () { _dbg('REWARDED'); rewarded = true; });
    listen('onRewardedVideoAdDismissed', function () { finish(rewarded); });
    listen('onRewardedVideoAdFailedToLoad', function (e) { _dbg('failedToLoad: ' + ((e && (e.message || JSON.stringify(e))) || '')); fallback(); });
    listen('onRewardedVideoAdFailedToShow', function (e) { _dbg('failedToShow: ' + ((e && (e.message || JSON.stringify(e))) || '')); fallback(); });

    admobReady(P).then(function () {
      return P.prepareRewardVideoAd({ adId: ADMOB_REWARDED_ID, isTesting: ADMOB_TEST });
    }).then(function () {
      return P.showRewardVideoAd();
    }).then(function () {
      // Shown. Credit is granted ONLY by the SDK's Rewarded event; Dismissed
      // closes the flow and decides whether the view completed.
      setTimeout(function () { finish(rewarded); }, 180000);
    }).catch(function (e) { _dbg('sdk error: ' + ((e && e.message) || e)); fallback(); });
  }

  var _active = false;
  function show(opts) {
    // One ad at a time: a second tap while an ad is loading/playing is
    // ignored instead of stacking a second flow (the "tap twice" bug).
    if (_active) return;
    opts = opts || {};
    _active = true;
    var _oc = opts.onComplete, _oq = opts.onQuit;
    opts.onComplete = function () { _active = false; if (typeof _oc === 'function') { try { _oc(); } catch (e) {} } };
    opts.onQuit = function () { _active = false; if (typeof _oq === 'function') { try { _oq(); } catch (e) {} } };
    var P = admobPlugin();
    _dbg(P ? 'plugin found, loading rewarded…' : 'NO plugin (web or old APK)');
    if (P) { showNative(opts, P); return; }
    if (!_pickCreative(opts.ads)) {
      // Web/PWA has no AdMob. Without a manually configured house creative
      // there is nothing to watch, so no show and no credit.
      opts.onQuit();
      return;
    }
    webShow(opts);
  }

  window.DroboardRewardedAd = { show: show };
})();
