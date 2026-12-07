'use strict';
// services/payments-verify.service.js — provider verification for coin purchases.
// Client receipts are claims, never truth. Every channel verifies with its
// provider BEFORE crediting; missing credentials fail closed (503), never
// silent-credit.
//
//   App (Google Play Billing): Play Developer API purchases.products.get.
//     Play Console product IDs must equal our pack codes (coins_100 …).
//   Web (Paystack):            GET /transaction/verify/:reference + webhook
//   Web (Flutterwave):         GET /v3/transactions/:id/verify + webhook
//
// Coins always come from OUR catalog by packCode — the client can never
// claim arbitrary coins. Verified fiat is recorded as charged; disputes
// and refunds flow through provider webhooks + finance payment-disputes.
// Zero extra deps: global fetch + jsonwebtoken (JWT) + node:crypto (HMAC).
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { CoinPack, CoinBundle, SubscriptionPlan } = require('../models/money.model');

function err(code, status) { return Object.assign(new Error(code), { status: status || 400 }); }

function cfg() {
  return {
    playPackage: process.env.PLAY_PACKAGE_NAME || '',
    playSaJson: process.env.PLAY_SERVICE_ACCOUNT_JSON || '',
    paystackSecret: process.env.PAYSTACK_SECRET || '',
    flwSecret: process.env.FLW_SECRET_KEY || '',
    flwHash: process.env.FLW_WEBHOOK_HASH || '',
    bachsSecret: process.env.BACHS_SECRET_KEY || '',
    bachsWebhookSecret: process.env.BACHS_WEBHOOK_SECRET || '',
  };
}
function bachsApi() {
  const c = cfg();
  if (!c.bachsSecret) throw err('bachs_not_configured', 503);
  // The key itself tells us the environment — never a client-supplied flag.
  return {
    base: /^sk_live_/.test(c.bachsSecret)
      ? 'https://api.bachs.io'
      : 'https://sandbox-api.bachs.io',
    key: c.bachsSecret,
  };
}
async function bachsRequest(path, opts) {
  const api = bachsApi();
  const res = await fetch(api.base + path, Object.assign({
    headers: { Authorization: 'Bearer ' + api.key, 'Content-Type': 'application/json', Accept: 'application/json' },
  }, opts || {}));
  let body = null;
  try { body = await res.json(); } catch (e) {}
  if (!res.ok) {
    const detail = (body && (body.detail || body.error || body.error_code)) || ('request_failed_' + res.status);
    throw err('bachs_' + String(detail).toLowerCase().replace(/[^a-z0-9]+/g, '_'), res.status);
  }
  return body;
}
async function createBachsCheckout({ amount, currency, email, userId, packCode, reference, successUrl, cancelUrl }) {
  const body = {
    pricing: { price_type: 'fixed', amount: Number(amount).toFixed(2), currency: String(currency || 'NGN') },
    metadata: { userId: String(userId), packCode: String(packCode) },
    customer: { email: String(email || '') },
    success_url: successUrl,
    cancel_url: cancelUrl,
    reference: String(reference || '').slice(0, 128),
  };
  if (!body.customer.email) throw err('email_required', 400);
  return bachsRequest('/v1/checkout-sessions', { method: 'POST', body: JSON.stringify(body) });
}
/* A Bachs checkout can be paid in ANY corridor: NGN card/bank transfer, GHS
   and other mobile money, international USD cards, crypto. The customer's
   payment currency is NOT our catalog price — the checkout session's base
   `amount`/`currency` is, because we created it from the pack's NGN leg.
   So we validate the base amount (never the converted payment amount) and
   bind the session's metadata to the user + pack we were asked to credit. */
