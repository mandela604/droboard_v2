/**
 * component/post-card.js — Droboard Feed Post Card
 * ─────────────────────────────────────────────────
 * Purpose-built for feed.html — covers exactly the post types the feed
 * renders (post, chapter-drop, ama, quote, repost, poll, debate, review,
 * recommendation, sponsored) using the SAME field shapes feed-data.js
 * already produces. No adapter/remapping needed.
 *
 * It reuses the host page's own CSS variables (--acc, --l1, --l2, --bd,
 * --tx-high, --tx-body, --tx-muted, --gold, --green, --purple, --blue,
 * --orange, --glow-sm) so it automatically matches feed.html's light/dark
 * theme — no separate [data-theme] override block needed here.
 *
 * USAGE (in feed.html):
 *
 *   <script src="component/post-card.js"></script>
 *   ...
 *   DroboardPostCard.attach(document.getElementById('feedList'), {
 *     getReactionHTML: (post) => DroboardReactionPicker.renderTrigger(post.id, { liked: post.liked, likeCount: post.likes }),
 *     renderSponsored: (post) => DroboardAdCard.renderNative(post.ad),
  *     onAvatarClick:  (post) => openStatusViewer(post),   // avatar → status
  *     onNameClick:    (post) => openProfile(post),     // username → profile
  *     onOpenPost:     (post) => openReader(post),      // post text tap → reader
  *     onComment:      (post) => toast('💬 Opening comments…'),
 *     onShare:        (post) => openShareModal({ ... }),
 *     onSave:         (post) => { ...open save-modal or toggle local bookmark... },
 *     onDots:         (post) => toast('More options…'),
 *     onJoinAma:      (post) => toast('🎙️ Joining AMA…'),
 *     onOpenLink:     (post) => toast('📖 Opening story…'),   // chapter-drop / repost / review / recommendation tap
  *     onPollVote:     (post, i) => { post.poll.opts[i].v++; post.poll.voted = i; DroboardPostCard.update(post); },
  *     onDebateVote:   (post, side) => { ...; DroboardPostCard.update(post); },
 *   });
 *
 *   DroboardPostCard.setPosts(FEED_POSTS);   // full render
 *   DroboardPostCard.update(post);           // re-render one card in place (after a vote, a like, etc.)
 *
 * HEIGHT BUDGET (uniform cards):
 *   • Every <img> in a card is capped at 160px (object-fit:cover) — even
 *     images emitted by registered custom types with their own markup.
 *   • Every long text block (post text, heading, quote, review body, AMA
 *     meta, poll/debate question, announcement title) collapses to a fixed
 *     line budget after render; a "See more" button appears ONLY when the
 *     content actually overflows, and expands the block inline on tap.
 *   • Line budget: 3 lines (pcc-text default) — droboard-page.html raises
 *     it to 5 via #feedArea .pcc-text.clamp. Same override point for any
 *     page that wants a different budget.
 *
 * Sponsored posts (post.type === 'sponsored') are NOT rendered by this
 * component's own markup — it calls hooks.renderSponsored(post) and drops
 * the returned HTML in directly, same as feed.html's original DroboardAdCard
 * delegation. If renderSponsored isn't supplied, sponsored posts are skipped.
 */
