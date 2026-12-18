import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import sharp from 'sharp';
import { ensureSchema, seedIfEmpty } from '../seed.js';
import { createApp } from '../app.js';
import { hashPin } from '../auth.js';
import { pool, query } from '../db.js';

let server;
let baseUrl;
const realFetch = globalThis.fetch;
const storageObjects = new Map();
const storageUrl = 'https://storage.test';

test.before(async () => {
  process.env.SUPABASE_URL = storageUrl;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.SUPABASE_STORAGE_BUCKET = 'product-images';
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== storageUrl) return realFetch(input, options);

    const method = options.method || 'GET';
    const uploadPrefix = '/storage/v1/object/product-images/';
    const publicPrefix = '/storage/v1/object/public/product-images/';
    if (method === 'POST' && url.pathname.startsWith(uploadPrefix)) {
      storageObjects.set(decodeURIComponent(url.pathname.slice(uploadPrefix.length)), Buffer.from(options.body));
      return new Response('{}', { status: 200 });
    }
    if (method === 'DELETE' && url.pathname === '/storage/v1/object/product-images') {
      const { prefixes } = JSON.parse(options.body);
      prefixes.forEach((key) => storageObjects.delete(key));
      return new Response('{}', { status: 200 });
    }
    if (url.pathname.startsWith(publicPrefix)) {
      const image = storageObjects.get(decodeURIComponent(url.pathname.slice(publicPrefix.length)));
      return image
        ? new Response(image, { status: 200, headers: { 'Content-Type': 'image/webp' } })
        : new Response('', { status: 404 });
    }
    return new Response('', { status: 404 });
  };
  await ensureSchema();
  await seedIfEmpty();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
  globalThis.fetch = realFetch;
});

async function apiJson(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, opts);
  const body = await res.json();
  return { status: res.status, body };
}

test('security policy permits browser HEIC conversion workers', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  const policy = response.headers.get('content-security-policy');
  assert.match(policy, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(policy, /worker-src 'self' blob:/);
});