async function verifyBachs({ paymentId, checkoutId, expectUserId, expectPackCode }) {
  if (!checkoutId && !paymentId) throw err('no_receipt', 400);
  const session = checkoutId
    ? await bachsRequest('/v1/checkout-sessions/' + encodeURIComponent(String(checkoutId)))
    : null;
  if (session && String(session.status || '').toLowerCase() !== 'completed') {
    throw err('bachs_not_successful', 402);
  }
  // The checkout metadata is the binding between a paid session and our
  // user/pack. A mismatch means this receipt belongs to a different order.
  if (session) {
    const m = session.metadata || {};
    if (expectUserId && String(m.userId || '') !== String(expectUserId)) {
      throw err('webhook_metadata_mismatch', 400);
    }
    if (expectPackCode && String(m.packCode || '') !== String(expectPackCode)) {
      throw err('webhook_metadata_mismatch', 400);
    }
  }
  const p = paymentId
    ? await bachsRequest('/v1/payments/' + encodeURIComponent(String(paymentId)))
    : (session && session.charge);
  if (!p || !['succeeded', 'accepted', 'overpaid'].includes(String(p.status || '').toLowerCase())) {
    throw err('bachs_not_successful', 402);
  }
  // Authoritative base amount in OUR catalog currency (NGN) — identical to
  // legFor(pack.doc, 'NGN') used when the checkout was created.
  const baseAmount = session && Number(session.amount) > 0
    ? Number(session.amount)
    : Number(p.amount_paid != null ? p.amount_paid : p.amount);
  const baseCurrency = session ? String(session.currency || 'NGN').toUpperCase() : String(p.currency || 'NGN').toUpperCase();
  if (!(Number(baseAmount) > 0)) throw err('bad_amount', 402);
  return {
    ok: true,
    orderId: String(p.payment_id || paymentId || checkoutId),
    amount: baseAmount,
    currency: baseCurrency,
    // Provider fee is in the CUSTOMER's currency; never mix it with the NGN
    // base amount above. Use the channel's configured rate instead.
    fee: null,
    paidAmount: Number(p.amount_paid != null ? p.amount_paid : p.amount),
    paidCurrency: String(p.currency || baseCurrency).toUpperCase(),
    txRef: p.reference || (checkoutId ? String(checkoutId) : null),
    raw: { payment: p, checkout: session },
  };
}
// Bachs signs "{timestamp}.{raw_body}" with HMAC-SHA256. Accept both the V2
// header (may carry several v1 values during rotation) and the legacy header.
function verifyBachsSig(rawBody, headers) {
  const secret = cfg().bachsWebhookSecret;
  if (!secret) throw err('bachs_webhook_not_configured', 503);
  const buf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''));
  const v2 = String((headers && (headers['x-bachs-signature-v2'] || headers['X-Bachs-Signature-V2'])) || '');
  let timestamp = String((headers && (headers['x-bachs-timestamp'] || headers['X-Bachs-Timestamp'])) || '');
  let signatures = [];
  if (v2) {
    const parts = v2.split(',');
    for (const p of parts) {
      const i = p.indexOf('=');
      if (i < 0) continue;
      const k = p.slice(0, i).trim(), v = p.slice(i + 1);
      if (k === 't') timestamp = v;
      if (k === 'v1') signatures.push(v);
    }
  } else {
    const legacy = String((headers && (headers['x-bachs-signature'] || headers['X-Bachs-Signature'])) || '');
    if (legacy) signatures.push(legacy);
  }
  if (!timestamp || !signatures.length) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(String(ts) + '.').update(buf).digest('hex');
  return signatures.some(s => {
    const a = Buffer.from(String(s)), b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

// Pack catalog lookup: code -> { kind, coins, code, doc }. Coins are trusted;
// amounts are asserted against the pack's legs in assertPackAmount.
// The paid/bonus split travels with the row: a pack priced at 500 +5% delivers
// 525 coins but only 500 of them were bought, and only bought coins may ever
// fund a payout. See wallet.creditPurchase.
async function lookupPack(packCode) {
  if (!packCode) throw err('pack_required', 400);
  const code = String(packCode);
  const pack = await CoinPack.findOne({ code, status: 'active' }).lean();
  if (pack) {
    const bonusCoins = Math.round((pack.coins || 0) * (pack.bonusPct || 0) / 100);
    return { kind: 'pack', paidCoins: pack.coins, bonusCoins, coins: (pack.coins || 0) + bonusCoins, code, doc: pack };
  }
  const bundle = await CoinBundle.findOne({ code, status: 'active' }).lean();
  if (bundle) {
    const bonusCoins = Number(bundle.bonus) || 0;
    return { kind: 'bundle', paidCoins: bundle.coins, bonusCoins, coins: (bundle.coins || 0) + bonusCoins, code, doc: bundle };
  }
  const sub = await SubscriptionPlan.findOne({ code, status: 'active' }).lean();
  if (sub) return { kind: 'subscription', paidCoins: 0, bonusCoins: 0, coins: 0, code, plan: sub, doc: sub };
  throw err('unknown_pack', 400);
}

// Country -> ISO currency for leg lookup (legs may be keyed either way).
const COUNTRY_CCY = { NG: 'NGN', US: 'USD', GB: 'GBP', GH: 'GHS', KE: 'KES', ZA: 'ZAR', IN: 'INR', CA: 'CAD', AU: 'AUD', PH: 'PHP' };
// A leg is stored either as a number or as the display string the store
// renders ("$9.99", "₦15,000"), so strip the formatting before comparing.
function legNum(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) && String(v).trim() !== '' ? n : null;
}
function legFor(doc, currency) {
  if (!doc) return null;
  const legs = doc.prices instanceof Map ? Object.fromEntries(doc.prices) : (doc.prices || {});
  const cur = String(currency || 'NGN').toUpperCase();
  if (legs[cur] != null) return legNum(legs[cur]);
  for (const k of Object.keys(legs)) {
    if ((COUNTRY_CCY[String(k).toUpperCase()] || String(k).toUpperCase()) === cur) return legNum(legs[k]);
  }
  if (cur === 'NGN' && doc.basePriceNGN != null) return legNum(doc.basePriceNGN);
  return null;
}

// Amount assertion: verified provider amount must equal the pack's leg for
// the receipt currency. NGN always resolves via basePriceNGN; other legs
// must be filled by finance (CoinPack/Bundle/Plan.prices) or this fails
// closed with amount_mismatch — never a substituted price.
function assertPackAmount(pack, amount, currency) {
  const expected = legFor(pack.doc, currency);
  if (expected == null || !(Number(amount) > 0)) throw err('amount_mismatch', 402);
  if (Math.abs(Number(amount) - expected) > 0.009) throw err('amount_mismatch', 402);
  return { expected, currency: String(currency || 'NGN').toUpperCase() };
}

/* ── Google Play (app) ── */
let _playToken = null;
let _playExpAt = 0;
async function playAccessToken() {
  const c = cfg();
  if (!c.playSaJson) throw err('play_not_configured', 503);
  if (_playToken && Date.now() < _playExpAt - 60000) return _playToken;
  let sa;
  try { sa = JSON.parse(c.playSaJson); } catch (e) { throw err('play_bad_service_account', 500); }
  if (!sa.client_email || !sa.private_key) throw err('play_bad_service_account', 500);
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 },
    sa.private_key, { algorithm: 'RS256' }
  );
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + encodeURIComponent(assertion),
  });
  if (!res.ok) throw err('play_auth_failed', 502);
  const body = await res.json().catch(() => ({}));
  if (!body.access_token) throw err('play_auth_failed', 502);
  _playToken = body.access_token;
  _playExpAt = Date.now() + (body.expires_in || 3600) * 1000;
  return _playToken;
}

