require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const passport = require('passport');

const env = require('./lib/env');
const authRoutes = require('./routes/auth');
const apiRoutes = require('./routes/api');                // connections API (existing)
const messagesRoutes = require('./routes/messages');      // LinkedIn automation (existing)
const { router: voiceRoutes, attachVoiceWebSocket } = require('./routes/voice');
const { pageAuth } = require('./lib/middleware');

const app = express();
app.set('trust proxy', 1); // Render / proxy setups

// ---------- Security headers ----------
app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      fontSrc: ["'self'", 'data:'],
      formAction: ["'self'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
}));

// ---------- Body parsing ----------
// Keep the 300 MB limit for /api/import (large LinkedIn Connections.csv).
app.use(express.json({ limit: '300mb' }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));
app.use(cookieParser());

// ---------- OAuth handshake session (state only) ----------
// Application auth uses the JWT cookies, NOT this session.
app.use(session({
  name: 'oauth.sid',
  secret: env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    maxAge: 10 * 60 * 1000,
  },
}));

// ---------- Passport (Google / GitHub / LinkedIn) ----------
require('./lib/passport')(passport);
app.use(passport.initialize());

// ---------- Static assets ----------
// index: false so express.static does NOT serve index.html for '/'.
// The '/' route below runs pageAuth first. Other static files
// (/css/style.css, /js/app.js, /images/*, etc.) are still served.
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir, { index: false }));

// ---------- Auth API ----------
// Mounted at /api/auth because login.html / signup.html / session.js
// call /api/auth/send-otp, /api/auth/verify-otp, /api/auth/login,
// /api/auth/logout, /api/auth/me, /api/auth/:provider...
app.use('/api/auth', authRoutes);

// ---------- Connections API (existing) ----------
app.use('/api', apiRoutes);

// ---------- LinkedIn automation / messages API (existing) ----------
app.use('/api/messages', messagesRoutes);

// ---------- Voice Agent API ----------
app.use('/api/voice', voiceRoutes);

// ---------- Public pages ----------
app.get('/login',   (req, res) => res.sendFile(path.join(publicDir, 'login.html')));
app.get('/signup',  (req, res) => res.sendFile(path.join(publicDir, 'signup.html')));
app.get('/healthz', (req, res) => res.json({ ok: true }));

// ---------- Protected SPA ----------
// '/' — main dashboard. Requires a valid session; otherwise → /login.
app.get('/', pageAuth, (req, res) =>
  res.sendFile(path.join(publicDir, 'index.html'))
);

// SPA fallback — any other GET path serves index.html, still behind pageAuth.
app.get('*', pageAuth, (req, res) =>
  res.sendFile(path.join(publicDir, 'index.html'))
);

// ---------- Error handler ----------
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  const message = status >= 500 ? 'Server error.' : err.message;
  if (req.path.startsWith('/api')) {
    return res.status(status).json({ error: message });
  }
  res.status(status).send(message);
});

// ---------- Start server + attach WebSocket upgrade handler ----------
const PORT = Number(process.env.PORT || 3000);
const server = app.listen(PORT, () => console.log(`Listening on ${PORT}`));
attachVoiceWebSocket(server);