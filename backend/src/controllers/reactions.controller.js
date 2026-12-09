'use strict';
const svc = require('../services/reactions.service');
const base = require('./base.controller');

async function people(req, res) {
  return base.wrap(res, async () => svc.people({
    targetType: req.valid.query.targetType,
    targetId: req.valid.query.targetId,
    page: req.valid.query.page,
    limit: req.valid.query.limit,
    countsOnly: req.valid.query.countsOnly,
    rid: req.valid.query.rid,
  }));
}

module.exports = { people };