// purchaseState: 0 purchased, 1 canceled. Accept only fresh purchases.
async function verifyPlay({ purchaseToken, productId }) {
  const c = cfg();
  if (!c.playPackage) throw err('play_not_configured', 503);
  if (!purchaseToken || !productId) throw err('no_receipt', 400);
  const token = await playAccessToken();
  const url = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'
    + encodeURIComponent(c.playPackage) + '/purchases/products/'
    + encodeURIComponent(String(productId)) + '/purchases/' + encodeURIComponent(String(purchaseToken));
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 404) throw err('play_unknown_purchase', 402);
  if (!res.ok) throw err('play_verify_failed', 502);
  const p = await res.json().catch(() => ({}));
  if (p.purchaseState !== 0) throw err('play_not_purchased', 402);
  if (!p.orderId) throw err('play_verify_failed', 502);
  return {
    ok: true, orderId: p.orderId,
    amount: p.priceAmountMicros != null ? p.priceAmountMicros / 1000000 : null,
    currency: p.priceCurrencyCode || null,
    // Play never reports its commission per purchase — only the monthly
    // earnings report does — so the channel rate in RevenueConfig applies.
    fee: null,
    purchaseTime: p.purchaseTimeMillis ? new Date(Number(p.purchaseTimeMillis)) : null,
  };
}

