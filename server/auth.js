import crypto from 'node:crypto';
import { query } from './db.js';

export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPin(pin, stored) {
  const [salt, keyHex] = String(stored || '').split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(pin), salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export const hasRole = (user, ...roles) => Boolean(user?.roles?.some((r) => roles.includes(r)));

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Not signed in' });

    const { rows } = await query(
      `SELECT u.id, u.username, u.name, u.roles, u.active, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = $1 AND s.expires_at > NOW() AND u.active = TRUE`,
      [hashToken(token)]
    );
    if (!rows.length) return res.status(401).json({ error: 'Session expired' });

    req.user = { id: rows[0].id, username: rows[0].username, name: rows[0].name, roles: rows[0].roles };
    req.token = token;
    next();
  } catch (err) {
    next(err);
  }
}

const cookieValue = (req, name) => {
  const hit = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : '';
};

// For pictures: the browser cannot add a header to an image request, so a sign-in cookie is accepted too.
export function requireAuthOrCookie(req, res, next) {
  if (!req.headers.authorization) {
    const c = cookieValue(req, 'stock_photo');
    if (c) req.headers.authorization = 'Bearer ' + c;
  }
  return requireAuth(req, res, next);
}

export function requireOwnerOrAdmin(req, res, next) {
  if (!hasRole(req.user, 'owner', 'admin')) {
    return res.status(403).json({ error: 'Only the Owner or Admin can perform this action' });
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (!hasRole(req.user, 'admin')) {
    return res.status(403).json({ error: 'Only the Admin can manage users' });
  }
  next();
}
