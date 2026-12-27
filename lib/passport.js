const GoogleStrategy = require('passport-google-oauth20').Strategy;
const GitHubStrategy = require('passport-github2').Strategy;
const OAuth2Strategy = require('passport-oauth2');
const env = require('./env');

module.exports = function configure(passport) {
  // ---------- Google ----------
  // Env vars: AUTH_GOOGLE_CLIENT_ID, AUTH_GOOGLE_CLIENT_SECRET
  if (
    process.env.AUTH_GOOGLE_CLIENT_ID &&
    process.env.AUTH_GOOGLE_CLIENT_SECRET
  ) {
    passport.use(
      'google',
      new GoogleStrategy(
        {
          clientID: process.env.AUTH_GOOGLE_CLIENT_ID,
          clientSecret: process.env.AUTH_GOOGLE_CLIENT_SECRET,
          callbackURL: `${env.APP_URL}/api/auth/google/callback`,
          scope: ['profile', 'email'],
          state: true,
        },
        (accessToken, refreshToken, profile, done) => {
          done(null, {
            provider: 'GOOGLE',
            providerAccountId: String(profile.id),
            email: profile.emails?.[0]?.value?.toLowerCase() || null,
            name: profile.displayName || null,
            avatarUrl: profile.photos?.[0]?.value || null,
          });
        }
      )
    );
  }

  // ---------- GitHub ----------
  if (
    process.env.GITHUB_CLIENT_ID &&
    process.env.GITHUB_CLIENT_SECRET
  ) {
    passport.use(
      'github',
      new GitHubStrategy(
        {
          clientID: process.env.GITHUB_CLIENT_ID,
          clientSecret: process.env.GITHUB_CLIENT_SECRET,
          callbackURL: `${env.APP_URL}/api/auth/github/callback`,
          scope: ['user:email'],
          state: true,
        },
        async (accessToken, refreshToken, profile, done) => {
          let email = profile.emails?.[0]?.value?.toLowerCase() || null;

          if (!email) {
            const r = await fetch('https://api.github.com/user/emails', {
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'User-Agent': 'networkingai',
              },
            });
            if (r.ok) {
              const emails = await r.json();
              email =
                (
                  emails.find((e) => e.primary && e.verified)?.email ||
                  emails.find((e) => e.verified)?.email ||
                  null
                )?.toLowerCase() || null;
            }
          }

          done(null, {
            provider: 'GITHUB',
            providerAccountId: String(profile.id),
            email,
            name: profile.displayName || profile.username || null,
            avatarUrl: profile.photos?.[0]?.value || null,
          });
        }
      )
    );
  }

  // ---------- LinkedIn ----------
  if (
    process.env.LINKEDIN_CLIENT_ID &&
    process.env.LINKEDIN_CLIENT_SECRET
  ) {
    passport.use(
      'linkedin',
      new OAuth2Strategy(
        {
          authorizationURL: 'https://www.linkedin.com/oauth/v2/authorization',
          tokenURL: 'https://www.linkedin.com/oauth/v2/accessToken',
          clientID: process.env.LINKEDIN_CLIENT_ID,
          clientSecret: process.env.LINKEDIN_CLIENT_SECRET,
          callbackURL: `${env.APP_URL}/api/auth/linkedin/callback`,
          scope: ['openid', 'profile', 'email'],
          state: true,
        },
        async (accessToken, refreshToken, params, profile, done) => {
          const r = await fetch('https://api.linkedin.com/v2/userinfo', {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (!r.ok) return done(new Error('LinkedIn userinfo failed'));
          const data = await r.json();

          done(null, {
            provider: 'LINKEDIN',
            providerAccountId: String(data.sub),
            email: data.email?.toLowerCase() || null,
            name:
              data.name ||
              [data.given_name, data.family_name].filter(Boolean).join(' ') ||
              null,
            avatarUrl: data.picture || null,
          });
        }
      )
    );
  }
};