// Assistant page (#/assistant): a chat box that runs the app for you (find people, shortlist, draft, track follow-ups).
// Load after best.js and BEFORE ai-features.js. Reuses: $, $$, api, esc, toast, view, pages, TITLES, route (from app.js).
(() => {
  /* ================================================================
     HELPERS
     ================================================================ */
  const ls = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const ss = k => { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } };
  const ssv = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } };
  const post = (p, b) => api('/messages' + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b)
  });
  const today = () => {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  const SEND_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';
  const TRASH_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

  /* ================================================================
     STYLES — Sleek Desktop Bar + Native Mobile Dock
     ================================================================ */
  document.head.insertAdjacentHTML('beforeend', `<style>
    /* ===== Root layout ===== */
    #as-root {
      display: flex;
      flex-direction: column;
      gap: 12px;
      width: 100%;
      max-width: 860px;
      margin: 0 auto;
      overflow-x: hidden;
      box-sizing: border-box;
    }
    #as-root *, #as-root *::before, #as-root *::after {
      box-sizing: border-box;
    }
    #as-root .hero {
      margin-bottom: 0;
    }
    #as-root .hero h1 {
      margin-bottom: 4px;
    }

    /* Hide floating action buttons while on assistant page */
    body.as-page .ni-fab-cluster { display: none !important; }
    body:has(#as-root) .ni-fab-cluster { display: none !important; }

    /* ===== Chat log ===== */
    .as-log {
      display: flex;
      flex-direction: column;
      gap: 16px;
      margin: 4px 0;
      min-height: 160px;
      width: 100%;
    }

    /* ===== Message rows ===== */
    .as-row {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      width: 100%;
      animation: as-fade-up .32s cubic-bezier(.2,.7,.3,1) both;
    }
    .as-row.me { flex-direction: row-reverse; }

    .as-avatar {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      flex: none;
      display: grid;
      place-items: center;
      font-size: 14px;
      font-weight: 800;
      box-shadow: 0 3px 10px -3px rgba(0, 0, 0, .35);
      user-select: none;
    }
    .as-avatar.bot { background: linear-gradient(135deg, #38bdf8, #8b5cf6); color: #fff; }
    .as-avatar.me  { background: linear-gradient(135deg, var(--pri), #8b5cf6); color: #fff; }

    .as-bubble-wrap {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      flex: 0 1 auto;
      max-width: min(720px, calc(100% - 42px));
    }
    .as-row.me .as-bubble-wrap {
      align-items: flex-end;
      max-width: min(600px, 78%);
    }
    .as-meta {
      font-size: 10.5px;
      color: var(--mut);
      font-weight: 600;
      padding: 0 6px;
      letter-spacing: .02em;
    }

    /* ===== Message bubbles ===== */
    .as-msg {
      position: relative;
      padding: 12px 16px;
      border-radius: 18px;
      max-width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
      line-height: 1.55;
      font-size: 14.5px;
      animation: as-fade-up .32s cubic-bezier(.2,.7,.3,1) both;
    }
    .as-msg.me {
      background: linear-gradient(135deg, var(--pri), #8b5cf6);
      color: #fff;
      border-bottom-right-radius: 5px;
      white-space: pre-wrap;
      box-shadow: 0 4px 14px -5px color-mix(in srgb, var(--pri) 60%, transparent);
    }
    .as-msg.bot {
      background: var(--surface);
      border: 1px solid var(--line);
      color: var(--tx);
      border-bottom-left-radius: 5px;
      box-shadow: 0 2px 10px -6px rgba(0, 0, 0, .25);
    }
    .as-msg.bot.error {
      border-color: var(--red);
      background: color-mix(in srgb, var(--red) 8%, var(--surface));
    }
    .as-msg a { color: var(--pri); text-decoration: underline; font-weight: 600; }
    .as-msg.me a { color: #fff; }

    /* ===== Typing indicator ===== */
    .as-typing { display: inline-flex; gap: 5px; align-items: center; padding: 6px 2px; }
    .as-typing i {
      width: 7px; height: 7px; border-radius: 50%;
      background: var(--pri);
      animation: as-dot 1.3s ease-in-out infinite;
      display: block;
    }
    .as-typing i:nth-child(2) { animation-delay: .18s; }
    .as-typing i:nth-child(3) { animation-delay: .36s; }

    /* ===== Action pills ===== */
    .as-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .as-action {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 4px 11px; border-radius: 999px;
      font-size: 11.5px; font-weight: 700;
      background: color-mix(in srgb, var(--pri) 12%, var(--soft));
      color: var(--pri);
      border: 1px solid color-mix(in srgb, var(--pri) 30%, transparent);
      animation: as-pop-in .38s cubic-bezier(.34,1.56,.64,1) both;
    }
    .as-action::before { content: '✓'; font-size: 10px; font-weight: 800; }

    /* ===== People cards ===== */
    .as-people { list-style: none; padding: 0; margin: 12px 0 0; display: grid; gap: 8px; }
    .as-person {
      display: flex; gap: 10px; align-items: center;
      padding: 10px 12px;
      background: var(--soft);
      border-radius: 12px;
      border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
      border-left: 3px solid var(--pri);
      min-width: 0;
      transition: transform .15s ease, box-shadow .2s ease;
      animation: as-pop-in .38s cubic-bezier(.34,1.56,.64,1) both;
    }
    .as-person:hover {
      transform: translateX(2px);
      box-shadow: 0 4px 12px -5px color-mix(in srgb, var(--pri) 40%, transparent);
    }
    .as-person-av {
      width: 34px; height: 34px; border-radius: 50%; flex: none;
      display: grid; place-items: center;
      font-weight: 800; font-size: 12.5px; color: #fff;
      background: linear-gradient(135deg, #38bdf8, #8b5cf6);
    }
    .as-person-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .as-person-name {
      display: block; font-weight: 700; font-size: 13.5px; color: var(--tx);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .as-person-name a { color: var(--pri); text-decoration: none; }
    .as-person-name a:hover { text-decoration: underline; }
    .as-person-role {
      display: block; font-size: 12px; color: var(--mut);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .as-person-band {
      flex: none; font-size: 11px; font-weight: 700;
      padding: 3px 9px; border-radius: 999px;
      background: color-mix(in srgb, var(--pri) 15%, transparent);
      color: var(--pri); white-space: nowrap;
    }

    /* ===== Draft cards ===== */
    .as-draft {
      margin-top: 10px; display: grid; gap: 8px;
      padding: 12px;
      background: var(--soft);
      border-radius: 12px;
      border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
      border-left: 3px solid var(--acc, #8b5cf6);
      animation: as-pop-in .38s cubic-bezier(.34,1.56,.64,1) both;
    }
    .as-draft-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .as-draft-to { font-weight: 700; font-size: 13px; color: var(--tx); }
    .as-draft-to span { color: var(--mut); font-weight: 500; }
    .as-draft textarea {
      width: 100%;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 10px 12px;
      font: inherit; font-size: 13px; color: var(--tx);
      resize: vertical; line-height: 1.55;
      min-height: 96px; max-height: 220px;
      outline: 0;
    }
    .as-draft textarea:focus {
      border-color: var(--pri);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--pri) 18%, transparent);
    }
    .as-draft-actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .as-draft-actions .btn.sm {
      padding: 6px 12px; font-size: 12px; border-radius: 999px; font-weight: 600;
    }
    .as-draft-note {
      font-size: 11.5px; color: var(--mut); margin-top: 8px;
      display: flex; align-items: center; gap: 5px; line-height: 1.4;
    }
    .as-copy { transition: background .2s ease, color .2s ease, border-color .2s ease; }
    .as-copy.copied {
      background: var(--green) !important;
      color: #fff !important;
      border-color: var(--green) !important;
    }

    /* ===== Suggestion chips ===== */
    .as-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
    .as-chip {
      display: inline-flex; align-items: center; gap: 6px;
      border: 1px solid color-mix(in srgb, var(--pri) 25%, var(--line));
      background: var(--surface);
      color: var(--tx);
      border-radius: 999px;
      padding: 8px 14px;
      font: inherit; font-size: 13px; font-weight: 600;
      cursor: pointer; text-align: left;
      transition: all .18s ease;
      line-height: 1.35;
    }
    .as-chip:hover {
      border-color: var(--pri);
      color: var(--pri);
      transform: translateY(-1px);
      box-shadow: 0 4px 12px -6px color-mix(in srgb, var(--pri) 50%, transparent);
    }
    .as-chip:active { transform: translateY(0) scale(.98); }
    .as-chip::before { content: '💡'; font-size: 13px; flex: none; }

    /* ===== Empty state ===== */
    .as-empty {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 10px; padding: 48px 20px; text-align: center;
      background: linear-gradient(165deg,
        color-mix(in srgb, var(--pri) 8%, var(--surface)),
        var(--surface) 65%);
      border: 1px dashed color-mix(in srgb, var(--pri) 25%, var(--line));
      border-radius: 18px;
      margin: 8px 0;
    }
    .as-empty-icon { font-size: 42px; opacity: .85; }
    .as-empty h3 { font-size: 16px; margin: 0; color: var(--tx); }
    .as-empty p { margin: 0; color: var(--mut); font-size: 13px; max-width: 340px; line-height: 1.5; }

    /* ===== Retry ===== */
    .as-retry {
      display: inline-flex; align-items: center; gap: 6px;
      margin-top: 10px; padding: 6px 13px;
      border: 1px solid var(--red); background: transparent; color: var(--red);
      border-radius: 999px; font-size: 12px; font-weight: 600;
      cursor: pointer; transition: all .18s ease;
    }
    .as-retry:hover { background: var(--red); color: #fff; }

    /* ================================================================
       DESKTOP COMPOSER — Inline Single-Bar Layout
       ================================================================ */
    .as-composer {
      position: sticky;
      bottom: 16px;
      z-index: 20;
      margin-top: 8px;
    }
    .as-composer-box {
      display: flex;
      align-items: flex-end;
      gap: 8px;
      background: var(--surface);
      border: 1.5px solid var(--line);
      border-radius: 20px;
      padding: 8px 8px 8px 14px;
      box-shadow:
        0 10px 30px -14px rgba(0, 0, 0, .32),
        0 2px 6px -2px rgba(0, 0, 0, .08);
      transition: border-color .18s ease, box-shadow .18s ease;
    }
    .as-composer-box:focus-within {
      border-color: var(--pri);
      box-shadow:
        0 0 0 3px color-mix(in srgb, var(--pri) 18%, transparent),
        0 10px 30px -14px rgba(0, 0, 0, .32);
    }

    .as-input-wrap {
      position: relative;
      flex: 1 1 auto;
      min-width: 0;
    }
    .as-composer textarea {
      width: 100%;
      background: transparent;
      border: 0;
      outline: 0;
      padding: 10px 52px 10px 2px;
      font: inherit;
      font-size: 14.5px;
      color: var(--tx);
      resize: none;
      min-height: 44px;
      max-height: 160px;
      line-height: 1.5;
      display: block;
      overflow-y: auto;
      margin: 0;
    }
    .as-composer textarea::placeholder { color: var(--mut); }

    .as-char-count {
      position: absolute;
      right: 4px;
      bottom: 12px;
      font-size: 10.5px;
      color: var(--mut);
      font-weight: 600;
      pointer-events: none;
      font-variant-numeric: tabular-nums;
      transition: opacity .15s ease;
    }
    .as-char-count.warn { color: var(--gold); }
    .as-char-count.over { color: var(--red); }

    .as-composer-controls {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: none;
      padding-bottom: 2px;
    }

    /* Clear button — clean icon ghost */
    .as-btn-clear {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      padding: 0;
      border-radius: 50%;
      border: 0;
      background: transparent;
      color: var(--mut);
      cursor: pointer;
      transition: background .16s ease, color .16s ease, transform .12s ease;
    }
    .as-btn-clear:hover:not(:disabled) {
      background: color-mix(in srgb, #ef4444 12%, transparent);
      color: #ef4444;
    }
    .as-btn-clear:active:not(:disabled) { transform: scale(.94); }
    .as-btn-clear:disabled { opacity: .35; cursor: default; }

    /* Send button — vibrant gradient pill on desktop */
    .as-btn-send {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 0 18px;
      height: 40px;
      border-radius: 999px;
      border: 0;
      background: linear-gradient(135deg, var(--pri), #8b5cf6);
      color: #fff;
      font: inherit;
      font-weight: 700;
      font-size: 13.5px;
      cursor: pointer;
      box-shadow: 0 6px 16px -6px color-mix(in srgb, var(--pri) 70%, transparent);
      transition: transform .15s ease, filter .15s ease, box-shadow .15s ease;
    }
    .as-btn-send svg { width: 16px; height: 16px; flex: none; }
    .as-btn-send:hover:not(:disabled) {
      transform: translateY(-1px);
      filter: brightness(1.07);
    }
    .as-btn-send:active:not(:disabled) { transform: scale(.96); }
    .as-btn-send:disabled { opacity: .5; cursor: not-allowed; box-shadow: none; }
    .as-btn-send.spinning span { display: none; }
    .as-btn-send.spinning svg { display: none; }
    .as-btn-send.spinning::before {
      content: '';
      width: 15px;
      height: 15px;
      border: 2.2px solid #fff;
      border-top-color: transparent;
      border-radius: 50%;
      animation: as-spin .8s linear infinite;
      display: inline-block;
    }

    /* ===== Scroll to bottom ===== */
    .as-scroll-btn {
      position: fixed;
      right: 24px;
      bottom: 110px;
      width: 40px;
      height: 40px;
      border-radius: 50%;
      border: 1px solid var(--pri);
      background: var(--surface);
      color: var(--pri);
      cursor: pointer;
      display: grid;
      place-items: center;
      opacity: 0;
      transform: translateY(8px);
      transition: opacity .2s ease, transform .2s ease;
      pointer-events: none;
      z-index: 25;
      box-shadow: 0 6px 18px -6px color-mix(in srgb, var(--pri) 45%, transparent);
      font-weight: 800;
      font-size: 15px;
    }
    .as-scroll-btn.show { opacity: 1; transform: none; pointer-events: auto; }
    .as-scroll-btn:hover { background: var(--pri); color: #fff; }

    /* ===== Animations ===== */
    @keyframes as-fade-up { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
    @keyframes as-pop-in { from { opacity: 0; transform: scale(.95) translateY(5px); } to { opacity: 1; transform: none; } }
    @keyframes as-dot { 0%, 60%, 100% { transform: translateY(0); opacity: .4; } 30% { transform: translateY(-4px); opacity: 1; } }
    @keyframes as-spin { to { transform: rotate(360deg); } }

    /* ================================================================
       MOBILE & TABLET — Fixed Native App Dock
       ================================================================ */
    @media (max-width: 960px) {
      #as-root {
        max-width: 100%;
        padding-bottom: 148px;
      }

      /* Fixed dock above bottom tabbar */
      .as-composer {
        position: fixed;
        left: 0;
        right: 0;
        bottom: calc(62px + env(safe-area-inset-bottom, 0px));
        margin: 0;
        padding: 10px 12px;
        background: color-mix(in srgb, var(--bg) 92%, transparent);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        border-top: 1px solid var(--line);
        box-shadow: 0 -10px 30px -18px rgba(0, 0, 0, .4);
        z-index: 60;
      }
      .as-composer-box {
        border-radius: 24px;
        padding: 5px 5px 5px 14px;
        gap: 4px;
        box-shadow: 0 4px 16px -8px rgba(0, 0, 0, .25);
      }
      .as-composer textarea {
        font-size: 16px; /* prevent iOS auto-zoom */
        min-height: 40px;
        max-height: 108px;
        padding: 9px 42px 9px 0;
      }
      .as-char-count {
        right: 2px;
        bottom: 11px;
        font-size: 10px;
        opacity: .75;
      }
      .as-composer-controls {
        gap: 4px;
        padding-bottom: 0;
      }

      /* Circular icon-only buttons on mobile */
      .as-btn-clear {
        width: 38px;
        height: 38px;
      }
      .as-btn-clear svg { width: 16px; height: 16px; }

      .as-btn-send {
        width: 42px;
        height: 42px;
        padding: 0;
        border-radius: 50%;
        gap: 0;
      }
      .as-btn-send span { display: none; }
      .as-btn-send svg { width: 19px; height: 19px; }

      .as-scroll-btn {
        right: 14px;
        bottom: calc(138px + env(safe-area-inset-bottom, 0px));
        width: 36px;
        height: 36px;
        font-size: 13px;
      }

      /* Compact hero */
      #as-root .hero h1 { font-size: 22px; }
      #as-root .hero .sub { font-size: 13px; line-height: 1.45; }

      /* Horizontal scrollable suggestion chips */
      .as-chips {
        flex-wrap: nowrap;
        overflow-x: auto;
        gap: 8px;
        padding: 2px 2px 8px;
        margin: 0 -2px;
        -webkit-overflow-scrolling: touch;
        scroll-snap-type: x proximity;
        scrollbar-width: none;
      }
      .as-chips::-webkit-scrollbar { display: none; }
      .as-chip {
        flex: 0 0 auto;
        max-width: 80vw;
        white-space: normal;
        text-align: left;
        font-size: 12.5px;
        padding: 8px 12px;
        scroll-snap-align: start;
      }

      /* Compact messages */
      .as-log { gap: 12px; }
      .as-row { gap: 8px; }
      .as-avatar { width: 28px; height: 28px; font-size: 13px; }
      .as-bubble-wrap { max-width: calc(100% - 36px); }
      .as-row.me .as-bubble-wrap { max-width: 82%; }
      .as-msg { font-size: 14px; padding: 10px 13px; border-radius: 16px; }

      /* People cards */
      .as-person { padding: 9px 10px; gap: 8px; border-radius: 10px; }
      .as-person-av { width: 30px; height: 30px; font-size: 11.5px; }
      .as-person-name { font-size: 13px; }
      .as-person-role { font-size: 11.5px; }
      .as-person-band { font-size: 10px; padding: 2px 7px; }

      /* Draft cards */
      .as-draft { padding: 10px; border-radius: 12px; }
      .as-draft textarea { font-size: 13px; min-height: 88px; padding: 9px 10px; }
      .as-draft-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .as-draft-actions .btn.sm { justify-content: center; min-height: 36px; padding: 6px 10px; }

      .as-empty { padding: 36px 16px; border-radius: 14px; }
      .as-empty-icon { font-size: 36px; }
      .as-empty h3 { font-size: 15px; }
      .as-empty p { font-size: 12.5px; }
    }

    @media (max-width: 380px) {
      .as-avatar { width: 26px; height: 26px; font-size: 12px; }
      .as-bubble-wrap { max-width: calc(100% - 34px); }
      .as-row.me .as-bubble-wrap { max-width: 84%; }
      .as-msg { font-size: 13.5px; padding: 9px 12px; }
      .as-person-band { display: none; }
      .as-composer { padding: 8px 10px; }
    }

    @media (prefers-reduced-motion: reduce) {
      .as-msg, .as-row, .as-action, .as-person, .as-draft, .as-typing i {
        animation: none !important;
      }
      .as-person, .as-chip, .as-composer textarea, .as-scroll-btn, .as-copy, .as-retry, .as-msg,
      .as-btn-send, .as-btn-clear, .as-composer-box {
        transition: none !important;
      }
    }
  </style>`);

  /* ================================================================
     NAV INJECTION
     ================================================================ */
  for (const sel of ['#nav', '#tabs']) {
    const h = $(sel);
    if (h) h.insertAdjacentHTML('beforeend', `<a href="#/assistant" data-nav="assistant">${ICON}<span>Assistant</span></a>`);
  }
  TITLES.assistant = 'Assistant';

  /* ================================================================
     BODY CLASS SYNC (hide FABs on Assistant page)
     ================================================================ */
  const syncAsPageClass = () => {
    document.body.classList.toggle('as-page', !!document.getElementById('as-root'));
  };
  try {
    const viewEl = document.getElementById('view') || document.body;
    const mo = new MutationObserver(syncAsPageClass);
    mo.observe(viewEl, { childList: true, subtree: true });
    syncAsPageClass();
  } catch { /* ignore */ }

  /* ================================================================
     CONSTANTS & STATE
     ================================================================ */
  const IDEAS = [
    'Shortlist 5 senior people at my top company and draft referral messages for Software Engineer',
    'Who are my most senior AI contacts?',
    'Give me an overview of my network',
    'What follow-ups are due today?'
  ];

  const LOG_KEY = 'assistant_log_v1';
  let LOG = [];

  try {
    const saved = ss(LOG_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) LOG = parsed;
    }
  } catch { /* ignore corrupt data */ }

  const saveLog = () => {
    try { ssv(LOG_KEY, JSON.stringify(LOG.slice(-30))); } catch { /* ignore quota */ }
  };

  /* ================================================================
     HELPERS
     ================================================================ */
  const fmtTime = ts => {
    if (!ts) return '';
    const d = new Date(ts);
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${m} ${ampm}`;
  };

  const initials = name => (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';

  const hueOf = s => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return 200 + (h % 100);
  };

  const linkify = text => String(text || '').split(/(https?:\/\/[^\s]+)/g).map((part, i) => {
    if (i % 2 === 0) return esc(part).replace(/\n/g, '<br>');
    return `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>`;
  }).join('');

  /* ================================================================
     BOT MESSAGE RENDERER
     ================================================================ */
  const botHtml = m => {
    if (m.pending) {
      return `<div class="as-typing" aria-label="Assistant is typing"><i></i><i></i><i></i></div>`;
    }
    const cls = m.error ? 'as-msg bot error' : 'as-msg bot';
    const content = m.text ? linkify(m.text) : '';

    const actions = m.actions && m.actions.length
      ? `<div class="as-actions">${m.actions.map(a => `<span class="as-action">${esc(a)}</span>`).join('')}</div>`
      : '';

    const people = m.people && m.people.length
      ? `<ul class="as-people">${m.people.map(p => `
          <li class="as-person">
            <span class="as-person-av" style="background:linear-gradient(135deg,hsl(${hueOf(p.name || '')} 72% 55%),hsl(${hueOf(p.name || '') + 40} 65% 42%))">${esc(initials(p.name))}</span>
            <div class="as-person-info">
              <span class="as-person-name">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.name)}</a>` : esc(p.name)}</span>
              <span class="as-person-role">${esc(p.position) || '-'} at ${esc(p.company) || '-'}</span>
            </div>
            <span class="as-person-band">${esc(p.band)} yrs</span>
          </li>`).join('')}</ul>`
      : '';

    const drafts = m.drafts && m.drafts.length
      ? m.drafts.map(d => `
          <div class="as-draft">
            <div class="as-draft-head">
              <div class="as-draft-to">${esc(d.name)} <span>— draft message</span></div>
            </div>
            <textarea rows="4" readonly aria-label="Draft message for ${esc(d.name)}">${esc(d.message)}</textarea>
            <div class="as-draft-actions">
              <button type="button" class="btn sm as-copy" data-copy>📋 Copy</button>
              <button type="button" class="btn sm" data-select-draft>Select all</button>
            </div>
          </div>`).join('') +
        `<div class="as-draft-note"><span>🔒</span><span>Drafts only. Review each one and send it yourself.</span></div>`
      : '';

    const retry = m.error
      ? `<button type="button" class="as-retry" data-retry="${esc(m._retryText || '')}">↻ Try again</button>`
      : '';

    return `<div class="${cls}">${content}${actions}${people}${drafts}${retry}</div>`;
  };

  /* ================================================================
     PAGE: ASSISTANT
     ================================================================ */
  pages.assistant = async () => {
    view().innerHTML = `
      <div id="as-root">
        <div class="hero">
          <div>
            <h1>Assistant</h1>
            <p class="sub">Ask in plain English. The assistant searches your network, manages your shortlist, writes referral drafts and adds people to Follow-ups. It never sends anything.</p>
          </div>
        </div>

        <div class="as-chips" id="as-ideas"></div>
        <div class="as-log" id="as-log" role="log" aria-live="polite"></div>

        <div class="as-composer" id="as-composer">
          <div class="as-composer-box">
            <div class="as-input-wrap">
              <textarea id="as-in" rows="1" maxlength="600" placeholder="Ask something, e.g. Shortlist 3 senior people at Acme and draft messages for ML Engineer"></textarea>
              <span class="as-char-count" id="as-char-count">0/600</span>
            </div>
            <div class="as-composer-controls">
              <button type="button" class="as-btn-clear" id="as-clear" aria-label="Clear conversation" title="Clear conversation">
                ${TRASH_ICON}
              </button>
              <button type="button" class="as-btn-send" id="as-go" aria-label="Send message" title="Send message">
                ${SEND_ICON}<span>Send</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <button type="button" class="as-scroll-btn" id="as-scroll" aria-label="Scroll to latest message" title="Scroll to latest">↓</button>
    `;

    const root = $('#as-root');
    const log = $('#as-log');
    const inputEl = $('#as-in');
    const goBtn = $('#as-go');
    const clearBtn = $('#as-clear');
    const chipsEl = $('#as-ideas');
    const charEl = $('#as-char-count');
    const scrollBtn = $('#as-scroll');

    const me = () => ({
      name: (ls('pro_name') || '').trim(),
      about: (ls('pro_about') || '').trim()
    });

    /* ================================================================
       RENDER LOG
       ================================================================ */
    const renderLog = () => {
      if (!log) return;
      if (!LOG.length) {
        log.innerHTML = `
          <div class="as-empty">
            <div class="as-empty-icon">💬</div>
            <h3>Ask me anything about your network</h3>
            <p>I can search your connections, shortlist people, draft referral messages, and track follow-ups — all without sending anything on your behalf.</p>
          </div>`;
        return;
      }
      log.innerHTML = LOG.map(m => {
        const ts = m.ts ? `<span class="as-meta">${fmtTime(m.ts)}</span>` : '';
        if (m.role === 'user') {
          return `
            <div class="as-row me">
              <div class="as-avatar me" aria-hidden="true">👤</div>
              <div class="as-bubble-wrap">
                <div class="as-msg me">${esc(m.text)}</div>
                ${ts}
              </div>
            </div>`;
        }
        return `
          <div class="as-row">
            <div class="as-avatar bot" aria-hidden="true">🤖</div>
            <div class="as-bubble-wrap">
              ${botHtml(m)}
              ${ts}
            </div>
          </div>`;
      }).join('');

      requestAnimationFrame(() => {
        if (LOG[LOG.length - 1]?.pending) {
          log.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        }
      });
    };

    /* ================================================================
       SUGGESTION CHIPS
       ================================================================ */
    const renderChips = () => {
      if (!chipsEl) return;
      if (LOG.length) {
        chipsEl.innerHTML = '';
        chipsEl.style.display = 'none';
        return;
      }
      chipsEl.style.display = '';
      chipsEl.innerHTML = IDEAS.map(t => `<button type="button" class="as-chip" data-idea="${esc(t)}">${esc(t)}</button>`).join('');
    };

    /* ================================================================
       AUTO-GROW + CHAR COUNTER
       ================================================================ */
    const autoGrow = () => {
      if (!inputEl) return;
      inputEl.style.height = 'auto';
      const max = window.innerWidth <= 960 ? 108 : 160;
      inputEl.style.height = Math.min(max, Math.max(40, inputEl.scrollHeight)) + 'px';
    };

    const updateChar = () => {
      if (!charEl || !inputEl) return;
      const n = inputEl.value.length;
      charEl.textContent = `${n}/600`;
      charEl.classList.remove('warn', 'over');
      if (n > 550) charEl.classList.add('over');
      else if (n > 450) charEl.classList.add('warn');
      /* Hide counter when empty on desktop for cleaner look */
      if (window.innerWidth > 960) {
        charEl.style.opacity = n === 0 ? '0' : '1';
      }
    };

    if (inputEl) {
      inputEl.addEventListener('input', () => { autoGrow(); updateChar(); });
      updateChar();
    }

    /* ================================================================
       SCROLL BUTTON
       ================================================================ */
    const updateScrollBtn = () => {
      if (!scrollBtn || !root || !document.body.contains(root)) return;
      const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 300;
      scrollBtn.classList.toggle('show', !nearBottom && LOG.length > 1);
    };

    const onScroll = () => {
      if (!document.body.contains(root)) {
        window.removeEventListener('scroll', onScroll);
        return;
      }
      updateScrollBtn();
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    if (scrollBtn) {
      scrollBtn.onclick = () => {
        log?.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      };
    }

    /* ================================================================
       PAINT
       ================================================================ */
    const paint = () => {
      renderLog();
      renderChips();
      updateScrollBtn();
    };

    /* ================================================================
       SEND
       ================================================================ */
    let busy = false;
    const send = async text => {
      text = (text || '').trim();
      if (!text || busy) return;
      busy = true;
      if (goBtn) { goBtn.disabled = true; goBtn.classList.add('spinning'); }
      if (inputEl) inputEl.value = '';
      autoGrow();
      updateChar();

      const history = LOG.filter(m => !m.pending && !m.error).slice(-6).map(m => ({ role: m.role, text: m.text }));
      LOG.push({ role: 'user', text, ts: Date.now() });
      LOG.push({ role: 'assistant', text: '', pending: true, ts: Date.now() });
      saveLog();
      paint();

      try {
        const r = await post('/assistant', {
          message: text,
          history,
          sender: me(),
          today: today()
        });
        LOG[LOG.length - 1] = {
          role: 'assistant',
          text: r.reply || '',
          actions: r.actions || [],
          people: r.people || [],
          drafts: r.drafts || [],
          ts: Date.now()
        };
      } catch (x) {
        LOG[LOG.length - 1] = {
          role: 'assistant',
          text: 'Sorry, that did not work: ' + (x.message || 'unknown error'),
          error: true,
          _retryText: text,
          ts: Date.now()
        };
      }

      busy = false;
      if (goBtn) { goBtn.disabled = false; goBtn.classList.remove('spinning'); }
      saveLog();
      paint();
      if (inputEl && window.innerWidth > 960) inputEl.focus();
    };

    /* ================================================================
       EVENT WIRING
       ================================================================ */
    if (goBtn) goBtn.onclick = () => send(inputEl?.value || '');

    if (inputEl) {
      inputEl.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          send(e.target.value);
        }
      });
    }

    if (clearBtn) {
      clearBtn.onclick = () => {
        if (!LOG.length) return;
        if (!confirm('Clear the conversation? This cannot be undone.')) return;
        LOG = [];
        saveLog();
        paint();
        toast('Conversation cleared', 'success');
      };
    }

    /* Chips (delegated) */
    if (chipsEl) {
      chipsEl.addEventListener('click', e => {
        const chip = e.target.closest('[data-idea]');
        if (!chip) return;
        send(chip.dataset.idea);
      });
    }

    /* Log actions (delegated) */
    if (log) {
      log.addEventListener('click', async e => {
        const copyBtn = e.target.closest('[data-copy]');
        if (copyBtn) {
          const draft = copyBtn.closest('.as-draft');
          const ta = draft?.querySelector('textarea');
          if (!ta) return;
          const val = ta.value;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(val);
            } else {
              ta.focus(); ta.select(); document.execCommand('copy');
            }
            const orig = copyBtn.textContent;
            copyBtn.classList.add('copied');
            copyBtn.textContent = '✓ Copied';
            setTimeout(() => {
              if (copyBtn.isConnected) {
                copyBtn.textContent = orig;
                copyBtn.classList.remove('copied');
              }
            }, 1400);
            toast('Draft copied', 'success');
          } catch {
            toast('Could not copy', 'error');
          }
          return;
        }

        const selBtn = e.target.closest('[data-select-draft]');
        if (selBtn) {
          const draft = selBtn.closest('.as-draft');
          const ta = draft?.querySelector('textarea');
          if (ta) {
            ta.focus();
            ta.select();
            try { ta.setSelectionRange(0, ta.value.length); } catch { /* ignore */ }
          }
          return;
        }

        const retryBtn = e.target.closest('[data-retry]');
        if (retryBtn) {
          const txt = retryBtn.dataset.retry || '';
          if (txt) {
            for (let i = LOG.length - 1; i >= 0; i--) {
              if (LOG[i].error) { LOG.splice(i, 1); break; }
            }
            saveLog();
            paint();
            send(txt);
          }
          return;
        }
      });
    }

    /* Initial paint */
    paint();
  };

  /* ================================================================
     INITIAL ROUTE CHECK
     ================================================================ */
  if (location.hash.startsWith('#/assistant')) route();
})();