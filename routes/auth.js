const express = require('express');
const argon2 = require('argon2');
const passport = require('passport');

const pool = require('../db');
const env = require('../lib/env');
const { asyncHandler, HttpError } = require('../lib/http');
const { consume } = require('../lib/rateLimit');
const { normalizePhone } = require('../lib/phone');
const { sendOtp, verifyOtp } = require('../lib/otp');
const {
  createSession,
  rotateSession,
  revokeSession,
  clearCookies,
} = require('../lib/tokens');
const { publicUser } = require('../lib/serializers');
const { requireAuth } = require('../lib/middleware');

const router = express.Router();

// Provider configuration: enabled status + scope for the redirect URL.
// Passing scope here (in addition to the strategy config) guarantees
// Google always receives a `scope` query parameter.
const PROVIDERS = {
  google: {
    scope: ['profile', 'email'],
    enabled: () =>
      Boolean(
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ),
  },
  github: {
    scope: ['user:email'],
    enabled: () =>
      Boolean(
        process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
      ),
  },
  linkedin: {
    scope: ['openid', 'profile', 'email'],
    enabled: () =>
      Boolean(
        process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET
      ),
  },
};

function isAdminEmail(email) {
  return Boolean(email) && env.ADMIN_EMAILS.includes(email.toLowerCase());
}

function logLogin(userId, provider, req) {
  return pool.query(
    `INSERT INTO login_events (user_id, provider, success, ip, user_agent)
     VALUES ($1, $2, true, $3, $4)`,
    [
      userId,
      provider,
      req.ip || null,
      (req.get('user-agent') || '').slice(0, 300) || null,
    ]
  );
}

// ---------- Phone OTP ----------
router.post(
  '/send-otp',
  asyncHandler(async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    await sendOtp({ phone, req });
    res.json({ ok: true });
  })
);

router.post(
  '/verify-otp',
  asyncHandler(async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code || '').trim();
    await verifyOtp({ phone, code, req });

    let { rows } = await pool.query(
      'SELECT * FROM users WHERE phone = $1',
      [phone]
    );
    let user = rows[0];

    if (!user) {
      const created = await pool.query(
        `INSERT INTO users
           (phone, phone_verified_at, name, role, last_login_at, last_seen_at)
         VALUES ($1, now(), 'Phone member', 'USER', now(), now())
         RETURNING *`,
        [phone]
      );
      user = created.rows[0];
    } else {
      const updated = await pool.query(
        `UPDATE users
         SET phone_verified_at = COALESCE(phone_verified_at, now()),
             last_login_at = now(),
             last_seen_at = now()
         WHERE id = $1
         RETURNING *`,
        [user.id]
      );
      user = updated.rows[0];
    }

    await logLogin(user.id, 'PHONE', req);
    // Phone OTP IS the login flow — create the session here.
    await createSession(user, req, res);
    res.json({ ok: true, user: publicUser(user) });
  })
);

// ---------- Email signup ----------
// Creates the account ONLY. Does NOT sign the user in.
router.post(
  '/signup',
  asyncHandler(async (req, res) => {
    await consume(`signup:ip:${req.ip || 'unknown'}`, 10, 3600);

    const name = String(req.body?.name || '').trim().slice(0, 120) || null;
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(400, 'Enter a valid email address.');
    }
    if (password.length < 10 || password.length > 128) {
      throw new HttpError(400, 'Password must be 10–128 characters.');
    }

    const { rows: existing } = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      [email]
    );
    if (existing.length) {
      throw new HttpError(409, 'An account with this email already exists.');
    }

    const passwordHash = await argon2.hash(password);
    const created = await pool.query(
      `INSERT INTO users
         (name, email, email_verified_at, password_hash, role, last_login_at, last_seen_at)
       VALUES ($1, $2, now(), $3, $4, now(), now())
       RETURNING *`,
      [name, email, passwordHash, isAdminEmail(email) ? 'ADMIN' : 'USER']
    );
    const user = created.rows[0];

    await logLogin(user.id, 'EMAIL_SIGNUP', req);

    // No createSession() on purpose — signup does NOT log the user in.
    res.status(201).json({ ok: true, user: publicUser(user) });
  })
);

