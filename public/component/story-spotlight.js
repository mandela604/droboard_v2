/* ═══════════════════════════════════════════════════════════════
   STORY SPOTLIGHT — self-contained featured-story section.
   Drop it in anywhere with a mount element and call:

     StorySpotlight.render(el, items, { flip: false, emptyText: '…' });

   Layout: one featured book (cover + title + preview + author chip),
   then up to four small cards below. { flip: true } mirrors the hero
   (text left, cover right) — used by Editor's Picks.

   Item shape is the normal Discover card shape:
     { id, title, img/cover, author ('@handle'), authorName, preview }
   Links are plain anchors (bridge / profile), so no host wiring is
   needed beyond passing the items. CSS is injected once.
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.StorySpotlight) return;

  const CSS = `
.sspot{padding:0 8px;margin-bottom:6px}
.sspot-grid .dc-scard{flex:none;width:100%;min-width:0}
.sspot-grid .dc-scard-cover{aspect-ratio:110/148}
.sspot-grid .dc-scard-cover img{width:100%;height:100%;object-fit:cover;display:block}
.sspot-hero{display:flex;gap:14px;align-items:flex-start}
.sspot-hero.flip{flex-direction:row-reverse}
.sspot-hero-cover{flex:0 0 108px;width:108px;aspect-ratio:110/148;border-radius:10px;overflow:hidden;background:#e8e8ed;box-shadow:0 2px 10px rgba(0,0,0,.12);display:block}
.sspot-hero-cover img{width:100%;height:100%;object-fit:cover;display:block}
.sspot-ph{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-weight:800;color:#b9b9c4;background:#ececf1}
.sspot-hero.ph .sspot-ph{font-size:26px}
[data-theme="dark"] .sspot-ph{background:#1a1a24;color:#6d6d7d}
.sspot-body{flex:1;min-width:0;padding-top:4px}
.sspot-title{display:block;font-size:16px;font-weight:800;line-height:1.3;color:var(--tx-high);text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sspot-preview{font-size:12px;line-height:1.5;color:var(--tx-muted);margin-top:7px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.sspot-author{display:inline-flex;align-items:center;gap:4px;margin-top:8px;padding:3px 8px;border-radius:999px;background:var(--l2);border:1px solid var(--bd);color:var(--tx-high);font-size:10px;font-weight:600;text-decoration:none;max-width:100%}
.sspot-author span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sspot-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:16px}
.sspot-mini{display:block;text-decoration:none;color:inherit;min-width:0}
.sspot-mini-cover{width:100%;aspect-ratio:110/148;border-radius:8px;overflow:hidden;background:#e8e8ed;box-shadow:0 2px 8px rgba(0,0,0,.08)}
.sspot-mini-cover img{width:100%;height:100%;object-fit:cover;display:block}
.sspot-mini.ph .sspot-ph{font-size:18px}
.sspot-mini-title{display:block;font-size:11px;font-weight:700;line-height:1.35;color:var(--tx-high);margin-top:6px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.7em}
.sspot-empty{display:flex;align-items:center;gap:8px;padding:14px 4px;color:var(--tx-muted);font-size:12.5px;font-weight:500}
@media (max-width:360px){.sspot-hero-cover{flex-basis:92px;width:92px}.sspot-grid{gap:8px}}
`;

  function injectStyles() {
    if (document.getElementById('sspot-style')) return;
    const s = document.createElement('style');
    s.id = 'sspot-style';
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function storyHref(s) {
    if (window.DiscoverCard && window.DiscoverCard.storyHref) return window.DiscoverCard.storyHref(s);
    const id = s.id || String(s.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    return 'bridge.html?id=' + encodeURIComponent(id);
  }

  function profileHref(s) {
    const handle = String((s && s.author) || '').replace(/^@/, '').trim();
    if (!handle) return '';
    if (handle.toLowerCase() === 'droboard') return 'droboard-page.html';
    return 'profile.html?u=' + encodeURIComponent(handle);
  }

  function initials(title) {
    return String(title || '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean)
      .slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('') || '?';
  }

  function coverHtml(s, hero) {
    const src = s.img || s.cover || '';
    if (src) return '<img src="' + esc(src) + '" alt="" loading="lazy"/>';
    return '<span class="sspot-ph">' + esc(initials(s.title)) + '</span>';
  }

  function heroHtml(s, flip) {
    const href = storyHref(s);
    // Every other Discover row credits the author by @username (scard,
    // listItem, hero slider) — the spotlight hero does the same, so one
    // section never mixes "Real Name" up top with "@handle" below. A valid
    // full name is only a fallback when no handle came through.
    const cleanName = String(s.authorName || '').trim();
    const handle = String(s.author || '').replace(/^@/, '').trim();
    const authorName = (handle ? '@' + handle : '') || (/\p{L}/u.test(cleanName) ? cleanName : '');
    const pHref = profileHref(s);
    const chip = authorName
      ? (pHref
        ? '<a class="sspot-author" href="' + esc(pHref) + '"><span>' + esc(authorName) + '</span></a>'
        : '<span class="sspot-author"><span>' + esc(authorName) + '</span></span>')
      : '';
    return '<div class="sspot-hero' + (flip ? ' flip' : '') + (s.img || s.cover ? '' : ' ph') + '">'
      + '<a class="sspot-hero-cover" href="' + esc(href) + '">' + coverHtml(s, true) + '</a>'
      + '<div class="sspot-body">'
      +   '<a class="sspot-title" href="' + esc(href) + '">' + esc(s.title || '') + '</a>'
      +   (s.preview ? '<div class="sspot-preview">' + esc(s.preview) + '</div>' : '')
      +   chip
      + '</div></div>';
  }

  function miniHtml(s) {
    // The four below the hero are ordinary Discover cards — same renderer,
    // same look as every other row. Only the hero is spotlight-styled.
    if (window.DiscoverCard && typeof window.DiscoverCard.scard === 'function') {
      try { return window.DiscoverCard.scard(s); } catch (e) { /* fall through */ }
    }
    const href = storyHref(s);
    return '<a class="sspot-mini' + (s.img || s.cover ? '' : ' ph') + '" href="' + esc(href) + '">'
      + '<span class="sspot-mini-cover">' + coverHtml(s, false) + '</span>'
      + '<span class="sspot-mini-title">' + esc(s.title || '') + '</span>'
      + '</a>';
  }

  function render(el, items, opts) {
    if (!el) return null;
    injectStyles();
    const o = opts || {};
    const list = Array.isArray(items) ? items.filter(s => s && (s.id || s.title)) : [];
    if (!list.length) {
      el.innerHTML = '<div class="sspot"><div class="sspot-empty"><i class="fas fa-circle-info" style="opacity:.7"></i>'
        + esc(o.emptyText || 'Nothing here yet.') + '</div></div>';
      return el;
    }
    const hero = list[0];
    const rest = list.slice(1, 5);
    el.innerHTML = '<div class="sspot">'
      + heroHtml(hero, !!o.flip)
      + (rest.length ? '<div class="sspot-grid">' + rest.map(miniHtml).join('') + '</div>' : '')
      + '</div>';
    return el;
  }

  /* Marker form: <div data-story-spotlight data-spotlight-flip="1"></div>
     The host page sets el.__spotItems (and optional __spotOpts), then calls
     StorySpotlight.scan() — or render() directly. Unfilled markers stay empty. */
  function mount(el, items, opts) { return render(el, items, opts); }
  function scan(root) {
    const scope = root || document;
    const nodes = scope.querySelectorAll ? scope.querySelectorAll('[data-story-spotlight]') : [];
    Array.prototype.forEach.call(nodes, function (el) {
      if (el.__spotItems) render(el, el.__spotItems, el.__spotOpts || { flip: el.dataset.spotlightFlip === '1' });
    });
  }

  window.StorySpotlight = { render, mount, scan, heroHtml, miniHtml };
})();
