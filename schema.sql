-- Ensure the app's private schema exists.
CREATE SCHEMA IF NOT EXISTS networking;

-- Create tables inside that schema explicitly.
SET search_path TO networking, public;

-- ---------- users ----------
CREATE TABLE IF NOT EXISTS networking.users (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(20) UNIQUE,
  phone_verified_at TIMESTAMPTZ,
  email VARCHAR(320) UNIQUE,
  email_verified_at TIMESTAMPTZ,
  password_hash TEXT,
  name VARCHAR(120),
  avatar_url TEXT,
  role VARCHAR(10) NOT NULL DEFAULT 'USER',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_users_last_seen ON networking.users(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_users_created ON networking.users(created_at);

-- ---------- oauth_accounts ----------
CREATE TABLE IF NOT EXISTS networking.oauth_accounts (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES networking.users(id) ON DELETE CASCADE,
  provider VARCHAR(20) NOT NULL,
  provider_account_id VARCHAR(255) NOT NULL,
  profile JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(provider, provider_account_id)
);
CREATE INDEX IF NOT EXISTS idx_oauth_user ON networking.oauth_accounts(user_id);

-- ---------- otp_codes ----------
CREATE TABLE IF NOT EXISTS networking.otp_codes (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(20) NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ,
  ip VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_phone_created
  ON networking.otp_codes(phone, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_otp_expires
  ON networking.otp_codes(expires_at);

-- ---------- sessions ----------
CREATE TABLE IF NOT EXISTS networking.sessions (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES networking.users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_id INT,
  ip VARCHAR(64),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON networking.sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON networking.sessions(expires_at);

-- ---------- login_events ----------
CREATE TABLE IF NOT EXISTS networking.login_events (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES networking.users(id) ON DELETE SET NULL,
  provider VARCHAR(20) NOT NULL,
  success BOOLEAN NOT NULL DEFAULT true,
  ip VARCHAR(64),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_events_user
  ON networking.login_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_events_created
  ON networking.login_events(created_at);
CREATE INDEX IF NOT EXISTS idx_login_events_provider
  ON networking.login_events(provider, created_at);

-- ---------- rate_limits ----------
CREATE TABLE IF NOT EXISTS networking.rate_limits (
  key VARCHAR(255) NOT NULL,
  bucket INT NOT NULL,
  count INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (key, bucket)
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_expires
  ON networking.rate_limits(expires_at);