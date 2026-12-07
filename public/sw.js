/* public/sw.js — Droboard service worker.
 *
 * Push delivery ONLY: there is deliberately no `fetch` handler, because the
 * app relies on its own cache-busting (?v=N) and a caching worker would serve
 * stale consoles. The worker exists so a notification can arrive while every
 * Droboard tab is closed.
 */
'use strict';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  var title = d.title || 'Droboard';
  var options = {
    body: d.body || '',
    icon: '/assets/icon-192.png',
    badge: '/assets/icon-192.png',
    // Same tag replaces the previous alert of that thread/conversation.
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: d.url || '/Pages/notifications.html', type: d.type || '' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  var url = data.url || '/Pages/notifications.html';
  event.waitUntil((async function () {
    var abs;
    try { abs = new URL(url, self.location.origin).href; } catch (e) { abs = self.location.origin + '/Pages/notifications.html'; }
    var list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (var i = 0; i < list.length; i += 1) {
      var c = list[i];
      var same = false;
      try { same = new URL(c.url).origin === self.location.origin; } catch (e) { same = false; }
      if (!same) continue;
      try {
        await c.focus();
        c.postMessage({ type: 'dro:navigate', url: abs });
        return;
      } catch (e) { /* try the next window */ }
    }
    if (self.clients.openWindow) await self.clients.openWindow(abs);
  })());
});