(function () {
  'use strict';

  if (window.__droboardPostCardV2) return;
  window.__droboardPostCardV2 = true;

  // ══════════════════════════════════════════════════════════════════════
  // CSS — pcc- prefixed, reuses the host page's own CSS custom properties
  // ══════════════════════════════════════════════════════════════════════
  const CSS = `
    .pcc-post{width:100%;padding:14px 16px;border-bottom:8px solid var(--bg);background:var(--card)}
    .pcc-post:last-child{border-bottom:none}

    .pcc-head{display:flex;align-items:center;gap:10px;margin-bottom:11px}
    .pcc-avatar-wrap{position:relative;flex-shrink:0}
    .pcc-pin-badge{position:absolute;top:-3px;left:-3px;width:16px;height:16px;border-radius:50%;background:var(--gold);color:#08090c;display:flex;align-items:center;justify-content:center;font-size:8px;border:2px solid var(--card)}
    /* Verified badge — Twitter/X shape + color (#1d9bf0 scalloped seal), sitting
       in the avatar circle's bottom-right corner (not beside the name). The
       ring border matches the card background so it "cuts into" the avatar
       the same way platform verified badges do. */
    .pcc-verified-badge{position:absolute;bottom:-2px;right:-2px;width:16px;height:16px;border-radius:50%;background:var(--card);display:flex;align-items:center;justify-content:center;padding:1px;box-sizing:border-box}
    .pcc-verified-badge svg{width:100%;height:100%;display:block}
    .pcc-meta{flex:1;min-width:0}
    .pcc-name-row{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
    .pcc-name{font-size:14px;font-weight:700;color:var(--tx-high);cursor:pointer}
    .pcc-rank{font-size:9px;font-weight:800;color:var(--acc);background:rgba(255,0,80,.08);border:1px solid var(--bd-acc);padding:1px 7px;border-radius:8px;margin-left:2px}
    .pcc-time{font-size:11.5px;color:var(--tx-muted);margin-top:1px}
    .pcc-dots{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--tx-muted);cursor:pointer;flex-shrink:0;background:transparent;border:none;font-size:14px}
    .pcc-dots:active{background:rgba(127,127,127,.12)}

    .pcc-pill{display:inline-flex;align-items:center;gap:5px;font-size:10.5px;font-weight:800;letter-spacing:.01em;padding:5px 10px;border-radius:20px;margin-bottom:10px;border:1px solid}
    .pcc-pill i{font-size:10px}
    .pcc-pill-chapter{background:rgba(167,139,250,.08);color:var(--purple);border-color:rgba(167,139,250,.25)}
    .pcc-pill-ama{background:rgba(255,0,80,.08);color:var(--acc);border-color:var(--bd-acc)}
    .pcc-pill-quote{background:rgba(251,191,36,.08);color:#b57e00;border-color:rgba(251,191,36,.25)}
    .pcc-pill-repost{background:rgba(56,189,248,.08);color:#0284c7;border-color:rgba(56,189,248,.25)}
    .pcc-pill-poll{background:rgba(52,211,153,.08);color:#0d9668;border-color:rgba(52,211,153,.25)}
    .pcc-pill-debate{background:rgba(251,146,60,.08);color:#c2610a;border-color:rgba(251,146,60,.25)}
    .pcc-pill-post{background:rgba(255,0,80,.08);color:var(--acc);border-color:var(--bd-acc)}
    .pcc-pill-review{background:rgba(251,191,36,.08);color:#b57e00;border-color:rgba(251,191,36,.25)}
    .pcc-pill-recommend{background:rgba(52,211,153,.08);color:#0d9668;border-color:rgba(52,211,153,.25)}

    /* Shoutout — shared so Feed/profile/library render like the Droboard page. */
    .pcc-body{display:block}
    .drb-badge{display:inline-flex;align-items:center;gap:5px;font-size:10px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:4px 9px;border-radius:20px;margin-bottom:9px}
    .drb-badge-shout{background:rgba(251,191,36,.14);color:#b57e00;border:1px solid rgba(251,191,36,.3)}
    .drb-badge-ann{background:rgba(255,0,80,.08);color:var(--acc);border:1px solid var(--bd-acc)}
    .drb-shout-card{display:flex;align-items:center;gap:10px;border:1px solid var(--border,rgba(127,127,127,.2));border-radius:12px;padding:10px;margin-top:4px;cursor:pointer}
    .drb-shout-av{width:42px;height:42px;border-radius:50%;object-fit:cover;flex-shrink:0}
    .drb-shout-info{flex:1;min-width:0}
    .drb-shout-name{font-size:13px;font-weight:800;color:var(--tx-high)}
    .drb-shout-tag{font-size:10.5px;color:var(--tx-muted);margin-top:1px}
    .drb-shout-follow{border:1px solid var(--acc);background:var(--acc);color:#fff;border-radius:18px;padding:6px 12px;font-size:10.5px;font-weight:800;cursor:pointer;font-family:inherit;flex-shrink:0}
    .drb-shout-follow.ing{background:transparent;color:var(--tx-muted);border-color:var(--border)}

    .pcc-heading{font-size:15px;font-weight:700;color:var(--tx-high);line-height:1.35;margin-bottom:6px}
    .pcc-text{font-size:14px;line-height:1.55;margin-bottom:11px;color:var(--tx-body);white-space:pre-line}
    .pcc-text[data-pcc-openpost],.pcc-quote-text[data-pcc-openpost]{cursor:pointer}
    .pcc-text.clamp{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;white-space:normal}
    .pcc-readmore{font-size:13px;font-weight:700;color:var(--acc);cursor:pointer;margin:-6px 0 11px;display:inline-block;background:none;border:none;padding:0;font-family:inherit}
    .pcc-image{width:100%;border-radius:12px;margin-bottom:11px;max-height:160px;object-fit:cover;border:1px solid var(--bd);display:block;cursor:pointer}
    /* ── Truncation pass (see _applyTruncation) — the fixed line budget for
       EVERY long text block in a card. Short content is never clamped;
       overflowing content collapses and gets an injected "See more". ── */
    .pcc-heading.clamp,.pcc-quote-text.clamp,.pcc-review-body.clamp,.pcc-ama-meta.clamp,.pcc-ama-title.clamp,.pcc-eng-q.clamp,.dpc-title.clamp{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;white-space:normal}
    .pcc-heading.clamp{-webkit-line-clamp:2}
    .pcc-quote-text.clamp{-webkit-line-clamp:4}
    .pcc-review-body.clamp{-webkit-line-clamp:5}
    .pcc-ama-meta.clamp{-webkit-line-clamp:3}
    .pcc-ama-title.clamp{-webkit-line-clamp:2}
    .pcc-eng-q.clamp{-webkit-line-clamp:4}
    .dpc-title.clamp{-webkit-line-clamp:2}
    .pcc-quote .pcc-readmore{margin-left:8px}
    /* Safety net: no <img> inside a card may ever exceed the 160px image
       budget — even when a custom/registered type renders its own image
       markup without the pcc-image class (tall-image card blowup fix). */
    .pcc-post img{max-height:160px;object-fit:cover}
    /* Announcement title (droboard-page registered type) */
    .dpc-title{font-size:15px;font-weight:700;color:var(--tx-high);line-height:1.35;margin-bottom:6px}

    /* Shared horizontal story card (recommendation / chapter-drop / repost) */
    .pcc-story-card{display:flex;gap:12px;background:linear-gradient(135deg,rgba(52,211,153,.05),rgba(56,189,248,.04));border:1px solid rgba(52,211,153,.22);border-radius:13px;padding:11px;margin-bottom:4px;cursor:pointer}
    .pcc-story-card.chapter{background:linear-gradient(135deg,rgba(167,139,250,.06),rgba(255,0,80,.04));border-color:rgba(167,139,250,.25)}
    .pcc-story-card.repost{background:linear-gradient(135deg,rgba(56,189,248,.05),rgba(167,139,250,.04));border-color:rgba(56,189,248,.22)}
    .pcc-story-cover{width:58px;height:78px;border-radius:8px;flex-shrink:0;object-fit:cover;box-shadow:0 4px 12px rgba(0,0,0,.1)}
    .pcc-story-body{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:5px}
    .pcc-story-badge{font-size:8.5px;font-weight:800;text-transform:uppercase;letter-spacing:.05em}
    .pcc-story-badge.rec{color:#0d9668}
    /* Recommendation card — compact story promo (cover + genre + hook + author) */
    .pcc-rec-card{display:flex;gap:12px;background:#eef2f6;border:1px solid rgba(0,0,0,.08);border-radius:14px;padding:12px;margin-bottom:4px;cursor:pointer}
    [data-theme="dark"] .pcc-rec-card{background:#121318;border-color:rgba(255,255,255,.08)}
    .pcc-rec-cover{width:56px;height:80px;border-radius:8px;flex-shrink:0;object-fit:cover}
    .pcc-rec-body{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:5px}
    .pcc-rec-cat{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:#0d9668}
    .pcc-rec-text{font-family:'Playfair Display',Georgia,serif;font-size:15px;font-weight:700;line-height:1.35;color:var(--tx-high);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
    .pcc-rec-by{font-size:12px;color:var(--tx-muted);font-weight:600}
    .pcc-story-badge.ch{color:var(--purple)}
    .pcc-story-badge.rp{color:#0284c7}
    .pcc-story-title{font-family:'Playfair Display',serif;font-size:13px;font-weight:700;line-height:1.3;color:var(--tx-high);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .pcc-story-author{font-size:10.5px;color:var(--tx-muted);font-weight:600}

    /* Dedicated share cards — Reader League rank / collection. These are
       posted as reposts but render their OWN full-width design. */
    .pcc-share-card{position:relative;border-radius:16px;overflow:hidden;margin-bottom:4px;cursor:pointer;min-height:210px;display:flex;flex-direction:column;justify-content:space-between;padding:16px;background:#16060f;color:#fff}
    .pcc-share-card .pcc-share-cover{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.9}
    .pcc-share-card .pcc-share-fade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.5),rgba(0,0,0,.2) 45%,rgba(0,0,0,.8))}
    .pcc-share-card .pcc-share-top,.pcc-share-card .pcc-share-bottom{position:relative;z-index:2}
    .pcc-share-card .pcc-share-badge{display:inline-block;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;padding:5px 11px;border-radius:999px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35)}
    .pcc-share-card.league .pcc-share-badge{background:rgba(255,197,60,.2);border-color:rgba(255,205,90,.6);color:#ffd873}
    .pcc-share-card .pcc-share-rank{font-size:64px;font-weight:900;line-height:1;text-shadow:0 4px 20px rgba(0,0,0,.5)}
    .pcc-share-card .pcc-share-pts{font-size:18px;font-weight:800;color:#ffd873;margin-top:4px}
    .pcc-share-card .pcc-share-title{font-size:22px;font-weight:900;line-height:1.15;text-shadow:0 4px 20px rgba(0,0,0,.5);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .pcc-share-card .pcc-share-sub{font-size:12px;font-weight:600;opacity:.9;margin-top:5px}
    .pcc-share-card .pcc-share-cta{display:inline-block;font-size:11px;font-weight:800;color:#fff;margin-top:12px;padding:7px 16px;border-radius:999px;background:#ff0050}
    .pcc-share-card.league .pcc-share-cta{background:linear-gradient(135deg,#ff8a00,#ffc542);color:#2a1400}
    .pcc-share-card.collection{background:#0e2a1c}
    .pcc-share-card.collection .pcc-share-badge{background:rgba(52,211,153,.2);border-color:rgba(52,211,153,.5);color:#6ee7b7}

    /* Reader League rank card — a trophy-lit board so the card never reads as
       an empty dark rectangle, even when a share carries no cover image. */
    .pcc-share-card.league{
      min-height:232px;
      background:
        radial-gradient(circle at 84% 8%, rgba(255,199,74,.42), transparent 44%),
        radial-gradient(circle at 6% 96%, rgba(255,0,80,.30), transparent 48%),
        linear-gradient(135deg,#1d0a2c 0%,#3b0b40 48%,#5c1a0a 100%);
    }
    .pcc-share-card.league::before{
      content:"";position:absolute;inset:0;z-index:1;pointer-events:none;
      background-image:radial-gradient(rgba(255,255,255,.14) 1px, transparent 1px),radial-gradient(rgba(255,205,90,.13) 1px, transparent 1px);
      background-size:22px 22px,36px 36px;background-position:0 0,11px 15px;opacity:.75;
    }
    .pcc-share-card.league .pcc-share-cover{opacity:.2;mix-blend-mode:screen;filter:blur(1px) saturate(1.25)}
    .pcc-share-card.league .pcc-share-fade{background:linear-gradient(90deg,rgba(18,5,26,.94) 0%,rgba(18,5,26,.62) 58%,rgba(18,5,26,.2) 100%)}
    .pcc-league-trophy{position:absolute;z-index:1;right:-10px;top:16px;font-size:148px;line-height:1;opacity:.16;transform:rotate(-13deg);filter:drop-shadow(0 10px 18px rgba(0,0,0,.45));pointer-events:none}
    .pcc-league-sparks{position:absolute;inset:0;z-index:2;pointer-events:none}
    .pcc-league-sparks i{position:absolute;width:5px;height:5px;border-radius:50%;background:#ffd873;box-shadow:0 0 9px #ffd873;opacity:.55}
    .pcc-league-sparks i:nth-child(1){left:18%;top:22%}
    .pcc-league-sparks i:nth-child(2){left:63%;top:18%;width:3px;height:3px}
    .pcc-league-sparks i:nth-child(3){left:38%;top:40%;width:4px;height:4px;background:#fff;box-shadow:0 0 8px #fff}
    .pcc-league-sparks i:nth-child(4){left:78%;top:56%;width:3px;height:3px}
    .pcc-league-sparks i:nth-child(5){left:26%;top:70%;width:4px;height:4px}
    .pcc-share-card.league .pcc-share-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .pcc-league-week{font-size:9px;font-weight:800;letter-spacing:.12em;color:rgba(255,216,115,.92);border:1px solid rgba(255,216,115,.45);padding:4px 9px;border-radius:999px;background:rgba(0,0,0,.22)}
    .pcc-league-rankrow{display:flex;align-items:center;gap:14px}
    .pcc-share-card.league .pcc-share-rank{
      font-family:'Playfair Display',serif;font-size:78px;font-weight:900;line-height:.9;letter-spacing:-.04em;
      background:linear-gradient(180deg,#fff9e4 0%,#ffd873 55%,#ff9b2f 100%);
      -webkit-background-clip:text;background-clip:text;color:transparent;
      filter:drop-shadow(0 6px 12px rgba(0,0,0,.5));
    }
    .pcc-league-meta{display:flex;flex-direction:column;gap:3px;min-width:0}
    .pcc-league-kicker{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.07em;color:rgba(255,255,255,.72)}
    .pcc-league-who{font-size:13px;font-weight:800;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .pcc-share-card.league .pcc-share-pts{font-size:13px;font-weight:800;color:#ffd873;margin-top:0}

    /* Chapter drop — now uses shared story-card shape */
    /* Quote */
    .pcc-quote{background:linear-gradient(135deg,rgba(255,0,80,.05),rgba(167,139,250,.05));border:1px solid var(--bd-acc);border-radius:14px;padding:20px 16px 16px;margin-bottom:11px;position:relative}
    .pcc-quote-mark{position:absolute;top:6px;left:14px;font-family:'Playfair Display',serif;font-size:38px;font-weight:900;color:var(--acc);opacity:.25;line-height:1}
    .pcc-quote-text{font-family:'Playfair Display',serif;font-style:italic;font-size:14.5px;font-weight:700;color:var(--tx-high);line-height:1.55;margin:10px 0 8px 8px}
    .pcc-quote-caption{font-size:11.5px;color:var(--tx-muted);font-weight:600;margin-left:8px}

    /* AMA */
    .pcc-ama{border-radius:14px;overflow:hidden;margin-bottom:11px;background:linear-gradient(135deg,rgba(255,0,80,.08),rgba(167,139,250,.05));border:1px solid var(--bd-acc);padding:16px}
    .pcc-ama-live-row{display:flex;align-items:center;gap:7px;margin-bottom:10px}
    .pcc-ama-dot{width:8px;height:8px;border-radius:50%;background:var(--acc);box-shadow:0 0 8px var(--acc);animation:pccPulse 1.4s infinite}
    .pcc-ama-live-text{font-size:10px;font-weight:800;color:var(--acc);text-transform:uppercase;letter-spacing:.06em}
    .pcc-ama-viewers{font-size:10px;color:var(--tx-muted);margin-left:auto;font-weight:600;display:flex;align-items:center;gap:4px}
    .pcc-ama-title{font-family:'Playfair Display',serif;font-size:16px;font-weight:800;color:var(--tx-high);margin-bottom:4px}
    .pcc-ama-meta{font-size:12px;color:var(--tx-body);line-height:1.5;margin-bottom:12px}
    .pcc-ama-join{background:var(--acc);color:#fff;border:none;padding:9px 16px;border-radius:20px;font-size:12px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:6px;box-shadow:0 0 14px var(--glow-sm);font-family:inherit}
    @keyframes pccPulse{0%,100%{opacity:1}50%{opacity:.3}}

    /* ── Engagement widgets (poll / debate) — mirrors the
       reader page's ReaderEngagement UI, but always expanded (no accordion).
       Uses the host page's CSS variables so it auto-themes light/dark. ── */
    .pcc-eng{border:1px solid var(--bd);border-radius:14px;overflow:hidden;margin-bottom:11px;background:var(--l2)}
    .pcc-eng-hdr{display:flex;align-items:center;gap:8px;padding:12px 14px}
    .pcc-eng-hdr-ico{font-size:14px;line-height:1}
    .pcc-eng-hdr-body{flex:1;min-width:0}
    .pcc-eng-hdr-title{font-size:12px;font-weight:800;color:var(--tx-high)}
    .pcc-eng-hdr-sub{font-size:10px;color:var(--tx-muted);margin-top:1px}
    .pcc-eng-panel{display:block;border-top:1px solid var(--bd)}
    .pcc-eng-q{padding:10px 14px 8px;font-size:13px;font-weight:700;color:var(--tx-high)}
    .pcc-eng-opts{padding:0 14px 6px}

    /* Poll */
    .pcc-eng-opt{position:relative;border-radius:10px;padding:10px 12px;overflow:hidden;border:1.5px solid var(--bd);margin-bottom:7px;cursor:pointer;transition:border-color .2s;user-select:none}
    .pcc-eng-opt.is-closed,.pcc-eng-deb-side.is-closed{cursor:default}
    .pcc-eng-opt:last-child{margin-bottom:0}
    .pcc-eng-opt.voted{border-color:#ff0050}
    .pcc-eng-opt-bar{position:absolute;left:0;top:0;bottom:0;background:rgba(255,0,80,.09);transition:width .6s cubic-bezier(.4,0,.2,1);z-index:0}
    .pcc-eng-opt-row{position:relative;z-index:1;display:flex;justify-content:space-between;gap:8px}
    .pcc-eng-opt-txt{font-size:12px;font-weight:600;color:var(--tx-body)}
    .pcc-eng-opt-pct{font-size:11px;font-weight:800;color:var(--acc)}
    .pcc-eng-opt-mine{color:var(--acc);font-weight:700}

    .pcc-eng-foot{padding:8px 14px;font-size:10px;color:var(--tx-muted);display:flex;justify-content:space-between;align-items:center}
    .pcc-eng-foot-link{color:var(--acc);font-weight:800;cursor:pointer}

    /* Debate — two side cards with bars + checkmark */
    .pcc-eng-deb-sides{display:flex;gap:8px;padding:0 14px 6px}
    .pcc-eng-deb-side{flex:1;position:relative;border-radius:12px;padding:10px 8px;text-align:center;border:2px solid var(--bd);cursor:pointer;overflow:hidden;transition:all .2s;user-select:none;display:flex;flex-direction:column}
    .pcc-eng-deb-side.for.chosen{border-color:#0d9668;background:rgba(52,211,153,.06)}
    .pcc-eng-deb-side.against.chosen{border-color:var(--acc);background:rgba(255,0,80,.06)}
    .pcc-eng-deb-check{position:absolute;top:6px;right:6px;width:16px;height:16px;border-radius:50%;background:#0d9668;color:#fff;font-size:8px;display:flex;align-items:center;justify-content:center}
    .pcc-eng-deb-side.against .pcc-eng-deb-check{background:var(--acc)}
    .pcc-eng-deb-em{font-size:20px;margin-bottom:4px;flex-shrink:0}
    .pcc-eng-deb-lbl{font-size:11px;font-weight:800;line-height:1.35;min-height:30px;display:flex;align-items:center;justify-content:center;margin-bottom:6px;flex:1}
    .pcc-eng-deb-side.for .pcc-eng-deb-lbl{color:#0d9668}
    .pcc-eng-deb-side.against .pcc-eng-deb-lbl{color:var(--acc)}
    .pcc-eng-deb-barwrap{height:4px;background:var(--bd);border-radius:4px;overflow:hidden;margin-bottom:5px}
    .pcc-eng-deb-bar{height:100%;border-radius:4px;transition:width .6s ease}
    .pcc-eng-deb-side.for .pcc-eng-deb-bar{background:#0d9668}
    .pcc-eng-deb-side.against .pcc-eng-deb-bar{background:var(--acc)}
    .pcc-eng-deb-pct{font-size:14px;font-weight:900;color:var(--tx-high)}
    .pcc-eng-deb-cnt{font-size:10px;color:var(--tx-muted);margin-top:2px}

    /* Review */
    .pcc-review{border:1px solid var(--bd);border-radius:13px;padding:12px;margin-bottom:11px;background:var(--l2)}
    .pcc-review-top{display:flex;gap:10px;margin-bottom:10px;cursor:pointer}
    .pcc-review-cover{width:40px;height:54px;border-radius:6px;flex-shrink:0;object-fit:cover}
    .pcc-review-storyinfo{flex:1;min-width:0}
    .pcc-review-storytitle{font-size:12px;font-weight:700;color:var(--tx-high);line-height:1.3;margin-bottom:3px;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
    .pcc-review-author{font-size:10px;color:var(--tx-faint);margin-bottom:4px}
    .pcc-review-stars{display:flex;align-items:center;gap:2px}
    .pcc-review-stars i{font-size:11px;color:var(--gold)}
    .pcc-review-stars i.empty{color:var(--bd)}
    .pcc-review-score{font-size:11px;font-weight:800;color:#b57e00;margin-left:4px}
    .pcc-review-body{font-size:13px;line-height:1.55;color:var(--tx-body)}

    /* Actions */
    .pcc-actions{display:flex;align-items:center;justify-content:space-between;padding-top:11px;border-top:1px solid var(--bd)}
    .pcc-action-group{display:flex;align-items:center;gap:8px}
    .pcc-action{display:flex;align-items:center;gap:6px;color:var(--tx-muted);cursor:pointer;background:var(--bg);border:none;font-family:inherit;padding:6px 11px;border-radius:20px}
    .pcc-action:active{background:var(--l4,#e8e8e8)}
    [data-theme="dark"] .pcc-action:active{background:var(--l2)}
    .pcc-action i{font-size:16px}
    .pcc-action span{font-size:12.5px;font-weight:600}
    .pcc-action.liked{color:var(--acc)}
    .pcc-action.liked i{color:var(--acc)}
    .pcc-save{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--tx-muted);cursor:pointer;background:none;border:none;font-size:15px}
    .pcc-save.on{color:var(--gold)}
  .pcc-actions .drp-trigger{background:none;padding:0;color:var(--tx-muted);font-size:12.5px;font-weight:600}
  .pcc-actions .drp-trigger i{font-size:16px}
  .pcc-actions .drp-like-count{font-size:12.5px;font-weight:600}
  .pcc-actions .drp-trigger.liked,.pcc-actions .drp-trigger.liked .drp-like{color:var(--acc,#ff0050)}
    .pcc-actions .drp-trigger:active{background:none}
    .pcc-actions .drp-like{display:inline-flex;align-items:center;gap:5px;background:var(--bg);padding:6px 11px;border-radius:20px}
    .pcc-actions .drp-like:active{background:var(--l4,#e8e8e8)}
  `;

  // ══════════════════════════════════════════════════════════════════════
  // Utils
  // ══════════════════════════════════════════════════════════════════════
  function fmtN(n) {
    if (typeof n === 'string') return n;
    return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n || 0);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escAttr(s) { return String(s == null ? '' : s).replace(/'/g, '&#39;').replace(/"/g, '&quot;'); }
  /* deadline chips — component/expiry-chips.js. A closed object loses its
     vote attributes, so tapping an option does nothing at all. */
  function _closed(post) { return !!(window.DroboardExpiry && DroboardExpiry.isClosed(post)); }
  function _expTxt(post) { return window.DroboardExpiry ? DroboardExpiry.text(post) : ''; }
  function starsHTML(score) {
    const full = Math.round(score || 0);
    let h = '';
    for (let i = 1; i <= 5; i++) h += `<i class="fas fa-star${i > full ? ' empty' : ''}"></i>`;
    return h;
  }

  // Twitter/X-style verified seal: scalloped blue badge + white check.
  // Same path Twitter/X ships in its own verified badge asset.
  const VERIFIED_BADGE_SVG = `<svg viewBox="0 0 22 22" xmlns="http://www.w3.org/2000/svg">
    <path fill="#1d9bf0" d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.885-1.687-.47-.449-1.053-.756-1.687-.887-.634-.132-1.291-.084-1.898.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568-.54.354-.972.853-1.245 1.44-.607-.223-1.264-.272-1.898-.14-.635.13-1.218.437-1.687.886-.449.47-.754 1.053-.885 1.687-.132.633-.084 1.29.14 1.897-.587.274-1.086.705-1.44 1.246-.354.541-.55 1.17-.568 1.816.017.647.213 1.276.567 1.817.354.541.853.972 1.44 1.246-.224.606-.272 1.263-.14 1.897.13.634.435 1.217.884 1.686.47.449 1.053.756 1.687.887.634.132 1.29.084 1.898-.14.274.587.705 1.086 1.246 1.44s1.167.55 1.813.568c.646-.018 1.276-.213 1.817-.568s.972-.853 1.245-1.44c.607.224 1.264.273 1.898.14.634-.13 1.217-.437 1.687-.886.448-.47.754-1.052.885-1.686.132-.634.084-1.291-.14-1.898.586-.274 1.084-.705 1.438-1.246.354-.541.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"/>
  </svg>`;

  // ══════════════════════════════════════════════════════════════════════
  // State
  // ══════════════════════════════════════════════════════════════════════
  let _root = null;
  let _hooks = {};
  let _posts = [];

  function _findPost(id) { return _posts.find(p => p.id === id); }

  // ══════════════════════════════════════════════════════════════════════
  // Shared header / actions
  // ══════════════════════════════════════════════════════════════════════
  function _head(post) {
    // Never read post.avatarRing: the ring is the author's seen-state, and the
    // shared call derives it (plus the tap target) from the status service.
    // Live cards carry BOTH: `name` is the clean username (what feeds-service
    // links profile.html?u= with — the backend does not strip an '@'), and
    // `fullName` is the display name the reader chose. The card shows the
    // person, the link stays the handle; demo posts have no fullName, so
    // `name` still renders. A placeholder fullName with no letters ("...")
    // never renders either — the clean username takes its place.
    const displayName = /\p{L}/u.test(String(post.fullName || '')) ? post.fullName : (post.name || '');
    const avatar = window.DroboardStatusRing
      ? DroboardStatusRing.avatar({ name: post.name, handle: post.handle, avatar: post.avatar, statuses: post.statuses }, {
          size: 42, key: post.name || post.handle || '', gapColor: 'var(--card)', innerBg: 'var(--card)',
          attrs: 'data-pcc-avatar',
        })
      : `<img class="pcc-avatar" src="${post.avatar}" alt="${escAttr(post.name)}" data-pcc-avatar style="width:42px;height:42px;border-radius:50%;object-fit:cover;display:block;cursor:pointer">`;
    return `
      <div class="pcc-head">
        <div class="pcc-avatar-wrap">
          ${avatar}
          ${post.pinned ? `<div class="pcc-pin-badge"><i class="fas fa-thumbtack"></i></div>` : ''}
          ${post.verified ? `<div class="pcc-verified-badge" title="Verified">${VERIFIED_BADGE_SVG}</div>` : ''}
        </div>
        <div class="pcc-meta">
          <div class="pcc-name-row">
            <span class="pcc-name" data-pcc-name>${esc(displayName)}</span>
            ${post.rank ? `<span class="pcc-rank">${esc(post.rank)}</span>` : ''}
          </div>
          <div class="pcc-time">${esc(post.time)}${post.pinned ? ' · 📌 Pinned' : ''}</div>
        </div>
        <button class="pcc-dots" data-pcc-dots><i class="fas fa-ellipsis"></i></button>
      </div>`;
  }

  function _actions(post) {
    const reactionHTML = typeof _hooks.getReactionHTML === 'function'
      ? _hooks.getReactionHTML(post)
      : `<button class="pcc-action${post.liked ? ' liked' : ''}" data-pcc-like><i class="${post.liked ? 'fas' : 'far'} fa-heart"></i><span>${fmtN(post.likes)}</span></button>`;
    return `
      <div class="pcc-actions">
        <div class="pcc-action-group">
          ${reactionHTML}
          <button class="pcc-action" data-pcc-comment><i class="far fa-comment"></i><span>${fmtN(post.comments)}</span></button>
          <button class="pcc-action" data-pcc-share><i class="fas fa-share-nodes"></i><span>Share</span></button>
        </div>
        <button class="pcc-save${post.saved ? ' on' : ''}" data-pcc-save><i class="${post.saved ? 'fas' : 'far'} fa-bookmark"></i></button>
      </div>`;
  }

  function _pill(type) {
    switch (type) {
      case 'chapter-drop': return `<span class="pcc-pill pcc-pill-chapter"><i class="fas fa-book-open"></i>Chapter Drop</span>`;
      case 'ama': return `<span class="pcc-pill pcc-pill-ama"><i class="fas fa-microphone"></i>Live AMA</span>`;
      case 'quote': return `<span class="pcc-pill pcc-pill-quote"><i class="fas fa-quote-right"></i>Quote</span>`;
      case 'repost': return `<span class="pcc-pill pcc-pill-repost"><i class="fas fa-retweet"></i>Repost</span>`;
      case 'poll': return `<span class="pcc-pill pcc-pill-poll"><i class="fas fa-chart-bar"></i>Poll</span>`;
      case 'debate': return `<span class="pcc-pill pcc-pill-debate"><i class="fas fa-gavel"></i>Debate</span>`;
      case 'review': return `<span class="pcc-pill pcc-pill-review"><i class="fas fa-star"></i>Review</span>`;
      case 'recommendation': return `<span class="pcc-pill pcc-pill-recommend"><i class="fas fa-thumbs-up"></i>Recommendation</span>`;
      default: return ''; // no pill for plain author posts
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  // Engagement widgets (poll / debate) — mirrors the
  // reader page's ReaderEngagement UI, always expanded (no accordion).
  // ══════════════════════════════════════════════════════════════════════
  function _engShell(icon, title, sub, bodyHtml) {
    return `<div class="pcc-eng" data-pcc-eng>
      <div class="pcc-eng-hdr">
        <span class="pcc-eng-hdr-ico">${icon}</span>
        <div class="pcc-eng-hdr-body">
          <div class="pcc-eng-hdr-title">${esc(title)}</div>
          <div class="pcc-eng-hdr-sub">${sub}</div>
        </div>
      </div>
      <div class="pcc-eng-panel">${bodyHtml}</div>
    </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════
  // TYPE RENDERERS — each returns the body HTML between head and actions
  // ══════════════════════════════════════════════════════════════════════
  const RENDERERS = {

    'ama': (post) => {
      const a = post.amaData || {};
      return `${_pill('ama')}
        <div class="pcc-ama">
          <div class="pcc-ama-live-row">
            <div class="pcc-ama-dot"></div>
            <div class="pcc-ama-live-text">Live now</div>
            <div class="pcc-ama-viewers"><i class="far fa-eye"></i> ${fmtN(a.viewers)} watching</div>
          </div>
          <div class="pcc-ama-title">${esc(a.title)}</div>
          <div class="pcc-ama-meta">${esc(a.meta)}</div>
          <button class="pcc-ama-join" data-pcc-join><i class="fas fa-microphone"></i> Join AMA</button>
        </div>`;
    },

    /* Chapter drop — same horizontal shape as recommendation */
    'chapter-drop': (post) => {
      const c = post.chapterRef || {};
      return `${_pill('chapter-drop')}
        ${post.text ? `<div class="pcc-text" data-pcc-openpost>${esc(post.text)}</div>` : ''}
        <div class="pcc-story-card chapter" data-pcc-open>
          <img class="pcc-story-cover" src="${c.cover || ''}" alt="">
          <div class="pcc-story-body">
            <div class="pcc-story-badge ch">${esc(c.ch || 'Chapter Drop')}</div>
            <div class="pcc-story-title">${esc(c.title)}</div>
            <div class="pcc-story-author">${esc(c.cat || '')}</div>
          </div>
        </div>`;
    },

    'quote': (post) => {
      const bgStyle = post.quoteBgCss ? ` style="background:${post.quoteBgCss}"` : '';
      const isDark = post.quoteBg === 'dark';
      // white-space comes from CSS (not inline) so the truncation pass's
      // .clamp rule can take effect; newlines are already <br> below.
      const textStyle = isDark ? ' style="color:#ffffff"' : '';
      const capStyle = isDark ? ' style="color:rgba(255,255,255,.7)"' : '';
      const markStyle = isDark ? ' style="color:rgba(255,255,255,.35)"' : '';
      const quoteHtml = esc(post.quote).replace(/\n/g,'<br>');
      return `${_pill('quote')}
      <div class="pcc-quote"${bgStyle}>
        <div class="pcc-quote-mark"${markStyle}>&ldquo;</div>
        <div class="pcc-quote-text" data-pcc-openpost${textStyle}>&ldquo;${quoteHtml}&rdquo;</div>
        <div class="pcc-quote-caption"${capStyle}>${esc(post.caption)}</div>
      </div>`;
    },

    /* Repost — same horizontal shape as recommendation, EXCEPT league rank
       and collection shares, which render their own dedicated card design. */
    'repost': (post) => {
      const o = post.original || {};
      const coverSrc = o.cover || o.avatar || '';
      const kind = String(o.kind || '').toLowerCase();
      const url = String(o.url || o.link || '');
      const isLeague = kind === 'league' || (!kind && /leaderboard\.html/i.test(url));
      const isCollection = kind === 'collection' || (!kind && /collection\.html/i.test(url));
      const escC = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
      if (isLeague) {
        const rank = String(o.title || '').match(/#(\d+)/);
        const pts = String(o.text || o.title || '').match(/([\d,]+)\s*pts/i);
        const who = String(o.name || '').replace(/^@/, '');
        return `${_pill('repost')}
          ${post.note ? `<div class="pcc-text" data-pcc-openpost>${esc(post.note)}</div>` : ''}
          <div class="pcc-share-card league" data-pcc-open>
            ${coverSrc ? `<img class="pcc-share-cover" src="${esc(coverSrc)}" alt="">` : ''}
            <div class="pcc-share-fade"></div>
            <span class="pcc-league-trophy" aria-hidden="true">&#127942;</span>
            <div class="pcc-league-sparks" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
            <div class="pcc-share-top">
              <span class="pcc-share-badge">&#127942; Reader League</span>
              <span class="pcc-league-week">WEEKLY</span>
            </div>
            <div class="pcc-share-bottom">
              <div class="pcc-league-rankrow">
                ${rank ? `<div class="pcc-share-rank">#${escC(rank[1])}</div>` : ''}
                <div class="pcc-league-meta">
                  <span class="pcc-league-kicker">${rank ? 'Your rank this week' : 'Join the weekly league'}</span>
                  ${who ? `<span class="pcc-league-who">@${escC(who)}</span>` : ''}
                  ${pts ? `<span class="pcc-share-pts">${escC(pts[1])} pts</span>` : ''}
                </div>
              </div>
              <span class="pcc-share-cta">View leaderboard &rsaquo;</span>
            </div>
          </div>`;
      }
      if (isCollection) {
        return `${_pill('repost')}
          ${post.note ? `<div class="pcc-text" data-pcc-openpost>${esc(post.note)}</div>` : ''}
          <div class="pcc-share-card collection" data-pcc-open>
            ${coverSrc ? `<img class="pcc-share-cover" src="${esc(coverSrc)}" alt="">` : ''}
            <div class="pcc-share-fade"></div>
            <div class="pcc-share-top"><span class="pcc-share-badge">&#128193; Collection</span></div>
            <div class="pcc-share-bottom">
              <div class="pcc-share-title">${escC(o.title || 'Collection')}</div>
              <span class="pcc-share-cta">Open collection &rsaquo;</span>
            </div>
          </div>`;
      }
      return `${_pill('repost')}
        ${post.note ? `<div class="pcc-text" data-pcc-openpost>${esc(post.note)}</div>` : ''}
        <div class="pcc-story-card repost" data-pcc-open>
          ${coverSrc ? `<img class="pcc-story-cover" src="${esc(coverSrc)}" alt="">` : ''}
          <div class="pcc-story-body">
            <div class="pcc-story-badge rp">Repost</div>
            <div class="pcc-story-title">${esc(o.title || o.text || '')}</div>
            <div class="pcc-story-author">by @${esc(o.name || '')}</div>
          </div>
        </div>`;
    },

    'recommendation': (post) => {
      const s = post.storyRef || {};
      return `${_pill('recommendation')}
        ${post.note ? `<div class="pcc-text" data-pcc-openpost>${esc(post.note)}</div>` : ''}
        <div class="pcc-rec-card" data-pcc-open title="${escAttr(s.title || '')}">
          ${s.cover ? `<img class="pcc-rec-cover" src="${s.cover}" alt="">` : ''}
          <div class="pcc-rec-body">
            <div class="pcc-rec-cat">${esc(s.cat || 'Recommended read')}</div>
            <div class="pcc-rec-text">${esc(s.title || '')}</div>
            <div class="pcc-rec-by">by @${esc(s.author || s.writer || '')}</div>
          </div>
        </div>`;
    },

    'review': (post) => {
      const s = post.storyRef || {};
      return `${_pill('review')}
        <div class="pcc-review">
          <div class="pcc-review-top" data-pcc-open>
            <img class="pcc-review-cover" src="${s.cover || ''}" alt="">
            <div class="pcc-review-storyinfo">
              <div class="pcc-review-storytitle">${esc(s.title)}</div>
              <div class="pcc-review-author">by @${esc(s.author || s.writer || '')}</div>
              <div class="pcc-review-stars">${starsHTML(post.score)}<span class="pcc-review-score">${esc(post.score)}.0</span></div>
            </div>
          </div>
          <div class="pcc-review-body">${esc(post.reviewText)}</div>
        </div>`;
    },

    'poll': (post) => {
      const pl = post.poll || { opts: [], total: 0, voted: -1 };
      const total = pl.total || pl.opts.reduce((a, o) => a + o.v, 0) || 1;
      const closed = _closed(post);
      const exp = _expTxt(post);
      const opts = pl.opts.map((o, i) => {
        const pct = Math.round((o.v / total) * 100) || 0;
        const voted = pl.voted === i;
        return `
          <div class="pcc-eng-opt${voted ? ' voted' : ''}${closed ? ' is-closed' : ''}"${closed ? '' : ` data-pcc-poll-opt="${i}"`}>
            <div class="pcc-eng-opt-bar" style="width:${pct}%"></div>
            <div class="pcc-eng-opt-row"><span class="pcc-eng-opt-txt">${esc(o.label || o.t)}${voted ? ' <span class="pcc-eng-opt-mine">· your vote</span>' : ''}</span><span class="pcc-eng-opt-pct">${pct}%</span></div>
          </div>`;
      }).join('');
      const body = `${post.image ? `<img class="pcc-image" src="${esc(post.image)}" alt="" data-pcc-open style="margin:10px 14px 0">` : ''}
        <div class="pcc-eng-q">${esc(pl.question || pl.q)}</div>
        <div class="pcc-eng-opts">${opts}</div>
        <div class="pcc-eng-foot"><span>${closed ? 'Voting closed' : (pl.voted >= 0 ? 'Thanks for voting' : 'Tap an option to vote')}</span><span>${fmtN(total)} votes${exp ? ' · ' + exp : ''}</span></div>`;
      return `${_pill('poll')}${_engShell('📊', 'Poll', `${fmtN(total)} votes`, body)}`;
    },

    'debate': (post) => {
      const d = post.debateData || {};
      const f = d.forV || 0, a = d.agV || 0, tot = (f + a) || 1;
      const fp = Math.round(f / tot * 100), ap = 100 - fp;
      const voted = d.userVote || null;
      const closed = _closed(post);
      const exp = _expTxt(post);
      const side = (s, lbl, cnt, em, cls, pct) => `
        <div class="pcc-eng-deb-side ${cls}${voted === s ? ' chosen' : ''}${closed ? ' is-closed' : ''}"${closed ? '' : ` data-pcc-debate="${s}"`}>
          ${voted === s ? `<div class="pcc-eng-deb-check"><i class="fas fa-check"></i></div>` : ''}
          <div class="pcc-eng-deb-em">${em}</div>
          <div class="pcc-eng-deb-lbl">${esc(lbl)}</div>
          <div class="pcc-eng-deb-barwrap"><div class="pcc-eng-deb-bar" style="width:${pct}%"></div></div>
          <div class="pcc-eng-deb-pct">${pct}%</div>
          <div class="pcc-eng-deb-cnt">${fmtN(cnt)} votes</div>
        </div>`;
      const body = `${d.prompt ? `<div class="pcc-eng-q" style="padding-bottom:0;font-weight:600;color:var(--tx-muted);font-size:12px">${esc(d.prompt)}</div>` : ''}
        <div class="pcc-eng-q">${esc(d.motion || d.question)}</div>
        ${post.text ? `<div class="pcc-text" style="margin-top:6px" data-pcc-openpost>${esc(post.text)}</div>` : ''}
        <div class="pcc-eng-deb-sides">${side('for', d.forText || 'For', f, '✅', 'for', fp)}${side('against', d.againstText || 'Against', a, '❌', 'against', ap)}</div>
        <div class="pcc-eng-foot"><span>${fmtN(f + a)} joined the discussion${exp ? ' · ' + exp : ''}</span><span class="pcc-eng-foot-link" data-pcc-debate-open>View full debate <i class="fas fa-chevron-right"></i></span></div>`;
      return `${_pill('debate')}${_engShell('⚖️', 'Debate', `${fmtN(f + a)} takes`, body)}`;
    },

    /* Plain author post — no type pill, optional heading. Truncation +
       "See more" are applied by the measured post-render pass
       (_applyTruncation): short posts render clean, long ones collapse to
       the uniform line budget. */
    /* Shoutout card — the person being shouted out, not the page publisher.
       Registered here (not per-page) so Feed/profile/library match Droboard. */
    'shoutout': (post) => {
      const s = post.shoutout || {};
      const role = s.role || 'Writer';
      const st = s.stats || {};
      let statBits = '';
      if (role === 'Reader') {
        statBits = `<span><b>${esc(s.readingHours || 0)}</b>h read</span><span><b>${esc(s.chaptersRead || 0)}</b> books finished</span><span><b>${esc(s.streak || 0)}</b> day streak</span>`;
      } else {
        const reads = st.reads != null ? (Number(st.reads) >= 1000 ? ((Number(st.reads) / 1000) | 0) + 'k' : st.reads) : '';
        const followers = st.followers != null ? st.followers : '';
        const books = st.books != null ? (Array.isArray(st.books) ? st.books.length : st.books) : '';
        if (reads !== '' || followers !== '' || books !== '') {
          statBits = `<span><b>${esc(reads)}</b> reads</span><span><b>${esc(followers)}</b> followers</span><span><b>${esc(books)}</b> books</span>`;
        }
      }
      const uid = String(s.id || s._writerId || s.userId || '');
      return `
        <div class="pcc-body">
          <div class="drb-badge drb-badge-shout"><i class="fas fa-star"></i> Shoutout</div>
          ${post.text ? `<div class="pcc-text" data-pcc-text>${esc(post.text)}</div>` : ''}
          <div class="drb-shout-card" data-shout-open="${escAttr(uid)}" data-shout-handle="${escAttr(String(s.handle || '').replace(/^@/, ''))}">
            <img class="drb-shout-av" src="${esc(s.avatar || '/assets/icon-192.png')}" alt="" loading="lazy"/>
            <div class="drb-shout-info">
              <div class="drb-shout-name">@${esc(s.name || '')}</div>
              <div class="drb-shout-tag">${esc(s.tagline || '')}</div>
              ${statBits ? `<div style="display:flex;gap:8px;margin-top:4px;font-size:10px;color:var(--tx-muted)">${statBits}</div>` : ''}
            </div>
            ${uid ? `<button class="drb-shout-follow${s.following ? ' ing' : ''}" data-shout-follow="${escAttr(uid)}">${s.following ? '✓ Following' : '+ Follow'}</button>` : ''}
          </div>
        </div>`;
    },
    'default': (post) => {
      return `
        ${post.heading ? `<div class="pcc-heading">${esc(post.heading)}</div>` : ''}
        ${post.text ? `<div class="pcc-text" data-pcc-text>${esc(post.text)}</div>` : ''}
        ${post.image ? `<img class="pcc-image" src="${post.image}" alt="" data-pcc-open>` : ''}`;
    },
  };

  // Alias: droboard-page seed uses type 'forum-poll' — same poll UI.
  RENDERERS['forum-poll'] = RENDERERS['poll'];

  // ══════════════════════════════════════════════════════════════════════
  // Truncation pass — enforces the card's uniform height budget.
  // Every candidate text block is clamped FIRST, then measured:
  //   • still overflowing → content is long → inject a "See more" button
  //   • fits              → unclamp (short posts render untouched)
  // Runs after every full render (setPosts) and single-card re-render
  // (update), so the budget holds no matter what a registered type emits.
  // "See more" expands the block IN PLACE — the card only grows when the
  // reader asks for it; the full post stays one tap away via the host
  // page's onOpenPost / text-tap hooks (discussion page / reader).
  // ══════════════════════════════════════════════════════════════════════
  const CLAMP_CANDIDATES = '.pcc-text,.pcc-heading,.pcc-quote-text,.pcc-review-body,.pcc-ama-meta,.pcc-ama-title,.pcc-eng-q,.dpc-title';
  const _expanded = {}; // post id -> true while its block is expanded

  function _applyTruncation(root) {
    if (!root) return;
    const cards = (root.matches && root.matches('.pcc-post')) ? [root] : root.querySelectorAll('.pcc-post');
    Array.prototype.forEach.call(cards, function (card) {
      const blocks = card.querySelectorAll(CLAMP_CANDIDATES);
      Array.prototype.forEach.call(blocks, function (el) {
        if (el.dataset.pccTrunc === '1') return;
        el.dataset.pccTrunc = '1';
        el.classList.add('clamp');
        let over;
        if (el.clientHeight > 0) {
          // With the clamp applied, scrollHeight reports the full content
          // height while clientHeight is the collapsed box — overflow = long.
          over = el.scrollHeight > el.clientHeight + 2;
        } else {
          // Card not laid out yet (hidden tab) — fall back to a conservative
          // character budget so nothing can blow up when it becomes visible.
          const t = (el.textContent || '').trim();
          over = t.length > 140 || t.split('\n').length > 4;
        }
        if (!over) { el.classList.remove('clamp'); return; }
        const btn = document.createElement('button');
        btn.className = 'pcc-readmore';
        btn.setAttribute('data-pcc-readmore', '');
        btn.textContent = 'See more';
        el.parentNode.insertBefore(btn, el.nextSibling);
        if (_expanded[card.dataset.pccId]) {
          el.classList.remove('clamp');
          btn.textContent = 'Show less';
        }
      });
    });
  }

  // ══════════════════════════════════════════════════════════════════════
  // Card render
  // ══════════════════════════════════════════════════════════════════════
  function renderCard(post) {
    if (post.type === 'sponsored') {
      if (typeof _hooks.renderSponsored === 'function') {
        const html = _hooks.renderSponsored(post);
        if (html) return html;
      }
      // Hard fallback so sponsored slots NEVER disappear
      const a = post.ad || {};
      const title = a.heading || a.title || a.brand || 'Sponsored';
      const body = a.body || a.desc || a.description || '';
      return `<div class="pc-ad-wrap" data-adid="${escAttr(a.id || post.id)}" style="padding:14px 16px;background:var(--card);border-bottom:8px solid var(--bg)">
        <div style="font-size:10px;font-weight:800;color:var(--acc);margin-bottom:6px;text-transform:uppercase;letter-spacing:.04em">Sponsored</div>
        <div style="font-size:15px;font-weight:800;color:var(--tx-high);margin-bottom:6px">${esc(title)}</div>
        ${body ? `<div style="font-size:13px;color:var(--tx-body);line-height:1.5;margin-bottom:10px">${esc(body)}</div>` : ''}
        <div style="display:inline-block;background:var(--acc);color:#fff;padding:8px 14px;border-radius:10px;font-size:12px;font-weight:800">${esc(a.cta || 'Learn more')}</div>
      </div>`;
    }
    // Story pick saved as 'repost' + storyRef (no original): render it as a
    // recommendation (storyRef card), like the Droboard page remap — shared
    // here so feed/profile/library match. View-only copy; the host's post
    // object (tabs, filters, tap handlers) keeps its original type. The API
    // also normalizes this in toCard; this covers client-built posts.
    const view = (post.type === 'repost' && post.storyRef && post.storyRef.title &&
      !(post.original && (post.original.title || post.original.text || post.original.kind)))
      ? Object.assign({}, post, { type: 'recommendation', note: post.note || post.text || '' })
      : post;
    const body = (RENDERERS[view.type] || RENDERERS.default)(view);
    return `<div class="pcc-post" data-pcc-id="${escAttr(post.id)}">${_head(post)}${body}${_actions(post)}</div>`;
  }

  // ══════════════════════════════════════════════════════════════════════
  // Full render pass / single-card update
  // ══════════════════════════════════════════════════════════════════════
  function setPosts(posts) {
    _posts = posts || [];
    if (!_root) return;
    _root.innerHTML = _posts.map(renderCard).join('');
    _applyTruncation(_root);
    try { if (window.StatusStore && StatusStore.applyAll) StatusStore.applyAll(_root); } catch (e) {}
  }

  function update(post) {
    if (!_root) return;
    const idx = _posts.findIndex(p => p.id === post.id);
    if (idx > -1) _posts[idx] = post; else _posts.push(post);
    const el = _root.querySelector(`[data-pcc-id="${CSS.escape ? CSS.escape(post.id) : post.id}"]`);
    const html = renderCard(post);
    if (!el) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const next = tmp.firstElementChild;
    if (next) {
      el.replaceWith(next);
      _applyTruncation(next);
    }
    try { if (window.StatusStore && StatusStore.applyAll) StatusStore.applyAll(_root); } catch (e) {}
  }

  // ══════════════════════════════════════════════════════════════════════
  // Event delegation — bound once on the root container. Sponsored cards
  // (renderSponsored markup) are NOT touched here — the host wires those
  // up separately (e.g. DroboardAdCard.attach), same as before.
  // ══════════════════════════════════════════════════════════════════════
  function _bind() {
    _root.addEventListener('click', (e) => {
      const card = e.target.closest('.pcc-post');
      if (!card) return;
      const post = _findPost(card.dataset.pccId);
      if (!post) return;

      // Shoutout actions are about the PERSON in the card, never the page
      // publisher. Intercept before the generic [data-pcc-name] handler so
      // clicking the shouted author opens their profile, not @droboard.
      const shoutFollow = e.target.closest('[data-shout-follow]');
      if (shoutFollow) {
        if (window.RequireAuth && !RequireAuth.ensure('follow this writer')) return;
        e.stopImmediatePropagation();
        const uid = shoutFollow.getAttribute('data-shout-follow');
        const following = !!(post.shoutout && post.shoutout.following);
        fetch('/api/users/' + encodeURIComponent(uid) + '/follow', {
          method: following ? 'DELETE' : 'POST', credentials: 'include',
        }).then(function (r) {
          if (!r.ok) throw new Error(r.status === 401 ? 'Sign in to follow' : 'Follow failed');
          const next = Object.assign({}, post, { shoutout: Object.assign({}, post.shoutout || {}, { following: !following }) });
          update(next);
          if (window.toast) window.toast(following ? 'Unfollowed' : '✅ Following!');
        }).catch(function (err) { if (window.toast) window.toast('❌ ' + (err.message || 'Follow failed')); });
        return;
      }
      const shoutCard = e.target.closest('.drb-shout-card, [data-shout-open]');
      if (shoutCard) {
        e.stopImmediatePropagation();
        const s = post.shoutout || {};
        const raw = shoutCard.getAttribute('data-shout-handle') || s.handle || shoutCard.getAttribute('data-shout-open') || s.id || s._writerId;
        const handle = String(raw || '').replace(/^@/, '');
        if (handle) location.href = 'profile.html?u=' + encodeURIComponent(handle);
        else if (window.toast) window.toast('Profile unavailable');
        return;
      }

      // "See more" — expand / collapse the clamped block IN PLACE.
      // The button is injected directly after its block, so the target is
      // always previousElementSibling (works for any card type, even with
      // several clampable blocks). Expansion survives re-renders via _expanded.
      const readMoreBtn = e.target.closest('[data-pcc-readmore]');
      if (readMoreBtn) {
        const target = readMoreBtn.previousElementSibling;
        if (target) {
          const nowClamped = target.classList.toggle('clamp');
          readMoreBtn.textContent = nowClamped ? 'See more' : 'Show less';
          try { _expanded[card.dataset.pccId] = !nowClamped; } catch (err) {}
        }
        return;
      }

      if (e.target.closest('[data-pcc-avatar]')) { _hooks.onAvatarClick && _hooks.onAvatarClick(post); return; }
      if (e.target.closest('[data-pcc-name]')) { _hooks.onNameClick && _hooks.onNameClick(post); return; }
      /* Every hook below that MUTATES state (like/save/vote/join) is a write
         action: guests get the shared login wall instead of a silent success.
         Reads and navigation (comment/share/open/dots) are deliberately not
         gated — the wall belongs where the write happens, not before it. */
      if (e.target.closest('[data-pcc-like]')) {
        if (window.RequireAuth && !RequireAuth.ensure('like this post')) return;
        _hooks.onLike && _hooks.onLike(post); return;
      }
      if (e.target.closest('[data-pcc-comment]')) { _hooks.onComment && _hooks.onComment(post); return; }
      if (e.target.closest('[data-pcc-share]')) { _hooks.onShare && _hooks.onShare(post); return; }
      if (e.target.closest('[data-pcc-save]')) {
        if (window.RequireAuth && !RequireAuth.ensure('save this')) return;
        _hooks.onSave && _hooks.onSave(post); return;
      }
      const dotsEl = e.target.closest('[data-pcc-dots]');
      if (dotsEl) { _hooks.onDots && _hooks.onDots(post, dotsEl); return; }
      if (e.target.closest('[data-pcc-join]')) {
        if (window.RequireAuth && !RequireAuth.ensure('join this AMA')) return;
        _hooks.onJoinAma && _hooks.onJoinAma(post); return;
      }
      if (e.target.closest('[data-pcc-open]')) {
        if (_hooks.onOpenLink) _hooks.onOpenLink(post); else defaultOpenLink(post);
        return;
      }

      const pollRow = e.target.closest('[data-pcc-poll-opt]');
      if (pollRow) {
        if (window.RequireAuth && !RequireAuth.ensure('vote in this poll')) return;
        _hooks.onPollVote && _hooks.onPollVote(post, parseInt(pollRow.dataset.pccPollOpt, 10)); return;
      }

      const debateOpt = e.target.closest('[data-pcc-debate]');
      if (debateOpt) {
        if (window.RequireAuth && !RequireAuth.ensure('vote in this debate')) return;
        _hooks.onDebateVote && _hooks.onDebateVote(post, debateOpt.dataset.pccDebate); return;
      }

      const debateOpen = e.target.closest('[data-pcc-debate-open]');
      if (debateOpen) { _hooks.onOpenDebate && _hooks.onOpenDebate(post); return; }

      // Text tap → open the post reader (deliberate reading action only —
      // empty padding taps do nothing, links/inputs are never hijacked)
      if (!e.target.closest('a,button,input,textarea,select')) {
        if (e.target.closest('[data-pcc-openpost]')) { if (_hooks.onOpenPost) _hooks.onOpenPost(post); else if (post && post.id) location.href = '/Pages/discussion.html?id=' + encodeURIComponent(post.id); return; }
      }
    });
  }

  // ══════════════════════════════════════════════════════════════════════
  // Public API
  // ══════════════════════════════════════════════════════════════════════
  // Embedded cards (repost / recommendation / review / chapter drop) must
  // always open something. Surfaces that know better pass onOpenLink; this
  // covers discussion page, genre hub and droboard page, which never did.
  function defaultOpenLink(post) {
    if (!post) return false;
    const o = post.original || {};
    const s = post.storyRef || post.chapterRef || {};
    // The share sheet stores a LOCAL in-app URL for everything it shares
    // (book, chapter, post, collection, board) — that is the most precise
    // destination, so use it first.
    const url = o.url || o.link || '';
    if (url && (/^\/Pages\//.test(url) || url.indexOf(location.origin) === 0)) {
      location.href = url; return true;
    }
    const kind = String(o.kind || '').toLowerCase();
    // A chapter repost must land on the chapter, not just on the book.
    const bookForChapter = o.bookId || s.id || s.bookId || '';
    if ((o.chapterN || o.chapterId) && bookForChapter) {
      const reader = /scroll/i.test(String(o.reader || '')) ? 'scroll-reader.html?story=' : 'full-reader.html?story=';
      location.href = '/Pages/' + reader + encodeURIComponent(bookForChapter)
        + '&ch=' + encodeURIComponent(o.chapterN || o.chapterId);
      return true;
    }
    if (kind.indexOf('collection') === 0 && (o.collectionId || o.id)) {
      location.href = '/Pages/collection.html?id=' + encodeURIComponent(o.collectionId || o.id); return true;
    }
    if ((kind.indexOf('board') === 0 || kind.indexOf('hub') === 0) && (o.boardId || o.id)) {
      location.href = '/Pages/genre-hub.html?genre=' + encodeURIComponent(o.boardId || o.id); return true;
    }
    const bookId = s.id || s.bookId || o.bookId || (kind.indexOf('book') === 0 ? o.id : '');
    if (bookId) { location.href = '/Pages/bridge.html?id=' + encodeURIComponent(bookId); return true; }
    const postId = o.postId || (kind.indexOf('post') === 0 ? o.id : '') || (o.id && !o.name ? o.id : '');
    if (postId) { location.href = '/Pages/discussion.html?id=' + encodeURIComponent(postId); return true; }
    if (post.id) { location.href = '/Pages/discussion.html?id=' + encodeURIComponent(post.id); return true; }
    return false;
  }

  function attach(rootEl, hooks) {
    if (!document.getElementById('pcc-style')) {
      const style = document.createElement('style');
      style.id = 'pcc-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    _root = rootEl;
    _hooks = hooks || {};
    _bind();
  }

  function registerType(name, rendererFn) {
    RENDERERS[name] = rendererFn;
  }

  window.DroboardPostCard = {
    attach,
    setPosts,
    update,
    render: renderCard,
    findPost: _findPost,
    registerType,
    // Hosts that override onOpenLink should call this first so every surface
    // routes a repost back to the thing it came from.
    openLinked: defaultOpenLink,
  };

})();
