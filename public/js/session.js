/**
 * public/js/session.js
 *
 * Top-bar user chip + logout button wiring.
 *
 * On logout:
 *   1. Fetches the user's display name (from the chip, or /api/auth/me).
 *   2. Calls POST /api/auth/logout.
 *   3. Saves a toast payload to sessionStorage.
 *   4. Redirects to /login — the login page shows the toast from the right.
 *
 * The logout button keeps its icon (no "Signing out…" text) and is
 * simply disabled while the request is in flight.
 */
(() => {
  'use strict';

  function init() {
    const chip = document.getElementById('userChip');
    const btn  = document.getElementById('logoutBtn');

    // ---------- Populate the top-bar user chip ----------
    if (chip) {
      fetch('/api/auth/me', { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data?.user) return;
          chip.textContent =
            data.user.name || data.user.email || data.user.phone || '';
        })
        .catch(() => {
          // Non-fatal — chip simply stays empty
        });
    }

    if (!btn) return;

    let busy = false;

    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;

      // Disable the button — do NOT change its text/icon.
      // The SVG icon stays visible so the UI doesn't jump.
      btn.disabled = true;
      btn.style.opacity = '0.5';

      // ---------- Capture the display name BEFORE logout ----------
      // Preference order:
      //   1. The user chip text (already loaded by /api/auth/me above)
      //   2. A fresh /api/auth/me call
      //   3. Generic fallback
      let displayName = '';

      const chipText = chip?.textContent?.trim() || '';
      if (chipText && chipText !== 'Phone member') {
        displayName = chipText;
      }

      if (!displayName) {
        try {
          const res = await fetch('/api/auth/me', {
            credentials: 'same-origin',
            cache: 'no-store',
          });
          if (res.ok) {
            const { user } = await res.json();
            if (user?.name && user.name !== 'Phone member') {
              displayName = user.name;
            }
          }
        } catch {
          // ignore — fall through to generic message
        }
      }

      // ---------- Call the logout endpoint ----------
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
      } catch {
        // Network error — still redirect. Cookies may or may not be
        // cleared, but the login page will verify auth state anyway.
      }

      // ---------- Save the toast payload for the login page ----------
      try {
        sessionStorage.setItem(
          'ni_logout_toast',
          JSON.stringify({
            name: displayName || null,
            at: Date.now(),
          })
        );
      } catch {
        // sessionStorage unavailable (private mode, quota, etc.) —
        // the toast simply won't show, no big deal
      }

      // ---------- Redirect ----------
      window.location.replace('/login?loggedout=1');
    });

    // Restore button state when the user navigates back via bfcache
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        busy = false;
        btn.disabled = false;
        btn.style.opacity = '';
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();