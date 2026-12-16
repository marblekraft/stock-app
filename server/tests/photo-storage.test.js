import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { pool } from '../db.js';
import { processPhoto } from '../photo-processing.js';
import { deletePublicImages, publicObjectPath, uploadPublicImage } from '../storage.js';

test('database pool is limited for Vercel transaction-pooler use', () => {
  assert.equal(pool.options.max, 1);
  assert.equal(pool.options.idleTimeoutMillis, 10_000);
});

test('processPhoto emits bounded WebP original and preview images', async () => {
  const source = await sharp({
    create: { width: 2400, height: 1200, channels: 3, background: { r: 120, g: 150, b: 200 } },
  }).jpeg().toBuffer();
  const result = await processPhoto(source);
  const original = await sharp(result.original).metadata();
  const preview = await sharp(result.preview).metadata();

  assert.equal(original.format, 'webp');
  assert.deepEqual([result.w, result.h], [2000, 1000]);
  assert.ok(preview.width <= 600);
  assert.ok(preview.height <= 600);
});

test('public storage URLs and object deletion use the configured public bucket', async () => {
  const previous = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    bucket: process.env.SUPABASE_STORAGE_BUCKET,
  };
  const originalFetch = globalThis.fetch;
  const requests = [];
  process.env.SUPABASE_URL = 'https://storage.example.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  process.env.SUPABASE_STORAGE_BUCKET = 'product-images';
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return new Response('{}', { status: 200 });
  };

  try {
    const url = await uploadPublicImage('products/item-1/original.webp', Buffer.from('webp'));
    assert.equal(
      url,
      'https://storage.example.test/storage/v1/object/public/product-images/products/item-1/original.webp'
    );
    assert.equal(publicObjectPath(url), 'products/item-1/original.webp');
    assert.equal(requests[0].options.headers['Cache-Control'], 'max-age=31536000');
    assert.equal(requests[0].options.headers['x-upsert'], 'true');

    await deletePublicImages(['products/item-1/original.webp']);
    assert.equal(requests[1].options.method, 'DELETE');
    assert.deepEqual(JSON.parse(requests[1].options.body), {
      prefixes: ['products/item-1/original.webp'],
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (previous.url === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previous.url;
    if (previous.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.key;
    if (previous.bucket === undefined) delete process.env.SUPABASE_STORAGE_BUCKET;
    else process.env.SUPABASE_STORAGE_BUCKET = previous.bucket;
  }
});
