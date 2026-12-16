/* ═══════════════════════════════════════════════════════════════
   TREND PODIUM — ranked Top 3, paged through the trending list.

   Drop it in with a mount element and call:

     TrendPodium.render(el, items);   // items = trending, rank order

   Pages of three: 1-3, 4-6, 7-9, 10-12. Every card keeps its TRUE
   rank chip; the crown badge only ever marks #1. The middle card of
   each page is the highest rank of that page and sits raised. Pages
   auto-advance every 5s; a tap (dot or card) stops the rotation so
   the reader keeps control. Returns null with fewer than 3 items so
   the host falls back to the ordinary Discover row.

   Item shape = the normal Discover card shape:
     { id, title, img/cover, author ('@handle'), reads }
   Self-contained CSS, prefixed (tp-), injected once.
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.TrendPodium) return;

  const PAGE_MS = 6000;      // auto-advance cadence
  const RESUME_MS = 15000;   // after a tap, rotation resumes once the reader lets go

  const CSS = `
.tp-wrap{padding-bottom:2px}
.tp-viewport{overflow:hidden}
.tp-track{display:flex;transition:transform .45s cubic-bezier(.4,0,.2,1)}
.tp-page{flex:0 0 100%;min-width:0}
.tp{display:flex;align-items:flex-end;gap:8px;padding:10px 8px 6px}
.tp-item{flex:1;min-width:0;display:flex;flex-direction:column;text-align:center}
.tp-item.tp-first{flex:1.22}
.tp-figure{position:relative}
.tp-cover{position:relative;z-index:1;display:block;width:100%;aspect-ratio:110/148;border-radius:8px;overflow:hidden;background:#e8e8ed;box-shadow:0 2px 8px rgba(0,0,0,.08)}
.tp-first .tp-cover{border-radius:10px;box-shadow:0 6px 18px rgba(0,0,0,.16)}
.tp-cover img{width:100%;height:100%;object-fit:cover;display:block}
.tp-ph{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-weight:800;color:#b9b9c4;background:#ececf1}
[data-theme="dark"] .tp-cover{background:#1a1a24}
[data-theme="dark"] .tp-ph{background:#1a1a24;color:#6d6d7d}
.tp-flame{position:absolute;top:6px;left:6px;z-index:2;display:inline-flex;align-items:center;gap:3px;background:#fff;color:#111;font-size:8px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;padding:3px 6px;border-radius:5px;line-height:1;box-shadow:0 2px 6px rgba(0,0,0,.18)}
.tp-flame-1{background:#ff2d55;color:#fff}
.tp-title{position:relative;z-index:2;margin-top:9px;font-size:10.5px;font-weight:700;line-height:1.3;color:var(--text,#111);text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em}
.tp-first .tp-title{font-size:11.5px}
.tp-author{position:relative;z-index:2;display:block;margin-top:2px;font-size:9.5px;font-weight:600;color:#8e8e93;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tp-reads{position:relative;z-index:2;margin-top:2px;font-size:9px;font-weight:800;color:#ff2d55;display:flex;align-items:center;justify-content:center;gap:3px}
.tp-dots{display:flex;justify-content:center;gap:5px;padding:2px 0 8px}
.tp-dot{width:5px;height:5px;border-radius:50%;background:#d1d1d6;border:0;padding:0;transition:width .3s ease,background .3s ease,border-radius .3s ease}
.tp-dot.on{width:14px;border-radius:3px;background:#ff2d55}
[data-theme="dark"] .tp-dot{background:#3a3a44}
[data-theme="dark"] .tp-dot.on{background:#ff2d55}
.tp-pair{justify-content:center}
.tp-pair .tp-item{max-width:calc(50% - 4px)}
@media (prefers-reduced-motion:reduce){.tp-track{transition:none}}
`;

  function injectStyles() {
    if (document.getElementById('tp-style')) return;
    const s = document.createElement('style');
    s.id = 'tp-style';
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtN(n) {
    n = +n || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n);
  }

  function storyHref(s) {
    if (window.DiscoverCard && window.DiscoverCard.storyHref) return window.DiscoverCard.storyHref(s);
    const id = s.id || String(s.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    return 'bridge.html?id=' + encodeURIComponent(id);
  }

  function profileHref(handle) {
    if (!handle) return '';
    if (handle.toLowerCase() === 'droboard') return 'droboard-page.html';
    return 'profile.html?u=' + encodeURIComponent(handle);
  }

  function initials(title) {
    return String(title || '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean)
      .slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('') || '?';
  }

  function coverHtml(s) {
    const src = s.img || s.cover || '';
    return src
      ? '<img src="' + esc(src) + '" alt="" loading="lazy"/>'
      : '<span class="tp-ph">' + esc(initials(s.title)) + '</span>';
  }

  function itemHtml(s, rank, raised) {
    const href = storyHref(s);
    const handle = String(s.author || '').replace(/^@/, '').trim();
    const pHref = profileHref(handle);
    const top = rank === 1;
    const author = handle
      ? (pHref
        ? '<a class="tp-author" href="' + esc(pHref) + '">@' + esc(handle) + '</a>'
        : '<span class="tp-author">@' + esc(handle) + '</span>')
      : '';
    return '<div class="tp-item' + (raised ? ' tp-first' : '') + '">'
      + '<div class="tp-figure">'
      +   '<a class="tp-cover" href="' + esc(href) + '">' + coverHtml(s)
      +     '<span class="tp-flame' + (top ? ' tp-flame-1' : '') + '"><i class="fas fa-crown"></i> ' + rank + '</span>'
      +   '</a>'
      + '</div>'
      + '<a class="tp-title" href="' + esc(href) + '">' + esc(s.title || '') + '</a>'
      + author
      + '<div class="tp-reads"><i class="fas fa-fire"></i> ' + fmtN(s.reads) + '</div>'
      + '</div>';
  }

  function placeholder(first) {
    return '<div class="tp-item' + (first ? ' tp-first' : '') + '" style="visibility:hidden"></div>';
  }

  function render(el, items) {
    if (!el) return null;
    const list = (Array.isArray(items) ? items : [])
      .filter(s => s && (s.id || s.title)).slice(0, 12);
    if (list.length < 3) return null; // host falls back to the normal row
    injectStyles();
    if (el.__tpTimer) { clearInterval(el.__tpTimer); el.__tpTimer = null; }
    if (el.__tpResume) { clearTimeout(el.__tpResume); el.__tpResume = null; }

    // Rank first, then chunk into pages of three. A leftover single card is
    // balanced into a pair (2+2) so the last slide never shows one lonely card.
    const entries = list.map((s, i) => ({ s, rank: i + 1 }));
    const pages = [];
    for (let i = 0; i < entries.length; i += 3) pages.push(entries.slice(i, i + 3));
    if (pages.length > 1 && pages[pages.length - 1].length === 1) {
      const last = pages.pop();
      const prev = pages.pop();
      const merged = prev.concat(last);
      pages.push(merged.slice(0, 2), merged.slice(2));
    }

    const pagesHtml = pages.map(page => {
      if (page.length === 2) {
        return '<div class="tp-page"><div class="tp tp-pair">'
          + page.map(e => itemHtml(e.s, e.rank, false)).join('')
          + '</div></div>';
      }
      // Middle slot = highest rank of the page; ranks are global and true.
      const slots = [page[1], page[0], page[2]];
      const cards = slots.map((e, si) => e ? itemHtml(e.s, e.rank, si === 1) : placeholder(si === 1)).join('');
      return '<div class="tp-page"><div class="tp">' + cards + '</div></div>';
    }).join('');

    const dots = pages.length > 1
      ? '<div class="tp-dots">' + pages.map((_, i) =>
          '<button class="tp-dot' + (i === 0 ? ' on' : '') + '" data-tp-dot="' + i + '" aria-label="Page ' + (i + 1) + '"></button>').join('') + '</div>'
      : '';

    el.innerHTML = '<div class="tp-wrap"><div class="tp-viewport"><div class="tp-track">' + pagesHtml + '</div></div>' + dots + '</div>';

    const track = el.querySelector('.tp-track');
    const dotEls = Array.prototype.slice.call(el.querySelectorAll('.tp-dot'));
    let idx = 0;
    const go = function (i) {
      idx = ((i % pages.length) + pages.length) % pages.length;
      track.style.transform = 'translateX(-' + (idx * 100) + '%)';
      dotEls.forEach((d, j) => d.classList.toggle('on', j === idx));
    };

    // Auto-advance only when there is more than one page and motion is OK.
    // A tap pauses it; rotation resumes by itself after RESUME_MS.
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = function () {
      if (el.__tpTimer || pages.length < 2 || reduce) return;
      el.__tpTimer = setInterval(function () { if (!document.hidden) go(idx + 1); }, PAGE_MS);
    };
    const pause = function () {
      if (el.__tpTimer) { clearInterval(el.__tpTimer); el.__tpTimer = null; }
      if (el.__tpResume) clearTimeout(el.__tpResume);
      el.__tpResume = setTimeout(function () { el.__tpResume = null; start(); }, RESUME_MS);
    };
    start();
    // A tap anywhere means the reader is in control for a while.
    el.querySelector('.tp-wrap').addEventListener('pointerdown', pause);
    dotEls.forEach(d => d.addEventListener('click', function () { pause(); go(+d.dataset.tpDot); }));
    return el;
  }

  window.TrendPodium = { render };
})();
