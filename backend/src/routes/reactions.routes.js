'use strict';
// GET /api/reactions?targetType=post&targetId=…&page=1&limit=50
// Public: reaction lists are visible to guests and members alike.
const { z } = require('zod');
const ctrl = require('../controllers/reactions.controller');
const { optionalAuth } = require('../middleware/auth');
const { validate, generalLimiter } = require('../middleware/http');

const router = require('express').Router();

const query = z.object({
  targetType: z.enum(['post', 'comment', 'story', 'chapter', 'discussion']),
  targetId: z.string().min(1).max(120),
  page: z.string().max(6).optional(),
  limit: z.string().max(6).optional(),
}).strict();

router.get('/', generalLimiter, optionalAuth,
  validate(z.object({ query })), ctrl.people);

module.exports = router;
