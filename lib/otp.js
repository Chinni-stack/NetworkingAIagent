const crypto = require('crypto');
const { pool } = require('../db');
const env = require('./env');
const { sendSms } = require('./sns');
const { consume } = require('./rateLimit');
const { HttpError } = require('./http');

function hashCode(phone, code) {
  return crypto.createHmac('sha256', env.OTP_HASH_SECRET)
    .update(`${phone}:${code}`).digest('hex');
}
function safeEqualHex(a, b) {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

async function sendOtp({ phone, req }) {
  const ip = req.ip || 'unknown';
  await consume(`otp:send:ip:${ip}`, 10, 600);
  await consume(`otp:send:phone:${phone}`, 5, 600);

  await pool.query('UPDATE otp_codes SET consumed_at = now() WHERE phone = $1 AND consumed_at IS NULL', [phone]);

  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + env.OTP_TTL_MINUTES * 60 * 1000);
  await pool.query(
    'INSERT INTO otp_codes (phone, code_hash, expires_at, ip) VALUES ($1, $2, $3, $4)',
    [phone, hashCode(phone, code), expiresAt, ip]
  );

  try {
    await sendSms(phone, `Your verification code is ${code}. It expires in ${env.OTP_TTL_MINUTES} minutes.`);
  } catch (err) {
    await pool.query('DELETE FROM otp_codes WHERE phone = $1 AND code_hash = $2', [phone, hashCode(phone, code)]);
    console.error('SNS send failed:', err);
    throw new HttpError(502, 'Could not send SMS. Try again.');
  }
}

async function verifyOtp({ phone, code, req }) {
  const ip = req.ip || 'unknown';
  await consume(`otp:verify:ip:${ip}`, 20, 600);
  await consume(`otp:verify:phone:${phone}`, 8, 600);

  const { rows } = await pool.query(
    `SELECT * FROM otp_codes
     WHERE phone = $1 AND consumed_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  if (!rows.length) throw new HttpError(401, 'Wrong or expired code.');

  const otp = rows[0];
  if (otp.attempts >= env.OTP_MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too many wrong attempts. Request a new code.');
  }

  if (!/^\d{4,10}$/.test(String(code)) || !safeEqualHex(otp.code_hash, hashCode(phone, String(code)))) {
    await pool.query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [otp.id]);
    throw new HttpError(401, 'Wrong or expired code.');
  }
  await pool.query('UPDATE otp_codes SET consumed_at = now() WHERE id = $1', [otp.id]);
}
module.exports = { sendOtp, verifyOtp };