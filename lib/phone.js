const { HttpError } = require('./http');

function normalizePhone(raw) {
  const phone = String(raw || '').replace(/[\s()\-]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    throw new HttpError(400, 'Enter a valid phone in international format, e.g. +919876543210.');
  }
  return phone;
}
module.exports = { normalizePhone };