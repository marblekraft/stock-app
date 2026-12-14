import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ensureSchema, seedIfEmpty } from '../seed.js';
import { createApp } from '../app.js';
import { pool, query } from '../db.js';

let server;
let baseUrl;

test.before(async () => {
  await ensureSchema();
  await seedIfEmpty();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function apiJson(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, opts);
  const body = await res.json();
  return { status: res.status, body };
}

test('health check, login, role permissions, model CRUD, and user management', async () => {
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

  // Create model with photo blob, verify photo fetch, edit price & hidden, and verify Sales cannot see hidden
  const fd = new FormData();
  fd.append('name', '__Test_Model__');
  fd.append('category', 'Murti');
  fd.append('size', '2 ft');
  fd.append('material', 'Natural Marble');
  fd.append('price', '15000');
  fd.append('photoDims', JSON.stringify([{ w: 400, h: 500 }]));
  fd.append('photos', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'test.jpg');

  const created = await apiJson('/api/models', { method: 'POST', headers: ownerAuth, body: fd });
  assert.equal(created.status, 201);
  assert.equal(created.body.photos.length, 1);

  const photoRes = await fetch(`${baseUrl}${created.body.photos[0].url}`);
  assert.equal(photoRes.status, 200);
  assert.equal(photoRes.headers.get('content-type'), 'image/jpeg');

  const updated = await apiJson(`/api/models/${created.body.id}`, {
    method: 'PATCH',
    headers: { ...ownerAuth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ price: 18500, hidden: true }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.price, 18500);
  assert.equal(updated.body.hidden, true);

  const salesHiddenSearch = await apiJson('/api/models?q=__Test_Model__&showHidden=true', { headers: salesAuth });
  assert.equal(salesHiddenSearch.body.total, 0);

  const ownerHiddenSearch = await apiJson('/api/models?q=__Test_Model__&showHidden=true', { headers: ownerAuth });
  assert.equal(ownerHiddenSearch.body.total, 1);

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

  // Clean up test rows
  await query('DELETE FROM models WHERE id = $1', [created.body.id]);
  await query('DELETE FROM users WHERE username = $1', ['__test_user__']);
  await query(`DELETE FROM activity_log WHERE detail->>'model' = '__Test_Model__' OR detail->>'user' = '__test_user__' OR action = 'login'`);
  await query('DELETE FROM sessions WHERE token IN ($1, $2)', [salesLogin.body.token, ownerLogin.body.token]);
});