// ---------- Email login ----------
router.post(
  '/login',
  asyncHandler(async (req, res) => {
    await consume(`login:ip:${req.ip || 'unknown'}`, 30, 600);

    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      throw new HttpError(400, 'Email and password are required.');
    }

    await consume(`login:email:${email}`, 10, 600);

    const { rows } = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [email]
    );
    const user = rows[0];
    if (!user || !user.password_hash) {
      throw new HttpError(401, 'Invalid email or password.');
    }

    const valid = await argon2.verify(user.password_hash, password);
    if (!valid) {
      throw new HttpError(401, 'Invalid email or password.');
    }

    const updated = await pool.query(
      'UPDATE users SET last_login_at = now(), last_seen_at = now() WHERE id = $1 RETURNING *',
      [user.id]
    );

    await logLogin(user.id, 'EMAIL', req);
    await createSession(updated.rows[0], req, res);
    res.json({ ok: true, user: publicUser(updated.rows[0]) });
  })
);

// ---------- Refresh token rotation ----------
router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const refresh = req.cookies?.auth_refresh;
    if (!refresh) return res.status(401).json({ error: 'Session expired.' });
    try {
      const rotated = await rotateSession(refresh, req, res);
      res.json({ ok: true, user: publicUser(rotated.user) });
    } catch {
      res.status(401).json({ error: 'Session expired.' });
    }
  })
);

// ---------- Logout ----------
router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    try {
      await revokeSession(req, res);
    } catch (err) {
      console.error('[logout] revokeSession failed:', err.message);
      clearCookies(res);
    }
    res.json({ ok: true });
  })
);

// ---------- Current user ----------
router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      'SELECT * FROM users WHERE id = $1',
      [req.auth.userId]
    );
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Account no longer exists.' });

    await pool.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [
      user.id,
    ]);
    res.json({ user: publicUser(user) });
  })
);

// ---------- OAuth: callback (must come before /:provider) ----------
router.get(
  '/:provider/callback',
  (req, res, next) => {
    const provider = req.params.provider;
    const cfg = PROVIDERS[provider];

    if (!cfg || !cfg.enabled()) {
      return res.redirect('/login?error=oauth_not_configured');
    }

    passport.authenticate(provider, {
      session: false,
      failureRedirect: '/login?error=oauth_failed',
    })(req, res, next);
  },
  asyncHandler(async (req, res) => {
    const profile = req.user;
    if (!profile?.provider)
      throw new HttpError(400, 'OAuth profile is incomplete.');

    const { provider, providerAccountId, email, name, avatarUrl } = profile;

    const { rows: accountRows } = await pool.query(
      'SELECT * FROM oauth_accounts WHERE provider = $1 AND provider_account_id = $2',
      [provider, String(providerAccountId)]
    );
    const account = accountRows[0];
    let user = null;

    if (account) {
      const r = await pool.query(
        'SELECT * FROM users WHERE id = $1',
        [account.user_id]
      );
      user = r.rows[0];
    } else {
      if (email) {
        const r = await pool.query(
          'SELECT * FROM users WHERE email = $1',
          [email]
        );
        user = r.rows[0];
      }
      if (!user) {
        const r = await pool.query(
          `INSERT INTO users
             (email, email_verified_at, name, avatar_url, role, last_login_at, last_seen_at)
           VALUES ($1, now(), $2, $3, $4, now(), now())
           RETURNING *`,
          [
            email || null,
            name || null,
            avatarUrl || null,
            isAdminEmail(email) ? 'ADMIN' : 'USER',
          ]
        );
        user = r.rows[0];
      }
      await pool.query(
        `INSERT INTO oauth_accounts (user_id, provider, provider_account_id, profile)
         VALUES ($1, $2, $3, $4)`,
        [user.id, provider, String(providerAccountId), JSON.stringify(profile)]
      );
    }

    const updated = await pool.query(
      `UPDATE users
       SET last_login_at = now(),
           last_seen_at = now(),
           name = COALESCE(name, $2),
           avatar_url = COALESCE(avatar_url, $3)
       WHERE id = $1
       RETURNING *`,
      [user.id, name || null, avatarUrl || null]
    );

    await logLogin(user.id, provider, req);
    // OAuth IS a login flow — create the session and redirect to dashboard.
    await createSession(updated.rows[0], req, res);
    res.redirect('/');
  })
);

// ---------- OAuth: start (must come last) ----------
router.get('/:provider', (req, res, next) => {
  const provider = req.params.provider;
  const cfg = PROVIDERS[provider];

  if (!cfg || !cfg.enabled()) {
    return res.redirect('/login?error=oauth_not_configured');
  }

  // Pass scope explicitly here so Google always receives the
  // required `scope` query parameter (fixes "Missing required
  // parameter: scope" error). The strategy config in lib/passport.js
  // also sets scope — passing it here is belt-and-suspenders.
  passport.authenticate(provider, {
    session: false,
    scope: cfg.scope,
  })(req, res, next);
});

module.exports = router;