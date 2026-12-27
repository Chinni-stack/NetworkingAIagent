const { pool } = require('../db');
const ACTIVE_MINUTES = 5;

async function getPublicStats() {
  const since = new Date(Date.now() - ACTIVE_MINUTES * 60000);
  const [total, active, verified] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS c FROM users'),
    pool.query('SELECT COUNT(*)::int AS c FROM users WHERE last_seen_at >= $1', [since]),
    pool.query(`SELECT COUNT(*)::int AS c FROM users
                WHERE phone_verified_at IS NOT NULL OR email_verified_at IS NOT NULL`),
  ]);
  return {
    totalUsers: total.rows[0].c,
    activeUsers: active.rows[0].c,
    onlineNow: active.rows[0].c,
    verifiedUsers: verified.rows[0].c,
    activeWindowMinutes: ACTIVE_MINUTES,
  };
}

async function getAdminStats() {
  const since = new Date(Date.now() - ACTIVE_MINUTES * 60000);
  const dayAgo = new Date(Date.now() - 86400000);
  const [total, active, verified, signups24h, logins24h, sessions, oauth, providers, recentUsers] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS c FROM users'),
    pool.query('SELECT COUNT(*)::int AS c FROM users WHERE last_seen_at >= $1', [since]),
    pool.query(`SELECT COUNT(*)::int AS c FROM users
                WHERE phone_verified_at IS NOT NULL OR email_verified_at IS NOT NULL`),
    pool.query('SELECT COUNT(*)::int AS c FROM users WHERE created_at >= $1', [dayAgo]),
    pool.query('SELECT COUNT(*)::int AS c FROM login_events WHERE success = true AND created_at >= $1', [dayAgo]),
    pool.query('SELECT COUNT(*)::int AS c FROM sessions WHERE revoked_at IS NULL AND expires_at > now()'),
    pool.query('SELECT COUNT(*)::int AS c FROM oauth_accounts'),
    pool.query(`SELECT provider, COUNT(*)::int AS count FROM login_events
                WHERE success = true AND created_at >= $1 GROUP BY provider`, [dayAgo]),
    pool.query(`SELECT id, name, email, phone, role, created_at, last_login_at, last_seen_at
                FROM users ORDER BY created_at DESC LIMIT 25`),
  ]);
  return {
    totals: {
      totalUsers: total.rows[0].c,
      activeUsers: active.rows[0].c,
      onlineNow: active.rows[0].c,
      verifiedUsers: verified.rows[0].c,
      signups24h: signups24h.rows[0].c,
      logins24h: logins24h.rows[0].c,
      activeSessions: sessions.rows[0].c,
      oauthAccounts: oauth.rows[0].c,
      activeWindowMinutes: ACTIVE_MINUTES,
    },
    providers: providers.rows,
    recentUsers: recentUsers.rows,
  };
}
module.exports = { getPublicStats, getAdminStats };