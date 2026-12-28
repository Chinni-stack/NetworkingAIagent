// lib/phone.js
const { HttpError } = require('./http');

/**
 * Normalises an Indian mobile number to E.164 (+91XXXXXXXXXX).
 *
 * Accepted inputs:
 *   9876543210
 *   09876543210
 *   919876543210
 *   +91 98765 43210
 *   +91-98765-43210
 *   0091 9876543210
 *
 * Rejected: anything that is not a valid 10-digit Indian mobile
 * number starting with 6, 7, 8 or 9.
 */
function normalizePhone(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) throw new HttpError(400, 'Phone number is required.');

  // Strip spaces, dashes, brackets, dots and non-breaking spaces.
  s = s.replace(/[\s()\-.\u00A0]/g, '');

  // 00 international prefix -> +
  if (s.startsWith('00')) s = '+' + s.slice(2);

  // Keep digits only.
  let digits = s.replace(/\D/g, '');

  // Drop trunk-prefix zeros (e.g. 09876543210).
  digits = digits.replace(/^0+/, '');

  // Drop the India country code if it was included.
  if (digits.length > 10 && digits.startsWith('91')) {
    digits = digits.slice(2);
  }

  // Drop any zero left after removing the country code (+91 0XXXXXXXXXX).
  digits = digits.replace(/^0+/, '');

  if (!/^[6-9]\d{9}$/.test(digits)) {
    throw new HttpError(
      400,
      'Enter a valid 10-digit Indian mobile number, e.g. 9876543210 or +919876543210.'
    );
  }

  return '+91' + digits;
}

module.exports = { normalizePhone };