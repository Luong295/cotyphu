const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const COOKIE_NAME = 'cotyphu_session';
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
const DUMMY_HASH = `scrypt-v1$${'0'.repeat(32)}$${'0'.repeat(128)}`;

function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validUsername(username) {
  // This length also matches the existing game engine's display-name limit.
  return /^[a-z0-9_]{3,20}$/.test(username);
}

function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64, SCRYPT_OPTIONS);
  return `scrypt-v1$${salt.toString('hex')}$${hash.toString('hex')}`;
}

async function verifyPassword(password, encoded = DUMMY_HASH) {
  const parts = String(encoded).split('$');
  const validHash = parts.length === 3 && parts[0] === 'scrypt-v1'
    && /^[a-f0-9]{32}$/.test(parts[1]) && /^[a-f0-9]{128}$/.test(parts[2]);
  const [, salt, expected] = validHash ? parts : DUMMY_HASH.split('$');
  const actual = await scrypt(password, Buffer.from(salt, 'hex'), 64, SCRYPT_OPTIONS);
  return validHash && crypto.timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}

function sessionIdFromCookie(cookie = '') {
  for (const part of String(cookie).split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE_NAME && /^[a-f0-9]{64}$/.test(value || '')) return value;
  }
  return null;
}

function createSessions({ ttlMs = SESSION_TTL, secure = false, maxSessions = 10000 } = {}) {
  const sessions = new Map();
  const options = { httpOnly: true, sameSite: 'strict', secure, path: '/' };

  function prune(now = Date.now()) {
    for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
  }

  function get(id) {
    const session = sessions.get(id);
    if (!session || session.expiresAt <= Date.now()) {
      if (id) sessions.delete(id);
      return null;
    }
    return session.user;
  }

  return {
    get,
    fromCookie(cookie) { return get(sessionIdFromCookie(cookie)); },
    create(req, res, user) {
      prune();
      const oldId = sessionIdFromCookie(req.headers.cookie);
      if (oldId) sessions.delete(oldId);
      if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
      const id = crypto.randomBytes(32).toString('hex');
      const publicUser = { id: user.id, username: user.username };
      sessions.set(id, { user: publicUser, expiresAt: Date.now() + ttlMs });
      res.cookie(COOKIE_NAME, id, { ...options, maxAge: ttlMs });
      return { user: publicUser, oldId };
    },
    destroy(req, res) {
      const id = sessionIdFromCookie(req.headers.cookie);
      if (id) sessions.delete(id);
      res.clearCookie(COOKIE_NAME, options);
      return id;
    },
    prune,
  };
}

function createRateLimiter({ maxAttempts = 12, windowMs = 15 * 60 * 1000 } = {}) {
  const entries = new Map();
  return (req, res, next) => {
    const now = Date.now();
    for (const [ip, entry] of entries) if (entry.end <= now) entries.delete(ip);
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (entries.size >= 10000 && !entries.has(ip)) {
      return res.status(429).json({ error: 'Máy chủ đang bận, vui lòng thử lại sau.' });
    }
    const entry = entries.get(ip) || { count: 0, end: now + windowMs };
    if (entry.count >= maxAttempts) {
      res.set('Retry-After', String(Math.ceil((entry.end - now) / 1000)));
      return res.status(429).json({ error: 'Bạn thử quá nhiều lần, vui lòng chờ rồi thử lại.' });
    }
    entry.count++;
    entries.set(ip, entry);
    next();
  };
}

module.exports = {
  normalizeUsername, validUsername, validPassword, hashPassword, verifyPassword,
  sessionIdFromCookie, createSessions, createRateLimiter,
};
