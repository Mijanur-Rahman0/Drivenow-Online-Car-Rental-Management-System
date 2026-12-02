/**
 * client.js — one fetch wrapper for the whole app.
 * Adds the auth token, parses JSON, and turns errors into ApiError.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE || 'https://drivenow-online-car-rental-management.onrender.com/api').replace(/\/$/, '');

const TOKEN_KEY = 'dn_token';
const USER_KEY = 'dn_user';

export const session = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  get user() {
    try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
  },
  save(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  saveUser(user) { localStorage.setItem(USER_KEY, JSON.stringify(user)); },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const _cache = new Map();
const _inflight = new Map();

export function clearApiCache() {
  _cache.clear();
}

/**
 * request('/cars/')
 * request('/auth/login/', { method: 'POST', json: {...}, auth: false })
 * request('/admin/cars/', { method: 'POST', form: FormData })
 */
export async function request(path, { method = 'GET', json, form, auth = true, cacheTtl = 0 } = {}) {
  const isGet = method === 'GET';
  const cacheKey = isGet ? `${auth ? session.token || 'anon' : 'pub'}:${path}` : null;

  if (isGet && cacheTtl > 0) {
    const hit = _cache.get(cacheKey);
    if (hit && Date.now() < hit.expires) return hit.data;
    if (_inflight.has(cacheKey)) return _inflight.get(cacheKey);
  }

  const run = async () => {
    const headers = { Accept: 'application/json' };
    if (auth && session.token) headers.Authorization = `Token ${session.token}`;

    let body;
    if (form) body = form;
    else if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }

    let res;
    try {
      res = await fetch(API_BASE + path, { method, headers, body });
    } catch {
      throw new ApiError(`Cannot reach the server. Is the backend running at ${API_BASE} ?`, 0);
    }

    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }

    if (!res.ok) {
      if (res.status === 401 && auth) {
        session.clear();
        clearApiCache();
        window.dispatchEvent(new Event('dn:unauthorized'));   // AuthContext listens to this
      }
      throw new ApiError(data?.detail || `Request failed (${res.status})`, res.status);
    }

    if (!isGet) clearApiCache();
    else if (cacheTtl > 0) _cache.set(cacheKey, { data, expires: Date.now() + cacheTtl });

    return data;
  };

  if (isGet && cacheTtl > 0) {
    const promise = run().finally(() => _inflight.delete(cacheKey));
    _inflight.set(cacheKey, promise);
    return promise;
  }

  return run();
}
