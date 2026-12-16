import 'dotenv/config';
import sharp from 'sharp';
import { query, pool } from '../server/db.js';
import { ensureSchema } from '../server/seed.js';
import { uploadPublicImage } from '../server/storage.js';

const BATCH_SIZE = 10;

async function report() {
  const { rows: columns } = await query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'model_photos'
       AND column_name = ANY($1)`,
    [['url', 'preview_url']]
  );
  const hasStorageUrls = columns.length === 2;
  const migrationStats = hasStorageUrls
    ? `COUNT(*) FILTER (WHERE url IS NOT NULL AND preview_url IS NOT NULL)::int AS migrated,
       COUNT(*) FILTER (WHERE data IS NOT NULL AND (url IS NULL OR preview_url IS NULL))::int AS pending,
       COUNT(*) FILTER (WHERE data IS NULL AND (url IS NULL OR preview_url IS NULL))::int AS missing_source`
    : `0::int AS migrated,
       COUNT(*) FILTER (WHERE data IS NOT NULL)::int AS pending,
       COUNT(*) FILTER (WHERE data IS NULL)::int AS missing_source`;
  const { rows } = await query(
    `SELECT COUNT(*)::int AS photos,
            ${migrationStats},
            COALESCE(SUM(octet_length(data)), 0)::bigint AS original_bytes,
            COALESCE(SUM(octet_length(preview)), 0)::bigint AS preview_bytes,
            COALESCE(AVG(octet_length(data)), 0)::bigint AS average_original_bytes,
            COALESCE(MAX(octet_length(data)), 0)::bigint AS largest_original_bytes
     FROM model_photos`
  );
  const stats = rows[0];
  console.log(JSON.stringify({
    photos: stats.photos,
    migrated: stats.migrated,
    pending: stats.pending,
    missingSource: stats.missing_source,
    originalBytes: String(stats.original_bytes),
    previewBytes: String(stats.preview_bytes),
    combinedBytes: String(BigInt(stats.original_bytes) + BigInt(stats.preview_bytes)),
    averageOriginalBytes: String(stats.average_original_bytes),
    largestOriginalBytes: String(stats.largest_original_bytes),
  }, null, 2));
  return stats;
}

async function verifyPublicUrl(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Storage object verification failed (${response.status}): ${url}`);
  }
  if (!response.headers.get('content-type')?.startsWith('image/webp')) {
    throw new Error(`Storage object is not WebP: ${url}`);
  }
  await response.body?.cancel();
}

async function migrate() {
  let lastId = 0;
  while (true) {
    const { rows } = await query(
      `SELECT id, data, preview
       FROM model_photos
       WHERE id > $1 AND data IS NOT NULL AND (url IS NULL OR preview_url IS NULL)
       ORDER BY id
       LIMIT $2`,
      [lastId, BATCH_SIZE]
    );
    if (!rows.length) break;

    for (const row of rows) {
      lastId = row.id;
      const base = `legacy/${row.id}`;
      const originalPath = `${base}/original.webp`;
      const previewPath = `${base}/preview.webp`;
      const original = await sharp(row.data, { failOn: 'error' })
        .rotate()
        .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      const previewSource = row.preview
        ? sharp(row.preview, { failOn: 'error' }).rotate()
        : sharp(original, { failOn: 'error' });
      const preview = await previewSource
        .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();

      const originalUrl = await uploadPublicImage(originalPath, original);
      const previewUrl = await uploadPublicImage(previewPath, preview);
      await Promise.all([verifyPublicUrl(originalUrl), verifyPublicUrl(previewUrl)]);
      await query(
        `UPDATE model_photos
         SET url = $1, preview_url = $2, mime_type = 'image/webp'
         WHERE id = $3 AND data IS NOT NULL`,
        [originalUrl, previewUrl, row.id]
      );
      console.log(`Migrated photo ${row.id}`);
    }
  }
}

async function clearLegacyBytes() {
  const stats = await report();
  if (Number(stats.pending) || Number(stats.missing_source)) {
    throw new Error('Legacy bytes were not cleared: every photo must have verified original and preview URLs first');
  }
  let lastId = 0;
  while (true) {
    const { rows } = await query(
      'SELECT id, url, preview_url FROM model_photos WHERE id > $1 ORDER BY id LIMIT $2',
      [lastId, BATCH_SIZE]
    );
    if (!rows.length) break;
    for (const row of rows) {
      lastId = row.id;
      await Promise.all([verifyPublicUrl(row.url), verifyPublicUrl(row.preview_url)]);
    }
  }
  const result = await query(
    `UPDATE model_photos SET data = NULL, preview = NULL
     WHERE data IS NOT NULL AND url IS NOT NULL AND preview_url IS NOT NULL`
  );
  console.log(`Cleared legacy bytes from ${result.rowCount} photos`);
}

try {
  const args = new Set(process.argv.slice(2));
  if (args.size !== 1 || !['--report', '--apply', '--clear-legacy'].some((arg) => args.has(arg))) {
    throw new Error('Use exactly one mode: --report, --apply, or --clear-legacy');
  }
  if (args.has('--apply')) {
    await ensureSchema();
    await report();
    await migrate();
    await report();
  } else if (args.has('--clear-legacy')) {
    await clearLegacyBytes();
  } else {
    await report();
  }
} finally {
  await pool.end();
}
