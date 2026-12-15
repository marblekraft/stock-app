import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { query, withTransaction } from '../db.js';
import { hasRole, requireAuth, requireAuthOrCookie, requireOwnerOrAdmin } from '../auth.js';
import { recordActivity } from './log.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 12, fileSize: 10 * 1024 * 1024 },
});

const router = Router();
const isId = (v) => /^\d{1,9}$/.test(v);
router.param('id', (_req, res, next, v) => (isId(v) ? next() : res.status(400).json({ error: 'Invalid id' })));
router.param('pid', (_req, res, next, v) => (isId(v) ? next() : res.status(400).json({ error: 'Invalid id' })));

// Looks at the first bytes of a file to see what it really is (the browser's label can be faked).
const pictureType = (b) => {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
};

// A small copy (600 px, JPEG) for lists. Turning the picture upright and re-saving it also drops hidden data such as the location.
const makePreview = (buf) =>
  sharp(buf, { failOn: 'error' })
    .rotate()
    .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78 })
    .toBuffer();

async function hydrateModels(modelRows) {
  if (!modelRows.length) return [];
  const ids = modelRows.map((m) => m.id);
  const [piecesRes, photosRes] = await Promise.all([
    query('SELECT id, model_id, status, made_to_order, sold_price FROM pieces WHERE model_id = ANY($1) ORDER BY id ASC', [ids]),
    query('SELECT id, model_id, w, h FROM model_photos WHERE model_id = ANY($1) ORDER BY sort_order ASC, id ASC', [ids]),
  ]);

  const piecesByModel = new Map();
  for (const p of piecesRes.rows) {
    if (!piecesByModel.has(p.model_id)) piecesByModel.set(p.model_id, []);
    piecesByModel.get(p.model_id).push({
      id: p.id,
      status: p.status,
      madeToOrder: p.made_to_order,
      ...(p.sold_price !== null ? { soldPrice: p.sold_price } : {}),
    });
  }

  const photosByModel = new Map();
  for (const ph of photosRes.rows) {
    if (!photosByModel.has(ph.model_id)) photosByModel.set(ph.model_id, []);
    photosByModel.get(ph.model_id).push({
      id: ph.id,
      w: ph.w,
      h: ph.h,
      url: `/api/photos/${ph.id}`,
      previewUrl: `/api/photos/${ph.id}/preview`,
    });
  }

  return modelRows.map((m) => ({
    id: m.id,
    name: m.name,
    category: m.category,
    size: m.size,
    material: m.material,
    price: m.price,
    ratio: [m.ratio_w, m.ratio_h],
    hidden: Boolean(m.hidden),
    created: Boolean(m.created_by),
    pieces: piecesByModel.get(m.id) || [],
    photos: photosByModel.get(m.id) || [],
  }));
}

router.get('/photos/:id/preview', requireAuthOrCookie, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query('SELECT preview, data FROM model_photos WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).end();
    let buf = rows[0].preview;
    if (!buf) {
      buf = await makePreview(rows[0].data);
      await query('UPDATE model_photos SET preview = $1 WHERE id = $2', [buf, id]);
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

router.get('/photos/:id', requireAuthOrCookie, async (req, res, next) => {
  try {
    const { rows } = await query('SELECT mime_type, data FROM model_photos WHERE id = $1', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).end();
    res.setHeader('Content-Type', rows[0].mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(rows[0].data);
  } catch (err) {
    next(err);
  }
});

router.get('/models', requireAuth, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const cat = String(req.query.cat || 'All');
    const avail = String(req.query.avail || 'any');
    const showHidden = req.query.showHidden === 'true' && hasRole(req.user, 'owner', 'admin');
    const cursor = Math.max(0, Number(req.query.cursor || 0));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));

    const { rows } = await query(
      `SELECT m.*,
              COALESCE(SUM(CASE WHEN p.status = 'in_stock' THEN 1 ELSE 0 END), 0)::int AS in_stock_cnt
       FROM models m
       LEFT JOIN pieces p ON p.model_id = m.id
       GROUP BY m.id
       ORDER BY (CASE WHEN m.created_by IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN m.created_by IS NOT NULL THEN -m.id ELSE m.id END) ASC`
    );

    const filtered = rows.filter((m) => {
      const okCat = cat === 'All' || cat === m.category;
      const okAvail = avail === 'any' || (avail === 'in_stock' && m.in_stock_cnt > 0) || (avail === 'past' && m.in_stock_cnt === 0);
      return (showHidden || !m.hidden) && okCat && okAvail && m.name.toLowerCase().includes(q);
    });

    const pageRows = filtered.slice(cursor, cursor + limit);
    const items = await hydrateModels(pageRows);
    const end = cursor + limit;
    res.json({ total: filtered.length, items, next: end < filtered.length ? end : null });
  } catch (err) {
    next(err);
  }
});

