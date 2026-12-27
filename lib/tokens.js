const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('../db');          // ← MUST be `const pool = ...`, not `{ pool }`
const env = require('./env');

const ACCESS_COOKIE = 'auth_access';
const REFRESH_COOKIE = 'auth_refresh';

const cookieBase = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
};

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function setCookies(res, accessToken, refreshToken) {
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...cookieBase,
    maxAge: 60 * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...cookieBase,
    maxAge: env.REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearCookies(res) {
  // Aggressive clear: sets both maxAge=0 and expires=epoch.
  // This works reliably across all browsers / proxies.
  res.cookie(ACCESS_COOKIE, '', {
    ...cookieBase,
    maxAge: 0,
    expires: new Date(0),
  });
  res.cookie(REFRESH_COOKIE, '', {
    ...cookieBase,
    maxAge: 0,
    expires: new Date(0),
  });
}

function signAccess(user, sessionId) {
  return jwt.sign(
    { sub: user.id, role: user.role, sid: sessionId },
    env.JWT_SECRET,
    {
      expiresIn: env.ACCESS_TOKEN_TTL,
      issuer: 'networkingai',
      audience: 'web',
    }
  );
}

function verifyAccess(token) {
  try {
    return jwt.verify(token, env.JWT_SECRET, {
      issuer: 'networkingai',
      audience: 'web',
    });
  } catch {
    return null;
  }
}

function randomRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

// ---------- createSession ----------
async function createSession(user, req, res) {
  const refresh = randomRefreshToken();

  const { rows } = await pool.query(
    `INSERT INTO sessions (user_id, refresh_token_hash, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [
      user.id,
      hashToken(refresh),
      new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000),
      req.ip || null,
      (req.get('user-agent') || '').slice(0, 300) || null,
    ]
  );

  const sessionId = rows[0].id;
  const access = signAccess(user, sessionId);

  setCookies(res, access, refresh);
  return { access, refresh, sessionId };
}

// ---------- rotateSession ----------
async function rotateSession(refresh, req, res) {
  const tokenHash = hashToken(refresh);

  const { rows } = await pool.query(
    `SELECT s.*, u.id AS u_id, u.role AS u_role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.refresh_token_hash = $1`,
    [tokenHash]
  );

  if (!rows.length) throw new Error('Invalid refresh token.');
  const session = rows[0];

  if (session.revoked_at) {
    // Refresh token reuse — revoke all sessions for this user.
    await pool.query(
      'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [session.user_id]
    );
    throw new Error('Refresh token reuse detected.');
  }

  if (new Date(session.expires_at) <= new Date()) {
    throw new Error('Refresh token expired.');
  }

  const nextRefresh = randomRefreshToken();

  const { rows: nextRows } = await pool.query(
    `INSERT INTO sessions (user_id, refresh_token_hash, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [
      session.user_id,
      hashToken(nextRefresh),
      new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000),
      req.ip || null,
      (req.get('user-agent') || '').slice(0, 300) || null,
    ]
  );

  await pool.query(
    'UPDATE sessions SET revoked_at = now(), replaced_by_id = $1 WHERE id = $2',
    [nextRows[0].id, session.id]
  );

  const user = { id: session.u_id, role: session.u_role };
  const access = signAccess(user, nextRows[0].id);

  setCookies(res, access, nextRefresh);
  return { user, access, refresh: nextRefresh, sessionId: nextRows[0].id };
}

// ---------- resolveAuth ----------
// FIX: the access JWT alone is not trusted. We also verify that the
// session row it points to is still active (revoked_at IS NULL and
// expires_at > now). Without this check, a revoked session's access
// cookie would still be accepted for up to ACCESS_TOKEN_TTL (1h),
// which is why logout appeared "not to work".
async function resolveAuth(req, res) {
  const access = req.cookies?.[ACCESS_COOKIE];

  if (access) {
    const payload = verifyAccess(access);

    if (payload && payload.sid) {
      const { rows } = await pool.query(
        `SELECT 1
         FROM sessions
         WHERE id = $1
           AND revoked_at IS NULL
           AND expires_at > now()`,
        [payload.sid]
      );

      if (rows.length) {
        return {
          userId: payload.sub,
          role: payload.role,
          sessionId: payload.sid,
        };
      }
      // Session was revoked (logout) or expired → fall through.
    }
  }

  // Access cookie missing/invalid/revoked → try refresh cookie.
  const refresh = req.cookies?.[REFRESH_COOKIE];
  if (!refresh) return null;

  const { rows } = await pool.query(
    'SELECT * FROM sessions WHERE refresh_token_hash = $1',
    [hashToken(refresh)]
  );
  const session = rows[0];

  if (
    !session ||
    session.revoked_at ||
    new Date(session.expires_at) <= new Date()
  ) {
    clearCookies(res);
    return null;
  }

  const { rows: userRows } = await pool.query(
    'SELECT id, role FROM users WHERE id = $1',
    [session.user_id]
  );
  const user = userRows[0];

  if (!user) {
    clearCookies(res);
    return null;
  }

  const newAccess = signAccess(user, session.id);
  setCookies(res, newAccess, refresh); // keep the same refresh token

  return { userId: user.id, role: user.role, sessionId: session.id };
}

// ---------- revokeSession ----------
async function revokeSession(req, res) {
  const access = req.cookies?.[ACCESS_COOKIE];

  if (access) {
    const payload = verifyAccess(access);
    if (payload?.sid) {
      await pool.query(
        'UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
        [payload.sid]
      );
    }
  }

  const refresh = req.cookies?.[REFRESH_COOKIE];
  if (refresh) {
    await pool.query(
      'UPDATE sessions SET revoked_at = now() WHERE refresh_token_hash = $1 AND revoked_at IS NULL',
      [hashToken(refresh)]
    );
  }

  clearCookies(res);
}

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  createSession,
  rotateSession,
  resolveAuth,
  revokeSession,
  clearCookies,
};