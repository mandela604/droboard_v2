'use strict';
const feed = require('../services/feed.service');
const base = require('./base.controller');

async function home(req, res) {
  return base.wrap(res, async () => {
    // ?scope=authors restricts the top strip to writers only (index.html).
    // Anything else — including no query — is the feed row: every role.
    const q = (req.valid && req.valid.query) || req.query || {};
    const d = await feed.home(req.user && req.user.id, q.scope);
    
    // Include notification count
    if (req.user) {
      const { Notification } = require('../models/social.model');
      d.notifCount = await Notification.countDocuments({ recipientId: req.user.id, unread: true });
      
      // Also include user's own statuses (avoid separate /api/statuses/me call)
      try {
        const statusesService = require('../services/statuses.service');
        const myStatuses = await statusesService.getMyStatuses(req.user.id);
        d.myStatuses = myStatuses || [];
      } catch (e) {
        console.log('[feed.home] could not load user statuses:', e.message);
        d.myStatuses = [];
      }
    } else {
      d.notifCount = 0;
      d.myStatuses = [];
    }
    
    return d;
  });
}

async function discover(req, res) {
  const raw = (req.valid && req.valid.query && req.valid.query.taste) || '';
  const taste = String(raw).split(',').map(s => s.trim()).filter(Boolean);
  return base.wrap(res, async () => feed.discoverData(req.user && req.user.id, taste));
}

async function discoverStories(req, res) {
  return base.wrap(res, async () => feed.discoverStories(Object.assign({}, req.valid.query, { viewerId: req.user && req.user.id })));
}

async function libraryStats(req, res) {
  return base.wrap(res, async () => feed.libraryStats(req.user.id));
}

function libraryList(which) {
  return async function (req, res) {
    return base.wrap(res, async () => feed.libraryList(req.user.id, which));
  };
}

async function storyDetail(req, res) {
  return base.wrap(res, async () => feed.storyDetail(req.valid.params.id, req.user && req.user.id));
}

async function libraryAdd(req, res) {
  return base.wrap(res, async () => {
    const out = await feed.libraryAdd({ userId: req.user.id, storyId: req.valid.body.storyId, list: req.valid.body.list });
    res.status(201);
    return out;
  });
}

async function libraryRemove(req, res) {
  return base.wrap(res, async () => feed.libraryRemove({
    userId: req.user.id, storyId: req.valid.params.storyId, list: req.valid.query.list,
  }));
}

async function libraryMove(req, res) {
  return base.wrap(res, async () => feed.libraryMove({
    userId: req.user.id, storyId: req.valid.params.storyId,
    from: req.valid.body.from, to: req.valid.body.to,
  }));
}

async function libraryClearHistory(req, res) {
  return base.wrap(res, async () => feed.libraryClearHistory({ userId: req.user.id }));
}

module.exports = { home, discover, discoverStories, libraryStats, libraryList, storyDetail, libraryAdd, libraryRemove, libraryMove, libraryClearHistory };
