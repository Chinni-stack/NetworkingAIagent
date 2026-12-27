const required = ['DATABASE_URL', 'JWT_SECRET', 'SESSION_SECRET', 'OTP_HASH_SECRET', 'AWS_REGION'];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing env: ${key}`);
}
for (const key of ['JWT_SECRET', 'SESSION_SECRET', 'OTP_HASH_SECRET']) {
  if (process.env[key].length < 32) throw new Error(`${key} must be >= 32 chars`);
}
module.exports = {
  JWT_SECRET: process.env.JWT_SECRET,
  SESSION_SECRET: process.env.SESSION_SECRET,
  OTP_HASH_SECRET: process.env.OTP_HASH_SECRET,
  ACCESS_TOKEN_TTL: process.env.ACCESS_TOKEN_TTL || '1h',
  REFRESH_TOKEN_DAYS: Number(process.env.REFRESH_TOKEN_DAYS || 30),
  OTP_TTL_MINUTES: Number(process.env.OTP_TTL_MINUTES || 10),
  OTP_MAX_ATTEMPTS: Number(process.env.OTP_MAX_ATTEMPTS || 5),
  AWS_REGION: process.env.AWS_REGION,
  AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID || '',
  AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY || '',
  SNS_SENDER_ID: process.env.SNS_SENDER_ID || '',
  ADMIN_EMAILS: (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  APP_URL: (process.env.APP_URL || 'https://networkingaiagent.onrender.com').replace(/\/+$/, ''),
  NODE_ENV: process.env.NODE_ENV || 'development',
};