/**
 * public/js/session.js
 *
 * Populates the top-bar user chip and wires up the logout button.
 * Safely runs whether the script is loaded with `defer`, at the end
 * of <body>, or before the DOM is ready.
 */
(() => {
  'use strict';

  function init() {
    const chip = document.getElementById('userChip');
    const btn  = document.getElementById('logoutBtn');

    // ---------- Show current user in the top bar ----------
    if (chip) {
      fetch('/api/auth/me', { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data || !data.user) return;
          chip.textContent = data.user.name || data.user.email || data.user.phone || '';
        })
        .catch(() => {
          // Non-fatal — chip simply stays empty
        });
    }

    // ---------- Wire up logout ----------
    if (!btn) return;

    let busy = false;

    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;

      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Signing out…';

      try {
        const res = await fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });

        if (!res.ok) {
          console.warn('[logout] server responded', res.status);
        }
      } catch (err) {
        console.warn('[logout] request failed:', err.message);
      }

      // Verify the cookies are really gone. If /api/auth/me still
      // returns 200, the browser kept them — force a full reload with
      // a cache-busting query so the server can clear them again.
      let stillLoggedIn = false;
      try {
        const check = await fetch('/api/auth/me', {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        stillLoggedIn = check.ok;
      } catch {
        // assume logged out
      }

      if (stillLoggedIn) {
        // Hard reload to /login?loggedout=1 — browser sends any
        // remaining cookies, server sees the revoked session, and
        // clearCookies runs again on /api/auth/me.
        window.location.href = '/login?loggedout=1&t=' + Date.now();
        return;
      }

      // Clean path — no cookies left
      window.location.replace('/login?loggedout=1');
    });

    // Restore button state if the user navigates back via bfcache
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        busy = false;
        btn.disabled = false;
      }
    });
  }

  // Run now if DOM is ready, otherwise wait for it
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();