router.get('/models/:id', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query('SELECT * FROM models WHERE id = $1', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).json({ error: 'Model not found' });
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.post('/models', requireAuth, requireOwnerOrAdmin, upload.array('photos', 12), async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const category = String(req.body?.category || 'Murti');
    const size = String(req.body?.size || '').trim();
    const material = String(req.body?.material || 'Natural Marble');
    const rawPrice = req.body?.price;
    const price = rawPrice === undefined || rawPrice === null || String(rawPrice).trim() === '' ? null : Number(rawPrice);
    let dims = [];
    try { dims = JSON.parse(req.body?.photoDims || '[]'); } catch { return res.status(400).json({ error: 'Invalid photo sizes' }); }
    const files = req.files || [];

    if (!name) return res.status(400).json({ error: 'Enter a name' });
    if (!['Murti', 'Mandir'].includes(category)) return res.status(400).json({ error: 'Category must be Murti or Mandir' });
    if (!['Natural Marble', 'Marble Dust'].includes(material)) return res.status(400).json({ error: 'Material must be Natural Marble or Marble Dust' });
    if (!size) return res.status(400).json({ error: 'Enter a size' });
    if (price !== null && !(price > 0)) return res.status(400).json({ error: 'Price must be greater than 0' });
    if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });
    const kinds = files.map((f) => pictureType(f.buffer));
    if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG or WebP pictures are accepted' });
    let previews;
    try {
      previews = await Promise.all(files.map((f) => makePreview(f.buffer)));
    } catch {
      return res.status(400).json({ error: 'A picture could not be read' });
    }

    const rw = Number(dims[0]?.w) || 3;
    const rh = Number(dims[0]?.h) || 4;

    const createdId = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO models (name, category, size, material, price, ratio_w, ratio_h, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [name, category, size, material, price !== null ? Math.round(price) : null, rw, rh, req.user.id]
      );
      const modelId = rows[0].id;
      for (let i = 0; i < files.length; i++) {
        const w = Number(dims[i]?.w) || rw;
        const h = Number(dims[i]?.h) || rh;
        await client.query(
          `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, data, preview)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [modelId, i, w, h, kinds[i], files[i].buffer, previews[i]]
        );
      }
      await recordActivity(client, req.user, 'create_model', { model: name });
      return modelId;
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [createdId]);
    const [model] = await hydrateModels(rows);
    res.status(201).json(model);
  } catch (err) {
    next(err);
  }
});

router.patch('/models/:id', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const { price, hidden, name, size, category, material } = req.body || {};

    await withTransaction(async (client) => {
      const { rows } = await client.query('SELECT id, name, size, category, material, price, hidden FROM models WHERE id = $1', [modelId]);
      if (!rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const m = rows[0];

      const edits = [];
      const bad = (msg) => { const err = new Error(msg); err.status = 400; throw err; };
      if (name !== undefined) {
        const v = String(name).trim();
        if (!v || v.length > 80) bad('Enter a name (up to 80 characters)');
        edits.push(['name', v]);
      }
      if (size !== undefined) {
        const v = String(size).trim();
        if (!v || v.length > 40) bad('Enter a size');
        edits.push(['size', v]);
      }
      if (category !== undefined) {
        if (!['Murti', 'Mandir'].includes(category)) bad('Category must be Murti or Mandir');
        edits.push(['category', category]);
      }
      if (material !== undefined) {
        if (!['Natural Marble', 'Marble Dust'].includes(material)) bad('Material must be Natural Marble or Marble Dust');
        if (material === 'Marble Dust') {
          const mto = await client.query('SELECT 1 FROM pieces WHERE model_id = $1 AND made_to_order LIMIT 1', [modelId]);
          if (mto.rows.length) bad('Switch off made-to-order on every piece before changing to Marble Dust');
        }
        edits.push(['material', material]);
      }
      for (const [field, value] of edits) {
        if (value === m[field]) continue;
        await client.query(`UPDATE models SET ${field} = $1, updated_at = NOW() WHERE id = $2`, [value, modelId]);
        await recordActivity(client, req.user, 'update_model', { model: m.name, field, from: m[field], to: value });
      }

      if (price !== undefined) {
        const nextPrice = price === null || String(price).trim() === '' ? null : Number(price);
        if (nextPrice !== null && !(nextPrice > 0)) {
          const err = new Error('Price must be greater than 0');
          err.status = 400;
          throw err;
        }
        const rounded = nextPrice !== null ? Math.round(nextPrice) : null;
        if (rounded !== m.price) {
          await client.query('UPDATE models SET price = $1, updated_at = NOW() WHERE id = $2', [rounded, modelId]);
          await recordActivity(client, req.user, 'update_model', {
            model: m.name,
            field: 'price',
            from: m.price,
            to: rounded,
          });
        }
      }

      if (hidden !== undefined) {
        const nextHidden = Boolean(hidden);
        await client.query('UPDATE models SET hidden = $1, updated_at = NOW() WHERE id = $2', [nextHidden, modelId]);
        await recordActivity(client, req.user, 'update_model', {
          model: m.name,
          field: 'hidden',
          from: Boolean(m.hidden),
          to: nextHidden,
        });
      }
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.post('/models/:id/photos', requireAuth, requireOwnerOrAdmin, upload.array('photos', 12), async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const files = req.files || [];
    let dims = [];
    try { dims = JSON.parse(req.body?.photoDims || '[]'); } catch { return res.status(400).json({ error: 'Invalid photo sizes' }); }
    if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });
    const kinds = files.map((f) => pictureType(f.buffer));
    if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG or WebP pictures are accepted' });
    let previews;
    try {
      previews = await Promise.all(files.map((f) => makePreview(f.buffer)));
    } catch {
      return res.status(400).json({ error: 'A picture could not be read' });
    }

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const existing = await client.query('SELECT COUNT(*)::int AS cnt, COALESCE(MAX(sort_order), -1)::int AS max_ord FROM model_photos WHERE model_id = $1', [modelId]);
      const slots = 12 - existing.rows[0].cnt;
      if (slots <= 0) {
        const err = new Error('Maximum 12 photos per model');
        err.status = 400;
        throw err;
      }
      const toAdd = files.slice(0, slots);
      let ord = existing.rows[0].max_ord + 1;
      for (let i = 0; i < toAdd.length; i++) {
        const w = Number(dims[i]?.w) || 3;
        const h = Number(dims[i]?.h) || 4;
        await client.query(
          `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, data, preview)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [modelId, ord++, w, h, kinds[i], toAdd[i].buffer, previews[i]]
        );
      }
      if (existing.rows[0].cnt === 0) {
        await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3', [Number(dims[0]?.w) || 3, Number(dims[0]?.h) || 4, modelId]);
      }
      await recordActivity(client, req.user, 'update_model', { model: mRes.rows[0].name, field: 'photo_added', from: existing.rows[0].cnt, to: existing.rows[0].cnt + toAdd.length });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.delete('/models/:id/photos/:photoId', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const photoId = Number(req.params.photoId);

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const del = await client.query('DELETE FROM model_photos WHERE id = $1 AND model_id = $2 RETURNING id', [photoId, modelId]);
      if (!del.rows.length) {
        const err = new Error('Photo not found');
        err.status = 404;
        throw err;
      }
      const first = await client.query('SELECT w, h FROM model_photos WHERE model_id = $1 ORDER BY sort_order ASC, id ASC LIMIT 1', [modelId]);
      if (first.rows.length) {
        await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3', [first.rows[0].w, first.rows[0].h, modelId]);
      }
      await recordActivity(client, req.user, 'update_model', { model: mRes.rows[0].name, field: 'photo_removed', from: photoId, to: null });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.post('/models/:id/pieces', requireAuth, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const count = Number(req.body?.count);
    if (!(Number.isInteger(count) && count >= 1 && count <= 50)) return res.status(400).json({ error: 'Enter a number from 1 to 50' });

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      for (let i = 0; i < count; i++) {
        await client.query('INSERT INTO pieces (model_id, status, made_to_order, added_by) VALUES ($1, $2, $3, $4)', [modelId, 'in_stock', false, req.user.id]);
      }
      await recordActivity(client, req.user, 'add_stock', { model: mRes.rows[0].name, count });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.post('/models/:id/photos', requireAuth, requireOwnerOrAdmin, upload.array('photos', 12), async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const files = req.files || [];
    let dims = [];
    try { dims = JSON.parse(req.body?.photoDims || '[]'); } catch { return res.status(400).json({ error: 'Invalid photo sizes' }); }
    if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });
    const kinds = files.map((f) => pictureType(f.buffer));
    if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG or WebP pictures are accepted' });
    let previews;
    try {
      previews = await Promise.all(files.map((f) => makePreview(f.buffer)));
    } catch {
      return res.status(400).json({ error: 'A picture could not be read' });
    }

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const existing = await client.query('SELECT COUNT(*)::int AS cnt, COALESCE(MAX(sort_order), -1)::int AS max_ord FROM model_photos WHERE model_id = $1', [modelId]);
      const slots = 12 - existing.rows[0].cnt;
      if (slots <= 0) {
        const err = new Error('Maximum 12 photos per model');
        err.status = 400;
        throw err;
      }
      const toAdd = files.slice(0, slots);
      let ord = existing.rows[0].max_ord + 1;
      for (let i = 0; i < toAdd.length; i++) {
        const w = Number(dims[i]?.w) || 3;
        const h = Number(dims[i]?.h) || 4;
        await client.query(
          `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, data, preview)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [modelId, ord++, w, h, kinds[i], toAdd[i].buffer, previews[i]]
        );
      }
      if (existing.rows[0].cnt === 0) {
        await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3', [Number(dims[0]?.w) || 3, Number(dims[0]?.h) || 4, modelId]);
      }
      await recordActivity(client, req.user, 'update_model', { model: mRes.rows[0].name, field: 'photo_added', from: existing.rows[0].cnt, to: existing.rows[0].cnt + toAdd.length });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.delete('/models/:id/photos/:photoId', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const photoId = Number(req.params.photoId);

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const del = await client.query('DELETE FROM model_photos WHERE id = $1 AND model_id = $2 RETURNING id', [photoId, modelId]);
      if (!del.rows.length) {
        const err = new Error('Photo not found');
        err.status = 404;
        throw err;
      }
      const first = await client.query('SELECT w, h FROM model_photos WHERE model_id = $1 ORDER BY sort_order ASC, id ASC LIMIT 1', [modelId]);
      if (first.rows.length) {
        await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3', [first.rows[0].w, first.rows[0].h, modelId]);
      }
      await recordActivity(client, req.user, 'update_model', { model: mRes.rows[0].name, field: 'photo_removed', from: photoId, to: null });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.patch('/models/:id/pieces/:pid', requireAuth, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const pieceId = Number(req.params.pid);
    const { status, soldPrice, madeToOrder } = req.body || {};

    await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT p.*, m.name AS model_name, m.material AS model_material
         FROM pieces p JOIN models m ON m.id = p.model_id
         WHERE p.id = $1 AND p.model_id = $2`,
        [pieceId, modelId]
      );
      if (!rows.length) {
        const err = new Error('Piece not found');
        err.status = 404;
        throw err;
      }
      const p = rows[0];
      if (status !== undefined && !['in_stock', 'reserved', 'sold'].includes(status)) {
        const err = new Error('Status must be in_stock, reserved or sold');
        err.status = 400;
        throw err;
      }

      if (typeof madeToOrder === 'boolean') {
        if (!hasRole(req.user, 'owner', 'admin')) {
          const err = new Error('Only the Owner or Admin can change this');
          err.status = 403;
          throw err;
        }
        if (p.model_material !== 'Natural Marble') {
          const err = new Error('Only Natural Marble pieces can be made to order');
          err.status = 400;
          throw err;
        }
        await client.query('UPDATE pieces SET made_to_order = $1 WHERE id = $2', [madeToOrder, pieceId]);
        await recordActivity(client, req.user, 'made_to_order', { model: p.model_name, to: madeToOrder });
      }

      if (status !== undefined) {
        if (p.status === 'sold' && !hasRole(req.user, 'owner', 'admin')) {
          const err = new Error('Only the Owner or Admin can change a Sold piece');
          err.status = 403;
          throw err;
        }
        if (status === 'sold' && !(Number(soldPrice) > 0)) {
          const err = new Error('A Sold piece needs a sold price');
          err.status = 400;
          throw err;
        }
        const nextPrice = status === 'sold' ? Math.round(Number(soldPrice)) : null;
        await client.query(
          `UPDATE pieces SET status = $1, sold_price = $2, status_changed_at = NOW(),
             sold_at = CASE WHEN $1::text = 'sold' THEN NOW() ELSE NULL END,
             sold_by = CASE WHEN $1::text = 'sold' THEN $4::int ELSE NULL END
           WHERE id = $3`,
          [status, nextPrice, pieceId, req.user.id]
        );
        await recordActivity(client, req.user, 'status', {
          model: p.model_name,
          from: p.status,
          to: status,
          oldSoldPrice: p.sold_price,
          soldPrice: nextPrice ?? undefined,
        });
      }
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.post('/models/:id/photos', requireAuth, requireOwnerOrAdmin, upload.array('photos', 12), async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const files = req.files || [];
    let dims = [];
    try { dims = JSON.parse(req.body?.photoDims || '[]'); } catch { return res.status(400).json({ error: 'Invalid photo sizes' }); }
    if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });
    const kinds = files.map((f) => pictureType(f.buffer));
    if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG or WebP pictures are accepted' });
    let previews;
    try {
      previews = await Promise.all(files.map((f) => makePreview(f.buffer)));
    } catch {
      return res.status(400).json({ error: 'A picture could not be read' });
    }

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const existing = await client.query('SELECT COUNT(*)::int AS cnt, COALESCE(MAX(sort_order), -1)::int AS max_ord FROM model_photos WHERE model_id = $1', [modelId]);
      const slots = 12 - existing.rows[0].cnt;
      if (slots <= 0) {
        const err = new Error('Maximum 12 photos per model');
        err.status = 400;
        throw err;
      }
      const toAdd = files.slice(0, slots);
      let ord = existing.rows[0].max_ord + 1;
      for (let i = 0; i < toAdd.length; i++) {
        const w = Number(dims[i]?.w) || 3;
        const h = Number(dims[i]?.h) || 4;
        await client.query(
          `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, data, preview)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [modelId, ord++, w, h, kinds[i], toAdd[i].buffer, previews[i]]
        );
      }
      if (existing.rows[0].cnt === 0) {
        await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3', [Number(dims[0]?.w) || 3, Number(dims[0]?.h) || 4, modelId]);
      }
      await recordActivity(client, req.user, 'update_model', { model: mRes.rows[0].name, field: 'photo_added', from: existing.rows[0].cnt, to: existing.rows[0].cnt + toAdd.length });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

router.delete('/models/:id/photos/:photoId', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const photoId = Number(req.params.photoId);

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const del = await client.query('DELETE FROM model_photos WHERE id = $1 AND model_id = $2 RETURNING id', [photoId, modelId]);
      if (!del.rows.length) {
        const err = new Error('Photo not found');
        err.status = 404;
        throw err;
      }
      const first = await client.query('SELECT w, h FROM model_photos WHERE model_id = $1 ORDER BY sort_order ASC, id ASC LIMIT 1', [modelId]);
      if (first.rows.length) {
        await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3', [first.rows[0].w, first.rows[0].h, modelId]);
      }
      await recordActivity(client, req.user, 'update_model', { model: mRes.rows[0].name, field: 'photo_removed', from: photoId, to: null });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json(model);
  } catch (err) {
    next(err);
  }
});

export default router;
