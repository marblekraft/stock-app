import crypto from 'node:crypto';
import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { hashPin, verifyPin, requireAuth, hashToken } from '../auth.js';
import { recordActivity } from './log.js';

const router = Router();
const HOURS = 12;

async function issueSession(res, row, executor = { query }) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + HOURS * 3600e3);
  await executor.query(
    'INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)',
    [hashToken(token), row.id, expiresAt]
  );

  const user = { id: row.id, name: row.name, username: row.username, roles: row.roles };
  await recordActivity(executor, user, 'login', {});

  res.cookie('stock_photo', token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/photos',
    maxAge: HOURS * 3600e3,
  });

  return { token, expiresAt: expiresAt.getTime(), user };
}

router.get('/setup', async (_req, res, next) => {
  try {
    const { rows } = await query('SELECT COUNT(*)::int AS cnt FROM users');
    res.json({ needsSetup: rows[0].cnt === 0 });
  } catch (err) {
    next(err);
  }
});

router.post('/setup', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const pin = String(req.body?.pin || '');
    if (!name || !username) return res.status(400).json({ error: 'Enter a name and username' });
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'The PIN must be 6 digits' });

    const payload = await withTransaction(async (client) => {
      const { rows: cntRows } = await client.query('SELECT COUNT(*)::int AS cnt FROM users');
      if (cntRows[0].cnt > 0) {
        const err = new Error('Owner account already exists');
        err.status = 409;
        throw err;
      }
      const { rows } = await client.query(
        `INSERT INTO users (username, name, pin_hash, roles, active)
         VALUES ($1, $2, $3, $4, TRUE)
         RETURNING id, username, name, roles`,
        [username, name, hashPin(pin), ['owner', 'admin']]
      );
      return issueSession(res, rows[0], client);
    });

    res.status(201).json(payload);
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const pin = String(req.body?.pin || '');
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'The PIN must be 6 digits' });

    const { rows } = await query(
      'SELECT id, username, name, pin_hash, roles, active FROM users WHERE username = $1',
      [username]
    );
    if (!rows.length || rows[0].active === false || !verifyPin(pin, rows[0].pin_hash)) {
      return res.status(401).json({ error: 'Wrong username or PIN' });
    }

    res.json(await issueSession(res, rows[0]));
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await query('DELETE FROM sessions WHERE token = $1', [hashToken(req.token)]);
    res.clearCookie('stock_photo', { path: '/api/photos' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
