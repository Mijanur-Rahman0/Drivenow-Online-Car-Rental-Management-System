const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createAuthHandlers } = require('./auth');

function makeMockDb({ tokens = [], users = [], bookings = [] }) {
  return {
    collection(name) {
      if (name === 'authtoken_token') {
        return { findOne: async (q) => tokens.find((t) => t.key === q.key) || null };
      }
      if (name === 'backend_userprofile') {
        return { findOne: async (q) => users.find((u) => u.id === q.id) || null };
      }
      if (name === 'backend_booking') {
        return { findOne: async (q) => bookings.find((b) => b.id === q.id) || null };
      }
      return { findOne: async () => null };
    },
  };
}

function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    res.body = data;
    return res;
  };
  return res;
}

describe('tracking_service auth middleware', () => {
  const db = makeMockDb({
    tokens: [
      { key: 'user-tok', user_id: 2 },
      { key: 'admin-tok', user_id: 1 },
      { key: 'inactive-tok', user_id: 3 },
    ],
    users: [
      { id: 1, is_superuser: true, account_status: 'active' },
      { id: 2, is_superuser: false, account_status: 'active' },
      { id: 3, is_superuser: false, account_status: 'inactive' },
    ],
    bookings: [
      { id: 10, user_id: 2 },
      { id: 11, user_id: 99 },
    ],
  });

  const { requireAuth, requireAdmin, canAccessRental } = createAuthHandlers(() => db);

  it('returns 401 when no token is provided', async () => {
    const req = { headers: {} };
    const res = makeRes();
    let nextCalled = false;
    await requireAuth(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  });

  it('returns 401 for an inactive user token', async () => {
    const req = { headers: { authorization: 'Token inactive-tok' } };
    const res = makeRes();
    let nextCalled = false;
    await requireAuth(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  });

  it('returns 403 when a non-admin token accesses an admin route', async () => {
    const req = { headers: { authorization: 'Token user-tok' } };
    const res = makeRes();
    let nextCalled = false;
    await requireAuth(req, res, () => {
      requireAdmin(req, res, () => { nextCalled = true; });
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  });

  it('allows admin token through requireAuth + requireAdmin', async () => {
    const req = { headers: { authorization: 'Token admin-tok' } };
    const res = makeRes();
    let nextCalled = false;
    await requireAuth(req, res, () => {
      requireAdmin(req, res, () => { nextCalled = true; });
    });
    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
  });

  it('enforces rental ownership for non-admin users', async () => {
    const user = { id: 2, is_superuser: false };
    assert.equal(await canAccessRental(user, 10), true);
    assert.equal(await canAccessRental(user, 11), false);
    assert.equal(await canAccessRental({ id: 1, is_superuser: true }, 11), true);
  });
});
