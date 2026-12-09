/**
 * reactors-sheet.js — Droboard reusable "who reacted" sheet
 * ─────────────────────────────────────────────────────────
 * Open from anywhere a reaction summary is shown:
 *
 *   DroboardReactorsSheet.open({ targetType: 'post', targetId: '…' });
 *
 * Reads GET /api/reactions?targetType=…&targetId=… and renders a bottom
 * sheet grouped by reaction (❤️ Love 4, 😂 Laughing 2, …). Each row links to
 * the person's profile. Guests can open it — reaction lists are public.
 *
 * reaction-picker.js lazy-loads this file the first time someone taps the
 * overlapping emoji badges, so pages only need their existing picker script.
 */
(function () {
  'use strict';
  if (window.__droboardReactorsSheet) return;
  window.__droboardReactorsSheet = true;

  var RX = {
    love: { emoji: '❤️', label: 'Love' },
    crying: { emoji: '😭', label: 'Crying' },
    angry: { emoji: '😡', label: 'Angry' },
    shocked: { emoji: '😱', label: 'Shocked' },
    broken: { emoji: '💔', label: 'Heartbroken' },
    emotional: { emoji: '🥹', label: 'Emotional' },
    savage: { emoji: '🔥', label: 'Savage' },
    sus: { emoji: '👀', label: 'Suspicious' },
    twist: { emoji: '🫢', label: 'Plot Twist' },
    laughing: { emoji: '😂', label: 'Laughing' },
  };

  var CSS = [
    '.rxs-overlay{position:fixed;inset:0;z-index:12000;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;animation:rxsFade .18s ease}',
    '@keyframes rxsFade{from{opacity:0}to{opacity:1}}',
    '.rxs-sheet{width:100%;max-width:480px;max-height:78vh;background:var(--card,#fff);color:var(--tx-body,#3a3a3a);border-radius:20px 20px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.25);display:flex;flex-direction:column;overflow:hidden;animation:rxsUp .22s cubic-bezier(.22,.9,.3,1);padding-bottom:env(safe-area-inset-bottom,0px)}',
    '@keyframes rxsUp{from{transform:translateY(100%)}to{transform:translateY(0)}}',
    '.rxs-grab{width:38px;height:4px;border-radius:4px;background:var(--bd,rgba(0,0,0,.18));margin:9px auto 0;flex-shrink:0}',
    '.rxs-head{display:flex;align-items:center;gap:10px;padding:12px 16px 10px;border-bottom:1px solid var(--bd2,rgba(0,0,0,.06));flex-shrink:0}',
    '.rxs-title{flex:1;font-size:15px;font-weight:800;color:var(--tx-high,#161616);font-family:var(--font-ui,system-ui,sans-serif)}',
    '.rxs-total{font-size:11px;font-weight:700;color:var(--tx-muted,#666);background:var(--l2,#f1f1f1);border-radius:20px;padding:3px 9px}',
    '.rxs-close{width:32px;height:32px;border-radius:50%;border:none;background:var(--l2,#f1f1f1);color:var(--tx-muted,#666);font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0}',
    '.rxs-close:active{transform:scale(.92)}',
    '.rxs-body{overflow-y:auto;overscroll-behavior:contain;padding:6px 0 12px;min-height:80px;-webkit-overflow-scrolling:touch}',
    '.rxs-group{padding-top:6px}',
    '.rxs-group-h{display:flex;align-items:center;gap:7px;padding:8px 16px 4px;position:sticky;top:0;background:var(--card,#fff);z-index:1}',
    '.rxs-group-e{font-size:16px;line-height:1}',
    '.rxs-group-l{font-size:12px;font-weight:800;color:var(--tx-high,#161616);text-transform:capitalize}',
    '.rxs-group-c{margin-left:auto;font-size:10.5px;font-weight:800;color:var(--tx-muted,#666);background:var(--l2,#f1f1f1);border-radius:20px;padding:1px 7px}',
    '.rxs-person{display:flex;align-items:center;gap:11px;padding:8px 16px;text-decoration:none;color:inherit;cursor:pointer}',
    '.rxs-person:active{background:var(--l2,#f1f1f1)}',
    '[data-theme="dark"] .rxs-person:active{background:rgba(255,255,255,.06)}',
    '.rxs-av{width:40px;height:40px;border-radius:50%;object-fit:cover;flex-shrink:0;background:var(--l2,#f1f1f1)}',
    '.rxs-av-i{display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:800;color:var(--tx-muted,#666)}',
    '.rxs-meta{flex:1;min-width:0}',
    '.rxs-name{font-size:13px;font-weight:700;color:var(--tx-high,#161616);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.rxs-handle{font-size:11px;color:var(--tx-muted,#666);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.rxs-rx{font-size:16px;flex-shrink:0}',
    '.rxs-empty{padding:36px 22px;text-align:center;color:var(--tx-muted,#666);font-size:12.5px;line-height:1.5}',
    '.rxs-empty i{display:block;font-size:24px;opacity:.45;margin-bottom:9px}',
    '.rxs-error{padding:30px 22px;text-align:center;font-size:12.5px;color:var(--tx-muted,#666)}',
    '.rxs-retry{display:inline-flex;margin-top:12px;padding:9px 18px;border-radius:20px;border:none;background:var(--acc,#ff0050);color:#fff;font-size:12px;font-weight:800;cursor:pointer;font-family:inherit}',
    '.rxs-skel{display:flex;align-items:center;gap:11px;padding:9px 16px}',
    '.rxs-skel .a{width:40px;height:40px;border-radius:50%;background:var(--l2,#f1f1f1);flex-shrink:0;animation:rxsPulse 1.1s ease-in-out infinite}',
    '.rxs-skel .b{flex:1;height:10px;border-radius:6px;background:var(--l2,#f1f1f1);animation:rxsPulse 1.1s ease-in-out infinite}',
    '.rxs-skel .c{width:26px;height:10px;border-radius:6px;background:var(--l2,#f1f1f1);animation:rxsPulse 1.1s ease-in-out infinite}',
    '@keyframes rxsPulse{0%,100%{opacity:.55}50%{opacity:1}}',
    '@media (min-width:481px){.rxs-overlay{align-items:center}.rxs-sheet{border-radius:20px;max-height:70vh;animation:rxsPop .2s ease}@keyframes rxsPop{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}}',
  ].join('\n');

  function ensureStyle() {
    if (document.getElementById('rxs-style')) return;
    var s = document.createElement('style');
    s.id = 'rxs-style';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function fmt(n) {
    n = Number(n) || 0;
    return n >= 1000 ? (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'k' : String(n);
  }
  function profileHref(handle) {
    var h = String(handle || '').replace(/^@/, '');
    if (!h) return '';
    if (h.toLowerCase() === 'droboard') return '/Pages/droboard-page.html';
    return '/Pages/profile.html?u=' + encodeURIComponent(h);
  }
  function rxOf(rid) {
    return RX[rid] || { emoji: '🙂', label: 'Reaction' };
  }

  var _overlay = null;
  var _prevOverflow = '';
  var _onKey = null;
  var _seq = 0;

  function close() {
    if (!_overlay) return;
    _seq++; // invalidate any in-flight request render
    try { if (_onKey) document.removeEventListener('keydown', _onKey); } catch (e) {}
    _onKey = null;
    try { _overlay.remove(); } catch (e) {}
    _overlay = null;
    document.body.style.overflow = _prevOverflow;
  }

  function personRow(p) {
    var r = rxOf(p.rid);
    var href = profileHref(p.handle);
    var name = p.name || p.fullName || p.handle || 'Member';
    var handle = p.handle ? '@' + String(p.handle).replace(/^@/, '') : '';
    var av = p.avatar
      ? '<img class="rxs-av" src="' + esc(p.avatar) + '" alt="" loading="lazy"/>'
      : '<span class="rxs-av rxs-av-i">' + esc(String(name).charAt(0).toUpperCase()) + '</span>';
    var inner = av +
      '<span class="rxs-meta"><span class="rxs-name">' + esc(name) + '</span>' +
      '<span class="rxs-handle">' + esc(handle) + '</span></span>' +
      '<span class="rxs-rx" title="' + esc(r.label) + '">' + r.emoji + '</span>';
    if (!href) return '<div class="rxs-person">' + inner + '</div>';
    return '<a class="rxs-person" href="' + esc(href) + '">' + inner + '</a>';
  }

  function renderBody(data) {
    var counts = data.counts || {};
    var items = data.items || [];
    var byRid = {};
    items.forEach(function (p) { (byRid[p.rid] = byRid[p.rid] || []).push(p); });

    var rids = Object.keys(counts).filter(function (rid) { return counts[rid] > 0; });
    // Rids that somehow have rows but no count still get a section.
    Object.keys(byRid).forEach(function (rid) { if (rids.indexOf(rid) === -1) rids.push(rid); });
    rids.sort(function (a, b) { return (counts[b] || 0) - (counts[a] || 0); });

    if (!rids.length && !items.length) {
      return '<div class="rxs-empty"><i class="far fa-face-smile"></i>No reactions yet.</div>';
    }

    var html = rids.map(function (rid) {
      var r = rxOf(rid);
      var rows = byRid[rid] || [];
      var count = counts[rid] || rows.length;
      return '<div class="rxs-group">' +
        '<div class="rxs-group-h"><span class="rxs-group-e">' + r.emoji + '</span>' +
        '<span class="rxs-group-l">' + esc(r.label) + '</span>' +
        '<span class="rxs-group-c">' + fmt(count) + '</span></div>' +
        rows.map(personRow).join('') +
        '</div>';
    }).join('');

    if (data.hasMore) {
      html += '<div class="rxs-empty" style="padding:14px 22px 6px;font-size:11.5px">Showing the first ' +
        fmt(items.length) + ' of ' + fmt(data.total) + ' reactions.</div>';
    }
    return html;
  }

  function paint(bodyEl, html) {
    if (!bodyEl) return;
    bodyEl.innerHTML = html;
  }

  function skeleton() {
    var rows = '';
    for (var i = 0; i < 6; i++) rows += '<div class="rxs-skel"><span class="a"></span><span class="b"></span><span class="c"></span></div>';
    return rows;
  }

  function load(opts, bodyEl, totalEl) {
    var my = ++_seq;
    paint(bodyEl, skeleton());
    var url = '/api/reactions?targetType=' + encodeURIComponent(opts.targetType) +
      '&targetId=' + encodeURIComponent(opts.targetId) + '&limit=100';

    function fail() {
      if (my !== _seq) return;
      paint(bodyEl, '<div class="rxs-error">Could not load reactions.<br/>Check your connection and try again.' +
        '<br/><button type="button" class="rxs-retry" id="rxsRetry">Retry</button></div>');
      var retry = bodyEl.querySelector('#rxsRetry');
      if (retry) retry.addEventListener('click', function () { load(opts, bodyEl, totalEl); });
    }

    fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('http_' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (my !== _seq) return;
        if (totalEl) totalEl.textContent = fmt((data && data.total) || 0);
        paint(bodyEl, renderBody(data || {}));
      })
      .catch(fail);
  }

  function open(opts) {
    opts = opts || {};
    var targetId = String(opts.targetId || '');
    if (!targetId) return;
    var targetType = String(opts.targetType || 'post');
    close();
    ensureStyle();

    _prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    var overlay = document.createElement('div');
    overlay.className = 'rxs-overlay';
    overlay.innerHTML =
      '<div class="rxs-sheet" role="dialog" aria-modal="true" aria-label="People who reacted">' +
        '<div class="rxs-grab"></div>' +
        '<div class="rxs-head">' +
          '<div class="rxs-title">Reactions</div>' +
          '<span class="rxs-total">0</span>' +
          '<button type="button" class="rxs-close" aria-label="Close"><i class="fas fa-xmark"></i></button>' +
        '</div>' +
        '<div class="rxs-body"></div>' +
      '</div>';

    var bodyEl = overlay.querySelector('.rxs-body');
    var totalEl = overlay.querySelector('.rxs-total');

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    overlay.querySelector('.rxs-close').addEventListener('click', close);

    _onKey = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', _onKey);

    document.body.appendChild(overlay);
    _overlay = overlay;

    load({ targetType: targetType, targetId: targetId }, bodyEl, totalEl);
  }

  window.DroboardReactorsSheet = { open: open, close: close };
})();
