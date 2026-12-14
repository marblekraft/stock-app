import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireOwnerOrAdmin } from '../auth.js';

export async function recordActivity(executor, user, action, detail) {
  await executor.query(
    `INSERT INTO activity_log (user_id, actor_name, action, detail) VALUES ($1, $2, $3, $4)`,
    [user?.id || null, user?.name || 'System', action, JSON.stringify(detail || {})]
  );
}

const router = Router();

router.get('/log', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    const before = Number(req.query.before) || null;
    // The newest rows, shown oldest-to-newest. Pass ?before=<id> to get the rows before those.
    const { rows } = await query(
      `SELECT * FROM (
         SELECT id, actor_name AS by, action, detail, EXTRACT(EPOCH FROM created_at) * 1000 AS at
         FROM activity_log
         WHERE ($1::int IS NULL OR id < $1::int)
         ORDER BY id DESC
         LIMIT $2::int
       ) t ORDER BY id ASC`,
      [before, limit]
    );
    const oldest = rows.length === limit ? rows[0].id : null;
    res.json({ items: rows.map((r) => ({ id: r.id, by: r.by, action: r.action, detail: r.detail, at: Math.round(Number(r.at)) })), before: oldest });
  } catch (err) {
    next(err);
  }
});

router.post('/share-log', requireAuth, async (req, res, next) => {
  try {
    const models = Array.isArray(req.body?.models) ? req.body.models : [];
    await recordActivity({ query }, req.user, 'share', { models });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
