/* Install prompt for the Droboard PWA.
 * Shown on Discover to mobile visitors who have not installed it. Android uses
 * the real beforeinstallprompt when available; iOS gets clear Safari steps.
 * Dismissal is remembered so we never nag.
 */
(function () {
  'use strict';
  var KEY = 'dro_install_prompt_dismissed';
  var deferred = null;

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
  });

  function isStandalone() {
    try {
      return window.matchMedia('(display-mode: standalone)').matches
        || window.matchMedia('(display-mode: fullscreen)').matches
        || window.navigator.standalone === true;
    } catch (e) { return false; }
  }

  function init() {
    var box = document.getElementById('installBanner');
    if (!box) return;
    if (isStandalone() || !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return;
    try { if (localStorage.getItem(KEY) === '1') return; } catch (e) {}

    var ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    var hint = document.getElementById('installHint');
    var btn = document.getElementById('installBtn');
    var close = document.getElementById('installClose');
    if (hint) hint.textContent = ios
      ? 'Tap Share, then Add to Home Screen'
      : 'Full-screen reading, right from your home screen';
    if (btn) btn.textContent = ios ? 'How' : 'Install';
    box.style.display = 'flex';

    if (btn) btn.addEventListener('click', function () {
      if (ios) {
        window.alert('In Safari: tap the Share button (square with an arrow), then choose "Add to Home Screen".');
        return;
      }
      if (deferred) {
        deferred.prompt();
        deferred.userChoice.then(function () { box.style.display = 'none'; });
        return;
      }
      window.alert('In Chrome: tap the ⋮ menu, then "Install app" or "Add to Home Screen".');
    });

    if (close) close.addEventListener('click', function () {
      box.style.display = 'none';
      try { localStorage.setItem(KEY, '1'); } catch (e) {}
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
