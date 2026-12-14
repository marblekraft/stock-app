import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticStore } from '../staticStore.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('staticStore rejects sample logins, seeds env Owner, and starts with empty gallery', async () => {
  const storage = makeMemoryStorage();
  const store = createStaticStore({
    env: { VITE_OWNER_USER: 'vraj', VITE_OWNER_NAME: 'Vraj', VITE_OWNER_PIN: '482910' },
    storage,
    idbFactory: null,
  });
  await store.ready;

  assert.equal(store.needsSetup(), false);
  await assert.rejects(() => store.login('owner', '111111'), /Wrong username or PIN/);
  await assert.rejects(() => store.login('ravi', '222222'), /Wrong username or PIN/);

  const user = await store.login('vraj', '482910');
  assert.equal(user.name, 'Vraj');
  assert.deepEqual(user.roles, ['owner', 'admin']);

  const list = await store.listModels({ showHidden: true });
  assert.equal(list.total, 0);
  assert.deepEqual(list.items, []);
});

test('staticStore supports first-run owner setup when no env owner is set', async () => {
  const storage = makeMemoryStorage();
  const store = createStaticStore({ env: {}, storage, idbFactory: null });
  await store.ready;

  assert.equal(store.needsSetup(), true);
  const owner = await store.setupOwner({ name: 'Vraj', username: 'vraj', pin: '654321' });
  assert.equal(owner.username, 'vraj');
  assert.equal(store.needsSetup(), false);

  const created = await store.createModel(owner, {
    name: 'Ganesh',
    category: 'Murti',
    size: '2 ft',
    material: 'Natural Marble',
    price: 12000,
    photos: [{ blob: new Blob(['img'], { type: 'image/jpeg' }), w: 300, h: 400, url: 'blob:1' }],
  });
  assert.equal(created.name, 'Ganesh');

  const updated = await store.updateModel(owner, created.id, {
    name: 'Ganesh Ji',
    size: '3 ft',
    material: 'Marble Dust',
    price: 15000,
    hidden: true,
  });
  assert.equal(updated.name, 'Ganesh Ji');
  assert.equal(updated.hidden, true);
});
