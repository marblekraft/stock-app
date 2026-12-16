import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import heicConvert from 'heic-convert';
import { pool, withTransaction } from '../server/db.js';
import { recordActivity } from '../server/routes/log.js';
import { deletePublicImages, uploadPublicImage } from '../server/storage.js';

const DEFAULT_DIR = 'C:\\Users\\VRAJ\\Downloads\\wotk\\stock]';
const QUEUE_FILE = path.resolve('import-queue.json');
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);

const NAME_MAP = {
  chamundamata: 'Chamunda Mata',
  gurunank: 'Gurunanak',
  hanuman: 'Hanuman',
  hanumanji: 'Hanumanji',
  redhanuman: 'Red Hanuman',
  isconradhakrishna: 'Iscon Radha Krishna',
  jain: 'Jain',
  jalarambapa: 'Jalaram Bapa',
  jhulelal: 'Jhulelal',
  kalima: 'Kali Maa',
  kalimata: 'Kali Mata',
  ladoogopal: 'Ladoo Gopal',
  shivji: 'Shivji',
  shreenathji: 'Shreenathji',
  umyiamata: 'Umiya Mata',
  dashama: 'Dashama',
  gayatrimata: 'Gayatri Mata',
  buddha: 'Buddha',
};

function cleanName(raw) {
  const key = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (NAME_MAP[key]) return NAME_MAP[key];
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase()) || 'Unnamed Model';
}

function parseMeta(text, fallbackName = '') {
  const material = /marbledust/i.test(text) ? 'Marble Dust' : 'Natural Marble';
  let size = 'Standard';
  const ftMatch = text.match(/(\d+(?:\.\d+)?)\s*ft(?:\s*up)?/i);
  const inMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:in|marbledust|marble)/i) || text.match(/^[A-Za-z]?(\d+(?:\.\d+)?)/);
  if (ftMatch) size = `${ftMatch[1]} ft`;
  else if (inMatch) size = `${inMatch[1]} in`;

  const stripped = text
    .replace(/marbledust|marble/gi, ' ')
    .replace(/(\d+(?:\.\d+)?)\s*(?:ft(?:\s*up)?|in)?/gi, ' ')
    .replace(/^[BJ](?=\s|$)/i, ' ')
    .replace(/\baf\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const name = cleanName(stripped || fallbackName);
  const category = /mandir/i.test(name) ? 'Mandir' : 'Murti';
  return { name, category, size, material };
}

function scanDir(rootDir) {
  const queue = [];
  const skipped = [];

  const pushModel = (meta, files) => {
    if (!files.length) return;
    for (let i = 0; i < files.length; i += 12) {
      const chunk = files.slice(i, i + 12);
      const part = files.length > 12 ? ` (Part ${Math.floor(i / 12) + 1})` : '';
      queue.push({
        id: queue.length + 1,
        name: meta.name + part,
        category: meta.category,
        size: meta.size,
        material: meta.material,
        price: null,
        files: chunk,
        status: 'pending',
      });
    }
  };

  const topEntries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of topEntries) {
    if (entry.name.toLowerCase() === 'jain') continue;
    const full = path.join(rootDir, entry.name);
    if (!entry.isDirectory()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) { skipped.push(full); continue; }
      const base = path.basename(entry.name, path.extname(entry.name));
      pushModel(parseMeta(base), [full]);
      continue;
    }

    const subEntries = fs.readdirSync(full, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const directImages = [];
    for (const sub of subEntries) {
      const subFull = path.join(full, sub.name);
      if (sub.isDirectory()) {
        const subFiles = fs.readdirSync(subFull, { withFileTypes: true })
          .filter((f) => f.isFile() && IMAGE_EXTS.has(path.extname(f.name).toLowerCase()))
          .map((f) => path.join(subFull, f.name));
        pushModel(parseMeta(sub.name, entry.name), subFiles);
      } else {
        const ext = path.extname(sub.name).toLowerCase();
        if (!IMAGE_EXTS.has(ext)) { skipped.push(subFull); continue; }
        const base = path.basename(sub.name, path.extname(sub.name));
        if (/(?:marble|marbledust|\d+\s*(?:ft|in))/i.test(base)) {
          pushModel(parseMeta(base, entry.name), [subFull]);
        } else {
          directImages.push(subFull);
        }
      }
    }
    if (directImages.length) {
      pushModel(parseMeta(entry.name, entry.name), directImages);
    }
  }

  return { queue, skipped };
}

