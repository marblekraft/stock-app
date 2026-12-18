import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { pool, query, withTransaction } from '../db.js';
import { hasRole, requireAuth, requireAuthOrCookie, requireOwnerOrAdmin } from '../auth.js';
import { recordActivity } from './log.js';
import { processPhoto } from '../photo-processing.js';
import { deletePublicImages, publicObjectPath, uploadPublicImage } from '../storage.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 12, fileSize: 10 * 1024 * 1024 },
});

const router = Router();
const isId = (v) => /^\d{1,9}$/.test(v);
const MODEL_UNDO_MS = 20_000;
const MODEL_CATEGORIES = ['Murti', 'Mandir', 'Tulsi Pot'];
router.param('id', (_req, res, next, v) => (isId(v) ? next() : res.status(400).json({ error: 'Invalid id' })));
router.param('pid', (_req, res, next, v) => (isId(v) ? next() : res.status(400).json({ error: 'Invalid id' })));

async function saveUndo(client, modelId, action, payload) {
  const id = randomUUID();
  await client.query(
    'INSERT INTO model_undo (id, model_id, action, payload, expires_at) VALUES ($1, $2, $3, $4, NOW() + $5::interval)',
    [id, modelId, action, payload, `${MODEL_UNDO_MS} milliseconds`]
  );
  return id;
}

function storagePaths(rows) {
  return [...new Set(rows.flatMap((row) => [row.url, row.preview_url].filter(Boolean).map(publicObjectPath)))];
}

async function finalizeExpiredUndo() {
  const { rows } = await query('SELECT id FROM model_undo WHERE expires_at <= NOW() ORDER BY expires_at LIMIT 20');
  for (const { id } of rows) {
    await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM model_undo WHERE id = $1 AND expires_at <= NOW() FOR UPDATE', [id]);
      if (!result.rows.length) return;
      const action = result.rows[0];
      if (action.action === 'photo_remove') {
        const photos = await client.query('SELECT url, preview_url FROM model_photos WHERE id = $1 AND deleted_at IS NOT NULL', [action.payload.photoId]);
        const paths = storagePaths(photos.rows);
        if (paths.some((path) => !path)) throw new Error('Photo URL does not belong to the configured Supabase Storage bucket');
        await deletePublicImages(paths);
        await client.query('DELETE FROM model_photos WHERE id = $1 AND deleted_at IS NOT NULL', [action.payload.photoId]);
      }
      if (action.action === 'delete') {
        const photos = await client.query('SELECT url, preview_url FROM model_photos WHERE model_id = $1', [action.model_id]);
        const paths = storagePaths(photos.rows);
        if (paths.some((path) => !path)) throw new Error('Photo URL does not belong to the configured Supabase Storage bucket');
        await deletePublicImages(paths);
        await client.query('DELETE FROM models WHERE id = $1 AND deleted_at IS NOT NULL', [action.model_id]);
      }
      await client.query('DELETE FROM model_undo WHERE id = $1', [id]);
    });
  }
}

const undoSweep = setInterval(() => {
  if (pool.ended) {
    clearInterval(undoSweep);
    return;
  }
  finalizeExpiredUndo().catch((err) => console.error('Could not finalize expired model action:', err));
}, 1000);
undoSweep.unref?.();

// Looks at the first bytes of a file to see what it really is (the browser's label can be faked).
const pictureType = (b) => {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
};
const isHeicFile = (file) =>
  /^image\/hei[cf](?:-sequence)?$/i.test(file.mimetype || '') || /\.(heic|heif)$/i.test(file.originalname || '');
const uploadedPhotoType = (file) => pictureType(file.buffer) || (isHeicFile(file) ? 'image/heic' : null);

// A small copy (600 px, JPEG) for lists. Turning the picture upright and re-saving it also drops hidden data such as the location.
const makePreview = (buf) =>
  sharp(buf, { failOn: 'error' })
    .rotate()
    .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78 })
    .toBuffer();