test('health check, login, role permissions, model CRUD, and user management', async () => {
  assert.equal(pool.options.max, 1);
  assert.equal(pool.options.idleTimeoutMillis, 10_000);

  const health = await apiJson('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);

  const badLogin = await apiJson('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'ravi', pin: '000000' }),
  });
  assert.equal(badLogin.status, 401);

  const salesLogin = await apiJson('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'ravi', pin: '222222' }),
  });
  assert.equal(salesLogin.status, 200);
  assert.equal(salesLogin.body.user.name, 'Ravi');
  const salesAuth = { Authorization: `Bearer ${salesLogin.body.token}` };

  const logDenied = await apiJson('/api/log', { headers: salesAuth });
  assert.equal(logDenied.status, 403);

  const usersDenied = await apiJson('/api/users', { headers: salesAuth });
  assert.equal(usersDenied.status, 403);

  const ownerLogin = await apiJson('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner', pin: '111111' }),
  });
  assert.equal(ownerLogin.status, 200);
  const ownerAuth = { Authorization: `Bearer ${ownerLogin.body.token}` };

  const list = await apiJson('/api/models?limit=5', { headers: ownerAuth });
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 5);
  assert.ok(list.body.total >= 30);
  assert.equal((await fetch(`${baseUrl}/api/models?limit=5`, { headers: ownerAuth })).headers.get('cache-control'), 'private, no-store');

  // Create model with photo blob, verify photo fetch, edit price & hidden, and verify Sales cannot see hidden
  const image = await sharp({
    create: { width: 40, height: 50, channels: 3, background: { r: 220, g: 180, b: 140 } },
  }).jpeg().toBuffer();
  const fd = new FormData();
  fd.append('name', '__Test_Model__');
  fd.append('category', 'Murti');
  fd.append('size', '2 ft');
  fd.append('material', 'Natural Marble');
  fd.append('price', '15000');
  fd.append('photos', new Blob([image], { type: 'image/jpeg' }), 'test.jpg');

  const created = await apiJson('/api/models', { method: 'POST', headers: ownerAuth, body: fd });
  assert.equal(created.status, 201);
  assert.equal(created.body.photos.length, 1);
  assert.match(created.body.photos[0].url, /^https:\/\/storage\.test\/storage\/v1\/object\/public\/product-images\//);
  assert.match(created.body.photos[0].previewUrl, /^https:\/\/storage\.test\/storage\/v1\/object\/public\/product-images\//);

  const photoRes = await fetch(`${baseUrl}/api/photos/${created.body.photos[0].id}`, {
    headers: ownerAuth,
    redirect: 'manual',
  });
  const storedPhotoRes = await fetch(created.body.photos[0].url);
  const storedPreviewRes = await fetch(created.body.photos[0].previewUrl);
  assert.equal(storedPhotoRes.status, 200);
  assert.equal(storedPhotoRes.headers.get('content-type'), 'image/webp');
  assert.equal(storedPreviewRes.status, 200);
  assert.equal(storedPreviewRes.headers.get('content-type'), 'image/webp');
  assert.equal(photoRes.status, 302);
  assert.equal(photoRes.headers.get('location'), created.body.photos[0].url);
  assert.equal(storageObjects.size, 2);

  const addPhotoForm = new FormData();
  addPhotoForm.append('photos', new Blob([image], { type: 'image/jpeg' }), 'extra.jpg');
  const addedPhotos = await apiJson(`/api/models/${created.body.id}/photos`, {
    method: 'POST',
    headers: ownerAuth,
    body: addPhotoForm,
  });
  assert.equal(addedPhotos.status, 200);
  assert.equal(addedPhotos.body.model.photos.length, 2);
  assert.ok(addedPhotos.body.undoToken);
  assert.equal(storageObjects.size, 4);

  const updated = await apiJson(`/api/models/${created.body.id}`, {
    method: 'PATCH',
    headers: { ...ownerAuth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ price: 18500, hidden: true }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.model.price, 18500);
  assert.equal(updated.body.model.hidden, true);
  assert.ok(updated.body.undoToken);
  assert.equal((await apiJson(`/api/models/undo/${addedPhotos.body.undoToken}`, { method: 'POST', headers: ownerAuth })).status, 409);

  const salesHiddenSearch = await apiJson('/api/models?q=__Test_Model__&showHidden=true', { headers: salesAuth });
  assert.equal(salesHiddenSearch.body.total, 0);

  const ownerHiddenSearch = await apiJson('/api/models?q=__Test_Model__&showHidden=true', { headers: ownerAuth });
  assert.equal(ownerHiddenSearch.body.total, 1);

  const deletedPhoto = await apiJson(`/api/models/${created.body.id}/photos/${created.body.photos[0].id}`, {
    method: 'DELETE',
    headers: ownerAuth,
  });
  assert.equal(deletedPhoto.status, 200);
  assert.equal(deletedPhoto.body.model.photos.length, 1);
  assert.ok(deletedPhoto.body.undoToken);
  assert.equal(storageObjects.size, 4);

  const restoredPhoto = await apiJson(`/api/models/undo/${deletedPhoto.body.undoToken}`, {
    method: 'POST',
    headers: ownerAuth,
  });
  assert.equal(restoredPhoto.status, 200);
  assert.equal(restoredPhoto.body.model.photos.length, 2);

  const expiredPhoto = await apiJson(`/api/models/${created.body.id}/photos/${created.body.photos[0].id}`, {
    method: 'DELETE',
    headers: ownerAuth,
  });
  assert.equal(expiredPhoto.status, 200);
  await query("UPDATE model_undo SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1", [expiredPhoto.body.undoToken]);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(storageObjects.size, 2);
  assert.equal((await apiJson(`/api/models/undo/${expiredPhoto.body.undoToken}`, { method: 'POST', headers: ownerAuth })).status, 410);

  const deletedLastPhoto = await apiJson(
    `/api/models/${created.body.id}/photos/${created.body.photos[1].id}`,
    { method: 'DELETE', headers: ownerAuth }
  );
  assert.equal(deletedLastPhoto.status, 200);
  assert.equal(deletedLastPhoto.body.model.photos.length, 0);

  const added = await apiJson(`/api/models/${created.body.id}/pieces`, {
    method: 'POST',
    headers: { ...ownerAuth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ count: 2 }),
  });
  assert.equal(added.status, 200);
  assert.equal(added.body.pieces.length, 2);

  // Admin user creation + disable + cleanup
  const addedUser = await apiJson('/api/users', {
    method: 'POST',
    headers: { ...ownerAuth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test Sales', username: '__test_user__', pin: '333333', roles: ['sales'] }),
  });
  assert.equal(addedUser.status, 201);

  const disabled = await apiJson('/api/users/__test_user__/active', {
    method: 'PATCH',
    headers: { ...ownerAuth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ active: false }),
  });
  assert.equal(disabled.status, 200);

  const forbiddenDelete = await apiJson(`/api/models/${created.body.id}`, {
    method: 'DELETE',
    headers: salesAuth,
  });
  assert.equal(forbiddenDelete.status, 403);

  const deletedModel = await apiJson(`/api/models/${created.body.id}`, {
    method: 'DELETE',
    headers: ownerAuth,
  });
  assert.equal(deletedModel.status, 200);
  assert.equal((await apiJson(`/api/models/${created.body.id}`, { headers: ownerAuth })).status, 404);
  const restoredModel = await apiJson(`/api/models/undo/${deletedModel.body.undoToken}`, {
    method: 'POST',
    headers: ownerAuth,
  });
  assert.equal(restoredModel.status, 200);
  assert.equal(restoredModel.body.model.id, created.body.id);

  const finalDelete = await apiJson(`/api/models/${created.body.id}`, {
    method: 'DELETE',
    headers: ownerAuth,
  });
  assert.equal(finalDelete.status, 200);
  await query("UPDATE model_undo SET expires_at = NOW() - INTERVAL '1 second' WHERE model_id = $1", [created.body.id]);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal((await apiJson(`/api/models/${created.body.id}`, { headers: ownerAuth })).status, 404);
  assert.equal(storageObjects.size, 0);

  // Clean up test rows
  await query('DELETE FROM model_undo WHERE model_id = $1', [created.body.id]);
  await query('DELETE FROM models WHERE id = $1', [created.body.id]);
  await query('DELETE FROM users WHERE username = $1', ['__test_user__']);
  await query(`DELETE FROM activity_log WHERE detail->>'model' = '__Test_Model__' OR detail->>'user' = '__test_user__' OR action = 'login'`);
  await query('DELETE FROM sessions WHERE token IN ($1, $2)', [salesLogin.body.token, ownerLogin.body.token]);
});