/* ── Paystack (web) ── */
async function verifyPaystack({ reference }) {
  const c = cfg();
  if (!c.paystackSecret) throw err('paystack_not_configured', 503);
  if (!reference) throw err('no_receipt', 400);
  const res = await fetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(String(reference)), {
    headers: { Authorization: 'Bearer ' + c.paystackSecret },
  });
  if (!res.ok) throw err('paystack_verify_failed', 502);
  const body = await res.json().catch(() => ({}));
  const d = body && body.data;
  if (!body.status || !d || d.status !== 'success') throw err('paystack_not_successful', 402);
  return {
    ok: true, orderId: d.reference,
    amount: d.amount != null ? d.amount / 100 : null, // kobo -> naira
    currency: d.currency || null,
    fee: d.fees != null ? Number(d.fees) / 100 : null, // kobo -> naira; the fee Paystack actually took
    paidAt: d.paid_at ? new Date(d.paid_at) : null,
    raw: d,
  };
}
function verifyPaystackSig(rawBody, signature) {
  const c = cfg();
  if (!c.paystackSecret) throw err('paystack_not_configured', 503);
  const hmac = crypto.createHmac('sha512', c.paystackSecret).update(rawBody).digest('hex');
  let a, b;
  try {
    a = Buffer.from(hmac, 'hex'); b = Buffer.from(String(signature || ''), 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (e) { return false; }
}

/* ── Flutterwave (web) ── */
async function verifyFlutterwave({ transactionId }) {
  const c = cfg();
  if (!c.flwSecret) throw err('flutterwave_not_configured', 503);
  if (!transactionId) throw err('no_receipt', 400);
  const res = await fetch('https://api.flutterwave.com/v3/transactions/' + encodeURIComponent(String(transactionId)) + '/verify', {
    headers: { Authorization: 'Bearer ' + c.flwSecret },
  });
  if (!res.ok) throw err('flutterwave_verify_failed', 502);
  const body = await res.json().catch(() => ({}));
  const d = body && body.data;
  if (!body.status || !d || d.status !== 'successful') throw err('flutterwave_not_successful', 402);
  const f = d.app_fee != null ? d.app_fee : d.merchant_fee;
  return {
    ok: true, orderId: String(d.id || d.tx_ref),
    amount: d.amount != null ? Number(d.amount) : null,
    currency: d.currency || null,
    fee: f != null && Number.isFinite(Number(f)) ? Number(f) : null, // the fee Flutterwave actually took
    txRef: d.tx_ref || null,
    raw: d,
  };
}
function verifyFlwHash(header) {
  const c = cfg();
  if (!c.flwSecret || !c.flwHash) throw err('flutterwave_not_configured', 503);
  const h = String(header || '');
  if (!h) return false;
  const a = Buffer.from(h);
  const b = Buffer.from(c.flwHash);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  lookupPack, assertPackAmount, legFor, verifyPlay, verifyPaystack, verifyFlutterwave,
  verifyPaystackSig, verifyFlwHash, createBachsCheckout, verifyBachs, verifyBachsSig, cfg,
};
