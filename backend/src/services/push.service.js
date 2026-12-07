/**
 * services/push.service.js — browser/PWA push delivery.
 *
 * Deliberately inert unless the deployment provides VAPID keys:
 *   VAPID_PUBLIC_KEY   (also served to the client by GET /api/notifications/push/public-key)
 *   VAPID_PRIVATE_KEY
 *   VAPID_SUBJECT      (mailto:…, defaults to support@droboard.com)
 *
 * Everything is best-effort: callers fire-and-forget, every failure is
 * swallowed, and a dead endpoint is removed (404/410). The in-app row is
 * already stored before this runs, so push can never block or fail it.
 *
 * Native (Capacitor) push is a separate channel (FCM/APNs); this module only
 * covers browsers and installed PWAs, where the Web Push protocol applies.
 */
'use strict';
const { PushSubscription } = require('../models/push.model');
const { TYPES } = require('./notification-types');

const PUBLIC_KEY = String(process.env.VAPID_PUBLIC_KEY || '').trim();
const PRIVATE_KEY = String(process.env.VAPID_PRIVATE_KEY || '').trim();
const SUBJECT = String(process.env.VAPID_SUBJECT || 'mailto:support@droboard.com').trim();

let webpush = null;
try { webpush = require('web-push'); } catch (e) { webpush = null; }
let ready = false;

function configured() {
  return !!(webpush && PUBLIC_KEY && PRIVATE_KEY);
}

function init() {
  if (!configured()) return false;
  if (!ready) {
    webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
    ready = true;
  }
  return true;
}

function publicKey() {
  return PUBLIC_KEY;
}

// Notification titles carry the actor token {@handle|Name} and occasional
// <b>; a system notification shows the readable text only.
function plain(s) {
  return String(s == null ? '' : s)
    .replace(/<[^>]*>/g, '')
    .replace(/\{@[^|}]*\|([^}]*)\}/g, '$1')
    .trim();
}

// Mirror of the client's channel matrix, but for the push channel: a muted
// type, `all:false`, or a category with push switched off suppresses delivery.
async function allowed(recipientId, type) {
  try {
    const { User } = require('../models/user.model');
    const u = await User.findOne({ id: String(recipientId) })
      .select('settings.notifications settings.notificationChannels').lean();
    if (u && u.settings && u.settings.notifications === false) return false;
    const raw = u && u.settings && u.settings.notificationChannels;
    if (!raw || typeof raw !== 'object') return true;
    const t = TYPES[type] || {};
    if (Array.isArray(raw.mutedTypes) && raw.mutedTypes.indexOf(type) !== -1) return false;
    if (raw.all === false) return false;
    const chan = raw[t.cat || 'system'];
    if (chan && typeof chan === 'object' && chan.push === false) return false;
    return true;
  } catch (e) {
    return true;
  }
}

async function save({ userId, subscription, ua }) {
  const endpoint = String((subscription && subscription.endpoint) || '').trim();
  const keys = (subscription && subscription.keys) || {};
  if (!endpoint || !keys.p256dh || !keys.auth) {
    const e = new Error('invalid_subscription'); e.status = 400; throw e;
  }
  const doc = await PushSubscription.findOneAndUpdate(
    { endpoint },
    {
      $set: {
        userId: String(userId),
        endpoint,
        keys: { p256dh: String(keys.p256dh), auth: String(keys.auth) },
        ua: String(ua || '').slice(0, 400),
        lastSeenAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  return { ok: true, id: doc && doc.id };
}

async function remove({ userId, endpoint }) {
  if (!endpoint) return { ok: true };
  await PushSubscription.deleteOne({ userId: String(userId), endpoint: String(endpoint) });
  return { ok: true };
}

// doc: the Notification document just stored by notify(). Only push-eligible
// types are delivered, and only when VAPID is configured on this deployment.
async function sendToUser(userId, doc) {
  try {
    if (!init() || !doc) return { skipped: true, reason: 'not_configured' };
    const type = String(doc.type || '');
    const meta = TYPES[type];
    if (!meta || !meta.push) return { skipped: true, reason: 'type' };
    if (!(await allowed(String(userId), type))) return { skipped: true, reason: 'settings' };

    const rows = await PushSubscription.find({ userId: String(userId) }).lean();
    if (!rows.length) return { sent: 0 };

    const payload = JSON.stringify({
      title: plain(doc.title) || 'Droboard',
      body: plain(doc.desc).slice(0, 180),
      url: doc.link || '/Pages/notifications.html',
      // Same tag = the newer notification replaces the older one in the tray;
      // DMs coalesce per conversation, milestones per post.
      tag: doc.key || ('dro-' + type),
      type,
    });

    let sent = 0;
    await Promise.all(rows.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: s.keys },
          payload,
          { TTL: 3600, urgency: 'normal' }
        );
        sent += 1;
      } catch (err) {
        // Gone / not found → the browser dropped this subscription.
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          await PushSubscription.deleteOne({ endpoint: s.endpoint }).catch(() => {});
        }
      }
    }));
    return { sent };
  } catch (e) {
    return { skipped: true, reason: 'error' };
  }
}

module.exports = { configured, init, publicKey, save, remove, sendToUser };
