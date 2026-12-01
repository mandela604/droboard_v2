/* ═══════════════════════════════════════════════════════════════
   INSTALL BANNER COMPONENT — window.DroboardInstallBanner
   ---------------------------------------------------------------
   Drop a marker anywhere and it fills itself:

     <div data-install-banner></div>

   Shows only on mobile visitors who have not installed the PWA.
   Android uses the real beforeinstallprompt when available; iOS gets
   clear Safari steps. Dismissing hides the banners for this page view
   only — a reload shows them again (no localStorage).
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.DroboardInstallBanner) return;

  var deferred = null;
  var instances = [];

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
  });

  function standalone() {
    try {
      return window.matchMedia('(display-mode: standalone)').matches
        || window.matchMedia('(display-mode: fullscreen)').matches
        || window.navigator.standalone === true;
    } catch (e) { return false; }
  }

  function hideAll() {
    instances.forEach(function (b) { b.style.display = 'none'; });
  }

  function markup() {
    var ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    return '<div class="install-banner" style="display:none;align-items:center;gap:11px;margin:10px 16px 4px;padding:12px 14px;border:1px solid rgba(255,0,80,.25);border-radius:12px;background:linear-gradient(90deg,rgba(255,0,80,.10),rgba(255,0,80,.03))">'
      + '<img class="install-icon" src="/assets/icon-192.png" alt="" style="width:34px;height:34px;flex-shrink:0;border-radius:9px;object-fit:cover"/>'
      + '<div style="flex:1;min-width:0"><div style="font-size:12.5px;font-weight:800">Install Droboard</div>'
      + '<div class="install-hint" style="font-size:11px;color:var(--muted,#888)">'
      + (ios ? 'Tap Share → Add to Home Screen' : 'Add Droboard to your Home Screen for full-screen reading')
      + '</div></div>'
      + '<button class="install-btn" style="border:none;border-radius:18px;background:#14142b;color:#fff;font-size:11px;font-weight:800;padding:8px 14px;font-family:inherit;cursor:pointer">'
      + (ios ? 'How' : 'Install') + '</button>'
      + '<button class="install-close" aria-label="Dismiss" style="border:none;background:none;color:var(--muted,#888);font-size:18px;line-height:1;cursor:pointer;padding:0 2px">×</button>'
      + '</div>';
  }

  function mount(host) {
    if (!host || host.dataset.installFilled) return;
    host.dataset.installFilled = '1';
    host.innerHTML = markup();
    var box = host.querySelector('.install-banner');
    if (!box) return;
    instances.push(box);

    if (standalone() || !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';

    var ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    box.querySelector('.install-btn').addEventListener('click', function () {
      if (ios) {
        window.alert('In Safari: tap the Share button (square with an arrow), then choose "Add to Home Screen".');
        return;
      }
      if (deferred) {
        deferred.prompt();
        deferred.userChoice.then(hideAll);
        return;
      }
      window.alert('In Chrome: tap the ⋮ menu, then "Install app" or "Add to Home Screen".');
    });
    box.querySelector('.install-close').addEventListener('click', hideAll);
  }

  function scan(root) {
    var scope = root || document;
    var nodes = scope.querySelectorAll ? scope.querySelectorAll('[data-install-banner]') : [];
    Array.prototype.forEach.call(nodes, function (n) { mount(n); });
    if (scope.nodeType === 1 && scope.hasAttribute && scope.hasAttribute('data-install-banner')) mount(scope);
  }

  function boot() {
    scan(document);
    try {
      new MutationObserver(function (muts) {
        muts.forEach(function (m) {
          if (!m.addedNodes) return;
          Array.prototype.forEach.call(m.addedNodes, function (n) {
            if (n.nodeType !== 1) return;
            if (n.hasAttribute && n.hasAttribute('data-install-banner')) mount(n);
            else if (n.querySelectorAll) scan(n);
          });
        });
      }).observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
  }

  window.DroboardInstallBanner = { mount, scan, markup };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
