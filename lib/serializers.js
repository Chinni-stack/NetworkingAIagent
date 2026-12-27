function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email, phone: u.phone,
    avatarUrl: u.avatar_url, role: u.role,
    phoneVerifiedAt: u.phone_verified_at, emailVerifiedAt: u.email_verified_at,
    createdAt: u.created_at, lastLoginAt: u.last_login_at, lastSeenAt: u.last_seen_at,
  };
}
module.exports = { publicUser };