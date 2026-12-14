import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { hashPin, requireAdmin, requireAuth } from '../auth.js';
import { recordActivity } from './log.js';

const router = Router();
const VALID_ROLES = new Set(['sales', 'owner', 'admin']);

async function countOtherActiveAdmins(client, skipUsername) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS cnt
     FROM users
     WHERE active = TRUE AND 'admin' = ANY(roles) AND username <> $1`,
    [skipUsername]
  );
  return rows[0].cnt;
}

router.get('/users', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await query(
      'SELECT username, name, roles, active FROM users ORDER BY id ASC'
    );
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/users', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const pin = String(req.body?.pin || '');
    const roles = Array.isArray(req.body?.roles) ? req.body.roles.filter((r) => VALID_ROLES.has(r)) : [];

    if (!name || !username) return res.status(400).json({ error: 'Enter a name and a username' });
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'The PIN must be 6 digits' });
    if (!roles.length) return res.status(400).json({ error: 'Choose at least one role' });

    await withTransaction(async (client) => {
      const existing = await client.query('SELECT 1 FROM users WHERE username = $1', [username]);
      if (existing.rows.length) {
        const err = new Error('That username is taken');
        err.status = 409;
        throw err;
      }
      await client.query(
        'INSERT INTO users (username, name, pin_hash, roles, active) VALUES ($1, $2, $3, $4, TRUE)',
        [username, name, hashPin(pin), roles]
      );
      await recordActivity(client, req.user, 'user_add', { user: username, roles });
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:username/active', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    const active = Boolean(req.body?.active);

    await withTransaction(async (client) => {
      const { rows } = await client.query('SELECT id, roles FROM users WHERE username = $1', [username]);
      if (!rows.length) {
        const err = new Error('User not found');
        err.status = 404;
        throw err;
      }
      if (!active && rows[0].roles.includes('admin') && (await countOtherActiveAdmins(client, username)) === 0) {
        const err = new Error('There must always be one active Admin');
        err.status = 400;
        throw err;
      }
      await client.query('UPDATE users SET active = $1 WHERE username = $2', [active, username]);
      if (!active) await client.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].id]);
      await recordActivity(client, req.user, 'user_active', { user: username, active });
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:username/roles', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    const roles = Array.isArray(req.body?.roles) ? [...new Set(req.body.roles.filter((r) => VALID_ROLES.has(r)))] : [];
    if (!roles.length) return res.status(400).json({ error: 'Choose at least one role' });

    await withTransaction(async (client) => {
      const { rows } = await client.query('SELECT roles FROM users WHERE username = $1', [username]);
      if (!rows.length) {
        const err = new Error('User not found');
        err.status = 404;
        throw err;
      }
      if (rows[0].roles.includes('admin') && !roles.includes('admin') && (await countOtherActiveAdmins(client, username)) === 0) {
        const err = new Error('There must always be one active Admin');
        err.status = 400;
        throw err;
      }
      await client.query('UPDATE users SET roles = $1 WHERE username = $2', [roles, username]);
      await recordActivity(client, req.user, 'user_roles', { user: username, roles });
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:username/pin', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    const pin = String(req.body?.pin || '');
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'The PIN must be 6 digits' });

    await withTransaction(async (client) => {
      const { rowCount } = await client.query('UPDATE users SET pin_hash = $1 WHERE username = $2', [hashPin(pin), username]);
      if (!rowCount) {
        const err = new Error('User not found');
        err.status = 404;
        throw err;
      }
      await recordActivity(client, req.user, 'user_pin', { user: username });
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
