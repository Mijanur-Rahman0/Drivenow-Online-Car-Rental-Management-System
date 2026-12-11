function extractToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Token\s+(\S+)$/i);
  return match ? match[1] : null;
}

function createAuthHandlers(getDb) {
  async function authenticate(token) {
    if (!token) return null;
    const db = getDb();
    if (!db) return null;

    const tokenDoc = await db.collection('authtoken_token').findOne({ key: token });
    if (!tokenDoc) return null;

    const user = await db.collection('backend_userprofile').findOne({ id: tokenDoc.user_id });
    if (!user || user.account_status !== 'active') return null;

    return user;
  }

  async function requireAuth(req, res, next) {
    try {
      const token = extractToken(req.headers?.authorization);
      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const user = await authenticate(token);
      if (!user) {
        return res.status(401).json({ error: 'Invalid or inactive token' });
      }
      req.user = user;
      return next();
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.is_superuser !== true) {
      return res.status(403).json({ error: 'Admin access required' });
    }
    return next();
  }

  async function canAccessRental(user, rentalId) {
    if (!user) return false;
    if (user.is_superuser === true) return true;
    const db = getDb();
    if (!db) return false;
    const booking = await db.collection('backend_booking').findOne({ id: Number(rentalId) });
    return Boolean(booking && booking.user_id === user.id);
  }

  return { authenticate, requireAuth, requireAdmin, canAccessRental };
}

module.exports = { extractToken, createAuthHandlers };
