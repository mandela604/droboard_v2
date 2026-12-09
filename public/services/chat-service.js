/* ═══════════════════════════════════════════════════════════════
   CHAT SERVICE
   1:1 messaging for public/Pages/chat.html.

   One render path. Every row comes from /api/messages; there is no
   local or seeded inbox. If the API fails the user sees an error
   state, never fabricated conversations.

   Shapes (backend/src/services/messages.service.js):
     thread   { id, peer:{ id, handle, name, avatar, verified, role, online },
                preview, unread, updatedAt }
     message  { id, conversationId, text, image, edited, read, senderId,
                fromRole, isMine, sender:{...}, createdAt }
   ═══════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  const API_BASE = '/api';
  const MSG = API_BASE + '/messages';
  var PAGE = 50;                         // matches the backend default page size

  /* ── Theme ── */
  var THEME_KEY = 'droboardTheme';
  function getTheme() { try { return localStorage.getItem(THEME_KEY) || 'light'; } catch (e) { return 'light'; } }
  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
  }
  setTheme(getTheme());

  /* ── Helpers ── */
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function asDate(v) { var d = v instanceof Date ? v : new Date(v); return isNaN(d.getTime()) ? new Date() : d; }
  function fmtTime(d) {
    d = asDate(d);
    var h = d.getHours(), m = d.getMinutes(), ap = h >= 12 ? 'pm' : 'am';
    h = h % 12 || 12;
    return h + ':' + (m < 10 ? '0' : '') + m + ap;
  }
  function parseOptionalDate(v) {
    if (!v) return null;
    var d = v instanceof Date ? v : new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  function fmtLastSeen(v) {
    var d = parseOptionalDate(v);
    if (!d) return '';
    var now = new Date();
    var startOfDay = function (x) { var y = new Date(x); y.setHours(0, 0, 0, 0); return y.getTime(); };
    var diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
    var when = 'at ' + fmtTime(d);
    if (diffDays === 0) return 'Last seen today ' + when;
    if (diffDays === 1) return 'Last seen yesterday ' + when;
    if (diffDays > 1 && diffDays < 7) {
      var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      return 'Last seen ' + days[d.getDay()] + ' ' + when;
    }
    return 'Last seen ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' ' + when;
  }
  function fmtShort(d) {
    d = asDate(d);
    var diff = Date.now() - d.getTime();
    if (diff < 86400000) return fmtTime(d);
    if (diff < 604800000) { var days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; return days[d.getDay()]; }
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._t); t._t = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  /* My own bubbles come from the real session — never from a fixture persona. */
  function me() {
    try {
      if (global.AuthSession && global.AuthSession.getSync) return global.AuthSession.getSync() || {};
    } catch (e) {}
    return {};
  }

  /* ── State ── */
  var THREADS = [];
  var activeThread = null;
  var pendingImage = null;      // upload-then-send: this is always a delivery URL
  var pendingImagePreview = null; // data URL, local preview only, never sent
  var longPressTimer = null;
  var ctxMsgId = null;
  var replyingTo = null;        // message ID being replied to

  function shapeThread(row) {
    return {
      id: String(row.id),
      peer: {
        id: String((row.peer || {}).id || ''), handle: (row.peer || {}).handle || '',
        name: (row.peer || {}).name || 'User', avatar: (row.peer || {}).avatar || '',
        verified: !!(row.peer || {}).verified, role: (row.peer || {}).role || 'Reader',
        online: !!(row.peer || {}).online,
        lastSeenAt: parseOptionalDate((row.peer || {}).lastSeenAt),
      },
      preview: row.preview || '', unread: row.unread || 0, updatedAt: asDate(row.updatedAt),
      status: row.status || 'open',
      messages: [], loaded: false, loading: false,
    };
  }

  function shapeMessage(m) {
    var out = {
      id: String(m.id), text: m.text || '', image: m.image || '', edited: !!m.edited,
      read: !!m.read, isMine: !!m.isMine, fromRole: m.fromRole || 'user',
      sender: m.sender || null, createdAt: asDate(m.createdAt),
    };
    if (m.quoted) out.quoted = m.quoted;
    if (m.replyTo) out.replyTo = m.replyTo;
    return out;
  }

  /* ═══════════════════════════════════
     TRANSPORT
     ═══════════════════════════════════ */
  async function req(method, path, body) {
    var res = await fetch(path, {
      method: method, credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    var json = null;
    try { json = await res.json(); } catch (e) {}
    if (!res.ok) {
      var e = new Error((json && json.error) || ('http_' + res.status));
      e.status = res.status; e.code = json && json.error;
      throw e;
    }
    return json;
  }

  async function loadThreads() {
    try {
      var j = await req('GET', MSG + '/conversations');
      THREADS = (j.items || []).map(shapeThread);
    } catch (e) {
      THREADS = [];
      renderEmpty(e.status === 401 ? 'Sign in to see your messages.' : 'Could not load your messages. Pull to try again.');
      return;
    }
    renderContacts(currentFilter());
  }

  /* ═══════════════════════════════════
     LAYER 1: CONTACTS
     ═══════════════════════════════════ */
  function currentFilter() {
    var i = document.getElementById('contactSearchInput');
    return i ? i.value : '';
  }

  function renderEmpty(msg) {
    var list = document.getElementById('contactList');
    if (list) list.innerHTML = '<div class="contact-empty"><i class="fas fa-comments"></i><p>' + esc(msg) + '</p></div>';
  }

  function renderContacts(filter) {
    var list = document.getElementById('contactList');
    if (!list) return;
    var q = (filter || '').toLowerCase();
    var items = THREADS;
    if (q) items = items.filter(function (t) {
      return t.peer.name.toLowerCase().indexOf(q) !== -1 || t.peer.role.toLowerCase().indexOf(q) !== -1 || t.peer.handle.toLowerCase().indexOf(q) !== -1;
    });
    if (!items.length) { renderEmpty(THREADS.length ? 'No conversations match.' : 'No conversations yet.'); return; }

    items.sort(function (a, b) { return b.updatedAt - a.updatedAt; });

    list.innerHTML = items.map(function (t) {
      var preview = t.preview || '';
      if (preview.length > 50) preview = preview.substring(0, 50) + '…';
      var lastSeen = t.peer.online ? '' : fmtLastSeen(t.peer.lastSeenAt);
      return '<div class="contact-item" data-cid="' + esc(t.id) + '">'
        + '<div class="contact-av-wrap">'
        +   (t.peer.avatar ? '<img class="contact-av" src="' + esc(t.peer.avatar) + '" alt=""/>' : '<div class="contact-av contact-av-initial">' + esc((t.peer.name || '?').charAt(0).toUpperCase()) + '</div>')
        +   '<div class="contact-online' + (t.peer.online ? '' : ' offline') + '" title="' + esc(t.peer.online ? 'Online' : (lastSeen || 'Offline')) + '"></div>'
        + '</div>'
        + '<div class="contact-body">'
        +   '<div class="contact-top">'
        +     '<span class="contact-name">' + esc(t.peer.name) + '</span>'
        +     (t.status === 'closed' ? '<span class="contact-closed">Closed</span>' : '')
        +     '<span class="contact-time">' + esc(fmtShort(t.updatedAt)) + '</span>'
        +   '</div>'
        +   '<div class="contact-bottom">'
        +     '<span class="contact-role">' + esc(t.peer.online ? t.peer.role : (lastSeen || 'Offline')) + '</span>'
        +     '<span class="contact-preview"> · ' + esc(preview) + '</span>'
        +     (t.unread ? '<span class="contact-badge">' + t.unread + '</span>' : '')
        +   '</div>'
        + '</div>'
        + '</div>';
    }).join('');

    list.querySelectorAll('.contact-item').forEach(function (el) {
      el.addEventListener('click', function () {
        var t = THREADS.find(function (x) { return x.id === el.getAttribute('data-cid'); });
        if (t) openThread(t);
      });
    });
  }

  /* ═══════════════════════════════════
     LAYER 2: OPEN / CLOSE
     ═══════════════════════════════════ */
  async function openThread(thread) {
    activeThread = thread;
    paintThreadHead(thread);

    document.getElementById('layer1').classList.add('pushed');
    document.getElementById('layer2').classList.add('open');

    if (!thread.loaded && !thread.loading) {
      thread.loading = true;
      document.getElementById('messagesWrap').innerHTML = '<div class="empty-chat"><i class="fas fa-circle-notch fa-spin"></i><p>Loading…</p></div>';
      try {
        var j = await req('GET', MSG + '/conversations/' + encodeURIComponent(thread.id) + '/messages?limit=' + PAGE);
        thread.messages = (j.items || []).map(shapeMessage).reverse(); // API is newest-first, the thread reads oldest-first
        if (j.status) thread.status = j.status;
        thread.loaded = true;
      } catch (e) {
        thread.loaded = false;
        document.getElementById('messagesWrap').innerHTML = '<div class="empty-chat"><i class="fas fa-triangle-exclamation"></i><p>' + esc(e.message || 'Could not load this conversation.') + '</p></div>';
      }
      thread.loading = false;
    }
    renderMessages();
    paintClosedState();

    if (thread.unread) {
      thread.unread = 0;
      renderContacts(currentFilter());
      try { await req('POST', MSG + '/conversations/' + encodeURIComponent(thread.id) + '/read'); } catch (e) {}
    }
  }

  function paintThreadHead(thread) {
    var p = thread.peer;
    var av = document.getElementById('edAv');
    if (p.avatar) { av.src = p.avatar; av.style.display = 'block'; }
    else { av.removeAttribute('src'); av.style.display = 'none'; }
    // The check mark is a fact about the peer, so it only appears when the API says so.
    document.getElementById('edName').innerHTML = esc(p.name) + (p.verified ? ' <i class="fas fa-circle-check"></i>' : '');
    var dot = document.querySelector('#edStatus .dot');
    if (dot) dot.className = 'dot' + (p.online ? '' : ' offline');
    var txt = document.getElementById('edStatusText');
    if (txt) txt.textContent = p.online ? 'Online' : (fmtLastSeen(p.lastSeenAt) || 'Offline');
  }

  function closeChat() {
    activeThread = null;
    document.getElementById('layer1').classList.remove('pushed');
    document.getElementById('layer2').classList.remove('open');
    paintClosedState();
    renderContacts(currentFilter());
  }

  /* ═══════════════════════════════════
     LAYER 2: MESSAGES
     ═══════════════════════════════════ */
  function renderMessages() {
    var wrap = document.getElementById('messagesWrap');
    if (!wrap || !activeThread) return;
    var msgs = activeThread.messages;
    if (!msgs.length) {
      wrap.innerHTML = '<div class="empty-chat"><i class="fas fa-comments"></i><p>No messages yet. Say hello!</p></div>';
      return;
    }
    var html = '', lastDate = '';
    msgs.forEach(function (m) {
      var dateStr = asDate(m.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      if (dateStr !== lastDate) { html += '<div class="date-divider">' + esc(dateStr) + '</div>'; lastDate = dateStr; }
      var mine = !!m.isMine;
      var src = mine ? me().avatar : activeThread.peer.avatar;
      var who = mine ? me().name : activeThread.peer.name;
      var av = src
        ? '<img class="msg-av" src="' + esc(src) + '" alt=""/>'
        : '<div class="msg-av msg-av-initial">' + (who ? esc(String(who).charAt(0).toUpperCase()) : '<i class="fas fa-user"></i>') + '</div>';
      var bub = '';
      if (m.quoted && typeof m.quoted === 'object') {
        var qtext = m.quoted.text || '[Image]';
        if (qtext.length > 100) qtext = qtext.substring(0, 100) + '…';
        bub += '<div class="msg-quote" data-qid="' + esc(m.quoted.id || '') + '">'
          + '<div class="msg-quote-sender">' + esc(m.quoted.sender || 'User') + '</div>'
          + (m.quoted.image ? '<div class="msg-quote-img"><i class="fas fa-image"></i></div>' : '')
          + '<div class="msg-quote-text">' + esc(qtext) + '</div>'
          + '</div>';
      }
      if (m.image) bub += '<img class="msg-img" src="' + esc(m.image) + '" alt=""/>';
      if (m.text) bub += '<span>' + esc(m.text) + '</span>';
      html += '<div class="msg-row ' + (mine ? 'out' : 'in') + '" data-mid="' + esc(m.id) + '">'
        + av
        + '<div class="msg-content"><div class="msg-bub">' + bub + '</div>'
        + '<span class="msg-time">' + esc(fmtTime(m.createdAt)) + '</span>'
        + (m.edited ? '<span class="msg-edited">edited</span>' : '')
        + '</div></div>';
    });
    wrap.innerHTML = html;
    bindLongPress();
    bindQuoteClicks();
    wrap.scrollTop = wrap.scrollHeight;
  }

  function bindQuoteClicks() {
    document.querySelectorAll('.msg-quote').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        var qid = el.getAttribute('data-qid');
        if (!qid) return;
        var row = document.querySelector('.msg-row[data-mid="' + qid + '"]');
        if (row) {
          row.style.animation = 'none';
          setTimeout(function () {
            row.style.animation = 'msgIn .3s ease';
            row.style.backgroundColor = 'rgba(255,0,80,.1)';
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(function () { row.style.backgroundColor = ''; }, 800);
          }, 10);
        } else {
          toast('Original message not found');
        }
      });
    });
  }

  /* ── Long press: edit/delete own only ── */
  function bindLongPress() {
    var rows = document.querySelectorAll('#messagesWrap .msg-row');
    rows.forEach(function (row) {
      function start() { clearTimeout(longPressTimer); longPressTimer = setTimeout(function () { openCtx(row); }, 600); }
      function cancel() { clearTimeout(longPressTimer); }
      row.addEventListener('touchstart', start, { passive: true });
      row.addEventListener('touchend', cancel);
      row.addEventListener('touchmove', cancel);
      row.addEventListener('mousedown', start);
      row.addEventListener('mouseup', cancel);
      row.addEventListener('mouseleave', cancel);
    });
  }

  function findMsg(id) {
    if (!activeThread) return null;
    for (var i = 0; i < activeThread.messages.length; i++) if (activeThread.messages[i].id === id) return activeThread.messages[i];
    return null;
  }

  function openCtx(row) {
    var msg = findMsg(row.getAttribute('data-mid'));
    if (!msg) return;
    ctxMsgId = msg.id;
    var preview = (msg.image ? '[Image] ' : '') + (msg.text || '');
    if (preview.length > 80) preview = preview.substring(0, 80) + '…';
    document.getElementById('ctxPreview').textContent = preview;
    document.getElementById('ctxEdit').style.display = msg.isMine ? 'flex' : 'none';
    document.getElementById('ctxDelete').style.display = msg.isMine ? 'flex' : 'none';
    document.getElementById('ctxOverlay').classList.add('open');
    if (navigator.vibrate) navigator.vibrate(30);
  }

  function closeCtx() {
    document.getElementById('ctxOverlay').classList.remove('open');
    ctxMsgId = null;
  }

  function showReplyPreview(mid) {
    var msg = findMsg(mid);
    if (!msg) return;
    replyingTo = mid;
    document.getElementById('replyName').textContent = msg.isMine ? 'You' : (msg.sender && msg.sender.name) || 'User';
    var text = msg.image ? '[Image]' : (msg.text || '');
    if (text.length > 60) text = text.substring(0, 60) + '…';
    document.getElementById('replyText').textContent = text;
    document.getElementById('replyPreview').classList.add('show');
    document.getElementById('composeInput').focus();
  }

  function clearReply() {
    replyingTo = null;
    document.getElementById('replyPreview').classList.remove('show');
  }

  function startEdit(mid) {
    var msg = findMsg(mid);
    var row = document.querySelector('.msg-row[data-mid="' + mid + '"]');
    if (!msg || !msg.isMine || !row) return;
    row.classList.add('editing');
    var bub = row.querySelector('.msg-bub');
    bub.innerHTML = '<div class="edit-banner"><i class="fas fa-pen"></i> Editing message</div>'
      + '<textarea class="edit-input" rows="1">' + esc(msg.text) + '</textarea>';
    var ta = bub.querySelector('.edit-input');
    ta.focus();
    ta.style.height = ta.scrollHeight + 'px';
    var settled = false;
    function save() {
      if (settled) return;
      settled = true;
      var val = ta.value.trim();
      if (!val) { doDelete(mid); return; }
      if (val === msg.text) { renderMessages(); return; }
      msg.text = val; msg.edited = true;   // the server sets edited too; this keeps the paint instant
      req('PATCH', MSG + '/' + encodeURIComponent(mid), { text: val }).catch(function (e) { toast(e.message || 'Could not edit'); loadThreads(); });
      renderMessages();
    }
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
      if (e.key === 'Escape') { settled = true; renderMessages(); }
    });
    ta.addEventListener('blur', function () { setTimeout(save, 100); });
  }

  function doDelete(mid) {
    var msg = findMsg(mid);
    if (!msg || !msg.isMine) return;
    activeThread.messages = activeThread.messages.filter(function (x) { return x.id !== mid; });
    req('DELETE', MSG + '/' + encodeURIComponent(mid)).catch(function (e) { toast(e.message || 'Could not delete'); openThread(activeThread); });
    renderMessages();
  }

  /* ── Images: upload FIRST, then send the delivery URL ──
     The backend refuses any image that is not a Cloudflare Images URL, so a
     FileReader data URL can never be sent. The data URL stays local as the
     preview only. */
  async function uploadImage(file) {
    var fd = new FormData();
    fd.append('file', file);
    var res = await fetch(API_BASE + '/uploads/image', { method: 'POST', credentials: 'include', body: fd });
    var json = null; try { json = await res.json(); } catch (e) {}
    if (!res.ok) { var e = new Error(json && json.error === 'images_not_configured' ? 'Image hosting is not configured yet' : (json && json.error) || 'upload_failed'); e.status = res.status; throw e; }
    return json.url;
  }

  function bindAttach() {
    var attachBtn = document.getElementById('attachBtn'), fileInput = document.getElementById('fileInput');
    if (!attachBtn || !fileInput) return;
    attachBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', async function (e) {
      var file = e.target.files[0];
      this.value = '';
      if (!file) return;
      pendingImagePreview = null; pendingImage = null;
      document.getElementById('imgPreviewThumb').src = '';
      document.getElementById('imgPreviewBar').classList.add('show');
      document.getElementById('imgPreviewBar').classList.add('uploading');
      var sendBtn = document.getElementById('sendBtn');
      if (sendBtn) sendBtn.disabled = true;
      try {
        pendingImage = await uploadImage(file);
        var reader = new FileReader();
        reader.onload = function (ev) {
          pendingImagePreview = ev.target.result;
          document.getElementById('imgPreviewThumb').src = pendingImagePreview;
          document.getElementById('imgPreviewBar').classList.remove('uploading');
          syncSendEnabled();
        };
        reader.readAsDataURL(file);
      } catch (err) {
        document.getElementById('imgPreviewBar').classList.remove('show');
        document.getElementById('imgPreviewBar').classList.remove('uploading');
        toast(err.status === 401 ? 'Sign in to send images' : (err.message === 'upload_failed' ? 'Upload failed, try again' : err.message));
        syncSendEnabled();
      }
    });
    document.getElementById('imgRemoveBtn').addEventListener('click', function () {
      pendingImage = null; pendingImagePreview = null;
      document.getElementById('imgPreviewBar').classList.remove('show');
      document.getElementById('imgPreviewBar').classList.remove('uploading');
      syncSendEnabled();
    });
  }

  /* ── Compose ── */
  /* A closed thread is read-only for the author: the editor decides when it
     reopens (their next message does it). */
  function isClosed() {
    return !!(activeThread && activeThread.status === 'closed');
  }
  function paintClosedState() {
    var closed = isClosed();
    var notice = document.getElementById('closedNotice');
    if (notice) notice.classList.toggle('show', closed);
    var input = document.getElementById('composeInput');
    var sendBtn = document.getElementById('sendBtn');
    var attach = document.getElementById('attachBtn');
    if (input) {
      input.disabled = closed;
      input.placeholder = closed ? 'This conversation is closed' : 'Type a message...';
    }
    if (attach) attach.disabled = closed;
    if (sendBtn) sendBtn.disabled = closed || !((input && input.value.trim()) || pendingImage);
  }
  function syncSendEnabled() {
    var input = document.getElementById('composeInput'), sendBtn = document.getElementById('sendBtn');
    if (!sendBtn) return;
    sendBtn.disabled = isClosed() || !((input && input.value.trim()) || pendingImage);
  }

  async function sendMessage() {
    var input = document.getElementById('composeInput'), sendBtn = document.getElementById('sendBtn');
    if (!activeThread) return;
    if (isClosed()) { toast('This conversation is closed — only the editor can reopen it.'); return; }
    var text = (input && input.value || '').trim();
    if (!text && !pendingImage) return;
    if (sendBtn) sendBtn.disabled = true;
    var body = {};
    if (text) body.text = text;
    if (pendingImage) body.image = pendingImage;
    if (replyingTo) body.replyTo = replyingTo;
    try {
      var row = await req('POST', MSG + '/conversations/' + encodeURIComponent(activeThread.id) + '/messages', body);
      pushLocal(shapeMessage(row));
      input.value = ''; input.style.height = 'auto';
      pendingImage = null; pendingImagePreview = null;
      document.getElementById('imgPreviewBar').classList.remove('show');
      clearReply();
      activeThread.preview = row.text || '[Image]';
      activeThread.updatedAt = asDate(row.createdAt);
      renderContacts(currentFilter());
    } catch (e) {
      toast(e.status === 401 ? 'Sign in to send messages'
        : (e.code === 'conversation_closed' ? 'This conversation is closed — only the editor can reopen it.'
        : (e.message === 'image_must_be_uploaded' ? 'Upload the image first' : e.message || 'Message not sent')));
    }
    syncSendEnabled();
  }

  function pushLocal(msg) {
    if (!activeThread) return;
    var id = msg.id || ('local_' + Date.now() + '_' + Math.floor(Math.random() * 1e4));
    var entry = {
      id: id, text: msg.text || '', image: msg.image || '', edited: !!msg.edited,
      read: true, isMine: msg.isMine !== false, fromRole: msg.fromRole || 'author',
      sender: msg.sender || null, createdAt: asDate(msg.createdAt || new Date()),
    };
    if (msg.quoted) entry.quoted = msg.quoted;
    activeThread.messages.push(entry);
    activeThread.preview = (msg.text || '[Image]').slice(0, 80);
    activeThread.updatedAt = new Date();
    renderMessages();
  }

  /* ── Realtime: the shared socket already carries message + presence ──
     theme-chrome injects socket-client AFTER this file runs, and the client
     itself waits for the CDN script plus the handshake, so the socket appears
     asynchronously. Poll for it instead of silently skipping realtime. */
  function bindSocket() {
    var socket = global.DroboardSocket;
    if (!socket || !socket.on) {
      var tries = 0;
      var timer = setInterval(function () {
        if (++tries > 100) { clearInterval(timer); return; }   // ~20s, then give up
        if (global.DroboardSocket) { clearInterval(timer); bindSocket(); }
      }, 200);
      return;
    }
    socket.on('message', function (row) {
      if (!row || !activeThread || String(row.conversationId) !== activeThread.id) return;
      if (findMsg(String(row.id))) return;                     // already painted optimistically
      pushLocal(shapeMessage(row));
      renderContacts(currentFilter());
      // It arrived while the thread is on screen, so it is read immediately.
      req('POST', MSG + '/conversations/' + encodeURIComponent(activeThread.id) + '/read').catch(function () {});
    });
    socket.on('presence', function (p) {
      if (!p || !p.userId) return;
      var hit = false;
      THREADS.forEach(function (t) {
        if (t.peer.id !== String(p.userId)) return;
        t.peer.online = !!p.online;
        var seen = parseOptionalDate(p.lastSeenAt);
        if (seen) t.peer.lastSeenAt = seen;
        else if (!p.online) t.peer.lastSeenAt = new Date();
        hit = true;
      });
      if (!hit) return;
      if (activeThread && activeThread.peer.id === String(p.userId)) paintThreadHead(activeThread);
      renderContacts(currentFilter());
    });
  }

  /* ── URL param: open a specific thread ── */
  async function checkUrlParam() {
    var cid = new URLSearchParams(location.search).get('contact');
    if (!cid) return;
    // Try to find an existing thread first
    var t = THREADS.find(function (x) {
      return x.id === cid
        || x.peer.handle === cid.replace(/^@/, '')
        || x.peer.name === cid;
    });
    if (t) { openThread(t); return; }
    // No existing thread — look up the user and start one
    try {
      // Find user by handle or id
      var userRes = await req('GET', API_BASE + '/users/' + encodeURIComponent(cid.replace(/^@/, '')));
      if (!userRes) return;
      var userId = userRes.id || (userRes.user && userRes.user.id);
      if (!userId) return;
      // Open or create conversation
      var conv = await req('POST', MSG + '/conversations', { userId: userId });
      if (!conv) return;
      // Add to threads and open
      var newThread = shapeThread(conv);
      THREADS.unshift(newThread);
      renderContacts(currentFilter());
      openThread(newThread);
    } catch (e) {
      // Could not start conversation — show contacts list anyway
      console.warn('[chat] could not start conversation with', cid, e.message);
    }
  }

  /* ── Boot ── */
  document.getElementById('backBtn').addEventListener('click', closeChat);
  document.getElementById('contactSearchInput').addEventListener('input', function () { renderContacts(this.value); });
  document.getElementById('ctxOverlay').addEventListener('click', function (e) { if (e.target === this) closeCtx(); });
  document.getElementById('ctxReply').addEventListener('click', function (e) { e.stopPropagation(); var id = ctxMsgId; closeCtx(); if (id) showReplyPreview(id); });
  document.getElementById('ctxEdit').addEventListener('click', function (e) { e.stopPropagation(); var id = ctxMsgId; closeCtx(); if (id) startEdit(id); });
  document.getElementById('ctxDelete').addEventListener('click', function (e) { e.stopPropagation(); var id = ctxMsgId; closeCtx(); if (id) doDelete(id); });
  document.getElementById('clearReplyBtn').addEventListener('click', clearReply);
  document.getElementById('sendBtn').addEventListener('click', sendMessage);
  document.getElementById('composeInput').addEventListener('input', function () {
    syncSendEnabled();
    this.style.height = 'auto';
    this.style.height = Math.min(this.scrollHeight, 120) + 'px';
  });
  document.getElementById('composeInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  bindAttach();
  bindSocket();
  if (global.AuthSession && global.AuthSession.ensureAccount) {
    global.AuthSession.ensureAccount().then(function () { if (activeThread) renderMessages(); });
  }
  loadThreads().then(checkUrlParam);

  global.ChatPage = {
    reload: loadThreads, openThread: openThread, closeChat: closeChat,
    sendMessage: sendMessage,
  };
})(window);