test('model API supports Tulsi Pot and named custom categories without a size', async () => {
  const username = `__category_test_${process.pid}_${Date.now()}`;
  const storageKeysBefore = new Set(storageObjects.keys());
  let userId;
  let modelId;

  try {
    const { rows } = await query(
      'INSERT INTO users (username, name, pin_hash, roles) VALUES ($1, $2, $3, $4) RETURNING id',
      [username, 'Category Test', hashPin('873621'), ['owner', 'admin']]
    );
    userId = rows[0].id;
    const login = await apiJson('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, pin: '873621' }),
    });
    assert.equal(login.status, 200);
    const ownerAuth = { Authorization: `Bearer ${login.body.token}` };

    const missingMurtiSize = new FormData();
    missingMurtiSize.append('name', '__Missing_Size__');
    missingMurtiSize.append('category', 'Murti');
    assert.equal((await apiJson('/api/models', { method: 'POST', headers: ownerAuth, body: missingMurtiSize })).status, 400);

    const invalidHeic = new FormData();
    invalidHeic.append('name', '__Invalid_HEIC__');
    invalidHeic.append('category', 'Tulsi Pot');
    invalidHeic.append('photos', new Blob(['not a HEIC image'], { type: 'image/heic' }), 'invalid.heic');
    const invalidHeicResponse = await apiJson('/api/models', { method: 'POST', headers: ownerAuth, body: invalidHeic });
    assert.equal(invalidHeicResponse.status, 400);
    assert.equal(invalidHeicResponse.body.error, 'A picture could not be read');

    const image = await sharp({
      create: { width: 40, height: 50, channels: 3, background: { r: 220, g: 180, b: 140 } },
    }).jpeg().toBuffer();
    const form = new FormData();
    form.append('name', '__Category_Test_Model__');
    form.append('category', 'Tulsi Pot');
    form.append('material', 'Natural Marble');
    form.append('photos', new Blob([image], { type: 'image/jpeg' }), 'category-test.jpg');
    const created = await apiJson('/api/models', { method: 'POST', headers: ownerAuth, body: form });
    assert.equal(created.status, 201);
    modelId = created.body.id;
    assert.equal(created.body.category, 'Tulsi Pot');
    assert.equal(created.body.size, '');

    const custom = await apiJson(`/api/models/${modelId}`, {
      method: 'PATCH',
      headers: { ...ownerAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'Garden Stand' }),
    });
    assert.equal(custom.status, 200);
    assert.equal(custom.body.model.category, 'Garden Stand');
    assert.equal(custom.body.model.size, '');

    const otherModels = await apiJson('/api/models?cat=Other&q=__Category_Test_Model__', { headers: ownerAuth });
    assert.equal(otherModels.body.total, 1);
    assert.equal((await apiJson(`/api/models/${modelId}`, {
      method: 'PATCH',
      headers: { ...ownerAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'Murti' }),
    })).status, 400);
  } finally {
    if (modelId !== undefined) {
      await query('DELETE FROM model_undo WHERE model_id = $1', [modelId]);
      await query('DELETE FROM models WHERE id = $1', [modelId]);
    }
    if (userId !== undefined) {
      await query('DELETE FROM activity_log WHERE user_id = $1', [userId]);
      await query('DELETE FROM sessions WHERE user_id = $1', [userId]);
      await query('DELETE FROM users WHERE id = $1', [userId]);
    }
    for (const key of [...storageObjects.keys()]) {
      if (!storageKeysBefore.has(key)) storageObjects.delete(key);
    }
  }
});
