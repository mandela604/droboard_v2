/* Install prompts for the Droboard PWA (Discover page).
 * Every .install-banner is handled together: shown on mobile visitors who have
 * not installed the app, hidden once installed or dismissed. Android uses the
 * real beforeinstallprompt; iOS gets clear Safari instructions.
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

  function hideAll(boxes, remember) {
    boxes.forEach(function (b) { b.style.display = 'none'; });
    if (remember) { try { localStorage.setItem(KEY, '1'); } catch (e) {} }
  }

  function init() {
    var boxes = Array.prototype.slice.call(document.querySelectorAll('.install-banner'));
    if (!boxes.length) return;
    if (isStandalone() || !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      hideAll(boxes, false);
      return;
    }
    try {
      if (localStorage.getItem(KEY) === '1') { hideAll(boxes, false); return; }
    } catch (e) {}

    var ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    boxes.forEach(function (box) {
      var hint = box.querySelector('.install-hint');
      var btn = box.querySelector('.install-btn');
      var close = box.querySelector('.install-close');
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
          deferred.userChoice.then(function () { hideAll(boxes, false); });
          return;
        }
        window.alert('In Chrome: tap the ⋮ menu, then "Install app" or "Add to Home Screen".');
      });

      if (close) close.addEventListener('click', function () { hideAll(boxes, true); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
