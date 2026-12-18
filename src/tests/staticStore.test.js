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

  const { model: updated, undoToken } = await store.updateModel(owner, created.id, {
    name: 'Ganesh Ji',
    size: '3 ft',
    material: 'Marble Dust',
    price: 15000,
    hidden: true,
  });
  assert.equal(updated.name, 'Ganesh Ji');
  assert.equal(updated.hidden, true);
  assert.ok(undoToken);

  const updatedAgain = await store.updateModel(owner, created.id, { name: 'Ganesh latest' });
  await assert.rejects(() => store.undoModelAction(owner, undoToken), /Undo the latest change/);
  await store.undoModelAction(owner, updatedAgain.undoToken);
  assert.equal((await store.getModel(created.id)).name, 'Ganesh Ji');
  await store.undoModelAction(owner, undoToken);
  const restored = await store.getModel(created.id);
  assert.equal(restored.name, 'Ganesh');
  assert.equal(restored.hidden, false);

  const added = await store.addPhotos(owner, created.id, [
    { blob: new Blob(['extra'], { type: 'image/jpeg' }), w: 300, h: 400, url: 'blob:2' },
  ]);
  assert.equal(added.model.photos.length, 2);
  await store.undoModelAction(owner, added.undoToken);
  assert.equal((await store.getModel(created.id)).photos.length, 1);

  const removed = await store.removePhoto(owner, created.id, created.photos[0].id);
  assert.equal(removed.model.photos.length, 0);
  await store.undoModelAction(owner, removed.undoToken);
  assert.equal((await store.getModel(created.id)).photos.length, 1);

  const deleted = await store.deleteModel(owner, created.id);
  assert.equal((await store.listModels()).total, 0);
  const pending = await store.listPendingUndo(owner);
  assert.ok(pending.some((action) => action.id === deleted.undoToken));
  const sales = { name: 'Sales', username: 'sales', roles: ['sales'] };
  await assert.rejects(() => store.undoModelAction(sales, deleted.undoToken), /Only the Owner or Admin/);
  await store.undoModelAction(owner, deleted.undoToken);
  assert.equal((await store.getModel(created.id)).name, 'Ganesh');
});

test('staticStore allows blank size for Mandir and Tulsi Pot but requires it for Murti', async () => {
  const store = createStaticStore({ env: {}, storage: makeMemoryStorage(), idbFactory: null });
  await store.ready;
  const owner = await store.setupOwner({ name: 'Vraj', username: 'vraj', pin: '654321' });
  const photos = [{ blob: new Blob(['img'], { type: 'image/jpeg' }), w: 300, h: 400, url: 'blob:1' }];

  await assert.rejects(() => store.createModel(owner, {
    name: 'Ganesh',
    category: 'Murti',
    size: '',
    photos,
  }), /Enter a size/);
  const murti = await store.createModel(owner, {
    name: 'Ganesh',
    category: 'Murti',
    size: '2 ft',
    photos,
  });
  await assert.rejects(() => store.updateModel(owner, murti.id, { size: '' }), /Enter a size/);

  const tulsiPot = await store.createModel(owner, {
    name: 'Tulsi Pot',
    category: 'Tulsi Pot',
    size: '',
    photos,
  });
  assert.equal(tulsiPot.size, '');
  const mandir = await store.updateModel(owner, tulsiPot.id, { category: 'Mandir', size: '' });
  assert.equal(mandir.model.category, 'Mandir');
  assert.equal(mandir.model.size, '');
  await assert.rejects(() => store.updateModel(owner, tulsiPot.id, { category: 'Murti' }), /Enter a size/);

  const customCategory = await store.createModel(owner, {
    name: 'Garden Planter',
    category: 'Garden Planter',
    size: '',
    photos,
  });
  assert.equal(customCategory.category, 'Garden Planter');
  assert.equal((await store.listModels({ cat: 'Other' })).total, 1);
  const renamedCategory = await store.updateModel(owner, customCategory.id, { category: 'Stone Decor' });
  assert.equal(renamedCategory.model.category, 'Stone Decor');
});
