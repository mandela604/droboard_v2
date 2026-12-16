/* ═══════════════════════════════════════════════════════════════
   TREND PODIUM — ranked Top 3 for the Trending row.

   Drop it in with a mount element and call:

     TrendPodium.render(el, items);

   Layout: #2 | #1 (raised) | #3, bottoms aligned so the first place
   cover rises above the rest. Liquid-glass ghost numerals sit behind
   each title. Returns null when there are fewer than 3 items so the
   host can fall back to the ordinary Discover row.

   Item shape = the normal Discover card shape:
     { id, title, img/cover, author ('@handle'), reads }
   Self-contained CSS, prefixed (tp-), injected once.
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.TrendPodium) return;

  const CSS = `
.tp{display:flex;align-items:flex-end;gap:8px;padding:10px 8px 6px}
.tp-item{flex:1;min-width:0;display:flex;flex-direction:column}
.tp-item.tp-first{flex:1.22}
.tp-figure{position:relative}
.tp-cover{position:relative;z-index:1;display:block;width:100%;aspect-ratio:110/148;border-radius:8px;overflow:hidden;background:#e8e8ed;box-shadow:0 2px 8px rgba(0,0,0,.08)}
.tp-first .tp-cover{border-radius:10px;box-shadow:0 6px 18px rgba(0,0,0,.16)}
.tp-cover img{width:100%;height:100%;object-fit:cover;display:block}
.tp-ph{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-weight:800;color:#b9b9c4;background:#ececf1}
[data-theme="dark"] .tp-cover{background:#1a1a24}
[data-theme="dark"] .tp-ph{background:#1a1a24;color:#6d6d7d}
.tp-num{position:absolute;left:50%;bottom:-28px;transform:translateX(-50%);z-index:0;font-size:44px;font-weight:900;line-height:1;letter-spacing:-3px;color:transparent;-webkit-text-stroke:1.5px rgba(0,0,0,.13);font-family:Inter,system-ui,sans-serif;pointer-events:none}
.tp-first .tp-num{font-size:54px;bottom:-32px;-webkit-text-stroke-color:rgba(255,45,85,.38)}
[data-theme="dark"] .tp-num{-webkit-text-stroke-color:rgba(255,255,255,.16)}
[data-theme="dark"] .tp-first .tp-num{-webkit-text-stroke-color:rgba(255,45,85,.5)}
.tp-flame{position:absolute;top:6px;left:6px;z-index:2;display:inline-flex;align-items:center;gap:3px;background:#ff2d55;color:#fff;font-size:8px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;padding:3px 6px;border-radius:5px;line-height:1}
.tp-title{position:relative;z-index:2;margin-top:9px;font-size:10.5px;font-weight:700;line-height:1.3;color:var(--text,#111);text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em}
.tp-first .tp-title{font-size:11.5px}
.tp-author{position:relative;z-index:2;margin-top:2px;font-size:9.5px;font-weight:600;color:#8e8e93;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tp-reads{position:relative;z-index:2;margin-top:2px;font-size:9px;font-weight:800;color:#ff2d55;display:flex;align-items:center;gap:3px}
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

  function itemHtml(s, rank) {
    const href = storyHref(s);
    const handle = String(s.author || '').replace(/^@/, '').trim();
    const pHref = profileHref(handle);
    const first = rank === 1;
    const author = handle
      ? (pHref
        ? '<a class="tp-author" href="' + esc(pHref) + '">@' + esc(handle) + '</a>'
        : '<span class="tp-author">@' + esc(handle) + '</span>')
      : '';
    return '<div class="tp-item' + (first ? ' tp-first' : '') + '">'
      + '<div class="tp-figure">'
      +   '<a class="tp-cover" href="' + esc(href) + '">' + coverHtml(s)
      +     (first ? '<span class="tp-flame"><i class="fas fa-crown"></i> #1</span>' : '')
      +   '</a>'
      +   '<span class="tp-num" aria-hidden="true">' + rank + '</span>'
      + '</div>'
      + '<a class="tp-title" href="' + esc(href) + '">' + esc(s.title || '') + '</a>'
      + author
      + '<div class="tp-reads"><i class="fas fa-fire"></i> ' + fmtN(s.reads) + '</div>'
      + '</div>';
  }

  function render(el, items) {
    if (!el) return null;
    const list = (Array.isArray(items) ? items : [])
      .filter(s => s && (s.id || s.title)).slice(0, 3);
    if (list.length < 3) return null; // host falls back to the normal row
    injectStyles();
    // Display order puts second place left and third right, first in the middle.
    el.innerHTML = '<div class="tp">' + [1, 0, 2].map(i => itemHtml(list[i], i + 1)).join('') + '</div>';
    return el;
  }

  window.TrendPodium = { render };
})();
