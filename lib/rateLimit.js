const pool = require('../db');                 // ← was: const { pool } = require('../db');
const { HttpError } = require('./http');

async function consume(key, limit, windowSeconds) {
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const expiresAt = new Date((bucket + 1) * windowSeconds * 1000);

  const { rows } = await pool.query(
    `INSERT INTO rate_limits (key, bucket, count, expires_at)
     VALUES ($1, $2, 1, $3)
     ON CONFLICT (key, bucket) DO UPDATE
       SET count = rate_limits.count + 1
     RETURNING count`,
    [key, bucket, expiresAt]
  );

  if (rows[0].count > limit) {
    throw new HttpError(429, 'Too many attempts. Please try again later.');
  }
}

module.exports = { consume };