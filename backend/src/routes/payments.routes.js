'use strict';
const { z } = require('zod');
const ctrl = require('../controllers/payments.controller');
const { requireAuth } = require('../middleware/auth');
const { validate, moneyLimiter, generalLimiter } = require('../middleware/http');

function Router() { return require('express').Router(); }
const router = Router();

const packCode = z.string().min(1).max(60);

const paystackBody = z.object({
  reference: z.string().min(1).max(200),
  packCode,
}).strict();

const flutterwaveBody = z.object({
  transactionId: z.union([z.string().min(1).max(200), z.number()]),
  packCode,
}).strict();

const playBody = z.object({
  purchaseToken: z.string().min(1).max(2000),
  productId: z.string().min(1).max(200),
}).strict();

// Client verify-then-credit (authed; money rate-limited).
router.post('/paystack/verify', requireAuth, moneyLimiter, validate(z.object({ body: paystackBody })), ctrl.paystack);
router.post('/flutterwave/verify', requireAuth, moneyLimiter, validate(z.object({ body: flutterwaveBody })), ctrl.flutterwave);
router.post('/play/verify', requireAuth, moneyLimiter, validate(z.object({ body: playBody })), ctrl.play);
router.post('/appstore/verify', requireAuth, moneyLimiter, validate(z.object({ body: playBody })), ctrl.appstore);
// Bachs uses a hosted checkout: create it here, credit only from the webhook.
router.post('/bachs/checkout', requireAuth, moneyLimiter,
  validate(z.object({ body: z.object({ packCode }).strict() })), ctrl.bachsCheckout);

// Publishable config for inline SDKs (public keys only — never secrets).
// No auth: the checkout sheet has to know which channels can actually take
// money before the reader signs in, otherwise it offers a dead one.
router.get('/config', generalLimiter,
  async (req, res) => ctrl.config(req, res));
// Provider webhooks (no auth; HMAC/hash verified in controller).
// NOTE: server.js parses these routes with express.raw — do not move them
// behind express.json or Paystack HMAC verification breaks.
router.post('/webhook/paystack', ctrl.paystackWebhook);
router.post('/webhook/flutterwave', ctrl.flutterwaveWebhook);
router.post('/webhook/bachs', ctrl.bachsWebhook);

module.exports = router;