async function uploadPhotos(photos) {
  const objects = photos.flatMap((photo) => {
    const id = randomUUID();
    return [
      { path: `products/${id}/original.webp`, data: photo.original },
      { path: `products/${id}/preview.webp`, data: photo.preview },
    ];
  });
  const uploads = await Promise.allSettled(objects.map(({ path, data }) => uploadPublicImage(path, data)));
  const failed = uploads.find((result) => result.status === 'rejected');
  if (failed) {
    try {
      await deletePublicImages(objects.map((object) => object.path));
    } catch (cleanupError) {
      throw new AggregateError([failed.reason, cleanupError], 'Image upload failed and uploaded files could not all be removed');
    }
    throw failed.reason;
  }
  return photos.map((photo, i) => ({
    ...photo,
    url: uploads[i * 2].value,
    previewUrl: uploads[i * 2 + 1].value,
    storagePaths: [objects[i * 2].path, objects[i * 2 + 1].path],
  }));
}

async function removeUploadedPhotos(photos, cause) {
  try {
    await deletePublicImages(photos.flatMap((photo) => photo.storagePaths));
  } catch (cleanupError) {
    throw new AggregateError([cause, cleanupError], 'Saving image records failed and uploaded files could not all be removed');
  }
  throw cause;
}

async function hydrateModels(modelRows) {
  if (!modelRows.length) return [];
  const ids = modelRows.map((m) => m.id);
  const [piecesRes, photosRes] = await Promise.all([
    query('SELECT id, model_id, status, made_to_order, sold_price FROM pieces WHERE model_id = ANY($1) ORDER BY id ASC', [ids]),
    query('SELECT id, model_id, w, h, url, preview_url FROM model_photos WHERE model_id = ANY($1) AND deleted_at IS NULL ORDER BY sort_order ASC, id ASC', [ids]),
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
      url: ph.url || `/api/photos/${ph.id}`,
      previewUrl: ph.preview_url || `/api/photos/${ph.id}/preview`,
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
    const { rows } = await query('SELECT preview, data, preview_url FROM model_photos WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).end();
    if (rows[0].preview_url) return res.redirect(302, rows[0].preview_url);
    let buf = rows[0].preview;
    if (!buf) {
      if (!rows[0].data) return res.status(404).end();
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
    const { rows } = await query('SELECT mime_type, data, url FROM model_photos WHERE id = $1', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).end();
    if (rows[0].url) return res.redirect(302, rows[0].url);
    if (!rows[0].data) return res.status(404).end();
    res.setHeader('Content-Type', rows[0].mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(rows[0].data);
  } catch (err) {
    next(err);
  }
});

router.get('/models', requireAuth, async (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    await finalizeExpiredUndo();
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
       WHERE m.deleted_at IS NULL
       GROUP BY m.id
       ORDER BY (CASE WHEN m.created_by IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN m.created_by IS NOT NULL THEN -m.id ELSE m.id END) ASC`
    );

    const filtered = rows.filter((m) => {
      const okCat = cat === 'All' || (cat === 'Other'
        ? !MODEL_CATEGORIES.includes(m.category)
        : cat === m.category);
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

router.get('/models/undo', requireAuth, requireOwnerOrAdmin, async (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    await finalizeExpiredUndo();
    const { rows } = await query(
      `SELECT u.id, u.model_id, u.action, u.expires_at, m.name AS model_name
       FROM model_undo u
       LEFT JOIN models m ON m.id = u.model_id
       WHERE u.expires_at > NOW()
       ORDER BY u.expires_at DESC`
    );
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/models/:id', requireAuth, async (req, res, next) => {
  try {
    await finalizeExpiredUndo();
    const { rows } = await query('SELECT * FROM models WHERE id = $1 AND deleted_at IS NULL', [Number(req.params.id)]);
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
    const category = String(req.body?.category ?? 'Murti').trim();
    const size = String(req.body?.size || '').trim();
    const material = String(req.body?.material || 'Natural Marble');
    const rawPrice = req.body?.price;
    const price = rawPrice === undefined || rawPrice === null || String(rawPrice).trim() === '' ? null : Number(rawPrice);
    const files = req.files || [];

    if (!name) return res.status(400).json({ error: 'Enter a name' });
    if (!category || category.length > 40) return res.status(400).json({ error: 'Enter a category name (up to 40 characters)' });
    if (!['Natural Marble', 'Marble Dust'].includes(material)) return res.status(400).json({ error: 'Material must be Natural Marble or Marble Dust' });
    if (!size && category === 'Murti') return res.status(400).json({ error: 'Enter a size' });
    if (price !== null && !(price > 0)) return res.status(400).json({ error: 'Price must be greater than 0' });
    if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });
    const kinds = files.map(uploadedPhotoType);
    if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG, WebP or HEIC pictures are accepted' });
    let processed;
    try {
      processed = await Promise.all(files.map((f, index) => processPhoto(f.buffer, kinds[index])));
    } catch {
      return res.status(400).json({ error: 'A picture could not be read' });
    }

    const storedPhotos = await uploadPhotos(processed);
    const rw = processed[0].w;
    const rh = processed[0].h;

    let createdId;
    try {
      createdId = await withTransaction(async (client) => {
        const { rows } = await client.query(
          `INSERT INTO models (name, category, size, material, price, ratio_w, ratio_h, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [name, category, size, material, price !== null ? Math.round(price) : null, rw, rh, req.user.id]
        );
        const modelId = rows[0].id;
        for (let i = 0; i < storedPhotos.length; i++) {
          const photo = storedPhotos[i];
          await client.query(
            `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, url, preview_url)
             VALUES ($1, $2, $3, $4, 'image/webp', $5, $6)`,
            [modelId, i, photo.w, photo.h, photo.url, photo.previewUrl]
          );
        }
        await recordActivity(client, req.user, 'create_model', { model: name });
        return modelId;
      });
    } catch (err) {
      await removeUploadedPhotos(storedPhotos, err);
    }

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

    let undoToken = null;
    await withTransaction(async (client) => {
      const { rows } = await client.query('SELECT id, name, size, category, material, price, hidden FROM models WHERE id = $1 AND deleted_at IS NULL', [modelId]);
      if (!rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const m = rows[0];
      const before = {};
      const after = {};

      const edits = [];
      const bad = (msg) => { const err = new Error(msg); err.status = 400; throw err; };
      const nextCategory = category === undefined ? m.category : String(category ?? '').trim();
      const nextSize = size === undefined ? m.size : String(size).trim();
      if (!nextCategory || nextCategory.length > 40) bad('Enter a category name (up to 40 characters)');
      if (!nextSize && nextCategory === 'Murti') bad('Enter a size');
      if (name !== undefined) {
        const v = String(name).trim();
        if (!v || v.length > 80) bad('Enter a name (up to 80 characters)');
        edits.push(['name', v]);
      }
      if (size !== undefined) {
        const v = String(size).trim();
        if (v.length > 40) bad('Enter a size');
        edits.push(['size', v]);
      }
      if (category !== undefined) {
        edits.push(['category', nextCategory]);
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
        before[field] = m[field];
        after[field] = value;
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
          before.price = m.price;
          after.price = rounded;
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
        if (nextHidden !== Boolean(m.hidden)) {
          before.hidden = Boolean(m.hidden);
          after.hidden = nextHidden;
          await client.query('UPDATE models SET hidden = $1, updated_at = NOW() WHERE id = $2', [nextHidden, modelId]);
          await recordActivity(client, req.user, 'update_model', {
            model: m.name,
            field: 'hidden',
            from: Boolean(m.hidden),
            to: nextHidden,
          });
        }
      }
      if (Object.keys(before).length) undoToken = await saveUndo(client, modelId, 'update', { before, after });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json({ model, undoToken });
  } catch (err) {
    next(err);
  }
});

router.post('/models/:id/photos', requireAuth, requireOwnerOrAdmin, upload.array('photos', 12), async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });
    const kinds = files.map(uploadedPhotoType);
    if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG, WebP or HEIC pictures are accepted' });

    const modelResult = await query('SELECT id, name FROM models WHERE id = $1 AND deleted_at IS NULL', [modelId]);
    if (!modelResult.rows.length) return res.status(404).json({ error: 'Model not found' });
    const countResult = await query(
      'SELECT COUNT(*)::int AS cnt FROM model_photos WHERE model_id = $1 AND deleted_at IS NULL',
      [modelId]
    );
    const slots = 12 - countResult.rows[0].cnt;
    if (slots <= 0) return res.status(400).json({ error: 'Maximum 12 photos per model' });

    let processed;
    try {
      processed = await Promise.all(files.slice(0, slots).map((f, index) => processPhoto(f.buffer, kinds[index])));
    } catch {
      return res.status(400).json({ error: 'A picture could not be read' });
    }
    const storedPhotos = await uploadPhotos(processed);

    let undoToken = null;
    try {
      await withTransaction(async (client) => {
        const mRes = await client.query('SELECT id, name FROM models WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [modelId]);
        if (!mRes.rows.length) {
          const err = new Error('Model not found');
          err.status = 404;
          throw err;
        }
        const existing = await client.query(
          'SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS cnt, COALESCE(MAX(sort_order), -1)::int AS max_ord FROM model_photos WHERE model_id = $1',
          [modelId]
        );
        if (existing.rows[0].cnt + storedPhotos.length > 12) {
          const err = new Error('Maximum 12 photos per model');
          err.status = 400;
          throw err;
        }
        let order = existing.rows[0].max_ord + 1;
        for (const photo of storedPhotos) {
          await client.query(
            `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, url, preview_url)
             VALUES ($1, $2, $3, $4, 'image/webp', $5, $6)`,
            [modelId, order++, photo.w, photo.h, photo.url, photo.previewUrl]
          );
        }
        if (existing.rows[0].cnt === 0 && storedPhotos.length) {
          await client.query(
            'UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3',
            [storedPhotos[0].w, storedPhotos[0].h, modelId]
          );
        }
        await recordActivity(client, req.user, 'update_model', {
          model: mRes.rows[0].name,
          field: 'photo_added',
          from: existing.rows[0].cnt,
          to: existing.rows[0].cnt + storedPhotos.length,
        });
        const insertedIds = await client.query(
          'SELECT id FROM model_photos WHERE model_id = $1 AND url = ANY($2)',
          [modelId, storedPhotos.map((photo) => photo.url)]
        );
        undoToken = await saveUndo(client, modelId, 'photo_add', { photoIds: insertedIds.rows.map((row) => row.id) });
      });
    } catch (err) {
      await removeUploadedPhotos(storedPhotos, err);
    }

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json({ model, undoToken });
  } catch (err) {
    next(err);
  }
});