async function uploadQueue() {
  if (!fs.existsSync(QUEUE_FILE)) {
    console.error('No import-queue.json found. Run with --scan first.');
    process.exit(1);
  }
  const queue = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8'));
  const pending = queue.filter((q) => q.status !== 'done');
  if (!pending.length) {
    console.log('All items in import-queue.json are already done.');
    await pool.end();
    return;
  }

  const { rows: owners } = await pool.query(
    "SELECT id, name FROM users WHERE active = TRUE AND ('owner' = ANY(roles) OR 'admin' = ANY(roles)) ORDER BY id ASC LIMIT 1"
  );
  if (!owners.length) {
    console.error('No active Owner/Admin user found in database.');
    process.exit(1);
  }
  const owner = owners[0];

  for (let idx = 0; idx < pending.length; idx++) {
    const item = pending[idx];
    process.stdout.write(`[${item.id}/${queue.length}] Uploading "${item.name}" (${item.size}, ${item.material}, ${item.files.length} photos)... `);
    try {
      const processed = [];
      for (const filePath of item.files) {
        let input = fs.readFileSync(filePath);
        if (/\.heic$/i.test(filePath) || /\.heif$/i.test(filePath)) {
          input = Buffer.from(await heicConvert({ buffer: input, format: 'JPEG', quality: 0.92 }));
        }
        const img = sharp(input).rotate();
        const data = await img.clone().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
        const meta = await sharp(data).metadata();
        const preview = await sharp(data).resize(600, 600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
        processed.push({ data, preview, w: meta.width || 3, h: meta.height || 4 });
      }

      const stored = [];
      try {
        for (const photo of processed) {
          const base = `imports/${randomUUID()}`;
          const originalPath = `${base}/original.webp`;
          const previewPath = `${base}/preview.webp`;
          stored.push({ ...photo, originalPath, previewPath });
          photo.url = await uploadPublicImage(originalPath, photo.data);
          photo.previewUrl = await uploadPublicImage(previewPath, photo.preview);
        }

        const modelId = await withTransaction(async (client) => {
          const { rows } = await client.query(
            `INSERT INTO models (name, category, size, material, price, ratio_w, ratio_h, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id`,
            [item.name, item.category, item.size, item.material, item.price ?? null, processed[0].w, processed[0].h, owner.id]
          );
          const id = rows[0].id;
          for (let i = 0; i < processed.length; i++) {
            const p = processed[i];
            await client.query(
              `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, url, preview_url)
               VALUES ($1, $2, $3, $4, 'image/webp', $5, $6)`,
              [id, i, p.w, p.h, p.url, p.previewUrl]
            );
          }
          await recordActivity(client, owner, 'create_model', { model: item.name });
          return id;
        });
        item.modelId = modelId;
      } catch (err) {
        try {
          await deletePublicImages(stored.flatMap((p) => [p.originalPath, p.previewPath]));
        } catch (cleanupError) {
          throw new AggregateError([err, cleanupError], 'Import failed and uploaded files could not all be removed');
        }
        throw err;
      }

      item.status = 'done';
      delete item.error;
      console.log(`OK (id=${modelId})`);
    } catch (err) {
      item.status = 'failed';
      item.error = err.message;
      console.log(`FAILED: ${err.message}`);
    }
    fs.writeFileSync(QUEUE_FILE, JSON.stringify(queue, null, 2));
    if (idx < pending.length - 1) {
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  await pool.end();
}

const args = process.argv.slice(2);
const dirIdx = args.indexOf('--dir');
const targetDir = dirIdx >= 0 && args[dirIdx + 1] ? args[dirIdx + 1] : DEFAULT_DIR;

if (args.includes('--upload')) {
  await uploadQueue();
} else {
  const { queue, skipped } = scanDir(targetDir);
  fs.writeFileSync(QUEUE_FILE, JSON.stringify(queue, null, 2));
  console.log(`Scanned ${targetDir}`);
  console.log(`Queued ${queue.length} models (${queue.reduce((s, q) => s + q.files.length, 0)} photos). Skipped ${skipped.length} non-image files.`);
  console.table(queue.map(({ id, name, category, size, material, files }) => ({ id, name, category, size, material, photos: files.length })));
  console.log(`Saved queue to ${QUEUE_FILE}. Review/edit if needed, then run: npm run import:upload`);
}
