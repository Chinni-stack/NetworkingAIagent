const { pool } = require('../db');
const { resolveAuth } = require('./tokens');

async function requireAuth(req, res, next) {
  const auth = await resolveAuth(req, res);
  if (!auth) return res.status(401).json({ error: 'Sign in required.' });
  req.auth = auth;
  next();
}
async function requireAdmin(req, res, next) {
  const auth = await resolveAuth(req, res);
  if (!auth) return res.status(401).json({ error: 'Sign in required.' });
  const { rows } = await pool.query('SELECT role FROM users WHERE id = $1', [auth.userId]);
  if (!rows[0] || rows[0].role !== 'ADMIN') return res.status(403).json({ error: 'Admin access required.' });
  req.auth = auth;
  next();
}
async function pageAuth(req, res, next) {
  const auth = await resolveAuth(req, res);
  if (!auth) return res.redirect('/login');
  req.auth = auth;
  next();
}
async function pageAdmin(req, res, next) {
  const auth = await resolveAuth(req, res);
  if (!auth) return res.redirect('/login');
  const { rows } = await pool.query('SELECT role FROM users WHERE id = $1', [auth.userId]);
  if (!rows[0] || rows[0].role !== 'ADMIN') return res.redirect('/');
  req.auth = auth;
  next();
}
module.exports = { requireAuth, requireAdmin, pageAuth, pageAdmin };