router.delete('/models/:id/photos/:photoId', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const photoId = Number(req.params.photoId);

    let undoToken;
    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1 AND deleted_at IS NULL', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const photo = await client.query(
        'UPDATE model_photos SET deleted_at = NOW() WHERE id = $1 AND model_id = $2 AND deleted_at IS NULL RETURNING id',
        [photoId, modelId]
      );
      if (!photo.rows.length) {
        const err = new Error('Photo not found');
        err.status = 404;
        throw err;
      }
      const first = await client.query('SELECT w, h FROM model_photos WHERE model_id = $1 AND deleted_at IS NULL ORDER BY sort_order ASC, id ASC LIMIT 1', [modelId]);
      if (first.rows.length) {
        await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2, updated_at = NOW() WHERE id = $3', [first.rows[0].w, first.rows[0].h, modelId]);
      }
      await recordActivity(client, req.user, 'update_model', { model: mRes.rows[0].name, field: 'photo_removed', from: photoId, to: null });
      undoToken = await saveUndo(client, modelId, 'photo_remove', { photoId });
    });

    const { rows } = await query('SELECT * FROM models WHERE id = $1', [modelId]);
    const [model] = await hydrateModels(rows);
    res.json({ model, undoToken });
  } catch (err) {
    next(err);
  }
});

