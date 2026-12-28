// lib/otp.js
const crypto = require('crypto');
const pool = require('../db'); // CRITICAL: not `const { pool } = ...`
const env = require('./env');
const { sendSms } = require('./sns');
const { consume } = require('./rateLimit');
const { HttpError } = require('./http');
const { normalizePhone } = require('./phone');

const OTP_TTL_MINUTES = Number(env.OTP_TTL_MINUTES) || 5;
const OTP_MAX_ATTEMPTS = Number(env.OTP_MAX_ATTEMPTS) || 5;

function hashCode(phone, code) {
  if (!env.OTP_HASH_SECRET) {
    throw new Error('OTP_HASH_SECRET is not set in the environment.');
  }
  return crypto
    .createHmac('sha256', env.OTP_HASH_SECRET)
    .update(`${phone}:${code}`)
    .digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

async function sendOtp({ phone, req }) {
  // Accepts 9876543210, 09876543210, +919876543210, etc.
  const to = normalizePhone(phone);
  const ip = (req && req.ip) || 'unknown';

  await consume(`otp:send:ip:${ip}`, 10, 600);
  await consume(`otp:send:phone:${to}`, 5, 600);

  // Invalidate any previous unconsumed OTP for this phone.
  await pool.query(
    'UPDATE otp_codes SET consumed_at = now() WHERE phone = $1 AND consumed_at IS NULL',
    [to]
  );

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashCode(to, code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  await pool.query(
    'INSERT INTO otp_codes (phone, code_hash, expires_at, ip) VALUES ($1, $2, $3, $4)',
    [to, codeHash, expiresAt, ip]
  );

  try {
    await sendSms(
      to,
      `Your verification code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes.`
    );
  } catch (err) {
    // Clean up the OTP row so the user is not left with a code they never received.
    await pool.query(
      'DELETE FROM otp_codes WHERE phone = $1 AND code_hash = $2',
      [to, codeHash]
    );
    console.error('SNS send failed:', err);
    throw new HttpError(502, 'Could not send SMS. Try again.');
  }

  return { ok: true };
}

async function verifyOtp({ phone, code, req }) {
  const to = normalizePhone(phone);
  const ip = (req && req.ip) || 'unknown';

  await consume(`otp:verify:ip:${ip}`, 20, 600);
  await consume(`otp:verify:phone:${to}`, 8, 600);

  const { rows } = await pool.query(
    `SELECT * FROM otp_codes
     WHERE phone = $1 AND consumed_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC
     LIMIT 1`,
    [to]
  );

  if (!rows.length) {
    throw new HttpError(401, 'Wrong or expired code.');
  }

  const otp = rows[0];

  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too many wrong attempts. Request a new code.');
  }

  if (
    !/^\d{4,10}$/.test(String(code)) ||
    !safeEqualHex(otp.code_hash, hashCode(to, String(code)))
  ) {
    await pool.query(
      'UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1',
      [otp.id]
    );
    throw new HttpError(401, 'Wrong or expired code.');
  }

  await pool.query(
    'UPDATE otp_codes SET consumed_at = now() WHERE id = $1',
    [otp.id]
  );

  return { ok: true };
}

module.exports = { sendOtp, verifyOtp };