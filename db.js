require('dotenv').config(); // no-op when there is no .env file (e.g. on Render)
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  throw new Error(
    'DATABASE_URL is missing. Add it to .env (local) or the Render environment tab.'
  );
}

const isLocal = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  max: Number(process.env.PG_POOL_MAX || 5),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  // Verified working via "SHOW search_path" in startup log below.
  options: '-c search_path=networking,public',
});

pool.on('error', (err) => {
  console.error('[db] Postgres pool error:', err.message);
});

// ---------- Startup diagnostics (read-only, no side effects) ----------
(async () => {
  try {
    await pool.query('SELECT 1');

    const sp = await pool.query('SHOW search_path');
    console.log('[db] search_path:', sp.rows[0].search_path);

    const { rows } = await pool.query(`
      SELECT schemaname, tablename
      FROM pg_tables
      WHERE tablename IN
        ('users','oauth_accounts','otp_codes','sessions','login_events','rate_limits')
      ORDER BY schemaname, tablename
    `);

    const expected = [
      'users',
      'oauth_accounts',
      'otp_codes',
      'sessions',
      'login_events',
      'rate_limits',
    ];
    const inNetworking = rows
      .filter((r) => r.schemaname === 'networking')
      .map((r) => r.tablename);
    const missing = expected.filter((t) => !inNetworking.includes(t));

    if (missing.length) {
      console.error('[db] MISSING TABLES in networking:', missing.join(', '));
      console.error('[db] Fix: run  node scripts/init-db.js');
    } else {
      console.log('[db] ✓ All 6 auth tables present in networking schema');
    }
  } catch (err) {
    console.error('[db] Startup check failed:', err.message);
  }
})();

module.exports = pool;