router.delete('/models/:id', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    let undoToken;
    await withTransaction(async (client) => {
      const result = await client.query(
        'UPDATE models SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING name',
        [modelId]
      );
      if (!result.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      const name = result.rows[0].name;
      await recordActivity(client, req.user, 'delete_model', { model: name });
      undoToken = await saveUndo(client, modelId, 'delete', { name });
    });
    res.json({ deleted: true, undoToken });
  } catch (err) {
    next(err);
  }
});

router.post('/models/undo/:token', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {
  try {
    const token = req.params.token;
    const response = await withTransaction(async (client) => {
      const result = await client.query('SELECT * FROM model_undo WHERE id = $1 AND expires_at > NOW() FOR UPDATE', [token]);
      if (!result.rows.length) {
        const err = new Error('The Undo period has expired');
        err.status = 410;
        throw err;
      }
      const action = result.rows[0];
      const laterAction = await client.query(
        'SELECT 1 FROM model_undo WHERE model_id = $1 AND id <> $2 AND expires_at > NOW() AND created_at > $3 LIMIT 1',
        [action.model_id, token, action.created_at]
      );
      if (laterAction.rows.length) {
        const err = new Error('Undo the latest change to this model first');
        err.status = 409;
        throw err;
      }
      let cleanupPaths = [];
      if (action.action === 'update') {
        const fields = Object.keys(action.payload.before);
        const current = await client.query(
          'SELECT name, size, category, material, price, hidden FROM models WHERE id = $1',
          [action.model_id]
        );
        if (!current.rows.length) {
          const err = new Error('Model no longer exists');
          err.status = 404;
          throw err;
        }
        for (const field of fields) {
          if (!['name', 'size', 'category', 'material', 'price', 'hidden'].includes(field)) continue;
          if (current.rows[0][field] !== action.payload.after[field]) continue;
          await client.query(`UPDATE models SET ${field} = $1, updated_at = NOW() WHERE id = $2`, [action.payload.before[field], action.model_id]);
        }
      } else if (action.action === 'photo_add') {
        const photos = await client.query(
          'SELECT url, preview_url FROM model_photos WHERE model_id = $1 AND id = ANY($2)',
          [action.model_id, action.payload.photoIds]
        );
        cleanupPaths = storagePaths(photos.rows);
        if (cleanupPaths.some((path) => !path)) throw new Error('Photo URL does not belong to the configured Supabase Storage bucket');
        await deletePublicImages(cleanupPaths);
        await client.query('DELETE FROM model_photos WHERE model_id = $1 AND id = ANY($2)', [action.model_id, action.payload.photoIds]);
      } else if (action.action === 'photo_remove') {
        await client.query('UPDATE model_photos SET deleted_at = NULL WHERE id = $1 AND model_id = $2', [action.payload.photoId, action.model_id]);
        const first = await client.query('SELECT w, h FROM model_photos WHERE model_id = $1 AND deleted_at IS NULL ORDER BY sort_order ASC, id ASC LIMIT 1', [action.model_id]);
        if (first.rows.length) {
          await client.query('UPDATE models SET ratio_w = $1, ratio_h = $2 WHERE id = $3', [first.rows[0].w, first.rows[0].h, action.model_id]);
        }
      } else if (action.action === 'delete') {
        await client.query('UPDATE models SET deleted_at = NULL, updated_at = NOW() WHERE id = $1', [action.model_id]);
      }
      const model = await client.query('SELECT name FROM models WHERE id = $1', [action.model_id]);
      if (!model.rows.length) {
        const err = new Error('Model no longer exists');
        err.status = 404;
        throw err;
      }
      await recordActivity(client, req.user, 'undo_model_action', { model: model.rows[0].name, action: action.action });
      await client.query('DELETE FROM model_undo WHERE id = $1', [token]);
      return { modelId: action.model_id };
    });
    const { rows } = await query('SELECT * FROM models WHERE id = $1 AND deleted_at IS NULL', [response.modelId]);
    const [model] = rows.length ? await hydrateModels(rows) : [null];
    res.json({ model, undone: true });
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
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1 AND deleted_at IS NULL', [modelId]);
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

router.patch('/models/:id/pieces/:pid', requireAuth, async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const pieceId = Number(req.params.pid);
    const { status, soldPrice, madeToOrder } = req.body || {};

    await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT p.*, m.name AS model_name, m.material AS model_material
         FROM pieces p JOIN models m ON m.id = p.model_id
         WHERE p.id = $1 AND p.model_id = $2 AND m.deleted_at IS NULL`,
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

export default router;
