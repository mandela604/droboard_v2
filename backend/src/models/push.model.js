/**
 * models/push.model.js — browser / PWA push subscriptions.
 *
 * One row per browser profile or installed app. The `endpoint` is assigned by
 * the browser's push service and is globally unique; `keys` are the client's
 * encryption keys (p256dh + auth). A person can have several devices, so the
 * rows are keyed by user for fan-out and by endpoint for de-duplication.
 */
'use strict';
const mongoose = require('mongoose');
const ids = require('./ids');

const pushSubscriptionSchema = new mongoose.Schema({
  userId: { type: String, ref: 'User', required: true, index: true },
  endpoint: { type: String, required: true, unique: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true },
  },
  ua: { type: String, default: '' },
  lastSeenAt: { type: Date, default: Date.now },
}, { timestamps: true });

pushSubscriptionSchema.plugin(ids.plugin);

module.exports = {
  PushSubscription: mongoose.model('PushSubscription', pushSubscriptionSchema),
};
